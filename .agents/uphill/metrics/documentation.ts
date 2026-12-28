import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { emit, quote, read } from './lib.ts'

const lines: string[] = []

for (const file of ['README.md', 'AGENTS.md', 'SAFETY.md']) {
	if (!existsSync(file)) {
		lines.push(`broken-links ${file} fail note ${quote('file is missing')}`)
		continue
	}
	const broken: string[] = []
	for (const match of read(file).matchAll(/\]\((?:<([^>\n]*)>|([^)\s]+))(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/g)) {
		const target = ((match[1] ?? match[2]) as string).split('#')[0] as string
		if (target === '' || /^(?:[a-z]+:|\/\/)/i.test(target)) continue
		if (!existsSync(join(dirname(file), target))) broken.push(target)
	}
	lines.push(
		broken.length === 0
			? `broken-links ${file} pass`
			: `broken-links ${file} fail note ${quote(`broken: ${broken.slice(0, 3).join(', ')}`)}`,
	)
}

emit(lines)
