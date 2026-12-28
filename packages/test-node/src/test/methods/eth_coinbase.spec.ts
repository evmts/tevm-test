import { describe, it } from 'vitest'
import { assertMethodCached } from '../snapshot-utils.js'
import { client } from '../vitest.setup.js'

describe('eth_coinbase', () => {
	it('should create a cache entry', async () => {
		await client.transport.tevm.forkTransport?.request({ method: 'eth_coinbase' })
		await client.saveSnapshots()
		assertMethodCached('eth_coinbase')
	})
})
