import { anvilRevertJsonRpcProcedure, anvilSnapshotJsonRpcProcedure } from '@tevm/actions'
import type { Hex } from 'viem'
import type { FixtureClient } from './types.js'

type LoadedFixture = {
	fixture: unknown
	value: unknown
	snapshotId: Hex
}

/**
 * The live fixtures of each client, oldest snapshot first. Reverting to a snapshot
 * invalidates it and every later one, so entries are always dropped from the end.
 */
const loadedFixtures = new WeakMap<FixtureClient, LoadedFixture[]>()

const takeSnapshot = async (client: FixtureClient): Promise<Hex> => {
	if ('request' in client) return client.request({ method: 'evm_snapshot' })

	const { result, error } = await anvilSnapshotJsonRpcProcedure(client)({
		jsonrpc: '2.0',
		method: 'anvil_snapshot',
		params: [],
		id: 1,
	})
	if (error) throw new Error('Could not snapshot the state set up by the fixture', { cause: error })
	return result
}

const revertToSnapshot = async (client: FixtureClient, snapshotId: Hex): Promise<boolean> => {
	if ('request' in client) return client.request({ method: 'evm_revert', params: [snapshotId] })

	const { result } = await anvilRevertJsonRpcProcedure(client)({
		jsonrpc: '2.0',
		method: 'anvil_revert',
		params: [snapshotId],
		id: 1,
	})
	return result === true
}

/**
 * Sets up chain state once and restores it before every test that needs it.
 *
 * The first call runs `fixture` on the current state and snapshots the result. Each later call with the
 * same client and the same fixture function reverts the chain to that snapshot, which also rolls back
 * blocks, nonces and receipts, and returns the value from the first run.
 *
 * Fixtures are identified by function identity: declare them once, outside the tests. Loading an earlier
 * fixture discards the ones that were first loaded after it, so they run again the next time they are
 * loaded. A client has a single chain, so do not load fixtures from concurrent tests that share a client.
 *
 * @param client - A Tevm client or node, or any client that supports `evm_snapshot` and `evm_revert`
 * @param fixture - A named async function that sets up state and returns whatever the tests need
 * @returns The value returned by the fixture
 * @throws If the fixture is an anonymous function, or if its snapshot no longer exists
 *
 * @example
 * ```typescript
 * import { createMemoryClient } from '@tevm/memory-client'
 * import { loadFixture } from '@tevm/test-node'
 * import { SimpleContract } from '@tevm/test-utils'
 *
 * const client = createMemoryClient()
 *
 * const deployContract = async () => {
 *   const { createdAddress } = await client.tevmDeploy({ ...SimpleContract.deploy(420n), addToBlockchain: true })
 *   return SimpleContract.withAddress(createdAddress!)
 * }
 *
 * it('starts from the deployed state', async () => {
 *   const contract = await loadFixture(client, deployContract)
 *   // Changes made here are rolled back the next time the fixture is loaded
 * })
 * ```
 */
export const loadFixture = async <TClient extends FixtureClient, TValue>(
	client: TClient,
	fixture: (client: TClient) => Promise<TValue>,
): Promise<TValue> => {
	if (fixture.name === '') {
		throw new Error(
			'loadFixture needs a named function declared outside the test. An inline anonymous function is a new fixture on every call, so its state would never be restored.',
		)
	}

	const loaded = loadedFixtures.get(client) ?? []
	loadedFixtures.set(client, loaded)

	const index = loaded.findIndex((entry) => entry.fixture === fixture)
	if (index === -1) {
		const value = await fixture(client)
		loaded.push({ fixture, value, snapshotId: await takeSnapshot(client) })
		return value
	}

	// Snapshot ids are single use, and reverting also spends the ids of every later fixture.
	const [entry] = loaded.splice(index) as [LoadedFixture]
	// A missing snapshot is reported as `false`, not as an error. Never continue on leaked state.
	if (!(await revertToSnapshot(client, entry.snapshotId))) {
		throw new Error(
			`Could not restore fixture "${fixture.name}": its snapshot no longer exists. The chain was reset, or reverted to an earlier snapshot, after the fixture was loaded.`,
		)
	}
	loaded.push({ ...entry, snapshotId: await takeSnapshot(client) })
	return entry.value as TValue
}
