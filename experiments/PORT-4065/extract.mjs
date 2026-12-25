// Extracts every complete `*.spec.ts` example from the docs site's MDX, unmodified.
// The docs page stays the single source: nothing here is retyped by hand.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

export const here = dirname(fileURLToPath(import.meta.url))
export const repo = join(here, '../..')
const pages = join(repo, 'docs/src/pages')

/** Fences are ```ts [name.spec.ts] at column 0; the closing fence is ``` at column 0. */
export function parseMdx(source, page) {
	const lines = source.split('\n')
	const found = []
	for (let i = 0; i < lines.length; i++) {
		const open = /^```tsx?\s+\[([\w.-]+\.spec\.ts)\]/.exec(lines[i])
		if (!open) continue
		const start = i + 1
		while (++i < lines.length && lines[i] !== '```');
		if (i >= lines.length) throw new Error(`${page}:${start}: unterminated example ${open[1]}`)
		found.push({ name: open[1], page, line: start + 1, code: `${lines.slice(start, i).join('\n')}\n` })
	}
	return found
}

export function extractExamples() {
	const examples = readdirSync(pages, { recursive: true })
		.filter((f) => f.endsWith('.mdx'))
		.sort()
		.flatMap((f) => parseMdx(readFileSync(join(pages, f), 'utf8'), relative(repo, join(pages, f))))
	const names = new Set()
	for (const e of examples) {
		if (names.has(e.name)) throw new Error(`duplicate example name ${e.name}`)
		names.add(e.name)
		// An example that names a remote endpoint cannot be reproduced offline.
		e.needsNetwork = /https:\/\/|getAlchemyUrl/.test(e.code)
	}
	return examples
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const out = join(here, 'dist')
	mkdirSync(join(out, 'specs'), { recursive: true })
	const examples = extractExamples()
	writeFileSync(join(out, 'examples.json'), JSON.stringify(examples, null, '\t'))
	for (const e of examples) writeFileSync(join(out, 'specs', e.name), e.code)
	console.log(
		examples.map((e) => `${e.needsNetwork ? 'network' : 'offline'}  ${e.page}:${e.line}  ${e.name}`).join('\n'),
	)
}
