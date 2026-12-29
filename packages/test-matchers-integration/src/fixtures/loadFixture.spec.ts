import { createMemoryClient } from '@tevm/memory-client'
import { loadFixture } from '../../../test-node/src/index.js'
import { SimpleContract } from '../../../test-utils/src/index.js'
import { assert, describe, expect, it } from 'vitest'

const client = createMemoryClient()
let deployments = 0

const deployContract = async () => {
	deployments++
	const { createdAddress } = await client.tevmDeploy({ ...SimpleContract.deploy(420n), addToBlockchain: true })
	assert(createdAddress, 'contract was not deployed')
	return SimpleContract.withAddress(createdAddress)
}

describe('loadFixture with a deployed contract', () => {
	// At least three tests: a snapshot id reverted to twice only leaks from the third test on.
	it.each([1n, 2n, 3n, 4n])('should start from the deployed value before setting %s', async (value) => {
		const contract = await loadFixture(client, deployContract)
		expect((await client.tevmContract(contract.read.get())).data).toBe(420n)

		await expect(client.tevmContract({ ...contract.write.set(value), addToBlockchain: true }))
			.toEmit(contract, 'ValueSet')
			.withEventArgs(value)
		expect((await client.tevmContract(contract.read.get())).data).toBe(value)
	})

	it('should have deployed the contract once', () => {
		expect(deployments).toBe(1)
	})
})
