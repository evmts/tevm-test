import { describe, expect, it } from 'vitest'
import { createMethodFixture } from '../methodFixture.js'

describe('eth_newFilter', () => {
	it('creates a fresh filter for each identical request without recording either ID', async ({ onTestFinished }) => {
		const { request, upstream, expectUncached } = createMethodFixture(onTestFinished)
		const create = { method: 'eth_newFilter', params: [{ fromBlock: 'latest' }] } as const
		upstream.mockResolvedValueOnce('0x41').mockResolvedValueOnce('0x42')

		expect(await request(create)).toBe('0x41')
		expect(await request(create)).toBe('0x42')
		expect(upstream.mock.calls.map(([args]) => args)).toEqual([create, create])
		await expectUncached()
	})
})
