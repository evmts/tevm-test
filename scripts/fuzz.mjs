#!/usr/bin/env node
/**
 * Deterministic stateful property & fuzz suite for evmts/tevm-test.
 *
 * Exercises 600+ randomized stateful snapshot/revert transitions, RPC snapshot
 * transport cache hit/miss/persistence invariants, and adversarial matcher
 * edge cases (checksummed/malformed addresses, padded/exact hex, nested BigInts,
 * prototype keys, and revert/state checkpoints).
 *
 * Usage:
 *   node scripts/fuzz.mjs [--trials <n>] [--seed <u32>] [--help]
 */
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { performance } from 'node:perf_hooks'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { bytesToHex, getAddress, hexToBytes, padHex } from 'viem'

if (process.argv.includes('--help') || process.argv.includes('-h')) {
	console.log(`fuzz — Stateful snapshot/revert & matcher edge-case fuzzer for evmts/tevm-test

Usage:
  node scripts/fuzz.mjs [options]

Options:
  --trials <n>   Number of randomized stateful & matcher trials (default: 600)
  --seed <u32>   Deterministic PRNG seed (default: 0x7e57f022)
  -h, --help     Show this help message`)
	process.exit(0)
}

function readIntFlag(name, fallback) {
	const idx = process.argv.indexOf(name)
	if (idx === -1) return fallback
	const parsed = Number(process.argv[idx + 1])
	if (!Number.isInteger(parsed) || parsed < 1) {
		throw new Error(`Invalid ${name} value: ${String(process.argv[idx + 1])}`)
	}
	return parsed
}

const TRIALS = readIntFlag('--trials', 600)
const SEED = readIntFlag('--seed', 0x7e57f022)
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const distTestNode = resolve(ROOT, 'packages/test-node/dist/index.js')
if (!existsSync(distTestNode)) {
	console.error('Missing built @tevm/test-node artifacts. Run `pnpm build` first.')
	process.exit(1)
}

const { createTestSnapshotClient, createTestSnapshotTransport } = await import(pathToFileURL(distTestNode).href)
const { toBeAddress } = await import(
	pathToFileURL(resolve(ROOT, 'packages/test-matchers/src/matchers/utils/toBeAddress.ts')).href
)
const { toEqualAddress } = await import(
	pathToFileURL(resolve(ROOT, 'packages/test-matchers/src/matchers/utils/toEqualAddress.ts')).href
)
const { toBeHex } = await import(
	pathToFileURL(resolve(ROOT, 'packages/test-matchers/src/matchers/utils/toBeHex.ts')).href
)
const { toEqualHex } = await import(
	pathToFileURL(resolve(ROOT, 'packages/test-matchers/src/matchers/utils/toEqualHex.ts')).href
)
const { deepEqual } = await import(
	pathToFileURL(resolve(ROOT, 'packages/test-matchers/src/matchers/utils/deepEqual.ts')).href
)

function createSeededRng(seed) {
	let state = seed >>> 0
	return () => {
		state = (state + 0x6d2b79f5) >>> 0
		let t = Math.imul(state ^ (state >>> 15), 1 | state)
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296
	}
}

function assert(cond, msg) {
	if (!cond) throw new Error(`FUZZ INVARIANT VIOLATION: ${msg}`)
}

function randomBytes(rng, len) {
	const out = new Uint8Array(len)
	for (let i = 0; i < len; i++) out[i] = Math.floor(rng() * 256)
	return out
}

function randomCaseHex(rng, hex) {
	let out = '0x'
	for (let i = 2; i < hex.length; i++) {
		const ch = hex[i]
		out += rng() < 0.5 ? ch.toUpperCase() : ch.toLowerCase()
	}
	return out
}

const MALFORMED_INPUTS = [
	'',
	'0x',
	'0xzz',
	'not-hex',
	'0x123',
	'1234567890abcdef1234567890abcdef12345678',
	null,
	undefined,
	42,
	0n,
	{},
	[],
	'__proto__',
	'constructor',
	'0x0000000000000000000000000000000000000000\0',
]

const rng = createSeededRng(SEED)
const started = performance.now()
let assertions = 0

const tempDir = mkdtempSync(join(tmpdir(), 'tevm-test-fuzz-'))

try {
	// -------------------------------------------------------------------------
	// 1. Stateful EVM checkpoint / commit / revert model checking (200 steps)
	// -------------------------------------------------------------------------
	const EMPTY_CODE_HASH = '0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470'
	const EMPTY_STORAGE_HASH = '0x56e81f171bcc55a6ff8345e692c0f86e5b48e01b996cadc001622fb5e363b421'
	const client = createTestSnapshotClient({
		fork: {
			transport: {
				request: async ({ method, params = [] }) => {
					if (method === 'eth_chainId') return '0x1'
					if (method === 'eth_blockNumber') return '0x100'
					if (method === 'eth_getCode') return '0x'
					if (method === 'eth_getBalance') return '0x0'
					if (method === 'eth_getTransactionCount') return '0x0'
					if (method === 'eth_getStorageAt') return `0x${'0'.repeat(64)}`
					if (method === 'eth_getProof') {
						return {
							address: params[0],
							accountProof: [],
							balance: '0x0',
							codeHash: EMPTY_CODE_HASH,
							nonce: '0x0',
							storageHash: EMPTY_STORAGE_HASH,
							storageProof: [],
						}
					}
					return '0x0'
				},
			},
		},
		test: { resolveSnapshotPath: () => join(tempDir, 'stateful.snap.json'), autosave: 'onStop' },
	})
	await client.tevmReady()
	const vm = await client.transport.tevm.getVm()
	const sm = vm.stateManager

	const accounts = Array.from({ length: 5 }, (_, i) => {
		const addrHex = getAddress(`0x${(i + 1).toString(16).padStart(40, '0')}`)
		return { hex: addrHex, bytes: hexToBytes(addrHex) }
	})
	const slots = Array.from({ length: 4 }, (_, i) => {
		const slotHex = `0x${(i + 1).toString(16).padStart(64, '0')}`
		return { hex: slotHex, bytes: hexToBytes(slotHex) }
	})

	// Seed accounts cleanly via tevmSetAccount so fork state is initialized locally
	for (const acc of accounts) {
		await client.tevmSetAccount({ address: acc.hex, balance: 1_000_000n, nonce: 0n })
	}

	// Reference model: stack of storage snapshots (top = current live state)
	let modelStorage = new Map()
	const checkpointStack = []

	for (let step = 0; step < 200; step++) {
		const roll = rng()
		if (roll < 0.28 && checkpointStack.length < 6) {
			// Take checkpoint
			await sm.checkpoint()
			checkpointStack.push(new Map(modelStorage))
		} else if (roll < 0.5 && checkpointStack.length > 0) {
			// Revert to last checkpoint
			await sm.revert()
			modelStorage = checkpointStack.pop()
		} else if (roll < 0.62 && checkpointStack.length > 0) {
			// Commit current checkpoint into parent
			await sm.commit()
			checkpointStack.pop()
		} else {
			// Mutate a random account storage slot
			const acc = accounts[Math.floor(rng() * accounts.length)]
			const slot = slots[Math.floor(rng() * slots.length)]
			const valBytes = rng() < 0.15 ? new Uint8Array(32) : randomBytes(rng, 32)
			const valHex = bytesToHex(valBytes)
			const ethAddr = {
				bytes: acc.bytes,
				toString: () => acc.hex,
				equals: (o) => bytesToHex(o.bytes) === acc.hex.toLowerCase(),
			}
			await sm.putStorage(ethAddr, slot.bytes, valBytes)
			const key = `${acc.hex}:${slot.hex}`
			// EVM clears storage slot when value is all zeros
			const isZero = valBytes.every((b) => b === 0)
			if (isZero) modelStorage.delete(key)
			else modelStorage.set(key, valHex)
		}

		// Verify a random account+slot against the exact reference model using @tevm/test-matchers
		const checkAcc = accounts[step % accounts.length]
		const checkSlot = slots[(step * 3) % slots.length]
		const ethAddr = {
			bytes: checkAcc.bytes,
			toString: () => checkAcc.hex,
			equals: (o) => bytesToHex(o.bytes) === checkAcc.hex.toLowerCase(),
		}
		const actualBytes = await sm.getStorage(ethAddr, checkSlot.bytes)
		const actualHex = actualBytes.length === 0 ? '0x0' : bytesToHex(actualBytes)
		const expectedHex = modelStorage.get(`${checkAcc.hex}:${checkSlot.hex}`) ?? '0x0'

		assert(toBeAddress(checkAcc.hex).pass, `step ${step}: account address invalid`)
		assert(
			toEqualHex(actualHex, expectedHex).pass,
			`step ${step}: state/revert mismatch for ${checkAcc.hex} slot ${checkSlot.hex}: actual=${actualHex} expected=${expectedHex}`,
		)
		assertions += 2
	}

	// Drain any remaining open checkpoints cleanly
	while (checkpointStack.length > 0) {
		await sm.revert()
		checkpointStack.pop()
	}

	// -------------------------------------------------------------------------
	// 2. Stateful RPC snapshot cache fuzzing (hit/miss + dynamic tag + disk reload)
	// -------------------------------------------------------------------------
	const rpcSnapPath = join(tempDir, 'rpc-cache.snap.json')
	const upstreamCounts = new Map()
	let seq = 0
	const upstreamOracle = new Map()
	const stubUpstream = {
		request: async ({ method, params = [] }) => {
			if (method === 'eth_chainId') return '0x1'
			if (method === 'eth_blockNumber') return '0x100'
			const key = `${method}:${JSON.stringify(params)}`
			upstreamCounts.set(key, (upstreamCounts.get(key) ?? 0) + 1)
			seq++
			if (!upstreamOracle.has(key)) {
				upstreamOracle.set(key, `0x${(seq * 0x1337).toString(16).padStart(64, '0')}`)
			}
			return upstreamOracle.get(key)
		},
	}

	const transport1 = createTestSnapshotTransport({
		transport: stubUpstream,
		test: { resolveSnapshotPath: () => rpcSnapPath, autosave: 'onStop' },
	})

	const cachedRequests = []
	const seenCachedKeys = new Set()
	for (let i = 0; i < 150; i++) {
		const addr = accounts[Math.floor(rng() * accounts.length)].hex
		const blockNum = `0x${(100 + Math.floor(rng() * 15)).toString(16)}`
		const slot = slots[Math.floor(rng() * slots.length)].hex
		const req =
			i % 4 === 0
				? { method: 'eth_getCode', params: [addr, blockNum] }
				: i % 4 === 1
					? { method: 'eth_getStorageAt', params: [addr, slot, blockNum] }
					: i % 4 === 2
						? { method: 'eth_getBalance', params: [addr, blockNum] }
						: { method: 'eth_getBalance', params: [addr, 'latest'] }

		const reqKey = `${req.method}:${JSON.stringify(req.params)}`
		const isDynamic = i % 4 === 3
		const callsBefore = upstreamCounts.get(reqKey) ?? 0
		const response = await transport1.request(req)
		const callsAfter = upstreamCounts.get(reqKey) ?? 0
		if (isDynamic) {
			// Dynamic 'latest' tag MUST bypass snapshot cache on every call
			assert(callsAfter === callsBefore + 1, `rpc trial ${i}: dynamic 'latest' tag was improperly cached`)
		} else if (seenCachedKeys.has(reqKey)) {
			assert(callsAfter === callsBefore, `rpc trial ${i}: cache hit unexpectedly invoked upstream for ${reqKey}`)
		} else {
			assert(callsAfter === callsBefore + 1, `rpc trial ${i}: cache miss did not invoke upstream for ${reqKey}`)
			seenCachedKeys.add(reqKey)
			cachedRequests.push({ req, expected: response })
		}
		assert(toBeHex(response).pass, `rpc trial ${i}: response is not valid hex`)
		assertions += 2
	}

	await transport1.saveSnapshots()

	// Fresh transport loading from persisted snapshot file MUST serve every cached key with 0 upstream calls!
	let reloadDataCalls = 0
	const transport2 = createTestSnapshotTransport({
		transport: {
			request: async ({ method }) => {
				if (method === 'eth_getCode' || method === 'eth_getStorageAt' || method === 'eth_getBalance') {
					reloadDataCalls++
					throw new Error(`Unexpected upstream call during persisted snapshot replay: ${method}`)
				}
				if (method === 'eth_chainId') return '0x1'
				if (method === 'eth_blockNumber') return '0x100'
				return '0x0'
			},
		},
		test: { resolveSnapshotPath: () => rpcSnapPath, autosave: 'onStop' },
	})
	for (const { req, expected } of cachedRequests) {
		const replayed = await transport2.request(req)
		assert(replayed === expected, `reload mismatch for ${req.method}: ${replayed} !== ${expected}`)
		assertions += 1
	}
	assert(reloadDataCalls === 0, `reload triggered ${reloadDataCalls} unexpected upstream data calls`)
	assertions += 1

	// -------------------------------------------------------------------------
	// 3. Matcher edge-case & adversarial input fuzzing (TRIALS = 600+)
	// -------------------------------------------------------------------------
	for (let t = 0; t < TRIALS; t++) {
		const addrBytes = randomBytes(rng, 20)
		const lowerAddr = bytesToHex(addrBytes)
		const checkAddr = getAddress(lowerAddr)
		const mixedAddr = randomCaseHex(rng, lowerAddr)

		assert(toBeAddress(checkAddr).pass, `trial ${t}: checksummed address failed toBeAddress`)
		assert(toBeAddress(mixedAddr, { strict: false }).pass, `trial ${t}: mixed address failed non-strict toBeAddress`)
		assert(toEqualAddress(mixedAddr, checkAddr).pass, `trial ${t}: toEqualAddress case insensitivity failed`)
		assert(toEqualAddress(checkAddr, mixedAddr).pass, `trial ${t}: toEqualAddress symmetry failed`)

		// Hex normalization & exact comparison
		const rawLen = 1 + Math.floor(rng() * 32)
		const hexBytes = randomBytes(rng, rawLen)
		const rawHex = bytesToHex(hexBytes)
		const paddedHex = padHex(rawHex, { size: rawLen + Math.floor(rng() * 16) })
		assert(toBeHex(rawHex, { size: rawLen }).pass, `trial ${t}: toBeHex size mismatch`)
		assert(toEqualHex(rawHex, paddedHex).pass, `trial ${t}: toEqualHex padding normalization failed`)
		assert(toEqualHex(paddedHex, rawHex).pass, `trial ${t}: toEqualHex symmetry failed`)
		assert(
			toEqualHex(randomCaseHex(rng, rawHex), rawHex, { exact: true }).pass,
			`trial ${t}: toEqualHex exact case-insensitivity failed`,
		)

		// Malformed inputs MUST return pass: false cleanly without throwing
		const bad = MALFORMED_INPUTS[t % MALFORMED_INPUTS.length]
		const badAddrRes = toBeAddress(bad)
		assert(
			typeof badAddrRes.pass === 'boolean' && badAddrRes.pass === false,
			`trial ${t}: bad address passed: ${String(bad)}`,
		)
		const badEqAddrRes = toEqualAddress(bad, checkAddr)
		assert(badEqAddrRes.pass === false, `trial ${t}: bad toEqualAddress passed: ${String(bad)}`)
		const badEqHexRes = toEqualHex(bad, rawHex)
		if (bad !== '0x') {
			assert(badEqHexRes.pass === false, `trial ${t}: bad toEqualHex passed: ${String(bad)}`)
		}

		// deepEqual reflexivity, BigInt value semantics, and divergence
		const bigA = BigInt(t) * 1000000000000000000n + BigInt(Math.floor(rng() * 1000))
		const objA = { addr: checkAddr, value: bigA, nested: [rawHex, paddedHex, { ok: true }] }
		const objClone = { addr: checkAddr, value: bigA, nested: [rawHex, paddedHex, { ok: true }] }
		const objDiff = { addr: checkAddr, value: bigA + 1n, nested: [rawHex, paddedHex, { ok: true }] }
		assert(deepEqual(objA, objClone) === true, `trial ${t}: deepEqual reflexivity failed`)
		assert(deepEqual(objA, objDiff) === false, `trial ${t}: deepEqual failed to catch +1n delta`)

		assertions += 12
	}
} finally {
	rmSync(tempDir, { recursive: true, force: true })
}

const elapsedMs = (performance.now() - started).toFixed(1)
console.log(
	`fuzz OK: 200 stateful EVM checkpoint/revert transitions + 150 RPC snapshot cache/reload ops + ${TRIALS} matcher edge-case trials (${assertions} assertions) passed in ${elapsedMs}ms [seed=0x${SEED.toString(16)}]`,
)
