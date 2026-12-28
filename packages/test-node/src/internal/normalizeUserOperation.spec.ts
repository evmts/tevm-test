import type { RpcUserOperation } from 'viem'
import { describe, expect, it } from 'vitest'
import { normalizeUserOperation } from './normalizeUserOperation.js'

const base = {
	sender: '0xAbCdEf1234560000000000000000000000000000',
	nonce: '0xDeAdBeEf',
	callData: '0xCAFEBABE',
	callGasLimit: '0xABCDEF',
	verificationGasLimit: '0x123ABC',
	preVerificationGas: '0xFEDCBA',
	maxFeePerGas: '0xABCDEF123456',
	maxPriorityFeePerGas: '0xFEDCBA987654',
	signature: '0x1234ABcd',
} as const satisfies RpcUserOperation

// Each cache entry consists of adjacent field names and values, in a stable order.
const fields = (values: Record<string, string | bigint>) => Object.entries(values).flat()
const commonFields = fields({
	callData: '0xcafebabe',
	callGasLimit: '0xabcdef',
	maxFeePerGas: '0xabcdef123456',
	maxPriorityFeePerGas: '0xfedcba987654',
	nonce: '0xdeadbeef',
	preVerificationGas: '0xfedcba',
	sender: '0xabcdef1234560000000000000000000000000000',
	signature: '0x1234abcd',
	verificationGasLimit: '0x123abc',
})

describe('normalizeUserOperation', () => {
	it('should return empty array for minimal user operation', () => {
		const userOp = {} as RpcUserOperation
		const result = normalizeUserOperation(userOp)
		expect(result).toEqual([])
	})

	it('labels and lowercases all required fields in cache key order', () => {
		expect(normalizeUserOperation(base)).toEqual(commonFields)
	})

	it('retains both gas fee fields when their values are equal', () => {
		const operation: RpcUserOperation = { ...base, maxFeePerGas: '0x3B9ACA00', maxPriorityFeePerGas: '0x3B9ACA00' }
		const result = normalizeUserOperation(operation)
		expect(result[result.indexOf('maxFeePerGas') + 1]).toBe('0x3b9aca00')
		expect(result[result.indexOf('maxPriorityFeePerGas') + 1]).toBe('0x3b9aca00')
	})

	it('appends version 0.6 fields after the common fields', () => {
		const userOp = { ...base, initCode: '0xABCD', paymasterAndData: '0xDEAD' } as const
		expect(normalizeUserOperation(userOp)).toEqual([
			...commonFields,
			'initCode',
			'0xabcd',
			'paymasterAndData',
			'0xdead',
		])
	})

	it('appends version 0.7 fields with distinct labels for deployment and paymaster data', () => {
		const userOp: RpcUserOperation = {
			...base,
			factory: '0xFAC0',
			factoryData: '0xDA1A',
			paymaster: '0xBEEF',
			paymasterData: '0xDA1A',
			paymasterVerificationGasLimit: '0x10000',
			paymasterPostOpGasLimit: '0x8000',
		}
		expect(normalizeUserOperation(userOp)).toEqual([
			...commonFields,
			...fields({
				factory: '0xfac0',
				factoryData: '0xda1a',
				paymaster: '0xbeef',
				paymasterData: '0xda1a',
				paymasterPostOpGasLimit: '0x8000',
				paymasterVerificationGasLimit: '0x10000',
			}),
		])
	})

	it('labels the signed authorization separately from the operation nonce', () => {
		const userOp: RpcUserOperation = {
			...base,
			authorization: { chainId: '0x1', address: '0xABCD', nonce: '0x5', v: 27n, r: '0xAA', s: '0xBB', yParity: '0x1' },
		}
		expect(normalizeUserOperation(userOp)).toEqual([
			...fields({
				'authorization.address': '0xabcd',
				'authorization.chainId': '0x1',
				'authorization.nonce': '0x5',
				'authorization.r': '0xaa',
				'authorization.s': '0xbb',
				'authorization.v': '0x1b',
				'authorization.yParity': '0x1',
			}),
			...commonFields,
		])
	})

	it('keeps zero parity in an EIP-7702 authorization', () => {
		const userOp: RpcUserOperation = {
			...base,
			eip7702Auth: { chainId: '0x1', address: '0xCDEF', nonce: '0x10', r: '0xCC', s: '0xDD', yParity: '0x0' },
		}
		expect(normalizeUserOperation(userOp)).toEqual([
			...fields({
				'eip7702Auth.address': '0xcdef',
				'eip7702Auth.chainId': '0x1',
				'eip7702Auth.nonce': '0x10',
				'eip7702Auth.r': '0xcc',
				'eip7702Auth.s': '0xdd',
				'eip7702Auth.yParity': '0x0',
			}),
			...commonFields,
		])
	})

	it('should handle partial authorization fields', () => {
		const userOp: RpcUserOperation = {
			...base,
			// @ts-expect-error - missing fields
			authorization: {
				chainId: '0x1',
				address: '0xABCD',
				// Missing other fields
			},
		}

		expect(normalizeUserOperation(userOp)).toEqual([
			'authorization.address',
			'0xabcd',
			'authorization.chainId',
			'0x1',
			...commonFields,
		])
	})

	it('should handle partial eip7702Auth fields', () => {
		const userOp: RpcUserOperation = {
			...base,
			// @ts-expect-error - missing fields
			eip7702Auth: {
				address: '0xCDEF',
				yParity: '0x1',
				// Missing other fields
			},
		}

		expect(normalizeUserOperation(userOp)).toEqual([
			'eip7702Auth.address',
			'0xcdef',
			'eip7702Auth.yParity',
			'0x1',
			...commonFields,
		])
	})

	it('keeps the two authorization namespaces separate when partial values overlap', () => {
		const userOp: RpcUserOperation = {
			...base,
			// @ts-expect-error - the provider omitted signature fields
			authorization: { address: '0xABCD', chainId: '0x1', nonce: '0x5' },
			// @ts-expect-error - the provider omitted signature fields
			eip7702Auth: { address: '0xABCD', chainId: '0x2', nonce: '0x10' },
		}
		expect(normalizeUserOperation(userOp)).toEqual([
			...fields({
				'authorization.address': '0xabcd',
				'authorization.chainId': '0x1',
				'authorization.nonce': '0x5',
				'eip7702Auth.address': '0xabcd',
				'eip7702Auth.chainId': '0x2',
				'eip7702Auth.nonce': '0x10',
			}),
			...commonFields,
		])
	})

	it('omits absent optional fields but retains empty data and zero gas quantities', () => {
		expect(normalizeUserOperation({ ...base, initCode: undefined, factory: undefined })).toEqual(commonFields)
		expect(normalizeUserOperation({ ...base, factoryData: '0x', paymasterPostOpGasLimit: '0x0' })).toEqual([
			...commonFields,
			'factoryData',
			'0x',
			'paymasterPostOpGasLimit',
			'0x0',
		])
	})

	// Regression: before the labels, these pairs produced identical arrays and therefore
	// identical eth_estimateUserOperationGas cache keys.
	it('should not collide when the same value sits in different optional fields', () => {
		const contract = '0x2222222222222222222222222222222222222222'
		const withFactory = { ...base, factory: contract, factoryData: '0xabcd' } as const
		const withPaymaster = { ...base, paymaster: contract, paymasterData: '0xabcd' } as const
		const withInitCode = { ...base, initCode: '0xabcd' } as const
		const withPaymasterAndData = { ...base, paymasterAndData: '0xabcd' } as const

		expect(normalizeUserOperation(withFactory)).not.toEqual(normalizeUserOperation(withPaymaster))
		expect(normalizeUserOperation(withInitCode)).not.toEqual(normalizeUserOperation(withPaymasterAndData))
	})

	it('should label every value with its field name', () => {
		const result = normalizeUserOperation({
			sender: '0xAA',
			factory: '0xBB',
			eip7702Auth: { address: '0xCC' },
		} as unknown as RpcUserOperation)

		expect(result).toEqual(['eip7702Auth.address', '0xcc', 'sender', '0xaa', 'factory', '0xbb'])
	})

	it('should stay case-insensitive after labeling', () => {
		const lower = normalizeUserOperation({ sender: '0xabcdef', callData: '0xdeadbeef' } as unknown as RpcUserOperation)
		const upper = normalizeUserOperation({ sender: '0xABCDEF', callData: '0xDEADBEEF' } as unknown as RpcUserOperation)
		expect(lower).toEqual(upper)
	})
})
