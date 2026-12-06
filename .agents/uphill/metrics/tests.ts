import { existsSync } from 'node:fs'
import { basename } from 'node:path'
import { emit, productionFiles, read, walk } from './lib.ts'

const lines: string[] = []

const allSpecs = [...walk('packages'), ...walk('scripts')].filter(
	(path) => path.endsWith('.spec.ts') || /scripts\/fuzz[^/]*\.mjs$/.test(path),
)
const specText = allSpecs.map(read).join('\n')

// 1. Share of production modules with a colocated spec or a spec that names the module.
// Type-only modules, barrels and generated contract fixtures carry no behavior of their own.
const modules = productionFiles().filter(
	(path) => !/(?:^|\/)(?:types|index)\.ts$/.test(path) && !path.endsWith('.sol.ts'),
)
let covered = 0
for (const file of modules) {
	const name = basename(file, '.ts')
	if (existsSync(file.replace(/\.ts$/, '.spec.ts')) || new RegExp(`\\b${name}\\b`).test(specText)) covered++
}
lines.push(`spec-coverage ${modules.length === 0 ? 0 : Math.round((covered * 1000) / modules.length) / 10}`)

// 2. Fuzz and property targets.
const fuzzTargets = allSpecs.filter((path) => path.endsWith('.fuzz.spec.ts') || /scripts\/fuzz[^/]*\.mjs$/.test(path))
lines.push(`fuzz-targets ${fuzzTargets.length}`)

// 3. Skipped and todo tests.
const skipped = (specText.match(/\b(?:it|test|describe)\.(?:skip|todo)\b/g) ?? []).length
lines.push(`skipped-tests ${skipped}`)

emit(lines)
