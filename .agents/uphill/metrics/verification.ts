import { existsSync } from 'node:fs'
import { emit, quote, read, walk } from './lib.ts'

const lines: string[] = []

/** Blank out nested `/- -/` block comments, keeping line numbers. */
const stripLeanBlockComments = (src: string): string => {
	let out = ''
	let depth = 0
	for (let i = 0; i < src.length; i++) {
		const two = src.slice(i, i + 2)
		if (two === '/-') {
			depth++
			out += '  '
			i++
		} else if (depth > 0 && two === '-/') {
			depth--
			out += '  '
			i++
		} else {
			out += depth > 0 && src[i] !== '\n' ? ' ' : src[i]
		}
	}
	return out
}

// 1. Lean 4 proofs in verify/lean/
const leanFiles = walk('verify/lean').filter((path) => path.endsWith('.lean'))
let theorems = 0
for (const file of leanFiles) {
	let hit: string | undefined
	stripLeanBlockComments(read(file))
		.split('\n')
		.forEach((raw, index) => {
			const code = raw.replace(/--.*$/, '').replace(/"(?:\\.|[^"\\])*"/g, '""')
			if (/^\s*(?:private |protected )?(?:theorem|lemma)\s+/.test(code)) theorems++
			const bad = /\b(sorry|admit|native_decide)\b/.exec(code)?.[1] ?? (/^\s*axiom\s/.test(code) ? 'axiom' : undefined)
			if (!hit && bad) hit = `line ${index + 1}: ${bad} in Lean proof`
		})
	lines.push(hit ? `lean-no-sorry ${file} fail note ${quote(hit)}` : `lean-no-sorry ${file} pass`)
}
lines.push(`lean-theorems ${theorems}`)

// 2. SMT-LIB2 theorem files (vacuity companions live in proofs/vacuity/ and are not counted)
const smtDir = 'verify/smt/proofs'
const smtFiles = existsSync(smtDir) ? walk(smtDir).filter((path) => /proofs\/[^/]+\.smt2$/.test(path)) : []
lines.push(`smt-proofs ${smtFiles.length}`)

// 3. Source drift pins
const pinsFile = 'verify/smt/model_pins.json'
lines.push(`smt-source-pins ${existsSync(pinsFile) ? Object.keys(JSON.parse(read(pinsFile))).length : 0}`)

emit(lines)
