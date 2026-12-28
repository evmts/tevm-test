import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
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

test('counts are safe integers and seeds fit the 32-bit generator', () => {
	for (const name of ['--trials', '--snapshot-steps']) {
		assert.throws(() => readIntFlag(name, 1, [name, '9007199254740993']), /Invalid/)
	}
	assert.equal(readIntFlag('--seed', 42, ['--seed', '0']), 0)
	assert.equal(readIntFlag('--seed', 42, ['--seed', '0xffffffff']), 0xffffffff)
	for (const seed of ['', '  ', '-1', '0.5', '4294967296', '0x100000001']) {
		assert.throws(() => readIntFlag('--seed', 42, ['--seed', seed]), /Invalid --seed value/)
	}
})

test('the differential fuzzer rejects the same options', () => {
	const script = fileURLToPath(new URL('./fuzz-differential.mjs', import.meta.url))
	for (const args of [['--seed'], ['--seed', '0x100000000'], ['--trials', '9007199254740993']]) {
		const { status, stderr } = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' })
		assert.equal(status, 1)
		assert.match(stderr, new RegExp(`Invalid ${args[0]} value`))
	}
})
