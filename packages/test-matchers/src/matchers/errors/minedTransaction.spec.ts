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
const createNodeClient = (revertData: Hex, failingMethod?: string) => {
	const input = '0xc0ffee00'
	const value = '0x7'
	return createClient({
		transport: custom(
			{
				request: async ({ method, params }) => {
					if (method === failingMethod) throw gatewayError()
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

// Contains "revert" and decodable data, but is not an EVM execution revert.
const gatewayError = () =>
	Object.assign(new Error('gateway reverted the connection'), {
		code: -32603,
		data: errorString('fabricated'),
	})

const rejection = async (assertion: PromiseLike<unknown>): Promise<Error> => {
	try {
		await assertion
	} catch (error) {
		return error as Error
	}
	throw new Error('Expected the assertion to reject')
}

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
		const prefix = expect(reverted).toBeRevertedWithError(client, { abi }, 'InsufficientBalance').withErrorArgs(5n)
		await expect(prefix).rejects.toThrow('Expected transaction to revert with the specified arguments')
		await expect(reverted)
			.toBeRevertedWithError(client, { abi }, 'InsufficientBalance')
			.withErrorNamedArgs({ required: 9n })
		await expect(reverted).not.toBeRevertedWithError(client, { abi }, 'Unauthorized')
		await expect(
			expect(reverted).toBeRevertedWithError(client, { abi }, 'InsufficientBalance').withErrorArgs(9n, 5n),
		).rejects.toThrow('Expected transaction to revert with the specified arguments')
	})

	it('accepts custom errors without arguments', async () => {
		const client = createNodeClient(encodeErrorResult({ abi, errorName: 'Unauthorized' }))

		await expect(reverted).toBeRevertedWithError(client, { abi }, 'Unauthorized').withErrorArgs()
		await expect(reverted).toBeRevertedWithError(client, { abi }, 'Unauthorized').withErrorNamedArgs({})
	})

	it('treats an empty revert string as a revert string', async () => {
		const client = createNodeClient(errorString(''))

		await expect(reverted).toBeRevertedWithString(client, '')
		await expect(reverted).not.toBeRevertedWithString(client, 'other')
		await expect(succeeded).not.toBeRevertedWithString(client, '')

		const error = await rejection(expect(reverted).not.toBeReverted(client))
		expect(error.message).toContain('Expected transaction not to be reverted')
		expect(error.message).not.toContain('custom error')
	})

	it('does not treat missing revert data as an empty string', async () => {
		const client = createNodeClient('0x')

		await expect(reverted).toBeReverted(client)
		await expect(reverted).not.toBeRevertedWithString(client, '')
	})

	it.each(['eth_getTransactionByHash', 'eth_estimateGas'])(
		'keeps a mined revert without inventing a reason when %s fails',
		async (method) => {
			const client = createNodeClient(errorString('paused'), method)
			const receipt = await getTransactionReceipt(client, { hash: reverted })

			await expect(reverted).toBeReverted(client)
			await expect(receipt).toBeReverted(client)
			for (const reason of ['', 'paused', 'fabricated']) {
				await expect(reverted).not.toBeRevertedWithString(client, reason)
			}

			const error = await rejection(expect(reverted).not.toBeReverted(client))
			expect(error.message).toContain('Expected transaction not to be reverted')
			expect(error.message).toContain('unknown reason')
			expect(error.message).not.toContain('did not revert')
			expect(error.message).not.toContain('fabricated')
			expect(error.message).not.toContain('custom error')
		},
	)

	it('propagates a receipt failure through positive and negated matchers', async () => {
		const client = createNodeClient(errorString('paused'), 'eth_getTransactionReceipt')

		for (const assertion of [
			() => expect(reverted).toBeReverted(client),
			() => expect(reverted).not.toBeReverted(client),
			() => expect(reverted).toBeRevertedWithString(client, 'fabricated'),
			() => expect(reverted).not.toBeRevertedWithString(client, 'fabricated'),
		]) {
			const error = await rejection(assertion())
			expect(error.message).toContain('a different error was thrown')
			expect(error.message).not.toContain('fabricated')
			expect(String(error.cause)).toContain('gateway reverted the connection')
		}
	})

	it('keeps the mined failure when revert data is incomplete', async () => {
		const client = createNodeClient('0x08c379a0ff')
		await expect(reverted).toBeReverted(client)
		await expect(reverted).not.toBeRevertedWithString(client, '')
	})
})
