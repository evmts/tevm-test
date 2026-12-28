import { PREFUNDED_ACCOUNTS } from '@tevm/utils'
import { describe, expect, it } from 'vitest'
import { BLOCK_HASH, BLOCK_NUMBER, TRANSACTION_HASH } from '../constants.js'
import { createMethodFixture } from '../methodFixture.js'

describe('eth_getFilterLogs', () => {
	it('fetches current logs on every poll without recording them', async ({ onTestFinished }) => {
		const { request, upstream, expectUncached } = createMethodFixture(onTestFinished)
		const create = { method: 'eth_newFilter', params: [{ fromBlock: 'latest' }] } as const
		const log = {
			address: PREFUNDED_ACCOUNTS[0].address,
			blockHash: BLOCK_HASH,
			blockNumber: BLOCK_NUMBER,
			data: '0x',
			logIndex: '0x0',
			removed: false,
			topics: [],
			transactionHash: TRANSACTION_HASH,
			transactionIndex: '0x0',
		}
		upstream.mockResolvedValueOnce('0x41').mockResolvedValueOnce([]).mockResolvedValueOnce([log])

		const id = await request(create)
		expect(id).toBe('0x41')
		const poll = { method: 'eth_getFilterLogs', params: [id] } as const
		expect(await request(poll)).toEqual([])
		expect(await request(poll)).toEqual([log])
		expect(upstream.mock.calls.map(([args]) => args)).toEqual([create, poll, poll])
		await expectUncached()
	})
})
