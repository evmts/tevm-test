import { dealHandler } from '@tevm/actions'
import { tevmDefault } from '@tevm/common'
import { type Contract, ERC20, ErrorContract, SimpleContract } from '@tevm/contract'
import { createTevmTransport, tevmContract, tevmDeploy, tevmGetAccount, tevmSetAccount } from '@tevm/memory-client'
import { PREFUNDED_ACCOUNTS } from '@tevm/utils'
import type { Address, Hex, TransactionReceipt } from 'viem'
import { createClient, encodeFunctionData, parseEther } from 'viem'
import { getTransactionReceipt, mine, sendTransaction, writeContract } from 'viem/actions'
import { assert, beforeEach, describe, expect, it } from 'vitest'

const createTestClient = () =>
	createClient({
		transport: createTevmTransport(),
		chain: tevmDefault,
		account: PREFUNDED_ACCOUNTS[0],
	}).extend(() => ({ mode: 'anvil' }))

describe('toBeReverted', () => {
	let client: ReturnType<typeof createTestClient>
	let simpleContract: Contract<'SimpleContract', typeof SimpleContract.humanReadableAbi, Address, Hex, Hex>
	let errorContract: Contract<'ErrorContract', typeof ErrorContract.humanReadableAbi, Address, Hex, Hex>

	beforeEach(async () => {
		client = createTestClient()

		const { createdAddress: errorContractAddress } = await tevmDeploy(client, {
			...ErrorContract.deploy(),
			addToBlockchain: true,
		})
		assert(errorContractAddress, 'errorContractAddress is undefined')
		errorContract = ErrorContract.withAddress(errorContractAddress)

		const { createdAddress: simpleContractAddress } = await tevmDeploy(client, {
			...SimpleContract.deploy(1n),
			addToBlockchain: true,
		})
		assert(simpleContractAddress, 'simpleContractAddress is undefined')
		simpleContract = SimpleContract.withAddress(simpleContractAddress)
	})

	describe('with a call to a contract that reverts', () => {
		it('should work with writeContract', async () => {
			await expect(writeContract(client, errorContract.write.revertWithCustomErrorMultipleParams())).toBeReverted()
		})

		it('should work with tevmContract and throwOnFail: true', async () => {
			await expect(
				tevmContract(client, {
					...errorContract.write.revertWithCustomErrorSingleParam(),
					throwOnFail: true,
				}),
			).toBeReverted()
		})

		it('should work with tevmContract and throwOnFail: false', async () => {
			await expect(
				tevmContract(client, {
					...errorContract.write.revertWithRequireAndMessage(),
					throwOnFail: false,
				}),
			).toBeReverted(client)
		})

		it('should work with a tevm CallResult', async () => {
			await expect(
				await tevmContract(client, {
					...errorContract.write.revertWithRequireAndMessage(),
					throwOnFail: false,
				}),
			).toBeReverted(client)
		})

		it('should work with sendTransaction with encoded data', async () => {
			await expect(
				sendTransaction(client, {
					to: errorContract.address,
					data: encodeFunctionData(errorContract.write.revertWithRequireNoMessage()),
				}),
			).toBeReverted()
		})

		it('should work with a tx hash', async () => {
			const txHash = await writeContract(client, {
				...errorContract.write.revertWithRequireNoMessage(),
				gas: BigInt(1e6),
			})
			await mine(client, { blocks: 1 })
			await expect(txHash).toBeReverted(client)
		})

		it('should work with a tx receipt', async () => {
			const txHash = await writeContract(client, {
				...errorContract.write.revertWithStringError(),
				gas: BigInt(1e6),
			})
			await mine(client, { blocks: 1 })
			const txReceipt = await getTransactionReceipt(client, { hash: txHash })
			await expect(txReceipt).toBeReverted(client)
		})

		it('should work with a non-function call that reverts', async () => {
			await expect(
				sendTransaction(client, {
					value: parseEther('1'),
					to: errorContract.address,
				}),
			).toBeReverted()
		})

		it('should work with panic errors', async () => {
			await expect(writeContract(client, errorContract.write.panicWithArithmeticOverflow())).toBeReverted()
		})
	})

	describe('with a mined transaction that reverted but would succeed if sent again', () => {
		const expectReverted = async (tx: Hex | TransactionReceipt) => {
			await expect(tx).toBeReverted(client)
			await expect(() => expect(tx).not.toBeReverted(client)).rejects.toThrowError(
				'Expected transaction not to be reverted, but it reverted with:\n\nunknown reason',
			)
		}

		it('should trust the receipt when the state that caused the revert has changed', async () => {
			const { createdAddress } = await tevmDeploy(client, {
				...ERC20.deploy('TestToken', 'TST'),
				addToBlockchain: true,
			})
			assert(createdAddress, 'token address is undefined')
			const token = ERC20.withAddress(createdAddress)

			// The sender holds no tokens yet, so the transfer reverts when it is mined
			const sender = PREFUNDED_ACCOUNTS[1]
			const txHash = await writeContract(client, {
				...token.write.transfer(PREFUNDED_ACCOUNTS[2].address, 1n),
				account: sender,
				gas: BigInt(1e5),
			})
			await mine(client, { blocks: 1 })
			const txReceipt = await getTransactionReceipt(client, { hash: txHash })
			expect(txReceipt.status).toBe('reverted')

			// The same transfer would succeed from here on
			await dealHandler(client.transport.tevm)({ erc20: token.address, account: sender.address, amount: 1n })

			await expectReverted(txHash)
			await expectReverted(txReceipt)
		})

		it('should trust the receipt when the transaction ran out of gas', async () => {
			const txHash = await writeContract(client, { ...simpleContract.write.set(2n), gas: 25_000n })
			await mine(client, { blocks: 1 })
			const txReceipt = await getTransactionReceipt(client, { hash: txHash })
			expect(txReceipt.status).toBe('reverted')

			await expectReverted(txHash)
			await expectReverted(txReceipt)
		})
	})

	describe('with a call to a contract that succeeds', () => {
		it('should not report a mined transaction as reverted', async () => {
			const txHash = await writeContract(client, simpleContract.write.set(2n))
			await mine(client, { blocks: 1 })
			const txReceipt = await getTransactionReceipt(client, { hash: txHash })
			expect(txReceipt.status).toBe('success')

			await expect(txHash).not.toBeReverted(client)
			await expect(txReceipt).not.toBeReverted(client)
			// viem formats the status of a pre-Byzantium receipt as null, which says nothing about the outcome
			await expect({ ...txReceipt, status: null } as unknown as TransactionReceipt).not.toBeReverted(client)
		})

		it('should fail if the contract succeeds', async () => {
			await expect(() =>
				expect(
					tevmContract(client, {
						...simpleContract.write.set(1n),
						throwOnFail: true,
						addToBlockchain: true,
					}),
				).toBeReverted(client),
			).rejects.toThrowError("Expected transaction to be reverted, but it didn't")
		})
	})

	describe('with a call to a contract that throws a different error', () => {
		it('should fail if the contract throws an out of gas error', async () => {
			try {
				await expect(writeContract(client, errorContract.write.errorOutOfGas())).toBeReverted()
				assert(false, 'should have thrown')
			} catch (error: any) {
				expect(error.message).toContain(
					'Expected transaction to be or not be reverted, but a different error was thrown',
				)
				expect(error.cause.message).toContain('Details: out of gas')
			}
		})

		it('should fail if the contract throws an invalid opcode error', async () => {
			try {
				await expect(writeContract(client, errorContract.write.errorWithInvalidOpcode())).toBeReverted()
				assert(false, 'should have thrown')
			} catch (error: any) {
				expect(error.message).toContain(
					'Expected transaction to be or not be reverted, but a different error was thrown',
				)
				expect(error.cause.message).toContain('Details: invalid opcode')
			}
		})

		it('should fail if the transaction throws an insufficient caller balance error', async () => {
			// drain the caller balance first
			await tevmSetAccount(client, {
				address: PREFUNDED_ACCOUNTS[1].address,
				balance: 0n,
			})
			try {
				await expect(
					tevmContract(client, {
						...simpleContract.write.set(1n),
						throwOnFail: true,
						addToBlockchain: true,
						from: PREFUNDED_ACCOUNTS[1].address,
					}),
				).toBeReverted(client)
				assert(false, 'should have thrown')
			} catch (error: any) {
				expect(error.message).toBe('Expected transaction to be or not be reverted, but a different error was thrown')
				expect(error.cause.message).toContain(
					`Insufficientbalance: Account ${PREFUNDED_ACCOUNTS[1].address} attempted to create a transaction with zero eth. Consider adding eth to account or using a different from or origin address`,
				)
			}
		})

		// TODO: re-enable when non-revert viem errors with decoded data are no longer formatted as revert reasons.
		it.skip('should fail if the transaction throws an invalid nonce error', async () => {
			const { nonce } = await tevmGetAccount(client, {
				address: PREFUNDED_ACCOUNTS[0].address,
			})
			try {
				await expect(
					writeContract(client, {
						...simpleContract.write.set(1n),
						nonce: Number(nonce) + 1,
					}),
				).toBeReverted(client)
				assert(false, 'should have thrown')
			} catch (error: any) {
				expect(error.message).toContain(
					'Expected transaction to be or not be reverted, but a different error was thrown',
				)
				// The error type can be either TransactionReceiptNotFoundError or TransactionRejectedRpcError
				// depending on how the nonce validation happens
				expect(['TransactionReceiptNotFoundError', 'TransactionRejectedRpcError']).toContain(error.cause.name)
			}
		})

		// TODO: re-enable when non-revert viem errors with decoded data are no longer formatted as revert reasons.
		it.skip('should fail if the transaction throws an insufficient gas error', async () => {
			try {
				await expect(writeContract(client, { ...simpleContract.write.set(1n), gas: 0n })).toBeReverted(client)
				assert(false, 'should have thrown')
			} catch (error: any) {
				expect(error.message).toBe('Expected transaction to be or not be reverted, but a different error was thrown')
				expect(error.cause.name).toContain('TransactionReceiptNotFoundError')
			}
		})
	})

	describe('with a negative assertion .not.toBeReverted', () => {
		it('should work if the transaction succeeds', async () => {
			await expect(
				tevmContract(client, {
					...simpleContract.write.set(1n),
					throwOnFail: true,
					addToBlockchain: true,
				}),
			).not.toBeReverted(client)
		})

		it('should fail if the transaction reverts', async () => {
			await expect(() =>
				expect(writeContract(client, errorContract.write.revertWithCustomErrorSingleParam())).not.toBeReverted(client),
			).rejects.toThrowErrorMatchingInlineSnapshot(`
				[Error: Expected transaction not to be reverted, but it reverted with:

				custom error: ErrorWithSingleParam(uint256)
				                                  (100)]
			`)
		})

		it('should fail if the transaction throws a different error', async () => {
			await tevmSetAccount(client, {
				address: PREFUNDED_ACCOUNTS[1].address,
				balance: 0n,
			})
			try {
				await expect(
					tevmContract(client, {
						...simpleContract.write.set(1n),
						throwOnFail: true,
						addToBlockchain: true,
						from: PREFUNDED_ACCOUNTS[1].address,
					}),
				).not.toBeReverted(client)
			} catch (error: any) {
				expect(error.message).toBe('Expected transaction to be or not be reverted, but a different error was thrown')
				expect(error.cause._tag).toBe('InsufficientBalance')
				return
			}
			expect.fail('Expected the matcher to reject')
		})
	})
})
