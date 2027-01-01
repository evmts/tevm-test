// Runs the built page in headless Chrome. `parity` needs the oracle written by `npm run oracle`.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { after, before, test } from 'node:test'
import { launch, serve } from '../browser.mjs'
import { here } from '../extract.mjs'
import { allMutants, offlineExamples } from '../mutants.mjs'

let server
let browser
let page
const pageErrors = []
const run = (code, file = 'case.spec.ts') => page.evaluate(([c, f]) => window.engine.run(c, f), [code, file])
const inTest = (body, imports = 'expect, it') =>
	`import { ${imports} } from 'vitest'\nit('t', async () => {\n${body}\n})\n`

before(async () => {
	server = await serve()
	browser = await launch()
	page = await browser.newPage()
	page.on('pageerror', (e) => pageErrors.push(e.message))
	await page.goto(server.url)
	await page.waitForSelector('html[data-ready]')
})
after(async () => {
	await browser?.close()
	server?.close()
})

// Vitest reports `Name: message\n    at …` with source-mapped positions.
function oracleVerdicts() {
	const report = JSON.parse(readFileSync(join(here, 'dist/oracle.json'), 'utf8'))
	return new Map(
		report.testResults.map((file) => {
			const name = basename(file.name)
			const tests = file.assertionResults.map((a) => {
				const failure = a.failureMessages[0]
				const at = failure?.match(new RegExp(`${name.replaceAll('.', '\\.')}:(\\d+):`))
				return {
					name: [...a.ancestorTitles, a.title].join(' > '),
					state: a.status === 'passed' ? 'pass' : a.status === 'failed' ? 'fail' : 'skip',
					message: failure?.split(/\n\s+at /)[0].replace(/^\w*Error: /, ''),
					line: at && Number(at[1]),
				}
			})
			return [name, tests]
		}),
	)
}

test('parity: every documented example and every mutant gets the verdict Vitest gives it', async (t) => {
	const oracle = oracleVerdicts()
	const cases = [...offlineExamples(), ...allMutants()]
	const count = { files: 0, tests: 0, failing: 0, message: 0, line: 0, lineOnlyHere: 0 }
	const wrong = []
	for (const c of cases) {
		const expected = oracle.get(c.name)
		assert.ok(expected, `no oracle verdict for ${c.name}`)
		const { tests } = await run(c.code, c.name)
		count.files++
		assert.deepEqual(
			tests.map((x) => x.name),
			expected.map((x) => x.name),
			c.name,
		)
		tests.forEach((actual, i) => {
			const want = expected[i]
			count.tests++
			if (actual.state !== want.state)
				wrong.push(
					`${c.name} ${want.name}: vitest ${want.state}, browser ${actual.state} ${actual.errors[0]?.message ?? want.message}`,
				)
			if (want.state !== 'fail' || actual.state !== 'fail') return
			count.failing++
			if (actual.errors[0].message === want.message) count.message++
			else
				t.diagnostic(
					`message differs in ${c.name}: ${JSON.stringify([want.message, actual.errors[0].message]).slice(0, 400)}`,
				)
			if (!want.line && actual.errors[0].line) count.lineOnlyHere++
			else if (actual.errors[0].line === want.line) count.line++
			else t.diagnostic(`line differs in ${c.name}: vitest ${want.line}, browser ${actual.errors[0].line}`)
		})
	}
	t.diagnostic(JSON.stringify(count))
	assert.deepEqual(wrong, [])
	assert.equal(count.message, count.failing, 'failure messages')
	assert.equal(count.line + count.lineOnlyHere, count.failing, 'failure lines')
	assert.ok(count.failing >= 50, 'the mutants must exercise failures, not only passes')
})

test('skipped time is visible to the code: order, Date and performance agree with a real clock', async () => {
	const { ok, tests, ms } = await run(
		inTest(`
	const seen = []
	const d0 = Date.now(), n0 = new Date(), p0 = performance.now()
	setTimeout(() => seen.push('late'), 2000)
	setTimeout(() => seen.push('early'), 500)
	setTimeout(() => seen.push('tie'), 500)
	clearTimeout(setTimeout(() => seen.push('cancelled'), 700))
	await new Promise((r) => setTimeout(r, 3000))
	expect(seen).toEqual(['early', 'tie', 'late'])
	for (const elapsed of [Date.now() - d0, Number(new Date()) - Number(n0), performance.now() - p0]) {
		expect(elapsed).toBeGreaterThanOrEqual(2999)
		expect(elapsed).toBeLessThan(3500)
	}
	expect(new Date(0).toISOString()).toBe('1970-01-01T00:00:00.000Z')
	expect(new Date() instanceof Date).toBe(true)`),
	)
	assert.ok(ok, JSON.stringify(tests))
	assert.ok(ms < 1000, `took ${ms} ms`)
})

test('a pending request is real waiting: its timeout does not fire early', async () => {
	await page.route('**/slow', async (route) => {
		await new Promise((r) => setTimeout(r, 400))
		await route.fulfill({ body: 'answer' })
	})
	const { ok, tests } = await run(
		inTest(`
	const winner = await Promise.race([
		fetch(new URL('/slow', location.href)).then((r) => r.text()),
		new Promise((r) => setTimeout(r, 5000, 'timed out')),
	])
	expect(winner).toBe('answer')`),
	)
	assert.ok(ok, JSON.stringify(tests))
})

test('mistakes are reported, and never as a pass', async () => {
	for (const [code, message] of [
		['import { it } from "vitest"\nit("x", () => { const = 1 })', /Unexpected token|SyntaxError/],
		['import { x } from "left-pad"\nimport { it } from "vitest"\nit("x", () => x())', /Cannot import "left-pad"/],
		[inTest('vi.fn()', 'it, vi'), /vi\.fn is not available in the in-browser runner/],
		['export const nothing = 1', /No test suite found/],
		['throw new Error("at module scope")', /at module scope/],
		[inTest('await Promise.reject(new Error("async"))'), /async/],
	]) {
		const { ok, tests } = await run(code)
		assert.equal(ok, false, code)
		assert.match(tests.flatMap((t) => t.errors.map((e) => e.message)).join('\n'), message)
	}
})

test('each run starts from an empty chain', async () => {
	const { code, name } = offlineExamples().find((e) => e.name === 'simpleContract.spec.ts')
	const probe = code.replace(
		'expect(data).toBe(42n)',
		'expect([data, contract.address, await client.getBlockNumber()]).toBe(0)',
	)
	assert.notEqual(probe, code)
	const [a, b] = [await run(probe, name), await run(probe, name)]
	assert.equal(a.ok, false)
	assert.deepEqual(
		a.tests.map((t) => t.errors),
		b.tests.map((t) => t.errors),
	)
})

test('a loop that never yields is stopped and the next edit still runs', async () => {
	const other = await browser.newPage()
	await other.goto(server.url)
	await other.waitForSelector('html[data-ready]')
	const [stuck, next] = await other.evaluate(
		async ([loop, fine]) => {
			const { createEngine } = await import('./engine.js')
			const engine = createEngine({ deadline: 1500 })
			await engine.warm()
			return [await engine.run(loop, 'a.spec.ts'), await engine.run(fine, 'b.spec.ts')]
		},
		[inTest('while (true);'), inTest('expect(1).toBe(1)')],
	)
	await other.close()
	assert.match(stuck.tests[0].errors[0].message, /Stopped after 1\.5 s/)
	assert.equal(next.ok, true)
})

test('only the newest of several quick edits is run', async () => {
	const results = await page.evaluate(
		(codes) => Promise.all(codes.map((c) => window.engine.run(c, 'a.spec.ts'))),
		[1, 2, 3, 4].map((n) => inTest(`expect('edit ${n}').toBe('')`)),
	)
	assert.deepEqual(
		results.map((r) => r?.tests[0].errors[0].message.includes('edit') ?? null),
		[true, null, null, true],
	)
	assert.match(results[3].tests[0].errors[0].message, /edit 4/)
})

test('reader flow: edit an example by keyboard, see it fail, jump to the line, reset', async () => {
	const section = page.locator('#events-spec-ts')
	const editor = section.getByLabel('Editable source of events.spec.ts')
	await section.getByRole('button', { name: 'Run' }).click()
	await section.locator('.status', { hasText: '6 passed' }).waitFor()
	await editor.evaluate((node) => {
		const at = node.value.indexOf('.withEventArgs(100n)') + '.withEventArgs('.length
		node.focus()
		node.setSelectionRange(at, at + 3)
	})
	await page.keyboard.type('101')
	await section.locator('.status', { hasText: '1 of 6 failed' }).waitFor()
	assert.match(await section.locator('li.fail pre').textContent(), /101/)
	await section.getByRole('button', { name: /Go to line/ }).click()
	assert.match(
		await editor.evaluate((n) => n.value.slice(n.selectionStart, n.selectionEnd)),
		/withEventArgs\(101n\)|expect\(/,
	)
	await section.getByRole('button', { name: 'Reset' }).click()
	await section.locator('.status', { hasText: '6 passed' }).waitFor()
	assert.deepEqual(pageErrors, [])
})
