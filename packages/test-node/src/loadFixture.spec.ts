import { callHandler, getAccountHandler, setAccountHandler } from '@tevm/actions'
import { createMemoryClient, type MemoryClient } from '@tevm/memory-client'
import { createTevmNode, type TevmNode } from '@tevm/node'
import { type Address, type EIP1193RequestFn, type Hex, keccak256, numberToHex } from 'viem'
import { describe, expect, expectTypeOf, it } from 'vitest'
import { createTestSnapshotClient } from './createTestSnapshotClient.js'
import { loadFixture } from './loadFixture.js'

const ACCOUNT: Address = `0x${'a1'.repeat(20)}`
const CONTRACT: Address = `0x${'c1'.repeat(20)}`
const RECIPIENT: Address = `0x${'d1'.repeat(20)}`
const SLOT = numberToHex(0, { size: 32 })

const word = (value: number) => numberToHex(value, { size: 32 })

const writeState = async (client: MemoryClient, value: number) => {
	await client.tevmSetAccount({ address: ACCOUNT, balance: BigInt(value), nonce: BigInt(value) })
	await client.tevmSetAccount({
		address: CONTRACT,
		deployedBytecode: numberToHex(value, { size: 2 }),
		state: { [SLOT]: word(value) },
	})
}

const readState = async (client: MemoryClient) => {
	const account = await client.tevmGetAccount({ address: ACCOUNT })
	const contract = await client.tevmGetAccount({ address: CONTRACT, returnStorage: true })
	return {
		balance: account.balance,
		nonce: account.nonce,
		code: contract.deployedBytecode,
		storage: contract.storage?.[SLOT],
		blockNumber: await client.getBlockNumber({ cacheTime: 0 }),
	}
}

const sendTransaction = (client: MemoryClient) =>
	client.tevmCall({ to: RECIPIENT, value: 1n, addToBlockchain: true, skipBalance: true })

// Four rounds: a snapshot id that is reverted to twice only leaks from the third load on.
const leakedRounds = async (client: MemoryClient, load: () => Promise<unknown>) => {
	await load()
	const expected = JSON.stringify(await readState(client), (_, v) => (typeof v === 'bigint' ? v.toString() : v))
	const leaked: number[] = []
	for (let round = 1; round <= 4; round++) {
		await writeState(client, 100 + round)
		await sendTransaction(client)
		await load()
		const actual = JSON.stringify(await readState(client), (_, v) => (typeof v === 'bigint' ? v.toString() : v))
		if (actual !== expected) leaked.push(round)
	}
	return leaked
}

/** An in-memory chain as a fork upstream. Tevm only answers eth_getProof in fork mode, so answer it here. */
const createForkUpstream = (upstream: MemoryClient): { request: EIP1193RequestFn } => ({
	request: (async (request) => {
		if (request.method !== 'eth_getProof') return upstream.request(request as Parameters<typeof upstream.request>[0])
		const [address] = request.params as [Address]
		const { balance = 0n, nonce = 0n } = await upstream.tevmGetAccount({ address, throwOnFail: false })
		return {
			address,
			balance: numberToHex(balance),
			nonce: numberToHex(nonce),
			codeHash: keccak256('0x'),
			storageHash: keccak256('0x80'),
			accountProof: [],
			storageProof: [],
		}
	}) as EIP1193RequestFn,
})

describe('loadFixture', () => {
	it('should run the fixture once and return its value on every load', async () => {
		const client = createMemoryClient()
		let runs = 0
		const setup = async (fixtureClient: typeof client) => {
			runs++
			expect(fixtureClient).toBe(client)
			await writeState(fixtureClient, 7)
			return { owner: ACCOUNT, supply: 7n }
		}

		const first = await loadFixture(client, setup)
		const second = await loadFixture(client, setup)
		const third = await loadFixture(client, setup)

		expect(runs).toBe(1)
		expect(first).toEqual({ owner: ACCOUNT, supply: 7n })
		expect(second).toBe(first)
		expect(third).toBe(first)
		expectTypeOf(first).toEqualTypeOf<{ owner: Address; supply: bigint }>()
	})

	it('should restore balance, nonce, code, storage and block number on every load', async () => {
		const client = createMemoryClient()
		const setup = async () => {
			await writeState(client, 7)
			await sendTransaction(client)
		}

		expect(await leakedRounds(client, () => loadFixture(client, setup))).toEqual([])
		expect(await readState(client)).toEqual({
			balance: 7n,
			nonce: 7n,
			code: '0x0007',
			storage: '0x07',
			blockNumber: 1n,
		})
	})

	// Negative control: the shortcut this function replaces must be caught by the check above.
	it('should be needed because reverting to one snapshot twice leaks state', async () => {
		const client = createMemoryClient()
		let snapshotId: Hex | undefined
		const naiveLoad = async () => {
			if (snapshotId !== undefined) return client.request({ method: 'evm_revert', params: [snapshotId] })
			await writeState(client, 7)
			snapshotId = await client.request({ method: 'evm_snapshot' })
		}

		expect(await leakedRounds(client, naiveLoad)).toEqual([2, 3, 4])
	})

	it('should drop receipts of transactions sent after the fixture', async () => {
		const client = createMemoryClient()
		const setup = async () => (await sendTransaction(client)).txHash as Hex

		const fixtureHash = await loadFixture(client, setup)
		const { txHash } = await sendTransaction(client)
		await expect(client.getTransactionReceipt({ hash: txHash as Hex })).resolves.toBeDefined()

		await loadFixture(client, setup)
		await expect(client.getTransactionReceipt({ hash: fixtureHash })).resolves.toBeDefined()
		await expect(client.getTransactionReceipt({ hash: txHash as Hex })).rejects.toThrow()
	})

	it('should work with a Tevm node', async () => {
		const node = createTevmNode()
		let runs = 0
		const setup = async (fixtureNode: TevmNode) => {
			runs++
			await setAccountHandler(fixtureNode)({ address: ACCOUNT, balance: 7n })
			return 'ready'
		}

		for (let round = 0; round < 4; round++) {
			expect(await loadFixture(node, setup)).toBe('ready')
			expect((await getAccountHandler(node)({ address: ACCOUNT })).balance).toBe(7n)
			await callHandler(node)({ to: ACCOUNT, value: 1n, addToBlockchain: true, skipBalance: true })
			expect((await getAccountHandler(node)({ address: ACCOUNT })).balance).toBe(8n)
		}
		expect(runs).toBe(1)
	})

	it('should work with a forked test snapshot client and keep reading through the fork', async () => {
		const upstream = createMemoryClient()
		await upstream.tevmSetAccount({ address: ACCOUNT, balance: 42n })
		await upstream.tevmMine()

		const client = createTestSnapshotClient({
			fork: { transport: createForkUpstream(upstream) },
			test: { autosave: 'onSave', resolveSnapshotPath: () => '/nonexistent/loadFixture.snap.json' },
		})
		let runs = 0
		const setup = async () => {
			runs++
			await client.tevmSetAccount({ address: CONTRACT, balance: 7n })
		}

		for (let round = 0; round < 4; round++) {
			await loadFixture(client, setup)
			expect(await client.getBalance({ address: CONTRACT })).toBe(7n)
			expect(await client.getBalance({ address: ACCOUNT })).toBe(42n)
			await client.tevmSetAccount({ address: CONTRACT, balance: 1n })
			await client.tevmSetAccount({ address: ACCOUNT, balance: 1n })
		}
		expect(runs).toBe(1)
	})

	it('should run a later fixture again after an earlier one was restored', async () => {
		const client = createMemoryClient()
		const runs: string[] = []
		const base = async () => {
			runs.push('base')
			await writeState(client, 1)
		}
		const extended = async () => {
			runs.push('extended')
			await loadFixture(client, base)
			await client.tevmSetAccount({ address: ACCOUNT, balance: 2n })
		}
		const balance = () => client.getBalance({ address: ACCOUNT })

		await loadFixture(client, extended)
		expect(await balance()).toBe(2n)
		await loadFixture(client, extended)
		expect(await balance()).toBe(2n)
		expect(runs).toEqual(['extended', 'base'])

		await loadFixture(client, base)
		expect(await balance()).toBe(1n)
		await loadFixture(client, extended)
		expect(await balance()).toBe(2n)
		await loadFixture(client, base)
		expect(await balance()).toBe(1n)
		expect(runs).toEqual(['extended', 'base', 'extended'])
	})

	it('should keep the fixtures of different clients apart', async () => {
		const clients = [createMemoryClient(), createMemoryClient()] as const
		let runs = 0
		const setup = async (client: MemoryClient) => {
			runs++
			await client.tevmSetAccount({ address: ACCOUNT, balance: BigInt(runs) })
			return runs
		}

		expect(await loadFixture(clients[0], setup)).toBe(1)
		expect(await loadFixture(clients[1], setup)).toBe(2)
		expect(await loadFixture(clients[0], setup)).toBe(1)
		expect(await clients[0].getBalance({ address: ACCOUNT })).toBe(1n)
		expect(await clients[1].getBalance({ address: ACCOUNT })).toBe(2n)
	})

	it('should reject an anonymous fixture before running it', async () => {
		const client = createMemoryClient()
		let runs = 0
		await expect(
			loadFixture(client, async () => {
				runs++
			}),
		).rejects.toThrow('loadFixture needs a named function declared outside the test')
		expect(runs).toBe(0)
	})

	it('should fail instead of continuing on leaked state when the snapshot is gone', async () => {
		const client = createMemoryClient()
		const setup = async () => writeState(client, 7)

		const earlier = await client.request({ method: 'evm_snapshot' })
		await loadFixture(client, setup)
		await client.request({ method: 'evm_revert', params: [earlier] })

		await expect(loadFixture(client, setup)).rejects.toThrow('Could not restore fixture "setup"')
		// The dead snapshot is forgotten, so the next load sets the state up again.
		await loadFixture(client, setup)
		expect(await client.getBalance({ address: ACCOUNT })).toBe(7n)
	})

	it('should not remember a fixture that failed', async () => {
		const client = createMemoryClient()
		let runs = 0
		const flaky = async () => {
			runs++
			if (runs === 1) throw new Error('deployment failed')
			return runs
		}

		await expect(loadFixture(client, flaky)).rejects.toThrow('deployment failed')
		expect(await loadFixture(client, flaky)).toBe(2)
		expect(await loadFixture(client, flaky)).toBe(2)
	})

	it('should surface a failed snapshot', async () => {
		const setup = async () => 'ready'
		const unsupported = { request: async () => Promise.reject(new Error('Method not found: evm_snapshot')) }
		await expect(loadFixture(unsupported, setup)).rejects.toThrow('Method not found: evm_snapshot')

		const broken = { ...createTevmNode(), getVm: async () => Promise.reject(new Error('vm is not available')) }
		await expect(loadFixture(broken, setup)).rejects.toThrow('Could not snapshot the state set up by the fixture')
	})
})
