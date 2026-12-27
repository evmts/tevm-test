import { execFile } from 'node:child_process'
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vitest'

/**
 * Guards the installed TEVM version set. This file imports no TEVM module, so an incompatible set is
 * reported here with its versions rather than only as an import error in the other suites.
 *
 * Two published ranges resolve to broken sets without the overrides in `pnpm-workspace.yaml`:
 * - `@tevm/{actions,node,server}@1.0.0-rc.153` import `NoSignerAvailableError`, which no published
 *   `@tevm/errors` in their range exports.
 * - `@evmts/zevm@0.0.0` accepts `@ethereumjs/evm@^10.1.1`, but 10.2.0 removed `EOFContainer`, which
 *   `@tevm/evm@1.0.0-rc.151` imports.
 */
const execFileAsync = promisify(execFile)

type Installed = { name: string; version: string; dir: string }

/** Finds a dependency the way Node does, starting from the real directory of the dependent. */
const findPackage = (name: string, from: string): Installed => {
	for (let dir = realpathSync(from); ; dir = dirname(dir)) {
		const candidate = join(dir, 'node_modules', name)
		if (existsSync(join(candidate, 'package.json'))) {
			const real = realpathSync(candidate)
			const { version } = JSON.parse(readFileSync(join(real, 'package.json'), 'utf8'))
			return { name, version, dir: real }
		}
		if (dir === dirname(dir)) throw new Error(`${name} is not installed for ${from}`)
	}
}

const testNode = findPackage('@tevm/test-node', process.cwd())
const tevm = findPackage('tevm', testNode.dir)
const family = ['@tevm/actions', '@tevm/node', '@tevm/server'].map((name) => findPackage(name, tevm.dir))
const evm = findPackage('@ethereumjs/evm', findPackage('@evmts/zevm', findPackage('@tevm/node', tevm.dir).dir).dir)
const installed = [tevm, ...family, findPackage('@tevm/errors', tevm.dir), evm]
	.map(({ name, version }) => `${name}@${version}`)
	.join(', ')

describe('installed TEVM version set', () => {
	it.each(['tevm', 'tevm/server', '@tevm/test-node'])('%s links in a plain Node process', async (name) => {
		const script = `
			try { await import(${JSON.stringify(name)}); console.log(JSON.stringify('linked')) }
			catch (error) { console.log(JSON.stringify(error.message)) }
		`
		const { stdout } = await execFileAsync(process.execPath, ['--input-type=module', '-e', script], {
			cwd: process.cwd(),
		})
		expect(JSON.parse(stdout), installed).toBe('linked')
	})

	it('uses one release of the tevm facade and its runtime packages', () => {
		expect(
			family.map(({ version }) => version),
			installed,
		).toEqual(family.map(() => tevm.version))
	})

	it('gives test-node the same TEVM node as the facade', () => {
		expect(findPackage('@tevm/node', testNode.dir).dir, installed).toBe(findPackage('@tevm/node', tevm.dir).dir)
	})

	it.each(family)('$name resolves the same @tevm/errors version as the facade', ({ dir }) => {
		const errors = findPackage('@tevm/errors', dir)
		const facadeErrors = findPackage('@tevm/errors', tevm.dir)
		expect(errors.version, `${installed}; resolved ${errors.dir}, facade uses ${facadeErrors.dir}`).toBe(
			facadeErrors.version,
		)
	})
})

describe('findPackage', () => {
	it('falls back to an ancestor node_modules of the real directory behind a symlink', () => {
		const root = realpathSync(mkdtempSync(join(tmpdir(), 'tevm-versions-')))
		try {
			const storeModules = join(root, 'store', 'node_modules')
			const consumerModules = join(root, 'consumer', 'node_modules')
			const dependent = join(storeModules, 'dependent')
			const dependency = join(storeModules, 'dependency')
			const decoy = join(consumerModules, 'dependency')
			for (const dir of [dependent, dependency, decoy]) mkdirSync(dir, { recursive: true })
			writeFileSync(join(dependency, 'package.json'), JSON.stringify({ version: '1.0.0' }))
			writeFileSync(join(decoy, 'package.json'), JSON.stringify({ version: '2.0.0' }))
			const link = join(consumerModules, 'dependent')
			symlinkSync(dependent, link, 'dir')

			// Walking up from the link itself would find the 2.0.0 decoy next to it.
			expect(findPackage('dependency', link)).toEqual({ name: 'dependency', version: '1.0.0', dir: dependency })
		} finally {
			rmSync(root, { recursive: true, force: true })
		}
	})
})
