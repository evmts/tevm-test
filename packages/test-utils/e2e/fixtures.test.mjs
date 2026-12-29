// Build the package first, then run node --test packages/test-utils/e2e/fixtures.test.mjs.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createMemoryClient } from '@tevm/memory-client'
import { decodeErrorResult, encodeFunctionData } from 'viem'

// No fork is configured. The fixture package reads its transport settings on import.
process.env.TEVM_RPC_URLS_MAINNET = 'https://mainnet.invalid'
process.env.TEVM_RPC_URLS_OPTIMISM = 'https://optimism.invalid'
const { AdvancedContract, BlockReader, ErrorContract, MUDTestSystem, SimpleContract, TestERC20, TestERC721 } =
	await import('@tevm/test-utils')

const owner = '0x0000000000000000000000000000000000000011'
const other = '0x0000000000000000000000000000000000000022'

async function decodeFailure(client, action) {
	const result = await client.tevmCall({
		to: action.to,
		from: owner,
		data: encodeFunctionData(action),
		throwOnFail: false,
	})
	assert.ok(result.errors?.length)
	return decodeErrorResult({ abi: action.abi, data: result.rawData })
}

async function deploy(fixture, ...args) {
	const client = createMemoryClient()
	await client.tevmReady()
	const deployment = await client.tevmDeploy({ ...fixture.deploy(...args), addToBlockchain: true })
	assert.ok(deployment.createdAddress, fixture.name)
	const contract = fixture.withAddress(deployment.createdAddress)
	const read = async (action) => (await client.tevmContract(action)).data
	const write = async (action) => client.tevmContract({ ...action, addToBlockchain: true })
	return { client, contract, read, write }
}

test('the constructor initializes storage before the first read', async () => {
	const { contract, read } = await deploy(SimpleContract, 2n ** 200n)
	assert.equal(await read(contract.read.get()), 2n ** 200n)
})

test('a simulated setter leaves state untouched until explicitly committed', async () => {
	const { contract, client, read, write } = await deploy(SimpleContract, 9n)
	await client.tevmContract(contract.write.set(13n))
	assert.equal(await read(contract.read.get()), 9n)
	await write(contract.write.set(13n))
	assert.equal(await read(contract.read.get()), 13n)
})

test('two counter deployments on the same chain keep independent storage', async () => {
	const { client, contract, read, write } = await deploy(SimpleContract, 1n)
	const deployment = await client.tevmDeploy({ ...SimpleContract.deploy(2n), addToBlockchain: true })
	assert.ok(deployment.createdAddress)
	const second = SimpleContract.withAddress(deployment.createdAddress)
	assert.notEqual(second.address, contract.address)
	await write(second.write.set(7n))
	assert.equal(await read(contract.read.get()), 1n)
	assert.equal(await read(second.read.get()), 7n)
})

test('the published runtime bytes match the installed counter code', async () => {
	const { client, contract } = await deploy(SimpleContract, 0n)
	const account = await client.tevmGetAccount({ address: contract.address })
	assert.equal(account.deployedBytecode, SimpleContract.deployedBytecode)
})

test('the block reader returns the height of the current in-memory chain', async () => {
	const { client, contract, read } = await deploy(BlockReader)
	const [height, timestamp, miner, baseFee] = await read(contract.read.getBlockInfo())
	assert.equal(height, await client.getBlockNumber())
	assert.equal(typeof timestamp, 'bigint')
	assert.match(miner, /^0x[0-9a-f]{40}$/i)
	assert.equal(typeof baseFee, 'bigint')
})

test('aggregate updates are visible to each independent getter', async () => {
	const { contract, read, write } = await deploy(AdvancedContract, 1n, true, 'initial', owner)
	await write(contract.write.setAllValues(0n, false, 'a'.repeat(65), other))
	assert.equal(await read(contract.read.getNumber()), 0n)
	assert.equal(await read(contract.read.getBool()), false)
	assert.equal(await read(contract.read.getString()), 'a'.repeat(65))
	assert.equal(await read(contract.read.getAddress()), other)
})

test('replacing a long storage string with an empty string preserves neighboring fields', async () => {
	const { contract, read, write } = await deploy(AdvancedContract, 73n, true, 'π'.repeat(50), owner)
	await write(contract.write.setString(''))
	assert.deepEqual(await read(contract.read.getAllValues()), [73n, true, '', owner])
})

test('the MUD constructor registers its table so a committed record reads back intact', async () => {
	const { contract, read, write } = await deploy(MUDTestSystem)
	const row = {
		val1: 2n ** 200n - 1n,
		val2: 3,
		val3: 65535,
		val4: true,
		val5: other,
		dyn1: 'π'.repeat(17),
		dyn2: `0x${'ab'.repeat(33)}`,
		dyn3: [-32768, -1, 0, 32767],
	}
	await write(contract.write.set(1n, 2, ...Object.values(row)))
	assert.deepEqual(await read(contract.read.get(1n, 2)), row)
})

test('an external helper uses its own multiplier while a delegate call uses the caller slot', async () => {
	const { contract, read } = await deploy(AdvancedContract, 7n, false, '', owner)
	assert.equal(await read(contract.write.callMathHelper(3n)), 6n)
	assert.equal(await read(contract.write.delegateCallMathHelper(3n)), 21n)
})

test('changing the number changes subsequent delegate results without changing the helper', async () => {
	const { contract, read, write } = await deploy(AdvancedContract, 2n, false, '', owner)
	const helper = await read(contract.read.mathHelperAddress())
	await write(contract.write.setNumber(9n))
	assert.equal(await read(contract.read.mathHelperAddress()), helper)
	assert.equal(await read(contract.write.delegateCallMathHelper(5n)), 45n)
	assert.equal(await read(contract.write.callMathHelper(5n)), 10n)
})

test('the fungible token constructor supplies metadata but mints no supply', async () => {
	const { contract, read } = await deploy(TestERC20, 'Local Coin', 'LC')
	assert.equal(await read(contract.read.name()), 'Local Coin')
	assert.equal(await read(contract.read.symbol()), 'LC')
	assert.equal(await read(contract.read.decimals()), 18)
	assert.equal(await read(contract.read.totalSupply()), 0n)
	assert.equal(await read(contract.read.balanceOf(owner)), 0n)
})

test('a zero-value fungible transfer succeeds with an initially empty balance', async () => {
	const { client, contract, read, write } = await deploy(TestERC20, 'Test', 'T')
	// Supply gas money while leaving the new token balance at zero.
	await client.tevmSetAccount({ address: owner, balance: 10n ** 18n })
	assert.equal(await read(contract.read.balanceOf(owner)), 0n)
	assert.equal((await write({ ...contract.write.transfer(other, 0n), from: owner })).data, true)
	assert.equal(await read(contract.read.balanceOf(other)), 0n)
})

test('a rejected fungible transfer leaves both supply and recipient balance unchanged', async () => {
	const { client, contract, read } = await deploy(TestERC20, 'Test', 'T')
	const failure = await decodeFailure(client, contract.write.transfer(other, 1n))
	assert.equal(failure.errorName, 'ERC20InsufficientBalance')
	assert.deepEqual(failure.args, [owner, 0n, 1n])
	assert.equal(await read(contract.read.totalSupply()), 0n)
	assert.equal(await read(contract.read.balanceOf(other)), 0n)
})

test('the NFT exposes the ERC721 and metadata interfaces but rejects the invalid interface', async () => {
	const { contract, read } = await deploy(TestERC721, 'Local Art', 'LA')
	assert.equal(await read(contract.read.supportsInterface('0x80ac58cd')), true)
	assert.equal(await read(contract.read.supportsInterface('0x5b5e139f')), true)
	assert.equal(await read(contract.read.supportsInterface('0xffffffff')), false)
})

test('an unminted NFT cannot be queried as an existing token', async () => {
	const { client, contract, read } = await deploy(TestERC721, 'Local Art', 'LA')
	assert.equal(await read(contract.read.balanceOf(owner)), 0n)
	const failure = await decodeFailure(client, contract.read.ownerOf(1n))
	assert.equal(failure.errorName, 'ERC721NonexistentToken')
	assert.deepEqual(failure.args, [1n])
})

test('the require-message fixture surfaces its original reason through the consumer API', async () => {
	const { contract, read } = await deploy(ErrorContract)
	await assert.rejects(read(contract.write.revertWithRequireAndMessage()), /Require failed with message/)
})

test('the action ABI alone identifies an argument-bearing custom revert', async () => {
	const { client, contract } = await deploy(ErrorContract)
	const failure = await decodeFailure(client, contract.write.revertWithCustomErrorSingleParam())
	assert.equal(failure.errorName, 'ErrorWithSingleParam')
	assert.deepEqual(failure.args, [100n])
})
