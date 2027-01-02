import fs from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SnapshotManager } from './SnapshotManager.js'

type Batch = { writer: 'a' | 'b'; fails: boolean }

const batches: Batch[] = [
	{ writer: 'a', fails: false },
	{ writer: 'a', fails: true },
	{ writer: 'b', fails: false },
	{ writer: 'b', fails: true },
]

// Each key names the calls that edit it. Check all eight patterns in the same file.
const keys = ['000', '001', '010', '011', '100', '101', '110', '111']
const seed = { '000': false, '111': 'original' }

// Each edit commits at its writer's first successful save at or after the edit.
// Order by that commit, breaking ties by edit order. This needs no retry buffers.
const expectedFile = (history: Batch[]) => {
	const commits = history.map(({ writer }, edit) => ({
		edit,
		writer,
		commit: history.findIndex((batch, index) => index >= edit && batch.writer === writer && !batch.fails),
	}))
	const file: Record<string, unknown> = { ...seed }
	for (const { commit, edit, writer } of commits.sort((a, b) => a.commit - b.commit || a.edit - b.edit)) {
		if (commit === -1) continue
		file[`guard-${writer}`] = null
		for (const key of keys) {
			if (key[edit] === '1') file[key] = edit
		}
	}
	return file
}

describe('SnapshotManager queued retries', () => {
	let dir: string
	let file: string
	const open = () => new SnapshotManager(() => file)
	const disk = (): unknown => JSON.parse(fs.readFileSync(file, 'utf8'))

	beforeEach(() => {
		dir = fs.mkdtempSync(path.join(tmpdir(), 'tevm-queue-'))
		file = path.join(dir, 'queue.snap.json')
	})

	afterEach(() => {
		fs.rmSync(dir, { recursive: true, force: true })
	})

	const failure = new Error('cannot serialize batch')
	const poison = {
		toJSON() {
			throw failure
		},
	}

	const checkHistory = async (history: Batch[]) => {
		fs.writeFileSync(file, JSON.stringify(seed))
		const writers = { a: open(), b: open() }
		const label = JSON.stringify(history)
		const saves = history.map(({ writer, fails }, edit) => {
			const manager = writers[writer]
			for (const key of keys) {
				if (key[edit] === '1') manager.set(key, edit)
			}
			// The next batch replaces this guard without repairing the other writer.
			manager.set(`guard-${writer}`, fails ? poison : null)
			return manager.save()
		})

		const results = await Promise.allSettled(saves)
		expect(results, label).toEqual(
			history.map(({ fails }) =>
				fails ? { status: 'rejected', reason: failure } : { status: 'fulfilled', value: undefined },
			),
		)
		expect(disk(), label).toStrictEqual(expectedFile(history))

		// Repair both writers without reissuing any data edits.
		for (const writer of ['a', 'b'] as const) {
			writers[writer].set(`guard-${writer}`, null)
			await writers[writer].save()
			history.push({ writer, fails: false })
			expect(disk(), label).toStrictEqual(expectedFile(history))
		}
	}

	// 4³ schedules × 2³ edit patterns. Queue all three calls before the first write.
	it.each(batches)('matches commit order for every continuation of %o', async (first) => {
		for (const second of batches) {
			for (const third of batches) await checkHistory([first, second, third])
		}
	})

	it('retries an empty batch queued before the original failure and excludes later edits', async () => {
		const writer = open()
		const peer = open()
		writer.set('shared', 'retry')
		writer.set('bad', poison)
		const first = writer.save()
		peer.set('shared', 'peer')
		peer.set('onlyPeer', false)
		const intervening = peer.save()
		const empty = writer.save()
		writer.set('bad', null)
		const repaired = writer.save()
		writer.set('shared', 'future')

		const results = await Promise.allSettled([first, intervening, empty, repaired])
		expect(results).toEqual([
			{ status: 'rejected', reason: failure },
			{ status: 'fulfilled', value: undefined },
			{ status: 'rejected', reason: failure },
			{ status: 'fulfilled', value: undefined },
		])
		expect(disk()).toStrictEqual({ shared: 'retry', onlyPeer: false, bad: null })
		expect(writer.get('shared')).toBe('future')
		await writer.save()
		expect(open().get('shared')).toBe('future')
	})
})
