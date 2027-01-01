import { type Contract, SimpleContract } from '@tevm/contract'
import { createMemoryClient } from '@tevm/memory-client'
import type { Address, Hex } from 'viem'
import { assert, beforeEach, describe, expect, it } from 'vitest'

// EXPECTED_VALUE=200 turns this into the deliberate failure shown in the product video.
const expected = BigInt(process.env['EXPECTED_VALUE'] ?? '100')
const client = createMemoryClient()

describe('SimpleContract', () => {
	let contract: Contract<'SimpleContract', typeof SimpleContract.humanReadableAbi, Address, Hex, Hex>

	beforeEach(async () => {
		const { createdAddress } = await client.tevmDeploy({ ...SimpleContract.deploy(0n), addToBlockchain: true })
		assert(createdAddress, 'contract was not deployed')
		contract = SimpleContract.withAddress(createdAddress)
	})

	it('emits ValueSet with the new value', async () => {
		await expect(client.tevmContract(contract.write.set(100n)))
			.toEmit(contract, 'ValueSet')
			.withEventArgs(expected)
	})

	it('stores the new value', async () => {
		await client.tevmContract({ ...contract.write.set(42n), addToBlockchain: true })
		const { data } = await client.tevmContract(contract.read.get())
		expect(data).toBe(42n)
	})
})
