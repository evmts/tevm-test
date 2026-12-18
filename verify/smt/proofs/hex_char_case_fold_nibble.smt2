;; ==========================================================================
;; Theorem : hex_char_case_fold_nibble
;; Suite   : verify/smt/run_smt_suite.py (generated; do not edit by hand)
;; Claim   :
;;   For ALL pairs of hex characters: they are equal after toLowerCase() exactly when
;;   they denote the same nibble. So the case-insensitive string comparisons in
;;   toEqualHex (exact mode), toEqualAddress (isAddressEqual) and the cache-key
;;   normalizers compare hex payloads by value, digit for digit.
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
;; --- packages/test-matchers/src/matchers/utils/toEqualAddress.ts (toEqualAddress)
;;   | export function toEqualAddress(received: unknown, expected: unknown) {
;;   | 	const isStringReceived = typeof received === 'string'
;;   | 	const isStringExpected = typeof expected === 'string'
;;   | 	const isAddressReceived = isStringReceived && isAddress(received, { strict: false })
;;   | 	const isAddressExpected = isStringExpected && isAddress(expected, { strict: false })
;;   |
;;   | 	let pass = false
;;   | 	let normalizedReceived: string | undefined
;;   | 	let normalizedExpected: string | undefined
;;   |
;;   | 	if (isAddressReceived && isAddressExpected) {
;;   | 		try {
;;   | 			normalizedReceived = getAddress(received)
;;   | 			normalizedExpected = getAddress(expected)
;;   | 			pass = isAddressEqual(received, expected)
;;   | 		} catch {
;;   | 			pass = false
;;   | 		}
;;   | 	}
;;   |
;;   | 	return {
;;   | 		pass,
;;   | 		actual: normalizedReceived ?? received,
;;   | 		expected: normalizedExpected ?? expected,
;;   | 		message: () => {
;;   | 			if (pass) return 'Expected addresses not to be equal'
;;   | 			if (!isStringReceived) return `Expected ${received} to be a string, but got ${typeof received}`
;;   | 			if (!isStringExpected) return `Expected ${expected} to be a string, but got ${typeof expected}`
;;   | 			if (!isAddressReceived) return `Expected ${received} to be a valid address`
;;   | 			if (!isAddressExpected) return `Expected ${expected} to be a valid address`
;;   | 			return 'Expected addresses to be equal'
;;   | 		},
;;   | 	}
;;   | }
;; --- packages/test-node/src/internal/normalizeHex.ts (normalizeHex)
;;   | export const normalizeHex = (hex: Hex | null | undefined) => hex?.toLowerCase() ?? '0x'
;; --- pnpm-lock.yaml (viem resolved to 2.58.14)
;; ==========================================================================
(set-info :smt-lib-version 2.6)
(set-info :status unsat)
(set-logic QF_BV)

(define-sort Byte () (_ BitVec 8))
; ASCII classes used by the strict hex regex /^0x[0-9a-fA-F]*$/
(define-fun isDigit ((c Byte)) Bool (and (bvuge c #x30) (bvule c #x39)))
(define-fun isLowerAF ((c Byte)) Bool (and (bvuge c #x61) (bvule c #x66)))
(define-fun isUpperAF ((c Byte)) Bool (and (bvuge c #x41) (bvule c #x46)))
(define-fun isHexChar ((c Byte)) Bool (or (isDigit c) (isLowerAF c) (isUpperAF c)))
(define-fun isUpper ((c Byte)) Bool (and (bvuge c #x41) (bvule c #x5a)))
(define-fun isLetter ((c Byte)) Bool (or (isUpper c) (and (bvuge c #x61) (bvule c #x7a))))
; String.prototype.toLowerCase on one ASCII code unit
(define-fun lower ((c Byte)) Byte (ite (isUpper c) (bvadd c #x20) c))
; numeric value of a hex digit
(define-fun nibble ((c Byte)) (_ BitVec 4)
  (ite (isDigit c) ((_ extract 3 0) (bvsub c #x30))
  (ite (isLowerAF c) ((_ extract 3 0) (bvsub c #x57))
                     ((_ extract 3 0) (bvsub c #x37)))))
(declare-const c Byte)
(declare-const d Byte)

(assert (isHexChar c))
(assert (isHexChar d))
(assert (not
(= (= (lower c) (lower d)) (= (nibble c) (nibble d)))))
(check-sat)
