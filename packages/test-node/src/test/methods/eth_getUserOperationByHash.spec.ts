import { describe, expect, it } from 'vitest'
import { TRANSACTION_HASH, USER_OPERATION_HASH } from '../constants.js'
import { createMethodFixture } from '../methodFixture.js'

describe('eth_getUserOperationByHash', () => {
	it('replays operations by normalized hash after reopening the snapshot', async ({ onTestFinished }) => {
		const { request, upstream, reopen } = createMethodFixture(onTestFinished)
		const method = 'eth_getUserOperationByHash'
		const mixedHash = `0x${USER_OPERATION_HASH.slice(2, 10).toUpperCase()}${USER_OPERATION_HASH.slice(10)}` as const
		const first = { method, params: [mixedHash] } as const
		const second = { method, params: [`0x${'ab'.repeat(32)}`] } as const
		const operation = { transactionHash: TRANSACTION_HASH, userOperation: { nonce: '0x1' } }
		const other = { transactionHash: TRANSACTION_HASH, userOperation: { nonce: '0x2' } }
		upstream.mockResolvedValueOnce(operation).mockResolvedValueOnce(other)

		expect(await request(first)).toEqual(operation)
		expect(await request(second)).toEqual(other)

		const replay = reopen()
		expect(await replay.request(second)).toEqual(other)
		expect(await replay.request({ method, params: [USER_OPERATION_HASH] })).toEqual(operation)
		expect(upstream.mock.calls.map(([args]) => args)).toEqual([first, second])
	})
})
