export function readIntFlag(name, fallback, argv = process.argv) {
	const idx = argv.indexOf(name)
	if (idx === -1) return fallback
	const value = argv[idx + 1]
	const parsed = Number(value)
	const inRange = name === '--seed' ? parsed >= 0 && parsed <= 0xffffffff : parsed > 0
	if (!value?.trim() || !Number.isSafeInteger(parsed) || !inRange) {
		throw new Error(`Invalid ${name} value: ${String(argv[idx + 1])}`)
	}
	return parsed
}

export function createSeededRng(seed) {
	let state = seed >>> 0
	return () => {
		state = (state + 0x6d2b79f5) >>> 0
		let t = Math.imul(state ^ (state >>> 15), 1 | state)
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296
	}
}
