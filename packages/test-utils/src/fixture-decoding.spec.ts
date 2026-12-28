import {
	decodeAbiParameters,
	decodeErrorResult,
	decodeEventLog,
	decodeFunctionData,
	decodeFunctionResult,
	encodeAbiParameters,
	encodeDeployData,
	encodeErrorResult,
	encodeEventTopics,
	encodeFunctionData,
	numberToHex,
	padHex,
	parseAbi,
	parseAbiParameters,
	slice,
} from 'viem'
import { describe, expect, it } from 'vitest'
import { AdvancedContract, MathHelper } from './AdvancedContract.s.sol.js'
import { BlockReader } from './BlockReader.s.sol.js'
import { ErrorContract } from './ErrorContract.s.sol.js'
import { TestSystem } from './MUDTestSystem.s.sol.js'
import { SimpleContract } from './SimpleContract.s.sol.js'
import { simpleContract } from './simpleContract.js'

const account = '0x0000000000000000000000000000000000000011'
const helper = '0x0000000000000000000000000000000000000022'
const large = (1n << 180n) + 3n
const values = [large, false, 'shared Δ'.repeat(7), account] as const
const encoded = encodeAbiParameters(parseAbiParameters('uint256, bool, string, address'), values)

describe('compatibility between compiled fixtures and their callers', () => {
	it('lets a legacy counter caller decode the new getter with the original selector', () => {
		const call = SimpleContract.read.get()
		expect(encodeFunctionData(call)).toBe(encodeFunctionData(simpleContract.read.get()))
		const data = numberToHex(large, { size: 32 })
		expect(decodeFunctionResult({ ...simpleContract.read.get(), data })).toBe(large)
	})

	it('decodes a legacy set request using the generated contract despite the renamed parameter', () => {
		const data = encodeFunctionData(simpleContract.write.set(large))
		expect(decodeFunctionData({ abi: SimpleContract.abi, data })).toEqual({ functionName: 'set', args: [large] })
	})

	it('retains constructor argument compatibility independently of changes to counter creation code', () => {
		const before = encodeDeployData(simpleContract.deploy(large))
		const after = encodeDeployData(SimpleContract.deploy(large))
		expect(slice(before, (simpleContract.bytecode.length - 2) / 2)).toBe(
			slice(after, (SimpleContract.bytecode.length - 2) / 2),
		)
	})

	it('preserves the leading zero byte of the BlockReader selector', () => {
		expect(encodeFunctionData(BlockReader.read.getBlockInfo())).toBe('0x00819439')
	})

	it('decodes the aggregate getter as positional fields including a dynamic string between static words', () => {
		expect(decodeFunctionResult({ ...AdvancedContract.read.getAllValues(), data: encoded })).toEqual(values)
	})

	it('assigns names to aggregate event arguments without indexing the dynamic string', () => {
		const event = AdvancedContract.events.AllValuesSet()
		const [signature] = encodeEventTopics(event)
		const decoded = decodeEventLog({ abi: event.abi, topics: [signature], data: encoded })
		expect(decoded.args).toEqual({ number: large, boolean: false, str: values[2], addr: account })
	})

	it('interprets single-string event offsets relative to the start of log data', () => {
		const event = AdvancedContract.events.StringSet()
		const [signature] = encodeEventTopics(event)
		const data = slice(encodeFunctionData(AdvancedContract.write.setString(values[2])), 4)
		expect(decodeEventLog({ abi: event.abi, topics: [signature], data }).args).toEqual({ newValue: values[2] })
	})

	it('keeps the helper address setter distinct from the user address setter', () => {
		const abi = parseAbi(['function setAddress(address)', 'function setMathHelperAddress(address)'])
		const data = encodeFunctionData(AdvancedContract.write.setMathHelperAddress(helper))
		expect(decodeFunctionData({ abi, data })).toEqual({ functionName: 'setMathHelperAddress', args: [helper] })
		expect(encodeFunctionData(AdvancedContract.write.setAddress(helper))).not.toBe(data)
	})

	it('binds the child API to the helper returned by the parent without changing the parent target', () => {
		const parent = AdvancedContract.withAddress(account)
		const address = decodeFunctionResult({ ...parent.read.mathHelperAddress(), data: padHex(helper) })
		expect(MathHelper.withAddress(address).write.multiply(3n).to).toBe(helper)
		expect(parent.write.callMathHelper(3n).to).toBe(account)
	})

	it('decodes both the original operand and result in the helper calculation event', () => {
		const event = MathHelper.events.Calculated()
		const [signature] = encodeEventTopics(event)
		const data = encodeAbiParameters(parseAbiParameters('uint256, uint256'), [2n, 14n])
		expect(decodeEventLog({ abi: event.abi, topics: [signature], data }).args).toEqual({ input: 2n, result: 14n })
	})

	it('retains both operands for the pure helper addition and returns a full-width integer', () => {
		const action = MathHelper.read.add(large, 3n)
		const data = encodeFunctionData(action)
		expect(decodeAbiParameters(parseAbiParameters('uint256, uint256'), slice(data, 4))).toEqual([large, 3n])
		expect(decodeFunctionResult({ ...action, data: numberToHex(large + 3n, { size: 32 }) })).toBe(large + 3n)
	})

	it('keeps multiplier updates compatible with the read type without inventing a return value', () => {
		const action = MathHelper.write.setMultiplier(large)
		const data = slice(encodeFunctionData(action), 4)
		expect(decodeFunctionResult({ ...MathHelper.read.multiplier(), data })).toBe(large)
		expect(action.abi[0].outputs).toEqual([])
	})
})

describe('diagnostic consumers', () => {
	it('recognizes a standard Error(string) reason through a require action with custom errors', () => {
		const data = encodeErrorResult({ abi: parseAbi(['error Error(string)']), errorName: 'Error', args: ['failed'] })
		const error = decodeErrorResult({ abi: ErrorContract.write.revertWithRequireAndMessage().abi, data })
		expect(error.errorName).toBe('Error')
		expect(error.args).toEqual(['failed'])
	})

	it('retains Solidity panic codes without interpreting them as custom error amounts', () => {
		const data = encodeErrorResult({ abi: parseAbi(['error Panic(uint256)']), errorName: 'Panic', args: [0x32n] })
		const error = decodeErrorResult({ abi: ErrorContract.write.panicWithArrayOutOfBounds().abi, data })
		expect(error.errorName).toBe('Panic')
		expect(error.args).toEqual([0x32n])
	})

	it('does not assign a custom error to empty revert data', () => {
		const { abi } = ErrorContract.write.revertWithoutMessage()
		expect(() => decodeErrorResult({ abi, data: '0x' })).toThrow()
	})

	it('rejects a missing amount word on a parameterized custom error', () => {
		const { abi } = ErrorContract.write.revertWithCustomErrorSingleParam()
		const data = encodeErrorResult({ abi, errorName: 'ErrorWithSingleParam', args: [1n] })
		expect(() => decodeErrorResult({ abi, data: slice(data, 0, 4) })).toThrow()
	})

	it('separates the string and array offsets from the fixed middle word in a compound error', () => {
		const hash = padHex('0xab')
		const data = encodeErrorResult({
			abi: ErrorContract.abi,
			errorName: 'ErrorWithMultipleParams',
			args: ['x'.repeat(33), hash, [account]],
		})
		expect(BigInt(slice(data, 4, 36))).toBe(96n)
		expect(slice(data, 36, 68)).toBe(hash)
		expect(BigInt(slice(data, 68, 100))).toBe(192n)
	})
})

describe('MUD record consumers', () => {
	const action = TestSystem.write.set(1n, 2, large, 3, 4, true, account, 'π'.repeat(17), '0x0102', [-1, 2])
	const tableId = padHex('0x1234')

	it('encodes the first dynamic field length in UTF-8 bytes when computing the following offsets', () => {
		const data = encodeFunctionData(action)
		const body = slice(data, 4)
		expect(BigInt(slice(body, 320, 352))).toBe(34n)
		expect(BigInt(slice(body, 8 * 32, 9 * 32))).toBe(416n)
		expect(BigInt(slice(body, 9 * 32, 10 * 32))).toBe(480n)
	})

	it('sign-extends negative int16 items and zero-pads positive items to full words', () => {
		const data = slice(encodeFunctionData(action), 4)
		expect(slice(data, 512, 544)).toBe(`0x${'ff'.repeat(32)}`)
		expect(slice(data, 544)).toBe(numberToHex(2n, { size: 32 }))
	})

	it('keeps ERC165 capability queries compatible with the MUD system selector', () => {
		const request = TestSystem.read.supportsInterface('0x01ffc9a7')
		expect(slice(encodeFunctionData(request), 0, 4)).toBe('0x01ffc9a7')
		expect(decodeFunctionResult({ ...request, data: numberToHex(1n, { size: 32 }) })).toBe(true)
	})

	it('decodes a resource type mismatch with both the packed identifier and the human-readable name', () => {
		const abi = parseAbi(['error Store_InvalidResourceType(bytes2, bytes32, string)'])
		const data = encodeErrorResult({ abi, errorName: 'Store_InvalidResourceType', args: ['0x7462', tableId, 'items'] })
		expect(decodeErrorResult({ abi: action.abi, data }).args).toEqual(['0x7462', tableId, 'items'])
	})

	it('keeps byte slice diagnostics in data, start and end order', () => {
		const abi = parseAbi(['error Slice_OutOfBounds(bytes, uint256, uint256)'])
		const data = encodeErrorResult({ abi, errorName: 'Slice_OutOfBounds', args: ['0x010203', 2n, 7n] })
		expect(decodeErrorResult({ abi: action.abi, data }).args).toEqual(['0x010203', 2n, 7n])
	})

	it('distinguishes a dynamic field limit from the total field limit for equal counts', () => {
		const abi = parseAbi([
			'error FieldLayout_TooManyDynamicFields(uint256,uint256)',
			'error FieldLayout_TooManyFields(uint256,uint256)',
		])
		for (const errorName of ['FieldLayout_TooManyDynamicFields', 'FieldLayout_TooManyFields'] as const) {
			const data = encodeErrorResult({ abi, errorName, args: [9n, 8n] })
			expect(decodeErrorResult({ abi: action.abi, data }).errorName).toBe(errorName)
		}
	})

	it('identifies marker-only schema ordering failures without any argument words', () => {
		const abi = parseAbi(['error Schema_StaticTypeAfterDynamicType()'])
		const data = encodeErrorResult({ abi, errorName: 'Schema_StaticTypeAfterDynamicType' })
		expect(decodeErrorResult({ abi: action.abi, data }).errorName).toBe('Schema_StaticTypeAfterDynamicType')
	})
})
