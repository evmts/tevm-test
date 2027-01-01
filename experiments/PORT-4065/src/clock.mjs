// Idle-skipping clock. The EVM is in this thread, so when only timers remain there is nothing left
// to wait for: viem's retry backoff alone costs about 1 s per expected revert. Timers still fire in
// due order, one at a time, and Date/performance move forward by what was skipped, so code observes
// the same elapsed time as it would in Node. An in-flight fetch is real waiting and suspends skipping.
const real = {
	setTimeout: globalThis.setTimeout.bind(globalThis),
	clearTimeout: globalThis.clearTimeout.bind(globalThis),
	dateNow: Date.now.bind(Date),
	perfNow: performance.now.bind(performance),
	fetch: globalThis.fetch?.bind(globalThis),
}
export const wallClock = real.perfNow

// Consecutive empty turns of the event loop before the thread counts as idle.
const IDLE_TURNS = 4

let enabled = false
let skipped = 0
let fetching = 0
let sequence = 0
let turns = 0
let pumping = false
const timers = new Map()
const channel = new MessageChannel()
const now = () => real.perfNow() + skipped

const wake = () => {
	if (pumping || timers.size === 0) return
	pumping = true
	channel.port2.postMessage(0)
}

channel.port1.onmessage = () => {
	pumping = false
	if (timers.size === 0) return
	if (++turns < IDLE_TURNS) return wake()
	turns = 0
	let first
	for (const t of timers.values())
		if (!first || t.due < first.due || (t.due === first.due && t.id > first.id)) first = t
	const wait = first.due - now()
	if (wait > 0 && fetching > 0) return void real.setTimeout(wake, Math.min(wait, 20))
	if (wait > 0) skipped += wait
	timers.delete(first.id)
	try {
		first.fn(...first.args)
	} finally {
		wake()
	}
}

export function install() {
	globalThis.setTimeout = (fn, delay = 0, ...args) => {
		if (!enabled || typeof fn !== 'function') return real.setTimeout(fn, delay, ...args)
		const id = -++sequence // negative, so never confused with a browser timer; larger means older
		timers.set(id, { id, due: now() + Math.max(0, Number(delay) || 0), fn, args })
		turns = 0
		wake()
		return id
	}
	globalThis.clearTimeout = (id) => (id < 0 ? void timers.delete(id) : real.clearTimeout(id))
	if (real.fetch)
		globalThis.fetch = async (...args) => {
			fetching++
			try {
				return await real.fetch(...args)
			} finally {
				fetching--
			}
		}
	const RealDate = Date
	RealDate.now = () => Math.floor(real.dateNow() + skipped)
	globalThis.Date = new Proxy(RealDate, {
		construct: (target, args, self) => Reflect.construct(target, args.length ? args : [target.now()], self),
		apply: (target) => new target(target.now()).toString(),
	})
	performance.now = now
}

/** Skips idle time while `task` runs, then drops any timer it left behind. */
export async function skippingIdleTime(task) {
	skipped = 0
	enabled = true
	try {
		return await task()
	} finally {
		enabled = false
		timers.clear()
	}
}
