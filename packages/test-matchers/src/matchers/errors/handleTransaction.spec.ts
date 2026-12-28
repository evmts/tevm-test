import { ExecutionRevertedError, type Hex, RpcRequestError } from 'viem'
import { describe, expect, it } from 'vitest'
import { handleTransaction } from './handleTransaction.js'

const reject = (error: Error) => handleTransaction(Promise.reject(error), {})

// Providers disagree on what a revert carries. Some send no data at all.
describe('handleTransaction with an incomplete revert error', () => {
	it('reports a revert without a reason when the error has no data', async () => {
		const result = await reject(new ExecutionRevertedError({ message: 'out of budget' }))
		expect(result).toMatchObject({ isRevert: true, isError: false, revertReason: undefined })
		expect('decodedRevertData' in result && result.decodedRevertData).toBeUndefined()
	})

	it('ignores revert data that is not hex', async () => {
		const error = new RpcRequestError({
			body: {},
			error: { code: 3, message: 'execution reverted', data: 'Reverted' },
			url: 'http://localhost',
		})
		const result = await reject(error)
		expect(result).toMatchObject({ isRevert: true, isError: false, revertReason: undefined })
	})

	it('still decodes nested raw data', async () => {
		const raw: Hex = '0x356680b7'
		const error = new RpcRequestError({
			body: {},
			error: { code: 3, message: 'execution reverted', data: { data: raw } as never },
			url: 'http://localhost',
		})
		const result = await reject(error)
		expect(result).toMatchObject({ isRevert: true, rawRevertData: raw, revertReason: 'custom error: 0x356680b7' })
	})
})
