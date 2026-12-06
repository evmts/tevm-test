#!/usr/bin/env node
/**
 * Reproducible microbenchmark suite for evmts/tevm-test:
 * measures @tevm/test-matchers hot-path throughput and @tevm/test-node
 * RPC snapshot cache + EVM snapshot/revert round-trip overhead.
 *
 * Follows evmts/benchmark-methodology: explicit warmup, R-7 p50/p95/p99 + IQR + ops/sec.
 *
 * Usage:
 *   node bench/run.mjs [--smoke] [--iterations <n>] [--json] [--help]
 */
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { performance } from 'node:perf_hooks'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { getAddress } from 'viem'

if (process.argv.includes('--help') || process.argv.includes('-h')) {
	console.log(`bench — Reproducible matcher & snapshot-node overhead benchmarks

Usage:
  node bench/run.mjs [options]

Options:
  --smoke            Fast CI smoke mode
  --iterations <n>   Measured iterations per benchmark (default: 40, smoke: 10)
  --json             Emit JSON report
  -h, --help         Show this help message`)
	process.exit(0)
}

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const distTestNode = resolve(ROOT, 'packages/test-node/dist/index.js')
if (!existsSync(distTestNode)) {
	console.error('Missing built @tevm/test-node artifacts. Run `pnpm build` first.')
	process.exit(1)
}

const { createTestSnapshotNode, createTestSnapshotTransport } = await import(pathToFileURL(distTestNode).href)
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

if (!Number.isInteger(ITERATIONS) || ITERATIONS < 3) {
	throw new Error(`Invalid --iterations value: ${ITERATIONS}`)
}

function percentileSorted(sorted, q) {
	if (sorted.length === 1) return sorted[0]
	const pos = q * (sorted.length - 1)
	const lo = Math.floor(pos)
	const hi = Math.ceil(pos)
	if (lo === hi) return sorted[lo]
	return sorted[lo] + (pos - lo) * (sorted[hi] - sorted[lo])
}

function summarize(name, samplesUsPerOp, batchSize) {
	samplesUsPerOp.sort((a, b) => a - b)
	const p50Us = percentileSorted(samplesUsPerOp, 0.5)
	const p95Us = percentileSorted(samplesUsPerOp, 0.95)
	const p99Us = percentileSorted(samplesUsPerOp, 0.99)
	const iqrUs = percentileSorted(samplesUsPerOp, 0.75) - percentileSorted(samplesUsPerOp, 0.25)
	return {
		name,
		iterations: samplesUsPerOp.length,
		warmup: WARMUP,
		batchSize,
		p50Us: Number(p50Us.toFixed(3)),
		p95Us: Number(p95Us.toFixed(3)),
		p99Us: Number(p99Us.toFixed(3)),
		iqrUs: Number(iqrUs.toFixed(3)),
		opsPerSec: Math.round(1_000_000 / Math.max(p50Us, 1e-4)),
	}
}

function benchSync(name, fn) {
	for (let w = 0; w < WARMUP; w++) {
		for (let b = 0; b < SYNC_BATCH; b++) fn()
	}
	const samples = []
	for (let i = 0; i < ITERATIONS; i++) {
		const t0 = performance.now()
		for (let b = 0; b < SYNC_BATCH; b++) fn()
		samples.push(((performance.now() - t0) * 1000) / SYNC_BATCH)
	}
	return summarize(name, samples, SYNC_BATCH)
}

async function benchAsync(name, fn, batch = 1) {
	for (let w = 0; w < WARMUP; w++) {
		for (let b = 0; b < batch; b++) await fn()
	}
	const samples = []
	for (let i = 0; i < ITERATIONS; i++) {
		const t0 = performance.now()
		for (let b = 0; b < batch; b++) await fn()
		samples.push(((performance.now() - t0) * 1000) / batch)
	}
	return summarize(name, samples, batch)
}

const rawAddr = '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266'
const checksumAddr = getAddress(rawAddr)
const hexShort = '0x123456789abcdef0'
const hexPadded = '0x000000000000000000000000000000000000000000000000123456789abcdef0'
const deepA = { from: checksumAddr, amount: 1000000000000000000n, logs: [{ index: 0, topics: [hexPadded] }] }
const deepB = { from: checksumAddr, amount: 1000000000000000000n, logs: [{ index: 0, topics: [hexPadded] }] }

const tempDir = mkdtempSync(join(tmpdir(), 'tevm-test-bench-'))
const snapFile = join(tempDir, 'bench.snap.json')
const stubTransport = {
	request: async ({ method }) => {
		if (method === 'eth_chainId') return '0x1'
		if (method === 'eth_blockNumber') return '0x100'
		if (method === 'eth_getCode') return '0x60006000'
		return '0x0'
	},
}

const results = []
try {
	results.push(benchSync('@tevm/test-matchers toBeAddress(strict)', () => toBeAddress(checksumAddr)))
	results.push(benchSync('@tevm/test-matchers toEqualAddress', () => toEqualAddress(rawAddr, checksumAddr)))
	results.push(benchSync('@tevm/test-matchers toBeHex(size=32)', () => toBeHex(hexPadded, { size: 32 })))
	results.push(benchSync('@tevm/test-matchers toEqualHex(normalized)', () => toEqualHex(hexShort, hexPadded)))
	results.push(benchSync('@tevm/test-matchers deepEqual(nested+BigInt)', () => deepEqual(deepA, deepB)))

	const snapshotTransport = createTestSnapshotTransport({
		transport: stubTransport,
		test: { resolveSnapshotPath: () => snapFile, autosave: 'onStop' },
	})
	// Prime the cache once before timing cache-hit overhead
	await snapshotTransport.request({ method: 'eth_getCode', params: [checksumAddr, '0x100'] })
	results.push(
		await benchAsync(
			'@tevm/test-node snapshotTransport cache hit',
			() => snapshotTransport.request({ method: 'eth_getCode', params: [checksumAddr, '0x100'] }),
			SMOKE ? 20 : 100,
		),
	)

	const node = createTestSnapshotNode({
		fork: { transport: stubTransport },
		test: { resolveSnapshotPath: () => join(tempDir, 'node.snap.json'), autosave: 'onStop' },
	})
	await node.ready()
	const vm = await node.getVm()
	results.push(
		await benchAsync('@tevm/test-node stateManager checkpoint+revert', async () => {
			await vm.stateManager.checkpoint()
			await vm.stateManager.revert()
		}),
	)
} finally {
	rmSync(tempDir, { recursive: true, force: true })
}

if (JSON_OUT) {
	console.log(JSON.stringify({ mode: SMOKE ? 'smoke' : 'full', results }, null, 2))
} else {
	console.log(`tevm-test bench (${SMOKE ? 'smoke' : 'full'}, warmup=${WARMUP}, iters=${ITERATIONS}):`)
	for (const r of results) {
		console.log(
			`  ${r.name.padEnd(46)} p50=${String(r.p50Us).padStart(9)}us  p95=${String(r.p95Us).padStart(9)}us  p99=${String(r.p99Us).padStart(9)}us  ops/s=${r.opsPerSec.toLocaleString('en-US')}`,
		)
	}
}
