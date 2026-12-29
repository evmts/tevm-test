import { AccountNotFoundError } from '@tevm/errors'
import { createTevmNode } from '@tevm/node'
import * as fc from 'fast-check'
import { type Hex, numberToHex } from 'viem'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { toBeInitializedAccount, toHaveState, toHaveStorageAt } from './index.js'

// Supply the account at the action boundary so failures, sparse storage and
// exact field representations can be exercised without a network or VM.
const read = vi.hoisted(() => {
	// The global setup file imports the matchers before test mocks are registered.
	vi.resetModules()
	return vi.fn()
})
vi.mock('@tevm/actions', async (original) => ({
	...(await original<typeof import('@tevm/actions')>()),
	getAccountHandler: () => read,
}))

const node = createTevmNode()
const address = '0x1111111111111111111111111111111111111111'
const slot0 = numberToHex(0, { size: 32 })
const slot1 = numberToHex(1, { size: 32 })
const absent = numberToHex(2, { size: 32 })
const first = { slot: slot0, value: '0x03' } as const
const second = { slot: slot1, value: '0xfa' } as const
const account = {
	address,
	balance: 0n,
	nonce: 7n,
	deployedBytecode: '0x60ff',
	storage: { [slot0]: first.value, [slot1]: second.value },
}

beforeEach(() => {
	read.mockReset().mockResolvedValue(account)
})

describe('account reads', () => {
	it('rejects invalid addresses before scheduling any account read', async () => {
		await expect(toBeInitializedAccount('0x01', node)).rejects.toThrow('Invalid address: 0x01')
		await expect(toHaveState({ address: '0x01' }, node, {})).rejects.toThrow('Invalid address: 0x01')
		await expect(toHaveStorageAt('0x01', node, first)).rejects.toThrow('Invalid address: 0x01')
		expect(read).not.toHaveBeenCalled()
	})
	it('requests just the account for an initialization check', async () => {
		const result = await toBeInitializedAccount({ address }, node)
		expect(read).toHaveBeenCalledExactlyOnceWith({ address })
		expect(result.pass).toBe(true)
		expect(result.actual).toBe(account)
		expect(result.message()).toContain('not to be initialized')
	})
	it('reports an absent account as a failed initialization assertion', async () => {
		read.mockResolvedValueOnce({ errors: [new AccountNotFoundError('missing')] })
		const result = await toBeInitializedAccount(address, node)
		expect(result.pass).toBe(false)
		expect(result.message()).toContain(address)
		expect(result.message()).toContain('missing')
	})
	it('throws the first reader failure with its cause even if the message suggests a missing account', async () => {
		const failure = new Error(`account ${address} not found`)
		read.mockResolvedValueOnce({ errors: [failure, new Error('later')] })
		await expect(toBeInitializedAccount(address, node)).rejects.toMatchObject({
			message: failure.message,
			cause: failure,
		})
	})
	it('rejects mixed errors even if the first error indicates an absent account', async () => {
		const failure = new Error('backend unavailable')
		read.mockResolvedValueOnce({ errors: [new AccountNotFoundError('missing'), failure] })
		await expect(toBeInitializedAccount(address, node)).rejects.toMatchObject({ cause: failure })
	})
	it('propagates rejected account reads without converting them into negative assertions', async () => {
		const failure = new Error('backend unavailable')
		read.mockRejectedValue(failure)
		await expect(toBeInitializedAccount(address, node)).rejects.toBe(failure)
		await expect(toHaveState(address, node, {})).rejects.toBe(failure)
		await expect(toHaveStorageAt(address, node, first)).rejects.toBe(failure)
	})
	it('reports the backend error before comparing any state or slots', async () => {
		read.mockResolvedValue({ ...account, errors: [new Error('stale state')] })
		await expect(toHaveState(address, node, { nonce: 7n })).rejects.toThrow('stale state')
		await expect(toHaveStorageAt(address, node, first)).rejects.toThrow('stale state')
	})
	it('falls back to a retrieval diagnostic if the error list is empty', async () => {
		read.mockResolvedValue({ errors: [] })
		await expect(toBeInitializedAccount(address, node)).rejects.toThrow('Could not retrieve account')
		await expect(toHaveState(address, node, {})).rejects.toThrow('Could not retrieve account')
		await expect(toHaveStorageAt(address, node, [])).rejects.toThrow('Could not retrieve account')
	})
})

describe('partial state comparisons', () => {
	it('compares scalar fields and storage from one consistent read', async () => {
		const result = await toHaveState({ address }, node, { balance: 0n, nonce: 7n, storage: { [slot0]: first.value } })
		expect(read).toHaveBeenCalledExactlyOnceWith({ address, returnStorage: true })
		expect(result.pass).toBe(true)
		expect(result.message()).toContain('not to have state')
	})
	it('leaves unrequested fields out of a failing diff', async () => {
		const result = await toHaveState(address, node, { nonce: 5n })
		expect(result.actual).toStrictEqual({ nonce: 7n })
		expect(result.expected).toStrictEqual({ nonce: 5n })
	})
	it('preserves a zero observed balance in the diff', async () => {
		const result = await toHaveState(address, node, { balance: 1n })
		expect(result.pass).toBe(false)
		expect(result.actual).toStrictEqual({ balance: 0n })
	})
	it('distinguishes an omitted nonce from an explicit zero nonce', async () => {
		expect((await toHaveState(address, node, {})).pass).toBe(true)
		expect((await toHaveState(address, node, { nonce: 0n })).pass).toBe(false)
	})
	it('compares deployed bytecode using the exact representation', async () => {
		expect((await toHaveState(address, node, { deployedBytecode: '0x60ff' })).pass).toBe(true)
		expect((await toHaveState(address, node, { deployedBytecode: '0x60FF' })).pass).toBe(false)
	})
	it('lists only mismatched scalar fields while keeping matching fields in the diff', async () => {
		const result = await toHaveState(address, node, { nonce: 9n, balance: 0n, deployedBytecode: '0x' })
		expect(result.message()).toMatch(/keys: nonce, deployedBytecode$/)
		expect(result.actual).toStrictEqual({ nonce: 7n, balance: 0n, deployedBytecode: '0x60ff' })
	})
	it('lists storage only once when multiple slots and a scalar differ', async () => {
		const result = await toHaveState(address, node, { storage: { [slot1]: '0x01', [slot0]: '0x02' }, balance: 2n })
		expect(result.message()).toMatch(/keys: balance, storage$/)
	})
	it('returns exactly the requested slots, including missing entries', async () => {
		const result = await toHaveState(address, node, { storage: { [slot1]: second.value, [absent]: '0x00' } })
		expect(result.actual).toStrictEqual({ storage: { [slot1]: second.value, [absent]: undefined } })
	})
	it('permits an empty storage subset when the reader omitted storage', async () => {
		read.mockResolvedValueOnce({ balance: 0n })
		expect((await toHaveState(address, node, { storage: {} })).pass).toBe(true)
	})
	it('never attaches diff objects to successful state results', async () => {
		const result = await toHaveState(address, node, { storage: { [slot1]: second.value } })
		expect(result.actual).toBeUndefined()
		expect(result.expected).toBeUndefined()
	})
})

describe('slot comparisons', () => {
	it('requests storage once for a multi-slot comparison using an account object', async () => {
		const result = await toHaveStorageAt({ address }, node, [second, first])
		expect(read).toHaveBeenCalledExactlyOnceWith({ address, returnStorage: true })
		expect(result.pass).toBe(true)
		expect(result.message()).toContain('not to have storage')
	})
	it('normalizes a single mismatched slot to an array in the diff', async () => {
		const expected = { slot: slot0, value: '0x09' } as const
		const result = await toHaveStorageAt(address, node, expected)
		expect(result.actual).toStrictEqual([first])
		expect(result.expected).toStrictEqual([expected])
	})
	it('does not treat absent storage as an explicit zero slot', async () => {
		read.mockResolvedValueOnce({ nonce: 7n })
		const result = await toHaveStorageAt(address, node, { slot: slot1, value: '0x00' })
		expect(result.pass).toBe(false)
		expect(result.actual).toStrictEqual([{ slot: slot1, value: undefined }])
	})
	it('does not silently left-pad a short slot key', async () => {
		const result = await toHaveStorageAt(address, node, { slot: '0x00', value: first.value })
		expect(result.pass).toBe(false)
		expect(result.message()).toMatch(/slots: 0x00$/)
	})
	it('compares value widths without coercing through a number', async () => {
		expect((await toHaveStorageAt(address, node, { slot: slot0, value: '0x0003' })).pass).toBe(false)
	})
	it('keeps matching slots in both arrays but omits them from the failure message', async () => {
		const wanted = [second, { slot: slot0, value: '0x01' as Hex }]
		const result = await toHaveStorageAt(address, node, wanted)
		expect(result.actual).toStrictEqual([second, first])
		expect(result.expected).toStrictEqual(wanted)
		expect(result.message()).not.toContain(slot1)
	})
	it('reports multiple mismatches in request order', async () => {
		const result = await toHaveStorageAt(address, node, [
			{ slot: slot1, value: '0x01' },
			{ slot: slot0, value: '0x02' },
		])
		expect(result.message().endsWith(`${slot1}, ${slot0}`)).toBe(true)
	})
	it('checks repeated slots independently instead of overwriting the first expectation', async () => {
		const result = await toHaveStorageAt(address, node, [{ slot: slot0, value: '0x04' }, first])
		expect(result.pass).toBe(false)
		expect(result.actual).toStrictEqual([first, first])
	})
	it('accepts an empty collection without a diff', async () => {
		const result = await toHaveStorageAt(address, node, [])
		expect(result.pass).toBe(true)
		expect(result.actual).toBeUndefined()
		expect(result.expected).toBeUndefined()
	})
	it('keeps diagnostics stable across later reads of the same slot', async () => {
		const earlier = await toHaveStorageAt(address, node, { slot: slot0, value: '0x07' })
		read.mockResolvedValueOnce({ storage: { [slot0]: '0x07' } })
		expect((await toHaveStorageAt(address, node, { slot: slot0, value: '0x07' })).pass).toBe(true)
		expect(earlier.actual).toStrictEqual([first])
	})
	it('projects only slot and value from expectations with extra metadata', async () => {
		const wanted = { slot: slot1, value: '0x09', label: 'counter' } as const
		const result = await toHaveStorageAt(address, node, wanted)
		expect(result.expected).toStrictEqual([{ slot: slot1, value: '0x09' }])
	})
	it('agrees with partial state comparison for generated storage subsets', async () => {
		await fc.assert(
			fc.asyncProperty(fc.uniqueArray(fc.nat(65535), { maxLength: 12 }), fc.boolean(), async (keys, change) => {
				const entries = keys.map((k) => ({ slot: numberToHex(k, { size: 32 }), value: numberToHex(k) }))
				const storage = Object.fromEntries(entries.map(({ slot, value }) => [slot, value]))
				read.mockResolvedValue({ storage })
				if (change && entries[0]) entries[0].value = numberToHex(keys.length + 65536)
				const expected = Object.fromEntries(entries.map(({ slot, value }) => [slot, value]))
				const pass = !change || !keys.length
				expect((await toHaveState(address, node, { storage: expected })).pass).toBe(pass)
				expect((await toHaveStorageAt(address, node, entries)).pass).toBe(pass)
			}),
			{ numRuns: 150, seed: 4455 },
		)
	})
})
