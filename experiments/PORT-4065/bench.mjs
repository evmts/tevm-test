// Today's docs build vs this page, in the same Chrome. Needs `docs/dist/public` (pnpm docs:build).
// Prints JSON. ROUNDS=30 by default.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { brotliCompressSync, constants } from 'node:zlib'
import { launch, serve } from './browser.mjs'
import { extractExamples, repo } from './extract.mjs'
import { offlineExamples } from './mutants.mjs'

const rounds = Number(process.env.ROUNDS ?? 30)
const quantile = (xs, q) =>
	Math.round([...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(q * xs.length))] * 10) / 10
const summary = (xs) => ({ n: xs.length, p50: quantile(xs, 0.5), p95: quantile(xs, 0.95), max: quantile(xs, 1) })
const browser = await launch()
const report = { chrome: browser.version(), rounds }

// Same transfer encoding for both sites.
const publicDir = join(repo, 'docs/dist/public')
if (!existsSync(publicDir)) throw new Error('build the current docs first: pnpm docs:build')
for (const f of readdirSync(publicDir, { recursive: true }))
	if (/\.(js|css|html)$/.test(f) && !existsSync(join(publicDir, `${f}.br`)))
		writeFileSync(
			join(publicDir, `${f}.br`),
			brotliCompressSync(readFileSync(join(publicDir, f)), { params: { [constants.BROTLI_PARAM_QUALITY]: 9 } }),
		)

async function open(url, { throttle } = {}) {
	const context = await browser.newContext()
	const page = await context.newPage()
	const cdp = await context.newCDPSession(page)
	await cdp.send('Network.enable')
	if (throttle) {
		// Lighthouse's mobile profile. Network only: no CPU throttling is applied.
		await cdp.send('Network.emulateNetworkConditions', {
			offline: false,
			latency: 150,
			downloadThroughput: (1.6e6 / 8) * 0.9,
			uploadThroughput: 750e3 / 8,
		})
	}
	await page.goto(url, { waitUntil: 'load' })
	return { page, close: () => context.close() }
}

const current = await serve(publicDir)
report.current = {}
for (const e of extractExamples()) {
	const route = e.page.replace('docs/src/pages', '').replace('.mdx', '')
	if (report.current[route]) continue
	const path = existsSync(join(publicDir, `${route}.html`)) ? `${route}.html` : `${route}/index.html`
	const before = current.sent()
	const s = await open(current.url + path.slice(1))
	await s.page.waitForTimeout(500)
	report.current[route] = {
		transferKB: Math.round((current.sent() - before) / 1024),
		shownExamples: await s.page.evaluate((name) => document.body.textContent.includes(name), e.name),
		runControls: await s.page.locator('textarea, [contenteditable=true], iframe, .tevm-playground').count(),
	}
	await s.close()
}
current.close()

const site = await serve()
const cold = async (throttle, samples) => {
	const times = []
	let transfer
	for (let i = 0; i < samples; i++) {
		const start = site.sent()
		const s = await open(site.url, { throttle })
		await s.page.waitForSelector('html[data-ready]')
		const before = site.sent()
		times.push(
			await s.page.evaluate(async () => {
				const t = performance.now()
				document.querySelector('#simpleContract-spec-ts button').click()
				while (!/passed|failed/.test(document.querySelector('#simpleContract-spec-ts .status').textContent))
					await new Promise((r) => setTimeout(r, 5))
				return performance.now() - t
			}),
		)
		transfer = {
			pageKB: Math.round((before - start) / 1024),
			onFirstRunKB: Math.round((site.sent() - before) / 1024),
		}
		await s.close()
	}
	return { ...summary(times), ...transfer }
}
report.candidate = { coldFirstVerdictMs: await cold(false, 10), coldFirstVerdictSlow4gMs: await cold(true, 3) }

const s = await open(site.url)
await s.page.waitForSelector('html[data-ready]')
const warm = {}
for (const e of offlineExamples())
	warm[e.name] = summary(
		await s.page.evaluate(
			async ([code, name, n]) => {
				await window.engine.run(code, name)
				const out = []
				for (let i = 0; i < n; i++) {
					const t = performance.now()
					await window.engine.run(code, name)
					out.push(performance.now() - t)
				}
				return out
			},
			[e.code, e.name, rounds],
		),
	)
report.candidate.warmRunMs = warm
report.candidate.keystrokeToVerdictMs = summary(
	await s.page.evaluate(async (n) => {
		const section = document.querySelector('#events-spec-ts')
		const [editor, status] = [section.querySelector('textarea'), section.querySelector('.status')]
		const out = []
		for (let i = 0; i < n; i++) {
			const failing = i % 2 === 0
			const t = performance.now()
			editor.value = failing
				? editor.value.replace('.withEventArgs(100n)', '.withEventArgs(101n)')
				: editor.value.replace('.withEventArgs(101n)', '.withEventArgs(100n)')
			editor.dispatchEvent(new Event('input'))
			while (!status.textContent.includes(failing ? '1 of 6 failed' : '6 passed'))
				await new Promise((r) => setTimeout(r, 4))
			out.push(performance.now() - t)
		}
		return out
	}, rounds),
)
await browser.close()
site.close()
console.log(JSON.stringify(report, null, '\t'))
