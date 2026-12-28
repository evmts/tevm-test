import { describe, expect, it } from 'vitest'
import { createMethodFixture } from '../methodFixture.js'

describe('eth_uninstallFilter', () => {
	it('forwards both attempts to remove a filter without recording the results', async ({ onTestFinished }) => {
		const { request, upstream, expectUncached } = createMethodFixture(onTestFinished)
		const create = { method: 'eth_newBlockFilter' } as const
		upstream.mockResolvedValueOnce('0x61').mockResolvedValueOnce(true).mockResolvedValueOnce(false)

		const id = await request(create)
		expect(id).toBe('0x61')
		const remove = { method: 'eth_uninstallFilter', params: [id] } as const
		expect(await request(remove)).toBe(true)
		expect(await request(remove)).toBe(false)
		expect(upstream.mock.calls.map(([args]) => args)).toEqual([create, remove, remove])
		await expectUncached()
	})
})
