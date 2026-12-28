import { parseAbi, toEventSelector } from 'viem'
import { describe, expect, it } from 'vitest'

// A transaction that rejects never emitted anything. toEmit must surface the
// transaction error instead of passing or failing on a later chained call.
describe('toEmit with a rejected transaction', () => {
	const contract = { abi: parseAbi(['event ValueSet(uint256 newValue)']) }
	const rejected = () => Promise.reject(new Error('tx failed: nonce too low'))

	it('fails with the transaction error', async () => {
		await expect(expect(rejected()).toEmit('ValueSet(uint256)')).rejects.toThrow('tx failed: nonce too low')
	})

	it('fails with the transaction error when negated', async () => {
		await expect(expect(rejected()).not.toEmit('ValueSet(uint256)')).rejects.toThrow('tx failed: nonce too low')
	})

	it('fails with the transaction error before a chained withEventArgs runs', async () => {
		await expect(expect(rejected()).toEmit(contract, 'ValueSet').withEventArgs(1n)).rejects.toThrow(
			'tx failed: nonce too low',
		)
	})

	it('matches an event without inputs against no arguments', async () => {
		const pausable = { abi: parseAbi(['event Paused()', 'event ValueSet(uint256 newValue)']) }
		const emitted = {
			logs: [{ address: `0x${'11'.repeat(20)}`, data: '0x', topics: [toEventSelector('Paused()')] }],
		} as never
		await expect(Promise.resolve(emitted)).toEmit(pausable, 'Paused').withEventArgs()
		await expect(Promise.resolve(emitted)).toEmit(pausable, 'Paused').withEventNamedArgs({})
		await expect(expect(Promise.resolve(emitted)).toEmit(pausable, 'Paused').withEventArgs(1n)).rejects.toThrow(
			'Expected event Paused to be emitted with the specified arguments',
		)
	})

	it('still passes for a resolved transaction carrying the event', async () => {
		await expect(Promise.resolve({ logs: [] })).not.toEmit('ValueSet(uint256)')
	})
})
