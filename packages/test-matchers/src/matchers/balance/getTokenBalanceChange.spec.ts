import { contractHandler, dealHandler, deployHandler, setAccountHandler } from '@tevm/actions'
import { ERC20 } from '@tevm/contract'
import { createTevmNode, type TevmNode } from '@tevm/node'
import { PREFUNDED_ACCOUNTS } from '@tevm/utils'
import type { Address, Hex } from 'viem'
import { assert, beforeEach, describe, expect, it } from 'vitest'

const sender = PREFUNDED_ACCOUNTS[1].address
const recipient = PREFUNDED_ACCOUNTS[2].address
const bystander = PREFUNDED_ACCOUNTS[3].address

// The matchers find an account's balance slot by overwriting traced slots on the caller's node and
// re-reading balanceOf. The token's own balanceOf, read outside the matcher, is the oracle here.
describe('token balance slot discovery', () => {
	let node: TevmNode
	let token: ReturnType<typeof ERC20.withAddress>

	const deal = (account: Address, amount: bigint) => dealHandler(node)({ erc20: token.address, account, amount })

	const balanceOf = async (account: Address) => {
		const { data } = await contractHandler(node)(token.read.balanceOf(account))
		assert(data !== undefined, 'balanceOf returned no data')
		return data
	}

	const transfer = async (amount: bigint, from: Address = sender, to: Address = recipient): Promise<Hex> => {
		const { txHash } = await contractHandler(node)({
			...token.write.transfer(to, amount),
			from,
			addToBlockchain: true,
		})
		assert(txHash, 'transfer was not mined')
		return txHash
	}

	beforeEach(async () => {
		node = createTevmNode()
		const { createdAddress } = await deployHandler(node)({ ...ERC20.deploy('Token', 'TKN'), addToBlockchain: true })
		assert(createdAddress, 'token was not deployed')
		token = ERC20.withAddress(createdAddress)
	})

	it('attributes changes to the right accounts when their final balances are equal', async () => {
		await deal(sender, 1000n)
		await deal(recipient, 200n)
		await deal(bystander, 600n)

		const txHash = await transfer(400n)

		// Every slot now holds 600, so the stored value alone cannot identify the owner.
		expect(await Promise.all([sender, recipient, bystander].map(balanceOf))).toEqual([600n, 600n, 600n])

		await expect(txHash).toChangeTokenBalance(node, token, sender, -400n)
		await expect(txHash).toChangeTokenBalance(node, token, recipient, 400n)
		await expect(txHash).toChangeTokenBalance(node, token, bystander, 0n)
		await expect(txHash).toChangeTokenBalances(node, token, [
			{ account: sender, amount: -400n },
			{ account: recipient, amount: 400n },
			{ account: bystander, amount: 0n },
		])
	})

	it.each([
		{ name: 'a partial transfer', amount: 400n, senderAfter: 600n, recipientAfter: 650n },
		{ name: 'a transfer of the whole balance', amount: 1000n, senderAfter: 0n, recipientAfter: 1250n },
	])('leaves the balances on the node untouched after $name', async ({ amount, senderAfter, recipientAfter }) => {
		await deal(sender, 1000n)
		await deal(recipient, 250n)
		const txHash = await transfer(amount)

		await expect(txHash).toChangeTokenBalances(node, token, [
			{ account: sender, amount: -amount },
			{ account: recipient, amount },
		])
		// A failing assertion probes the same slots and must restore them as well.
		await expect(expect(txHash).toChangeTokenBalance(node, token, recipient, amount + 1n)).rejects.toThrow(
			`Expected account ${recipient} to change token balance by ${amount + 1n}`,
		)

		expect(await balanceOf(sender)).toBe(senderAfter)
		expect(await balanceOf(recipient)).toBe(recipientAfter)

		// Later transactions in the same test must build on the real balances.
		const refund = await transfer(recipientAfter - 1n, recipient, sender)
		await expect(refund).toChangeTokenBalance(node, token, recipient, 1n - recipientAfter)
		expect(await balanceOf(recipient)).toBe(1n)
		expect(await balanceOf(sender)).toBe(senderAfter + recipientAfter - 1n)
	})

	it('finds balances that a token facade keeps in a separate ledger contract', async () => {
		await deal(sender, 1000n)
		await deal(recipient, 250n)

		// Forwards calldata to the ledger with STATICCALL and returns its answer; it has no storage of its own.
		const facade = '0x00000000000000000000000000000000000facad' as const
		await setAccountHandler(node)({
			address: facade,
			deployedBytecode: `0x365f5f375f5f365f73${token.address.slice(2)}5afa503d5f5f3e3d5ff3`,
		})
		const { data } = await contractHandler(node)(ERC20.withAddress(facade).read.balanceOf(sender))
		expect(data).toBe(1000n)

		const txHash = await transfer(400n)

		await expect(txHash).toChangeTokenBalances(node, facade, [
			{ account: sender, amount: -400n },
			{ account: recipient, amount: 400n },
		])
	})
})
