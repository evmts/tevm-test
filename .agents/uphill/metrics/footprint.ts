import { emit, productionFiles, read } from './lib.ts'

// Generated contract fixtures (`*.sol.ts`) are compiler output, not hand-maintained code.
const lines = productionFiles()
	.filter((file) => !file.endsWith('.sol.ts'))
	.map((file) => `file-lines ${file} ${read(file).replace(/\n$/, '').split('\n').length}`)

emit(lines)
