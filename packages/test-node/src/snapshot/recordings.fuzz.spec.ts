import fs from 'node:fs'
import fsPromises from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { custom, type EIP1193RequestFn } from 'viem'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SnapshotAutosaveMode } from '../types.js'
import { createCachedTransport } from './createCachedTransport.js'
import { SnapshotManager } from './SnapshotManager.js'

type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
type Draw = (limit: number) => number

// Seeded generator: every run explores the same cases, so a failure is reproducible.
const createDraw = (seed: number): Draw => {
	let state = seed >>> 0
	return (limit) => {
		state = (Math.imul(1664525, state) + 1013904223) >>> 0
		return Math.floor((state / 2 ** 32) * limit)
	}
}

const pick = <T>(draw: Draw, items: readonly [T, ...T[]]): T => items[draw(items.length)] ?? items[0]

const randomString = (draw: Draw): string =>
	Array.from({ length: draw(6) }, () =>
		pick(draw, ['a', 'Z', '0', '0x', ' ', '"', '\\', '\n', '\t', '\u0000', '\u2028', 'é', '漢', '🦄', '{', ']']),
	).join('')

const randomJson = (draw: Draw, depth: number): Json => {
	switch (draw(depth > 0 ? 7 : 5)) {
		case 0:
			return null
		case 1:
			return draw(2) === 0
		case 2:
			return draw(2_000_001) - 1_000_000
		case 3:
			return draw(10_000) / 8
		case 4:
			return randomString(draw)
		case 5:
			return Array.from({ length: draw(4) }, () => randomJson(draw, depth - 1))
		default:
			return Object.fromEntries(
				Array.from({ length: draw(4) }, (): [string, Json] => [randomString(draw), randomJson(draw, depth - 1)]),
			)
	}
}

const codeRequest = (address = `0x${'ab'.repeat(20)}`, block = '0x1000000') => ({
	jsonrpc: '2.0',
	method: 'eth_getCode',
	params: [address, block],
})

// The .fuzz.spec.ts suffix keeps the shared mock fork in memory. Only this suite owns the files below.
describe('snapshot folder behavior', () => {
	let dir: string
	let snapshotPath: string

	const open = (file = snapshotPath) => new SnapshotManager(() => file)
	const text = (file = snapshotPath): string => fs.readFileSync(file, 'utf-8')
	const disk = (file = snapshotPath): unknown => JSON.parse(text(file))
	const seedFile = (data: object) => fs.writeFileSync(snapshotPath, JSON.stringify(data))
	const unblock = () => fs.rmdirSync(snapshotPath)
	// A directory at the snapshot path makes save() fail on every platform.
	const block = () => fs.mkdirSync(snapshotPath)

	beforeEach(() => {
		dir = fs.mkdtempSync(path.join(tmpdir(), 'tevm-snapshot-behavior-'))
		snapshotPath = path.join(dir, 'test.snap.json')
	})

	afterEach(() => {
		vi.restoreAllMocks()
		fs.rmSync(dir, { recursive: true, force: true })
	})

	describe('SnapshotManager path resolution', () => {
		it('resolves the path once and keeps using it when the resolver would change its answer', async () => {
			const other = path.join(dir, 'other.snap.json')
			let target = snapshotPath
			const resolver = vi.fn(() => target)
			const manager = new SnapshotManager(resolver)
			target = other

			manager.set('k', 1)
			await manager.save()
			manager.set('k', 2)
			await manager.save()

			expect(resolver).toHaveBeenCalledTimes(1)
			expect(disk()).toEqual({ k: 2 })
			expect(fs.existsSync(other)).toBe(false)
		})

		it('propagates an error thrown by a custom resolver instead of falling back to the runner', () => {
			const error = new Error('no path available')
			expect(
				() =>
					new SnapshotManager(() => {
						throw error
					}),
			).toThrow(error)
		})

		it('merges overlapping saves made through different spellings of one path', async () => {
			const spellings = [
				snapshotPath,
				path.relative(process.cwd(), snapshotPath),
				[dir, 'nested', '..', 'test.snap.json'].join(path.sep),
			]
			const managers = spellings.map((file) => open(file))
			for (const [i, manager] of managers.entries()) manager.set(`k${i}`, i)
			await Promise.all(managers.map((manager) => manager.save()))

			expect(disk()).toEqual({ k0: 0, k1: 1, k2: 2 })
		})
	})

	describe('SnapshotManager loading', () => {
		it('reads a missing nested location without creating anything', () => {
			const manager = open(path.join(dir, 'a', 'b', 'test.snap.json'))

			expect(manager.has('k')).toBe(false)
			expect(fs.readdirSync(dir)).toEqual([])
		})

		it('refuses to start when the snapshot path cannot be read as a file', () => {
			fs.mkdirSync(snapshotPath)
			expect(() => open()).toThrow()
		})

		it.each([
			['null', null],
			['false', false],
			['zero', 0],
			['an empty string', ''],
		])('treats a stored %s as present', async (_label, value) => {
			const writer = open()
			writer.set('k', value)
			expect(writer.has('k')).toBe(true)
			await writer.save()

			const reader = open()
			expect(reader.has('k')).toBe(true)
			expect(reader.get('k')).toBe(value)
		})

		it('keeps lookalike keys distinct', async () => {
			const keys = ['', ' ', 'k', 'K', 'k ', '1', '01', 'é', 'e\u0301', '["2.0","m"]', '["2.0", "m"]']
			const writer = open()
			for (const [i, key] of keys.entries()) writer.set(key, i)
			await writer.save()

			const reader = open()
			expect(keys.map((key): unknown => reader.get(key))).toEqual(keys.map((_, i) => i))
		})
	})

	describe('SnapshotManager saving', () => {
		it('creates missing parent directories', async () => {
			const nested = path.join(dir, 'a', 'b', 'test.snap.json')
			const manager = open(nested)
			manager.set('k', 1)
			await manager.save()

			expect(disk(nested)).toEqual({ k: 1 })
		})

		it('writes indented JSON, updating entries in place and appending new ones for stable diffs', async () => {
			seedFile({ b: 1, a: 2 })
			const manager = open()
			manager.set('c', 4)
			manager.set('b', 3)
			await manager.save()

			expect(text()).toBe(JSON.stringify({ b: 3, a: 2, c: 4 }, null, 2))
		})

		it('leaves the file byte-for-byte alone when nothing was edited', async () => {
			const handFormatted = '{"k":   1}\n\n'
			fs.writeFileSync(snapshotPath, handFormatted)
			await open().save()

			expect(text()).toBe(handFormatted)
		})

		it('does not resurrect a deleted file from already-saved entries', async () => {
			const manager = open()
			manager.set('k', 1)
			await manager.save()
			fs.rmSync(snapshotPath)
			await manager.save()

			expect(fs.existsSync(snapshotPath)).toBe(false)
		})

		it('keeps separate files independent, even while one of them is failing', async () => {
			const otherPath = path.join(dir, 'other.snap.json')
			const broken = open()
			const healthy = open(otherPath)
			broken.set('broken', 1)
			healthy.set('healthy', 2)
			block()

			const results = await Promise.allSettled([broken.save(), healthy.save()])
			expect(results.map((result) => result.status)).toEqual(['rejected', 'fulfilled'])
			expect(disk(otherPath)).toEqual({ healthy: 2 })

			unblock()
			await broken.save()
			expect(disk()).toEqual({ broken: 1 })
		})
	})

	describe('SnapshotManager failure recovery', () => {
		it.each([
			['a bigint', (): unknown => 1n],
			[
				'a circular object',
				(): unknown => {
					const value: Record<string, unknown> = {}
					value['self'] = value
					return value
				},
			],
		] as const)('recovers after replacing %s without corrupting the original file', async (_label, create) => {
			seedFile({ before: 0 })
			const manager = open()
			manager.set('good', 1)
			manager.set('bad', create())

			await expect(manager.save()).rejects.toThrow()
			expect(disk()).toEqual({ before: 0 })
			expect(fs.readdirSync(dir)).toEqual(['test.snap.json'])

			manager.set('bad', '0x1')
			await manager.save()
			expect(disk()).toEqual({ before: 0, good: 1, bad: '0x1' })
		})

		it('does not let an unserializable entry block another manager queued on the same file', async () => {
			const bad = open()
			const good = open()
			bad.set('bad', BigInt(1))
			good.set('good', 1)

			const results = await Promise.allSettled([bad.save(), good.save()])
			expect(results.map((result) => result.status)).toEqual(['rejected', 'fulfilled'])
			expect(disk()).toEqual({ good: 1 })
		})

		it('removes a partially written temp file and reports the original write error', async () => {
			seedFile({ old: 1 })
			const manager = open()
			manager.set('new', 2)
			const error = new Error('disk full')
			const hook = vi.spyOn(fsPromises, 'writeFile').mockImplementationOnce(async (file) => {
				if (typeof file !== 'string' || path.dirname(file) !== dir) throw new Error('unexpected write target')
				fs.writeFileSync(file, '{"par')
				throw error
			})

			await expect(manager.save()).rejects.toBe(error)
			hook.mockRestore()
			expect(disk()).toEqual({ old: 1 })
			expect(fs.readdirSync(dir)).toEqual(['test.snap.json'])
			expect(manager.get('new')).toBe(2)

			await manager.save()
			expect(disk()).toEqual({ old: 1, new: 2 })
		})

		it('retries after the parent directory could not be created', async () => {
			const parent = path.join(dir, 'nested')
			const nested = path.join(parent, 'test.snap.json')
			const manager = open(nested)
			manager.set('k', 1)
			fs.writeFileSync(parent, 'in the way')

			await expect(manager.save()).rejects.toThrow()
			expect(fs.readFileSync(parent, 'utf-8')).toBe('in the way')

			fs.rmSync(parent)
			await manager.save()
			expect(disk(nested)).toEqual({ k: 1 })
		})
	})

	describe('SnapshotManager properties', () => {
		it('round-trips generated JSON entries and rewrites them to identical bytes', async () => {
			const draw = createDraw(0xc0de)
			for (let round = 0; round < 60; round++) {
				const file = path.join(dir, `round-${round}.json`)
				const entries = new Map<string, Json>()
				const count = 1 + draw(8)
				for (let i = 0; i < count; i++) entries.set(randomString(draw), randomJson(draw, 3))

				const writer = open(file)
				for (const [key, value] of entries) writer.set(key, value)
				await writer.save()
				const bytes = text(file)

				const reader = open(file)
				for (const [key, value] of entries) {
					expect(reader.has(key), `round ${round}, key ${JSON.stringify(key)}`).toBe(true)
					expect(reader.get(key), `round ${round}, key ${JSON.stringify(key)}`).toEqual(value)
				}

				// Setting the same values again, in any order, must not churn the file.
				for (const [key, value] of [...entries].reverse()) reader.set(key, value)
				await reader.save()
				expect(text(file), `round ${round}`).toBe(bytes)
			}
		})

		it('matches a reference model across edits, saves, failed saves, restarts and outside writers', async () => {
			const draw = createDraw(0xbeef)
			const keys = Array.from({ length: 7 }, (_, i) => `key-${i}`)
			let subject = open()
			let memory = new Map<string, number>()
			const unsaved = new Map<string, number>()
			const stored = new Map<string, number>()

			for (let step = 0; step < 400; step++) {
				const operation = draw(10)
				const key = `key-${draw(keys.length)}`
				if (operation < 5) {
					subject.set(key, step)
					memory.set(key, step)
					unsaved.set(key, step)
				} else if (operation < 7) {
					await subject.save()
					for (const [name, value] of unsaved) stored.set(name, value)
					unsaved.clear()
				} else if (operation === 7 && unsaved.size > 0) {
					const error = new Error(`rename failed at step ${step}`)
					const hook = vi.spyOn(fsPromises, 'rename').mockRejectedValueOnce(error)
					await expect(subject.save()).rejects.toBe(error)
					hook.mockRestore()
				} else if (operation === 8) {
					subject = open()
					memory = new Map(stored)
					unsaved.clear()
				} else if (operation === 9) {
					const outsider = open()
					outsider.set(key, step)
					await outsider.save()
					stored.set(key, step)
				}

				const label = `step ${step}, operation ${operation}`
				expect(
					keys.map((name): unknown => subject.get(name)),
					label,
				).toEqual(keys.map((name) => memory.get(name)))
				expect(
					keys.map((name) => subject.has(name)),
					label,
				).toEqual(keys.map((name) => memory.has(name)))
				expect(fs.existsSync(snapshotPath) ? disk() : {}, label).toEqual(Object.fromEntries(stored))
			}
			expect(fs.readdirSync(dir)).toEqual(['test.snap.json'])
		})
	})

	describe('createCachedTransport', () => {
		type Probe = { jsonrpc?: string; method: string; params?: readonly unknown[]; id?: number }
		const connect = (
			request: (probe: Probe) => Promise<unknown>,
			autosave: SnapshotAutosaveMode = 'onRequest',
			manager = open(),
		) => {
			// The fake upstream accepts raw JSON-RPC envelopes, including ids outside viem's schema.
			const provider = { request } as { request: EIP1193RequestFn }
			return createCachedTransport(provider, manager, autosave) as { request(probe: Probe): Promise<unknown> }
		}
		const createOffline = () => vi.fn().mockRejectedValue(new Error('offline'))

		it.each(['onStop', 'onSave'] as const)('leaves persistence to the caller in %s mode', async (autosave) => {
			const manager = open()
			const client = connect(vi.fn().mockResolvedValue('0x6001'), autosave, manager)
			expect(await client.request(codeRequest())).toBe('0x6001')
			expect(fs.existsSync(snapshotPath)).toBe(false)

			await manager.save()
			const offline = createOffline()
			expect(await connect(offline).request(codeRequest())).toBe('0x6001')
			expect(offline).not.toHaveBeenCalled()
		})

		it('saves once per recorded response in onRequest mode, not on cache hits', async () => {
			const manager = open()
			const save = vi.spyOn(manager, 'save')
			const client = connect(vi.fn().mockResolvedValue('0x6001'), 'onRequest', manager)

			await client.request(codeRequest())
			await client.request(codeRequest())
			await client.request(codeRequest())
			expect(save).toHaveBeenCalledTimes(1)
		})

		it('does not mix up hash-only and full-transaction responses for one block', async () => {
			const request = (full: boolean) => ({
				jsonrpc: '2.0',
				method: 'eth_getBlockByNumber',
				params: ['0x1000000', full],
			})
			const hashes = { number: '0x1000000', transactions: ['0x01'] }
			const complete = { number: '0x1000000', transactions: [{ hash: '0x01' }] }
			const recording = connect(vi.fn().mockResolvedValueOnce(hashes).mockResolvedValueOnce(complete))
			await recording.request(request(false))
			await recording.request(request(true))

			const replay = connect(createOffline())
			expect(await replay.request(request(true))).toEqual(complete)
			expect(await replay.request(request(false))).toEqual(hashes)
		})

		it('ignores the JSON-RPC request id when looking up a recording', async () => {
			const upstream = vi.fn().mockResolvedValue('0x6001')
			const client = connect(upstream)
			await client.request({ ...codeRequest(), id: 1 })

			expect(await client.request({ ...codeRequest(), id: 2 })).toBe('0x6001')
			expect(upstream).toHaveBeenCalledTimes(1)
		})

		it('shares recordings between transports that use one manager before anything is saved', async () => {
			const manager = open()
			const offline = createOffline()
			await connect(vi.fn().mockResolvedValue('0x6001'), 'onStop', manager).request(codeRequest())

			expect(await connect(offline, 'onStop', manager).request(codeRequest())).toBe('0x6001')
			expect(offline).not.toHaveBeenCalled()
		})

		it('replays a hand-edited recording in place of the original answer', async () => {
			await connect(vi.fn().mockResolvedValue('0x6001')).request(codeRequest())
			const recorded = text()
			expect(recorded).toContain('"0x6001"')
			fs.writeFileSync(snapshotPath, recorded.replace('"0x6001"', '"0x6002"'))

			expect(await connect(createOffline()).request(codeRequest())).toBe('0x6002')
		})

		it('accepts a viem transport factory as the upstream', async () => {
			const address: `0x${string}` = `0x${'ab'.repeat(20)}`
			const request = vi.fn().mockResolvedValue('0x6001')
			const client = createCachedTransport(custom({ request }, { retryCount: 0 }), open(), 'onRequest')

			expect(await client.request({ method: 'eth_getCode', params: [address, '0x1000000'] })).toBe('0x6001')
			expect(await client.request({ method: 'eth_getCode', params: [address, '0x1000000'] })).toBe('0x6001')
			expect(request).toHaveBeenCalledTimes(1)
		})

		it('persists every response of a concurrent burst', async () => {
			const requests = Array.from({ length: 20 }, (_, i) => codeRequest(undefined, `0x${(i + 1).toString(16)}`))
			const upstream = vi.fn()
			for (const i of requests.keys()) upstream.mockResolvedValueOnce(`0x60${i}`)
			const client = connect(upstream)
			const answers = await Promise.all(requests.map((request) => client.request(request)))
			expect(answers).toEqual(requests.map((_, i) => `0x60${i}`))

			const replay = connect(createOffline())
			expect(await Promise.all(requests.map((request) => replay.request(request)))).toEqual(answers)
		})

		it('keeps a recorded answer when an overlapping identical request fails later', async () => {
			let fail!: (error: Error) => void
			const stalled = new Promise<never>((_resolve, reject) => {
				fail = reject
			})
			const client = connect(vi.fn().mockReturnValueOnce(stalled).mockResolvedValue('0x6001'))
			const early = expect(client.request(codeRequest())).rejects.toThrow('socket closed')
			expect(await client.request(codeRequest())).toBe('0x6001')
			fail(new Error('socket closed'))
			await early

			expect(await connect(createOffline()).request(codeRequest())).toBe('0x6001')
		})

		it('does not lose a fetched response when its autosave fails', async () => {
			const manager = open()
			const provider = vi.fn().mockResolvedValueOnce('0x6001').mockRejectedValue(new Error('unexpected retry'))
			const client = connect(provider, 'onRequest', manager)
			block()
			await expect(client.request(codeRequest())).rejects.toThrow()
			expect(await client.request(codeRequest())).toBe('0x6001')
			expect(provider).toHaveBeenCalledTimes(1)
			unblock()
			await manager.save()

			expect(await connect(createOffline()).request(codeRequest())).toBe('0x6001')
		})

		it('fetches each cacheable request once across generated traces and restarts', async () => {
			const draw = createDraw(0xf00d)
			const recorded = new Map<string, string>()
			let calls = 0
			const upstream = vi.fn().mockImplementation(async () => `0x${(++calls).toString(16)}`)
			let client = connect(upstream)

			for (let step = 0; step < 300; step++) {
				if (draw(12) === 0) client = connect(upstream)
				const before = calls
				if (draw(5) === 0) {
					const answer = await client.request({ jsonrpc: '2.0', method: 'eth_blockNumber', params: [] })
					expect(answer, `step ${step}`).toBe(`0x${(before + 1).toString(16)}`)
					continue
				}
				const address = `0x${pick(draw, ['11', '22', '33', '44']).repeat(20)}`
				const blockNumber = pick(draw, ['0x1', '0x10', '0x100'])
				const id = `${address}:${blockNumber}`
				const known = recorded.get(id)
				const expected = known ?? `0x${(before + 1).toString(16)}`
				recorded.set(id, expected)

				expect(await client.request(codeRequest(address, blockNumber)), `step ${step}`).toBe(expected)
				expect(calls - before, `step ${step}`).toBe(known === undefined ? 1 : 0)
			}
		})

		it('tracks interleaved receipts independently until each one is mined', async () => {
			const draw = createDraw(0xface)
			const receipts = Array.from({ length: 8 }, (_, i) => {
				const hash = `0x${(i + 1).toString(16).padStart(64, '0')}`
				return {
					request: { jsonrpc: '2.0', method: 'eth_getTransactionReceipt', params: [hash] },
					mined: { transactionHash: hash, status: '0x1' },
					pendingPolls: draw(4),
					polls: 0,
				}
			})

			for (let step = 0; step < 160; step++) {
				const receipt = receipts[draw(receipts.length)]
				if (receipt === undefined) throw new Error('receipt index out of range')
				const isMined = receipt.polls >= receipt.pendingPolls
				const alreadyRecorded = receipt.polls > receipt.pendingPolls
				const answer = isMined ? receipt.mined : null
				const upstream = vi.fn().mockResolvedValue(answer)

				// A new client per step replays from disk, so a pending answer must never have been stored.
				expect(await connect(upstream).request(receipt.request), `step ${step}`).toEqual(answer)
				expect(upstream, `step ${step}`).toHaveBeenCalledTimes(alreadyRecorded ? 0 : 1)
				receipt.polls++
			}
		})
	})
})
