import { callHandler, setAccountHandler } from '@tevm/actions'
import { createTevmNode } from '@tevm/node'
import { PREFUNDED_ACCOUNTS } from '@tevm/utils'
import { assert, expect, it } from 'vitest'

it('does not count a storage-only write as a loss of the contract balance', async () => {
	const node = createTevmNode()
	const address = `0x${'fc'.repeat(20)}` as const
	// SSTORE(0, 1) changes storage without spending the contract's 23 wei.
	await setAccountHandler(node)({ address, balance: 23n, deployedBytecode: '0x600160005500' })
	const { txHash } = await callHandler(node)({
		from: PREFUNDED_ACCOUNTS[1].address,
		to: address,
		addToBlockchain: true,
	})
	assert(txHash, 'call was not mined')

	await expect(txHash).toChangeBalance(node, address, 0n)
	await expect(txHash).not.toChangeBalance(node, address, -23n)
})
