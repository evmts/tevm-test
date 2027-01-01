import { createEngine } from './engine.mjs'

const engine = createEngine()
window.engine = engine // used by the browser tests

const el = (tag, props = {}, ...children) => {
	const node = Object.assign(document.createElement(tag), props)
	node.append(...children)
	return node
}

function renderExample(example) {
	const id = example.name.replace(/\W/g, '-')
	const status = el('p', { className: 'status', role: 'status', textContent: 'Not run yet' })
	const results = el('ul', { className: 'results' })
	const editor = el('textarea', {
		id: `${id}-code`,
		value: example.code,
		spellcheck: false,
		rows: Math.min(example.code.split('\n').length, 26),
		wrap: 'off',
	})
	const runButton = el('button', { type: 'button', textContent: 'Run' })
	const reset = el('button', { type: 'button', textContent: 'Reset', disabled: true })
	const section = el(
		'section',
		{ id },
		el('h2', { textContent: example.name }),
		el('p', { className: 'source', textContent: `${example.page}:${example.line}` }),
		el('label', { htmlFor: editor.id, textContent: `Editable source of ${example.name}` }),
		editor,
		el('div', { className: 'bar' }, runButton, reset, status),
		results,
	)

	const goToLine = (line) => {
		const starts = editor.value.split('\n')
		const from = starts.slice(0, line - 1).reduce((n, l) => n + l.length + 1, 0)
		editor.focus()
		editor.setSelectionRange(from, from + (starts[line - 1]?.length ?? 0))
	}

	const show = (result) => {
		const failed = result.tests.filter((t) => t.state === 'fail').length
		section.dataset.state = result.ok ? 'pass' : 'fail'
		status.textContent = result.ok
			? `${result.tests.length} passed in ${Math.round(result.ms)} ms`
			: `${failed} of ${result.tests.length} failed in ${Math.round(result.ms)} ms`
		results.replaceChildren(
			...result.tests.map((t) => {
				const row = el('li', { className: t.state }, el('b', { textContent: t.state.toUpperCase() }), ` ${t.name}`)
				for (const e of t.errors) {
					row.append(el('pre', { textContent: [e.message, e.diff].filter(Boolean).join('\n\n') }))
					if (e.line)
						row.append(
							el('button', { type: 'button', textContent: `Go to line ${e.line}`, onclick: () => goToLine(e.line) }),
						)
				}
				return row
			}),
		)
	}

	const execute = async () => {
		section.dataset.state = 'running'
		status.textContent = 'Running…'
		try {
			const result = await engine.run(editor.value, example.name)
			if (result) show(result)
		} catch (error) {
			section.dataset.state = 'fail'
			status.textContent = `Could not start the test runner: ${error.message}`
		}
	}

	let debounce
	editor.addEventListener('focus', () => engine.warm().catch(() => {}), { once: true })
	editor.addEventListener('input', () => {
		reset.disabled = editor.value === example.code
		clearTimeout(debounce)
		debounce = setTimeout(execute, 120)
	})
	runButton.addEventListener('click', execute)
	reset.addEventListener('click', () => {
		editor.value = example.code
		reset.disabled = true
		execute()
	})
	if (example.needsNetwork) {
		editor.readOnly = true
		runButton.disabled = true
		status.textContent = 'Needs a live RPC endpoint; not runnable on this page'
	}
	return section
}

const examples = await (await fetch('./examples.json')).json()
document.querySelector('main').append(...examples.map(renderExample))
document.documentElement.dataset.ready = 'true'
