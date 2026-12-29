import {
	BaseError,
	ContractFunctionRevertedError,
	createClient,
	custom,
	encodeAbiParameters,
	encodeErrorResult,
	type Hex,
	hexToBigInt,
	pad,
	parseAbi,
} from 'viem'
import { getTransactionReceipt, writeContract } from 'viem/actions'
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

const sendToProvider = (error: Error) => {
	const client = createClient({
		transport: custom(
			{
				request: async () => {
					throw error
				},
			},
			{ retryCount: 0 },
		),
	})
	const tx = writeContract(client, {
		account: from,
		address: to,
		abi: parseAbi(['function doIt()']),
		functionName: 'doIt',
		chain: null,
	})
	return { tx, client }
}

it.each([errorString('fabricated'), '0x'] as const)(
	'rejects a viem-wrapped gateway failure with data %s',
	async (data) => {
		const { tx, client } = sendToProvider(Object.assign(gatewayError(), { data }))
		const cause: unknown = await tx.catch((error: unknown) => error)
		expect(cause).toMatchObject({
			name: 'ContractFunctionExecutionError',
			cause: { name: 'ContractFunctionRevertedError' },
		})
		for (const assertion of [
			() => expect(tx).toBeReverted(client),
			() => expect(tx).not.toBeReverted(client),
			() => expect(tx).toBeRevertedWithString(client, 'fabricated'),
			() => expect(tx).not.toBeRevertedWithString(client, 'fabricated'),
		]) {
			const failure = await rejection(assertion())
			expect(failure.message).toContain('a different error was thrown')
			expect(failure.cause).toBe(cause)
		}
	},
)

it.each([-32000, -32603, 3])('keeps the reason of an execution revert with RPC code %i', async (code) => {
	const { tx, client } = sendToProvider(
		Object.assign(new Error('execution reverted'), { code, data: errorString('paused') }),
	)
	await expect(tx).toBeRevertedWithString(client, 'paused')
	await expect(tx).not.toBeRevertedWithString(client, 'other')
})

it('decodes a mixed case string selector as the same bytes', async () => {
	const client = createNodeClient(errorString('paused').replace('c379a', 'C379A') as Hex)
	await expect(reverted).toBeRevertedWithString(client, 'paused')
})

it('matches the same four selector bytes across casing, signatures and argument chains', async () => {
	const data = encodeErrorResult({ abi, errorName: 'InsufficientBalance', args: [5n, 9n] })
	const upper = `0x${data.slice(2).toUpperCase()}` as const
	const client = createNodeClient(upper)
	await expect(reverted).toBeRevertedWithError(client, { abi }, 'InsufficientBalance').withErrorArgs(5n, 9n)
	await expect(reverted)
		.toBeRevertedWithError(client, { abi }, 'InsufficientBalance')
		.withErrorNamedArgs({ required: 9n })
	await expect(reverted).toBeRevertedWithError(client, 'InsufficientBalance(uint256,uint256)')
	await expect(reverted).toBeRevertedWithError(createNodeClient(data), upper.slice(0, 10))
	const tx = Promise.reject(new ContractFunctionRevertedError({ abi, functionName: 'doIt', data }))
	await expect(tx).toBeRevertedWithError(client, upper.slice(0, 10))
	const alternate = parseAbi(['error InsufficientBalance(uint256 available, uint256 requested)'])
	await expect(tx)
		.toBeRevertedWithError(client, { abi: alternate }, 'InsufficientBalance')
		.withErrorNamedArgs({ requested: 9n })
})

it('requires all four selector bytes', async () => {
	for (const data of ['0x', '0xab', '0xabcdef', '0x1234567'] as const) {
		await expect(reverted).not.toBeRevertedWithError(createNodeClient(data), data)
	}
})

it('distinguishes an unknown selector from a provider failure carrying that selector', async () => {
	const data = encodeErrorResult({ abi, errorName: 'Unauthorized' })
	const client = createNodeClient(data)
	const direct = new ContractFunctionRevertedError({ abi: [], functionName: 'doIt', data })
	await expect(Promise.reject(direct)).toBeRevertedWithError(client, { abi }, 'Unauthorized')
	const { tx, client: provider } = sendToProvider(Object.assign(gatewayError(), { data }))
	await expect(expect(tx).toBeReverted(provider)).rejects.toThrow('a different error was thrown')
	await expect(expect(tx).not.toBeReverted(provider)).rejects.toThrow('a different error was thrown')
})

it('can report custom errors containing arrays of large integers', async () => {
	const client = createNodeClient('0x')
	const many = parseAbi(['error Many(uint256[] amounts)'])
	const data = encodeErrorResult({ abi: many, errorName: 'Many', args: [[1n, 9007199254740993n]] })
	const tx = Promise.reject(new ContractFunctionRevertedError({ abi: many, functionName: 'doIt', data }))
	await expect(tx).toBeRevertedWithError(client, { abi: many }, 'Many')
	const failure = await rejection(expect(tx).not.toBeReverted(client))
	expect(failure.message).toContain('Many(uint256[])')
	expect(failure.message).toContain('["1","9007199254740993"]')
})

it('preserves a direct provider rejection even if it mentions a revert and carries ABI data', async () => {
	const client = createNodeClient(errorString('paused'))
	const cause = new BaseError('gateway reverted the connection', { cause: gatewayError() })
	const tx = Promise.reject(cause)
	for (const assertion of [
		() => expect(tx).toBeReverted(client),
		() => expect(tx).not.toBeReverted(client),
		() => expect(tx).toBeRevertedWithString(client, 'fabricated'),
		() => expect(tx).not.toBeRevertedWithString(client, 'fabricated'),
		() => expect(tx).toBeRevertedWithError(client, '0x08c379a0'),
		() => expect(tx).not.toBeRevertedWithError(client, '0x08c379a0'),
	]) {
		const failure = await rejection(assertion())
		expect(failure.message).toContain('a different error was thrown')
		expect(failure.cause).toBe(cause)
	}
})

it('keeps a direct execution revert with a truncated string payload', async () => {
	const client = createNodeClient('0x')
	const cause = Object.assign(new Error('call failed'), { code: 3, data: '0x08c379a0ff' })
	const tx = Promise.reject(new BaseError('rejected', { cause }))
	await expect(tx).toBeReverted(client)
	await expect(tx).not.toBeRevertedWithString(client, '')
	const error = await rejection(expect(tx).not.toBeReverted(client))
	expect(error.message).toContain('without reason')
})

describe('revert matchers with an already mined transaction', () => {
	it('decodes quotes and newlines exactly', async () => {
		const reason = 'A "quoted" error\nwith a second line'
		const client = createNodeClient(errorString(reason))
		await expect(reverted).toBeRevertedWithString(client, reason)
		await expect(reverted).not.toBeRevertedWithString(client, reason.replace('\n', ' '))
	})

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
