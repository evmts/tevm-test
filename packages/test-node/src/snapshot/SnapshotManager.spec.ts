import fs from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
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
})
