import { callHandler, setAccountHandler } from '@tevm/actions'
import { createTevmNode } from '@tevm/node'
import { encodeFunctionData, parseAbi } from 'viem'
import { assert, expect, it } from 'vitest'

const abi = parseAbi(['function functionCall(uint256 value)'])

it('looks up an ABI function whose name contains "function"', async () => {
	const node = createTevmNode()
	const address = `0x${'fc'.repeat(20)}` as const
	await setAccountHandler(node)({ address, deployedBytecode: '0x00' })
	const { txHash } = await callHandler(node)({
		to: address,
		data: encodeFunctionData({ abi, functionName: 'functionCall', args: [42n] }),
		addToBlockchain: true,
	})
	assert(txHash, 'call was not mined')

	await expect(txHash).toCallContractFunction(node, { abi, address }, 'functionCall').withFunctionArgs(42n)
})
