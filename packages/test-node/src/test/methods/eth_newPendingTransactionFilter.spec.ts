import { describe, expect, it } from 'vitest'
import { createMethodFixture } from '../methodFixture.js'

describe('eth_newPendingTransactionFilter', () => {
	it('creates a fresh pending transaction filter without recording either ID', async ({ onTestFinished }) => {
		const { request, upstream, expectUncached } = createMethodFixture(onTestFinished)
		const create = { method: 'eth_newPendingTransactionFilter' } as const
		upstream.mockResolvedValueOnce('0x51').mockResolvedValueOnce('0x52')

		expect(await request(create)).toBe('0x51')
		expect(await request(create)).toBe('0x52')
		expect(upstream.mock.calls.map(([args]) => args)).toEqual([create, create])
		await expectUncached()
	})
})
