import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { type Hex, numberToHex } from 'viem'
import { createTestSnapshotClient } from '../../packages/test-node/src/createTestSnapshotClient.js'
import { ethMethodToCacheKey } from '../../packages/test-node/src/internal/ethMethodToCacheKey.js'
import { isCachedJsonRpcMethod } from '../../packages/test-node/src/internal/isCachedJsonRpcMethod.js'

type Rpc = { method: string; params?: any }
export type Request = (rpc: Rpc) => Promise<any>
export type Client = ReturnType<typeof createTestSnapshotClient>
/** Must be re-runnable: everything it changes has to live in the client it is given. */
export type Scenario<T> = (client: Client) => Promise<T>

const isFact = (rpc: Rpc) => isCachedJsonRpcMethod(rpc as any)
const keyOf = (rpc: Rpc) => ethMethodToCacheKey(rpc.method as any)({ ...rpc, jsonrpc: '2.0' } as any)
const withoutBlock = (key: string) => JSON.stringify(JSON.parse(key).slice(0, -1))
const digest = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 32)
const PIN = '["pin"]'
const ZERO = `0x${'0'.repeat(64)}`
/** Guesses steer a throwaway execution. They are never stored and never returned. */
const blind: Record<string, unknown> = {
	eth_getCode: '0x',
	eth_getStorageAt: ZERO,
	eth_getProof: {
		balance: '0xffffffffffffffffffffffff',
		nonce: '0x0',
		codeHash: '0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470',
		storageHash: ZERO,
	},
}

/**
 * One append-only file of chain facts for every test, process and block. `run` executes a scenario
 * on guesses, fetches all the facts it lacked together, and repeats. Only an execution answered
 * entirely by facts is returned.
 */
export class Capsule {
	/** Lines that failed their checksum. They become misses, never answers. */
	rejected = 0
	readonly facts = new Map<string, string>()
	/** Each fact at whichever block was seen last: a good guess for another block. */
	readonly #similar = new Map<string, string>()
	readonly #path: string
	readonly #upstream: Request | undefined

	constructor(path: string, upstream?: Request) {
		this.#path = path
		this.#upstream = upstream
		this.#load()
	}

	/** Runs at `blockTag`, or at the first head this file recorded. */
	async run<T>(scenario: Scenario<T>, blockTag?: bigint) {
		const block = blockTag === undefined ? await this.#head() : numberToHex(blockTag)
		await this.#boot(block)
		let rounds = 0
		// Learning almost nothing twice means a pointer chase or a failing upstream: finish live.
		for (let thin = 0; this.#upstream && thin < 2; rounds++) {
			const misses = new Map<string, Rpc>()
			let replayable = true
			const client = this.#client(block, async (rpc) => {
				if (isFact(rpc)) return this.#guess(rpc, misses)
				replayable = false
				throw new Error(`${rpc.method} is not sent while exploring`)
			})
			const [outcome] = await Promise.allSettled([scenario(client)])
			if (misses.size === 0) {
				if (!replayable) break
				if (outcome.status === 'rejected') throw outcome.reason
				return { value: outcome.value, block, rounds }
			}
			const known = this.facts.size
			await Promise.allSettled([...misses.values()].map((rpc) => this.#fact(rpc)))
			thin = this.facts.size - known <= 2 ? thin + 1 : 0
		}
		const client = this.#client(block, async (rpc) => (isFact(rpc) ? this.#fact(rpc) : this.#ask(rpc)))
		return { value: await scenario(client), block, rounds }
	}

	#client(block: Hex, request: Request): Client {
		return createTestSnapshotClient({
			fork: { transport: { request } as any, blockTag: BigInt(block) },
			test: { resolveSnapshotPath: () => `${this.#path}.unused`, autosave: 'onSave' },
		})
	}

	async #ask(rpc: Rpc): Promise<any> {
		if (this.#upstream) return this.#upstream(rpc)
		throw new Error(`Not recorded: ${rpc.method} ${JSON.stringify(rpc.params)} (${this.rejected} corrupt lines)`)
	}

	async #fact(rpc: Rpc): Promise<any> {
		const key = keyOf(rpc)
		const raw = this.facts.get(key)
		if (raw) return JSON.parse(raw)
		const value = await this.#ask(rpc)
		this.#record(key, value)
		return value
	}

	#guess(rpc: Rpc, misses: Map<string, Rpc>): unknown {
		const key = keyOf(rpc)
		if (this.facts.has(key) || !(rpc.method in blind)) return this.#fact(rpc)
		misses.set(key, rpc)
		const similar = this.#similar.get(withoutBlock(key))
		if (similar) return JSON.parse(similar)
		// A guessed account has no code, so the EVM will not ask for it. Fetch both together.
		const code = { method: 'eth_getCode', params: [rpc.params[0], rpc.params.at(-1)] }
		if (rpc.method === 'eth_getProof' && !this.facts.has(keyOf(code))) misses.set(keyOf(code), code)
		return blind[rpc.method]
	}

	/** One full block answers every way TEVM asks for it. */
	async #boot(block: Hex) {
		const byNumber = (full: boolean) => ({ method: 'eth_getBlockByNumber', params: [block, full] })
		const [full] = await Promise.all([this.#fact(byNumber(true)), this.#fact({ method: 'eth_chainId' })])
		if (!full) throw new Error(`Block ${block} not found`)
		this.#record(keyOf({ method: 'eth_getBlockByHash', params: [full.hash, true] }), full)
		const transactions = full.transactions.map((tx: any) => tx.hash ?? tx)
		this.#record(keyOf(byNumber(false)), { ...full, transactions })
	}

	/** Append, then re-read: the first pin wins, so racing processes agree on one head. */
	async #head(): Promise<Hex> {
		if (!this.facts.has(PIN)) {
			const { number } = await this.#ask({ method: 'eth_getBlockByNumber', params: ['latest', false] })
			this.#append(PIN, JSON.stringify(number))
			this.#load()
		}
		return JSON.parse(this.facts.get(PIN) as string)
	}

	#record(key: string, value: unknown) {
		// `null` means "not found yet", which can change, so it is not a fact.
		if (value === null || value === undefined || this.facts.has(key)) return
		this.#learn(key, JSON.stringify(value))
		this.#append(key, JSON.stringify(value))
	}

	#append(key: string, raw: string) {
		// The leading newline isolates a line torn by an earlier crash.
		appendFileSync(this.#path, `\n${digest(key + raw)}\t${key}\t${raw}\n`)
	}

	#load() {
		this.rejected = 0
		for (const line of existsSync(this.#path) ? readFileSync(this.#path, 'utf8').split('\n') : []) {
			const [sum, key, raw] = line.split('\t')
			if (key && raw && sum === digest(key + raw)) this.#learn(key, raw)
			else if (line) this.rejected++
		}
	}

	#learn(key: string, raw: string) {
		if (this.facts.has(key)) return
		this.facts.set(key, raw)
		this.#similar.set(withoutBlock(key), raw)
	}
}
