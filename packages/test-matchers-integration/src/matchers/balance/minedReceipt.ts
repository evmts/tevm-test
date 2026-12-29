import { ethGetTransactionReceiptHandler } from '@tevm/actions'
import type { TevmNode } from '@tevm/node'
import type { Hex } from 'viem'
import { assert, expect } from 'vitest'

export const minedReceipt = async (node: TevmNode, hash: Hex | undefined) => {
	assert(hash, 'Expected a mined transaction hash')
	const receipt = await ethGetTransactionReceiptHandler(node)({ hash })
	assert(receipt, 'Expected a transaction receipt')
	expect(receipt.transactionHash).toBe(hash)
	expect(receipt.blockNumber).toBeGreaterThan(0n)
	return receipt
}
