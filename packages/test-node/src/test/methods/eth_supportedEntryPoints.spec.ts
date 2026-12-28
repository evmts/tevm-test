import { describe, expect, it } from 'vitest'
import { createMethodFixture } from '../methodFixture.js'

describe('eth_supportedEntryPoints', () => {
	it('replays the ordered list of entry points after reloading', async ({ onTestFinished }) => {
		const { request, upstream, reopen } = createMethodFixture(onTestFinished)
		const query = { method: 'eth_supportedEntryPoints', params: [] } as const
		const addresses = [`0x${'22'.repeat(20)}`, `0x${'11'.repeat(20)}`]
		upstream.mockResolvedValueOnce(addresses)

		expect(await request(query)).toEqual(addresses)
		expect(await reopen().request(query)).toEqual(addresses)
		expect(upstream.mock.calls.map(([args]) => args)).toEqual([query])
	})
})
