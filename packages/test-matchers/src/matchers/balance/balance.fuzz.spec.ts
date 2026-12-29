import {
	callHandler,
	contractHandler,
	dealHandler,
	deployHandler,
	getBalanceHandler,
	setAccountHandler,
} from '@tevm/actions'
import { ERC20 } from '@tevm/contract'
import { createTevmNode, type TevmNode } from '@tevm/node'
import { PREFUNDED_ACCOUNTS } from '@tevm/utils'
import * as fc from 'fast-check'
import type { Address, Hex } from 'viem'
import { describe, expect, it } from 'vitest'

// Oracle tests: the change a matcher reports must equal the balance read after the transaction minus the balance read
// before it. Each run executes a real transaction on a fresh node.
const sender = PREFUNDED_ACCOUNTS[1]
const recipient = PREFUNDED_ACCOUNTS[2]

const tokenBalance = async (node: TevmNode, token: Address, account: Address) => {
	const { data } = await contractHandler(node)(ERC20.withAddress(token).read.balanceOf(account))
	if (data === undefined) throw new Error('balanceOf returned no data')
	return data
}

describe('token balance matchers (property)', () => {
	it('agree with balanceOf, including empty and emptied holders', async () => {
		const balance = fc.oneof(fc.constant(0n), fc.bigInt({ min: 0n, max: 2n ** 128n }))
		const scenario = fc.record({
			senderBalance: balance,
			recipientBalance: balance,
			// Share of the sender balance to transfer, so both 0 and the full balance are common.
			percent: fc.oneof(fc.constantFrom(0n, 100n), fc.bigInt({ min: 0n, max: 100n })),
		})

		await fc.assert(
			fc.asyncProperty(scenario, async ({ senderBalance, recipientBalance, percent }) => {
				const node = createTevmNode()
				const { createdAddress: token } = await deployHandler(node)({
					...ERC20.deploy('TestToken', 'TST'),
					addToBlockchain: true,
				})
				if (!token) throw new Error('ERC20 contract address is undefined')
				for (const [account, amount] of [
					[sender.address, senderBalance],
					[recipient.address, recipientBalance],
				] as const) {
					if (amount > 0n) await dealHandler(node)({ erc20: token, account, amount })
				}

				const before = [
					await tokenBalance(node, token, sender.address),
					await tokenBalance(node, token, recipient.address),
				] as const
				const { txHash } = await contractHandler(node)({
					...ERC20.withAddress(token).write.transfer(recipient.address, (senderBalance * percent) / 100n),
					from: sender.address,
					addToBlockchain: true,
				})
				const senderChange = (await tokenBalance(node, token, sender.address)) - before[0]
				const recipientChange = (await tokenBalance(node, token, recipient.address)) - before[1]

				await expect(txHash).toChangeTokenBalance(node, token, recipient, recipientChange)
				await expect(txHash).toChangeTokenBalances(node, token, [
					{ account: sender, amount: senderChange },
					{ account: recipient, amount: recipientChange },
				])
				await expect(txHash).not.toChangeTokenBalance(node, token, recipient, recipientChange + 1n)
			}),
			{
				numRuns: 25,
				examples: [
					[{ senderBalance: 1000n, recipientBalance: 0n, percent: 10n }],
					[{ senderBalance: 1000n, recipientBalance: 0n, percent: 100n }],
				],
			},
		)
	})
})

describe('ETH balance matchers (property)', () => {
	const contract: Address = `0x${'c0'.repeat(20)}`
	const code: Record<'untouched' | 'storageOnly' | 'drain', Hex> = {
		// STOP
		untouched: '0x00',
		// SSTORE(0, 1)
		storageOnly: '0x600160005500',
		// CALL(gas, recipient, SELFBALANCE, 0, 0, 0, 0)
		drain: `0x60006000600060004773${recipient.address.slice(2)}5af100`,
	}

	it('agree with eth_getBalance when a call changes ETH, only storage, or nothing', async () => {
		const amount = fc.oneof(fc.constant(0n), fc.bigInt({ min: 0n, max: 10n ** 18n }))
		const scenario = fc.record({
			kind: fc.constantFrom('untouched' as const, 'storageOnly' as const, 'drain' as const),
			balance: amount,
			value: amount,
		})

		await fc.assert(
			fc.asyncProperty(scenario, async ({ kind, balance, value }) => {
				const node = createTevmNode()
				await setAccountHandler(node)({ address: contract, balance, nonce: 1n, deployedBytecode: code[kind] })

				const { txHash } = await callHandler(node)({ to: contract, from: sender.address, value, addToBlockchain: true })
				const change = (await getBalanceHandler(node)({ address: contract })) - balance

				await expect(txHash).toChangeBalance(node, contract, change)
				await expect(txHash).not.toChangeBalance(node, contract, change + 1n)
			}),
			{
				numRuns: 50,
				examples: [
					[{ kind: 'untouched', balance: 777n, value: 0n }],
					[{ kind: 'storageOnly', balance: 777n, value: 0n }],
					[{ kind: 'drain', balance: 777n, value: 0n }],
				],
			},
		)
	})
})
