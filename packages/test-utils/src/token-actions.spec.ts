import {
	decodeErrorResult,
	decodeEventLog,
	decodeFunctionData,
	decodeFunctionResult,
	encodeAbiParameters,
	encodeErrorResult,
	encodeEventTopics,
	encodeFunctionData,
	type Hex,
	numberToHex,
	padHex,
	parseAbi,
	slice,
	zeroAddress,
} from 'viem'
import { describe, expect, it } from 'vitest'
import { TestERC20, TestERC721 } from './OZ.s.sol.js'

const alice = '0x0000000000000000000000000000000000000011'
const bob = '0x0000000000000000000000000000000000000022'
const operator = '0x0000000000000000000000000000000000000033'
const word = (value: bigint) => numberToHex(value, { size: 32 })
const max = (1n << 256n) - 1n

describe('token consumer actions', () => {
	it('routes a common balance query to either standard without changing its calldata', () => {
		const expected = `0x70a08231${alice.slice(2).padStart(64, '0')}`
		expect(encodeFunctionData(TestERC20.read.balanceOf(alice))).toBe(expected)
		expect(encodeFunctionData(TestERC721.read.balanceOf(alice))).toBe(expected)
	})

	it('distinguishes an ERC20 approval result from the void NFT approval', () => {
		const approval = TestERC20.write.approve(operator, max)
		const nft = TestERC721.write.approve(operator, max)
		expect(encodeFunctionData(approval)).toBe(encodeFunctionData(nft))
		expect(decodeFunctionResult({ ...approval, data: word(1n) })).toBe(true)
		expect(nft.abi[0].outputs).toEqual([])
	})

	it('addresses an allowance by owner first and spender second', () => {
		const request = TestERC20.read.allowance(alice, operator)
		expect(encodeFunctionData(request)).toBe(`0xdd62ed3e${padHex(alice).slice(2)}${padHex(operator).slice(2)}`)
		expect(decodeFunctionResult({ ...request, data: word(max) })).toBe(max)
	})

	it('decodes the ERC20 decimal precision as a small integer rather than a token amount', () => {
		expect(decodeFunctionResult({ ...TestERC20.read.decimals(), data: word(18n) })).toBe(18)
		expect(decodeFunctionResult({ ...TestERC20.read.totalSupply(), data: word(18n) })).toBe(18n)
	})

	it('preserves a false transfer result for callers checking the return value', () => {
		const request = TestERC20.write.transfer(bob, 9n)
		expect(decodeFunctionResult({ ...request, data: word(0n) })).toBe(false)
	})

	it('keeps collection names and token symbols distinct even though both return strings', () => {
		const data = encodeAbiParameters([{ type: 'string' }], ['Example Δ'])
		expect(encodeFunctionData(TestERC721.read.name())).toBe('0x06fdde03')
		expect(encodeFunctionData(TestERC20.read.symbol())).toBe('0x95d89b41')
		expect(decodeFunctionResult({ ...TestERC721.read.name(), data })).toBe('Example Δ')
	})

	it('places the ERC165 interface id on the left of its ABI word', () => {
		const request = TestERC721.read.supportsInterface('0x80ac58cd')
		expect(encodeFunctionData(request)).toBe(`0x01ffc9a780ac58cd${'0'.repeat(56)}`)
	})

	it('decodes an unapproved NFT as the zero address', () => {
		const request = TestERC721.read.getApproved(0n)
		expect(decodeFunctionResult({ ...request, data: word(0n) })).toBe(zeroAddress)
	})

	it('keeps token ownership and approval queries separate for the same id', () => {
		const owner = encodeFunctionData(TestERC721.read.ownerOf(max))
		const approval = encodeFunctionData(TestERC721.read.getApproved(max))
		expect(slice(owner, 0, 4)).toBe('0x6352211e')
		expect(slice(approval, 0, 4)).toBe('0x081812fc')
		expect(slice(approval, 4)).toBe(slice(owner, 4))
	})

	it('encodes operator revocation as false and keeps owner out of the write arguments', () => {
		const revoke = TestERC721.write.setApprovalForAll(operator, false)
		expect(encodeFunctionData(revoke)).toBe(`0xa22cb465${padHex(operator).slice(2)}${word(0n).slice(2)}`)
		expect(TestERC721.read.isApprovedForAll(alice, operator).args).toEqual([alice, operator])
	})

	it('reads multiword NFT metadata without treating the returned URI as bytes', () => {
		const uri = 'data:application/json,{"name":"Collection #42"}'
		const data = encodeAbiParameters([{ type: 'string' }], [uri])
		expect(decodeFunctionResult({ ...TestERC721.read.tokenURI(42n), data })).toBe(uri)
	})

	it('resolves a receiver-data transfer from its bound action even after constructing the short overload', () => {
		const fixture = TestERC721.withAddress(operator)
		const extended = fixture.write.safeTransferFrom(alice, bob, 2n, '0xabc0')
		const basic = fixture.write.safeTransferFrom(alice, bob, 3n)
		expect(basic.to).toBe(operator)
		expect(extended.to).toBe(operator)
		expect(decodeFunctionData({ abi: extended.abi, data: encodeFunctionData(extended) }).args).toEqual([
			alice,
			bob,
			2n,
			'0xabc0',
		])
	})
})

describe('token event filters and log consumers', () => {
	it('supports recipient-only Transfer filters with a wildcard sender', () => {
		const filter = TestERC20.events.Transfer({ args: { to: bob } })
		expect(encodeEventTopics(filter).slice(1)).toEqual([null, padHex(bob)])
	})

	it('allows a token-only NFT Transfer filter without specifying either participant', () => {
		const filter = TestERC721.events.Transfer({ args: { tokenId: 7n } })
		expect(encodeEventTopics(filter).slice(1)).toEqual([null, null, word(7n)])
	})

	it('decodes an ERC20 mint from the zero sender with an amount larger than a JS integer', () => {
		const event = TestERC20.events.Transfer()
		const [signature] = encodeEventTopics(event)
		const topics: [Hex, ...Hex[]] = [signature, padHex(zeroAddress), padHex(alice)]
		expect(decodeEventLog({ abi: event.abi, topics, data: word(1n << 180n) }).args).toEqual({
			from: zeroAddress,
			to: alice,
			value: 1n << 180n,
		})
	})

	it('decodes an NFT burn entirely from topics with no data payload', () => {
		const event = TestERC721.events.Transfer()
		const [signature] = encodeEventTopics(event)
		const topics: [Hex, ...Hex[]] = [signature, padHex(alice), padHex(zeroAddress), word(max)]
		expect(decodeEventLog({ abi: event.abi, topics, data: '0x' }).args).toEqual({
			from: alice,
			to: zeroAddress,
			tokenId: max,
		})
	})

	it('decodes per-token approval clearing with the approved address in the second indexed slot', () => {
		const event = TestERC721.events.Approval()
		const [signature] = encodeEventTopics(event)
		const topics: [Hex, ...Hex[]] = [signature, padHex(alice), padHex(zeroAddress), word(9n)]
		expect(decodeEventLog({ abi: event.abi, topics, data: '0x' }).args).toEqual({
			owner: alice,
			approved: zeroAddress,
			tokenId: 9n,
		})
	})

	it('binds a collection filter independently from the owner and operator topics', () => {
		const event = TestERC721.withAddress(bob).events.ApprovalForAll({ args: { owner: alice, operator } })
		expect(event.address).toBe(bob)
		expect(encodeEventTopics(event).slice(1)).toEqual([padHex(alice), padHex(operator)])
	})
})

describe('standard token failures decoded from the public action alone', () => {
	it('reports an insufficient fungible balance with the original account and shortfall operands', () => {
		const abi = parseAbi(['error ERC20InsufficientBalance(address sender, uint256 balance, uint256 needed)'])
		const data = encodeErrorResult({ abi, errorName: 'ERC20InsufficientBalance', args: [alice, 1n, max] })
		const decoded = decodeErrorResult({ abi: TestERC20.write.transfer(bob, max).abi, data })
		expect(decoded.args).toEqual([alice, 1n, max])
	})

	it('keeps a nonexistent token id recoverable in metadata reads', () => {
		const abi = parseAbi(['error ERC721NonexistentToken(uint256 tokenId)'])
		const data = encodeErrorResult({ abi, errorName: 'ERC721NonexistentToken', args: [max] })
		expect(decodeErrorResult({ abi: TestERC721.read.tokenURI(max).abi, data }).args).toEqual([max])
	})

	it('reports the operator and token id for an unapproved safe transfer', () => {
		const abi = parseAbi(['error ERC721InsufficientApproval(address operator, uint256 tokenId)'])
		const data = encodeErrorResult({ abi, errorName: 'ERC721InsufficientApproval', args: [operator, 7n] })
		const action = TestERC721.write.safeTransferFrom(alice, bob, 7n, '0x12')
		expect(decodeErrorResult({ abi: action.abi, data }).args).toEqual([operator, 7n])
	})

	it('keeps equally shaped receiver errors scoped to the originating token standard', () => {
		const data = encodeErrorResult({ abi: TestERC20.abi, errorName: 'ERC20InvalidReceiver', args: [zeroAddress] })
		expect(decodeErrorResult({ abi: TestERC20.write.transfer(zeroAddress, 1n).abi, data }).errorName).toBe(
			'ERC20InvalidReceiver',
		)
		expect(() => decodeErrorResult({ abi: TestERC721.abi, data })).toThrow()
	})
})
