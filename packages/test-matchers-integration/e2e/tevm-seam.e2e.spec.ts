import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createMemoryClient } from '@tevm/memory-client'
import { custom, encodeFunctionData, type Hex, hexToBigInt, keccak256, numberToHex } from 'viem'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import '@tevm/test-matchers'
import { createTestSnapshotClient } from '@tevm/test-node'
import { SimpleContract } from '@tevm/test-utils'

/**
 * Consumer contract between `@tevm/test-node` snapshots and the TEVM fork client.
 *
 * `dist.e2e.spec.ts` proves that one snapshot can be recorded and replayed. This suite pins what a
 * consumer relies on afterwards: two recordings are byte-identical, wrong or incomplete snapshot
 * data is noticed, and a change in the requests TEVM sends cannot be served from an old snapshot.
 * Everything runs in process; the upstream chain is another in-memory TEVM client.
 */
const EMPTY_TRIE_ROOT = '0x56e81f171bcc55a6ff8345e692c0f86e5b48e01b996cadc001622fb5e363b421'
const INITIAL_VALUE = 7n
const NEXT_VALUE = 42n
const RUNS = 3
const STATE_READS = ['eth_getCode', 'eth_getProof', 'eth_getStorageAt']
/** Results under TEVM 1.0.0-rc.151. Review the difference before changing this on a TEVM upgrade. */
const EXPECTED_OUTPUT = {
	before: '7',
	after: '42',
	rawData: numberToHex(NEXT_VALUE, { size: 32 }),
	gas: '2432',
}

type Request = (args: { method: string; params?: any }) => Promise<any>
type Snapshot = Record<string, unknown>

const sha256 = (data: string) => createHash('sha256').update(data).digest('hex')

/** Records one upstream chain and exposes it as a fork transport. */
const createUpstream = async () => {
	const chain = createMemoryClient()
	const { createdAddress } = await chain.tevmDeploy({
		...SimpleContract.deploy(INITIAL_VALUE),
		addToBlockchain: true,
	})
	if (!createdAddress) throw new Error('upstream deploy failed')
	const blockTag = await chain.getBlockNumber()

	// TEVM 1.0.0-rc.151 serves no `eth_getProof` and right-pads `eth_getStorageAt` results, so both
	// are answered from `tevmGetAccount`, which returns the same state.
	const readSlot = async (address: Hex, slot: Hex) => {
		const { storage = {} } = await chain.tevmGetAccount({ address, returnStorage: true, throwOnFail: false })
		const match = Object.entries(storage).find(([key]) => hexToBigInt(key as Hex) === hexToBigInt(slot))
		return numberToHex(match ? hexToBigInt(match[1] as Hex) : 0n, { size: 32 })
	}
	const request: Request = async ({ method, params }) => {
		if (method === 'eth_getStorageAt') return readSlot(params[0], params[1])
		if (method === 'eth_getCode') return chain.request({ method, params: [params[0], 'latest'] } as any)
		if (method !== 'eth_getProof') return chain.request({ method, params } as any)
		const [address, keys] = params as [Hex, Hex[]]
		const account = await chain.tevmGetAccount({ address, throwOnFail: false })
		return {
			address,
			balance: numberToHex(account.balance ?? 0n),
			nonce: numberToHex(account.nonce ?? 0n),
			codeHash: keccak256(account.deployedBytecode ?? '0x'),
			storageHash: EMPTY_TRIE_ROOT,
			accountProof: [],
			storageProof: await Promise.all(
				keys.map(async (key) => ({ key, value: await readSlot(address, key), proof: [] })),
			),
		}
	}
	return { address: createdAddress, blockTag, request }
}

const offline: Request = async ({ method }) => {
	throw new Error(`offline: ${method} is not in the snapshot`)
}

/** Reads, writes and calls the forked contract, then returns everything a consumer can observe. */
const runConsumer = async (options: { path: string; address: Hex; blockTag: bigint; request: Request }) => {
	const upstreamCalls: string[] = []
	const client = createTestSnapshotClient({
		fork: {
			transport: custom({
				request: async (args: any) => {
					upstreamCalls.push(args.method)
					return options.request(args)
				},
			})({ retryCount: 0 }),
			blockTag: options.blockTag,
		},
		test: { resolveSnapshotPath: () => options.path, autosave: 'onStop' },
	})
	const contract = SimpleContract.withAddress(options.address)

	const before = (await client.tevmContract(contract.read.get())).data
	await expect(client.tevmContract({ ...contract.write.set(NEXT_VALUE), addToBlockchain: true }))
		.toEmit(contract, 'ValueSet')
		.withEventArgs(NEXT_VALUE)
	const after = (await client.tevmContract(contract.read.get())).data
	const raw = await client.tevmCall({
		to: options.address,
		data: encodeFunctionData({ abi: contract.abi, functionName: 'get' }),
	})
	await client.server.stop()

	const output = {
		before: String(before),
		after: String(after),
		rawData: raw.rawData,
		gas: String(raw.executionGasUsed),
	}
	return { output, digest: sha256(JSON.stringify(output)), upstreamCalls }
}

describe('TEVM fork client and @tevm/test-node snapshots', () => {
	const dir = mkdtempSync(join(tmpdir(), 'tevm-seam-e2e-'))
	const recordings: { path: string; address: Hex; blockTag: bigint; file: string; digest: string }[] = []

	const baseline = () => {
		const [first] = recordings
		if (!first) throw new Error('no recording')
		return first
	}

	/** Writes an edited copy of the baseline snapshot and returns a consumer run against it. */
	const replayEdited = (name: string, edit: (snapshot: Snapshot) => Snapshot) => {
		const { address, blockTag, file } = baseline()
		const path = join(dir, `${name}.json`)
		writeFileSync(path, JSON.stringify(edit(JSON.parse(file))))
		return runConsumer({ path, address, blockTag, request: offline })
	}

	beforeAll(async () => {
		// Block timestamps come from Date, so a fixed clock makes block hashes reproducible.
		vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-01-01T00:00:00Z') })
		for (let run = 0; run < RUNS; run++) {
			const { address, blockTag, request } = await createUpstream()
			const path = join(dir, `record-${run}.json`)
			const { digest, upstreamCalls } = await runConsumer({ path, address, blockTag, request })
			expect(upstreamCalls.length).toBeGreaterThan(0)
			recordings.push({ path, address, blockTag, file: readFileSync(path, 'utf8'), digest })
		}
	})

	afterAll(() => {
		vi.useRealTimers()
		rmSync(dir, { recursive: true, force: true })
	})

	it('records byte-identical snapshots and identical results from independent chains', () => {
		expect(new Set(recordings.map(({ file }) => sha256(file))).size).toBe(1)
		expect(new Set(recordings.map(({ digest }) => digest)).size).toBe(1)
	})

	it('replays every recording offline with the recorded result', async () => {
		for (const { path, address, blockTag, file, digest } of recordings) {
			const replay = await runConsumer({ path, address, blockTag, request: offline })
			expect(replay.upstreamCalls).toEqual([])
			expect(replay.output).toEqual(EXPECTED_OUTPUT)
			expect(replay.digest).toBe(digest)
			expect(readFileSync(path, 'utf8')).toBe(file)
		}
	})

	it('replays a tampered storage value without an error, so only the result reveals it', async () => {
		const tampered = await replayEdited('tampered', (snapshot) =>
			Object.fromEntries(
				Object.entries(snapshot).map(([key, value]) => [
					key,
					key.includes('eth_getStorageAt') ? numberToHex(INITIAL_VALUE + 1n, { size: 32 }) : value,
				]),
			),
		)
		expect(tampered.upstreamCalls).toEqual([])
		expect(tampered.output.before).toBe(String(INITIAL_VALUE + 1n))
		expect(tampered.digest).not.toBe(baseline().digest)
	})

	it('reports the missing request when an entry is absent', async () => {
		const run = replayEdited('missing', (snapshot) =>
			Object.fromEntries(Object.entries(snapshot).filter(([key]) => !key.includes('eth_getStorageAt'))),
		)
		await expect(run).rejects.toThrow('offline: eth_getStorageAt is not in the snapshot')
	})

	it('misses instead of replaying when the recorded request encoding differs from the one TEVM sends', async () => {
		// A TEVM release that labels fork requests differently produces different cache keys.
		// Only state reads change here: when a request sent during client setup fails, TEVM
		// 1.0.0-rc.151 also leaks unhandled rejections, which would fail the run.
		const run = replayEdited('drifted', (snapshot) =>
			Object.fromEntries(
				Object.entries(snapshot).map(([key, value]) => {
					const [, ...request] = JSON.parse(key)
					if (!STATE_READS.includes(request[0])) return [key, value]
					return [JSON.stringify(['drifted', ...request]), value]
				}),
			),
		)
		await expect(run).rejects.toThrow(/offline: eth_get\w+ is not in the snapshot/)
	})

	it('rejects a snapshot file that is not an object of entries', async () => {
		await expect(replayEdited('array', (snapshot) => Object.values(snapshot) as any)).rejects.toThrow(
			'expected a JSON object of cache entries',
		)
	})
})
