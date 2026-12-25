import type { PrestateTraceResult } from '@tevm/actions'
import type { Address } from 'viem'

export const getBalanceChange = (prestateTrace: PrestateTraceResult<true>, address: Address) => {
	const pre = prestateTrace.pre[address]
	const postBalance = prestateTrace.post[address]?.balance
	// The diff trace omits unchanged fields, and omits an account whose fields are all unchanged. An emptied account has
	// an explicit zero balance.
	if (postBalance === undefined) return 0n

	return BigInt(postBalance) - BigInt(pre?.balance ?? 0n)
}
