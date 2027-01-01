import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { type EIP1193RequestFn, numberToHex } from 'viem'
import { expect, it } from 'vitest'
import { ethMethodToCacheKey } from '../internal/ethMethodToCacheKey.js'
import { isCachedJsonRpcMethod } from '../internal/isCachedJsonRpcMethod.js'
import { createCachedTransport } from '../snapshot/createCachedTransport.js'
import { SnapshotManager } from '../snapshot/SnapshotManager.js'
import { createMockForkTransport } from '../test/mockTransport.js'

const STATIC = numberToHex(22_780_450n)
const HASH = `0x${'ab'.repeat(32)}`
const ADDRESS = `0x${'11'.repeat(20)}`

/** The repository's own mock upstream, with a per-instance call log. */
const counted = () => {
	const calls: string[] = []
	const upstream = createMockForkTransport()
	const request = (async (req: { method: string }) => {
		calls.push(req.method)
		return upstream.request(req as never)
	}) as unknown as EIP1193RequestFn
	return { calls, transport: { request } }
}

it('traces requests through the snapshot transport', async () => {
	const dir = fs.mkdtempSync(path.join(process.env['TRACE_DIR'] ?? os.tmpdir(), 'trace-'))
	const file = path.join(dir, 'fork.spec.ts.snap.json')
	const repeats = 10
	const scenarios = [
		{ label: 'block by number (pinned)', method: 'eth_getBlockByNumber', params: [STATIC, false] },
		{ label: 'balance (pinned)', method: 'eth_getBalance', params: [ADDRESS, STATIC] },
		{ label: 'block by hash', method: 'eth_getBlockByHash', params: [HASH, false] },
		{ label: 'block by number (latest)', method: 'eth_getBlockByNumber', params: ['latest', false] },
		// The snapshot guide says eth_call is cached when nonce, gas and gasPrice are all set, so set them.
		{
			label: 'eth_call (fully pinned)',
			method: 'eth_call',
			params: [{ to: ADDRESS, data: '0x', nonce: '0x0', gas: '0x5208', gasPrice: '0x1' }, STATIC],
		},
	] as const

	const run = async (snapshotFile: string) => {
		const rows = []
		for (const s of scenarios) {
			const { calls, transport } = counted()
			const cached = createCachedTransport(transport, new SnapshotManager(() => snapshotFile), 'onRequest')
			for (let i = 0; i < repeats; i++) {
				await cached.request({ jsonrpc: '2.0', id: i, method: s.method, params: s.params } as never)
			}
			rows.push({ label: s.label, requests: repeats, upstream: calls.length })
		}
		return rows
	}

	const firstRun = await run(file)
	const secondRun = await run(file) // fresh SnapshotManager instances, same file on disk

	// A pinned request replays even when the upstream is gone.
	const offline = createCachedTransport(
		{ request: (async () => { throw new Error('upstream is offline') }) as unknown as EIP1193RequestFn },
		new SnapshotManager(() => file),
		'onRequest',
	)
	const request = { jsonrpc: '2.0', id: 99, method: 'eth_getBlockByNumber', params: [STATIC, false] } as never
	const replayed = await offline.request(request)
	expect(replayed).toHaveProperty('number', STATIC)
	await expect(
		offline.request({ jsonrpc: '2.0', id: 1, method: 'eth_getBlockByNumber', params: ['latest', false] } as never),
	).rejects.toThrow('upstream is offline')

	// Classify every method named in the switch by probing pinned and dynamic parameters.
	const source = fs.readFileSync(new URL('../internal/isCachedJsonRpcMethod.ts', import.meta.url), 'utf8')
	const methods = [...source.matchAll(/case '(eth_\w+)':/g)].map((m) => m[1] as string)
	const probe = (method: string, tag: string) => {
		const pinned = tag === STATIC
		const tx = pinned ? { nonce: '0x0', gas: '0x1', gasPrice: '0x1' } : {}
		const params: Record<string, unknown[]> = {
			eth_getLogs: [{ fromBlock: tag, toBlock: tag }],
			eth_signTransaction: [tx],
			eth_getProof: [ADDRESS, [], tag],
			eth_getStorageAt: [ADDRESS, '0x0', tag],
		}
		const byNumber = /ByNumber|ByBlockNumber/.test(method)
		return Boolean(isCachedJsonRpcMethod({ method, params: params[method] ?? (byNumber ? [tag] : [ADDRESS, tag]) } as never))
	}
	const classes = { always: [] as string[], conditional: [] as string[], never: [] as string[] }
	for (const m of methods) {
		const [a, b] = [probe(m, STATIC), probe(m, 'latest')]
		classes[a && b ? 'always' : a ? 'conditional' : 'never'].push(m)
	}

	const key = ethMethodToCacheKey('eth_getBlockByNumber')(request)
	const snapshot = JSON.parse(fs.readFileSync(file, 'utf8'))
	const result = {
		request: { method: 'eth_getBlockByNumber', params: [STATIC, false] },
		cacheKey: key,
		storedValue: snapshot[key],
		snapshotKeys: Object.keys(snapshot),
		leftoverTempFiles: fs.readdirSync(dir).filter((f) => f.endsWith('.tmp')).length,
		firstRun,
		secondRun,
		classes,
	}
	expect(result.storedValue).toEqual(replayed)
	expect(result.leftoverTempFiles).toBe(0)
	if (process.env['TRACE_OUT']) fs.writeFileSync(process.env['TRACE_OUT'], `${JSON.stringify(result, null, 2)}\n`)
})
