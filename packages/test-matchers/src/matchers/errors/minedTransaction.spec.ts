import {
	createClient,
	custom,
	encodeAbiParameters,
	encodeErrorResult,
	type Hex,
	hexToBigInt,
	pad,
	parseAbi,
} from 'viem'
import { getTransactionReceipt } from 'viem/actions'
import { describe, expect, it } from 'vitest'

const abi = parseAbi(['error InsufficientBalance(uint256 available, uint256 required)', 'error Unauthorized()'])
const from = `0x${'a1'.repeat(20)}` as const
const to = `0x${'b2'.repeat(20)}` as const
const blockHash = pad('0xb10c')
const succeeded = pad('0x01')
const reverted = pad('0x02')

// JSON-RPC answers of a node that mined one successful and one reverted transaction. A receipt only says
// that a transaction failed, so the revert data has to come from re-running the same call.
const createNodeClient = (revertData: Hex) => {
	const input = '0xc0ffee00'
	const value = '0x7'
	return createClient({
		transport: custom(
			{
				request: async ({ method, params }) => {
					if (method === 'eth_getTransactionReceipt') {
						return {
							blockHash,
							blockNumber: '0x1',
							contractAddress: null,
							cumulativeGasUsed: '0x5208',
							effectiveGasPrice: '0x1',
							from,
							gasUsed: '0x5208',
							logs: [],
							logsBloom: `0x${'00'.repeat(256)}`,
							status: params[0] === succeeded ? '0x1' : '0x0',
							to,
							transactionHash: params[0],
							transactionIndex: '0x0',
							type: '0x0',
						}
					}
					if (method === 'eth_getTransactionByHash') {
						return {
							blockHash,
							blockNumber: '0x1',
							from,
							gas: '0x5208',
							gasPrice: '0x1',
							hash: params[0],
							input,
							nonce: '0x0',
							to,
							transactionIndex: '0x0',
							type: '0x0',
							value,
						}
					}
					if (method === 'eth_estimateGas') {
						const [call] = params
						// Any other call would not hit the revert.
						if (call.from !== from || call.to !== to || call.data !== input) return '0x5208'
						if (hexToBigInt(call.value ?? '0x0') !== hexToBigInt(value)) return '0x5208'
						throw Object.assign(new Error('execution reverted'), { code: 3, data: revertData })
					}
					throw new Error(`Unexpected RPC method ${method}`)
				},
			},
			{ retryCount: 0 },
		),
	})
}

const errorString = (reason: string): Hex => `0x08c379a0${encodeAbiParameters([{ type: 'string' }], [reason]).slice(2)}`

describe('revert matchers with an already mined transaction', () => {
	it('reports a mined revert from its hash or its receipt', async () => {
		const client = createNodeClient(errorString('paused'))

		await expect(reverted).toBeReverted(client)
		await expect(await getTransactionReceipt(client, { hash: reverted })).toBeReverted(client)
		await expect(expect(reverted).not.toBeReverted(client)).rejects.toThrow('Expected transaction not to be reverted')
	})

	it('does not report a mined success as reverted', async () => {
		const client = createNodeClient(errorString('paused'))

		await expect(succeeded).not.toBeReverted(client)
		await expect(expect(succeeded).toBeReverted(client)).rejects.toThrow('Expected transaction to be reverted')
	})

	it('recovers the revert string', async () => {
		const client = createNodeClient(errorString('paused'))

		await expect(reverted).toBeRevertedWithString(client, 'paused')
		await expect(reverted).not.toBeRevertedWithString(client, 'other')
		await expect(succeeded).not.toBeRevertedWithString(client, 'paused')
	})

	it('recovers the custom error and its arguments', async () => {
		const client = createNodeClient(encodeErrorResult({ abi, errorName: 'InsufficientBalance', args: [5n, 9n] }))

		await expect(reverted).toBeRevertedWithError(client, { abi }, 'InsufficientBalance').withErrorArgs(5n, 9n)
		await expect(reverted)
			.toBeRevertedWithError(client, { abi }, 'InsufficientBalance')
			.withErrorNamedArgs({ required: 9n })
		await expect(reverted).not.toBeRevertedWithError(client, { abi }, 'Unauthorized')
		await expect(
			expect(reverted).toBeRevertedWithError(client, { abi }, 'InsufficientBalance').withErrorArgs(9n, 5n),
		).rejects.toThrow('Expected transaction to revert with the specified arguments')
	})
})
