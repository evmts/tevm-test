import { type Hex, numberToHex, type RpcUserOperation } from 'viem'
import { normalizeHex } from './normalizeHex.js'

/**
 * Normalizes an ERC-4337 user operation to a consistent array of field labels and
 * lowercase hex strings for cache key generation. Supports both v0.6 and v0.7+ user
 * operation formats, including EIP-7702 authorization fields.
 *
 * Every value is preceded by its field name. Without the labels, two user operations
 * that carry the same value in different optional fields (for example `factory` vs
 * `paymaster`) produced the same cache key, so one replayed the other's response.
 * Injectivity of the labeled encoding is proved in
 * `verify/lean/TevmTestVerify/CacheKey.lean` (`encode_injective`).
 *
 * @param userOp - The user operation to normalize (supports v0.6 and v0.7+ formats)
 * @returns An array of field labels and normalized hex strings representing the user operation fields
 *
 * @example
 * ```typescript
 * import { normalizeUserOperation } from '@tevm/test-node'
 *
 * // v0.7 format
 * const cacheKey = normalizeUserOperation({
 *   sender: '0xABC...',
 *   nonce: '0x1',
 *   callData: '0xDEF...',
 *   callGasLimit: '0x5000',
 *   verificationGasLimit: '0x10000',
 *   preVerificationGas: '0x1000',
 *   maxFeePerGas: '0x100',
 *   maxPriorityFeePerGas: '0x10',
 *   signature: '0x...'
 * })
 * ```
 */
const field = (label: string, value: Hex | null | undefined) => (value ? [label, normalizeHex(value)] : [])

export const normalizeUserOperation = (userOp: RpcUserOperation) => [
	// Authorization handling (SignedAuthorization)
	...(userOp.authorization
		? [
				...field('authorization.address', userOp.authorization.address),
				...field('authorization.chainId', userOp.authorization.chainId),
				...field('authorization.nonce', userOp.authorization.nonce),
				...field('authorization.r', userOp.authorization.r),
				...field('authorization.s', userOp.authorization.s),
				...field(
					'authorization.v',
					typeof userOp.authorization.v === 'bigint' ? numberToHex(userOp.authorization.v) : userOp.authorization.v,
				),
				...field('authorization.yParity', userOp.authorization.yParity),
			]
		: []),
	// EIP-7702 authorization handling (RpcAuthorization)
	...(userOp.eip7702Auth
		? [
				...field('eip7702Auth.address', userOp.eip7702Auth.address),
				...field('eip7702Auth.chainId', userOp.eip7702Auth.chainId),
				...field('eip7702Auth.nonce', userOp.eip7702Auth.nonce),
				...field('eip7702Auth.r', userOp.eip7702Auth.r),
				...field('eip7702Auth.s', userOp.eip7702Auth.s),
				...field('eip7702Auth.yParity', userOp.eip7702Auth.yParity),
			]
		: []),
	// Required fields (common across all versions)
	...field('callData', userOp.callData),
	...field('callGasLimit', userOp.callGasLimit),
	...field('maxFeePerGas', userOp.maxFeePerGas),
	...field('maxPriorityFeePerGas', userOp.maxPriorityFeePerGas),
	...field('nonce', userOp.nonce),
	...field('preVerificationGas', userOp.preVerificationGas),
	...field('sender', userOp.sender),
	...field('signature', userOp.signature),
	...field('verificationGasLimit', userOp.verificationGasLimit),
	// Version 0.6 specific fields
	...field('initCode', userOp.initCode),
	...field('paymasterAndData', userOp.paymasterAndData),
	// Version 0.7+ specific fields
	...field('factory', userOp.factory),
	...field('factoryData', userOp.factoryData),
	...field('paymaster', userOp.paymaster),
	...field('paymasterData', userOp.paymasterData),
	...field('paymasterPostOpGasLimit', userOp.paymasterPostOpGasLimit),
	...field('paymasterVerificationGasLimit', userOp.paymasterVerificationGasLimit),
]
