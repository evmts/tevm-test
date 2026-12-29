import { type Hex, type Log, pad, parseAbi, toEventSelector, toHex } from 'viem'
import { describe, expect, it } from 'vitest'

const account = `0x${'00'.repeat(19)}01` as const
const contract = {
	abi: parseAbi([
		'event Paid(uint256 amount, address indexed to)',
		'event Moved(uint256 amount, uint256 indexed id)',
		'event Paused()',
		'event Changed(uint256 value)',
		'event Changed(address value)',
	]),
}

const receipt = (signature: string, indexed: Hex[] = [], data: Hex = '0x') => ({
	logs: [{ address: account, topics: [toEventSelector(signature), ...indexed], data } as Log],
})
const uint = (value: bigint) => toHex(value, { size: 32 })

// Wrong argument lists are type errors, so drop the types to check the runtime behavior.
const untyped = (assertion: unknown) =>
	assertion as Record<'withEventArgs' | 'withEventNamedArgs', (...args: unknown[]) => Promise<void>>

describe('event arguments', () => {
	it('compares positional arguments in ABI order when an indexed input comes last', async () => {
		const paid = receipt('Paid(uint256,address)', [pad(account)], uint(5n))
		const moved = receipt('Moved(uint256,uint256)', [uint(7n)], uint(5n))

		await expect(paid).toEmit(contract, 'Paid').withEventArgs(5n, account)
		await expect(moved).toEmit(contract, 'Moved').withEventArgs(5n, 7n)
		await expect(expect(moved).toEmit(contract, 'Moved').withEventArgs(7n, 5n)).rejects.toThrow(
			'Expected event Moved to be emitted with the specified arguments',
		)
	})

	it('handles events without inputs', async () => {
		const paused = receipt('Paused()')

		await expect(paused).toEmit(contract, 'Paused').withEventArgs()
		await expect(untyped(expect(paused).toEmit(contract, 'Paused')).withEventArgs(1n)).rejects.toThrow(
			'Expected event Paused to be emitted with the specified arguments',
		)
		await expect(untyped(expect(paused).toEmit(contract, 'Paused')).withEventNamedArgs({ account })).rejects.toThrow(
			'Expected event Paused to be emitted with the specified named arguments',
		)
	})

	it('matches any overload of the event name', async () => {
		const changed = receipt('Changed(address)', [], pad(account))

		await untyped(expect(changed).toEmit(contract, 'Changed')).withEventArgs(account)
		await expect(expect(changed).not.toEmit(contract, 'Changed')).rejects.toThrow(
			'Expected event Changed not to be emitted',
		)
	})
})
