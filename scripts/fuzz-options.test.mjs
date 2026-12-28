import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createSeededRng, readIntFlag } from './fuzz-options.mjs'

test('only absent flags use their default', () => {
	assert.equal(readIntFlag('--seed', 77, []), 77)
	assert.equal(readIntFlag('--seed', 77, ['--seed', '0x2a']), 42)
	assert.equal(readIntFlag('--trials', 77, ['--trials', '10', '--trials', '99']), 10)
	for (const args of [[], ['0'], ['-1'], ['0.5'], ['--seed'], ['Infinity']]) {
		assert.throws(() => readIntFlag('--trials', 77, ['--trials', ...args]), /Invalid --trials value/)
	}
})

test('seeded trials retain their historical sequence', () => {
	const draw = (seed) => {
		const rng = createSeededRng(seed)
		return Array.from({ length: 3 }, () => rng() * 2 ** 32)
	}
	assert.deepEqual(draw(42), [2581720956, 1925393290, 3661312704])
	assert.deepEqual(draw(42), draw(42))
	assert.notDeepEqual(draw(42), draw(43))
})
