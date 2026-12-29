import { BaseError, RevertError } from '@tevm/errors'
import type { AbiError } from 'abitype'
import {
	AbiErrorSignatureNotFoundError,
	type Client,
	ContractFunctionRevertedError,
	type DecodeErrorResultReturnType,
	decodeAbiParameters,
	ExecutionRevertedError,
	type Hex,
	isHex,
	type TransactionReceipt,
	BaseError as ViemBaseError,
} from 'viem'
import { estimateGas, getTransaction, getTransactionReceipt } from 'viem/actions'
import type { ContainsTransactionAny } from '../../common/types.js'

export const handleTransaction = async (
	tx: ContainsTransactionAny | Promise<ContainsTransactionAny>,
	opts: { client?: Client | undefined },
) => {
	const { client } = opts
	let res: ContainsTransactionAny
	try {
		res = tx instanceof Promise ? await tx : tx
		if (typeof res === 'object' && 'errors' in res) throw res.errors[0]
	} catch (error) {
		return { ...parseError(error), error }
	}
	if (!client)
		throw new Error(
			"You need to pass a client if the result of the promise is a transaction hash, receipt or call result that didn't throw",
		)
	let receipt: TransactionReceipt | undefined
	if (typeof res === 'string' && isHex(res)) {
		try {
			receipt = await getTransactionReceipt(client, { hash: res })
		} catch (error) {
			// Transport errors are not EVM outcomes, even if their message mentions a revert.
			return { isRevert: false, isError: true, revertReason: undefined, error }
		}
	} else if (typeof res === 'object' && 'status' in res && 'transactionHash' in res) {
		receipt = res
	}
	if (receipt?.status === 'reverted') return recoverMinedRevert(client, receipt)
	return { isRevert: false, isError: false, revertReason: undefined, error: undefined }
}

const unknownRevert = (reason: string, error?: unknown) => ({
	isRevert: true,
	isError: false,
	rawRevertData: undefined,
	decodedRevertData: undefined,
	revertString: undefined,
	revertReason: `unknown reason (${reason})`,
	error,
})

// A mined receipt decides the outcome. Replaying against latest state can only
// supply additional detail, and can even succeed after the original revert.
const recoverMinedRevert = async (client: Client, receipt: TransactionReceipt) => {
	let transaction
	try {
		transaction = await getTransaction(client, { hash: receipt.transactionHash })
	} catch (error) {
		return unknownRevert('transaction lookup failed', error)
	}
	try {
		await estimateGas(client, {
			account: transaction.from,
			to: transaction.to,
			data: transaction.input,
			value: transaction.value,
		})
	} catch (error) {
		if (error instanceof ViemBaseError && error.walk(isRevertCause)) {
			try {
				const parsed = parseError(error)
				if (parsed.isRevert) return { ...parsed, error }
			} catch (decodeError) {
				return unknownRevert('invalid revert data', decodeError)
			}
		}
		return unknownRevert('reason lookup failed', error)
	}
	return unknownRevert('re-running the transaction on the latest state did not revert')
}

const isRevertCause = (cause: unknown): boolean =>
	cause instanceof ExecutionRevertedError ||
	cause instanceof ContractFunctionRevertedError ||
	cause instanceof RevertError

// viem can wrap any internal RPC error (-32603) in a ContractFunctionRevertedError,
// even when execution never began. The wrapper can supply a decoded reason, but
// if it has a cause, that chain must independently establish the revert.
const parseError = (error: unknown) => {
	const seen = new Set<unknown>()
	let isRevert = false
	let decodedRevertData: DecodeErrorResultReturnType | undefined
	let rawRevertData: Hex | undefined
	let cause = error
	while (cause !== null && typeof cause === 'object' && !seen.has(cause)) {
		seen.add(cause)
		if (cause instanceof ContractFunctionRevertedError) {
			// A direct revert can carry a viem decode error when the ABI
			// omits the selector. A wrapped RPC failure still has a cause.
			if (!cause.cause || (cause.cause instanceof AbiErrorSignatureNotFoundError && !cause.cause.cause)) isRevert = true
			const decoded = cause.data
			if (
				typeof decoded?.errorName === 'string' &&
				decoded.abiItem?.type === 'error' &&
				Array.isArray(decoded.abiItem.inputs)
			) {
				decodedRevertData ??= decoded
			}
		}
		if (cause instanceof RevertError || cause instanceof ExecutionRevertedError) isRevert = true
		// Some clients expose execution revert code 3 as a plain nested RPC error.
		if ('code' in cause && cause.code === 3 && (error instanceof ViemBaseError || error instanceof BaseError))
			isRevert = true
		if (isRevert || cause instanceof ContractFunctionRevertedError) {
			const data = 'data' in cause ? cause.data : undefined
			const nested = data && typeof data === 'object' && 'data' in data ? data.data : data
			const raw = 'raw' in cause ? cause.raw : undefined
			rawRevertData ??= isHex(nested) ? nested : isHex(raw) ? raw : undefined
		}
		cause = 'cause' in cause ? cause.cause : undefined
	}
	if (!isRevert) return { isRevert: false, isError: true, revertReason: undefined }

	const { revertString, revertReason } = extractRevertStringAndReason(rawRevertData, decodedRevertData)
	return { isRevert: true, isError: false, rawRevertData, decodedRevertData, revertString, revertReason }
}

const REVERT_STRING_SELECTOR = '0x08c379a0'

const extractRevertStringAndReason = (rawData?: Hex, decodedData?: DecodeErrorResultReturnType) => {
	const revertString = decodeRevertString(rawData, decodedData)
	if (revertString !== undefined) return { revertString, revertReason: `revert: ${revertString}` }

	const revertReason = formatNonStringRevertReason(rawData, decodedData)
	if (revertReason) return { revertString: undefined, revertReason }

	return { revertString: undefined, revertReason: undefined }
}

const decodeRevertString = (rawData?: Hex, decodedData?: DecodeErrorResultReturnType) => {
	if (decodedData && decodedData.errorName === 'Error') return decodedData.args?.[0] as string
	if (rawData && rawData !== '0x' && rawData.slice(0, 10).toLowerCase() === REVERT_STRING_SELECTOR) {
		const rawDataString = `0x${rawData.slice(REVERT_STRING_SELECTOR.length)}` as Hex
		try {
			return decodeAbiParameters([{ type: 'string' }], rawDataString)[0]
		} catch {
			// A truncated Error(string) proves no particular string, even an empty one.
			return undefined
		}
	}

	return undefined
}

const formatNonStringRevertReason = (rawData?: Hex, decodedData?: DecodeErrorResultReturnType) => {
	if (decodedData) {
		const prefix = `custom error: ${decodedData.errorName}`
		const argTypes = (decodedData.abiItem as AbiError).inputs.map((i) => i.type).join(', ')
		if (!decodedData.args) return `${prefix}(${argTypes})`

		const argValues = Array.isArray(decodedData.args)
			? decodedData.args
					.map((v) =>
						typeof v === 'bigint'
							? v.toString()
							: JSON.stringify(v, (_, value) => (typeof value === 'bigint' ? value.toString() : value)),
					)
					.join(', ')
			: String(decodedData.args)
		return `${prefix}(${argTypes})\n${Array.from({ length: prefix.length })
			.map(() => ' ')
			.join('')}(${argValues})`
	}

	if (!rawData || rawData === '0x' || rawData.slice(0, 10).toLowerCase() === REVERT_STRING_SELECTOR) return undefined
	return `custom error: ${rawData.slice(0, 10)}`
}
