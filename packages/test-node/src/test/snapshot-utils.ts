import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { EIP1193Parameters, EIP1193RequestFn, EIP1474Methods } from 'viem'
import { assert } from 'vitest'

/**
 * Fresh snapshot directory for the shared client in `vitest.setup.ts`, one per spec file.
 * Starting empty means an assertion can only be satisfied by an entry recorded in this run.
 */
export const setupSnapshotDir = path.join(tmpdir(), `tevm-test-node-setup-${randomUUID()}`)
export const setupSnapshotPath = path.join(setupSnapshotDir, 'setup.snap.json')

/**
 * Get snapshot entries from the JSON snapshot format
 */
export const getSnapshotEntries = (snapshotPath: string): Record<string, any> => {
	if (!fs.existsSync(snapshotPath)) return {}
	const content = fs.readFileSync(snapshotPath, 'utf-8')
	if (content.trim() === '') return {}
	return JSON.parse(content)
}

/**
 * Create a mock transport for testing
 */
export const createMockTransport = (responses: Record<string, any> = {}): { request: EIP1193RequestFn } => {
	return {
		request: async (params) => {
			const key = JSON.stringify(['2.0', params.method, ...(Array.isArray(params.params) ? params.params : [])])
			if (key in responses) return responses[key]
			throw new Error(`Unexpected request: ${params.method}`)
		},
	}
}

/**
 * Create assertions that read the snapshot file at the resolved path
 */
export const createSnapshotAssertions = (resolveSnapshotPath: () => string) => {
	const isMethodCached = <TMethod extends EIP1193Parameters<EIP1474Methods>['method']>(
		method: TMethod,
		withParams?: (params: any) => boolean,
	): boolean => {
		const entries = getSnapshotEntries(resolveSnapshotPath())
		return Object.keys(entries).some((key) => {
			try {
				const parsedKey = JSON.parse(key)
				const keyMethod = Array.isArray(parsedKey) && parsedKey.length >= 2 ? parsedKey[1] : null

				if (keyMethod !== method) return false

				if (withParams && Array.isArray(parsedKey) && parsedKey.length > 2) {
					const params = parsedKey.slice(2)
					return withParams(params as any)
				}

				return true
			} catch {
				return false
			}
		})
	}

	return {
		/** Assert that a method is cached in the snapshot entries */
		assertMethodCached: <TMethod extends EIP1193Parameters<EIP1474Methods>['method']>(
			method: TMethod,
			withParams?: (params: any) => boolean,
		) => assert(isMethodCached(method, withParams), `${method} should be cached`),
		/** Assert that a method is not cached in the snapshot entries */
		assertMethodNotCached: <TMethod extends EIP1193Parameters<EIP1474Methods>['method']>(
			method: TMethod,
			withParams?: (params: any) => boolean,
		) => assert(!isMethodCached(method, withParams), `${method} should NOT be cached`),
	}
}

/**
 * Assertions for the shared client in `vitest.setup.ts`
 */
export const { assertMethodCached, assertMethodNotCached } = createSnapshotAssertions(() => setupSnapshotPath)
