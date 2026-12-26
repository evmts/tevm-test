import fs from 'node:fs'
import fsPromises from 'node:fs/promises'
import path from 'node:path'
import { resolveBunTestSnapshotPath } from '../internal/resolveBunTestSnapshotPath.js'
import { resolveVitestTestSnapshotPath } from '../internal/resolveVitestTestSnapshotPath.js'
import type { TestOptions } from '../types.js'

/**
 * Manages reading and writing of snapshot files for test caching
 * Places snapshots in __rpc_snapshots__/ subdirectory next to test files using vitest or Bun test context
 */
export class SnapshotManager {
	// Serialize each read/merge/rename in this module, including saves by other clients.
	private static readonly writers = new Map<string, Promise<void>>()
	private readonly snapshots: Map<string, unknown>
	private changes = new Map<string, unknown>()
	private readonly retry = new Map<string, unknown>()
	private readonly snapshotPath: string

	constructor(resolveSnapshotPath?: TestOptions['resolveSnapshotPath']) {
		this.snapshotPath = path.resolve(this.resolveSnapshotPath(resolveSnapshotPath))
		this.snapshots = this.load()
	}

	/**
	 * Resolve the snapshot file path
	 * Snapshots are placed in __rpc_snapshots__/ subdirectory next to test files (vitest/bun mode)
	 * or at custom location (function mode)
	 */
	private resolveSnapshotPath(resolver?: TestOptions['resolveSnapshotPath']): string {
		if (resolver === 'vitest') {
			return resolveVitestTestSnapshotPath()
		} else if (resolver === 'bun') {
			return resolveBunTestSnapshotPath()
		} else if (typeof resolver === 'function') {
			return resolver()
		}

		// Try to detect test runner when no resolver is provided
		try {
			return resolveVitestTestSnapshotPath()
		} catch {}
		try {
			return resolveBunTestSnapshotPath()
		} catch {}
		throw new Error(
			'Unable to resolve test file path. @tevm/test-node requires running within a vitest or bun test context, or provide a custom resolveSnapshotPath function.',
		)
	}

	private load(): Map<string, unknown> {
		let content: string
		try {
			content = fs.readFileSync(this.snapshotPath, 'utf-8')
		} catch (error) {
			// Fixture cleanup may remove the file immediately before this read.
			if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') return new Map()
			throw error
		}
		if (!content.trim()) return new Map()
		const data: unknown = JSON.parse(content)
		if (data === null || typeof data !== 'object' || Array.isArray(data)) {
			throw new Error(`Invalid snapshot file ${this.snapshotPath}: expected a JSON object of cache entries`)
		}
		return new Map(Object.entries(data))
	}

	/**
	 * Get a snapshot by key
	 */
	get(key: string): any | undefined {
		return this.snapshots.get(key)
	}

	/**
	 * Set a snapshot value
	 */
	set(key: string, value: any): void {
		this.snapshots.set(key, value)
		this.changes.set(key, value)
	}

	/**
	 * Check if a snapshot exists
	 */
	has(key: string): boolean {
		return this.snapshots.has(key)
	}

	/** Save this batch in call order. Later edits belong to the next save. */
	async save(): Promise<void> {
		const batch = this.changes
		this.changes = new Map()
		const writers = SnapshotManager.writers
		const previous = writers.get(this.snapshotPath) ?? Promise.resolve()
		const current = previous.catch(() => {}).then(() => this.write(batch))
		writers.set(this.snapshotPath, current)
		try {
			await current
		} finally {
			if (writers.get(this.snapshotPath) === current) writers.delete(this.snapshotPath)
		}
	}

	private async write(batch: Map<string, unknown>): Promise<void> {
		// Keep an unsuccessful batch for retry. Newer edits to the same key supersede it.
		for (const [key, value] of batch) this.retry.set(key, value)
		if (this.retry.size === 0) return

		const dir = path.dirname(this.snapshotPath)
		await fsPromises.mkdir(dir, { recursive: true })
		const latest = this.load()
		for (const [key, value] of this.retry) latest.set(key, value)
		const data = Object.fromEntries(latest)
		const content = JSON.stringify(data, null, 2)
		const tempPath = `${this.snapshotPath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`

		try {
			await fsPromises.writeFile(tempPath, content, 'utf-8')
			await fsPromises.rename(tempPath, this.snapshotPath)
			this.retry.clear()
		} catch (error) {
			// Never leave a partial temp file next to the snapshot when the atomic swap fails.
			await fsPromises.rm(tempPath, { force: true })
			throw error
		}
	}
}
