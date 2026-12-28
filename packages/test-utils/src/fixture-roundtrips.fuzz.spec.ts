import {
	decodeEventLog,
	decodeFunctionResult,
	encodeAbiParameters,
	encodeEventTopics,
	encodeFunctionData,
	getAddress,
	numberToHex,
	padHex,
	parseAbiParameters,
	slice,
} from 'viem'
import { expect, it } from 'vitest'
import { AdvancedContract } from './AdvancedContract.s.sol.js'
import { TestSystem } from './MUDTestSystem.s.sol.js'
import { TestERC20, TestERC721 } from './OZ.s.sol.js'

const word = (n: bigint) => numberToHex(n, { size: 32 })
const account = (n: number) => getAddress(numberToHex(n, { size: 20 }))

it('preserves all 256 token-id bits across transfer filters and decoded log topics', () => {
	const event = TestERC721.events.Transfer()
	for (let bit = 0n; bit < 256n; bit++) {
		const tokenId = 1n << bit
		const from = account(Number(bit) + 1)
		const to = account(Number(bit) + 2)
		const filter = TestERC721.events.Transfer({ args: { from, to, tokenId } })
		const [signature, ...indexed] = encodeEventTopics(filter)
		expect(indexed).toEqual([padHex(from).toLowerCase(), padHex(to).toLowerCase(), word(tokenId)])
		expect(
			decodeEventLog({ abi: event.abi, topics: [signature, padHex(from), padHex(to), word(tokenId)], data: '0x' }).args,
		).toEqual({ from, to, tokenId })
	}
})

it('keeps ERC20 approval amounts out of the filter while retaining every byte of the data word', () => {
	for (let width = 1n; width <= 32n; width++) {
		const value = (1n << (8n * width)) - 1n
		const owner = account(Number(width))
		const spender = account(0x1000 + Number(width))
		const event = TestERC20.events.Approval({ args: { owner, spender } })
		const [signature] = encodeEventTopics(event)
		const data = slice(encodeFunctionData(TestERC20.write.approve(spender, value)), 36)
		expect(data).toBe(word(value))
		const log = decodeEventLog({ abi: event.abi, topics: [signature, padHex(owner), padHex(spender)], data })
		expect(log.args).toEqual({ owner, spender, value })
	}
})

it('decodes every generated aggregate setter payload as both getter output and a named event', () => {
	const event = AdvancedContract.events.AllValuesSet()
	const [signature] = encodeEventTopics(event)
	for (let i = 0; i < 64; i++) {
		const values = [BigInt(i) ** 9n, i % 2 === 1, 'Δ'.repeat(i), account(i)] as const
		const data = slice(encodeFunctionData(AdvancedContract.write.setAllValues(...values)), 4)
		expect(decodeFunctionResult({ ...AdvancedContract.read.getAllValues(), data })).toEqual(values)
		expect(decodeEventLog({ abi: event.abi, topics: [signature], data }).args).toEqual({
			number: values[0],
			boolean: values[1],
			str: values[2],
			addr: values[3],
		})
	}
})

it('places MUD record tails according to independently padded text, bytes and signed-array sizes', () => {
	const sizes = [0, 1, 31, 32, 33, 63, 64, 65]
	const padded = (length: number) => Math.ceil(length / 32) * 32
	for (const textSize of sizes) {
		for (const bytesSize of sizes) {
			const tail = Array.from({ length: (textSize + bytesSize) % 5 }, (_, index) => -index - 1)
			const bytes = `0x${'ab'.repeat(bytesSize)}` as const
			const call = TestSystem.write.set(0n, 0, 0n, 0, 0, true, account(1), 'a'.repeat(textSize), bytes, tail)
			const body = slice(encodeFunctionData(call), 4)
			const byteOffset = 352 + padded(textSize)
			const arrayOffset = byteOffset + 32 + padded(bytesSize)
			expect(slice(body, 256, 288)).toBe(word(BigInt(byteOffset)))
			expect(slice(body, 288, 320)).toBe(word(BigInt(arrayOffset)))
			expect((body.length - 2) / 2).toBe(arrayOffset + 32 + 32 * tail.length)
		}
	}
})

it('round trips generated record keys and replacement bytes through splice log decoding', () => {
	const event = TestSystem.events.Store_SpliceStaticData()
	const [signature] = encodeEventTopics(event)
	for (let i = 0; i < 48; i++) {
		const tableId = word(BigInt(i))
		const keyTuple = [word(BigInt(i) << 128n), word(BigInt(47 - i))]
		const start = 2 ** i
		const data = `0x${'ff'.repeat(i)}` as const
		const payload = encodeAbiParameters(parseAbiParameters('bytes32[], uint48, bytes'), [keyTuple, start, data])
		expect(decodeEventLog({ abi: event.abi, topics: [signature, tableId], data: payload }).args).toEqual({
			tableId,
			keyTuple,
			start,
			data,
		})
	}
})
