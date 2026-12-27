// Deterministic unit cases. This suffix disables disk writes by the shared fork in vitest.setup.ts.
import { expect, it } from 'vitest'
import { ethMethodToCacheKey } from './ethMethodToCacheKey.js'

const address = `0x${'ab'.repeat(20)}`
const other = `0x${'cd'.repeat(20)}`
const a = `0x${'01'.repeat(32)}`
const b = `0x${'02'.repeat(32)}`
const c = `0x${'03'.repeat(32)}`
const height = '0x100'
const key = (method: Parameters<typeof ethMethodToCacheKey>[0], ...params: unknown[]) =>
	ethMethodToCacheKey(method)({ jsonrpc: '2.0', method, params } as never)
const logs = (filter: object) => key('eth_getLogs', { fromBlock: 'earliest', toBlock: height, ...filter })
const estimate = (tx: object, ...tail: unknown[]) => key('eth_estimateGas', tx, height, ...tail)
const simulate = (options: object) => key('eth_simulateV1', options, height)

it('leaves caller-owned frozen OR groups untouched while sorting the key', () => {
	const emitters = Object.freeze([other, address])
	const group = Object.freeze([c, a])
	const encoded = logs({ address: emitters, topics: [group] })
	expect(JSON.parse(encoded).slice(-2)).toEqual([[address, other], [[a, c]]])
	expect(emitters).toEqual([other, address])
	expect(group).toEqual([c, a])
})

it('retains the position of a wildcard between two indexed constraints', () => {
	expect(logs({ topics: [a, null, b] })).not.toBe(logs({ topics: [a, b, null] }))
})

it('keeps alternatives grouped by indexed position instead of flattening them', () => {
	expect(logs({ topics: [[a, b], [c]] })).not.toBe(logs({ topics: [[a], [b, c]] }))
})

it('keeps topics-only filters in the topics slot when no emitter is supplied', () => {
	expect(JSON.parse(logs({ topics: [a] }))).toEqual(['2.0', 'eth_getLogs', 'earliest', height, null, [a]])
})

it('retains reversed log range endpoints in their original roles', () => {
	expect(logs({ fromBlock: '0x1', toBlock: '0x2' })).not.toBe(logs({ fromBlock: '0x2', toBlock: '0x1' }))
})

it('preserves proof slot order to match the upstream storageProof array', () => {
	expect(key('eth_getProof', address, [a, b], height)).not.toBe(key('eth_getProof', address, [b, a], height))
})

it('distinguishes a repeated requested proof slot from a single result', () => {
	expect(key('eth_getProof', address, [a, a], height)).not.toBe(key('eth_getProof', address, [a], height))
})

it('preserves fractional fee percentiles without rounding adjacent reward bands', () => {
	expect(key('eth_feeHistory', '0x4', height, [5, 10.1, 99])).not.toBe(
		key('eth_feeHistory', '0x4', height, [5, 10.2, 99]),
	)
})

it('resolves an EIP-1898 block number to the same storage recording as the bare quantity', () => {
	expect(key('eth_getStorageAt', address, a, { blockNumber: '0xAB' })).toBe(key('eth_getStorageAt', address, a, '0xab'))
})

it('separates a hash-pinned account read from a height-pinned read for the same account', () => {
	expect(key('eth_getBalance', address, { blockHash: a })).not.toBe(
		key('eth_getBalance', address, { blockNumber: height }),
	)
})

it('distinguishes canonical block reads while preserving ordinary hash recordings', () => {
	const blockHash = `0x${'AB'.repeat(32)}`
	const strict = { blockHash, requireCanonical: true }
	for (const read of [
		(tag: object) => key('eth_getBalance', address, tag),
		(tag: object) => key('eth_getStorageAt', address, a, tag),
		(tag: object) => key('eth_getCode', address, tag),
	]) {
		expect(read(strict)).not.toBe(read({ blockHash, requireCanonical: false }))
		expect(read({ blockHash })).toBe(read({ blockHash, requireCanonical: false }))
		expect(read(strict)).toBe(read({ ...strict, blockHash: blockHash.toLowerCase() }))
	}
})

it('preserves access list account boundaries when storage words move to a different account', () => {
	const tx = (left: string[], right: string[]) => ({
		accessList: [
			{ address, storageKeys: left },
			{ address: other, storageKeys: right },
		],
	})
	expect(estimate(tx([a], [b]))).not.toBe(estimate(tx([a, b], [])))
})

it('retains duplicate access list entries that each incur an intrinsic gas charge', () => {
	const entry = { address, storageKeys: [a] }
	expect(estimate({ accessList: [entry, entry] })).not.toBe(estimate({ accessList: [entry] }))
})

it('keeps an access-list account with no storage slots distinct from an absent account', () => {
	expect(estimate({ accessList: [{ address, storageKeys: [] }] })).not.toBe(estimate({ accessList: [] }))
})

it('normalizes authorization object property insertion order within each list item', () => {
	expect(estimate({ authorizationList: [{ address, nonce: '0x1', chainId: '0x2' }] })).toBe(
		estimate({ authorizationList: [{ chainId: '0x2', nonce: '0x1', address }] }),
	)
})

it('retains the execution order of separate authorizations', () => {
	const first = { address, nonce: '0x1' }
	const second = { address, nonce: '0x2' }
	expect(estimate({ authorizationList: [first, second] })).not.toBe(estimate({ authorizationList: [second, first] }))
})

it('does not confuse a raw blob with a versioned hash containing the same bytes', () => {
	expect(estimate({ blobs: [a] })).not.toBe(estimate({ blobVersionedHashes: [a] }))
})

it('matches equivalent binary and wire blob data including a leading zero byte', () => {
	expect(estimate({ blobs: [new Uint8Array([0, 10, 255])] })).toBe(estimate({ blobs: ['0x000aff'] }))
})

it('keeps separate blob boundaries when their concatenated bytes match', () => {
	expect(estimate({ blobs: ['0x01', '0x0203'] })).not.toBe(estimate({ blobs: ['0x0102', '0x03'] }))
})

it('keeps sidecar field names attached when the blob and commitment values trade places', () => {
	expect(estimate({ sidecars: [{ blob: a, commitment: b, proof: c }] })).not.toBe(
		estimate({ sidecars: [{ blob: b, commitment: a, proof: c }] }),
	)
})

it('retains both input and data when an execution client supplies conflicting aliases', () => {
	expect(estimate({ data: '0x00', input: '0x01' })).not.toBe(estimate({ data: '0x00', input: '0x02' }))
})

it('distinguishes complete storage replacement from a partial state override', () => {
	const storage = { [a]: b }
	expect(estimate({ to: address }, { [address]: { state: storage } })).not.toBe(
		estimate({ to: address }, { [address]: { stateDiff: storage } }),
	)
})

it('keeps simulation calls partitioned by block even with the same flattened call order', () => {
	const first = { to: address }
	const second = { to: other }
	expect(simulate({ blockStateCalls: [{ calls: [first, second] }] })).not.toBe(
		simulate({ blockStateCalls: [{ calls: [first] }, { calls: [second] }] }),
	)
})

it('does not reuse a simulation without transfer tracing for a traced response', () => {
	const blockStateCalls = [{ calls: [{ to: address }] }]
	expect(simulate({ blockStateCalls, traceTransfers: true })).not.toBe(
		simulate({ blockStateCalls, traceTransfers: false }),
	)
})

it('partitions bundler estimates by entry point even for matching operation fields', () => {
	const userOp = { sender: address, nonce: '0x1', callData: '0x' }
	expect(key('eth_estimateUserOperationGas', userOp, address)).not.toBe(
		key('eth_estimateUserOperationGas', userOp, other),
	)
})

it('keeps paymaster funding overrides in the bundler estimate key', () => {
	const userOp = { sender: address, paymaster: other }
	const estimateGas = (balance: string) =>
		key('eth_estimateUserOperationGas', userOp, address, { [other]: { balance } })
	expect(estimateGas('0x0')).not.toBe(estimateGas('0xff'))
})
