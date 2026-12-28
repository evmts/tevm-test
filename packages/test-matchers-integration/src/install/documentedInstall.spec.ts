import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// The documented install is the only thing a new user has: nothing in this workspace (hoisting, `overrides`, the
// lockfile) reaches their project. These tests read the docs as text, so they need no network and no build.
const root = resolve(import.meta.dirname, '../../../..')
const read = (path: string) => readFileSync(resolve(root, path), 'utf8')

const gettingStarted = read('docs/src/pages/getting-started.mdx')
const readme = read('README.md')
const guidesDir = 'docs/src/pages/guides'
const guides = readdirSync(resolve(root, guidesDir)).filter((file) => file.endsWith('.mdx'))

/** `@scope/name/sub` and `name/sub` both resolve to the package that has to be installed. */
const packageName = (specifier: string) =>
	specifier
		.split('/')
		.slice(0, specifier.startsWith('@') ? 2 : 1)
		.join('/')

/** Packages imported by the runnable files (fences titled `*.ts`) of a page. */
const importedPackages = (page: string) => {
	const files = [...page.matchAll(/```ts \[[^\]]+\.ts\]\n([\s\S]*?)```/g)].map(([, code = '']) => code)
	const specifiers = files.flatMap((code) =>
		[...code.matchAll(/^(?:import\s+|.*\bfrom\s+)'([^'.][^']*)'/gm)].map(([, name = '']) => name),
	)
	return new Set(specifiers.filter((name) => !name.startsWith('node:')).map(packageName))
}

/** `name -> version` for every package that the page tells users of `manager` to install. */
const installedPackages = (page: string, manager: 'pnpm' | 'npm' | 'bun') => {
	const command = new RegExp(`^${manager} (?:add|install) (.+)$`, 'gm')
	const specs = [...page.matchAll(command)].flatMap(([, args = '']) => args.split(/\s+/))
	return new Map(
		specs
			.filter((spec) => !spec.startsWith('-'))
			.map((spec) => {
				const at = spec.indexOf('@', 1)
				return at === -1 ? [spec, ''] : [spec.slice(0, at), spec.slice(at + 1)]
			}),
	)
}

/** `name -> version` for the overrides in a YAML or JSON snippet or file. */
const overrides = (text: string) => {
	const block = /^[\t ]*"?overrides"?:[^\n]*\n((?:[\t ]+["'\w@].*\n)+)/m.exec(text)?.[1] ?? ''
	return Object.fromEntries(
		[...block.matchAll(/^\s*["']?(@?[\w/-]+)(?:@[^"'\n]*)?["']?:\s*["']?([\w.-]+)["']?,?$/gm)].map(
			([, name = '', version = '']) => [name, version],
		),
	)
}

const documentedOverrides = (file: string) =>
	overrides(new RegExp(`\`\`\`\\w+ \\[${file}\\]\\n([\\s\\S]*?)\`\`\``).exec(gettingStarted)?.[1] ?? '')

describe('documented install', () => {
	it.each(['pnpm', 'npm', 'bun'] as const)('%s installs every package that the runnable docs import', (manager) => {
		const installed = installedPackages(gettingStarted, manager)
		const missing = ['getting-started.mdx', ...guides].flatMap((file) => {
			const page = file === 'getting-started.mdx' ? gettingStarted : read(`${guidesDir}/${file}`)
			return [...importedPackages(page)].filter((name) => !installed.has(name)).map((name) => `${file}: ${name}`)
		})

		expect(missing).toEqual([])
	})

	it.each(['pnpm-workspace.yaml', 'package.json'])('passes on the workspace overrides in %s', (file) => {
		const workspace = overrides(read('pnpm-workspace.yaml'))
		expect(Object.keys(workspace)).not.toEqual([])
		expect(documentedOverrides(file)).toMatchObject(workspace)
	})

	it.each(['pnpm-workspace.yaml', 'package.json'])('pins the @ethereumjs/evm tested here in %s', (file) => {
		// Tevm core accepts ^10.1.1, and 10.2.0 removed an export that @tevm/evm imports.
		const locked = [...read('pnpm-lock.yaml').matchAll(/^ {2}'@ethereumjs\/evm@([\d.]+)':$/gm)].map(([, v]) => v)
		expect(locked).toHaveLength(1)
		expect(documentedOverrides(file)['@ethereumjs/evm']).toBe(locked[0])
	})

	it('allows the esbuild install script in the pnpm 12 setup', () => {
		const workspace = /```yaml \[pnpm-workspace\.yaml\]\n([\s\S]*?)```/.exec(gettingStarted)?.[1]
		expect(workspace).toMatch(/^allowBuilds:\n[ \t]+esbuild: true$/m)
	})

	it('installs direct dependencies at the version of their override', () => {
		// npm rejects an override that differs from a direct dependency (EOVERRIDE).
		const pinned = documentedOverrides('package.json')
		for (const [name, version] of installedPackages(gettingStarted, 'npm')) {
			if (pinned[name]) expect(`${name}@${version}`).toBe(`${name}@${pinned[name]}`)
		}
	})

	it('agrees with the README', () => {
		const documented = installedPackages(gettingStarted, 'pnpm')
		const inReadme = installedPackages(readme, 'pnpm')
		expect([...importedPackages(gettingStarted)].filter((name) => !inReadme.has(name))).toEqual([])
		for (const [name, version] of inReadme) expect(`${name}@${version}`).toBe(`${name}@${documented.get(name)}`)
	})
})
