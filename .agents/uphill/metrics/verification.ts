import { existsSync } from 'node:fs'
import { emit, quote, read, walk } from './lib.ts'

const lines: string[] = []

// The same lexer as `strip` in scripts/check-lean-hygiene.py. A quote inside a character
// literal does not open a string, and `/-` inside a comment or a string opens no block.
const LEXEME =
	/--.*|"(?:\\[\s\S]|[^"\\])*"?|(?<![\w'])'(?:\\(?:x[0-9a-fA-F]{2}|u[0-9a-fA-F]{4}|.)|[^\\'\n])'|\/-|[\s\S]/g
const blank = (text: string): string => text.replace(/[^\n]/g, ' ')

/** Blank out comments, strings and character literals, keeping line numbers. */
const stripLean = (src: string): string => {
	let out = ''
	LEXEME.lastIndex = 0
	for (let match = LEXEME.exec(src); match; match = LEXEME.exec(src)) {
		const text = match[0]
		if (text === '/-') {
			const start = match.index
			let depth = 0
			let end = start
			do {
				const two = src.slice(end, end + 2)
				depth += two === '/-' ? 1 : two === '-/' ? -1 : 0
				end += two === '/-' || two === '-/' ? 2 : 1
			} while (depth > 0 && end < src.length)
			out += blank(src.slice(start, end))
			LEXEME.lastIndex = end
		} else out += text.length > 1 ? blank(text) : text
	}
	return out
}

// 1. Lean 4 proofs in verify/lean/
const AXIOM = /^\s*(?:@\[[^\]]*\]\s*)*(?:(?:private|protected|noncomputable|unsafe)\s+)*axiom\s/
const leanFiles = walk('verify/lean').filter((path) => path.endsWith('.lean'))
let theorems = 0
for (const file of leanFiles) {
	let hit: string | undefined
	stripLean(read(file))
		.split('\n')
		.forEach((code, index) => {
			if (/^\s*(?:@\[[^\]]*\]\s*)*(?:private |protected )?(?:theorem|lemma)\s+/.test(code)) theorems++
			const bad = /\b(sorry|admit|native_decide)\b/.exec(code)?.[1] ?? (AXIOM.test(code) ? 'axiom' : undefined)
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
