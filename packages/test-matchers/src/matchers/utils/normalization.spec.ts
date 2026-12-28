import * as fc from 'fast-check'
import { bytesToHex, getAddress } from 'viem'
import { describe, expect, it } from 'vitest'
import { deepEqual } from './deepEqual.js'
import { toBeAddress } from './toBeAddress.js'
import { toBeHex } from './toBeHex.js'
import { toEqualAddress } from './toEqualAddress.js'
import { toEqualHex } from './toEqualHex.js'

const runs = { seed: 235792, numRuns: 200 }

const CHECKSUMMED = '0xa5cc3c03994DB5b0d9A5eEdD10CabaB0813678AC'
const LOWERCASE = '0xa5cc3c03994db5b0d9a5eedd10cabab0813678ac'
const UPPERCASE = '0xA5CC3C03994DB5B0D9A5EEDD10CABAB0813678AC'
const OTHER = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed'
const OTHER_LOWERCASE = '0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed'

const bytes20 = fc.uint8Array({ minLength: 20, maxLength: 20 })
const hexDigits = fc.string({ unit: fc.constantFrom(...'0123456789abcdefABCDEF'), maxLength: 64 })
// A tiny alphabet makes equal pairs, zero padding and case-only differences common.
const collidingHex = fc
	.string({ unit: fc.constantFrom('0', '1', 'a', 'A'), maxLength: 4 })
	.map((digits) => `0x${digits}`)

const toggleCase = (char: string) => (char === char.toLowerCase() ? char.toUpperCase() : char.toLowerCase())

const captureError = (assertion: () => void): unknown => {
	try {
		assertion()
	} catch (error) {
		return error
	}
	throw new Error('Expected the assertion to fail, but it passed')
}

describe('toBeAddress edge cases', () => {
	it.each<[string, string]>([
		['leading whitespace', ` ${CHECKSUMMED}`],
		['trailing whitespace', `${CHECKSUMMED} `],
		['trailing newline', `${CHECKSUMMED}\n`],
		['uppercase 0X prefix', `0X${CHECKSUMMED.slice(2)}`],
		['duplicated prefix', `0x${CHECKSUMMED}`],
		['full-width digit', `${CHECKSUMMED.slice(0, -1)}\uff11`],
		['32-byte left-padded address', `0x${'00'.repeat(12)}${LOWERCASE.slice(2)}`],
		['empty string', ''],
	])('rejects an address with %s in both modes', (_label, value) => {
		expect(toBeAddress(value).pass).toBe(false)
		expect(toBeAddress(value, { strict: false }).pass).toBe(false)
	})

	it('rejects an object that merely stringifies to an address', () => {
		expect(toBeAddress({ toString: () => CHECKSUMMED }).pass).toBe(false)
	})

	it('treats empty options as strict', () => {
		const result = toBeAddress(UPPERCASE, {})
		expect(result.pass).toBe(false)
		expect(result.message()).toBe(`Expected ${UPPERCASE} to be a valid Ethereum address (checksummed)`)
	})

	it('describes the negated failure according to the mode', () => {
		expect(toBeAddress(CHECKSUMMED).message()).toBe(
			`Expected ${CHECKSUMMED} not to be a valid Ethereum address (checksummed)`,
		)
		expect(toBeAddress(UPPERCASE, { strict: false }).message()).toBe(
			`Expected ${UPPERCASE} not to be a valid Ethereum address`,
		)
	})

	it('reports the received value without normalizing it', () => {
		const received = { address: CHECKSUMMED }
		expect(toBeAddress(received).actual).toBe(received)
		expect(toBeAddress(UPPERCASE, { strict: false }).actual).toBe(UPPERCASE)
	})

	it('detects any single-letter casing error in a checksummed address', async () => {
		await fc.assert(
			fc.property(bytes20, fc.nat({ max: 39 }), (bytes, selector) => {
				const address = getAddress(bytesToHex(bytes))
				const letters = [...address].flatMap((char, index) => (index > 1 && /[a-f]/i.test(char) ? [index] : []))
				const target = letters[selector % Math.max(letters.length, 1)]
				const mutated = [...address].map((char, index) => (index === target ? toggleCase(char) : char)).join('')
				fc.pre(mutated !== address)
				// All-lowercase input carries no checksum information, so it is out of scope here.
				fc.pre(mutated !== mutated.toLowerCase())

				expect(toBeAddress(mutated).pass).toBe(false)
				expect(toBeAddress(mutated, { strict: false }).pass).toBe(true)
			}),
			runs,
		)
	})
})

describe('toBeHex edge cases', () => {
	it.each<[string, unknown, string]>([
		['number', 123, 'number'],
		['bigint', 1n, 'bigint'],
		['boolean', true, 'boolean'],
		['undefined', undefined, 'undefined'],
		['null', null, 'object'],
		['symbol', Symbol('hex'), 'symbol'],
		['function', () => '0x12', 'function'],
		['object that stringifies to hex', { toString: () => '0x12' }, 'object'],
	])('names the received type for a %s', (_label, value, type) => {
		const result = toBeHex(value)
		expect(result.pass).toBe(false)
		expect(result.message()).toBe(`Expected ${type} to be a hex string`)
		expect(result.actual).toBe(value)
	})

	it('rejects the empty string even when non-strict', () => {
		expect(toBeHex('').pass).toBe(false)
		expect(toBeHex('', { strict: false }).pass).toBe(false)
	})

	it('rejects a trailing newline in strict mode', () => {
		expect(toBeHex('0x12\n').pass).toBe(false)
	})

	it('enforces an expected size of zero', () => {
		const result = toBeHex('0x12', { size: 0 })
		expect(result.pass).toBe(false)
		expect(result.message()).toBe('Expected 0x12 to have 0 bytes, but got 1 bytes')
	})

	it('reports zero bytes for empty hex when a size is required', () => {
		expect(toBeHex('0x', { size: 1 }).message()).toBe('Expected 0x to have 1 bytes, but got 0 bytes')
	})

	it('reports a missing prefix before a size mismatch', () => {
		expect(toBeHex('1234', { size: 32 }).message()).toBe('Expected 1234 to start with "0x"')
	})

	it('reports invalid characters before a size mismatch in strict mode only', () => {
		expect(toBeHex('0x123G', { size: 3 }).message()).toBe(
			'Expected 0x123G to contain only hex characters (0-9, a-f, A-F) after "0x"',
		)
		expect(toBeHex('0x123G', { size: 3, strict: false }).message()).toBe(
			'Expected 0x123G to have 3 bytes, but got 2 bytes',
		)
	})

	it('locates an invalid character at any position in strict mode', async () => {
		const nonHexChar = fc
			.string({ unit: 'grapheme-ascii', minLength: 1, maxLength: 1 })
			.filter((char) => !/[0-9a-fA-F]/.test(char))
		await fc.assert(
			fc.property(hexDigits, nonHexChar, fc.nat({ max: 64 }), (digits, char, position) => {
				const at = position % (digits.length + 1)
				const value = `0x${digits.slice(0, at)}${char}${digits.slice(at)}`

				const strict = toBeHex(value)
				expect(strict.pass).toBe(false)
				expect(strict.message()).toBe(`Expected ${value} to contain only hex characters (0-9, a-f, A-F) after "0x"`)
				expect(toBeHex(value, { strict: false }).pass).toBe(true)
			}),
			runs,
		)
	})

	it('never rounds an odd number of digits to a whole byte size', async () => {
		await fc.assert(
			fc.property(
				hexDigits.filter((digits) => digits.length % 2 === 1),
				(digits) => {
					const value = `0x${digits}`
					expect(toBeHex(value).pass).toBe(true)
					expect(toBeHex(value, { size: Math.floor(digits.length / 2) }).pass).toBe(false)
					expect(toBeHex(value, { size: Math.ceil(digits.length / 2) }).pass).toBe(false)
				},
			),
			runs,
		)
	})
})

describe('toEqualAddress edge cases', () => {
	it.each<[string, unknown, unknown, string]>([
		['a numeric received value', 123, CHECKSUMMED, 'Expected 123 to be a string, but got number'],
		['a null received value', null, CHECKSUMMED, 'Expected null to be a string, but got object'],
		['an undefined expected value', CHECKSUMMED, undefined, 'Expected undefined to be a string, but got undefined'],
		['a bigint expected value', CHECKSUMMED, 5n, 'Expected 5 to be a string, but got bigint'],
		['an invalid expected address', CHECKSUMMED, '0x123', 'Expected 0x123 to be a valid address'],
		['the received value first when neither is a string', 1, 2, 'Expected 1 to be a string, but got number'],
		['the received value first when neither is an address', '0x1', '0x2', 'Expected 0x1 to be a valid address'],
		['a wrong type before an invalid address', '0x1', 2, 'Expected 2 to be a string, but got number'],
	])('reports %s', (_label, received, expected, message) => {
		const result = toEqualAddress(received, expected)
		expect(result.pass).toBe(false)
		expect(result.message()).toBe(message)
		expect(result.actual).toBe(received)
		expect(result.expected).toBe(expected)
	})

	it('checksums both sides of the diff when both addresses are valid', () => {
		const result = toEqualAddress(LOWERCASE, OTHER_LOWERCASE)
		expect(result.pass).toBe(false)
		expect(result.actual).toBe(CHECKSUMMED)
		expect(result.expected).toBe(OTHER)
	})

	it('keeps both raw values when only one address is valid', () => {
		const result = toEqualAddress(LOWERCASE, 'nope')
		expect(result.actual).toBe(LOWERCASE)
		expect(result.expected).toBe('nope')
	})

	it('does not consider identical invalid values equal', () => {
		for (const value of ['', '0x', '0x123', 'nope', undefined, null]) {
			expect(toEqualAddress(value, value).pass).toBe(false)
		}
	})

	it('does not unwrap an address padded to 32 bytes', () => {
		const padded = `0x${'00'.repeat(12)}${LOWERCASE.slice(2)}`
		expect(toEqualAddress(padded, LOWERCASE).pass).toBe(false)
		expect(toEqualAddress(LOWERCASE, padded).pass).toBe(false)
	})

	it('distinguishes addresses that differ by any single bit', async () => {
		await fc.assert(
			fc.property(bytes20, fc.nat({ max: 159 }), (bytes, bit) => {
				const flipped = bytes.map((byte, index) => (index === Math.floor(bit / 8) ? byte ^ (1 << (bit % 8)) : byte))
				const left = bytesToHex(bytes)
				const right = bytesToHex(flipped)
				expect(toEqualAddress(left, right).pass).toBe(false)
				expect(toEqualAddress(right, left).pass).toBe(false)
			}),
			runs,
		)
	})
})

describe('toEqualHex edge cases', () => {
	it.each<[string, unknown, unknown, string]>([
		['a numeric received value', 18, '0x12', 'Expected 18 to be a string, but got number'],
		['a null expected value', '0x12', null, 'Expected null to be a string, but got object'],
		['an unprefixed received value', '12', '0x12', 'Expected 12 to be a valid hex string'],
		['an invalid expected value', '0x12', '0xzz', 'Expected 0xzz to be a valid hex string'],
		['the received value first when neither is a string', 1, 2, 'Expected 1 to be a string, but got number'],
		['the received value first when neither is hex', '0xyy', '0xzz', 'Expected 0xyy to be a valid hex string'],
		['a wrong type before invalid hex', '0xzz', 2, 'Expected 2 to be a string, but got number'],
	])('reports %s in both modes', (_label, received, expected, message) => {
		for (const exact of [false, true]) {
			const result = toEqualHex(received, expected, { exact })
			expect(result.pass).toBe(false)
			expect(result.message()).toBe(message)
			expect(result.actual).toBe(received)
			expect(result.expected).toBe(expected)
		}
	})

	it('does not consider identical invalid values equal in either mode', () => {
		for (const value of ['', 'nope', '0xzz', '0x12 ', undefined, null]) {
			expect(toEqualHex(value, value).pass).toBe(false)
			expect(toEqualHex(value, value, { exact: true }).pass).toBe(false)
		}
	})

	it('shows trimmed, byte-aligned values in the normalized diff', () => {
		const result = toEqualHex('0x000123', '0x00000456')
		expect(result.actual).toBe('0x0123')
		expect(result.expected).toBe('0x0456')
		expect(result.message()).toBe('Expected hex strings to be equal (normalized comparison)')
	})

	it('shows lowercased, untrimmed values in the exact diff', () => {
		const result = toEqualHex('0x00AB', '0xAB', { exact: true })
		expect(result.actual).toBe('0x00ab')
		expect(result.expected).toBe('0xab')
		expect(result.message()).toBe('Expected hex strings to be equal (exact match)')
	})

	it('describes the negated failure in both modes', () => {
		expect(toEqualHex('0x01', '0x1').message()).toBe('Expected hex strings not to be equal')
		expect(toEqualHex('0x01', '0x01', { exact: true }).message()).toBe('Expected hex strings not to be equal')
	})

	it('keeps interior zeros significant', () => {
		expect(toEqualHex('0x1001', '0x11').pass).toBe(false)
		expect(toEqualHex('0x010001', '0x0101').pass).toBe(false)
	})

	it('distinguishes empty data from a zero byte in exact mode', () => {
		expect(toEqualHex('0x', '0x00', { exact: true }).pass).toBe(false)
	})

	it('compares every byte of data longer than a word', () => {
		const prefix = `0xa9059cbb${'ab'.repeat(1_000)}`
		expect(toEqualHex(`${prefix}01`, `${prefix}01`).pass).toBe(true)
		expect(toEqualHex(`${prefix}01`, `${prefix}02`).pass).toBe(false)
		expect(toEqualHex(`${prefix}01`, `${prefix}02`, { exact: true }).pass).toBe(false)
	})

	it('keeps trailing zero bytes significant for every non-zero value', async () => {
		await fc.assert(
			fc.property(fc.bigInt({ min: 1n, max: 2n ** 256n - 1n }), fc.integer({ min: 1, max: 8 }), (value, count) => {
				const hex = `0x${value.toString(16)}`
				expect(toEqualHex(hex, `${hex}${'00'.repeat(count)}`).pass).toBe(false)
			}),
			runs,
		)
	})

	it('ignores odd or even leading zero padding only in normalized mode', async () => {
		await fc.assert(
			fc.property(
				hexDigits.filter((digits) => digits.length > 0),
				fc.integer({ min: 1, max: 65 }),
				(digits, zeros) => {
					const hex = `0x${digits}`
					const padded = `0x${'0'.repeat(zeros)}${digits}`
					expect(toEqualHex(hex, padded).pass).toBe(true)
					expect(toEqualHex(hex, padded, { exact: true }).pass).toBe(false)
				},
			),
			runs,
		)
	})

	it('is an equivalence relation in both modes', async () => {
		await fc.assert(
			fc.property(collidingHex, collidingHex, collidingHex, fc.boolean(), (a, b, c, exact) => {
				const equal = (left: string, right: string) => toEqualHex(left, right, { exact }).pass
				expect(equal(a, a)).toBe(true)
				expect(equal(a, b)).toBe(equal(b, a))
				if (equal(a, b) && equal(b, c)) expect(equal(a, c)).toBe(true)
			}),
			{ numRuns: 1_000 },
		)
	})

	it('accepts in normalized mode everything it accepts in exact mode', async () => {
		await fc.assert(
			fc.property(collidingHex, collidingHex, (a, b) => {
				if (toEqualHex(a, b, { exact: true }).pass) expect(toEqualHex(a, b).pass).toBe(true)
			}),
			{ numRuns: 1_000 },
		)
	})
})

describe('matcher consistency', () => {
	it('recognizes every valid address as 20 bytes of hex', async () => {
		await fc.assert(
			fc.property(bytes20, (bytes) => {
				const address = getAddress(bytesToHex(bytes))
				expect(toBeAddress(address).pass).toBe(true)
				expect(toBeHex(address, { size: 20 }).pass).toBe(true)
			}),
			runs,
		)
	})

	it('agrees between address equality and exact hex equality', async () => {
		// Only the last byte varies, over a small range, so both outcomes occur.
		const nearbyAddress = fc.nat({ max: 3 }).map((n) => `${LOWERCASE.slice(0, -2)}a${n}`)
		await fc.assert(
			fc.property(nearbyAddress, nearbyAddress, (a, b) => {
				const checksummed = getAddress(`0x${b.slice(2)}`)
				expect(toEqualAddress(a, checksummed).pass).toBe(toEqualHex(a, checksummed, { exact: true }).pass)
			}),
			runs,
		)
	})
})

describe('deepEqual edge cases', () => {
	const sharedFunction = () => 1
	const sharedSymbol = Symbol('shared')

	it.each<[string, unknown, unknown]>([
		['NaN', Number.NaN, Number.NaN],
		['nested NaN', { a: [Number.NaN] }, { a: [Number.NaN] }],
		['the same function reference', { f: sharedFunction }, { f: sharedFunction }],
		['the same symbol', [sharedSymbol], [sharedSymbol]],
		['explicit undefined properties', { a: undefined }, { a: undefined }],
		['empty arrays', [], []],
		['empty objects', {}, {}],
		[
			'decoded struct arguments',
			{ owner: CHECKSUMMED, amounts: [1n, 2n], permit: { deadline: 2n ** 256n - 1n, data: '0x' } },
			{ owner: CHECKSUMMED, amounts: [1n, 2n], permit: { deadline: 2n ** 256n - 1n, data: '0x' } },
		],
	])('accepts %s', (_label, a, b) => {
		expect(deepEqual(a, b)).toBe(true)
		expect(deepEqual(b, a)).toBe(true)
	})

	it.each<[string, unknown, unknown]>([
		['a number and a numeric string', 1, '1'],
		['a bigint and a number', 1n, 1],
		['a boolean and a number', true, 1],
		['null and undefined', null, undefined],
		['null and an object', null, {}],
		['positive and negative zero', 0, -0],
		['distinct functions', () => 1, () => 1],
		['an empty array and an empty object', [], {}],
		['an array and an object with matching indices', ['a'], { 0: 'a' }],
		['an array and its prefix', [1, 2, 3], [1, 2]],
		['arrays in a different order', [1, 2], [2, 1]],
		['an undefined element and an empty array', [undefined], []],
		['an undefined element and a null element', [undefined], [null]],
		['an undefined property and a missing one', { a: undefined }, {}],
		['undefined properties under different keys', { a: undefined }, { b: undefined }],
		['an object and one with an extra key', { a: 1 }, { a: 1, b: 2 }],
		['addresses that differ only by case', { to: CHECKSUMMED }, { to: LOWERCASE }],
	])('distinguishes %s', (_label, a, b) => {
		expect(deepEqual(a, b)).toBe(false)
		expect(deepEqual(b, a)).toBe(false)
	})

	it('compares by structure when one side reuses a reference', () => {
		const shared = { value: 1n }
		expect(deepEqual([shared, shared], [{ value: 1n }, { value: 1n }])).toBe(true)
		expect(deepEqual([shared, shared], [{ value: 1n }, { value: 2n }])).toBe(false)
	})

	it('ignores key insertion order', async () => {
		await fc.assert(
			fc.property(fc.dictionary(fc.string(), fc.jsonValue()), (value) => {
				const reversed = Object.fromEntries(Object.entries(value).reverse())
				expect(deepEqual(value, reversed)).toBe(true)
				expect(deepEqual(reversed, value)).toBe(true)
			}),
			runs,
		)
	})

	it('finds a differing leaf at any depth through arrays and objects', async () => {
		const path = fc.array(fc.constantFrom('array', 'args', 'inner'), { maxLength: 12 })
		const nest = (leaf: unknown, steps: string[]): unknown =>
			steps.reduce<unknown>((value, step) => (step === 'array' ? [0, value] : { sibling: 0, [step]: value }), leaf)

		await fc.assert(
			fc.property(path, fc.integer({ min: 0, max: 3 }), fc.integer({ min: 0, max: 3 }), (steps, a, b) => {
				expect(deepEqual(nest(a, steps), nest(b, steps))).toBe(a === b)
			}),
			runs,
		)
	})
})

describe('expect integration', () => {
	it('surfaces the toBeAddress message and received value', () => {
		expect(captureError(() => expect(UPPERCASE).toBeAddress())).toMatchObject({
			message: `Expected ${UPPERCASE} to be a valid Ethereum address (checksummed)`,
			actual: UPPERCASE,
		})
	})

	it('surfaces the negated toBeAddress message with forwarded options', () => {
		expect(captureError(() => expect(UPPERCASE).not.toBeAddress({ strict: false }))).toMatchObject({
			message: `Expected ${UPPERCASE} not to be a valid Ethereum address`,
		})
	})

	it('surfaces the toBeHex size message with forwarded options', () => {
		expect(captureError(() => expect('0x1234').toBeHex({ size: 4 }))).toMatchObject({
			message: 'Expected 0x1234 to have 4 bytes, but got 2 bytes',
			actual: '0x1234',
		})
	})

	it('surfaces checksummed diff values from toEqualAddress', () => {
		expect(captureError(() => expect(LOWERCASE).toEqualAddress(OTHER_LOWERCASE))).toMatchObject({
			message: 'Expected addresses to be equal',
			actual: CHECKSUMMED,
			expected: OTHER,
		})
	})

	it('surfaces the negated toEqualAddress message', () => {
		expect(captureError(() => expect(LOWERCASE).not.toEqualAddress(CHECKSUMMED))).toMatchObject({
			message: 'Expected addresses not to be equal',
		})
	})

	it('surfaces exact-mode diff values from toEqualHex', () => {
		expect(captureError(() => expect('0x00AB').toEqualHex('0xAB', { exact: true }))).toMatchObject({
			message: 'Expected hex strings to be equal (exact match)',
			actual: '0x00ab',
			expected: '0xab',
		})
	})

	it('surfaces the negated toEqualHex message', () => {
		expect(captureError(() => expect('0x0001').not.toEqualHex('0x1'))).toMatchObject({
			message: 'Expected hex strings not to be equal',
		})
	})
})
