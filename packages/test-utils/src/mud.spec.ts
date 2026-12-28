import {
	decodeEventLog,
	decodeFunctionData,
	decodeFunctionResult,
	encodeAbiParameters,
	encodeEventTopics,
	encodeFunctionData,
	numberToHex,
	padHex,
	slice,
} from 'viem'
import { describe, expect, it } from 'vitest'
import { artifacts, TestSystem } from './MUDTestSystem.s.sol.js'

const table = '0x74626170700000000000000000000000546573745461626c6500000000000000'
const account = '0x0000000000000000000000000000000000000033'
const maxKey = (1n << 200n) - 1n
const keys = [padHex('0x03'), padHex('0x04')] as const
const setter = TestSystem.write.set
const getter = TestSystem.read.get
const record = TestSystem.events.Store_SetRecord
const splice = TestSystem.events.Store_SpliceStaticData

describe('MUD table fixture', () => {
	it('ships the compiled constructor that registers the table', () => {
		const deployment = TestSystem.deploy()
		expect(deployment.bytecode).toBe(`0x${artifacts.TestSystem.evm.bytecode.object}`)
		expect(deployment).not.toHaveProperty('args')
		expect(deployment.bytecode).toContain(table.slice(2))
	})

	it('matches the runtime artifact separately from the initialization program', () => {
		expect(TestSystem.deployedBytecode).toBe(`0x${artifacts.TestSystem.evm.deployedBytecode.object}`)
		expect(TestSystem.deployedBytecode).not.toBe(TestSystem.bytecode)
	})

	it('puts composite key fields in the same positions on reads and writes', () => {
		expect(getter.abi[0].inputs).toEqual([
			{ name: 'key1', type: 'uint200' },
			{ name: 'key2', type: 'uint8' },
		])
		expect(setter.abi[0].inputs.slice(0, 2)).toEqual(getter.abi[0].inputs)
	})

	it('accepts the maximal composite key without losing precision above the safe integer limit', () => {
		const data = encodeFunctionData(getter(maxKey, 255))
		expect(slice(data, 4, 36)).toBe(numberToHex(maxKey, { size: 32 }))
		expect(slice(data, 36)).toBe(numberToHex(255, { size: 32 }))
	})

	it('rejects overflow in either key field instead of truncating to a different record', () => {
		expect(() => encodeFunctionData(getter(maxKey + 1n, 0))).toThrow()
		expect(() => encodeFunctionData(getter(0n, 256))).toThrow()
	})

	it('keeps all static fields ahead of the three dynamic fields in the returned row', () => {
		const [row] = getter.abi[0].outputs
		expect(row.type).toBe('tuple')
		expect(row.components.map((input) => input.type)).toEqual([
			'uint200',
			'uint8',
			'uint16',
			'bool',
			'address',
			'string',
			'bytes',
			'int16[]',
		])
		expect(setter.abi[0].inputs.slice(2)).toEqual(row.components)
	})

	it('decodes a named table row including empty bytes, text and a signed array', () => {
		const values = {
			val1: maxKey,
			val2: 1,
			val3: 65535,
			val4: false,
			val5: account,
			dyn1: 'π',
			dyn2: '0x',
			dyn3: [-1, 1],
		} as const
		const data = encodeAbiParameters(getter.abi[0].outputs, [values])
		expect(decodeFunctionResult({ abi: getter.abi, functionName: 'get', data })).toEqual(values)
	})

	it('points each dynamic field at a separate ABI tail even when all are empty', () => {
		const data = encodeFunctionData(setter(3n, 4, 0n, 0, 0, false, account, '', '0x', []))
		const offsets = [7, 8, 9].map((i) => BigInt(slice(data, 4 + i * 32, 4 + (i + 1) * 32)))
		expect(offsets).toEqual([320n, 352n, 384n])
	})

	it('keeps signed array endpoints and a zero-length string distinct from the bytes field', () => {
		const action = setter(3n, 4, 1n, 2, 3, false, account, '', '0x00', [-32768, 32767])
		const data = encodeFunctionData(action)
		expect(decodeFunctionData({ abi: TestSystem.abi, data })).toEqual({ functionName: 'set', args: action.args })
	})

	it('rejects a signed element beyond the int16 range', () => {
		const action = setter(3n, 4, 1n, 2, 3, false, account, '', '0x', [-32769])
		expect(() => encodeFunctionData(action)).toThrow()
	})

	it('preserves distinct world, sender and call-value accessors as reads', () => {
		expect(TestSystem.read._world.abi[0].outputs).toEqual([{ type: 'address' }])
		expect(TestSystem.read._msgSender.abi[0].outputs).toEqual([{ type: 'address', name: 'sender' }])
		expect(TestSystem.read._msgValue.abi[0].outputs).toEqual([{ type: 'uint256', name: 'value' }])
		expect(Object.keys(TestSystem.write)).toEqual(['set'])
	})

	it('retains schema and store diagnostics on the setter action', () => {
		const failures = setter(1n, 2, 0n, 0, 0, true, account, '', '0x', []).abi.filter((entry) => entry.type === 'error')
		expect(failures).toEqual(TestSystem.abi.filter((entry) => entry.type === 'error'))
		expect(failures).toHaveLength(18)
	})
})

describe('MUD store log interfaces', () => {
	it('uses the table id as the sole indexed field on both record and splice events', () => {
		const full = encodeEventTopics(record({ args: { tableId: table } }))
		const partial = encodeEventTopics(splice({ args: { tableId: table } }))
		expect(full.slice(1)).toEqual([table])
		expect(partial.slice(1)).toEqual([table])
		expect(full[0]).not.toBe(partial[0])
	})

	it('decodes record key words separately from packed lengths and dynamic payload', () => {
		const lengths = padHex('0x02')
		const data = encodeAbiParameters(
			[{ type: 'bytes32[]' }, { type: 'bytes' }, { type: 'bytes32' }, { type: 'bytes' }],
			[keys, '0x0102', lengths, '0xabcd'],
		)
		const [signature] = encodeEventTopics(record())
		const log = decodeEventLog({ abi: record.abi, data, topics: [signature, table] })
		expect(log.args).toEqual({
			tableId: table,
			keyTuple: keys,
			staticData: '0x0102',
			encodedLengths: lengths,
			dynamicData: '0xabcd',
		})
	})

	it('decodes the splice offset as a uint48 independently of the replacement bytes', () => {
		const start = 2 ** 48 - 1
		const data = encodeAbiParameters(
			[{ type: 'bytes32[]' }, { type: 'uint48' }, { type: 'bytes' }],
			[keys, start, '0x00'],
		)
		const [signature] = encodeEventTopics(splice())
		const log = decodeEventLog({ abi: splice.abi, data, topics: [signature, table] })
		expect(log.args).toEqual({ tableId: table, keyTuple: keys, start, data: '0x00' })
	})
})
