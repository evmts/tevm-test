import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, type TestContext, vi } from 'vitest'
import { createCachedTransport } from '../snapshot/createCachedTransport.js'
import { SnapshotManager } from '../snapshot/SnapshotManager.js'
import { createMockForkTransport } from './mockTransport.js'

export const createMethodFixture = (onTestFinished: TestContext['onTestFinished']) => {
	const dir = mkdtempSync(join(tmpdir(), 'tevm-method-'))
	onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
	const resolvePath = () => join(dir, 'rpc.json')
	const provider = createMockForkTransport()
	const upstream = vi.spyOn(provider, 'request').mockRejectedValue(new Error('Unexpected upstream request'))
	const manager = new SnapshotManager(resolvePath)
	const { request } = createCachedTransport(provider, manager, 'onRequest')
	const reopen = () => createCachedTransport(provider, new SnapshotManager(resolvePath), 'onRequest')

	const expectUncached = async () => {
		// Prove that saving works even when none of the tested requests should be written.
		manager.set('control', true)
		await manager.save()
		expect(JSON.parse(readFileSync(resolvePath(), 'utf8'))).toEqual({ control: true })
	}

	return { request, upstream, reopen, expectUncached }
}
