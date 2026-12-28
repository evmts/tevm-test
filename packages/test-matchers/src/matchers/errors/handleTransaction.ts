import { BaseError, RevertError } from '@tevm/errors'
import type { AbiError } from 'abitype'
import {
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

// "execution reverted" and a bare "revert" are how nodes report an EVM revert.
const REVERT_MESSAGE = /execution reverted|\brevert\b/i

const isRevertCause = (cause: unknown): boolean =>
	cause instanceof ExecutionRevertedError ||
	cause instanceof ContractFunctionRevertedError ||
	cause instanceof RevertError

const parseError = (error: unknown) => {
	// Transport errors can mention a revert too, so require more than the word itself.
	const isRevert =
		(error instanceof BaseError || error instanceof ViemBaseError) &&
		error.message.includes('revert') &&
		(REVERT_MESSAGE.test(error.message) ||
			Boolean(error.walk?.(isRevertCause)) ||
			extractRevertData(error) !== undefined)

	// Return early if it's not a revert
	if (!isRevert) {
		return {
			isRevert: false,
			isError: true,
			revertReason: undefined,
		}
	}

	let decodedRevertData: DecodeErrorResultReturnType | undefined
	let rawRevertData: Hex | undefined

	// Get the decoded data directly if it's available
	const revertData = extractRevertData(error)
	if (isHex(revertData)) {
		rawRevertData = revertData
	} else {
		decodedRevertData = revertData
	}

	const { revertString, revertReason } = extractRevertStringAndReason(rawRevertData, decodedRevertData)

	return {
		isRevert: true,
		isError: false,
		rawRevertData,
		decodedRevertData,
		revertString,
		revertReason,
	}
}

// End goal here is to extract either:
// - ContractFunctionRevertedError (.data): decoded data, e.g. from viem `writeContract` or tevm `contractHandler`
// - RevertError (.raw): raw data from tevm after we failed to decode it in `contractHandler`
// - Error (.data.data): raw data from tevm `callProcedure` that wasn't decoded (could be from viem `sendTransaction` or `estimateGas` as well)
const extractRevertData = (error: unknown): DecodeErrorResultReturnType | Hex | undefined => {
	if (!error) return undefined

	const isRevertError = (err: unknown): boolean => {
		return (
			err instanceof ContractFunctionRevertedError ||
			((err instanceof ViemBaseError || err instanceof BaseError) &&
				err.message.includes('execution reverted') &&
				('data' in err || 'raw' in err))
		)
	}

	const revertError = (
		isRevertError(error)
			? error
			: error instanceof ViemBaseError || error instanceof BaseError
				? error.walk?.(isRevertError) || error.walk?.()
				: {}
	) as ContractFunctionRevertedError | RevertError | { data: { data: Hex } } | Hex | undefined

	if (!revertError) return undefined
	if (typeof revertError === 'string' && isHex(revertError)) return revertError

	const data: unknown = 'data' in revertError ? revertError.data : undefined
	const nestedData: unknown = typeof data === 'object' && data !== null && 'data' in data ? data.data : undefined
	const raw: unknown = 'raw' in revertError ? revertError.raw : undefined
	// An error without usable data must not be mistaken for decoded data.
	return [data, nestedData, raw].find(isRevertData)
}

const isRevertData = (value: unknown): value is DecodeErrorResultReturnType | Hex =>
	isHex(value) || (typeof value === 'object' && value !== null && 'errorName' in value && 'abiItem' in value)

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
	if (rawData && rawData !== '0x' && rawData.startsWith(REVERT_STRING_SELECTOR)) {
		const rawDataString = `0x${rawData.slice(REVERT_STRING_SELECTOR.length)}` as Hex
		return decodeAbiParameters([{ type: 'string' }], rawDataString)[0]
	}

	return undefined
}

const formatNonStringRevertReason = (rawData?: Hex, decodedData?: DecodeErrorResultReturnType) => {
	if (decodedData) {
		// if (decodedData.errorName === 'Error') return `revert: ${decodedData.args?.[0]}`
		const prefix = `custom error: ${decodedData.errorName}`
		const argTypes = (decodedData.abiItem as AbiError).inputs.map((i) => i.type).join(', ')
		if (!decodedData.args) return `${prefix}(${argTypes})`

		const argValues = Array.isArray(decodedData.args)
			? decodedData.args.map((v) => (typeof v === 'bigint' ? v.toString() : JSON.stringify(v))).join(', ')
			: String(decodedData.args)
		return `${prefix}(${argTypes})\n${Array.from({ length: prefix.length })
			.map(() => ' ')
			.join('')}(${argValues})`
	}

	if (!rawData || rawData === '0x') return undefined
	return `custom error: ${rawData.slice(0, 10)}`
}
