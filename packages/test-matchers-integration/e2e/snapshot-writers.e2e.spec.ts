import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createTestSnapshotTransport } from '@tevm/test-node'
import { custom, type EIP1193RequestFn, type Hex, type Transport } from 'viem'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

type Args = { method: string; params?: readonly unknown[] }
type Autosave = 'onRequest' | 'onStop' | 'onSave'

const block = (tag: Hex | 'pending') => ({ method: 'eth_getBlockByNumber', params: [tag, false] }) as const
const result = (tag: string) => ({ number: tag, hash: `0x${'ab'.repeat(32)}` })
const isProbe = ({ method, params }: Args) =>
	method === 'eth_getBlockByNumber' && ['0x1', '0x2', 'pending'].includes(String(params?.[0]))

// Keep fork initialization separate from the explicit reads under test.
const mockUpstream = (failures = 0) => {
	const hits: string[] = []
	const request = async (args: Args) => {
		if (!isProbe(args)) {
			if (args.method === 'eth_getBlockByNumber') return { ...result('0x20'), transactions: [] }
			if (args.method === 'eth_blockNumber') return '0x20'
			return '0x1'
		}
		const tag = String(args.params?.[0])
		hits.push(tag)
		if (failures-- > 0) throw new Error('upstream offline')
		return result(tag)
	}
	return { hits, request }
}

describe('@tevm/test-node built ESM consumer', () => {
	let dir: string
	let path: string

	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), 'tevm-test-node-'))
		path = join(dir, 'rpc.snap.json')
	})
	afterEach(() => rmSync(dir, { recursive: true, force: true }))

	const connect = (
		provider: { request(args: Args): Promise<unknown> },
		{ shape = 'object', autosave = 'onSave' }: { shape?: 'object' | 'factory'; autosave?: Autosave } = {},
	) => {
		const source = provider as { request: EIP1193RequestFn }
		// Retain the exact object while supplying the config required by a viem transport.
		const factory: Transport = (opts) =>
			Object.assign(source, { config: custom(source)(opts).config, value: undefined })
		return createTestSnapshotTransport({
			transport: shape === 'factory' ? factory : source,
			test: { resolveSnapshotPath: () => path, autosave },
		})
	}

	const expectReplay = async (...tags: Hex[]) => {
		const offline = mockUpstream(Number.POSITIVE_INFINITY)
		const reader = connect(offline, { autosave: 'onSave' })
		for (const tag of tags) expect(await reader.request(block(tag))).toEqual(result(tag))
		expect(offline.hits).toEqual([])
	}

	it('keeps a previously saved response after a stale writer saves again', async () => {
		const first = connect(mockUpstream())
		const second = connect(mockUpstream())
		await first.request(block('0x1'))
		await first.saveSnapshots()
		await second.request(block('0x2'))
		await second.saveSnapshots()
		await first.saveSnapshots()
		await expectReplay('0x1', '0x2')
	})

	it.each(['sequential', 'concurrent'])('keeps both entries from %s autosaving writers', async (mode) => {
		// Both writers exist before either saves, so each starts with an empty snapshot.
		const a = connect(mockUpstream(), { autosave: 'onRequest' })
		const b = connect(mockUpstream(), { autosave: 'onRequest' })
		if (mode === 'concurrent') {
			await Promise.all([a.request(block('0x1')), b.request(block('0x2'))])
		} else {
			await a.request(block('0x1'))
			await b.request(block('0x2'))
		}
		await expectReplay('0x1', '0x2')
	})

	it.each([
		['onSave', 'saveSnapshots'],
		['onStop', 'server.stop'],
	] as const)('replays independently with %s after %s', async (autosave, _action) => {
		const writer = connect(mockUpstream(), { autosave })
		const peer = connect(mockUpstream(), { autosave })
		await peer.request(block('0x2'))
		await (autosave === 'onSave' ? peer.saveSnapshots() : peer.server.stop())
		await writer.request(block('0x1'))
		await (autosave === 'onSave' ? writer.saveSnapshots() : writer.server.stop())
		await expectReplay('0x1', '0x2')
	})

	it.each([
		{ name: 'forwards every uncached call', tag: 'pending', failures: 0, hits: 2 },
		{ name: 'retries after a failure, then caches', tag: '0x1', failures: 1, hits: 2 },
		{ name: 'serves cache hits without upstream', tag: '0x1', failures: 0, hits: 1 },
	] as const)('$name', async ({ tag, failures, hits }) => {
		const upstream = mockUpstream(failures)
		const transport = connect(upstream)
		if (failures) await expect(transport.request(block(tag))).rejects.toThrow('upstream offline')
		expect(await transport.request(block(tag))).toEqual(result(tag))
		expect(await transport.request(block(tag))).toEqual(result(tag))
		expect(upstream.hits).toHaveLength(hits)
	})

	it.each(['object', 'factory'] as const)(
		'preserves the receiver of a %s provider across misses and passthrough calls',
		async (shape) => {
			const upstream = mockUpstream()
			const receivers: unknown[] = []
			const provider = {
				request(this: unknown, args: Args) {
					if (isProbe(args)) receivers.push(this)
					return upstream.request(args)
				},
			}
			const client = connect(provider, { shape })
			await client.request(block('0x1'))
			await client.request(block('0x1'))
			await client.request(block('pending'))
			expect(upstream.hits).toEqual(['0x1', 'pending'])
			expect(receivers[0]).toBe(provider)
			expect(receivers[1]).toBe(provider)
		},
	)

	it('polls until a mined receipt is available and replays it on a fresh connection', async () => {
		const hash: Hex = `0x${'12'.repeat(32)}`
		const req = { method: 'eth_getTransactionReceipt', params: [hash] } as const
		const mined = { transactionHash: hash, status: '0x1' }
		const upstream = mockUpstream()
		let polls = 0
		const source = {
			request: async (args: Args) => {
				if (args.method !== 'eth_getTransactionReceipt') return upstream.request(args)
				if (++polls > 2) throw new Error('unexpected receipt lookup')
				return polls === 1 ? null : mined
			},
		}
		const client = connect(source)
		expect(await client.request(req)).toBeNull()
		expect(await client.request(req)).toEqual(mined)
		await client.saveSnapshots()
		expect(await connect(source).request(req)).toEqual(mined)
		expect(polls).toBe(2)
	})
	it('retries an explicit save against a repaired file without losing unrelated entries', async () => {
		const writer = connect(mockUpstream())
		await writer.request(block('0x1'))
		writeFileSync(path, '{unfinished')
		await expect(writer.saveSnapshots()).rejects.toThrow()
		expect(readFileSync(path, 'utf8')).toBe('{unfinished')
		writeFileSync(path, '{"external":"retained"}')
		await writer.saveSnapshots()
		expect(JSON.parse(readFileSync(path, 'utf8'))).toHaveProperty('external', 'retained')
		await expectReplay('0x1')
	})

	it('publishes the last conflicting response in save order, regardless of fetch order', async () => {
		const first = connect(mockUpstream())
		const upstream = mockUpstream()
		const updated = { ...result('0x1'), hash: `0x${'cd'.repeat(32)}` }
		const second = connect({
			request: async (args) => (isProbe(args) ? updated : upstream.request(args)),
		})
		expect(await first.request(block('0x1'))).toEqual(result('0x1'))
		expect(await second.request(block('0x1'))).toEqual(updated)
		await second.saveSnapshots()
		expect(await connect(mockUpstream(Infinity)).request(block('0x1'))).toEqual(updated)
		await first.saveSnapshots()
		await expectReplay('0x1')
	})

	it('keeps a loaded reader stable while a fresh reader sees an external replacement', async () => {
		const initial = connect(mockUpstream())
		await initial.request(block('0x1'))
		await initial.saveSnapshots()
		const previous = connect(mockUpstream(Infinity))
		const recorded = readFileSync(path, 'utf8')
		const updated = `0x${'ff'.repeat(32)}`
		writeFileSync(path, recorded.replace(result('0x1').hash, updated))
		expect(await previous.request(block('0x1'))).toEqual(result('0x1'))
		expect(await connect(mockUpstream(Infinity)).request(block('0x1'))).toEqual({ ...result('0x1'), hash: updated })
	})

	it('does not publish an onSave batch when the caller merely stops the server', async () => {
		const writer = connect(mockUpstream())
		await writer.request(block('0x1'))
		await writer.server.stop()
		const offline = mockUpstream(Infinity)
		await expect(connect(offline).request(block('0x1'))).rejects.toThrow('upstream offline')
		expect(offline.hits).toEqual(['0x1'])
		await writer.saveSnapshots()
		await expectReplay('0x1')
	})

	it('replays a persisted empty log result across equivalent address and topic orderings', async () => {
		const a: Hex = `0x${'11'.repeat(20)}`
		const b: Hex = `0x${'22'.repeat(20)}`
		const x: Hex = `0x${'aa'.repeat(32)}`
		const y: Hex = `0x${'bb'.repeat(32)}`
		const logs = (address: Hex[], topics: Hex[][]) =>
			({ method: 'eth_getLogs', params: [{ fromBlock: '0x1', toBlock: '0x2', address, topics }] }) as const
		const upstream = mockUpstream()
		let calls = 0
		const provider = {
			request: async (args: Args) => {
				if (args.method !== 'eth_getLogs') return upstream.request(args)
				if (++calls > 1) throw new Error('unexpected upstream log request')
				return []
			},
		}
		const writer = connect(provider)
		expect(await writer.request(logs([a, b], [[x, y]]))).toEqual([])
		await writer.saveSnapshots()
		expect(await connect(provider).request(logs([b, a], [[y, x]]))).toEqual([])
		expect(calls).toBe(1)
	})

	it('refreshes a legacy null receipt and replays the mined answer offline', async () => {
		const hash: Hex = `0x${'34'.repeat(32)}`
		const req = { method: 'eth_getTransactionReceipt', params: [hash] } as const
		const upstream = mockUpstream()
		const mined = { transactionHash: hash, status: '0x1' }
		let calls = 0
		const provider = {
			request: async (args: Args) => {
				if (args.method !== req.method) return upstream.request(args)
				calls++
				return mined
			},
		}
		const writer = connect(provider)
		await writer.request(req)
		await writer.saveSnapshots()
		const entries: Record<string, unknown> = JSON.parse(readFileSync(path, 'utf8'))
		const key = Object.keys(entries).find((entry) => entry.includes(hash))
		if (!key) throw new Error('missing receipt recording')
		entries[key] = null
		writeFileSync(path, JSON.stringify(entries))
		const reader = connect(provider)
		expect(await reader.request(req)).toEqual(mined)
		expect(calls).toBe(2)
		await reader.saveSnapshots()
		expect(await connect(provider).request(req)).toEqual(mined)
		expect(calls).toBe(2)
	})
})
