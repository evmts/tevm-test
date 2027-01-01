// The execution kernel: takes the text of a documented test file, runs it, returns verdicts.
// Real matchers, real Tevm node, real Vitest runner; nothing here re-implements an assertion.
import './globals.mjs'
import '@tevm/test-matchers'
import * as actions from '@tevm/actions'
import * as common from '@tevm/common'
import * as contract from '@tevm/contract'
import * as memoryClient from '@tevm/memory-client'
import * as tevmNode from '@tevm/node'
import * as testUtils from '@tevm/test-utils'
import * as utils from '@tevm/utils'
import { startTests } from '@vitest/runner'
import { processError } from '@vitest/utils/error'
import { setSafeTimers } from '@vitest/utils/timers'
import { transform } from 'sucrase'
import * as viem from 'viem'
import * as viemActions from 'viem/actions'
import { install, skippingIdleTime, wallClock } from './clock.mjs'
import * as vitestModule from './vitest.mjs'

// Installed after the runner captured the real timers, so test timeouts stay in wall-clock time.
setSafeTimers()
install()

const { lastExpect, ...vitest } = vitestModule
const modules = {
	'@tevm/actions': actions,
	'@tevm/common': common,
	'@tevm/contract': contract,
	'@tevm/memory-client': memoryClient,
	'@tevm/node': tevmNode,
	'@tevm/test-matchers': {},
	'@tevm/test-utils': testUtils,
	'@tevm/utils': utils,
	viem,
	'viem/actions': viemActions,
	vitest,
}

const load = (id) => {
	if (Object.hasOwn(modules, id)) return modules[id]
	throw new Error(`Cannot import "${id}" here. Available: ${Object.keys(modules).join(', ')}`)
}

/** Types are erased, not checked. Line numbers survive, so failures point at the reader's own line. */
function compile(code, file) {
	const js = transform(code, {
		transforms: ['typescript', 'imports'],
		filePath: file,
		disableESTransforms: true,
		preserveDynamicImport: true,
	}).code
	// The wrapper adds no newline before the source. Indirect eval keeps kernel locals out of scope.
	// biome-ignore lint/security/noGlobalEval: running the reader's own code in their own tab is the feature
	return globalThis.eval(`(async function(require, exports) {${js}\n})\n//# sourceURL=reader:///${file}`)
}

const config = {
	root: '/',
	setupFiles: [],
	name: undefined,
	passWithNoTests: false,
	testNamePattern: undefined,
	allowOnly: true,
	sequence: { shuffle: false, concurrent: false, seed: 1, hooks: 'stack', setupFiles: 'parallel' },
	chaiConfig: undefined,
	maxConcurrency: 5,
	testTimeout: 30_000,
	hookTimeout: 30_000,
	retry: 0,
	includeTaskLocation: false,
	tags: [],
	tagsFilter: undefined,
	strictTags: false,
}

// biome-ignore lint/suspicious/noControlCharactersInRegex: strips the terminal colours Vitest puts in diffs
const plain = (text) => text?.replace(/\u001b\[\d+m/g, '')

const lineOf = (stack, file) => {
	const at = stack?.indexOf(`reader:///${file}:`) ?? -1
	return at < 0 ? undefined : Number.parseInt(stack.slice(at + `reader:///${file}:`.length), 10)
}

function describeError(raw, file, assertion) {
	const error = raw?.message === undefined ? processError(raw) : raw
	return {
		name: error.name,
		message: plain(error.message),
		diff: plain(error.diff),
		line: lineOf(error.stack ?? error.stackStr, file) ?? lineOf(assertion, file),
	}
}

const assertions = new WeakMap()

function flatten(task, file, path = [], out = []) {
	for (const child of task.tasks ?? []) {
		if (child.type === 'suite') flatten(child, file, [...path, child.name], out)
		else
			out.push({
				name: [...path, child.name].join(' > '),
				state: child.result?.state === 'pass' ? 'pass' : child.result?.state === 'fail' ? 'fail' : 'skip',
				ms: child.result?.duration ?? 0,
				errors: (child.result?.errors ?? []).map((e) => describeError(e, file, assertions.get(child))),
			})
	}
	for (const e of task.result?.errors ?? [])
		if (task.type === 'suite')
			out.push({ name: [...path, '(suite)'].join(' > '), state: 'fail', ms: 0, errors: [describeError(e, file)] })
	return out
}

/** Runs one file. Every call evaluates the source afresh, so no EVM state leaks between edits. */
export async function run(code, file = 'example.spec.ts') {
	const started = wallClock()
	const runner = {
		config,
		async importFile() {
			await compile(code, file)(load, {})
		},
		onBeforeRunTask() {
			lastExpect.stack = undefined
		},
		onAfterRunTask(task) {
			assertions.set(task, lastExpect.stack)
		},
	}
	const [result] = await skippingIdleTime(() =>
		startTests([{ filepath: `/${file}`, testLocations: undefined }], runner),
	)
	const tests = flatten(result, file)
	if (tests.length === 0 && result.result?.errors?.length)
		tests.push({
			name: '(file)',
			state: 'fail',
			ms: 0,
			errors: result.result.errors.map((e) => describeError(e, file)),
		})
	return { file, ok: tests.length > 0 && tests.every((t) => t.state !== 'fail'), tests, ms: wallClock() - started }
}
