import fs from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SnapshotManager } from './SnapshotManager.js'

describe('SnapshotManager', () => {
	const setupSnapshotPath = path.join(__dirname, '__rpc_snapshots__', 'SnapshotManager.spec.ts.snap.json')
	let manager: SnapshotManager
	let snapshotDir: string
	let snapshotPath: string

	beforeEach(() => {
		snapshotDir = fs.mkdtempSync(path.join(tmpdir(), 'tevm-snapshot-manager-'))
		snapshotPath = path.join(snapshotDir, 'test.snap.json')
		manager = new SnapshotManager(() => snapshotPath)
	})

	afterEach(async () => {
		fs.rmSync(snapshotDir, { recursive: true, force: true })
	})

	afterAll(() => {
		fs.rmSync(setupSnapshotPath, { force: true })
	})

	it('should initialize with empty snapshots when no file exists', async () => {
		expect(manager.has('test-key')).toBe(false)
		expect(manager.get('test-key')).toBeUndefined()
	})

	it('should set and get snapshot values', async () => {
		const testData = { result: '0x123' }
		manager.set('test-key', testData)

		expect(manager.has('test-key')).toBe(true)
		expect(manager.get('test-key')).toEqual(testData)
	})

	it('should save snapshots to disk', async () => {
		const testData = { result: '0x123' }
		manager.set('test-key', testData)

		await manager.save()

		const content = fs.readFileSync(snapshotPath, 'utf-8')
		const saved = JSON.parse(content)

		expect(saved['test-key']).toEqual(testData)
	})

	it('should load existing snapshots from disk', async () => {
		// Create a snapshot file manually
		const testData = { 'existing-key': { result: '0x456' } }
		fs.writeFileSync(snapshotPath, JSON.stringify(testData, null, 2))

		// Create new manager to load from disk
		const newManager = new SnapshotManager(() => snapshotPath)

		expect(newManager.has('existing-key')).toBe(true)
		expect(newManager.get('existing-key')).toEqual({ result: '0x456' })
	})

	it('should handle multiple snapshots', async () => {
		const data1 = { result: '0x111' }
		const data2 = { result: '0x222' }
		const data3 = { result: '0x333' }

		manager.set('key1', data1)
		manager.set('key2', data2)
		manager.set('key3', data3)

		expect(manager.get('key1')).toEqual(data1)
		expect(manager.get('key2')).toEqual(data2)
		expect(manager.get('key3')).toEqual(data3)

		await manager.save()

		// Verify all saved
		const newManager = new SnapshotManager(() => snapshotPath)

		expect(newManager.get('key1')).toEqual(data1)
		expect(newManager.get('key2')).toEqual(data2)
		expect(newManager.get('key3')).toEqual(data3)
	})

	it('should throw on invalid snapshot file', async () => {
		// Create corrupt file
		fs.writeFileSync(snapshotPath, 'invalid json content')

		// Should throw on invalid snapshot file
		expect(() => new SnapshotManager(() => snapshotPath)).toThrow('"invalid json content" is not valid JSON')
	})

	it('should reload snapshots from disk when checking cache', async () => {
		const testData = { result: '0xabc' }
		manager.set('reload-test', testData)
		await manager.save()

		// Create new manager to simulate different process
		const newManager = new SnapshotManager(() => snapshotPath)

		expect(newManager.get('reload-test')).toEqual(testData)
	})

	// Regression: an array or scalar JSON document was accepted as index-keyed cache entries.
	it.each([
		['an array', '[{"result":"0x1"}]'],
		['null', 'null'],
		['a string', '"0x1"'],
		['a number', '42'],
	])('should fail closed when the snapshot file holds %s', (_label, content) => {
		fs.writeFileSync(snapshotPath, content)

		expect(() => new SnapshotManager(() => snapshotPath)).toThrow('expected a JSON object of cache entries')
	})

	it('should treat a whitespace-only snapshot file as empty', () => {
		fs.writeFileSync(snapshotPath, ' \n\t ')
		const emptyManager = new SnapshotManager(() => snapshotPath)

		expect(emptyManager.has('anything')).toBe(false)
	})

	it('should round-trip prototype-named keys without touching Object.prototype', async () => {
		manager.set('__proto__', { polluted: true })
		manager.set('constructor', '0x1')
		manager.set('toString', '0x2')
		await manager.save()

		const reloaded = new SnapshotManager(() => snapshotPath)
		expect(reloaded.get('__proto__')).toEqual({ polluted: true })
		expect(reloaded.get('constructor')).toBe('0x1')
		expect(reloaded.get('toString')).toBe('0x2')
		expect(reloaded.has('hasOwnProperty')).toBe(false)
		expect(({} as Record<string, unknown>)['polluted']).toBeUndefined()
	})

	it('should not write a file when there is nothing to save', async () => {
		await manager.save()

		expect(fs.existsSync(snapshotPath)).toBe(false)
	})

	it('should serialize concurrent saves and keep the last state', async () => {
		const saves: Promise<void>[] = []
		for (let i = 0; i < 25; i++) {
			manager.set(`key-${i}`, i)
			saves.push(manager.save())
		}
		await Promise.all(saves)

		const saved = JSON.parse(fs.readFileSync(snapshotPath, 'utf-8'))
		expect(Object.keys(saved)).toHaveLength(25)
		expect(saved['key-24']).toBe(24)
		expect(fs.readdirSync(snapshotDir)).toEqual(['test.snap.json'])
	})

	// Regression: a failed atomic swap left `<snapshot>.<pid>.<time>.<rand>.tmp` behind.
	it('should remove the temp file and stay usable when the atomic swap fails', async () => {
		manager.set('key', '0x1')
		// A non-empty directory at the snapshot path makes rename() fail.
		fs.mkdirSync(path.join(snapshotPath, 'blocker'), { recursive: true })

		await expect(manager.save()).rejects.toThrow()
		expect(fs.readdirSync(snapshotDir)).toEqual(['test.snap.json'])

		fs.rmSync(snapshotPath, { recursive: true, force: true })
		await manager.save()
		expect(JSON.parse(fs.readFileSync(snapshotPath, 'utf-8'))).toEqual({ key: '0x1' })
	})
	const open = () => new SnapshotManager(() => snapshotPath)
	const disk = () => JSON.parse(fs.readFileSync(snapshotPath, 'utf-8'))
	const seed = (data: object) => fs.writeFileSync(snapshotPath, JSON.stringify(data))
	const unblock = () => fs.rmSync(snapshotPath, { recursive: true, force: true })
	// A non-empty directory at the snapshot path makes save() fail.
	const block = () => {
		unblock()
		fs.mkdirSync(path.join(snapshotPath, 'blocker'), { recursive: true })
	}

	it('merges sequential saves from independent managers', async () => {
		const [a, b] = [open(), open()]
		a.set('a', 1)
		b.set('b', 2)
		await a.save()
		await b.save()
		expect(disk()).toEqual({ a: 1, b: 2 })
	})

	it('merges overlapping saves from independent managers', async () => {
		const managers = Array.from({ length: 10 }, open)
		for (const [i, m] of managers.entries()) m.set(`k${i}`, i)
		await Promise.all(managers.map((m) => m.save()))
		expect(disk()).toEqual(Object.fromEntries(managers.map((_, i) => [`k${i}`, i])))
		expect(fs.readdirSync(snapshotDir)).toEqual(['test.snap.json'])
	})

	it('does not revert a key it loaded but never edited', async () => {
		seed({ k: 'old' })
		const [a, b] = [open(), open()]
		a.set('k', 'new')
		b.set('other', 1)
		await a.save()
		await b.save()
		expect(disk()).toEqual({ k: 'new', other: 1 })
	})

	it('resolves same-key conflicts in save-call order', async () => {
		const [a, b] = [open(), open()]
		a.set('k', 'a')
		a.set('onlyA', 1)
		b.set('k', 'b')
		await Promise.all([a.save(), b.save()])
		expect(disk()).toEqual({ k: 'b', onlyA: 1 })
	})

	it('does not re-save clean keys over newer values', async () => {
		const a = open()
		a.set('k', 1)
		await a.save()
		const b = open()
		b.set('k', 2)
		await b.save()
		await a.save()
		expect(disk()).toEqual({ k: 2 })
		a.set('other', 3)
		await a.save()
		expect(disk()).toEqual({ k: 2, other: 3 })
	})

	it('writes only the latest of repeated edits during overlap', async () => {
		const [a, b] = [open(), open()]
		a.set('k', 1)
		a.set('k', 2)
		b.set('b', 3)
		await Promise.all([a.save(), b.save()])
		expect(disk()).toEqual({ k: 2, b: 3 })
	})

	it('keeps an edit made during an in-flight save dirty', async () => {
		const [a, b] = [open(), open()]
		a.set('k', 1)
		const inFlight = a.save()
		a.set('k', 2)
		await inFlight
		b.set('b', 3)
		await b.save()
		await a.save()
		expect(disk()).toEqual({ k: 2, b: 3 })
	})

	it('retries failed edits against the current file', async () => {
		const a = open()
		a.set('a', 1)
		block()
		await expect(a.save()).rejects.toThrow()
		unblock()
		seed({ b: 2 })
		await a.save()
		expect(disk()).toEqual({ a: 1, b: 2 })
	})

	it('recovers the shared queue after overlapping failures', async () => {
		const [a, b] = [open(), open()]
		a.set('a', 1)
		b.set('b', 2)
		block()
		const results = await Promise.allSettled([a.save(), b.save()])
		expect(results.map((r) => r.status)).toEqual(['rejected', 'rejected'])
		unblock()
		await Promise.all([a.save(), b.save()])
		expect(disk()).toEqual({ a: 1, b: 2 })
	})

	it('retries the latest edit, then marks it clean', async () => {
		const a = open()
		a.set('k', 1)
		block()
		await expect(a.save()).rejects.toThrow()
		a.set('k', 2)
		unblock()
		await a.save()
		expect(disk()).toEqual({ k: 2 })
		const b = open()
		b.set('k', 3)
		await b.save()
		await a.save()
		expect(disk()).toEqual({ k: 3 })
	})

	it('preserves a corrupt file and retries after it is repaired', async () => {
		manager.set('new', 1)
		fs.writeFileSync(snapshotPath, '[]')
		await expect(manager.save()).rejects.toThrow('Invalid snapshot file')
		expect(fs.readFileSync(snapshotPath, 'utf8')).toBe('[]')
		seed({ before: 0 })
		await manager.save()
		expect(disk()).toEqual({ before: 0, new: 1 })
	})

	it('retains changes queued after a save even when another writer edits the same key', async () => {
		const b = open()
		manager.set('key', 1)
		const first = manager.save()
		b.set('key', 2)
		const second = b.save()
		manager.set('key', 3)
		await Promise.all([first, second])
		expect(disk()).toEqual({ key: 2 })
		await manager.save()
		expect(disk()).toEqual({ key: 3 })
	})

	it('agrees with a serial reference across 256 save batches from stale writers', async () => {
		let seed = 0x5a7e
		const draw = (limit: number) => {
			seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
			return Math.floor((seed / 2 ** 32) * limit)
		}
		const writers = Array.from({ length: 5 }, open)
		const reference: Record<string, number | null> = {}
		for (let round = 0; round < 32; round++) {
			const saves: Promise<void>[] = []
			for (let batch = 0; batch < 8; batch++) {
				const writer = writers[draw(writers.length)]!
				const edits = draw(6)
				for (let edit = 0; edit < edits; edit++) {
					const key = `key-${draw(17)}`
					const value = draw(4) === 0 ? null : draw(10000)
					writer.set(key, value)
					reference[key] = value
				}
				saves.push(writer.save())
			}
			await Promise.all(saves)
			expect(disk()).toEqual(reference)
		}
	})

	it('saves new entries when cleanup removes a file just before the read', async () => {
		seed({ old: 1 })
		const read = fs.readFileSync
		const hook = vi.spyOn(fs, 'readFileSync').mockImplementationOnce((file, encoding) => {
			fs.unlinkSync(snapshotPath)
			return read(file, encoding)
		})
		try {
			manager.set('new', 2)
			await manager.save()
		} finally {
			hook.mockRestore()
		}
		expect(disk()).toEqual({ new: 2 })
	})

	it('does not replace the snapshot on a read error other than a missing file', async () => {
		seed({ old: 1 })
		const error = Object.assign(new Error('disk error'), { code: 'EIO' })
		const hook = vi.spyOn(fs, 'readFileSync').mockImplementationOnce(() => {
			throw error
		})
		try {
			manager.set('new', 2)
			await expect(manager.save()).rejects.toBe(error)
		} finally {
			hook.mockRestore()
		}
		expect(disk()).toEqual({ old: 1 })
		await manager.save()
		expect(disk()).toEqual({ old: 1, new: 2 })
	})
})
