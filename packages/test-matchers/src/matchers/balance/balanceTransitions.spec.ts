import {
	callHandler,
	contractHandler,
	dealHandler,
	deployHandler,
	getAccountHandler,
	type PrestateTraceResult,
	setAccountHandler,
} from '@tevm/actions'
import { ERC20 } from '@tevm/contract'
import { createTevmNode, type TevmNode } from '@tevm/node'
import { PREFUNDED_ACCOUNTS } from '@tevm/utils'
import * as fc from 'fast-check'
import { type Address, type Hex, maxUint256, numberToHex } from 'viem'
import { assert, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { getBalanceChange } from './getBalanceChange.js'
import { getTokenBalanceChange } from './getTokenBalanceChange.js'
import { toChangeBalance } from './toChangeBalance.js'
import { toChangeBalances } from './toChangeBalances.js'
import { toChangeTokenBalance } from './toChangeTokenBalance.js'
import { toChangeTokenBalances } from './toChangeTokenBalances.js'

const SEED = 20_240_601
const PROPERTY_TIMEOUT = 60_000

const sender = PREFUNDED_ACCOUNTS[1]
const recipient = PREFUNDED_ACCOUNTS[2]
const spender = PREFUNDED_ACCOUNTS[3]

// Deterministic addresses distinct from the node's default accounts.
const alice: Address = `0x${'a1'.repeat(20)}`
const bob: Address = `0x${'b2'.repeat(20)}`
const carol: Address = `0x${'c3'.repeat(20)}`
const contract: Address = `0x${'d4'.repeat(20)}`

const unusedHash: Hex = `0x${'00'.repeat(32)}`
// Well-formed hex, but its casing is not a valid EIP-55 checksum.
const badChecksum: Address = `0x${sender.address.slice(2).toUpperCase()}`

const word = (value: bigint): Hex => numberToHex(value, { size: 32 })
const uint256 = fc.bigInt({ min: 0n, max: maxUint256 })

const accountState = (balance: bigint, storage: Record<Hex, Hex> = {}) => ({
	balance: numberToHex(balance),
	nonce: 0,
	code: '0x' as const,
	storage,
})

/** Runtime bytecode that sends each fixed amount to its recipient, regardless of calldata. */
const payoutCode = (payments: readonly { to: Address; amount: bigint }[]): Hex => {
	const calls = payments.map(
		// PUSH0 x4, PUSH32 amount, PUSH20 to, GAS, CALL, POP
		({ to, amount }) => `5f5f5f5f7f${word(amount).slice(2)}73${to.slice(2)}5af150`,
	)
	return `0x${calls.join('')}00`
}

const send = async (node: TevmNode, to: Address, value = 0n): Promise<Hex> => {
	const { txHash } = await callHandler(node)({ from: sender.address, to, value, addToBlockchain: true })
	assert(txHash, 'call was not mined')
	return txHash
}

const ethBalance = async (node: TevmNode, address: Address) => (await getAccountHandler(node)({ address })).balance

const deployToken = async (node: TevmNode) => {
	const { createdAddress } = await deployHandler(node)({ ...ERC20.deploy('Token', 'TKN'), addToBlockchain: true })
	assert(createdAddress, 'token was not deployed')
	return ERC20.withAddress(createdAddress)
}

describe('getBalanceChange', () => {
	it('returns post minus pre for any pair of uint256 balances', async () => {
		await fc.assert(
			fc.property(uint256, uint256, (before, after) => {
				const trace: PrestateTraceResult<true> = {
					pre: { [alice]: accountState(before) },
					post: { [alice]: { balance: numberToHex(after) } },
				}
				expect(getBalanceChange(trace, alice)).toBe(after - before)
			}),
			{
				seed: SEED,
				examples: [
					[0n, maxUint256],
					[maxUint256, 0n],
					[maxUint256, maxUint256],
				],
			},
		)
	})

	it('treats an account missing from the prestate as previously empty', () => {
		const trace: PrestateTraceResult<true> = { pre: {}, post: { [alice]: { balance: '0x2a' } } }
		expect(getBalanceChange(trace, alice)).toBe(42n)
	})

	it('treats an account missing from the poststate as unchanged', () => {
		const trace: PrestateTraceResult<true> = { pre: { [alice]: accountState(42n) }, post: {} }
		expect(getBalanceChange(trace, alice)).toBe(0n)
	})

	it('returns zero for an account absent from both sides, despite other changes', () => {
		const trace: PrestateTraceResult<true> = {
			pre: { [alice]: accountState(42n) },
			post: { [alice]: { balance: '0x1' } },
		}
		expect(getBalanceChange(trace, bob)).toBe(0n)
	})

	it('returns zero when only the nonce changed', () => {
		const trace: PrestateTraceResult<true> = {
			pre: { [alice]: accountState(42n) },
			post: { [alice]: { nonce: 1 } },
		}
		expect(getBalanceChange(trace, alice)).toBe(0n)
	})

	it('distinguishes a balance drained to zero from an omitted balance', () => {
		const trace: PrestateTraceResult<true> = {
			pre: { [alice]: accountState(42n) },
			post: { [alice]: { balance: '0x0' } },
		}
		expect(getBalanceChange(trace, alice)).toBe(-42n)
	})
})

describe('getTokenBalanceChange with crafted traces', () => {
	const slot = word(0n)
	const decoySlot = word(1n)
	let node: TevmNode

	beforeAll(async () => {
		node = createTevmNode()
		// Every call returns SLOAD(0), so slot zero is the balance slot for all accounts.
		await setAccountHandler(node)({ address: contract, deployedBytecode: '0x5f545f5260205ff3' })
	})

	it(
		'returns the signed difference between the traced slot values',
		async () => {
			await fc.assert(
				fc.asyncProperty(uint256, uint256, async (before, after) => {
					const trace: PrestateTraceResult<true> = {
						pre: { [contract]: accountState(0n, { [slot]: word(before) }) },
						post: { [contract]: { storage: { [slot]: word(after) } } },
					}
					expect(await getTokenBalanceChange(node, contract, alice, trace)).toBe(after - before)
				}),
				{
					seed: SEED,
					numRuns: 15,
					examples: [
						[0n, maxUint256],
						[maxUint256, 0n],
					],
				},
			)
		},
		PROPERTY_TIMEOUT,
	)

	it('treats a slot omitted from the prestate as zero', async () => {
		const trace: PrestateTraceResult<true> = {
			pre: { [contract]: accountState(0n) },
			post: { [contract]: { storage: { [slot]: word(9n) } } },
		}
		expect(await getTokenBalanceChange(node, contract, alice, trace)).toBe(9n)
	})

	it('treats a token account omitted from the prestate as empty', async () => {
		const trace: PrestateTraceResult<true> = {
			pre: {},
			post: { [contract]: { storage: { [slot]: word(9n) } } },
		}
		expect(await getTokenBalanceChange(node, contract, alice, trace)).toBe(9n)
	})

	it('treats an empty hex value as a cleared slot', async () => {
		const trace: PrestateTraceResult<true> = {
			pre: { [contract]: accountState(0n, { [slot]: word(9n) }) },
			post: { [contract]: { storage: { [slot]: '0x' } } },
		}
		expect(await getTokenBalanceChange(node, contract, alice, trace)).toBe(-9n)
	})

	it('skips accounts without storage, other contracts and unrelated slots', async () => {
		const trace: PrestateTraceResult<true> = {
			pre: {
				[bob]: accountState(0n, { [slot]: word(100n) }),
				[contract]: accountState(0n, { [decoySlot]: word(50n), [slot]: word(7n) }),
			},
			post: {
				[alice]: { balance: '0x1' },
				[bob]: { storage: { [slot]: word(900n) } },
				[contract]: { storage: { [decoySlot]: word(60n), [slot]: word(10n) } },
			},
		}
		expect(await getTokenBalanceChange(node, contract, alice, trace)).toBe(3n)
	})

	it('returns zero when no traced slot controls the balance', async () => {
		const trace: PrestateTraceResult<true> = {
			pre: { [contract]: accountState(0n, { [decoySlot]: word(1n) }) },
			post: { [contract]: { storage: { [decoySlot]: word(500n) } } },
		}
		expect(await getTokenBalanceChange(node, contract, alice, trace)).toBe(0n)
	})

	it('reports the token and account when balanceOf reverts', async () => {
		const reverting: Address = `0x${'e5'.repeat(20)}`
		await setAccountHandler(node)({ address: reverting, deployedBytecode: '0x5f5ffd' })
		await expect(getTokenBalanceChange(node, reverting, alice, { pre: {}, post: {} })).rejects.toThrow(
			`Failed to get initial balance for token ${reverting} and address ${alice}`,
		)
	})
})

describe('ETH balance matchers', () => {
	let node: TevmNode

	// Exercise the delta of an existing account. A nonzero opening balance
	// also distinguishes a reported delta from the account's final balance.
	const fundRecipients = async (node: TevmNode) => {
		await setAccountHandler(node)({ address: alice, balance: 11n })
		await setAccountHandler(node)({ address: bob, balance: 13n })
	}

	beforeEach(async () => {
		node = createTevmNode()
		await fundRecipients(node)
	})

	it('accepts a hash, a receipt, a call result and a promise of a call result', async () => {
		const pending = callHandler(node)({ from: sender.address, to: alice, value: 5n, addToBlockchain: true })
		await expect(pending).toChangeBalance(node, alice, 5n)

		const result = await pending
		assert(result.txHash, 'call was not mined')
		await expect(result).toChangeBalance(node, alice, 5n)
		await expect(result.txHash).toChangeBalance(node, alice, 5n)
		await expect({ transactionHash: result.txHash }).toChangeBalance(node, alice, 5n)
	})

	it('accepts bigint, number and string amounts, including negative ones', async () => {
		await setAccountHandler(node)({
			address: contract,
			balance: 100n,
			deployedBytecode: payoutCode([{ to: alice, amount: 30n }]),
		})
		const txHash = await send(node, contract)

		for (const amount of [30n, 30, '30']) await expect(txHash).toChangeBalance(node, alice, amount)
		for (const amount of [-30n, -30, '-30']) await expect(txHash).toChangeBalance(node, contract, amount)
		await expect(txHash).toChangeBalances(node, [
			{ account: contract, amount: -30 },
			{ account: { address: alice }, amount: '30' },
		])
	})

	it('treats checksummed, lowercase and object accounts as the same account', async () => {
		const txHash = await send(node, recipient.address, 5n)
		const lowercase: Address = `0x${recipient.address.slice(2).toLowerCase()}`

		await expect(txHash).toChangeBalance(node, recipient.address, 5n)
		await expect(txHash).toChangeBalance(node, lowercase, 5n)
		await expect(txHash).toChangeBalance(node, { address: lowercase }, 5n)
	})

	it('includes everything the sender paid, not just the transferred value', async () => {
		const before = await ethBalance(node, sender.address)
		const txHash = await send(node, alice, 5n)
		const after = await ethBalance(node, sender.address)

		await expect(txHash).toChangeBalance(node, sender, after - before)
	})

	it('reports the net change of a contract that receives and spends ETH', async () => {
		await setAccountHandler(node)({
			address: contract,
			balance: 100n,
			deployedBytecode: payoutCode([
				{ to: alice, amount: 30n },
				{ to: alice, amount: 12n },
				{ to: bob, amount: 1n },
			]),
		})
		const txHash = await send(node, contract, 10n)

		await expect(txHash).toChangeBalances(node, [
			{ account: contract, amount: -33n },
			{ account: alice, amount: 42n },
			{ account: bob, amount: 1n },
			{ account: carol, amount: 0n },
		])
	})

	it('reports no net gain when an empty contract forwards the entire deposit', async () => {
		await setAccountHandler(node)({
			address: contract,
			deployedBytecode: payoutCode([{ to: alice, amount: 10n }]),
		})
		const txHash = await send(node, contract, 10n)
		await expect(txHash).toChangeBalance(node, contract, 0n)
		await expect(txHash).toChangeBalance(node, alice, 10n)
		expect(await ethBalance(node, contract)).toBe(0n)
	})

	it('does not credit the destination of a reverted transaction', async () => {
		await setAccountHandler(node)({ address: contract, deployedBytecode: '0x5f5ffd' })
		const { txHash } = await callHandler(node)({
			from: sender.address,
			to: contract,
			value: 5n,
			addToBlockchain: 'always',
			throwOnFail: false,
		})
		assert(txHash, 'reverted call was not mined')
		await expect(txHash).toChangeBalance(node, contract, 0n)
		expect(await ethBalance(node, contract)).toBe(0n)
	})

	it('measures each transaction separately when an account is paid repeatedly', async () => {
		const first = await send(node, alice, 5n)
		const second = await send(node, alice, 7n)

		await expect(first).toChangeBalance(node, alice, 5n)
		await expect(second).toChangeBalance(node, alice, 7n)
		expect(await ethBalance(node, alice)).toBe(23n)
	})

	it('returns matching values and a negated message when toChangeBalance passes', async () => {
		const txHash = await send(node, alice, 5n)
		const result = await toChangeBalance(txHash, node, alice, '5')

		expect(result).toMatchObject({ pass: true, actual: 5n, expected: 5n })
		expect(result.message()).toBe(`Expected account ${alice} not to change balance by 5`)
		await expect(expect(txHash).not.toChangeBalance(node, alice, 5n)).rejects.toThrow(result.message())
	})

	it('returns the observed change and an explanatory message when toChangeBalance fails', async () => {
		const txHash = await send(node, alice, 5n)
		const result = await toChangeBalance(txHash, node, alice, -5)

		expect(result).toMatchObject({ pass: false, actual: 5n, expected: -5n })
		expect(result.message()).toBe(`Expected account ${alice} to change balance by -5`)
		await expect(expect(txHash).toChangeBalance(node, alice, -5n)).rejects.toThrow(result.message())
	})

	it('lists every failing index while preserving the account inputs in the diff', async () => {
		const txHash = await send(node, alice, 5n)
		const accountObject = { address: alice }
		const result = await toChangeBalances(txHash, node, [
			{ account: alice, amount: 4n },
			{ account: accountObject, amount: '5' },
			{ account: bob, amount: 1 },
		])

		expect(result.pass).toBe(false)
		expect(result.message()).toBe(
			"Expected transaction to change balances by the specified amounts, but some of them didn't pass (at indexes [0, 2])",
		)
		expect(result.actual).toEqual([
			{ account: alice, amount: 5n },
			{ account: accountObject, amount: 5n },
			{ account: bob, amount: 0n },
		])
		expect(result.expected).toEqual([
			{ account: alice, amount: 4n },
			{ account: accountObject, amount: 5n },
			{ account: bob, amount: 1n },
		])
	})

	it('distinguishes no matches from all matches in toChangeBalances', async () => {
		const txHash = await send(node, alice, 5n)

		await expect(
			expect(txHash).toChangeBalances(node, [
				{ account: alice, amount: 6n },
				{ account: bob, amount: 1n },
			]),
		).rejects.toThrow('Expected transaction to change balances by the specified amounts, but none of them passed')
		await expect(
			expect(txHash).not.toChangeBalances(node, [
				{ account: alice, amount: 5n },
				{ account: bob, amount: 0n },
			]),
		).rejects.toThrow('Expected transaction not to change balances by the specified amounts, but all of them passed')
	})

	it('passes a negated toChangeBalances when only one entry differs', async () => {
		const txHash = await send(node, alice, 5n)
		await expect(txHash).not.toChangeBalances(node, [
			{ account: alice, amount: 5n },
			{ account: bob, amount: 1n },
		])
	})

	it.each([
		{ name: 'malformed', account: '0xinvalid' },
		{ name: 'incorrectly checksummed', account: badChecksum },
	] as const)('rejects a $name account', async ({ account }) => {
		const txHash = await send(node, alice, 5n)
		const message = `Invalid address: ${account}`

		await expect(toChangeBalance(txHash, node, account, 0n)).rejects.toThrow(message)
		await expect(toChangeBalance(txHash, node, { address: account }, 0n)).rejects.toThrow(message)
		await expect(
			toChangeBalances(txHash, node, [
				{ account: alice, amount: 5n },
				{ account, amount: 0n },
			]),
		).rejects.toThrow(message)
	})

	it('rejects amounts that are not integers', async () => {
		const txHash = await send(node, alice, 5n)

		await expect(toChangeBalance(txHash, node, alice, 1.5)).rejects.toThrow(RangeError)
		await expect(toChangeBalance(txHash, node, alice, 'five')).rejects.toThrow(SyntaxError)
		await expect(toChangeBalances(txHash, node, [{ account: alice, amount: 1.5 }])).rejects.toThrow(RangeError)
		await expect(toChangeBalances(txHash, node, [{ account: alice, amount: 'five' }])).rejects.toThrow(SyntaxError)
	})

	it('propagates a rejected transaction even when the assertion is negated', async () => {
		const reject = async (): Promise<Hex> => {
			throw new Error('transaction submission failed')
		}

		await expect(expect(reject()).toChangeBalance(node, alice, 0n)).rejects.toThrow('transaction submission failed')
		await expect(expect(reject()).not.toChangeBalance(node, alice, 1n)).rejects.toThrow('transaction submission failed')
	})

	it('rejects an unknown transaction instead of reporting a zero change', async () => {
		await expect(toChangeBalance(unusedHash, node, alice, 0n)).rejects.toThrow()
	})

	it(
		'accounts for generated payouts and pinpoints any single wrong expectation',
		async () => {
			const amount = fc.bigInt({ min: 1n, max: 10n ** 18n })
			await fc.assert(
				fc.asyncProperty(
					fc.record({
						toAlice: amount,
						toBob: amount,
						value: fc.bigInt({ min: 0n, max: 10n ** 18n }),
						wrongIndex: fc.integer({ min: 0, max: 2 }),
						error: fc.oneof(
							amount,
							amount.map((n) => -n),
						),
					}),
					async ({ toAlice, toBob, value, wrongIndex, error }) => {
						fc.pre(value !== toAlice + toBob)
						const freshNode = createTevmNode()
						await fundRecipients(freshNode)
						await setAccountHandler(freshNode)({
							address: contract,
							balance: toAlice + toBob + 1n,
							deployedBytecode: payoutCode([
								{ to: alice, amount: toAlice },
								{ to: bob, amount: toBob },
							]),
						})
						const txHash = await send(freshNode, contract, value)
						const changes = [
							{ account: contract, amount: value - toAlice - toBob },
							{ account: alice, amount: toAlice },
							{ account: bob, amount: toBob },
						]

						expect((await toChangeBalances(txHash, freshNode, changes)).pass).toBe(true)

						const wrong = changes.map((change, index) =>
							index === wrongIndex ? { ...change, amount: change.amount + error } : change,
						)
						const result = await toChangeBalances(txHash, freshNode, wrong)
						expect(result.pass).toBe(false)
						expect(result.message()).toContain(`(at indexes [${wrongIndex}])`)
						expect(result.actual).toEqual(changes)
					},
				),
				{ seed: SEED, numRuns: 10 },
			)
		},
		PROPERTY_TIMEOUT,
	)
})

describe('token balance matchers', () => {
	let node: TevmNode
	let token: Awaited<ReturnType<typeof deployToken>>

	const transfer = async (to: Address, amount: bigint): Promise<Hex> => {
		const { txHash } = await contractHandler(node)({
			...token.write.transfer(to, amount),
			from: sender.address,
			addToBlockchain: true,
		})
		assert(txHash, 'transfer was not mined')
		return txHash
	}

	beforeEach(async () => {
		node = createTevmNode()
		token = await deployToken(node)
		await dealHandler(node)({ erc20: token.address, account: sender.address, amount: 1000n })
	})

	it('accepts every account, token and amount form in toChangeTokenBalance', async () => {
		const txHash = await transfer(recipient.address, 100n)
		const lowercaseToken: Address = `0x${token.address.slice(2).toLowerCase()}`

		await expect(txHash).toChangeTokenBalance(node, token, recipient, 100n)
		await expect(txHash).toChangeTokenBalance(node, token.address, recipient.address, 100)
		await expect(txHash).toChangeTokenBalance(node, lowercaseToken, sender, '-100')
	})

	it('returns useful results for passing and failing token assertions', async () => {
		const txHash = await transfer(recipient.address, 100n)
		const passing = await toChangeTokenBalance(txHash, node, token, recipient, 100)
		const failing = await toChangeTokenBalance(txHash, node, token, recipient, '-100')

		expect(passing).toMatchObject({ pass: true, actual: 100n, expected: 100n })
		expect(passing.message()).toBe(`Expected account ${recipient.address} not to change token balance by 100`)
		expect(failing).toMatchObject({ pass: false, actual: 100n, expected: -100n })
		expect(failing.message()).toBe(`Expected account ${recipient.address} to change token balance by -100`)
		await expect(expect(txHash).not.toChangeTokenBalance(node, token, recipient, 100n)).rejects.toThrow(
			passing.message(),
		)
	})

	it('attributes transferFrom to the owner and recipient, not the spender', async () => {
		await contractHandler(node)({
			...token.write.approve(spender.address, 500n),
			from: sender.address,
			addToBlockchain: true,
		})
		const { txHash } = await contractHandler(node)({
			...token.write.transferFrom(sender.address, recipient.address, 200n),
			from: spender.address,
			addToBlockchain: true,
		})

		// The allowance slot also changes, and must not be mistaken for a balance.
		await expect(txHash).toChangeTokenBalances(node, token, [
			{ account: sender, amount: -200n },
			{ account: recipient, amount: 200n },
			{ account: spender, amount: 0n },
		])
	})

	it('reports zero token change for an approval', async () => {
		const { txHash } = await contractHandler(node)({
			...token.write.approve(spender.address, 500n),
			from: sender.address,
			addToBlockchain: true,
		})

		await expect(txHash).toChangeTokenBalances(node, token, [
			{ account: sender, amount: 0n },
			{ account: spender, amount: 0n },
		])
	})

	it('reports zero for a self-transfer', async () => {
		const txHash = await transfer(sender.address, 400n)
		await expect(txHash).toChangeTokenBalance(node, token, sender, 0n)
	})

	it('keeps changes to different tokens separate', async () => {
		const otherToken = await deployToken(node)
		await dealHandler(node)({ erc20: otherToken.address, account: sender.address, amount: 1000n })
		const txHash = await transfer(recipient.address, 100n)

		await expect(txHash).toChangeTokenBalance(node, token, sender, -100n)
		await expect(txHash).toChangeTokenBalances(node, otherToken, [
			{ account: sender, amount: 0n },
			{ account: recipient, amount: 0n },
		])
	})

	it('keeps ETH and token changes separate', async () => {
		await setAccountHandler(node)({ address: alice, balance: 11n })
		const tokenTx = await transfer(alice, 100n)
		const ethTx = await send(node, alice, 5n)

		await expect(tokenTx).toChangeTokenBalance(node, token, alice, 100n)
		await expect(tokenTx).toChangeBalance(node, alice, 0n)
		await expect(ethTx).toChangeTokenBalance(node, token, alice, 0n)
		await expect(ethTx).toChangeBalance(node, alice, 5n)
	})

	it('reports every failing token index for repeated accounts', async () => {
		const txHash = await transfer(recipient.address, 100n)
		const result = await toChangeTokenBalances(txHash, node, token, [
			{ account: recipient, amount: 99n },
			{ account: recipient, amount: 100n },
			{ account: recipient, amount: 101n },
		])

		expect(result.pass).toBe(false)
		expect(result.message()).toContain('(at indexes [0, 2])')
		expect(result.actual.map(({ amount }) => amount)).toEqual([100n, 100n, 100n])
	})

	it('rejects invalid token and account inputs before looking up the transaction', async () => {
		await expect(toChangeTokenBalance(unusedHash, node, badChecksum, sender, 0n)).rejects.toThrow(
			`Invalid token address: ${badChecksum}`,
		)
		await expect(toChangeTokenBalances(unusedHash, node, { address: badChecksum }, [])).rejects.toThrow(
			`Invalid token address: ${badChecksum}`,
		)
		await expect(toChangeTokenBalance(unusedHash, node, token, '0xinvalid', 0n)).rejects.toThrow(
			'Invalid address: 0xinvalid',
		)
		await expect(toChangeTokenBalance(unusedHash, node, token, sender, 1.5)).rejects.toThrow(RangeError)
	})

	it('rejects non-integer amounts in toChangeTokenBalances', async () => {
		const txHash = await transfer(recipient.address, 100n)

		await expect(toChangeTokenBalances(txHash, node, token, [{ account: sender, amount: 1.5 }])).rejects.toThrow(
			RangeError,
		)
		await expect(toChangeTokenBalances(txHash, node, token, [{ account: sender, amount: 'five' }])).rejects.toThrow(
			SyntaxError,
		)
	})

	it(
		'reports equal and opposite changes for generated transfers and starting balances',
		async () => {
			const balance = fc.bigInt({ min: 0n, max: 2n ** 128n })
			await fc.assert(
				fc.asyncProperty(
					fc.bigInt({ min: 1n, max: 2n ** 128n }),
					balance,
					balance,
					async (amount, remainder, recipientStart) => {
						const freshNode = createTevmNode()
						const freshToken = await deployToken(freshNode)
						await dealHandler(freshNode)({
							erc20: freshToken.address,
							account: sender.address,
							amount: amount + remainder,
						})
						if (recipientStart > 0n) {
							await dealHandler(freshNode)({
								erc20: freshToken.address,
								account: recipient.address,
								amount: recipientStart,
							})
						}
						const { txHash } = await contractHandler(freshNode)({
							...freshToken.write.transfer(recipient.address, amount),
							from: sender.address,
							addToBlockchain: true,
						})
						assert(txHash, 'transfer was not mined')

						const result = await toChangeTokenBalances(txHash, freshNode, freshToken, [
							{ account: sender.address, amount: -amount },
							{ account: recipient.address, amount },
							{ account: spender.address, amount: 0n },
						])
						expect(result.actual).toEqual(result.expected)
						expect(result.pass).toBe(true)
					},
				),
				{ seed: SEED, numRuns: 6 },
			)
		},
		PROPERTY_TIMEOUT,
	)
})
