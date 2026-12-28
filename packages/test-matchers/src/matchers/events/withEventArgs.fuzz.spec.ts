import * as fc from 'fast-check'
import {
	type Abi,
	type AbiEvent,
	bytesToHex,
	encodeAbiParameters,
	encodeEventTopics,
	getAddress,
	type Log,
	parseAbi,
} from 'viem'
import { describe, expect, it } from 'vitest'
import { toEmit } from './toEmit.js'
import { withEventArgs } from './withEventArgs.js'

type Input = { type: string; indexed: boolean; value: unknown; other: unknown }

const account = fc.uint8Array({ minLength: 20, maxLength: 20 }).map((b) => getAddress(bytesToHex(b)))
const typed = (type: string, values: fc.Arbitrary<unknown>, indexed: fc.Arbitrary<boolean> = fc.boolean()) =>
	fc
		.record({ type: fc.constant(type), indexed, value: values, other: values })
		.filter(({ value, other }) => value !== other)

const input: fc.Arbitrary<Input> = fc.oneof(
	typed('uint256', fc.bigInt({ min: 0n, max: 2n ** 256n - 1n })),
	typed('address', account),
	typed('bool', fc.boolean()),
	// An indexed string is logged as its hash, so only the unindexed form can be decoded.
	typed('string', fc.string(), fc.constant(false)),
)
// The EVM allows three indexed arguments next to the event selector.
const inputs = fc.array(input, { maxLength: 5 }).filter((all) => all.filter(({ indexed }) => indexed).length <= 3)

const emit = (event: AbiEvent, values: readonly unknown[]): Log => {
	const unindexed = event.inputs.flatMap((param, i) => (param.indexed ? [] : [{ param, value: values[i] }]))
	return {
		address: `0x${'11'.repeat(20)}`,
		topics: encodeEventTopics({
			abi: [event],
			eventName: event.name,
			args: values.filter((_, i) => event.inputs[i]?.indexed),
		} as unknown as Parameters<typeof encodeEventTopics>[0]),
		data: encodeAbiParameters(
			unindexed.map(({ param }) => param),
			unindexed.map(({ value }) => value),
		),
	} as unknown as Log
}

const matches = async (abi: Abi, log: Log, eventName: string, args: readonly unknown[]) => {
	const { state } = await toEmit({ logs: [log] }, { abi }, eventName)
	const chainState = {
		chainedFrom: 'toEmit',
		previousPassed: true,
		previousValue: undefined,
		previousState: state,
		previousArgs: [],
	}
	return (withEventArgs as unknown as (...params: unknown[]) => { pass: boolean })(undefined, ...args, chainState).pass
}

describe('withEventArgs (property)', () => {
	it('matches exactly the emitted arguments in ABI order', async () => {
		await fc.assert(
			fc.asyncProperty(inputs, fc.boolean(), async (generated, named) => {
				const event: AbiEvent = {
					type: 'event',
					name: 'Generated',
					inputs: generated.map(({ type, indexed }, i) => ({ type, indexed, ...(named ? { name: `arg${i}` } : {}) })),
				}
				const values = generated.map(({ value }) => value)
				const log = emit(event, values)

				expect(await matches([event], log, event.name, values)).toBe(true)
				// Changing, dropping or adding one argument must fail.
				for (const [i, { other }] of generated.entries())
					expect(await matches([event], log, event.name, values.with(i, other))).toBe(false)
				if (values.length > 0) expect(await matches([event], log, event.name, values.slice(1))).toBe(false)
				expect(await matches([event], log, event.name, [...values, 0n])).toBe(false)
			}),
			{ numRuns: 300 },
		)
	})
})

describe('withEventArgs', () => {
	const to = `0x${'22'.repeat(20)}` as const

	it('uses ABI order when an indexed parameter follows an unindexed one', async () => {
		const abi = parseAbi(['event Paid(uint256 value, address indexed to)'])
		const logs = [emit(abi[0], [9n, to])]
		await expect({ logs }).toEmit({ abi }, 'Paid').withEventArgs(9n, to)
	})

	it('keeps the component names of a tuple', async () => {
		const abi = parseAbi([
			'struct Payment { uint256 amount; address payer; }',
			'event Settled(Payment payment, address indexed to)',
		])
		const payment = { amount: 9n, payer: to }
		const logs = [emit(abi[0], [payment, to])]
		await expect({ logs }).toEmit({ abi }, 'Settled').withEventArgs(payment, to)
	})

	it('accepts an event without parameters', async () => {
		const abi = parseAbi(['event Paused()'])
		await expect({ logs: [emit(abi[0], [])] })
			.toEmit({ abi }, 'Paused')
			.withEventArgs()
	})

	it('decodes each of two events that share a selector', async () => {
		const abi = parseAbi([
			'event Transfer(address indexed from, address indexed to, uint256 value)',
			'event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)',
		])
		for (const event of abi) expect(await matches(abi, emit(event, [to, to, 7n]), 'Transfer', [to, to, 7n])).toBe(true)
	})
})
