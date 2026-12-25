import { callHandler, contractHandler, deployHandler, setAccountHandler } from '@tevm/actions'
import { SimpleContract } from '@tevm/contract'
import { createTevmNode, type TevmNode } from '@tevm/node'
import { type Address, concatHex, encodeFunctionData, type Hex, padHex, size, slice } from 'viem'
import { assert, beforeAll, describe, expect, it } from 'vitest'

// EVM code that performs `target.set(value)`: store the 36 bytes of calldata at memory 0, CALL, drop the result.
const callSet = (target: Address, value: bigint): Hex => {
	const data = encodeFunctionData({ abi: SimpleContract.abi, functionName: 'set', args: [value] })
	assert(size(data) === 36)
	return concatHex([
		'0x7f',
		slice(data, 0, 32),
		'0x5f52', // mstore(0, data[0:32])
		'0x7f',
		padHex(slice(data, 32), { dir: 'right', size: 32 }),
		'0x602052', // mstore(32, data[32:36])
		'0x5f5f60245f5f73',
		target,
		'0x5af150', // pop(call(gas, target, 0, 0, 36, 0, 0))
	])
}

describe('toCallContractFunction with several calls to the same function in one transaction', () => {
	let node: TevmNode
	let first: ReturnType<typeof SimpleContract.withAddress>
	let second: ReturnType<typeof SimpleContract.withAddress>
	let txHash: Hex

	const deploy = async () => {
		const { createdAddress } = await deployHandler(node)({ ...SimpleContract.deploy(0n), addToBlockchain: true })
		assert(createdAddress, 'contract was not deployed')
		return SimpleContract.withAddress(createdAddress)
	}

	beforeAll(async () => {
		node = createTevmNode()
		first = await deploy()
		second = await deploy()

		const batcher = `0x${'ba'.repeat(20)}` as const
		await setAccountHandler(node)({
			address: batcher,
			deployedBytecode: concatHex([
				callSet(first.address, 11n),
				callSet(first.address, 22n),
				callSet(second.address, 33n),
			]),
		})
		const result = await callHandler(node)({ to: batcher, addToBlockchain: true })
		assert(result.txHash, 'batch was not mined')
		txHash = result.txHash

		// The contracts' own state shows that the batch really ran.
		expect((await contractHandler(node)(first.read.get())).data).toBe(22n)
		expect((await contractHandler(node)(second.read.get())).data).toBe(33n)
	})

	it('matches the arguments of every call, not just the first', async () => {
		await expect(txHash).toCallContractFunction(node, first, 'set').withFunctionArgs(11n)
		await expect(txHash).toCallContractFunction(node, first, 'set').withFunctionArgs(22n)
		await expect(txHash).toCallContractFunction(node, first, 'set').withFunctionNamedArgs({ newValue: 11n })
		await expect(txHash).toCallContractFunction(node, first, 'set').withFunctionNamedArgs({ newValue: 22n })
		await expect(txHash).toCallContractFunction(node, second, 'set').withFunctionArgs(33n)
	})

	it('does not accept arguments that only another contract received', async () => {
		const message = 'Expected transaction to call function with the specified arguments'
		await expect(expect(txHash).toCallContractFunction(node, first, 'set').withFunctionArgs(33n)).rejects.toThrow(
			message,
		)
		await expect(
			expect(txHash).toCallContractFunction(node, second, 'set').withFunctionNamedArgs({ newValue: 22n }),
		).rejects.toThrow(message)
	})
})
