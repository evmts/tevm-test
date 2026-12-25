// Shared browser harness: static server for the built page plus headless Chrome.
// Playwright is not a workspace dependency; point PLAYWRIGHT at an install if it is not resolvable.
import { existsSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, normalize } from 'node:path'
import { here } from './extract.mjs'

const types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json' }

export async function serve(root = join(here, 'dist/site'), port = 0) {
	let sent = 0 // body bytes on the wire, including those a worker requests
	const server = createServer((req, res) => {
		const path = normalize(new URL(req.url, 'http://x').pathname)
		const file = join(root, path === '/' ? 'index.html' : path)
		if (!file.startsWith(root) || !existsSync(file)) return res.writeHead(404).end()
		const headers = { 'content-type': types[extname(file)] ?? 'application/octet-stream' }
		const compressed = existsSync(`${file}.br`) && /\bbr\b/.test(req.headers['accept-encoding'] ?? '')
		if (compressed) headers['content-encoding'] = 'br'
		const body = readFileSync(compressed ? `${file}.br` : file)
		sent += body.length
		res.writeHead(200, headers).end(body)
	})
	await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve))
	return { url: `http://127.0.0.1:${server.address().port}/`, sent: () => sent, close: () => server.close() }
}

export async function launch() {
	const playwright = await import(process.env.PLAYWRIGHT ?? 'playwright')
	const { chromium } = playwright.default ?? playwright
	return chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', args: ['--no-sandbox'] })
}
