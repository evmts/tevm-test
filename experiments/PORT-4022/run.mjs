import assert from 'node:assert/strict'
import {
	mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as sleep } from 'node:timers/promises'
import { gzipSync } from 'node:zlib'

const modes = ['suite-json', 'coalesced-json', 'shared-json', 'capsule']
const fork = Object.freeze({ chain: 10, block: '0x7a11800', anchor: 'synthetic-block-A' })
const quantity = /^0x(?:0|[1-9a-f][0-9a-f]*)$/
const hex = (n) => '0x' + n.toString(16)
const address = (n) => '0x' + n.toString(16).padStart(40, '0')
const balance = (n) => ({ method: 'eth_getBalance', params: [address(n), fork.block] })
const storage = (n, slot) => ({
	method: 'eth_getStorageAt', params: [address(n), hex(slot), fork.block],
})

function key({ method, params }, pin) {
	const count = method === 'eth_getBalance' ? 2 : method === 'eth_getStorageAt' ? 3 : 0
	if (!count || params?.length !== count || !/^0x[0-9a-f]{40}$/.test(params[0]) ||
		params[count - 1] !== pin.block || !quantity.test(pin.block) ||
		(count === 3 && !quantity.test(params[1]))) {
		throw new Error('expected a canonical balance or storage read at the pinned block')
	}
	return JSON.stringify([method, ...params])
}

function writeJson(dir, file, value, space) {
	writeFileSync(join(dir, file), JSON.stringify(value, null, space))
}
const readJson = (dir, file) => JSON.parse(readFileSync(join(dir, file), 'utf8'))

async function fetchAll(jobs, request, cap) {
	if (!Number.isInteger(cap) || cap < 1) throw new Error('invalid concurrency cap')
	const result = Array(jobs.length)
	let cursor = 0
	let failure
	await Promise.all(Array.from({ length: Math.min(cap, jobs.length) }, async () => {
		while (!failure && cursor < jobs.length) {
			const i = cursor++
			try {
				result[i] = await request(jobs[i])
			} catch (err) {
				failure = new Error('recording failed', { cause: err })
			}
		}
	}))
	if (failure) throw failure
	return result
}

async function record(dir, mode, plan, pin, request, cap) {
	const unique = new Map()
	const jobs = []
	const keys = []
	const scopes = new Map()
	for (const [suite, reads] of plan) {
		if (!/^[a-zA-Z0-9_-]+$/.test(suite)) throw new Error('invalid suite name')
		const ids = new Map()
		for (const req of reads) {
			const k = key(req, pin)
			if (ids.has(k)) continue
			let id = mode === 'suite-json' ? undefined : unique.get(k)
			if (id === undefined) {
				id = jobs.length
				jobs.push(req)
				keys.push(k)
				if (mode !== 'suite-json') unique.set(k, id)
			}
			ids.set(k, id)
		}
		scopes.set(suite, [...ids.values()])
	}
	const values = await fetchAll(jobs, request, cap)
	mkdirSync(dir)
	if (mode === 'capsule') {
		const file = join(dir, 'fork.sqlite')
		const db = new DatabaseSync(file + '.tmp')
		try {
			db.exec(
				'BEGIN; CREATE TABLE meta (data TEXT NOT NULL); ' +
				'CREATE TABLE response (id INTEGER PRIMARY KEY, k TEXT NOT NULL, v TEXT NOT NULL); ' +
				'CREATE TABLE suite (name TEXT PRIMARY KEY, ids TEXT NOT NULL) WITHOUT ROWID;',
			)
			db.prepare('INSERT INTO meta VALUES (?)').run(JSON.stringify({ version: 1, pin }))
			const response = db.prepare('INSERT INTO response VALUES (?, ?, ?)')
			keys.forEach((k, i) => response.run(i, k, values[i]))
			const suite = db.prepare('INSERT INTO suite VALUES (?, ?)')
			for (const [name, ids] of scopes) suite.run(name, JSON.stringify(ids))
			db.exec('COMMIT')
		} finally {
			db.close()
		}
		renameSync(file + '.tmp', file)
	} else if (mode === 'shared-json') {
		writeJson(dir, 'shared.json', {
			pin, rows: keys.map((k, i) => [k, values[i]]), scopes: Object.fromEntries(scopes),
		})
	} else {
		writeJson(dir, 'pin.json', pin)
		for (const [suite, ids] of scopes) {
			writeJson(dir, suite + '.snap.json', Object.fromEntries(ids.map((i) => [keys[i], values[i]])), 2)
		}
	}
}

function checkPin(found, expected) {
	if (found.chain !== expected.chain || found.block !== expected.block ||
		found.anchor !== expected.anchor) throw new Error('fork identity mismatch')
}

function open(dir, mode, pin, suite, reads) {
	if (!/^[a-zA-Z0-9_-]+$/.test(suite)) throw new Error('invalid suite name')
	let rows
	if (mode === 'capsule') {
		const db = new DatabaseSync(join(dir, 'fork.sqlite'), { readOnly: true })
		try {
			const meta = JSON.parse(db.prepare('SELECT data FROM meta').get().data)
			if (meta.version !== 1) throw new Error('unknown capsule version')
			checkPin(meta.pin, pin)
			if (!db.prepare('SELECT 1 FROM suite WHERE name = ?').get(suite)) {
				throw new Error('unknown suite')
			}
			rows = db.prepare(
				'SELECT response.k, response.v FROM suite ' +
				'JOIN json_each(suite.ids) AS i ON TRUE JOIN response ON response.id = i.value ' +
				'WHERE suite.name = ?',
			).all(suite).map(({ k, v }) => [k, v])
		} finally {
			db.close()
		}
	} else if (mode === 'shared-json') {
		const data = readJson(dir, 'shared.json')
		checkPin(data.pin, pin)
		if (!Object.hasOwn(data.scopes, suite)) throw new Error('unknown suite')
		rows = data.scopes[suite].map((i) => data.rows[i])
	} else {
		checkPin(readJson(dir, 'pin.json'), pin)
		rows = Object.entries(readJson(dir, suite + '.snap.json'))
	}
	const stored = new Map(rows)
	const allowed = new Set(reads.map((req) => key(req, pin)))
	for (const k of allowed) {
		if (!stored.has(k)) throw new Error('missing dependency in ' + suite + ': ' + k)
	}
	return {
		async request(req) {
			const k = key(req, pin)
			if (!allowed.has(k)) throw new Error('undeclared request in ' + suite + ': ' + k)
			return stored.get(k)
		},
	}
}

// In-process fixture, not traffic to any provider.
function answer({ method, params }) {
	const n = BigInt(params[0])
	if (method === 'eth_getBalance') return hex(n * 1000000000000000000n)
	const slot = BigInt(params[1])
	const block = BigInt(params[2])
	const word = n * 0x123456789abcdef123456789abcdefn + slot * 0x10000000000000003n + block
	return '0x' + word.toString(16).padStart(64, '0')
}

function origin(quota, delay) {
	const stats = { calls: 0, peak: 0, rejected: 0 }
	let active = 0
	return {
		stats,
		async request(req) {
			stats.calls++
			stats.peak = Math.max(stats.peak, ++active)
			try {
				if (active > quota) {
					stats.rejected++
					throw new Error('fixture 429')
				}
				if (delay) await sleep(delay)
				return answer(req)
			} finally {
				active--
			}
		},
	}
}

const scratch = () => mkdtempSync(join(tmpdir(), 'port4022-'))

async function tests() {
	const root = scratch()
	const a = balance(1)
	const b = storage(1, 0)
	const c = storage(1, 1)
	const d = balance(2)
	const plan = new Map([['alpha', [a, b, c, a]], ['beta', [a, d]]])
	const expected = new Map([[a, '0xde0b6b3a7640000'], [d, '0x1bc16d674ec80000'],
		[b, '0x0000000000000000000000000000000000123456789abcdef1234567914ce5ef'],
		[c, '0x0000000000000000000000000000000000123456789abcdff1234567914ce5f2']])
	for (const mode of modes) {
		const dir = join(root, mode)
		const provider = origin(2, 1)
		await record(dir, mode, plan, fork, provider.request, 2)
		const calls = mode === 'suite-json' ? 5 : 4
		assert.deepEqual(provider.stats, { calls, peak: 2, rejected: 0 })
		for (const [suite, reads] of plan) {
			const client = open(dir, mode, fork, suite, reads)
			for (const req of reads) assert.equal(await client.request(req), expected.get(req))
		}
		assert.throws(() => open(dir, mode, fork, 'alpha', [a, d]), /missing dependency/)
		assert.throws(() => open(dir, mode, { ...fork, anchor: 'B' }, 'alpha', [a]), /identity/)
		assert.throws(() => open(dir, mode, { ...fork, chain: 1 }, 'alpha', [a]), /identity/)
		assert.throws(() => open(dir, mode, { ...fork, block: '0x1' }, 'alpha', [a]), /identity/)
		const restricted = open(dir, mode, fork, 'alpha', [a])
		await assert.rejects(restricted.request(b), /undeclared/)
		await assert.rejects(restricted.request({ ...a, params: [a.params[0], 'latest'] }), /pinned/)
		await assert.rejects(restricted.request({ method: 'eth_sendRawTransaction', params: [] }), /pinned/)
		assert.equal(provider.stats.calls, calls)
		const limited = origin(1, 2)
		const failed = dir + '-failed'
		await assert.rejects(record(failed, mode, plan, fork, limited.request, 2),
			(err) => err.cause.message === 'fixture 429')
		assert.equal(limited.stats.rejected, 1)
		assert.throws(() => readdirSync(failed), { code: 'ENOENT' })
	}
	console.log('PASS four layouts: literal values, scoped replay, pinned context, quota rejection, no artifact on upstream error')
}

async function demo() {
	const dir = join(scratch(), 'recorded')
	const a = balance(1)
	const b = storage(1, 0)
	const plan = new Map([['deposit', [a, b]], ['withdraw', [a]]])
	const provider = origin(2, 1)
	await record(dir, 'capsule', plan, fork, provider.request, 2)
	const moved = join(scratch(), 'offline')
	mkdirSync(moved)
	writeFileSync(join(moved, 'fork.sqlite'), readFileSync(join(dir, 'fork.sqlite')))
	const offline = open(moved, 'capsule', fork, 'deposit', [a, b])
	console.log('deposit balance:', await offline.request(a), 'storage:', await offline.request(b))
	console.log('upstream calls for both suites:', provider.stats.calls, '; replay added zero')
	try {
		open(moved, 'capsule', fork, 'withdraw', [b])
		throw new Error('expected preflight to stop replay')
	} catch (err) {
		if (!err.message.startsWith('missing dependency')) throw err
		console.log('changed suite:', err.message)
	}
}

function workload(suites, reads, shared) {
	const make = (n) => n % 2 ? balance(n) : storage(n, n % 64)
	return new Map(Array.from({ length: suites }, (_, s) => ['suite' + s,
		Array.from({ length: reads }, (_, i) => make(i < shared ? i + 1 : s * reads + i + 1)),
	]))
}

async function sample(dir, mode, plan, cap, delay, total, distinct) {
	const provider = origin(cap, delay)
	let start = performance.now()
	await record(dir, mode, plan, fork, provider.request, cap)
	const recordMs = performance.now() - start
	const { calls, peak, rejected } = provider.stats
	assert.equal(calls, mode === 'suite-json' ? total : distinct)
	assert.ok(peak <= cap)
	assert.equal(rejected, 0)
	const picked = [...plan].filter((_, i) => i === 0 || i === plan.size - 1)
	let firstMs
	for (const [suite, reads] of picked) {
		start = performance.now()
		const client = open(dir, mode, fork, suite, reads)
		const openedMs = performance.now() - start
		firstMs ??= openedMs
		for (const req of reads) assert.equal(await client.request(req), answer(req))
	}
	assert.equal(provider.stats.calls, calls)
	const payload = Buffer.concat(readdirSync(dir).sort().map((f) => readFileSync(join(dir, f))))
	return [recordMs, firstMs, calls, peak, rejected, payload.length, gzipSync(payload).length]
}

async function bench() {
	const root = scratch()
	const scenarios = [
		['overlap', 24, 128, 96, 12, 2], ['quota', 24, 128, 96, 4, 2],
		['disjoint', 16, 128, 0, 12, 2], ['scale', 160, 192, 32, 16, 0],
	]
	console.log(process.version, 'SQLite', sqliteVersion())
	console.log('case mode record_ms_p50 open_ms_p50 calls peak rejected raw_B gzip_payload_B')
	const median = (xs) => xs.toSorted((a, b) => a - b)[Math.floor(xs.length / 2)]
	for (const [name, suites, reads, common, cap, delay] of scenarios) {
		const plan = workload(suites, reads, common)
		const total = suites * reads
		const distinct = common + (reads - common) * suites
		const results = modes.map(() => [])
		for (let round = 0; round <= 5; round++) {
			for (let i = 0; i < modes.length; i++) {
				const m = (i + round) % modes.length
				const dir = join(root, [name, round, m].join('-'))
				const row = await sample(dir, modes[m], plan, cap, delay, total, distinct)
				if (round) results[m].push(row)
			}
		}
		for (const [i, rows] of results.entries()) {
			console.log(name, modes[i], ...rows[0].map((_, j) => {
				const x = median(rows.map((r) => r[j]))
				return j < 2 ? x.toFixed(3) : x
			}))
		}
	}
	console.log('PASS all benchmark samples: call budgets and exact replay in first and last suite')
}

function sqliteVersion() {
	const db = new DatabaseSync(':memory:')
	try {
		return db.prepare('SELECT sqlite_version() AS version').get().version
	} finally {
		db.close()
	}
}

const task = { '--test': tests, '--demo': demo, '--bench': bench }[process.argv[2]]
if (!task) throw new Error('usage: node run.mjs --test | --demo | --bench')
await task()
