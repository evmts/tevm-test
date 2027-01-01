import { run } from './kernel.mjs'

addEventListener('message', async ({ data: { id, code, file } }) => {
	try {
		postMessage({ id, result: await run(code, file) })
	} catch (error) {
		postMessage({
			id,
			result: {
				file,
				ok: false,
				ms: 0,
				tests: [{ name: '(runner)', state: 'fail', ms: 0, errors: [{ message: String(error?.message ?? error) }] }],
			},
		})
	}
})
postMessage({ ready: true })
