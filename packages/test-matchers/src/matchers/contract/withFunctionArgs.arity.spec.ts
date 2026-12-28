import { encodeAbiParameters, parseAbi, toFunctionSelector } from 'viem'
import { describe, expect, it } from 'vitest'
import type { MatcherResult } from '../../chainable/types.js'
import { withFunctionArgs } from './withFunctionArgs.js'

const recipient = `0x${'00'.repeat(19)}01` as const
const [abiFunction] = parseAbi(['function transfer(address to, uint256 value)'])
const selector = toFunctionSelector(abiFunction)

// Short argument lists are type errors, so call the matcher without its types to check the runtime behavior.
const match = (...args: unknown[]) =>
	(withFunctionArgs as unknown as (received: unknown, ...args: unknown[]) => MatcherResult)(undefined, ...args, {
		chainedFrom: 'toCallContractFunction',
		previousPassed: true,
		previousValue: undefined,
		previousArgs: [],
		previousState: {
			abiFunction,
			selector,
			calldataMap: new Map([[selector, [encodeAbiParameters(abiFunction.inputs, [recipient, 100n])]]]),
		},
	})

describe('withFunctionArgs argument count', () => {
	it('accepts the complete argument list', () => {
		expect(match(recipient, 100n).pass).toBe(true)
	})

	it('rejects missing and extra arguments', () => {
		expect(match().pass).toBe(false)
		expect(match(recipient).pass).toBe(false)
		expect(match(recipient, 100n, 1n).pass).toBe(false)
	})
})
