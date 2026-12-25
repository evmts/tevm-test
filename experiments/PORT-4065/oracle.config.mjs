// Node oracle: the documented examples under real Vitest, exactly as a reader would run them.
import { join } from 'node:path'
import { here, repo } from './extract.mjs'
import { ownerOf, workspace } from './resolve.mjs'

export default {
	root: here,
	plugins: [
		{
			name: 'workspace-packages',
			enforce: 'pre',
			async resolveId(id, importer) {
				if (workspace[id]) return workspace[id]
				if (
					!importer?.startsWith(join(here, 'dist')) ||
					id.startsWith('.') ||
					id.startsWith('/') ||
					id.startsWith('node:')
				)
					return
				const owner = ownerOf(id)
				if (owner) return this.resolve(id, join(owner, 'package.json'), { skipSelf: true })
			},
		},
	],
	test: {
		environment: 'node',
		setupFiles: [join(repo, 'packages/test-matchers/dist/index.js')],
		include: [process.env.ORACLE_GLOB ?? 'dist/specs/*.spec.ts'],
		testTimeout: 120_000,
		fileParallelism: false,
	},
}
