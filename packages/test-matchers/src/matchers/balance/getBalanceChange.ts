import type { PrestateTraceResult } from '@tevm/actions'
import type { Address } from 'viem'

export const getBalanceChange = (prestateTrace: PrestateTraceResult<true>, address: Address) => {
	const pre = prestateTrace.pre[address]
	const postBalance = prestateTrace.post[address]?.balance
	// Tevm 1.x lists every touched account in `pre`, and omits unchanged fields and accounts from `post`. An emptied
	// account has an explicit zero balance. Geth and Tevm 2 instead omit only deleted accounts from `post`.
	if (postBalance === undefined) return 0n

	return BigInt(postBalance) - BigInt(pre?.balance ?? 0n)
}
