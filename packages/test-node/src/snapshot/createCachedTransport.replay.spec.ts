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

	it('replays hash-addressed logs without mixing blocks or filters', async () => {
		const logs = (blockHash: string, filter = {}) => ({ method: 'eth_getLogs', params: [{ blockHash, ...filter }] })
		const hash = `0x${'ab'.repeat(32)}`
		const upstream = vi.fn(async () => ['second'])
		upstream.mockResolvedValueOnce(['first'])
		const recording = startRun(upstream)
		expect(await recording.request(logs(hash) as never)).toEqual(['first'])
		expect(await recording.request(logs(`0x${'cd'.repeat(32)}`) as never)).toEqual(['second'])

		const offline = vi.fn(async () => Promise.reject(new Error('offline')))
		const replay = startRun(offline)
		expect(await replay.request(logs(`0x${'AB'.repeat(32)}`) as never)).toEqual(['first'])
		expect(offline).not.toHaveBeenCalled()
		await expect(replay.request(logs(hash, { topics: ['0xab'] }) as never)).rejects.toThrow('offline')
		await expect(replay.request(logs(hash, { fromBlock: '0x1', toBlock: '0x2' }) as never)).rejects.toThrow('offline')
	})

	it('keeps access-list overrides separate on disk and ignores ambiguous legacy keys', async () => {
		const to = '0x0000000000000000000000000000000000000001'
		const request = (...extra: unknown[]) => ({
			jsonrpc: '2.0',
			method: 'eth_createAccessList',
			params: [{ to }, '0x1', ...extra],
		})
		const oldKey = JSON.stringify(['2.0', 'eth_createAccessList', 'to', to, '0x1'])
		fs.writeFileSync(path.join(dir, 'run.snap.json'), JSON.stringify({ [oldKey]: 'legacy' }))
		const upstream = vi.fn(async () => 'plain')
		upstream.mockResolvedValueOnce('first').mockResolvedValueOnce('second')
		const recording = startRun(upstream)
		const first = request({ [to]: { balance: '0x1' } })
		const second = request({ [to]: { balance: '0x2' } })
		expect(await recording.request(first as never)).toBe('first')
		expect(await recording.request(second as never)).toBe('second')
		expect(await recording.request(request() as never)).toBe('plain')
		expect(upstream).toHaveBeenCalledTimes(3)

		const offline = vi.fn(async () => Promise.reject(new Error('offline')))
		const replay = startRun(offline)
		expect(await replay.request(second as never)).toBe('second')
		expect(await replay.request(request() as never)).toBe('plain')
		expect(await replay.request(first as never)).toBe('first')
		expect(offline).not.toHaveBeenCalled()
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

	describe.each(['eth_getTransactionReceipt', 'eth_getUserOperationReceipt'])('%s', (method) => {
		const hash = `0x${'12'.repeat(32)}`
		const req = { jsonrpc: '2.0', method, params: [hash] }
		const mined = { transactionHash: hash, status: '0x1' }
		it('polls through pending results and replays the first mined receipt offline', async () => {
			const upstream = vi
				.fn<() => Promise<unknown>>()
				.mockResolvedValueOnce(null)
				.mockResolvedValueOnce(null)
				.mockResolvedValue(mined)
			const writer = startRun(upstream)
			expect(await writer.request(req as never)).toBeNull()
			expect(fs.existsSync(path.join(dir, 'run.snap.json'))).toBe(false)
			expect(await writer.request(req as never)).toBeNull()
			expect(await writer.request(req as never)).toEqual(mined)
			expect(await writer.request(req as never)).toEqual(mined)
			expect(upstream).toHaveBeenCalledTimes(3)
			const offline = vi.fn(async () => Promise.reject(new Error('offline')))
			expect(await startRun(offline).request(req as never)).toEqual(mined)
			expect(offline).not.toHaveBeenCalled()
		})
		it('refreshes pending entries recorded by previous versions', async () => {
			const key = JSON.stringify(['2.0', method, hash])
			fs.writeFileSync(path.join(dir, 'run.snap.json'), JSON.stringify({ [key]: null }))
			const upstream = vi.fn(async () => mined)
			expect(await startRun(upstream).request(req as never)).toEqual(mined)
			expect(JSON.parse(fs.readFileSync(path.join(dir, 'run.snap.json'), 'utf8'))).toEqual({ [key]: mined })
			expect(await startRun(upstream).request(req as never)).toEqual(mined)
			expect(upstream).toHaveBeenCalledTimes(1)
		})
		it('never lets a late pending response replace a mined receipt', async () => {
			let release!: () => void
			const pending = new Promise<null>((resolve) => {
				release = () => resolve(null)
			})
			const upstream = vi.fn<() => Promise<unknown>>().mockReturnValueOnce(pending).mockResolvedValue(mined)
			const writer = startRun(upstream)
			const early = writer.request(req as never)
			expect(await writer.request(req as never)).toEqual(mined)
			release()
			expect(await early).toBeNull()
			expect(await writer.request(req as never)).toEqual(mined)
			expect(upstream).toHaveBeenCalledTimes(2)
		})
	})
})
