import fs from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { EIP1193RequestFn, RpcUserOperation } from 'viem'
import { afterAll, describe, expect, it } from 'vitest'
import { createCachedTransport } from '../snapshot/createCachedTransport.js'
import { SnapshotManager } from '../snapshot/SnapshotManager.js'
import { ethMethodToCacheKey } from './ethMethodToCacheKey.js'
import { isCachedJsonRpcMethod } from './isCachedJsonRpcMethod.js'
import { normalizeTx } from './normalizeTx.js'
import { normalizeUserOperation } from './normalizeUserOperation.js'

// Deterministic property (fuzz) tests for the cache-key pipeline. The properties mirror
// the machine-checked models in verify/lean/TevmTestVerify/{CacheKey,RpcCache}.lean and
// verify/smt/proofs: keys ignore hex case, keys separate different requests, moving block
// tags are never cached, and a cache hit never reaches the upstream transport.
const RUNS = 500

const createRng = (seed: number) => {
	let state = seed >>> 0
	return () => {
		state = (state + 0x6d2b79f5) >>> 0
		let t = Math.imul(state ^ (state >>> 15), 1 | state)
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296
	}
}

const HEX = '0123456789abcdef'
const makeGen = (seed: number) => {
	const rng = createRng(seed)
	const int = (n: number) => Math.floor(rng() * n)
	const pick = <T>(xs: readonly T[]): T => xs[int(xs.length)] as T
	const hex = (bytes: number) => `0x${Array.from({ length: bytes * 2 }, () => HEX[int(16)]).join('')}` as `0x${string}`
	const quantity = () => `0x${(1 + int(0xfffff)).toString(16)}` as `0x${string}`
	const recase = (value: string) =>
		`0x${[...value.slice(2)].map((ch) => (rng() < 0.5 ? ch.toUpperCase() : ch.toLowerCase())).join('')}` as `0x${string}`
	return { rng, int, pick, hex, quantity, recase }
}
type Gen = ReturnType<typeof makeGen>

const MOVING_TAGS = ['latest', 'pending', 'safe', 'finalized'] as const

type AnyRequest = { jsonrpc: string; method: string; params: unknown[] }
const key = (request: AnyRequest) => ethMethodToCacheKey(request.method as 'eth_getBalance')(request as never)
const cached = (request: AnyRequest) => Boolean(isCachedJsonRpcMethod(request as never))

/** A random cacheable request plus a function that respells every hex field in another case. */
const cacheableRequest = (g: Gen): { request: AnyRequest; respell: () => AnyRequest; mutate: () => AnyRequest } => {
	const address = g.hex(20)
	const slot = g.hex(32)
	const hash = g.hex(32)
	const block = g.quantity()
	const index = g.quantity()
	const shapes: Array<(a: string, s: string, h: string, b: string, i: string) => AnyRequest> = [
		(a, _s, _h, b) => ({ jsonrpc: '2.0', method: 'eth_getBalance', params: [a, b] }),
		(a, _s, _h, b) => ({ jsonrpc: '2.0', method: 'eth_getCode', params: [a, b] }),
		(a, _s, _h, b) => ({ jsonrpc: '2.0', method: 'eth_getTransactionCount', params: [a, b] }),
		(a, s, _h, b) => ({ jsonrpc: '2.0', method: 'eth_getStorageAt', params: [a, s, b] }),
		(a, s, _h, b) => ({ jsonrpc: '2.0', method: 'eth_getProof', params: [a, [s], b] }),
		(_a, _s, _h, b) => ({ jsonrpc: '2.0', method: 'eth_getBlockByNumber', params: [b, false] }),
		(_a, _s, h) => ({ jsonrpc: '2.0', method: 'eth_getBlockByHash', params: [h, true] }),
		(_a, _s, h) => ({ jsonrpc: '2.0', method: 'eth_getTransactionByHash', params: [h] }),
		(_a, _s, h) => ({ jsonrpc: '2.0', method: 'eth_getTransactionReceipt', params: [h] }),
		(_a, _s, h, _b, i) => ({ jsonrpc: '2.0', method: 'eth_getTransactionByBlockHashAndIndex', params: [h, i] }),
		(_a, _s, _h, b, i) => ({ jsonrpc: '2.0', method: 'eth_getTransactionByBlockNumberAndIndex', params: [b, i] }),
		(a, _s, h, b) => ({
			jsonrpc: '2.0',
			method: 'eth_getBalance',
			params: [a, g.int(2) ? { blockHash: h } : { blockNumber: b }],
		}),
		(a, s, _h, b) => ({
			jsonrpc: '2.0',
			method: 'eth_getLogs',
			params: [{ fromBlock: b, toBlock: b, address: a, topics: [s, null] }],
		}),
		(a, s, _h, b) => ({ jsonrpc: '2.0', method: 'eth_estimateGas', params: [{ to: a, data: s }, b] }),
	]
	const shape = g.pick(shapes)
	// Object-form block tags are chosen inside the shape, so build it once and respell the result.
	const request = shape(address, slot, hash, block, index)
	const mapHex = (value: unknown, f: (hexValue: string) => string): unknown =>
		typeof value === 'string' && value.startsWith('0x')
			? f(value)
			: Array.isArray(value)
				? value.map((v) => mapHex(v, f))
				: value !== null && typeof value === 'object'
					? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, mapHex(v, f)]))
					: value
	const flip = (value: string) => {
		const at = 2 + g.int(value.length - 2)
		const digit = HEX[(HEX.indexOf(value[at] as string) + 1 + g.int(15)) % 16]
		return `${value.slice(0, at)}${digit}${value.slice(at + 1)}`
	}
	return {
		request,
		respell: () => ({ ...request, params: mapHex(request.params, g.recase) as unknown[] }),
		// Change exactly one hex field to a different value.
		mutate: () => {
			const fields: string[] = []
			mapHex(request.params, (v) => {
				fields.push(v)
				return v
			})
			const target = g.int(fields.length)
			let seen = -1
			return {
				...request,
				params: mapHex(request.params, (v) => {
					seen++
					return seen === target ? flip(v) : v
				}) as unknown[],
			}
		},
	}
}

describe('cache key (property)', () => {
	it('is invariant under hex case for every cacheable request', () => {
		const g = makeGen(0xc0de0001)
		for (let run = 0; run < RUNS; run++) {
			const { request, respell } = cacheableRequest(g)
			const other = respell()
			expect(cached(request), JSON.stringify(request)).toBe(true)
			expect(cached(other), JSON.stringify(other)).toBe(true)
			expect(key(other), JSON.stringify([request, other])).toBe(key(request))
		}
	})

	it('changes when any hex field changes value', () => {
		const g = makeGen(0xc0de0002)
		for (let run = 0; run < RUNS; run++) {
			const { request, mutate } = cacheableRequest(g)
			const other = mutate()
			expect(key(other), JSON.stringify([request, other])).not.toBe(key(request))
		}
	})

	it('never caches a request that names a moving block tag', () => {
		const g = makeGen(0xc0de0003)
		for (let run = 0; run < RUNS; run++) {
			const tag = g.pick(MOVING_TAGS)
			const address = g.hex(20)
			const requests: AnyRequest[] = [
				{ jsonrpc: '2.0', method: 'eth_getBalance', params: [address, tag] },
				{ jsonrpc: '2.0', method: 'eth_getCode', params: [address, tag] },
				{ jsonrpc: '2.0', method: 'eth_getTransactionCount', params: [address, tag] },
				{ jsonrpc: '2.0', method: 'eth_getStorageAt', params: [address, g.hex(32), tag] },
				{ jsonrpc: '2.0', method: 'eth_getProof', params: [address, [], tag] },
				{ jsonrpc: '2.0', method: 'eth_getBlockByNumber', params: [tag, false] },
				{ jsonrpc: '2.0', method: 'eth_estimateGas', params: [{ to: address }, tag] },
				{ jsonrpc: '2.0', method: 'eth_getLogs', params: [{ fromBlock: g.quantity(), toBlock: tag }] },
				{ jsonrpc: '2.0', method: 'eth_getLogs', params: [{ fromBlock: tag, toBlock: g.quantity() }] },
				{ jsonrpc: '2.0', method: 'eth_getBalance', params: [address] },
				{ jsonrpc: '2.0', method: 'eth_getBalance', params: [address, {}] },
			]
			for (const request of requests) expect(cached(request), JSON.stringify(request)).toBe(false)
		}
	})

	it('sorts OR-sets of log addresses and topics after normalizing case', () => {
		const g = makeGen(0xc0de0004)
		for (let run = 0; run < RUNS; run++) {
			const addresses = Array.from({ length: 2 + g.int(3) }, () => g.hex(20))
			const topics = Array.from({ length: 2 + g.int(3) }, () => g.hex(32))
			const block = g.quantity()
			const build = (a: string[], t: string[]): AnyRequest => ({
				jsonrpc: '2.0',
				method: 'eth_getLogs',
				params: [{ fromBlock: block, toBlock: block, address: a, topics: [t] }],
			})
			const shuffled = <T>(xs: T[]) => [...xs].sort(() => g.rng() - 0.5)
			const other = build(shuffled(addresses).map(g.recase), shuffled(topics).map(g.recase))
			expect(key(other)).toBe(key(build(addresses, topics)))
		}
	})
})

const USER_OP_FIELDS = [
	'callData',
	'callGasLimit',
	'maxFeePerGas',
	'maxPriorityFeePerGas',
	'nonce',
	'preVerificationGas',
	'sender',
	'signature',
	'verificationGasLimit',
	'initCode',
	'paymasterAndData',
	'factory',
	'factoryData',
	'paymaster',
	'paymasterData',
	'paymasterPostOpGasLimit',
	'paymasterVerificationGasLimit',
] as const
const TX_FIELDS = [
	'chainId',
	'data',
	'from',
	'gas',
	'gasPrice',
	'input',
	'maxFeePerBlobGas',
	'maxFeePerGas',
	'maxPriorityFeePerGas',
	'nonce',
	'to',
	'type',
	'value',
] as const

/** A random record over `fields`: each field is absent or one of a few small values, so collisions are likely. */
const randomRecord = (g: Gen, fields: readonly string[]) => {
	const record: Record<string, string> = {}
	for (const field of fields) if (g.rng() < 0.35) record[field] = `0x${HEX[1 + g.int(3)]}${HEX[g.int(2)]}`
	return record
}
const canonical = (record: Record<string, string>) =>
	JSON.stringify(Object.entries(record).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))

describe('labeled encodings (property)', () => {
	it('normalizeUserOperation is injective: equal keys imply equal user operations', () => {
		const g = makeGen(0xc0de0005)
		let equalPairs = 0
		for (let run = 0; run < RUNS * 4; run++) {
			const a = randomRecord(g, USER_OP_FIELDS)
			// Half the time derive b from a by moving one value to another field: the old collision shape.
			const b = g.rng() < 0.5 ? randomRecord(g, USER_OP_FIELDS) : { ...a }
			const present = Object.keys(b)
			if (present.length > 0 && g.rng() < 0.7) {
				const from = g.pick(present)
				const to = g.pick(USER_OP_FIELDS)
				const value = b[from] as string
				delete b[from]
				b[to] = value
			}
			const sameKey =
				JSON.stringify(normalizeUserOperation(a as unknown as RpcUserOperation)) ===
				JSON.stringify(normalizeUserOperation(b as unknown as RpcUserOperation))
			expect(sameKey, JSON.stringify([a, b])).toBe(canonical(a) === canonical(b))
			if (sameKey) equalPairs++
		}
		// The generator must produce both equal and unequal pairs or the property is vacuous.
		expect(equalPairs).toBeGreaterThan(0)
		expect(equalPairs).toBeLessThan(RUNS * 4)
	})

	it('normalizeTx is injective on scalar fields: equal keys imply equal transactions', () => {
		const g = makeGen(0xc0de0006)
		let equalPairs = 0
		for (let run = 0; run < RUNS * 4; run++) {
			const a = randomRecord(g, TX_FIELDS)
			const b = g.rng() < 0.5 ? randomRecord(g, TX_FIELDS) : { ...a }
			const present = Object.keys(b)
			if (present.length > 0 && g.rng() < 0.7) {
				const from = g.pick(present)
				const to = g.pick(TX_FIELDS)
				const value = b[from] as string
				delete b[from]
				b[to] = value
			}
			const sameKey = JSON.stringify(normalizeTx(a)) === JSON.stringify(normalizeTx(b))
			expect(sameKey, JSON.stringify([a, b])).toBe(canonical(a) === canonical(b))
			if (sameKey) equalPairs++
		}
		expect(equalPairs).toBeGreaterThan(0)
		expect(equalPairs).toBeLessThan(RUNS * 4)
	})
})

describe('cached transport (model-based)', () => {
	const dir = fs.mkdtempSync(path.join(tmpdir(), 'tevm-cache-key-fuzz-'))
	afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))

	it('matches the reference model: hits never reach upstream, misses call it exactly once', async () => {
		const g = makeGen(0xc0de0007)
		for (let trial = 0; trial < 40; trial++) {
			const snapshotPath = path.join(dir, `trial-${trial}.snap.json`)
			let upstreamCalls = 0
			const upstream = { request: (async () => `0x${(upstreamCalls++).toString(16)}`) as EIP1193RequestFn }
			const manager = new SnapshotManager(() => snapshotPath)
			const transport = createCachedTransport(upstream, manager, 'onSave')
			const model = new Map<string, string>()
			let modelCalls = 0
			const pool = Array.from({ length: 5 }, () => cacheableRequest(g))
			const recorded: Array<{ request: AnyRequest; response: unknown }> = []

			for (let step = 0; step < 40; step++) {
				const entry = g.pick(pool)
				const dynamic = g.rng() < 0.25
				const request: AnyRequest = dynamic
					? { jsonrpc: '2.0', method: 'eth_getBalance', params: [g.hex(20), g.pick(MOVING_TAGS)] }
					: g.rng() < 0.5
						? entry.respell()
						: entry.request
				const response = await transport.request(request as never)
				if (dynamic) {
					expect(response).toBe(`0x${(modelCalls++).toString(16)}`)
					continue
				}
				const k = key(entry.request)
				if (!model.has(k)) model.set(k, `0x${(modelCalls++).toString(16)}`)
				expect(response).toBe(model.get(k))
				recorded.push({ request, response })
			}
			expect(upstreamCalls).toBe(modelCalls)

			// Persist, reload with an upstream that fails, and replay every recorded request.
			await manager.save()
			const offline = {
				request: (async () => {
					throw new Error('replay reached upstream')
				}) as EIP1193RequestFn,
			}
			const replay = createCachedTransport(offline, new SnapshotManager(() => snapshotPath), 'onSave')
			for (const { request, response } of recorded) expect(await replay.request(request as never)).toBe(response)
		}
	})
})
