// The .fuzz.spec.ts suffix keeps the shared setup in memory. All recordings here are isolated unit fixtures.
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { EIP1193RequestFn } from 'viem'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createCachedTransport } from './createCachedTransport.js'
import { SnapshotManager } from './SnapshotManager.js'

type Probe = { method: string; params?: unknown[]; jsonrpc?: string }
const hash = `0x${'12'.repeat(32)}`
const address = `0x${'ab'.repeat(20)}`
const chain = { method: 'eth_chainId', jsonrpc: '2.0' }
const receipt = { method: 'eth_getTransactionReceipt', params: [hash], jsonrpc: '2.0' }
const operation = { ...receipt, method: 'eth_getUserOperationReceipt' }
const balance = (block: unknown): Probe => ({ method: 'eth_getBalance', params: [address, block] })
const head = { method: 'eth_blockNumber' }
let dir: string
let file: string
let manager: SnapshotManager
const open = () => new SnapshotManager(() => file)
const upstream = vi.fn<(_probe: Probe) => Promise<unknown>>()
function connect(store = manager) {
	const transport = createCachedTransport({ request: upstream as unknown as EIP1193RequestFn }, store, 'onRequest')
	return (probe: Probe, options?: { retryCount: number }) =>
		transport.request(probe as never, options) as Promise<unknown>
}
const disk = () => JSON.parse(fs.readFileSync(file, 'utf8'))
beforeEach(() => {
	dir = fs.mkdtempSync(join(tmpdir(), 'tevm-boundaries-'))
	file = join(dir, 'cache.json')
	manager = open()
	upstream.mockReset().mockRejectedValue(new Error('unexpected upstream request'))
})
afterEach(() => {
	vi.restoreAllMocks()
	fs.rmSync(dir, { recursive: true, force: true })
})

it('bypasses snapshot lookup entirely for a live head even with a stale recording', async () => {
	manager.set(JSON.stringify([null, head.method]), '0x1')
	const lookup = vi.spyOn(manager, 'has')
	upstream.mockResolvedValueOnce('0x2')
	expect(await connect()(head)).toBe('0x2')
	expect(lookup).not.toHaveBeenCalled()
	expect(fs.existsSync(file)).toBe(false)
})

it('does not implicitly flush unrelated dirty edits on a pass-through request', async () => {
	manager.set('manual', true)
	upstream.mockResolvedValueOnce('0x42')
	await connect()(balance('latest'))
	expect(fs.existsSync(file)).toBe(false)
	await manager.save()
	expect(disk()).toEqual({ manual: true })
})

it('forwards an unknown extension request intact without serializing its params', async () => {
	const extension = { method: 'test_extension', params: [1n] }
	upstream.mockResolvedValueOnce('ok')
	expect(await connect()(extension)).toBe('ok')
	expect(upstream.mock.calls[0]?.[0]).toBe(extension)
	expect(fs.existsSync(file)).toBe(false)
})

it('passes through an omitted block tag without calling the static key encoder', async () => {
	const read = { method: 'eth_getCode', params: [address] }
	upstream.mockResolvedValueOnce('0x00').mockResolvedValueOnce('0x01')
	const send = connect()
	expect(await send(read)).toBe('0x00')
	expect(await send(read)).toBe('0x01')
	expect(fs.existsSync(file)).toBe(false)
})

it('does not consult a range recording for a block-hash-only log query', async () => {
	const send = connect()
	upstream.mockResolvedValueOnce([]).mockResolvedValueOnce([{ blockHash: hash }])
	await send({ method: 'eth_getLogs', params: [{ fromBlock: '0x1', toBlock: '0x2' }] })
	expect(await send({ method: 'eth_getLogs', params: [{ blockHash: hash }] })).toEqual([{ blockHash: hash }])
	expect(Object.values(disk())).toEqual([[]])
})

it('allows two retry policies to share one recorded answer', async () => {
	upstream.mockResolvedValueOnce('0x1')
	const send = connect()
	await send(chain, { retryCount: 0 })
	expect(await send(chain, { retryCount: 5 })).toBe('0x1')
	expect(upstream).toHaveBeenCalledOnce()
})

it('keeps raw EIP-1193 and versioned JSON-RPC recording namespaces separate', async () => {
	const plain = { method: chain.method }
	upstream.mockResolvedValueOnce('0x1').mockResolvedValueOnce('0x2')
	const send = connect()
	await send(chain)
	await send(plain)
	const replay = connect(open())
	expect(await replay(plain)).toBe('0x2')
	expect(await replay(chain)).toBe('0x1')
})

it('uses the original key even when the upstream rewrites the request during execution', async () => {
	upstream.mockImplementationOnce(async (probe) => {
		probe.params = [address, '0x2']
		return '0x10'
	})
	await connect()(balance('0x1'))
	expect(await connect(open())(balance('0x1'))).toBe('0x10')
})

it('does not leak a moving balance into a previously recorded historical read', async () => {
	const send = connect()
	upstream.mockResolvedValueOnce('0x1').mockResolvedValueOnce('0x2')
	await send(balance('0x1'))
	await send(balance('pending'))
	expect(await send(balance('0x1'))).toBe('0x1')
	expect(Object.values(disk())).toEqual(['0x1'])
})

it('replays a log filter after reordering both emitters and alternatives on disk', async () => {
	const one = address
	const two = `0x${'cd'.repeat(20)}`
	const second = `0x${'34'.repeat(32)}`
	const logs = (address: string[], topics: string[]) => ({
		method: 'eth_getLogs',
		params: [{ address, topics: [null, topics], fromBlock: '0x1', toBlock: '0x2' }],
	})
	upstream.mockResolvedValueOnce([{ address: one }])
	await connect()(logs([one, two], [hash, second]))
	expect(await connect(open())(logs([two, one], [second, hash]))).toEqual([{ address: one }])
})

it('keeps user operation and transaction receipts independent for identical hash bytes', async () => {
	const send = connect()
	upstream.mockResolvedValueOnce({ transactionHash: hash }).mockResolvedValueOnce({ userOpHash: hash })
	await send(receipt)
	await send(operation)
	const replay = connect(open())
	expect(await replay(operation)).toEqual({ userOpHash: hash })
	expect(await replay(receipt)).toEqual({ transactionHash: hash })
})

it('records a failed execution receipt as final rather than polling it again', async () => {
	const reverted = { transactionHash: hash, status: '0x0', logs: [] }
	upstream.mockResolvedValueOnce(reverted)
	await connect()(receipt)
	expect(await connect(open())(receipt)).toEqual(reverted)
})

it('a pending receipt never triggers a save of unrelated pending edits', async () => {
	manager.set('manual', true)
	const save = vi.spyOn(manager, 'save')
	upstream.mockResolvedValueOnce(null)
	expect(await connect()(receipt)).toBeNull()
	expect(save).not.toHaveBeenCalled()
	expect(fs.existsSync(file)).toBe(false)
})

it('a failed legacy pending refresh leaves the original bytes available for another attempt', async () => {
	const key = JSON.stringify(['2.0', receipt.method, hash])
	const text = JSON.stringify({ [key]: null }, null, 4)
	fs.writeFileSync(file, text)
	upstream.mockRejectedValueOnce(new Error('timeout')).mockResolvedValueOnce({ transactionHash: hash })
	const send = connect(open())
	await expect(send(receipt)).rejects.toThrow('timeout')
	expect(fs.readFileSync(file, 'utf8')).toBe(text)
	await send(receipt)
	expect(disk()).toEqual({ [key]: { transactionHash: hash } })
})

it('retains an old pending entry until a non-null result replaces it', async () => {
	const key = JSON.stringify(['2.0', operation.method, hash])
	manager.set(key, null)
	await manager.save()
	upstream.mockResolvedValueOnce(null)
	const set = vi.spyOn(manager, 'set')
	expect(await connect()(operation)).toBeNull()
	expect(set).not.toHaveBeenCalled()
	expect(disk()).toEqual({ [key]: null })
})

it('does not classify nested nulls in a mined response as a pending receipt', async () => {
	const mined = { transactionHash: hash, contractAddress: null, to: address }
	upstream.mockResolvedValueOnce(mined)
	await connect()(receipt)
	expect(await connect(open())(receipt)).toEqual(mined)
})

it('does not publish a cache entry before the upstream request resolves', async () => {
	let release!: (value: string) => void
	upstream.mockReturnValueOnce(
		new Promise((resolve) => {
			release = resolve
		}),
	)
	const pending = connect()(chain)
	await manager.save()
	expect(fs.existsSync(file)).toBe(false)
	release('0x2a')
	await pending
	expect(Object.values(disk())).toEqual(['0x2a'])
})

it('holds the requesting promise until the autosave has completed', async () => {
	let release!: () => void
	let entered!: () => void
	const started = new Promise<void>((resolve) => {
		entered = resolve
	})
	vi.spyOn(manager, 'save').mockImplementationOnce(
		() =>
			new Promise<void>((resolve) => {
				release = resolve
				entered()
			}),
	)
	upstream.mockResolvedValueOnce('0x1')
	let done = false
	const result = connect()(chain).then((value) => {
		done = true
		return value
	})
	await started
	expect(done).toBe(false)
	release()
	expect(await result).toBe('0x1')
})

it('retries a failed recording together with the next successful cache miss', async () => {
	upstream.mockResolvedValueOnce('0x1').mockResolvedValueOnce('0x2')
	const send = connect()
	fs.mkdirSync(file)
	await expect(send(chain)).rejects.toThrow()
	fs.rmdirSync(file)
	await send(balance('0x1'))
	expect(Object.values(disk())).toEqual(['0x1', '0x2'])
})

it('does not replace a corrupt file with a newly fetched answer during autosave', async () => {
	fs.writeFileSync(file, '{broken')
	upstream.mockResolvedValueOnce('0x1')
	await expect(connect()(chain)).rejects.toThrow(SyntaxError)
	expect(fs.readFileSync(file, 'utf8')).toBe('{broken')
	fs.writeFileSync(file, '{"other":1}')
	await manager.save()
	expect(Object.values(disk())).toEqual([1, '0x1'])
})

it('keeps a previously opened replay stable after an outside writer replaces the recording', async () => {
	upstream.mockResolvedValueOnce('0x1')
	const send = connect()
	await send(chain)
	fs.writeFileSync(file, JSON.stringify({ [JSON.stringify(['2.0', chain.method])]: '0x2' }))
	expect(await send(chain)).toBe('0x1')
	expect(await connect(open())(chain)).toBe('0x2')
})

it('does not recreate a removed recording when serving an in-memory hit', async () => {
	upstream.mockResolvedValueOnce('0x1')
	const send = connect()
	await send(chain)
	fs.unlinkSync(file)
	expect(await send(chain)).toBe('0x1')
	expect(fs.existsSync(file)).toBe(false)
})

it('merges previously staged manual entries into an automatic cache-miss save', async () => {
	manager.set('note', { source: 'local' })
	upstream.mockResolvedValueOnce('0x1')
	await connect()(chain)
	expect(disk()).toEqual({ note: { source: 'local' }, [JSON.stringify(['2.0', chain.method])]: '0x1' })
})

it('propagates synchronous upstream exceptions without staging a response', async () => {
	const error = new Error('disconnected')
	upstream.mockImplementationOnce(() => {
		throw error
	})
	const set = vi.spyOn(manager, 'set')
	await expect(connect()(chain)).rejects.toBe(error)
	expect(set).not.toHaveBeenCalled()
})

it('fails before contacting the upstream when a cache key cannot be serialized', async () => {
	const circular: Record<string, unknown> = {}
	circular['self'] = circular
	await expect(connect()({ method: 'eth_estimateGas', params: [{}, '0x1', circular] })).rejects.toThrow(TypeError)
	expect(upstream).not.toHaveBeenCalled()
	expect(fs.existsSync(file)).toBe(false)
})
