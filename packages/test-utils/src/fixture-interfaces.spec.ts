import {
	decodeAbiParameters,
	decodeErrorResult,
	decodeEventLog,
	decodeFunctionResult,
	encodeAbiParameters,
	encodeDeployData,
	encodeErrorResult,
	encodeEventTopics,
	encodeFunctionData,
	padHex,
	slice,
} from 'viem'
import { describe, expect, it } from 'vitest'
import { AdvancedContract, artifacts as advancedArtifacts, MathHelper } from './AdvancedContract.s.sol.js'
import { BlockReader } from './BlockReader.s.sol.js'
import { ErrorContract, artifacts as errorArtifacts } from './ErrorContract.s.sol.js'
import { TestERC20, TestERC721 } from './OZ.s.sol.js'
import { SimpleContract } from './SimpleContract.s.sol.js'

const owner = '0x0000000000000000000000000000000000000011'
const recipient = '0x0000000000000000000000000000000000000022'
const operator = '0x0000000000000000000000000000000000000033'

describe('compiled fixture integrity', () => {
	it('pairs each generated contract name with the matching creation and runtime artifact', () => {
		for (const [fixture, artifact] of [
			[AdvancedContract, advancedArtifacts.AdvancedContract],
			[MathHelper, advancedArtifacts.MathHelper],
			[ErrorContract, errorArtifacts.ErrorContract],
		] as const) {
			expect(fixture.name).toBe(artifact.contractName)
			expect(fixture.bytecode).toBe(`0x${artifact.evm.bytecode.object}`)
			expect(fixture.deployedBytecode).toBe(`0x${artifact.evm.deployedBytecode.object}`)
		}
	})

	it('embeds the helper creation program only in the advanced constructor', () => {
		const helper = MathHelper.bytecode.slice(2)
		expect(AdvancedContract.bytecode).toContain(helper)
		expect(AdvancedContract.deployedBytecode).not.toContain(helper)
	})

	it('keeps helper methods out of the parent table while routing both wrappers as writes', () => {
		expect(AdvancedContract.read).not.toHaveProperty('multiplier')
		expect(AdvancedContract.write).not.toHaveProperty('multiply')
		const external = AdvancedContract.write.callMathHelper(3n)
		const delegated = AdvancedContract.write.delegateCallMathHelper(3n)
		expect(external.abi[0].outputs).toEqual(MathHelper.write.multiply.abi[0].outputs)
		expect(delegated.abi[0].inputs).toEqual(MathHelper.write.multiply.abi[0].inputs)
		expect(encodeFunctionData(external)).not.toBe(encodeFunctionData(delegated))
	})

	it('supports constructor values spanning static fields and multiword UTF-8 data', () => {
		const text = 'Δ'.repeat(23)
		const data = encodeDeployData(AdvancedContract.deploy(7n, false, text, owner))
		const args = slice(data, (AdvancedContract.bytecode.length - 2) / 2)
		expect(decodeAbiParameters(AdvancedContract.abi[0].inputs, args)).toEqual([7n, false, text, owner])
	})

	it('aligns setter, aggregate getter and aggregate event field types', () => {
		const expected = ['uint256', 'bool', 'string', 'address']
		expect(AdvancedContract.write.setAllValues.abi[0].inputs.map((input) => input.type)).toEqual(expected)
		expect(AdvancedContract.read.getAllValues.abi[0].outputs.map((output) => output.type)).toEqual(expected)
		expect(AdvancedContract.events.AllValuesSet.abi[0].inputs.map((input) => input.type)).toEqual(expected)
	})

	it('distinguishes helper result events even when the numeric payload is identical', () => {
		const { ExternalCallResult, DelegateCallResult } = AdvancedContract.events
		const data = encodeAbiParameters([{ type: 'uint256' }], [42n])
		for (const event of [ExternalCallResult, DelegateCallResult]) {
			const [signature] = encodeEventTopics({ abi: AdvancedContract.abi, eventName: event.eventName })
			const decoded = decodeEventLog({ abi: AdvancedContract.abi, data, topics: [signature] })
			expect(decoded.eventName).toBe(event.eventName)
			expect(decoded.args).toEqual({ result: 42n })
		}
	})

	it('decodes the block reader response in number, timestamp, coinbase and base-fee order', () => {
		const data = encodeAbiParameters(
			[{ type: 'uint256' }, { type: 'uint256' }, { type: 'address' }, { type: 'uint256' }],
			[7n, 1_700_000_000n, operator, 2n ** 80n],
		)
		expect(decodeFunctionResult({ ...BlockReader.read.getBlockInfo(), data })).toEqual([
			7n,
			1_700_000_000n,
			operator,
			2n ** 80n,
		])
	})

	it('exposes a zero-argument read with no transaction or event interfaces for BlockReader', () => {
		expect(BlockReader.read.getBlockInfo()).not.toHaveProperty('args')
		expect(BlockReader.write).toEqual({})
		expect(BlockReader.events).toEqual({})
		expect(encodeDeployData(BlockReader.deploy())).toBe(BlockReader.bytecode)
	})

	it('decodes the unindexed counter value from the log data, not an indexed topic', () => {
		const event = SimpleContract.events.ValueSet()
		const topics = encodeEventTopics(event)
		expect(topics).toHaveLength(1)
		const data = encodeAbiParameters([{ type: 'uint256' }], [0n])
		expect(decodeEventLog({ abi: event.abi, data, topics: [topics[0]] }).args).toEqual({ newValue: 0n })
	})

	it('keeps independently bound counters isolated from the shared fixture', () => {
		const a = SimpleContract.withAddress(owner)
		const b = SimpleContract.withAddress(recipient)
		expect(a.read.get().to).toBe(owner)
		expect(b.write.set(3n).to).toBe(recipient)
		expect(a.events.ValueSet().address).toBe(owner)
		expect(SimpleContract.address).toBeUndefined()
	})
})

describe('token fixture interfaces', () => {
	it('keeps the same Transfer signature but different indexed layouts for ERC20 and ERC721', () => {
		const fungible = TestERC20.events.Transfer({ args: { from: owner, to: recipient } })
		const nft = TestERC721.events.Transfer({ args: { from: owner, to: recipient, tokenId: 19n } })
		const topics = encodeEventTopics(fungible)
		expect(topics).toHaveLength(3)
		expect(encodeEventTopics(nft)).toEqual([...topics, padHex('0x13')])
	})

	it('decodes a fungible approval amount outside the indexed owner and spender topics', () => {
		const event = TestERC20.events.Approval()
		const [signature] = encodeEventTopics(event)
		const data = encodeAbiParameters([{ type: 'uint256' }], [2n ** 128n])
		const log = decodeEventLog({ abi: event.abi, data, topics: [signature, padHex(owner), padHex(operator)] })
		expect(log.args).toEqual({ owner, spender: operator, value: 2n ** 128n })
	})

	it('decodes NFT approval revocation independently from the approved token address', () => {
		const event = TestERC721.events.ApprovalForAll()
		const [signature] = encodeEventTopics(event)
		const data = encodeAbiParameters([{ type: 'bool' }], [false])
		const log = decodeEventLog({ abi: event.abi, data, topics: [signature, padHex(owner), padHex(operator)] })
		expect(log.args).toEqual({ owner, operator, approved: false })
	})

	it('keeps the two safeTransferFrom selectors distinct for empty and absent receiver data', () => {
		const plain = TestERC721.write.safeTransferFrom(owner, recipient, 0n)
		const extra = TestERC721.write.safeTransferFrom(owner, recipient, 0n, '0x')
		expect(slice(encodeFunctionData(plain), 0, 4)).toBe('0x42842e0e')
		expect(slice(encodeFunctionData(extra), 0, 4)).toBe('0xb88d4fde')
	})

	it('keeps fungible and NFT transferFrom return schemas distinct for identical calldata', () => {
		const erc20 = TestERC20.write.transferFrom(owner, recipient, 7n)
		const erc721 = TestERC721.write.transferFrom(owner, recipient, 7n)
		expect(encodeFunctionData(erc20)).toBe(encodeFunctionData(erc721))
		expect(erc20.abi[0].outputs).toEqual([{ type: 'bool' }])
		expect(erc721.abi[0].outputs).toEqual([])
	})

	it('supports decoding allowance failures from a fungible transfer action alone', () => {
		const data = encodeErrorResult({
			abi: TestERC20.abi,
			errorName: 'ERC20InsufficientAllowance',
			args: [operator, 1n, 3n],
		})
		const { abi } = TestERC20.write.transferFrom(owner, recipient, 3n)
		const error = decodeErrorResult({ abi, data })
		expect(error.errorName).toBe('ERC20InsufficientAllowance')
		expect(error.args).toEqual([operator, 1n, 3n])
	})

	it('keeps the reported sender and actual owner in the correct NFT error positions', () => {
		const data = encodeErrorResult({
			abi: TestERC721.abi,
			errorName: 'ERC721IncorrectOwner',
			args: [recipient, 5n, owner],
		})
		const { abi } = TestERC721.write.transferFrom(recipient, operator, 5n)
		const error = decodeErrorResult({ abi, data })
		expect(error.errorName).toBe('ERC721IncorrectOwner')
		expect(error.args).toEqual([recipient, 5n, owner])
	})
})

describe('revert fixture interfaces', () => {
	it('routes every custom-error trigger with all declared revert signatures', () => {
		const expected = ErrorContract.abi.filter((item) => item.type === 'error')
		expect(expected).toHaveLength(3)
		for (const action of [
			ErrorContract.write.revertWithSimpleCustomError(),
			ErrorContract.write.revertWithCustomErrorSingleParam(),
			ErrorContract.write.revertWithCustomErrorMultipleParams(),
		])
			expect(action.abi.slice(1)).toEqual(expected)
	})

	it('retains standalone selector-only data for the no-argument custom error', () => {
		const data = encodeErrorResult({ abi: ErrorContract.abi, errorName: 'SimpleError' })
		expect(data).toHaveLength(10)
		const { abi } = ErrorContract.write.revertWithSimpleCustomError()
		expect(decodeErrorResult({ abi, data }).errorName).toBe('SimpleError')
	})

	it('keeps panic test entry points callable with distinct zero-argument calldata', () => {
		const calls = [
			encodeFunctionData(ErrorContract.write.panicWithAssertFailure()),
			encodeFunctionData(ErrorContract.write.panicWithArithmeticOverflow()),
			encodeFunctionData(ErrorContract.write.panicWithDivisionByZero()),
			encodeFunctionData(ErrorContract.write.panicWithArrayOutOfBounds()),
		]
		expect(calls.every((call) => call.length === 10)).toBe(true)
		expect(new Set(calls).size).toBe(4)
	})
})
