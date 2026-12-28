import { describe, expect, it } from 'vitest'
import { TRANSACTION_HASH, USER_OPERATION_HASH } from '../constants.js'
import { createMethodFixture } from '../methodFixture.js'

describe('eth_getUserOperationReceipt', () => {
	it('replays receipts separately from operations and other hashes on disk', async ({ onTestFinished }) => {
		const { request, upstream, reopen } = createMethodFixture(onTestFinished)
		const method = 'eth_getUserOperationReceipt'
		const mixedHash = `0x${USER_OPERATION_HASH.slice(2, 10).toUpperCase()}${USER_OPERATION_HASH.slice(10)}` as const
		const otherHash = `0x${'ab'.repeat(32)}` as const
		const first = { method, params: [mixedHash] } as const
		const second = { method, params: [otherHash] } as const
		const lookup = { method: 'eth_getUserOperationByHash', params: [USER_OPERATION_HASH] } as const
		const receipt = { userOpHash: USER_OPERATION_HASH, success: true }
		const other = { userOpHash: otherHash, success: false }
		const operation = { transactionHash: TRANSACTION_HASH, userOperation: { nonce: '0x1' } }
		upstream.mockResolvedValueOnce(receipt).mockResolvedValueOnce(other).mockResolvedValueOnce(operation)

		expect(await request(first)).toEqual(receipt)
		expect(await request(second)).toEqual(other)
		expect(await request(lookup)).toEqual(operation)

		const replay = reopen()
		expect(await replay.request(lookup)).toEqual(operation)
		expect(await replay.request(second)).toEqual(other)
		expect(await replay.request({ method, params: [USER_OPERATION_HASH] })).toEqual(receipt)
		expect(upstream.mock.calls.map(([args]) => args)).toEqual([first, second, lookup])
	})
})
