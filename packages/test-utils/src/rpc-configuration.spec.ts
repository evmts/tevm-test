import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getAlchemyUrl, normalizeRpcUrl } from './getAlchemyUrl.js'

const { http, limit, balance } = vi.hoisted(() => ({
	http: vi.fn((url: string) => ({ url })),
	limit: vi.fn((endpoint: { url: string }, options: { browser: boolean; requestsPerSecond: number }) => ({
		endpoint,
		options,
	})),
	balance: vi.fn((pool: unknown[]) => (config: { chain: { id: number }; retryCount: number }) => ({ pool, config })),
}))

// Never create a network transport. Capture the configuration at each boundary.
vi.mock('viem', () => ({ http }))
vi.mock('viem/chains', () => ({ mainnet: { id: 1 }, optimism: { id: 10 } }))
vi.mock('@ponder/utils', () => ({ loadBalance: balance, rateLimit: limit }))

const main = 'TEVM_RPC_URLS_MAINNET'
const rollup = 'TEVM_RPC_URLS_OPTIMISM'
const key = 'TEVM_TEST_ALCHEMY_KEY'

beforeEach(() => {
	vi.resetModules()
	vi.clearAllMocks()
	vi.stubEnv(key, 'synthetic')
	vi.stubEnv(main, 'https://main.invalid')
	vi.stubEnv(rollup, 'https://rollup.invalid')
	vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
	vi.unstubAllEnvs()
	vi.restoreAllMocks()
})

describe('Alchemy URL configuration', () => {
	it('resolves an environment override on each call', () => {
		expect(getAlchemyUrl('base')).toBe('https://base-mainnet.g.alchemy.com/v2/synthetic')
		vi.stubEnv(key, 'changed')
		expect(getAlchemyUrl('base')).toBe('https://base-mainnet.g.alchemy.com/v2/changed')
	})

	it('gives explicit credentials precedence without changing later calls', () => {
		expect(getAlchemyUrl('mainnet', 'per-call')).toBe('https://eth-mainnet.g.alchemy.com/v2/per-call')
		expect(getAlchemyUrl('mainnet')).toBe('https://eth-mainnet.g.alchemy.com/v2/synthetic')
	})

	it('defaults both optional parameters independently', () => {
		expect(getAlchemyUrl()).toBe('https://opt-mainnet.g.alchemy.com/v2/synthetic')
		expect(console.warn).not.toHaveBeenCalled()
	})

	it('warns about the shared fallback without printing it in test output', () => {
		vi.stubEnv(key, undefined)
		getAlchemyUrl('base')
		expect(vi.mocked(console.warn).mock.calls.length).toBe(1)
	})

	it('treats an empty environment key as unset', () => {
		vi.stubEnv(key, undefined)
		const fallback = getAlchemyUrl('base')
		vi.stubEnv(key, '')
		// Compare as a boolean so a failure does not print the shared key.
		expect(getAlchemyUrl('base') === fallback).toBe(true)
		expect(vi.mocked(console.warn).mock.calls.length).toBe(2)
	})

	it('does not warn or require environment configuration for a supplied key', () => {
		vi.stubEnv(key, undefined)
		getAlchemyUrl('mainnet', 'only-explicit')
		expect(vi.mocked(console.warn).mock.calls.length).toBe(0)
	})
})

describe('legacy URL rewriting boundaries', () => {
	it('rewrites a bare host without a trailing slash', () => {
		expect(normalizeRpcUrl('http://arb-mainnet.alchemyapi.io')).toBe('http://arb-mainnet.g.alchemy.com')
	})

	it('preserves a second legacy hostname inside the path and query', () => {
		const suffix = '/v2/a%2Fb?next=https://eth-mainnet.alchemyapi.io/test#fragment'
		expect(normalizeRpcUrl(`https://base-mainnet.alchemyapi.io${suffix}`)).toBe(
			`https://base-mainnet.g.alchemy.com${suffix}`,
		)
	})

	it('does not rewrite a retired host embedded in an unrelated query', () => {
		const url = 'https://proxy.invalid/?url=https://opt-mainnet.alchemyapi.io/v2/demo'
		expect(normalizeRpcUrl(url)).toBe(url)
	})

	it('does not opt WebSocket transports into an HTTP endpoint migration', () => {
		const url = 'wss://opt-mainnet.alchemyapi.io/v2/demo'
		expect(normalizeRpcUrl(url)).toBe(url)
	})

	it('does not rewrite a custom port as if it were a standard hosted endpoint', () => {
		const url = 'https://opt-mainnet.alchemyapi.io:8443/v2/demo'
		expect(normalizeRpcUrl(url)).toBe(url)
	})

	it('requires exactly one routing label on the retired domain', () => {
		for (const label of ['', 'nested.route.']) {
			const url = `https://${label}alchemyapi.io/v2/demo`
			expect(normalizeRpcUrl(url)).toBe(url)
		}
	})
})

describe('offline transport assembly', () => {
	it('trims CSV entries and drops blanks before constructing transports', async () => {
		vi.stubEnv(main, ',   https://a.invalid , ,\thttps://b.invalid\n,')
		await import('./transports.js')
		expect(http.mock.calls.flat()).toEqual(['https://a.invalid', 'https://b.invalid', 'https://rollup.invalid'])
	})

	it('migrates both network lists after trimming and before HTTP construction', async () => {
		vi.stubEnv(main, ' https://eth-mainnet.alchemyapi.io/v2/test ')
		vi.stubEnv(rollup, 'http://opt-mainnet.alchemyapi.io/v2/test')
		await import('./transports.js')
		expect(http.mock.calls.flat()).toEqual([
			'https://eth-mainnet.g.alchemy.com/v2/test',
			'http://opt-mainnet.g.alchemy.com/v2/test',
		])
	})

	it('applies the documented rate limit separately to every HTTP endpoint', async () => {
		vi.stubEnv(main, 'https://a.invalid,https://b.invalid')
		await import('./transports.js')
		expect(limit).toHaveBeenCalledTimes(3)
		for (const [index, [endpoint, options]] of limit.mock.calls.entries()) {
			expect(endpoint).toBe(http.mock.results[index]?.value)
			expect(options).toEqual({ browser: false, requestsPerSecond: 150 })
		}
	})

	it('passes only the corresponding limited endpoints to each chain pool', async () => {
		vi.stubEnv(rollup, 'https://first.invalid,https://second.invalid')
		await import('./transports.js')
		const [a, b, c] = limit.mock.results
		expect(balance.mock.calls).toEqual([[[a?.value]], [[b?.value, c?.value]]])
	})

	it('binds each exported transport to the intended chain with three retries', async () => {
		const { transports } = await import('./transports.js')
		expect(transports.mainnet).toMatchObject({ config: { chain: { id: 1 }, retryCount: 3 } })
		expect(transports.optimism).toMatchObject({ config: { chain: { id: 10 }, retryCount: 3 } })
	})

	it('warns only for the missing network and keeps the other pool usable', async () => {
		vi.stubEnv(main, undefined)
		await import('./transports.js')
		expect(vi.mocked(console.warn).mock.calls).toEqual([['TEVM_RPC_URLS_MAINNET is not set']])
		expect(balance.mock.calls[0]?.[0]).toEqual([])
		expect(http.mock.calls).toEqual([['https://rollup.invalid']])
	})

	it('does not construct a fallback HTTP client for whitespace-only configuration', async () => {
		vi.stubEnv(main, ' , , ')
		vi.stubEnv(rollup, '\n\t')
		await import('./transports.js')
		expect(http).not.toHaveBeenCalled()
		expect(balance.mock.calls).toEqual([[[]], [[]]])
		expect(console.warn).toHaveBeenCalledWith('TEVM_RPC_URLS_OPTIMISM is not set')
		expect(console.warn).toHaveBeenCalledWith('TEVM_RPC_URLS_MAINNET is not set')
	})

	it('reads configuration once for the lifetime of an imported module', async () => {
		const original = await import('./transports.js')
		vi.stubEnv(main, 'https://changed.invalid')
		const again = await import('./transports.js')
		expect(again.transports.mainnet).toBe(original.transports.mainnet)
		expect(http).toHaveBeenCalledTimes(2)
		vi.resetModules()
		const fresh = await import('./transports.js')
		expect(fresh.transports.mainnet).not.toBe(original.transports.mainnet)
		expect(http).toHaveBeenCalledWith('https://changed.invalid')
	})
})
