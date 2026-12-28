#!/usr/bin/env node
/**
 * Reproducible microbenchmark suite for evmts/tevm-test:
 * measures @tevm/test-matchers hot-path throughput and @tevm/test-node
 * RPC snapshot cache + EVM snapshot/revert round-trip overhead.
 *
 * Method:
 *   1. Cold sample: the first call of every benchmark in the process is timed alone.
 *   2. Warmup rounds, then measured rounds. Rounds are interleaved: each round runs one
 *      batch of every benchmark, and the order rotates per round, so drift (GC, thermal,
 *      noisy neighbours) is spread across all benchmarks instead of biasing the last one.
 *   3. Parity gate (zero tolerance): every benchmarked function is checked against an
 *      independent oracle on deterministic vectors. One mismatch aborts with exit 1 and
 *      prints no timings, so a number is only ever reported for code that computes the
 *      right answer.
 *   4. Report min / median / p95 / p99 (R-7 quantiles) / IQR / CV / ops per second.
 *
 * Usage:
 *   node bench/run.mjs [--smoke] [--iterations <n>] [--json] [--help]
 */
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { performance } from 'node:perf_hooks'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { bytesToHex, getAddress, hexToBytes } from 'viem'

if (process.argv.includes('--help') || process.argv.includes('-h')) {
	console.log(`bench — Reproducible matcher & snapshot-node overhead benchmarks

Usage:
  node bench/run.mjs [options]

Options:
  --smoke            Fast CI smoke mode (fewer rounds, smaller batches, same parity gate)
  --iterations <n>   Measured rounds per benchmark (default: 40, smoke: 10)
  --json             Emit JSON report
  -h, --help         Show this help message

Every run must pass a zero-tolerance parity gate before it prints a number: each
benchmarked function is compared with an independent oracle and any mismatch exits
with status 1.`)
	process.exit(0)
}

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

const SMOKE = process.argv.includes('--smoke')
const JSON_OUT = process.argv.includes('--json')
const iterIdx = process.argv.indexOf('--iterations')
const ITERATIONS = iterIdx !== -1 ? Number(process.argv[iterIdx + 1]) : SMOKE ? 10 : 40
const WARMUP = SMOKE ? 3 : 8
const SYNC_BATCH = SMOKE ? 200 : 1000
const PARITY_VECTORS = SMOKE ? 200 : 1000
const PARITY_SEED = 0xbe7c4a11

if (!Number.isInteger(ITERATIONS) || ITERATIONS < 3) {
	throw new Error(`Invalid --iterations value: ${ITERATIONS}`)
}

// ---------------------------------------------------------------------------
// Statistics
// ---------------------------------------------------------------------------

function percentileSorted(sorted, q) {
	if (sorted.length === 1) return sorted[0]
	const pos = q * (sorted.length - 1)
	const lo = Math.floor(pos)
	const hi = Math.ceil(pos)
	if (lo === hi) return sorted[lo]
	return sorted[lo] + (pos - lo) * (sorted[hi] - sorted[lo])
}

function summarize(bench) {
	const sorted = [...bench.samples].sort((a, b) => a - b)
	const mean = sorted.reduce((sum, x) => sum + x, 0) / sorted.length
	const variance = sorted.reduce((sum, x) => sum + (x - mean) ** 2, 0) / Math.max(1, sorted.length - 1)
	const p50Us = percentileSorted(sorted, 0.5)
	const round = (x) => Number(x.toFixed(3))
	return {
		name: bench.name,
		iterations: sorted.length,
		warmup: WARMUP,
		batchSize: bench.batch,
		parityChecks: bench.parityChecks,
		coldUs: round(bench.coldUs),
		minUs: round(sorted[0]),
		p50Us: round(p50Us),
		p95Us: round(percentileSorted(sorted, 0.95)),
		p99Us: round(percentileSorted(sorted, 0.99)),
		iqrUs: round(percentileSorted(sorted, 0.75) - percentileSorted(sorted, 0.25)),
		cvPct: round((Math.sqrt(variance) / mean) * 100),
		opsPerSec: Math.round(1_000_000 / Math.max(p50Us, 1e-4)),
	}
}

// ---------------------------------------------------------------------------
// Deterministic parity vectors
// ---------------------------------------------------------------------------

function createSeededRng(seed) {
	let state = seed >>> 0
	return () => {
		state = (state + 0x6d2b79f5) >>> 0
		let t = Math.imul(state ^ (state >>> 15), 1 | state)
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296
	}
}

const rng = createSeededRng(PARITY_SEED)
const int = (n) => Math.floor(rng() * n)
const HEX = '0123456789abcdef'
const digits = (len) => Array.from({ length: len }, () => HEX[int(16)]).join('')
const randomCase = (s) => [...s].map((ch) => (rng() < 0.5 ? ch.toUpperCase() : ch.toLowerCase())).join('')

class ParityError extends Error {}
function parity(cond, msg) {
	if (!cond) throw new ParityError(`PARITY VIOLATION: ${msg}`)
}

const STRICT_HEX = /^0x[0-9a-fA-F]*$/
const ADDRESS = /^0x[0-9a-fA-F]{40}$/

/** Independent oracle for toBeAddress: shape regex, then all-lowercase or EIP-55 checksum. */
function oracleIsAddress(value, strict) {
	if (typeof value !== 'string' || !ADDRESS.test(value)) return false
	if (value.toLowerCase() === value || !strict) return true
	return getAddress(value.toLowerCase()) === value
}

function parityToBeAddress() {
	let checks = 0
	for (let i = 0; i < PARITY_VECTORS; i++) {
		const lower = `0x${digits(40)}`
		const candidates = [
			lower,
			getAddress(lower),
			`0x${randomCase(lower.slice(2))}`,
			`0x${digits(int(60))}`,
			lower.slice(2),
		]
		for (const value of candidates) {
			for (const strict of [true, false]) {
				const got = toBeAddress(value, { strict }).pass
				parity(got === oracleIsAddress(value, strict), `toBeAddress(${value}, strict=${strict}) = ${got}`)
				checks++
			}
		}
	}
	return checks
}

function parityToEqualAddress() {
	let checks = 0
	for (let i = 0; i < PARITY_VECTORS; i++) {
		const a = `0x${digits(40)}`
		const b = rng() < 0.5 ? a : `0x${digits(40)}`
		const left = rng() < 0.5 ? getAddress(a) : `0x${randomCase(a.slice(2))}`
		const right = rng() < 0.5 ? getAddress(b) : `0x${randomCase(b.slice(2))}`
		// Oracle: byte equality of the two 20-byte values.
		const expected = isDeepStrictEqual(hexToBytes(a), hexToBytes(b))
		parity(toEqualAddress(left, right).pass === expected, `toEqualAddress(${left}, ${right}) != ${expected}`)
		parity(toEqualAddress(right, left).pass === expected, `toEqualAddress(${right}, ${left}) != ${expected}`)
		checks += 2
	}
	return checks
}

function parityToBeHex() {
	let checks = 0
	for (let i = 0; i < PARITY_VECTORS; i++) {
		const body = digits(int(70))
		const value = rng() < 0.9 ? `0x${randomCase(body)}` : rng() < 0.5 ? body : `0x${body}zz`
		const size = int(36)
		// Oracle: strict hex regex, and exactly `size` whole bytes after the prefix.
		const isHex = STRICT_HEX.test(value)
		parity(toBeHex(value).pass === isHex, `toBeHex(${value}) != ${isHex}`)
		const sized = isHex && value.length === 2 * size + 2
		parity(toBeHex(value, { size }).pass === sized, `toBeHex(${value}, size=${size}) != ${sized}`)
		checks += 2
	}
	return checks
}

function parityToEqualHex() {
	let checks = 0
	for (let i = 0; i < PARITY_VECTORS; i++) {
		const a = digits(1 + int(64))
		const b = rng() < 0.5 ? '0'.repeat(int(8)) + a.replace(/^0+(?=.)/, '') : digits(1 + int(64))
		const left = `0x${randomCase(a)}`
		const right = `0x${randomCase(b)}`
		// Oracle (normalized mode): numeric equality, proved equivalent in verify/lean Hex.equalHex_iff_value_eq.
		const numeric = BigInt(`0x${a}`) === BigInt(`0x${b}`)
		parity(toEqualHex(left, right).pass === numeric, `toEqualHex(${left}, ${right}) != ${numeric}`)
		parity(toEqualHex(right, left).pass === numeric, `toEqualHex(${right}, ${left}) != ${numeric}`)
		// Oracle (exact mode): case-insensitive string equality.
		const exact = a === b
		parity(toEqualHex(left, right, { exact: true }).pass === exact, `toEqualHex(${left}, ${right}, exact) != ${exact}`)
		checks += 3
	}
	return checks
}

function randomJson(depth) {
	const roll = rng()
	if (depth === 0 || roll < 0.4) {
		const leaf = int(5)
		if (leaf === 0) return int(4)
		if (leaf === 1) return `0x${digits(2)}`
		if (leaf === 2) return rng() < 0.5
		if (leaf === 3) return null
		return BigInt(int(4))
	}
	if (roll < 0.7) return Array.from({ length: int(3) }, () => randomJson(depth - 1))
	return Object.fromEntries(Array.from({ length: int(3) }, (_, k) => [`k${k}`, randomJson(depth - 1)]))
}

function parityDeepEqual() {
	let checks = 0
	for (let i = 0; i < PARITY_VECTORS; i++) {
		const a = randomJson(3)
		const b = rng() < 0.5 ? structuredClone(a) : randomJson(3)
		const expected = isDeepStrictEqual(a, b)
		parity(deepEqual(a, b) === expected, `deepEqual mismatch on vector ${i}: expected ${expected}`)
		checks++
	}
	return checks
}

// ---------------------------------------------------------------------------
// Benchmarks
// ---------------------------------------------------------------------------

const rawAddr = '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266'
const checksumAddr = getAddress(rawAddr)
const hexShort = '0x123456789abcdef0'
const hexPadded = '0x000000000000000000000000000000000000000000000000123456789abcdef0'
const deepA = { from: checksumAddr, amount: 1000000000000000000n, logs: [{ index: 0, topics: [hexPadded] }] }
const deepB = { from: checksumAddr, amount: 1000000000000000000n, logs: [{ index: 0, topics: [hexPadded] }] }

const tempDir = mkdtempSync(join(tmpdir(), 'tevm-test-bench-'))
const snapFile = join(tempDir, 'bench.snap.json')
let upstreamDataCalls = 0
let pendingPolls = 0
// The node's own fork reads use block tags such as 'latest'; only hex block numbers are encoded.
const blockDigits = (block) =>
	typeof block === 'string' && STRICT_HEX.test(block) && block.length > 2
		? BigInt(block).toString(16).padStart(8, '0')
		: '00000000'
const upstreamAnswer = (addr, block) => `0x6000${String(addr).slice(2, 10).toLowerCase()}${blockDigits(block)}`
const stubTransport = {
	request: async ({ method, params = [] }) => {
		if (method === 'eth_chainId') return '0x1'
		if (method === 'eth_blockNumber') return '0x100'
		if (method === 'eth_getTransactionReceipt') {
			pendingPolls++
			return null
		}
		if (method === 'eth_getCode') {
			upstreamDataCalls++
			return upstreamAnswer(params[0], params[1])
		}
		return '0x0'
	},
}

const benches = []
let exitCode = 0
try {
	const snapshotTransport = createTestSnapshotTransport({
		transport: stubTransport,
		test: { resolveSnapshotPath: () => snapFile, autosave: 'onStop' },
	})
	const client = createTestSnapshotClient({
		fork: { transport: stubTransport },
		test: { resolveSnapshotPath: () => join(tempDir, 'node.snap.json'), autosave: 'onStop' },
	})
	await client.tevmReady()
	// Materialize the account locally so storage writes in the parity gate have a target.
	await client.tevmSetAccount({ address: checksumAddr, balance: 1n, nonce: 0n })
	const vm = await client.transport.tevm.getVm()
	const slotAddress = (() => {
		const bytes = hexToBytes(checksumAddr)
		return { bytes, toString: () => checksumAddr, equals: (o) => bytesToHex(o.bytes) === rawAddr }
	})()
	const slotKey = hexToBytes(hexPadded)

	async function parityCacheHit() {
		let checks = 0
		for (let i = 0; i < Math.min(PARITY_VECTORS, 200); i++) {
			const addr = `0x${digits(40)}`
			const block = `0x${(1 + int(0xffff)).toString(16)}`
			const request = { method: 'eth_getCode', params: [addr, block] }
			const before = upstreamDataCalls
			const first = await snapshotTransport.request(request)
			parity(upstreamDataCalls === before + 1, 'cache miss must call upstream exactly once')
			// Oracle: what the upstream returns for this request, computed without the cache.
			parity(first === upstreamAnswer(addr, block), `cached transport miss returned ${first}`)
			const again = await snapshotTransport.request({
				method: 'eth_getCode',
				params: [getAddress(addr), block.toUpperCase().replace('0X', '0x')],
			})
			parity(again === first, `cache hit returned ${again}, recorded ${first}`)
			parity(upstreamDataCalls === before + 1, 'cache hit must not call upstream')
			checks += 4
		}
		return checks
	}

	async function parityCheckpointRevert() {
		let checks = 0
		const root = async () => bytesToHex(await vm.stateManager.getStateRoot())
		for (let i = 0; i < Math.min(PARITY_VECTORS, 100); i++) {
			const before = await vm.stateManager.getStorage(slotAddress, slotKey)
			const rootBefore = await root()
			await vm.stateManager.checkpoint()
			await vm.stateManager.putStorage(slotAddress, slotKey, hexToBytes(`0x${digits(64)}`))
			await vm.stateManager.revert()
			const after = await vm.stateManager.getStorage(slotAddress, slotKey)
			// Oracle: the pre-checkpoint storage bytes and state root.
			parity(bytesToHex(after) === bytesToHex(before), `checkpoint+revert changed storage on vector ${i}`)
			parity((await root()) === rootBefore, `checkpoint+revert changed the state root on vector ${i}`)
			checks += 2
		}
		return checks
	}

	const add = (name, isAsync, batch, fn, parityFn) => benches.push({ name, isAsync, batch, fn, parityFn, samples: [] })
	add('@tevm/test-matchers toBeAddress(strict)', false, SYNC_BATCH, () => toBeAddress(checksumAddr), parityToBeAddress)
	add(
		'@tevm/test-matchers toEqualAddress',
		false,
		SYNC_BATCH,
		() => toEqualAddress(rawAddr, checksumAddr),
		parityToEqualAddress,
	)
	add('@tevm/test-matchers toBeHex(size=32)', false, SYNC_BATCH, () => toBeHex(hexPadded, { size: 32 }), parityToBeHex)
	add(
		'@tevm/test-matchers toEqualHex(normalized)',
		false,
		SYNC_BATCH,
		() => toEqualHex(hexShort, hexPadded),
		parityToEqualHex,
	)
	add('@tevm/test-matchers deepEqual(nested+BigInt)', false, SYNC_BATCH, () => deepEqual(deepA, deepB), parityDeepEqual)
	add(
		'@tevm/test-node snapshotTransport cache hit',
		true,
		SMOKE ? 20 : 100,
		() => snapshotTransport.request({ method: 'eth_getCode', params: [checksumAddr, '0x100'] }),
		parityCacheHit,
	)
	add(
		'@tevm/test-node stateManager checkpoint+revert',
		true,
		1,
		async () => {
			await vm.stateManager.checkpoint()
			await vm.stateManager.revert()
		},
		parityCheckpointRevert,
	)

	const liveRead = () => snapshotTransport.request({ method: 'eth_getCode', params: [checksumAddr, 'safe'] })
	add('@tevm/test-node moving block passthrough', true, SMOKE ? 10 : 100, liveRead, async () => {
		const before = upstreamDataCalls
		const expected = upstreamAnswer(checksumAddr, 'safe')
		parity((await liveRead()) === expected, 'moving-tag read returned the wrong code')
		parity((await liveRead()) === expected, 'repeat moving-tag read returned the wrong code')
		parity(upstreamDataCalls === before + 2, 'moving-tag reads must bypass the cache')
		return 3
	})

	let nextBlock = 0x100000
	const miss = () => snapshotTransport.request({ method: 'eth_getCode', params: [checksumAddr, hexBlock(nextBlock++)] })
	function hexBlock(n) {
		return `0x${n.toString(16)}`
	}
	add('@tevm/test-node record new historical code', true, SMOKE ? 10 : 50, miss, async () => {
		const before = upstreamDataCalls
		const first = nextBlock
		for (let i = 0; i < 8; i++) {
			parity((await miss()) === upstreamAnswer(checksumAddr, hexBlock(first + i)), 'wrong answer on cold read')
		}
		parity(upstreamDataCalls === before + 8, 'each distinct height must miss')
		return 9
	})

	const poll = () => snapshotTransport.request({ method: 'eth_getTransactionReceipt', params: [hexPadded] })
	add('@tevm/test-node pending receipt poll', true, SMOKE ? 10 : 100, poll, async () => {
		const before = pendingPolls
		parity((await poll()) === null, 'pending receipt poll must return null')
		parity((await poll()) === null, 'repeated pending receipt poll must return null')
		parity(pendingPolls === before + 2, 'pending receipt replayed from cache')
		return 3
	})

	const nestedCommit = async () => {
		await vm.stateManager.checkpoint()
		await vm.stateManager.checkpoint()
		await vm.stateManager.putStorage(slotAddress, slotKey, slotKey)
		await vm.stateManager.commit()
		await vm.stateManager.revert()
	}
	add('@tevm/test-node inner commit + outer revert', true, 1, nestedCommit, async () => {
		const before = bytesToHex(await vm.stateManager.getStorage(slotAddress, slotKey))
		const root = bytesToHex(await vm.stateManager.getStateRoot())
		await nestedCommit()
		parity(
			bytesToHex(await vm.stateManager.getStorage(slotAddress, slotKey)) === before,
			'nested rollback lost storage',
		)
		parity(bytesToHex(await vm.stateManager.getStateRoot()) === root, 'nested rollback changed state root')
		return 2
	})

	// 1. Cold sample: the first call of each benchmark, timed alone. The cache-hit benchmark's
	//    first call is the recording miss, which is the cold cost a test actually pays.
	for (const bench of benches) {
		const t0 = performance.now()
		if (bench.isAsync) await bench.fn()
		else bench.fn()
		bench.coldUs = (performance.now() - t0) * 1000
	}

	// 2. Interleaved warmup and measured rounds with a rotating start.
	const runBatch = async (bench) => {
		const t0 = performance.now()
		// Synchronous benchmarks are not awaited: an await would add a microtask per call.
		if (bench.isAsync) for (let b = 0; b < bench.batch; b++) await bench.fn()
		else for (let b = 0; b < bench.batch; b++) bench.fn()
		return ((performance.now() - t0) * 1000) / bench.batch
	}
	for (let round = 0; round < WARMUP + ITERATIONS; round++) {
		for (let k = 0; k < benches.length; k++) {
			const bench = benches[(round + k) % benches.length]
			const usPerOp = await runBatch(bench)
			if (round >= WARMUP) bench.samples.push(usPerOp)
		}
	}

	// 3. Parity gate (zero tolerance). It runs after the measured rounds because its thousands of
	//    random addresses fill viem's 8192-entry LRU caches, which slows the address benchmarks
	//    about tenfold (measured: toEqualAddress p50 18.6us with the gate first, 1.5us with it last). Nothing is printed unless the gate passes.
	let parityTotal = 0
	for (const bench of benches) {
		bench.parityChecks = await bench.parityFn()
		parityTotal += bench.parityChecks
	}

	const results = benches.map(summarize)
	if (JSON_OUT) {
		console.log(
			JSON.stringify(
				{
					mode: SMOKE ? 'smoke' : 'full',
					node: process.version,
					warmupRounds: WARMUP,
					measuredRounds: ITERATIONS,
					interleaved: true,
					parity: { seed: PARITY_SEED, checks: parityTotal, violations: 0 },
					results,
				},
				null,
				2,
			),
		)
	} else {
		console.log(`parity gate OK: ${parityTotal} oracle checks, 0 violations (seed=0x${PARITY_SEED.toString(16)})`)
		console.log(
			`tevm-test bench (${SMOKE ? 'smoke' : 'full'}, node ${process.version}, warmup=${WARMUP} rounds, measured=${ITERATIONS} rounds, interleaved):`,
		)
		const cell = (x) => String(x).padStart(9)
		for (const r of results) {
			console.log(
				`  ${r.name.padEnd(46)} cold=${cell(r.coldUs)}us  min=${cell(r.minUs)}us  p50=${cell(r.p50Us)}us  p95=${cell(r.p95Us)}us  p99=${cell(r.p99Us)}us  iqr=${cell(r.iqrUs)}us  cv=${String(r.cvPct).padStart(6)}%  ops/s=${r.opsPerSec.toLocaleString('en-US')}`,
			)
		}
	}
} catch (error) {
	if (!(error instanceof ParityError)) throw error
	console.error(error.message)
	console.error('benchmark aborted: no timings are reported for incorrect code')
	exitCode = 1
} finally {
	rmSync(tempDir, { recursive: true, force: true })
}
process.exit(exitCode)
