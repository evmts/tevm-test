import { PREFUNDED_ACCOUNTS } from '@tevm/utils'
import { describe, expect, it } from 'vitest'
import { createMethodFixture } from '../methodFixture.js'

describe('eth_sign', () => {
	it('replays only the recorded address and message after reloading', async ({ onTestFinished }) => {
		const { request, upstream, reopen } = createMethodFixture(onTestFinished)
		const method = 'eth_sign'
		const address = PREFUNDED_ACCOUNTS[0].address
		const original = { method, params: [address, '0xaa'] } as const
		const otherMessage = { method, params: [address, '0xbb'] } as const
		const otherAccount = { method, params: [PREFUNDED_ACCOUNTS[1].address, '0xaa'] } as const
		upstream.mockResolvedValueOnce('0x11').mockResolvedValueOnce('0x22').mockResolvedValueOnce('0x33')

		expect(await request(original)).toBe('0x11')
		const replay = reopen()
		expect(await replay.request(original)).toBe('0x11')
		expect(await replay.request(otherMessage)).toBe('0x22')
		expect(await replay.request(otherAccount)).toBe('0x33')
		expect(upstream.mock.calls.map(([args]) => args)).toEqual([original, otherMessage, otherAccount])
	})
})
