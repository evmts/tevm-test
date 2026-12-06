import { appendFileSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

export const PRODUCTION_ROOTS = ['packages/test-matchers/src', 'packages/test-node/src', 'packages/test-utils/src']
const EXCLUDED_SUFFIXES = ['.spec.ts', '.type-spec.ts', '.bench.ts', '.d.ts']
const EXCLUDED_DIRS = new Set(['test', 'bench', '__rpc_snapshots__', 'node_modules', 'dist', '.lake'])

/** Every file under `root`, depth first, sorted, skipping build and fixture directories. */
export const walk = (root: string): string[] => {
	const out: string[] = []
	for (const name of readdirSync(root).sort()) {
		const path = join(root, name)
		if (statSync(path).isDirectory()) {
			if (!EXCLUDED_DIRS.has(name)) out.push(...walk(path))
		} else {
			out.push(path)
		}
	}
	return out
}

/** Production TypeScript modules: the same set scripts/check-safety-audit.py scans. */
export const productionFiles = (): string[] =>
	PRODUCTION_ROOTS.flatMap(walk).filter(
		(path) => path.endsWith('.ts') && !EXCLUDED_SUFFIXES.some((suffix) => path.endsWith(suffix)),
	)

export const read = (path: string): string => readFileSync(path, 'utf8')

export const quote = (text: string): string => JSON.stringify(text)

export const emit = (lines: string[]): void => {
	const out = process.env['UPHILL_METRICS']
	if (!out) {
		console.error('UPHILL_METRICS is not set')
		process.exit(1)
	}
	appendFileSync(out, `${lines.join('\n')}\n`)
}
