import type { EIP1193Parameters, EIP1474Methods, Transport } from 'viem'
import { type EIP1193RequestFn } from 'viem'
import { ethMethodToCacheKey } from '../internal/ethMethodToCacheKey.js'
import { isCachedJsonRpcMethod } from '../internal/isCachedJsonRpcMethod.js'
import type { SnapshotAutosaveMode } from '../types.js'
import type { SnapshotManager } from './SnapshotManager.js'

// TODO: there is an issue where when using in tests createMemoryClient caches transports, so it might reuse a cached transport when creating a client with a non-cached transport (or the opposite)
// which will either ignore caching or might recreate cache entries on every run (e.g. when creating a memory client with 'latest' blocktag that reuses a cached transport)

/**
 * Creates a cached transport that wraps the original transport
 * and caches responses based on the request type
 *
 * @param originalTransport - The original transport to wrap
 * @param snapshotManager - The snapshot manager instance
 * @param autosave - The autosave mode
 * @returns A wrapped transport that caches responses
 */
export const createCachedTransport = <
	TTransportType extends string = string,
	TRpcAttributes = Record<string, any>,
	TEip1193RequestFn extends EIP1193RequestFn = EIP1193RequestFn,
>(
	originalTransport: Transport<TTransportType, TRpcAttributes, TEip1193RequestFn> | { request: TEip1193RequestFn },
	snapshotManager: SnapshotManager,
	autosave: SnapshotAutosaveMode,
): { request: TEip1193RequestFn } => {
	// A provider method may read connection state through its receiver.
	const provider = 'request' in originalTransport ? originalTransport : originalTransport({})

	return {
		request: async (_params, options) => {
			const params = _params as EIP1193Parameters<EIP1474Methods> & { jsonrpc: string }
			// If it's not a cached method, pass through to original
			if (!isCachedJsonRpcMethod(params)) return provider.request(params, options)

			// Generate cache key
			const cacheKey = ethMethodToCacheKey(params.method)(params)

			// A null receipt means "not yet mined". Older snapshot files may contain
			// that temporary answer. Other cacheable methods can have stable nulls.
			const receipt = params.method === 'eth_getTransactionReceipt' || params.method === 'eth_getUserOperationReceipt'
			if (snapshotManager.has(cacheKey)) {
				const cached = snapshotManager.get(cacheKey)
				if (!receipt || cached !== null) return cached
			}

			// Otherwise fetch and cache the response
			const response = await provider.request(params, options)
			if (receipt && response === null) return response
			snapshotManager.set(cacheKey, response)

			if (autosave === 'onRequest') await snapshotManager.save()

			return response
		},
	} as { request: TEip1193RequestFn }
}
