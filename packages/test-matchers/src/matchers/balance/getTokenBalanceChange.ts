import { anvilSetStorageAtJsonRpcProcedure, contractHandler, type PrestateTraceResult } from '@tevm/actions'
import { ERC20 } from '@tevm/contract'
import type { TevmNode } from '@tevm/node'
import { type Address, type Hex, hexToBigInt, maxUint256, numberToHex } from 'viem'

// The tracer can omit an empty slot or report it as `0x`; both mean zero.
const storageToBigInt = (value: Hex | undefined) => (!value || value === '0x' ? 0n : hexToBigInt(value))

/**
 * Gets the token balance change for a specific token and address by analyzing storage changes
 * @param node - The TevmNode instance
 * @param tokenAddress - The token contract address
 * @param address - The address to check balance change for
 * @param prestateTrace - The prestate trace containing storage changes
 * @returns The balance change in the traced transaction
 */
export const getTokenBalanceChange = async (
	node: TevmNode,
	tokenAddress: Address,
	address: Address,
	prestateTrace: PrestateTraceResult<true>,
): Promise<bigint> => {
	// Get the current balance - explicitly disable transaction creation for read operations
	// to prevent auto-mining conflicts
	const currentBalanceResponse = await contractHandler(node)({
		...ERC20.withAddress(tokenAddress).read.balanceOf(address),
		throwOnFail: false,
		createTransaction: false,
	})

	if (currentBalanceResponse.errors || currentBalanceResponse.data === undefined) {
		throw new Error(
			`Failed to get initial balance for token ${tokenAddress} and address ${address} when trying to find the balanceOf slot. Could not retrieve the balance change.\n\n${JSON.stringify(currentBalanceResponse, (_, v) => (typeof v === 'bigint' ? v.toString() : v), 2)}`,
		)
	}

	const currentBalance = currentBalanceResponse.data

	// Probe slots on a copy of the node. Later transactions may have changed the traced slots, so
	// writing traced values back to the caller's node could overwrite its live state.
	const probeBalance = currentBalance === maxUint256 ? currentBalance - 1n : currentBalance + 1n

	// Iterate through all addresses that have storage changes
	for (const [contractAddress, traceData] of Object.entries(prestateTrace.post)) {
		// Skip if no storage changes
		if (!traceData.storage) continue

		// For each storage slot that was accessed
		for (const [slot, postValue] of Object.entries(traceData.storage)) {
			// Isolate every probe. A different slot could control how the contract looks up balances.
			const scratch = await node.deepCopy()
			await anvilSetStorageAtJsonRpcProcedure(scratch)({
				method: 'anvil_setStorageAt',
				params: [contractAddress as Address, slot as Hex, numberToHex(probeBalance, { size: 32 })],
				id: 1,
				jsonrpc: '2.0',
			})
			// Explicitly disable transaction creation for read operations
			const probeResponse = await contractHandler(scratch)({
				...ERC20.withAddress(tokenAddress).read.balanceOf(address),
				throwOnFail: false,
				createTransaction: false,
			})

			if (probeResponse.data === probeBalance) {
				const preValue = prestateTrace.pre[contractAddress as Address]?.storage?.[slot as Hex]
				return storageToBigInt(postValue) - storageToBigInt(preValue)
			}
		}
	}

	// If no storage slot affected the balance, that means this account was untouched so its balance didn't change
	// or it was touched but only accessed (balance is in pre state but not in post state)
	return 0n
}
