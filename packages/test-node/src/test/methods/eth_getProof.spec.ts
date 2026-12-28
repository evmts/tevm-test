import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PREFUNDED_ACCOUNTS } from '@tevm/utils'
import { describe, expect, it, vi } from 'vitest'
import { createCachedTransport } from '../../snapshot/createCachedTransport.js'
import { SnapshotManager } from '../../snapshot/SnapshotManager.js'
import { BLOCK_NUMBER } from '../constants.js'
import { createMockForkTransport } from '../mockTransport.js'

describe('eth_getProof', () => {
	it('replays only matching static requests after reloading a snapshot', async ({ onTestFinished }) => {
		const dir = mkdtempSync(join(tmpdir(), 'tevm-proof-cache-'))
		onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
		const resolvePath = () => join(dir, 'proof.json')
		const provider = createMockForkTransport()
		const upstream = vi.spyOn(provider, 'request')
		const open = () => createCachedTransport(provider, new SnapshotManager(resolvePath), 'onRequest')
		const address = PREFUNDED_ACCOUNTS[0].address
		const request = { method: 'eth_getProof', params: [address, ['0x0'], BLOCK_NUMBER] } as const

		const recorded = await open().request(request)
		expect(upstream).toHaveBeenCalledTimes(1)
		const replay = open()
		expect(await replay.request(request)).toEqual(recorded)
		expect(upstream).toHaveBeenCalledTimes(1)

		await replay.request({ method: 'eth_getProof', params: [address, ['0x1'], BLOCK_NUMBER] })
		expect(upstream).toHaveBeenCalledTimes(2)
		const latest = { method: 'eth_getProof', params: [address, ['0x0'], 'latest'] } as const
		await replay.request(latest)
		await replay.request(latest)
		expect(upstream).toHaveBeenCalledTimes(4)
	})
})
