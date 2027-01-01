// Main-thread handle on the kernel worker: loads it on first use, supersedes stale edits,
// and replaces it when reader code never yields.
export function createEngine({ url = './worker.js', deadline = 10_000 } = {}) {
	let worker
	let ready
	let nextId = 0
	let active
	let queued

	const boot = () => {
		worker = new Worker(url, { type: 'module' })
		const current = worker
		ready = new Promise((resolve, reject) => {
			current.addEventListener('message', ({ data }) => data.ready && resolve(), { once: true })
			current.addEventListener('error', (e) => reject(new Error(e.message || 'the test runner failed to load')), {
				once: true,
			})
		})
		ready.catch(() => {
			if (worker === current) worker = undefined
		})
		return ready
	}

	const execute = async ({ code, file, resolve, reject }) => {
		active = true
		let timer
		let onMessage
		try {
			if (!worker) boot()
			await ready
			const id = ++nextId
			const current = worker
			const result = await new Promise((done) => {
				onMessage = ({ data }) => data.id === id && done(data.result)
				current.addEventListener('message', onMessage)
				current.postMessage({ id, code, file })
				timer = setTimeout(() => {
					// Terminating is the only way to stop a synchronous loop. Boot the replacement now,
					// so the edit that fixes the loop runs warm.
					current.terminate()
					boot().catch(() => {})
					done({
						file,
						ok: false,
						ms: deadline,
						tests: [
							{
								name: '(runner)',
								state: 'fail',
								ms: deadline,
								errors: [{ message: `Stopped after ${deadline / 1000} s: the test never finished` }],
							},
						],
					})
				}, deadline)
			})
			current.removeEventListener('message', onMessage)
			resolve(result)
		} catch (error) {
			reject(error)
		} finally {
			clearTimeout(timer)
			active = false
			const next = queued
			queued = undefined
			if (next) execute(next)
		}
	}

	return {
		/** Starts the download early, e.g. when the reader focuses an example. */
		warm: () => (worker ? ready : boot()),
		/** Resolves with the verdict, or with undefined when a newer edit replaced this one. */
		run: (code, file) =>
			new Promise((resolve, reject) => {
				const job = { code, file, resolve, reject }
				if (!active) return execute(job)
				queued?.resolve(undefined)
				queued = job
			}),
	}
}
