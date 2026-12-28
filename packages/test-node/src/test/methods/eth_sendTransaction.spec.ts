import { PREFUNDED_ACCOUNTS } from '@tevm/utils'
import { describe, expect, it } from 'vitest'
import { TRANSACTION_HASH } from '../constants.js'
import { createMethodFixture } from '../methodFixture.js'

describe('eth_sendTransaction', () => {
	it('forwards every submission even when the sender and data are identical', async ({ onTestFinished }) => {
		const { request, upstream, expectUncached } = createMethodFixture(onTestFinished)
		const submission = {
			method: 'eth_sendTransaction',
			params: [{ from: PREFUNDED_ACCOUNTS[0].address, to: PREFUNDED_ACCOUNTS[1].address, data: '0x' }],
		} as const
		const secondHash = `0x${'be'.repeat(32)}` as const
		upstream.mockResolvedValueOnce(TRANSACTION_HASH).mockResolvedValueOnce(secondHash)

		expect(await request(submission)).toBe(TRANSACTION_HASH)
		expect(await request(submission)).toBe(secondHash)
		expect(upstream.mock.calls.map(([args]) => args)).toEqual([submission, submission])
		await expectUncached()
	})
})
