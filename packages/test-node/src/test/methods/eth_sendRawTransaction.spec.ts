import { PREFUNDED_ACCOUNTS } from '@tevm/utils'
import { describe, expect, it } from 'vitest'
import { chain, TRANSACTION_HASH } from '../constants.js'
import { createMethodFixture } from '../methodFixture.js'

describe('eth_sendRawTransaction', () => {
	it('forwards an identical submission again and propagates a provider rejection', async ({ onTestFinished }) => {
		const { request, upstream, expectUncached } = createMethodFixture(onTestFinished)
		const tx = await PREFUNDED_ACCOUNTS[0].signTransaction({
			to: PREFUNDED_ACCOUNTS[1].address,
			data: '0x',
			gas: 21_000n,
			gasPrice: 1_000_000_000n,
			nonce: 1,
			chainId: chain.id,
		})
		const submission = { method: 'eth_sendRawTransaction', params: [tx] } as const
		const duplicate = new Error('already known')
		upstream.mockResolvedValueOnce(TRANSACTION_HASH).mockRejectedValueOnce(duplicate)

		expect(await request(submission)).toBe(TRANSACTION_HASH)
		await expect(request(submission)).rejects.toBe(duplicate)
		expect(upstream.mock.calls.map(([args]) => args)).toEqual([submission, submission])
		await expectUncached()
	})
})
