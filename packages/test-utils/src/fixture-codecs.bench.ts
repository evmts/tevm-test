import { decodeEventLog, decodeFunctionData, encodeEventTopics, encodeFunctionData, padHex, slice } from 'viem'
import { bench, describe, expect } from 'vitest'
import { AdvancedContract } from './AdvancedContract.s.sol.js'
import { TestSystem } from './MUDTestSystem.s.sol.js'
import { TestERC721 } from './OZ.s.sol.js'

const address = '0x0000000000000000000000000000000000000042'
const tokenId = 1n << 200n
const nft = TestERC721.withAddress(address)
const transfer = nft.events.Transfer({ args: { tokenId, to: address } })
const record = TestSystem.write.set(
	1n,
	2,
	3n,
	4,
	5,
	true,
	address,
	'checkpoint'.repeat(16),
	`0x${'ab'.repeat(256)}`,
	Array.from({ length: 64 }, (_, index) => index - 32),
)
const calldata = encodeFunctionData(record)
const event = AdvancedContract.events.AllValuesSet()
const [signature] = encodeEventTopics(event)
const data = slice(encodeFunctionData(AdvancedContract.write.setAllValues(tokenId, true, 'event', address)), 4)
const decodeEvent = () => decodeEventLog({ abi: event.abi, topics: [signature], data })
const decodeRecord = () => decodeFunctionData({ abi: TestSystem.abi, data: calldata })

describe('offline fixture codecs', () => {
	expect(decodeRecord().args).toEqual(record.args)
	expect(decodeEvent().args).toEqual({ number: tokenId, boolean: true, str: 'event', addr: address })
	expect(encodeEventTopics(transfer)[2]).toBe(padHex(address))

	bench('construct and encode a bound token ownership request', () => {
		encodeFunctionData(nft.read.ownerOf(tokenId))
	})
	bench('encode an NFT event filter with a wildcard sender', () => {
		encodeEventTopics(transfer)
	})
	bench('decode an aggregate setter event', () => {
		decodeEvent()
	})
	bench('encode a dynamic MUD record', () => {
		encodeFunctionData(record)
	})
	bench('dispatch and decode the record through the full system ABI', () => {
		decodeRecord()
	})
})
