import { execFile } from 'node:child_process'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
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
})
