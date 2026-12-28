import { existsSync } from 'node:fs'
import { emit, productionFiles, quote, read } from './lib.ts'

const lines: string[] = []
const files = productionFiles()
const audit = existsSync('SAFETY.md') ? read('SAFETY.md') : ''

// Operations that scripts/check-safety-audit.py tracks; a file with any of them needs a registry row.
const TRACKED =
	/\bfs(?:Promises)?\.\w+\s*\(|\bJSON\.(?:parse|stringify)\s*\(|\bprocess\.\w+|\bMath\.random\s*\(|\bDate\.now\s*\(|\bthrow\b|(?<![\w.])catch\s*[({]|\.catch\s*\(|\bcreateServer\s*\(|\bexpect\.extend\s*\(|\bchai\.use\s*\(|\bas any\b|\bas unknown as\b/

// String literals match first and stay, so `/*` inside a string opens no comment.
const stripComments = (src: string): string =>
	src.replace(
		/('(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`)|\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm,
		(_match, literal?: string) => literal ?? '',
	)

let escapes = 0
for (const file of files) {
	const raw = read(file)
	const code = stripComments(raw)
	if (TRACKED.test(code)) {
		lines.push(
			audit.includes(`\`${file}\``)
				? `audit-registered ${file} pass`
				: `audit-registered ${file} fail note ${quote('tracked operations but no SAFETY.md registry row')}`,
		)
	}
	const marker = /\b(TODO|FIXME|XXX|HACK)\b/.exec(raw)
	lines.push(
		marker
			? `no-todo-markers ${file} fail note ${quote(`${marker[1]} marker in production code`)}`
			: `no-todo-markers ${file} pass`,
	)
	escapes += (code.match(/\bas any\b|\bas unknown as\b/g) ?? []).length
	escapes += (raw.match(/@ts-(?:expect-error|ignore)\b/g) ?? []).length
}
lines.push(`type-escapes ${escapes}`)

emit(lines)
