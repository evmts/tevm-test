// Small, systematic edits to the documented examples: what a curious reader would type.
// `value`: one bigint literal is off by one. `negate`: one matcher gains or loses `.not`.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { extractExamples, here } from './extract.mjs'

export function mutate({ name, code }) {
	const stem = name.replace('.spec.ts', '')
	const edits = []
	for (const m of code.matchAll(/(?<![\w.])\d[\d_]*n\b/g))
		edits.push(['value', m.index, m[0], `${BigInt(m[0].slice(0, -1).replaceAll('_', '')) + 1n}n`])
	for (const m of code.matchAll(/(\.not)?\.(?=(?:to[A-Z]|with(?:Event|Error|Function))\w*\()/g))
		edits.push(['negate', m.index, m[0], m[1] ? '.' : '.not.'])
	return edits.map(([kind, at, before, after], i) => ({
		name: `${stem}.${kind}${i}.spec.ts`,
		from: name,
		kind,
		line: code.slice(0, at).split('\n').length,
		code: code.slice(0, at) + after + code.slice(at + before.length),
	}))
}

export const offlineExamples = () => extractExamples().filter((e) => !e.needsNetwork)
export const allMutants = () => offlineExamples().flatMap(mutate)

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const dir = join(here, 'dist/mutants')
	mkdirSync(dir, { recursive: true })
	const cases = [...offlineExamples(), ...allMutants()]
	for (const c of cases) writeFileSync(join(dir, c.name), c.code)
	console.log(`${cases.length} files written`)
}
