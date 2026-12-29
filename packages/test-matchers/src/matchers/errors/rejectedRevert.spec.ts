import {
	BaseError,
	ContractFunctionRevertedError,
	createClient,
	custom,
	ExecutionRevertedError,
	encodeErrorResult,
	type Hex,
	parseAbi,
} from 'viem'
import { describe, expect, it } from 'vitest'

const abi = parseAbi([
	'error InsufficientBalance(uint256 available, uint256 required)',
	'error Fail(uint256 code)',
	'error Fail(address account)',
])
const account = `0x${'00'.repeat(19)}01` as const
const client = createClient({
	transport: custom({
		request: async () => {
			throw new Error('Unexpected RPC request')
		},
	}),
})

const revertWith = (data: Hex) =>
	Promise.reject(new ContractFunctionRevertedError({ abi, data, functionName: 'transfer' }))

// Short argument lists are type errors, so drop the types to check the runtime behavior.
const untyped = (assertion: unknown) => assertion as { withErrorArgs: (...args: unknown[]) => Promise<void> }

describe('revert matchers with a rejected transaction', () => {
	it('reports a revert that carries no data', async () => {
		const rejected = () => Promise.reject(new ExecutionRevertedError())

		await expect(rejected()).toBeReverted()
		await expect(expect(rejected()).not.toBeReverted()).rejects.toThrow('but it reverted without reason')
		await expect(rejected()).not.toBeRevertedWithString(client, '')
	})

	it('reports an unrelated error that mentions a revert as a different error', async () => {
		const gatewayError = new BaseError('gateway reverted the connection')
		const rejected = () => Promise.reject(gatewayError)

		for (const assertion of [() => expect(rejected()).toBeReverted(), () => expect(rejected()).not.toBeReverted()]) {
			let thrown: unknown
			try {
				await assertion()
			} catch (error) {
				thrown = error
			}
			expect((thrown as Error).message).toContain('a different error was thrown')
			expect((thrown as Error).cause).toBe(gatewayError)
		}
	})

	it('matches the selector of an error that is missing from the ABI', async () => {
		const data = encodeErrorResult({ abi: parseAbi(['error Hidden()']), errorName: 'Hidden' })

		await expect(revertWith(data)).toBeRevertedWithError(client, data)
	})

	it('matches any overload of the error name', async () => {
		const data = encodeErrorResult({ abi: parseAbi(['error Fail(address)']), errorName: 'Fail', args: [account] })

		await untyped(expect(revertWith(data)).toBeRevertedWithError(client, { abi }, 'Fail')).withErrorArgs(account)
		await expect(expect(revertWith(data)).not.toBeRevertedWithError(client, { abi }, 'Fail')).rejects.toThrow(
			'Expected transaction not to be reverted with error Fail',
		)
	})

	it('accepts leading positional arguments and rejects wrong or extra ones', async () => {
		const data = encodeErrorResult({ abi, errorName: 'InsufficientBalance', args: [5n, 9n] })
		const assertion = () =>
			untyped(expect(revertWith(data)).toBeRevertedWithError(client, { abi }, 'InsufficientBalance'))

		await assertion().withErrorArgs(5n, 9n)
		await assertion().withErrorArgs(5n)
		for (const args of [[9n], [5n, 8n], [5n, 9n, 1n]]) {
			await expect(assertion().withErrorArgs(...args)).rejects.toThrow(
				'Expected transaction to revert with the specified arguments',
			)
		}
	})
})

it.each(['could not revert local connection settings', 'gateway timed out waiting for execution reverted telemetry'])(
	'preserves a transport error whose message includes revert text: %s',
	async (message) => {
		const cause = new BaseError(message)
		const tx = Promise.reject(cause)
		for (const check of [() => expect(tx).toBeReverted(), () => expect(tx).not.toBeReverted()]) {
			await expect(check()).rejects.toMatchObject({
				message: 'Expected transaction to be or not be reverted, but a different error was thrown',
				cause,
			})
		}
	},
)
