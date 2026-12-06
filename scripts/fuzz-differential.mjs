#!/usr/bin/env node
/**
 * Lean <-> TypeScript differential fuzzer for evmts/tevm-test.
 *
 * Generates random operation traces, answers them with the Lean reference
 * oracle (`verify/lean`, `lake exe tevm-test-lean-ref`, the same definitions
 * the Lean theorems are about) and with the production TypeScript code, and
 * requires the answers to be identical:
 *
 *   H  toEqualHex normalized mode + viem trim       vs  Hex.equalHex / Hex.trim
 *   J  state manager checkpoint / commit / revert   vs  Journal.run
 *   S  evm_snapshot / evm_revert over balance,
 *      nonce, code and storage                      vs  Snapshot.snapshot / revertTo
 *   C  createTestSnapshotTransport cache hit / miss vs  RpcCache.request
 *
 * Usage:
 *   node scripts/fuzz-differential.mjs [--trials <n>] [--seed <u32>] [--oracle <path>] [--help]
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { performance } from 'node:perf_hooks'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { bytesToHex, getAddress, hexToBytes, numberToHex } from 'viem'

if (process.argv.includes('--help') || process.argv.includes('-h')) {
	console.log(`fuzz-differential — Lean reference oracle vs production TypeScript

Usage:
  node scripts/fuzz-differential.mjs [options]

Options:
  --trials <n>     Scale factor: hex vectors = 20n, journal traces = 2n,
                   snapshot traces = n / 2, cache traces = n (default: 200)
  --seed <u32>     Deterministic PRNG seed (default: 0x1ea4f022)
  --oracle <path>  Path to the tevm-test-lean-ref binary
                   (default: verify/lean/.lake/build/bin/tevm-test-lean-ref)
  -h, --help       Show this help message

Build the oracle first: (cd verify/lean && lake build)`)
	process.exit(0)
}

function readFlag(name, fallback) {
	const idx = process.argv.indexOf(name)
	return idx === -1 ? fallback : process.argv[idx + 1]
}

function readIntFlag(name, fallback) {
	const raw = readFlag(name, undefined)
	if (raw === undefined) return fallback
	const parsed = Number(raw)
	if (!Number.isInteger(parsed) || parsed < 1) throw new Error(`Invalid ${name} value: ${String(raw)}`)
	return parsed
}

const TRIALS = readIntFlag('--trials', 200)
const SEED = readIntFlag('--seed', 0x1ea4f022)
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const ORACLE = resolve(readFlag('--oracle', join(ROOT, 'verify/lean/.lake/build/bin/tevm-test-lean-ref')))
const distTestNode = resolve(ROOT, 'packages/test-node/dist/index.js')

if (!existsSync(ORACLE)) {
	console.error(`Missing Lean oracle at ${ORACLE}. Run \`(cd verify/lean && lake build)\` first.`)
	process.exit(1)
}
if (!existsSync(distTestNode)) {
	console.error('Missing built @tevm/test-node artifacts. Run `pnpm build` first.')
	process.exit(1)
}

const { createTestSnapshotClient, createTestSnapshotTransport } = await import(pathToFileURL(distTestNode).href)
const { toEqualHex } = await import(
	pathToFileURL(resolve(ROOT, 'packages/test-matchers/src/matchers/utils/toEqualHex.ts')).href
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

const rng = createSeededRng(SEED)
const int = (n) => Math.floor(rng() * n)
const pick = (xs) => xs[int(xs.length)]

class Mismatch extends Error {}
function check(cond, msg) {
	if (!cond) throw new Mismatch(`DIFFERENTIAL MISMATCH: ${msg}`)
}

const randomCase = (s) => [...s].map((ch) => (rng() < 0.5 ? ch.toUpperCase() : ch.toLowerCase())).join('')

// ---------------------------------------------------------------------------
// Query generation (deterministic from the seed)
// ---------------------------------------------------------------------------

const HEX = '0123456789abcdef'

function randomDigits() {
	const roll = rng()
	if (roll < 0.04) return ''
	if (roll < 0.1) return '0'.repeat(1 + int(8))
	const zeros = rng() < 0.6 ? int(7) : 0
	const len = 1 + int(rng() < 0.9 ? 12 : 66)
	let body = ''
	for (let i = 0; i < len; i++) body += HEX[int(16)]
	return '0'.repeat(zeros) + body
}

function hexQueries(count) {
	const out = []
	for (let i = 0; i < count; i++) {
		const a = randomDigits()
		const roll = rng()
		let b
		if (roll < 0.45) {
			// Same value, different zero padding.
			b = '0'.repeat(int(6)) + a.replace(/^0+(?=.)/, rng() < 0.5 ? '' : '0')
		} else if (roll < 0.7 && a.length > 0) {
			// One digit changed.
			const at = int(a.length)
			b = a.slice(0, at) + HEX[(HEX.indexOf(a[at]) + 1 + int(15)) % 16] + a.slice(at + 1)
		} else {
			b = randomDigits()
		}
		out.push({ a, b })
	}
	return out
}

const CELLS = 8

// Cell 6 is contract code in the snapshot trace, and the node rejects empty code in
// anvil_setCode, so that cell is only ever written with a nonzero value.
function writeOp() {
	const slot = int(CELLS)
	const value = slot !== 6 && rng() < 0.2 ? 0 : 1 + int(250)
	return { op: 'w', slot, value }
}

function journalQueries(count) {
	const out = []
	for (let i = 0; i < count; i++) {
		const ops = []
		let depth = 0
		const len = 1 + int(40)
		for (let s = 0; s < len; s++) {
			const roll = rng()
			if (roll < 0.25 && depth < 6) {
				ops.push({ op: 'c' })
				depth++
			} else if (roll < 0.42 && depth > 0) {
				ops.push({ op: 'r' })
				depth--
			} else if (roll < 0.55 && depth > 0) {
				ops.push({ op: 'm' })
				depth--
			} else {
				ops.push(writeOp())
			}
		}
		out.push({ ops, depth })
	}
	return out
}

function snapshotQueries(count) {
	const out = []
	for (let i = 0; i < count; i++) {
		const ops = []
		let issued = 0
		const len = 1 + int(24)
		for (let s = 0; s < len; s++) {
			const roll = rng()
			if (roll < 0.25) {
				ops.push({ op: 's' })
				issued++
			} else if (roll < 0.5) {
				// Mostly ids that were issued at some point (live or already used), sometimes never issued.
				const id = issued > 0 && rng() < 0.85 ? 1 + int(issued) : issued + 1 + int(5)
				ops.push({ op: 'r', id })
			} else {
				ops.push(writeOp())
			}
		}
		out.push({ ops })
	}
	return out
}

function cacheQueries(count) {
	const out = []
	for (let i = 0; i < count; i++) {
		const reqs = []
		const len = 1 + int(30)
		for (let s = 0; s < len; s++) reqs.push({ cacheable: rng() < 0.7, key: int(6) })
		out.push({ reqs })
	}
	return out
}

const hexQs = hexQueries(TRIALS * 20)
const journalQs = journalQueries(TRIALS * 2)
const snapshotQs = snapshotQueries(Math.max(1, Math.floor(TRIALS / 2)))
const cacheQs = cacheQueries(TRIALS)

const showOp = (o) => (o.op === 'w' ? `w${o.slot}:${o.value}` : o.op === 'r' && o.id !== undefined ? `r${o.id}` : o.op)
const lines = [
	...hexQs.map((q) => `H ${q.a || '-'} ${q.b || '-'}`),
	...journalQs.map((q) => `J ${q.ops.map(showOp).join(' ')}`),
	...snapshotQs.map((q) => `S ${q.ops.map(showOp).join(' ')}`),
	...cacheQs.map((q) => `C ${q.reqs.map((r) => `q${r.cacheable ? 1 : 0}:${r.key}`).join(' ')}`),
]

// ---------------------------------------------------------------------------
// Lean oracle
// ---------------------------------------------------------------------------

const started = performance.now()
const oracle = spawnSync(ORACLE, [], { input: `${lines.join('\n')}\n`, encoding: 'utf8', maxBuffer: 1 << 28 })
if (oracle.status !== 0) {
	console.error(`Lean oracle failed (status ${oracle.status}): ${oracle.stderr}`)
	process.exit(1)
}
const answers = oracle.stdout.split('\n').filter((l) => l.length > 0)
if (answers.length !== lines.length) {
	console.error(`Lean oracle answered ${answers.length} of ${lines.length} queries`)
	process.exit(1)
}
if (answers.some((a) => a.includes('error'))) {
	console.error(`Lean oracle rejected a query: ${lines[answers.findIndex((a) => a.includes('error'))]}`)
	process.exit(1)
}
let cursor = 0
const nextAnswer = () => answers[cursor++]

// ---------------------------------------------------------------------------
// Production TypeScript, compared with the oracle
// ---------------------------------------------------------------------------

const tempDir = mkdtempSync(join(tmpdir(), 'tevm-test-diff-'))
const EMPTY_CODE_HASH = '0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470'
const EMPTY_STORAGE_HASH = '0x56e81f171bcc55a6ff8345e692c0f86e5b48e01b996cadc001622fb5e363b421'

/** Fork transport of an empty chain: every account is empty at block 0x100. */
const emptyChain = {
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
}

let snapCounter = 0
const newClient = () =>
	createTestSnapshotClient({
		fork: { transport: emptyChain },
		test: { resolveSnapshotPath: () => join(tempDir, `client-${snapCounter++}.snap.json`), autosave: 'onSave' },
	})

const address = (n) => getAddress(`0x${n.toString(16).padStart(40, '0')}`)
const word = (n) => `0x${n.toString(16).padStart(64, '0')}`

const vectors = { hex: 0, journal: 0, snapshot: 0, cache: 0 }
let comparisons = 0

try {
	// --- H: toEqualHex / viem trim -------------------------------------------
	for (const q of hexQs) {
		const [pass, trimA, trimB] = nextAnswer().split(' ')
		const received = `0x${randomCase(q.a)}`
		const expected = `0x${randomCase(q.b)}`
		const result = toEqualHex(received, expected)
		const forward = toEqualHex(expected, received)
		const where = `H ${received} ${expected}`
		check(result.pass === (pass === '1'), `${where}: pass=${result.pass}, Lean=${pass}`)
		check(forward.pass === result.pass, `${where}: matcher is not symmetric`)
		check(
			result.actual.toLowerCase() === `0x${trimA === '-' ? '' : trimA}`,
			`${where}: trim(a)=${result.actual}, Lean=${trimA}`,
		)
		check(
			result.expected.toLowerCase() === `0x${trimB === '-' ? '' : trimB}`,
			`${where}: trim(b)=${result.expected}, Lean=${trimB}`,
		)
		// Soundness cross-check against BigInt: a pass implies numeric equality.
		if (result.pass)
			check(BigInt(`0x${q.a || '0'}`) === BigInt(`0x${q.b || '0'}`), `${where}: passed but values differ`)
		// Completeness: equal values of nonempty strings pass.
		if (q.a && q.b && BigInt(`0x${q.a}`) === BigInt(`0x${q.b}`))
			check(result.pass, `${where}: equal values did not pass`)
		comparisons += 4
		vectors.hex++
	}

	// --- J: state manager checkpoint / commit / revert -----------------------
	{
		const client = newClient()
		await client.tevmReady()
		const vm = await client.transport.tevm.getVm()
		const sm = vm.stateManager
		const accounts = [address(0xa1), address(0xa2)].map((hex) => {
			const bytes = hexToBytes(hex)
			return { bytes, toString: () => hex, equals: (o) => bytesToHex(o.bytes) === hex.toLowerCase() }
		})
		for (const acc of accounts) await client.tevmSetAccount({ address: acc.toString(), balance: 1n, nonce: 0n })
		const cellAccount = (cell) => accounts[cell >> 2]
		const cellSlot = (cell) => hexToBytes(word(1 + (cell & 3)))
		const putCell = (cell, value) => sm.putStorage(cellAccount(cell), cellSlot(cell), hexToBytes(word(value)))
		const readCells = async () => {
			const out = []
			for (let cell = 0; cell < CELLS; cell++) {
				const bytes = await sm.getStorage(cellAccount(cell), cellSlot(cell))
				out.push(bytes.length === 0 ? 0 : Number(BigInt(bytesToHex(bytes))))
			}
			return out
		}

		for (const q of journalQs) {
			const [depth, ...cells] = nextAnswer().split(' ').map(Number)
			// The Lean trace starts from all-zero cells with no open checkpoint.
			for (let cell = 0; cell < CELLS; cell++) await putCell(cell, 0)
			for (const o of q.ops) {
				if (o.op === 'c') await sm.checkpoint()
				else if (o.op === 'm') await sm.commit()
				else if (o.op === 'r') await sm.revert()
				else await putCell(o.slot, o.value)
			}
			const actual = await readCells()
			const where = `J ${q.ops.map(showOp).join(' ')}`
			check(depth === q.depth, `${where}: Lean depth ${depth}, generator depth ${q.depth}`)
			check(actual.join(' ') === cells.join(' '), `${where}: cells=[${actual}], Lean=[${cells}]`)
			// Close the checkpoints the trace left open so the next trace starts at depth 0.
			for (let d = 0; d < q.depth; d++) await sm.commit()
			comparisons += 2
			vectors.journal++
		}
	}

	// --- S: evm_snapshot / evm_revert over balance, nonce, code, storage -----
	{
		const A = address(0xb1)
		const B = address(0xb2)
		const C = address(0xc1)
		const D = address(0xd1)
		const codeOf = (value) => `0x00${value.toString(16).padStart(8, '0')}`
		const writeCell = async (client, cell, value) => {
			const quantity = numberToHex(value)
			if (cell === 0) return client.request({ method: 'anvil_setBalance', params: [A, quantity] })
			if (cell === 1) return client.request({ method: 'anvil_setBalance', params: [B, quantity] })
			if (cell === 2) return client.request({ method: 'anvil_setNonce', params: [A, quantity] })
			if (cell === 3) return client.request({ method: 'anvil_setNonce', params: [B, quantity] })
			if (cell === 4) return client.request({ method: 'anvil_setStorageAt', params: [C, word(0), word(value)] })
			if (cell === 5) return client.request({ method: 'anvil_setStorageAt', params: [C, word(1), word(value)] })
			if (cell === 6) return client.request({ method: 'anvil_setCode', params: [D, codeOf(value)] })
			return client.request({ method: 'anvil_setStorageAt', params: [D, word(5), word(value)] })
		}
		const readCells = async (client) => {
			const balance = async (a) =>
				Number(BigInt(await client.request({ method: 'eth_getBalance', params: [a, 'latest'] })))
			const nonce = async (a) =>
				Number(BigInt(await client.request({ method: 'eth_getTransactionCount', params: [a, 'latest'] })))
			// Storage is read with tevm_getAccount, not eth_getStorageAt: @tevm/actions 1.0.0-rc.151
			// right-pads short storage values in eth_getStorageAt (16 reads back as 0x10 followed by
			// 31 zero bytes), which is an upstream defect unrelated to snapshot fidelity. See SAFETY.md.
			const storage = async (a, slot) => {
				const account = await client.tevmGetAccount({ address: a, returnStorage: true, throwOnFail: false })
				const value = account.storage?.[word(slot)]
				// An all-zero slot is reported as '0x'.
				return value === undefined || value === '0x' ? 0 : Number(BigInt(value))
			}
			const code = await client.request({ method: 'eth_getCode', params: [D, 'latest'] })
			return [
				await balance(A),
				await balance(B),
				await nonce(A),
				await nonce(B),
				await storage(C, 0),
				await storage(C, 1),
				code === '0x' ? 0 : Number.parseInt(code.slice(4), 16),
				await storage(D, 5),
			]
		}

		for (const q of snapshotQs) {
			const [resultPart, cellPart] = nextAnswer().split(' | ')
			const expectedResults = resultPart.trim() === '' ? [] : resultPart.trim().split(' ')
			const expectedCells = cellPart.trim().split(' ').map(Number)
			const client = newClient()
			await client.tevmReady()
			const results = []
			for (const o of q.ops) {
				if (o.op === 's') {
					results.push(String(Number(BigInt(await client.request({ method: 'evm_snapshot' })))))
				} else if (o.op === 'r') {
					const ok = await client.request({ method: 'evm_revert', params: [numberToHex(o.id)] })
					results.push(ok === true ? 't' : 'f')
				} else {
					await writeCell(client, o.slot, o.value)
				}
			}
			const actual = await readCells(client)
			const where = `S ${q.ops.map(showOp).join(' ')}`
			check(
				results.join(' ') === expectedResults.join(' '),
				`${where}: results=[${results}], Lean=[${expectedResults}]`,
			)
			check(actual.join(' ') === expectedCells.join(' '), `${where}: cells=[${actual}], Lean=[${expectedCells}]`)
			comparisons += 2
			vectors.snapshot++
		}
	}

	// --- C: createTestSnapshotTransport cache hit / miss ---------------------
	{
		const targets = Array.from({ length: 6 }, (_, k) => ({ addr: address(0xe0 + k), block: 0x10 + k }))
		// Different spellings of one cacheable request must share a cache key.
		const cacheableRequest = (k) => {
			const { addr, block } = targets[k]
			const a = rng() < 0.5 ? addr : addr.toLowerCase()
			const tag = rng() < 0.5 ? numberToHex(block) : `0x${block.toString(16).toUpperCase()}`
			const method = k % 2 === 0 ? 'eth_getBalance' : 'eth_getCode'
			return { method, params: [a, rng() < 0.2 ? { blockNumber: tag } : tag] }
		}
		const dynamicRequest = (k) => {
			const { addr } = targets[k]
			const method = k % 2 === 0 ? 'eth_getBalance' : 'eth_getCode'
			return { method, params: [addr, pick(['latest', 'pending', 'safe', 'finalized'])] }
		}
		const isData = (method) => method === 'eth_getBalance' || method === 'eth_getCode'

		for (const [index, q] of cacheQs.entries()) {
			const [calls, ...responses] = nextAnswer().split(' ').map(Number)
			let upstreamCalls = 0
			const snapPath = join(tempDir, `cache-${index}.snap.json`)
			const transport = createTestSnapshotTransport({
				transport: {
					request: async (req) => (isData(req.method) ? numberToHex(upstreamCalls++) : emptyChain.request(req)),
				},
				test: { resolveSnapshotPath: () => snapPath, autosave: 'onSave' },
			})
			const recorded = []
			const actual = []
			for (const r of q.reqs) {
				const req = r.cacheable ? cacheableRequest(r.key) : dynamicRequest(r.key)
				const response = Number(BigInt(await transport.request(req)))
				actual.push(response)
				if (r.cacheable) recorded.push({ key: r.key, response })
			}
			const where = `C ${q.reqs.map((r) => `q${r.cacheable ? 1 : 0}:${r.key}`).join(' ')}`
			check(actual.join(' ') === responses.join(' '), `${where}: responses=[${actual}], Lean=[${responses}]`)
			check(upstreamCalls === calls, `${where}: upstream calls=${upstreamCalls}, Lean=${calls}`)
			comparisons += 2

			// Replay across transports: a fresh transport that loads the persisted snapshot
			// answers every recorded request without its upstream (RpcCache.replay_ignores_upstream).
			if (recorded.length > 0) {
				await transport.saveSnapshots()
				const replay = createTestSnapshotTransport({
					transport: {
						request: async (req) => {
							if (isData(req.method)) throw new Error(`replay reached upstream: ${req.method}`)
							return emptyChain.request(req)
						},
					},
					test: { resolveSnapshotPath: () => snapPath, autosave: 'onSave' },
				})
				for (const { key, response } of recorded) {
					const replayed = Number(BigInt(await replay.request(cacheableRequest(key))))
					check(replayed === response, `${where}: replay of key ${key} gave ${replayed}, recorded ${response}`)
					comparisons += 1
				}
			}
			vectors.cache++
		}
	}
} catch (error) {
	rmSync(tempDir, { recursive: true, force: true })
	if (error instanceof Mismatch) {
		console.error(error.message)
		console.error(`seed=0x${SEED.toString(16)} trials=${TRIALS}`)
		process.exit(1)
	}
	throw error
}
rmSync(tempDir, { recursive: true, force: true })

const total = vectors.hex + vectors.journal + vectors.snapshot + vectors.cache
const elapsedMs = (performance.now() - started).toFixed(1)
console.log(
	`differential OK: ${total} Lean-vs-TypeScript vectors (${vectors.hex} hex + ${vectors.journal} journal + ${vectors.snapshot} snapshot + ${vectors.cache} cache), ${comparisons} comparisons, 0 mismatches in ${elapsedMs}ms [seed=0x${SEED.toString(16)}]`,
)
process.exit(0)
