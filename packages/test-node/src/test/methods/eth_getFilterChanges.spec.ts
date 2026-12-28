import { describe, expect, it } from 'vitest'
import { TRANSACTION_HASH } from '../constants.js'
import { createMethodFixture } from '../methodFixture.js'

describe('eth_getFilterChanges', () => {
	it('polls the same filter twice without replaying or recording consumed changes', async ({ onTestFinished }) => {
		const { request, upstream, expectUncached } = createMethodFixture(onTestFinished)
		const create = { method: 'eth_newPendingTransactionFilter' } as const
		upstream.mockResolvedValueOnce('0x51').mockResolvedValueOnce([TRANSACTION_HASH]).mockResolvedValueOnce([])

		const id = await request(create)
		expect(id).toBe('0x51')
		const poll = { method: 'eth_getFilterChanges', params: [id] } as const
		expect(await request(poll)).toEqual([TRANSACTION_HASH])
		expect(await request(poll)).toEqual([])
		expect(upstream.mock.calls.map(([args]) => args)).toEqual([create, poll, poll])
		await expectUncached()
	})
})
