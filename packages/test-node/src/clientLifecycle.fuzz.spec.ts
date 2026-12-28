// The shared setup keeps its own fork in memory for .fuzz.spec.ts files.
// These deterministic unit tests exercise the real snapshot wrapper with a fake HTTP server.
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { EIP1193RequestFn } from 'viem'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import type { SnapshotAutosaveMode } from './types.js'

class FakeServer extends EventEmitter {
	port = 19001
	listen = vi.fn((_port: number, _host: string, ready: () => void) => {
		ready()
		this.emit('listening')
	})
	close = vi.fn((done: (error?: Error) => void) => done())
	address() {
		return { port: this.port }
	}
}

const memory = vi.fn(({ fork }: { fork: { transport: unknown } }) => {
	const tevm = { forkTransport: fork.transport, extend: (extra: () => object): object => ({ ...tevm, ...extra() }) }
	const client = { transport: { tevm }, extend: (extra: () => object): object => ({ ...client, ...extra() }) }
	return client
})
const serve = vi.fn((_client: unknown) => new FakeServer())
let api: typeof import('./index.js')
let dir: string
let file: string
const chain = { method: 'eth_chainId' } as const
const upstream = vi.fn(async () => '0x2a')
const provider = { request: upstream as unknown as EIP1193RequestFn }
const transport = (autosave?: SnapshotAutosaveMode) =>
	api.createTestSnapshotTransport({
		transport: provider,
		test: { resolveSnapshotPath: () => file, ...(autosave ? { autosave } : {}) },
	})
const recording = () => Object.values(JSON.parse(fs.readFileSync(file, 'utf8')))
const fake = (http: unknown) => http as FakeServer

beforeAll(async () => {
	// The setup file already imported the real memory client. Re-import only the system under test.
	vi.resetModules()
	vi.doMock('@tevm/memory-client', () => ({ createMemoryClient: memory }))
	vi.doMock('tevm/server', () => ({ createServer: serve }))
	api = await import('./index.js')
})
afterAll(() => {
	vi.doUnmock('@tevm/memory-client')
	vi.doUnmock('tevm/server')
	vi.resetModules()
})
beforeEach(() => {
	vi.clearAllMocks()
	dir = fs.mkdtempSync(join(tmpdir(), 'tevm-client-'))
	file = join(dir, 'cache.json')
})
afterEach(() => {
	fs.rmSync(dir, { recursive: true, force: true })
})

it('validates a missing fork before consulting the filesystem', () => {
	const resolver = vi.fn(() => file)
	expect(() => api.createTestSnapshotClient({ test: { resolveSnapshotPath: resolver } })).toThrow(/Fork transport/)
	expect(resolver).not.toHaveBeenCalled()
})

it('aborts construction before allocating a client or server for malformed recordings', () => {
	fs.writeFileSync(file, '{')
	expect(() => transport()).toThrow(SyntaxError)
	expect(memory).not.toHaveBeenCalled()
	expect(serve).not.toHaveBeenCalled()
})

it('wraps only the fork transport and preserves a frozen block selection', () => {
	const fork = Object.freeze({ transport: provider, blockTag: 123n })
	api.createTestSnapshotClient({ fork, test: { resolveSnapshotPath: () => file } })
	expect(memory.mock.calls[0]?.[0].fork).toMatchObject({ blockTag: 123n })
	expect(memory.mock.calls[0]?.[0].fork.transport).not.toBe(provider)
	expect(fork.transport).toBe(provider)
})

it('constructs the RPC server with the same memory client that owns the wrapped fork', () => {
	const client = api.createTestSnapshotClient({
		fork: { transport: provider },
		test: { resolveSnapshotPath: () => file },
	})
	expect(serve.mock.calls[0]?.[0]).toBe(memory.mock.results[0]?.value)
	expect(client.transport).toBe(memory.mock.results[0]?.value.transport)
})

it('surfaces synchronous memory-client initialization failure without creating a server', () => {
	const failure = new Error('unsupported fork')
	memory.mockImplementationOnce(() => {
		throw failure
	})
	expect(() => transport()).toThrow(failure)
	expect(serve).not.toHaveBeenCalled()
})

it('rejects a memory client that failed to install a fork transport', () => {
	memory.mockImplementationOnce(() => ({
		transport: { tevm: { forkTransport: undefined, extend: () => ({}) } },
		extend: (extra: () => object) => ({ transport: { tevm: {} }, ...extra() }),
	}))
	expect(() => transport()).toThrow(/not a fork transport/)
})

it('exposes the wrapped request and manual flush through the extended node', async () => {
	const node = api.createTestSnapshotNode({
		fork: { transport: provider },
		test: { autosave: 'onSave', resolveSnapshotPath: () => file },
	})
	await node.forkTransport?.request(chain)
	expect(fs.existsSync(file)).toBe(false)
	await node.saveSnapshots()
	expect(recording()).toEqual(['0x2a'])
})

it('waits for explicit start before binding to an ephemeral localhost port', async () => {
	const { server } = transport()
	const http = fake(server.http)
	expect(http.listen).not.toHaveBeenCalled()
	await server.start()
	expect(http.listen).toHaveBeenCalledWith(0, 'localhost', expect.any(Function))
	expect(server.rpcUrl).toBe('http://localhost:19001')
})

it('accepts an asynchronous listening error and permits a fresh start', async () => {
	const { server } = transport()
	const http = fake(server.http)
	const failure = new Error('bind failed')
	http.listen.mockImplementationOnce(() => {
		queueMicrotask(() => http.emit('error', failure))
	})
	await expect(server.start()).rejects.toBe(failure)
	expect(server.rpcUrl).toBe('')
	await server.start()
	expect(http.listen).toHaveBeenCalledTimes(2)
	expect(server.rpcUrl).toBe('http://localhost:19001')
})

it('a synchronous listen failure leaves nothing to close', async () => {
	const { server } = transport()
	const http = fake(server.http)
	http.listen.mockImplementationOnce(() => {
		throw new Error('cannot listen')
	})
	await expect(server.start()).rejects.toThrow('cannot listen')
	await server.stop()
	expect(http.close).not.toHaveBeenCalled()
})

it('waits for close completion before resolving stop', async () => {
	const { server } = transport()
	await server.start()
	let finish = () => {}
	fake(server.http).close.mockImplementationOnce((done) => {
		finish = done
	})
	let stopped = false
	const pending = server.stop().then(() => {
		stopped = true
	})
	await Promise.resolve()
	expect(stopped).toBe(false)
	finish()
	await pending
	expect(stopped).toBe(true)
})

it('closes the server once when stop calls overlap', async () => {
	const { server } = transport()
	const http = fake(server.http)
	await server.start()
	let finish = () => {}
	http.close.mockImplementationOnce((done) => {
		finish = done
	})
	const both = Promise.all([server.stop(), server.stop()])
	await new Promise((resolve) => setImmediate(resolve))
	finish()
	await both
	expect(http.close).toHaveBeenCalledTimes(1)
	// A later cycle closes again.
	await server.start()
	await server.stop()
	expect(http.close).toHaveBeenCalledTimes(2)
})

it('keeps the active server after a close error so stop can be retried', async () => {
	const { server } = transport()
	const http = fake(server.http)
	await server.start()
	const failure = new Error('busy')
	http.close.mockImplementationOnce((done) => done(failure))
	await expect(server.stop()).rejects.toBe(failure)
	await server.start()
	expect(http.listen).toHaveBeenCalledTimes(1)
	await server.stop()
	expect(http.close).toHaveBeenCalledTimes(2)
})

it('refreshes the URL when a restarted server receives a new port', async () => {
	const { server } = transport()
	await server.start()
	await server.stop()
	fake(server.http).port = 21000
	await server.start()
	expect(server.rpcUrl).toBe('http://localhost:21000')
})

it('keeps the lifecycle of two clients sharing a snapshot file independent', async () => {
	const a = transport().server
	const b = transport().server
	fake(b.http).port = 21001
	await Promise.all([a.start(), b.start()])
	await a.stop()
	expect(fake(b.http).close).not.toHaveBeenCalled()
	expect(b.rpcUrl).toBe('http://localhost:21001')
	expect(a.rpcUrl).not.toBe(b.rpcUrl)
})

it('defaults to durable on-request recording before returning the first response', async () => {
	await transport().request(chain)
	expect(recording()).toEqual(['0x2a'])
})

it('flushes on stop even if the HTTP server never started', async () => {
	const t = transport('onStop')
	await t.request(chain)
	await t.server.stop()
	expect(recording()).toEqual(['0x2a'])
	expect(fake(t.server.http).close).not.toHaveBeenCalled()
})

it('makes the on-stop recording visible before initiating close', async () => {
	const t = transport('onStop')
	await t.server.start()
	await t.request(chain)
	fake(t.server.http).close.mockImplementationOnce((done) => {
		expect(recording()).toEqual(['0x2a'])
		done()
	})
	await t.server.stop()
	expect(fake(t.server.http).close).toHaveBeenCalledOnce()
})

it('keeps the server running and preserves edits when an on-stop flush fails', async () => {
	const t = transport('onStop')
	await t.server.start()
	await t.request(chain)
	fs.mkdirSync(file)
	await expect(t.server.stop()).rejects.toThrow()
	expect(fake(t.server.http).close).not.toHaveBeenCalled()
	fs.rmdirSync(file)
	await t.server.stop()
	expect(recording()).toEqual(['0x2a'])
	expect(fake(t.server.http).close).toHaveBeenCalledOnce()
})

it('does not overwrite later external changes when retrying a close after successful flush', async () => {
	const t = transport('onStop')
	await t.server.start()
	await t.request(chain)
	fake(t.server.http).close.mockImplementationOnce((done) => done(new Error('retry close')))
	await expect(t.server.stop()).rejects.toThrow('retry close')
	fs.writeFileSync(file, '{"external":true}')
	await t.server.stop()
	expect(recording()).toEqual([true])
})

it('allows a manual flush after stopping an onSave server without implicit writes', async () => {
	const t = transport('onSave')
	await t.server.start()
	await t.request(chain)
	await t.server.stop()
	expect(fs.existsSync(file)).toBe(false)
	await t.saveSnapshots()
	expect(recording()).toEqual(['0x2a'])
})

it('flushes requests made between two stops even without an HTTP restart', async () => {
	const t = transport('onStop')
	await t.server.start()
	await t.server.stop()
	expect(fs.existsSync(file)).toBe(false)
	await t.request(chain)
	await t.server.stop()
	expect(recording()).toEqual(['0x2a'])
	expect(fake(t.server.http).close).toHaveBeenCalledOnce()
})

it('replays a manual save through a new transport using the default autosave policy', async () => {
	const first = transport('onSave')
	await first.request(chain)
	await first.saveSnapshots()
	expect(await transport().request(chain)).toBe('0x2a')
	expect(upstream).toHaveBeenCalledOnce()
})

it('manual save is independent of server state and does not terminate the listener', async () => {
	const t = transport('onStop')
	await t.server.start()
	await t.request(chain)
	await t.saveSnapshots()
	expect(recording()).toEqual(['0x2a'])
	expect(fake(t.server.http).close).not.toHaveBeenCalled()
})

it('merges interleaved manual and automatic recordings from separate public wrappers', async () => {
	const manual = transport('onSave')
	const automatic = transport()
	await manual.request(chain)
	upstream.mockResolvedValueOnce('0x6')
	await automatic.request({ method: 'eth_protocolVersion' })
	await manual.saveSnapshots()
	expect(recording()).toEqual(['0x6', '0x2a'])
})
