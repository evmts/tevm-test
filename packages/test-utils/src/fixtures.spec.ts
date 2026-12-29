import { createMemoryClient } from '@tevm/memory-client'
import { describe, expect, it } from 'vitest'
import {
	AdvancedContract,
	BlockReader,
	ErrorContract,
	getAlchemyUrl,
	MUDTestSystem,
	normalizeRpcUrl,
	SimpleContract,
	TestERC20,
	TestERC721,
	transports,
} from './index.js'

const address = '0x0000000000000000000000000000000000000042'

describe('@tevm/test-utils fixtures', () => {
	it('ships usable ABI and bytecode for every exported contract fixture', () => {
		for (const contract of [
			AdvancedContract,
			BlockReader,
			ErrorContract,
			MUDTestSystem,
			SimpleContract,
			TestERC20,
			TestERC721,
		]) {
			expect(contract.humanReadableAbi.length).toBeGreaterThan(0)
			expect(contract.bytecode).toMatch(/^0x[0-9a-f]+$/)
			expect(contract.deployedBytecode).toMatch(/^0x[0-9a-f]+$/)
		}
	})

	it('executes the SimpleContract fixture in a real in-process EVM', async () => {
		const client = createMemoryClient()
		await client.tevmReady()
		await client.tevmSetAccount({ address, deployedBytecode: SimpleContract.deployedBytecode })
		const contract = SimpleContract.withAddress(address)
		await client.tevmContract({ ...contract.write.set(42n), addToBlockchain: true })
		const result = await client.tevmContract(contract.read.get())
		expect(result.data).toBe(42n)

		// Writing zero must clear the previously stored nonzero value.
		await client.tevmContract({ ...contract.write.set(0n), addToBlockchain: true })
		const cleared = await client.tevmContract(contract.read.get())
		expect(cleared.data).toBe(0n)
	})

	it('preserves revert information from the ErrorContract fixture', async () => {
		const client = createMemoryClient()
		await client.tevmReady()
		await client.tevmSetAccount({ address, deployedBytecode: ErrorContract.deployedBytecode })
		await expect(client.tevmContract(ErrorContract.withAddress(address).write.revertWithStringError())).rejects.toThrow(
			'This is a string error message',
		)
	})

	// This integration check needs an explicit RPC URL and cannot run in standalone CI without one.
	it.skipIf(!process.env['TEVM_RPC_URLS_OPTIMISM'])(
		'uses the exported Optimism transport against a pinned real block',
		async () => {
			const block = await transports.optimism.request({
				method: 'eth_getBlockByNumber',
				params: ['0x7bfa480', false],
			})
			expect((block as { hash: string }).hash).toBe(
				'0xaf131f54209291613f0b74e61903405ea84bf30368ea5c6cf787992351ad843d',
			)
		},
		30_000,
	)

	// Adding a supported chain should require a corresponding routing check.
	const networks = {
		mainnet: 'eth-mainnet',
		goerli: 'eth-goerli',
		sepolia: 'eth-sepolia',
		arbitrum: 'arb-mainnet',
		'arbitrum-goerli': 'arb-goerli',
		'arbitrum-sepolia': 'arb-sepolia',
		base: 'base-mainnet',
		'base-goerli': 'base-goerli',
		'base-sepolia': 'base-sepolia',
		matic: 'polygon-mainnet',
		'matic-amoy': 'polygon-amoy',
		'matic-mumbai': 'polygon-mumbai',
		optimism: 'opt-mainnet',
		'optimism-goerli': 'opt-goerli',
		'optimism-sepolia': 'opt-sepolia',
	} satisfies Record<NonNullable<Parameters<typeof getAlchemyUrl>[0]>, string>

	it.each(Object.keys(networks) as (keyof typeof networks)[])('normalizes legacy %s URLs consistently', (chain) => {
		const prefix = networks[chain]
		const url = getAlchemyUrl(chain, 'test-key')
		expect(url).toBe(`https://${prefix}.g.alchemy.com/v2/test-key`)
		expect(normalizeRpcUrl(`https://${prefix}.alchemyapi.io/v2/test-key`)).toBe(url)
		expect(normalizeRpcUrl(url)).toBe(url)
	})

	it('uses Optimism by default with an explicit key', () => {
		expect(getAlchemyUrl(undefined, 'test-key')).toBe(getAlchemyUrl('optimism', 'test-key'))
	})

	it('rewrites the retired alchemyapi.io host and leaves every other RPC URL alone', () => {
		expect(normalizeRpcUrl('https://eth-mainnet.alchemyapi.io/v2/key')).toBe('https://eth-mainnet.g.alchemy.com/v2/key')
		expect(normalizeRpcUrl('https://opt-mainnet.alchemyapi.io/v2/key')).toBe('https://opt-mainnet.g.alchemy.com/v2/key')
		expect(normalizeRpcUrl('https://eth-mainnet.g.alchemy.com/v2/key')).toBe('https://eth-mainnet.g.alchemy.com/v2/key')
		expect(normalizeRpcUrl('https://mainnet.optimism.io')).toBe('https://mainnet.optimism.io')
		expect(normalizeRpcUrl('https://Opt-Mainnet.AlchemyAPI.io/v2/key?chain=10')).toBe(
			'https://Opt-Mainnet.g.alchemy.com/v2/key?chain=10',
		)
		expect(normalizeRpcUrl('https://eth-mainnet.alchemyapi.io.example.com/v2/key')).toBe(
			'https://eth-mainnet.alchemyapi.io.example.com/v2/key',
		)
		expect(normalizeRpcUrl('https://not-alchemyapi.io.example.com/v2')).toBe('https://not-alchemyapi.io.example.com/v2')
	})
})
