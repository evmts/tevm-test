import { type Address, encodeAbiParameters, encodeEventTopics, getAddress, type Hex, type Log, parseAbi } from 'viem'
import { describe, expect, it } from 'vitest'

const abi = parseAbi(['event Transfer(address indexed from, address indexed to, uint256 value)'])

const addressOf = (byte: string) => getAddress(`0x${byte.repeat(20)}`)
const tokenIn = { abi, address: addressOf('aa') }
const tokenOut = { abi, address: addressOf('bb') }
const uninvolvedToken = { abi, address: addressOf('cc') }
const trader = addressOf('d1')
const pool = addressOf('d2')
const feeCollector = addressOf('d3')

const transferLog = (token: { address: Address }, from: Address, to: Address, value: bigint) =>
	({
		// Nodes return lowercase addresses while contracts usually carry checksummed ones.
		address: token.address.toLowerCase() as Address,
		topics: encodeEventTopics({ abi, eventName: 'Transfer', args: { from, to } }) as [Hex, ...Hex[]],
		data: encodeAbiParameters([{ type: 'uint256' }], [value]),
	}) as Log

// A swap: one receipt with the same event from two tokens, twice from the first one.
const swap = {
	logs: [
		transferLog(tokenIn, trader, feeCollector, 3n),
		transferLog(tokenIn, trader, pool, 1000n),
		transferLog(tokenOut, pool, trader, 500n),
	],
}

describe('toEmit with several logs of the same event', () => {
	it('matches a Transfer selector but never treats empty hex as a wildcard', async () => {
		await expect(swap).toEmit('0xddf252ad')
		await expect(swap).not.toEmit('0x')
		await expect(expect(swap).toEmit('0x')).rejects.toThrow('Expected event 0x to be emitted')
	})

	it('only counts logs emitted by the given contract', async () => {
		await expect(swap).toEmit(tokenIn, 'Transfer')
		await expect(swap).toEmit(tokenOut, 'Transfer')
		await expect(swap).not.toEmit(uninvolvedToken, 'Transfer')
		await expect(expect(swap).toEmit(uninvolvedToken, 'Transfer')).rejects.toThrow(
			'Expected event Transfer to be emitted',
		)
	})

	it('matches arguments against any log of the contract, not just the first', async () => {
		await expect(swap).toEmit(tokenIn, 'Transfer').withEventArgs(trader, feeCollector, 3n)
		await expect(swap).toEmit(tokenIn, 'Transfer').withEventArgs(trader, pool, 1000n)
		await expect(swap).toEmit(tokenIn, 'Transfer').withEventNamedArgs({ to: pool, value: 1000n })
	})

	it('does not accept arguments that another contract emitted', async () => {
		await expect(expect(swap).toEmit(tokenIn, 'Transfer').withEventArgs(pool, trader, 500n)).rejects.toThrow(
			'Expected event Transfer to be emitted with the specified arguments',
		)
		await expect(expect(swap).toEmit(tokenIn, 'Transfer').withEventNamedArgs({ value: 500n })).rejects.toThrow(
			'Expected event Transfer to be emitted with the specified named arguments',
		)
		await expect(swap).toEmit({ abi }, 'Transfer').withEventArgs(pool, trader, 500n)
	})

	it('requires a single log to satisfy all named arguments', async () => {
		await expect(
			expect(swap).toEmit(tokenIn, 'Transfer').withEventNamedArgs({ to: feeCollector, value: 1000n }),
		).rejects.toThrow('Expected event Transfer to be emitted with the specified named arguments')
	})
})
