;; ==========================================================================
;; Theorem : to_equal_hex_symmetric
;; Suite   : verify/smt/run_smt_suite.py (generated; do not edit by hand)
;; Claim   :
;;   For ALL received / expected values and both comparison modes:
;;   toEqualHex(a, b, opts).pass = toEqualHex(b, a, opts).pass, and a value that is not
;;   strict hex never passes on either side. (AGENTS.md invariant 2: matcher symmetry.)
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
;; ==========================================================================
(set-info :smt-lib-version 2.6)
(set-info :status unsat)
(set-logic QF_UF)

(declare-sort Value 0)
(declare-sort Str 0)
(declare-sort Bytes 0)
(declare-fun isString (Value) Bool)
(declare-fun isHexStrict (Value) Bool)      ; isHex(x, { strict: true })
(declare-fun lowerCase (Value) Str)         ; x.toLowerCase()
(declare-fun trimmedBytes (Value) Bytes)    ; hexToBytes(trim(x))
(declare-const a Value)
(declare-const b Value)
(declare-const exact Bool)
; toEqualHex: both sides must be strict hex, then exact => lower-case string equality,
; otherwise byte equality of the trimmed values
(define-fun pass ((r Value) (e Value)) Bool
  (and (isString r) (isHexStrict r) (isString e) (isHexStrict e)
       (ite exact (= (lowerCase r) (lowerCase e)) (= (trimmedBytes r) (trimmedBytes e)))))

(assert (not
(and (= (pass a b) (pass b a))
     (=> (not (isHexStrict a)) (and (not (pass a b)) (not (pass b a))))
     (=> (not (isString a)) (and (not (pass a b)) (not (pass b a)))))))
(check-sat)
