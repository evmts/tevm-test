// Bundles the kernel and page for the browser. Usage: node build.mjs
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { brotliCompressSync, constants, gzipSync } from 'node:zlib'
import { extractExamples, here, repo } from './extract.mjs'
import { ownerOf, requireFrom, workspace } from './resolve.mjs'

const matchers = join(repo, 'packages/test-matchers')
const { build } = await import(
	requireFrom(join(repo, 'packages/test-utils'), '@tevm/esbuild-plugin', 'esbuild').toString()
)
const out = join(here, 'dist/site')
mkdirSync(out, { recursive: true })

// Vitest's internals are dependencies of vitest, so they resolve from there; sucrase comes with tsup.
const viaVitest = /^(@vitest\/(runner|expect|utils)(\/.*)?|chai)$/
// pnpm installs one copy per peer-dependency set. They are byte-identical at the same version, and
// two copies would double the download and give `instanceof` two answers, so keep the first.
const copies = new Map()
const dedupe = (resolved) => {
	const [, store, copy, rest] = /^(.*\/\.pnpm\/)([^/]+)(\/.*)$/.exec(resolved.path ?? '') ?? []
	if (!copy) return resolved
	const release = copy.split('_')[0]
	if (!copies.has(release)) copies.set(release, copy)
	return { ...resolved, path: store + copies.get(release) + rest }
}

const resolver = {
	name: 'workspace-packages',
	setup(b) {
		// @tevm/node imports fs only for an optional persisted checkpoint; report every path as absent.
		b.onResolve({ filter: /^(node:)?fs$/ }, () => ({ path: 'fs', namespace: 'no-disk' }))
		b.onLoad({ filter: /.*/, namespace: 'no-disk' }, () => ({
			contents: `export const existsSync = () => false
export const readFileSync = () => { throw new Error('no filesystem in the browser') }`,
		}))
		b.onResolve({ filter: /^vitest$/ }, () => ({ path: join(here, 'src/vitest.mjs') }))
		b.onResolve({ filter: /^[^./]/ }, async (args) => {
			if (args.pluginData?.seen) return
			if (args.importer.includes('/.pnpm/'))
				return dedupe(
					await b.resolve(args.path, {
						resolveDir: args.resolveDir,
						importer: args.importer,
						kind: args.kind,
						pluginData: { seen: true },
					}),
				)
			if (workspace[args.path]) return { path: workspace[args.path] }
			if (!args.importer.startsWith(join(here, 'src'))) return
			let resolveDir
			if (viaVitest.test(args.path))
				resolveDir = join(createRequire(join(matchers, 'package.json')).resolve('vitest/package.json'), '..')
			else if (args.path === 'sucrase')
				resolveDir = join(createRequire(join(repo, 'package.json')).resolve('tsup'), '..')
			else if (args.path === 'buffer')
				resolveDir = join(repo, 'node_modules/.pnpm/node_modules') // the npm polyfill
			else resolveDir = ownerOf(args.path)
			if (resolveDir)
				return dedupe(await b.resolve(args.path, { resolveDir, kind: args.kind, pluginData: { seen: true } }))
		})
	},
}

const result = await build({
	entryPoints: {
		worker: join(here, 'src/worker.mjs'),
		page: join(here, 'src/page.mjs'),
		engine: join(here, 'src/engine.mjs'),
	},
	outdir: out,
	bundle: true,
	format: 'esm',
	platform: 'browser',
	target: 'esnext', // chainable matchers are recognised by `AsyncFunction`; never lower async
	minify: true,
	metafile: true,
	define: { 'process.env.NODE_ENV': '"production"', global: 'globalThis' },
	plugins: [resolver],
	logLevel: 'error',
})
copyFileSync(join(here, 'src/index.html'), join(out, 'index.html'))
writeFileSync(join(out, 'examples.json'), JSON.stringify(extractExamples()))
writeFileSync(join(here, 'dist/meta.json'), JSON.stringify(result.metafile))
for (const name of ['worker.js', 'page.js', 'index.html', 'examples.json']) {
	const bytes = readFileSync(join(out, name))
	const br = brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 9 } })
	if (name === 'worker.js') writeFileSync(join(out, `${name}.br`), br)
	console.log(`${name}: ${bytes.length} raw, ${gzipSync(bytes).length} gzip, ${br.length} brotli`)
}
