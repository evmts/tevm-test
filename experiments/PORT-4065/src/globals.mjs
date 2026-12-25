// The few Node globals that Tevm's dependencies touch while loading. Imported before anything else.
// biome-ignore lint/style/useNodejsImportProtocol: this is the npm polyfill, not Node's module
import { Buffer } from 'buffer'

globalThis.process ??= {
	env: {},
	browser: true,
	nextTick: (fn, ...args) => queueMicrotask(() => fn(...args)),
}
globalThis.Buffer ??= Buffer
