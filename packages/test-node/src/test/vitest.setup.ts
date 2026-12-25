import fs from 'node:fs'
import { afterAll, beforeAll, vi } from 'vitest'
import { createTestSnapshotClient } from '../createTestSnapshotClient.js'
import type { TestSnapshotClient } from '../types.js'
import { BLOCK_NUMBER, chain } from './constants.js'
import { createMockForkTransport } from './mockTransport.js'
import { setupSnapshotDir, setupSnapshotPath } from './snapshot-utils.js'

const { createMockHttpServer } = vi.hoisted(() => {
	let nextPort = 18_545

	return {
		createMockHttpServer: () => {
			const listeners = new Map<string, Array<() => void>>()
			const port = nextPort++
			const server = {
				once: (event: string, listener: () => void) => {
					listeners.set(event, [...(listeners.get(event) ?? []), listener])
					return server
				},
				listen: (_port: number, _host: string, callback?: () => void) => {
					callback?.()
					for (const listener of listeners.get('listening') ?? []) listener()
					listeners.delete('listening')
					return server
				},
				address: () => ({ port }),
				close: (callback: (err?: Error) => void) => {
					callback()
					return server
				},
			}
			return server
		},
	}
})

vi.mock('tevm/server', () => ({
	createServer: createMockHttpServer,
}))

// Global client instance
export const client: TestSnapshotClient = createTestSnapshotClient({
	fork: {
		transport: createMockForkTransport(),
		blockTag: BigInt(BLOCK_NUMBER) + 1n,
	},
	common: chain,
	// Only `saveSnapshots()` writes, so files whose tests are all todo (no `afterAll`) leave nothing behind.
	test: { resolveSnapshotPath: () => setupSnapshotPath, autosave: 'onStop' },
})

beforeAll(async () => {
	// Surface fork initialization failures instead of letting them race test shutdown.
	await client.tevmReady()
})

afterAll(() => {
	fs.rmSync(setupSnapshotDir, { recursive: true, force: true })
})
