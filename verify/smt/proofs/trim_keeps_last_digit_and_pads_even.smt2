;; ==========================================================================
;; Theorem : trim_keeps_last_digit_and_pads_even
;; Suite   : verify/smt/run_smt_suite.py (generated; do not edit by hand)
;; Claim   :
;;   For ALL digit counts n and any number s of leading zeros removed by viem trim (its loop
;;   runs for i < n - 1): a nonempty string keeps at least one digit, the re-padded
;;   result has an even digit count and grows by at most one digit. So the hexToBytes
;;   call in toEqualHex always receives byte-aligned hex and its catch branch is
;;   unreachable for validated input.
;; Method  : assert hypotheses and NOT(claim). Expected `unsat`: no
;;           counterexample exists over the whole input space.
;; Modeled TypeScript source and pinned dependencies:
;; --- packages/test-matchers/src/matchers/utils/toEqualHex.ts (toEqualHex)
;;   | export function toEqualHex(received: unknown, expected: unknown, opts?: EqualHexOptions) {
;;   | 	const isStringReceived = typeof received === 'string'
;;   | 	const isStringExpected = typeof expected === 'string'
;;   |
;;   | 	// First validate both are valid hex strings
;;   | 	const isHexReceived = isStringReceived && isHex(received, { strict: true })
;;   | 	const isHexExpected = isStringExpected && isHex(expected, { strict: true })
;;   |
;;   | 	if (!isHexReceived || !isHexExpected) {
;;   | 		return {
;;   | 			pass: false,
;;   | 			actual: received,
;;   | 			expected: expected,
;;   | 			message: () => {
;;   | 				if (!isStringReceived) return `Expected ${received} to be a string, but got ${typeof received}`
;;   | 				if (!isStringExpected) return `Expected ${expected} to be a string, but got ${typeof expected}`
;;   | 				if (!isHexReceived) return `Expected ${received} to be a valid hex string`
;;   | 				if (!isHexExpected) return `Expected ${expected} to be a valid hex string`
;;   | 				return 'Expected hex strings to be equal'
;;   | 			},
;;   | 		}
;;   | 	}
;;   |
;;   | 	let pass: boolean
;;   | 	let normalizedReceived: Hex
;;   | 	let normalizedExpected: Hex
;;   |
;;   | 	if (opts?.exact) {
;;   | 		// For exact comparison, compare strings directly (case-insensitive)
;;   | 		normalizedReceived = received.toLowerCase() as Hex
;;   | 		normalizedExpected = expected.toLowerCase() as Hex
;;   | 		pass = normalizedReceived === normalizedExpected
;;   | 	} else {
;;   | 		// For normalized comparison, trim leading zeros and compare bytes
;;   | 		normalizedReceived = trim(received)
;;   | 		normalizedExpected = trim(expected)
;;   | 		try {
;;   | 			const receivedBytes = hexToBytes(normalizedReceived)
;;   | 			const expectedBytes = hexToBytes(normalizedExpected)
;;   | 			pass = equalsBytes(receivedBytes, expectedBytes)
;;   | 		} catch {
;;   | 			pass = false
;;   | 		}
;;   | 	}
;;   |
;;   | 	return {
;;   | 		pass,
;;   | 		actual: normalizedReceived,
;;   | 		expected: normalizedExpected,
;;   | 		message: () => {
;;   | 			if (pass) return 'Expected hex strings not to be equal'
;;   | 			return `Expected hex strings to be equal${opts?.exact ? ' (exact match)' : ' (normalized comparison)'}`
;;   | 		},
;;   | 	}
;;   | }
;; --- pnpm-lock.yaml (viem resolved to 2.58.14)
;; ==========================================================================
(set-info :smt-lib-version 2.6)
(set-info :status unsat)
(set-logic QF_LIA)

(declare-const n Int)
(declare-const s Int)
; viem trim (left): data = data.slice(count); data.length % 2 === 1 ? '0' + data : data
(define-fun kept () Int (- n s))
(define-fun out () Int (+ kept (mod kept 2)))

(assert (>= n 0))
(assert (>= s 0))
(assert (=> (>= n 1) (<= s (- n 1))))
(assert (=> (= n 0) (= s 0)))
(assert (not
(and (= (mod out 2) 0)
     (=> (>= n 1) (>= kept 1))
     (>= out kept)
     (<= out (+ kept 1)))))
(check-sat)
