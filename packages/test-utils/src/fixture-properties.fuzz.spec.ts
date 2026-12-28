import {
	decodeAbiParameters,
	decodeErrorResult,
	decodeFunctionData,
	encodeDeployData,
	encodeErrorResult,
	encodeFunctionData,
	getAddress,
	type Hex,
	slice,
	toHex,
} from 'viem'
import { describe, expect, it } from 'vitest'
import { AdvancedContract } from './AdvancedContract.s.sol.js'
import { ErrorContract } from './ErrorContract.s.sol.js'
import { normalizeRpcUrl } from './getAlchemyUrl.js'
import { TestSystem } from './MUDTestSystem.s.sol.js'
import { TestERC20, TestERC721 } from './OZ.s.sol.js'
import { SimpleContract } from './SimpleContract.s.sol.js'

// A reproducible corpus with deliberately varied lengths around ABI word boundaries.
function draws(seed: number) {
	let state = seed
	const next = () => {
		state = (Math.imul(state, 1664525) + 1013904223) >>> 0
		return state
	}
	const bytes = (size: number): Hex => toHex(Uint8Array.from({ length: size }, () => next() >>> 24))
	const length = () => [0, 1, 31, 32, 33, 63, 64, 65, next() % 128][next() % 9]!
	const alphabet = ['π', '漢', 'a', ' ', '\n', '💧', '"', '/', '%', '?', '#']
	const text = () => Array.from({ length: length() }, () => alphabet[next() % alphabet.length]).join('')
	return { next, bytes, length, text }
}

describe('generated fixture invariants', () => {
	it('rewrites only the retired hostname and is idempotent across arbitrary suffixes', () => {
		const { next, text } = draws(728)
		for (let i = 0; i < 128; i++) {
			const scheme = next() % 2 ? 'https' : 'http'
			const label = `network-${next()}`
			const suffix = `/${text()}?redirect=https://eth-mainnet.alchemyapi.io/${text()}`
			const result = normalizeRpcUrl(`${scheme}://${label}.alchemyapi.io${suffix}`)
			expect(result).toBe(`${scheme}://${label}.g.alchemy.com${suffix}`)
			expect(normalizeRpcUrl(result)).toBe(result)
		}
	})

	it('never migrates lookalike host suffixes under another domain', () => {
		const { next, text } = draws(312)
		for (let i = 0; i < 128; i++) {
			const url = `https://route-${next()}.alchemyapi.io.${next()}.invalid/${text()}`
			expect(normalizeRpcUrl(url)).toBe(url)
		}
	})

	it('uses the same uint256 representation for initial and subsequent counter values', () => {
		const { bytes } = draws(97)
		for (let i = 0; i < 64; i++) {
			const value = BigInt(bytes(32))
			const deployed = encodeDeployData(SimpleContract.deploy(value))
			expect(deployed).toBe(SimpleContract.bytecode + encodeFunctionData(SimpleContract.write.set(value)).slice(10))
		}
	})

	it('keeps dynamic string constructor tails compatible across the token wrappers', () => {
		const { text } = draws(501)
		for (let i = 0; i < 48; i++) {
			const name = text()
			const symbol = text()
			const token = encodeDeployData(TestERC20.deploy(name, symbol))
			const nft = encodeDeployData(TestERC721.deploy(name, symbol))
			const tail = slice(token, (TestERC20.bytecode.length - 2) / 2)
			expect(slice(nft, (TestERC721.bytecode.length - 2) / 2)).toBe(tail)
			expect(decodeAbiParameters([{ type: 'string' }, { type: 'string' }], tail)).toEqual([name, symbol])
		}
	})

	it('round trips arbitrary NFT receiver bytes through the four-argument overload', () => {
		const { bytes, length } = draws(82)
		for (let i = 0; i < 64; i++) {
			const from = bytes(20)
			const to = bytes(20)
			const id = BigInt(bytes(32))
			const payload = bytes(length())
			const action = TestERC721.write.safeTransferFrom(from, to, id, payload)
			const decoded = decodeFunctionData({ abi: TestERC721.abi, data: encodeFunctionData(action) })
			expect(decoded.functionName).toBe('safeTransferFrom')
			expect(decoded.args?.slice(2)).toEqual([id, payload])
		}
	})

	it('preserves full-width amounts while changing the execution target', () => {
		const { bytes } = draws(93)
		for (let i = 0; i < 64; i++) {
			const to = bytes(20)
			const amount = BigInt(bytes(32))
			const bound = TestERC20.withAddress(bytes(20)).withCode(bytes(6))
			const action = bound.write.transfer(to, amount)
			expect(encodeFunctionData(action)).toBe(encodeFunctionData(TestERC20.write.transfer(to, amount)))
			expect(action.args).toEqual([to, amount])
		}
	})

	it('keeps the aggregate setter layout compatible with constructor initialization', () => {
		const { bytes, text, next } = draws(73)
		for (let i = 0; i < 32; i++) {
			const values = [BigInt(bytes(32)), next() > 0x7fffffff, text(), bytes(20)] as const
			const call = encodeFunctionData(AdvancedContract.write.setAllValues(...values))
			expect(encodeDeployData(AdvancedContract.deploy(...values))).toBe(AdvancedContract.bytecode + call.slice(10))
		}
	})

	it('keeps MUD composite keys in the leading two words of every setter', () => {
		const { bytes, next, length, text } = draws(347)
		for (let i = 0; i < 48; i++) {
			const key = BigInt(bytes(25))
			const index = next() % 256
			const signed = Array.from({ length: next() % 16 }, () => (next() % 65536) - 32768)
			const action = TestSystem.write.set(key, index, 1n, 2, 3, true, bytes(20), text(), bytes(length()), signed)
			const data = encodeFunctionData(action)
			expect(slice(data, 4, 68)).toBe(slice(encodeFunctionData(TestSystem.read.get(key, index)), 4))
			const parsed = decodeFunctionData({ abi: TestSystem.abi, data })
			expect(parsed.args?.at(-1)).toEqual(signed)
		}
	})

	it('decodes dynamic error strings and ordered address arrays from the failing action', () => {
		const { bytes, next, text } = draws(300)
		const { abi } = ErrorContract.write.revertWithCustomErrorMultipleParams()
		for (let i = 0; i < 48; i++) {
			const users = Array.from({ length: next() % 10 }, () => bytes(20))
			const message = text()
			const word = bytes(32)
			const args = [message, word, users] as const
			const data = encodeErrorResult({ abi: ErrorContract.abi, errorName: 'ErrorWithMultipleParams', args })
			const result = decodeErrorResult({ abi, data })
			expect(result.errorName).toBe('ErrorWithMultipleParams')
			expect(result.args).toEqual([message, word, users.map((user) => getAddress(user))])
		}
	})
})
