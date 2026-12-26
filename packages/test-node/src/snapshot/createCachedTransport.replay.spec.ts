import fs from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { EIP1193RequestFn } from 'viem'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createCachedTransport } from './createCachedTransport.js'
import { SnapshotManager } from './SnapshotManager.js'

const uncle = { method: 'eth_getUncleByBlockNumberAndIndex', params: ['0x1000000', '0x0'] }
const code = { method: 'eth_getCode', params: [`0x${'ab'.repeat(20)}`, '0x1000000'] }

describe('replaying recorded responses from disk', () => {
	let dir: string

	// Each call reads the snapshot file again, like a separate test run.
	const startRun = (upstream: (req: { method: string }) => Promise<unknown>) =>
		createCachedTransport(
			{ request: upstream as EIP1193RequestFn },
			new SnapshotManager(() => path.join(dir, 'run.snap.json')),
			'onRequest',
		)

	beforeEach(() => {
		dir = fs.mkdtempSync(path.join(tmpdir(), 'tevm-replay-'))
	})

	afterEach(() => {
		fs.rmSync(dir, { recursive: true, force: true })
	})

	afterAll(() => {
		// The shared setup file records its own fork requests next to this spec.
		fs.rmSync(path.join(__dirname, '__rpc_snapshots__', `${path.basename(__filename)}.snap.json`), { force: true })
	})

	// `null` is the regular answer for an uncle that does not exist, which is every uncle since the merge.
	it('replays a null response without asking upstream again', async () => {
		const upstream = vi.fn(async () => null)
		const recording = startRun(upstream)
		expect(await recording.request(uncle as never)).toBeNull()
		expect(await recording.request(uncle as never)).toBeNull()
		expect(upstream).toHaveBeenCalledTimes(1)

		const offline = vi.fn(async () => Promise.reject(new Error('offline')))
		expect(await startRun(offline).request(uncle as never)).toBeNull()
		expect(offline).not.toHaveBeenCalled()
	})

	it('records nothing for a failed request and recovers on the next one', async () => {
		const upstream = vi.fn<() => Promise<unknown>>().mockRejectedValueOnce(new Error('rate limited'))
		upstream.mockResolvedValue('0x6001')

		await expect(startRun(upstream).request(code as never)).rejects.toThrow('rate limited')
		const secondRun = startRun(upstream)
		expect(await secondRun.request(code as never)).toBe('0x6001')
		expect(await secondRun.request(code as never)).toBe('0x6001')
		expect(upstream).toHaveBeenCalledTimes(2)
	})

	it('passes the original options to the provider method without detaching it', async () => {
		const options = { retryCount: 0 }
		const provider = {
			value: '0x42',
			async request(_args: unknown, opts?: unknown) {
				expect(opts).toBe(options)
				return this.value
			},
		}
		const client = createCachedTransport(
			provider as { request: EIP1193RequestFn },
			new SnapshotManager(() => path.join(dir, 'options.json')),
			'onSave',
		)
		await expect(client.request(code as never, options)).resolves.toBe(provider.value)
		await expect(client.request({ method: 'eth_blockNumber' }, options)).resolves.toBe(provider.value)
	})
})
