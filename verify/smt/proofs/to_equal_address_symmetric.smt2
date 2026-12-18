;; ==========================================================================
;; Theorem : to_equal_address_symmetric
;; Suite   : verify/smt/run_smt_suite.py (generated; do not edit by hand)
;; Claim   :
;;   For ALL received / expected values: toEqualAddress(a, b).pass = toEqualAddress(b, a).pass,
;;   and a value that is not a string or not an address never passes on either side.
;;   (AGENTS.md invariant 2: matcher symmetry.)
;; Method  : assert hypotheses and NOT(claim). Expected `unsat`: no
;;           counterexample exists over the whole input space.
;; Modeled TypeScript source and pinned dependencies:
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
;; --- pnpm-lock.yaml (viem resolved to 2.58.14)
;; ==========================================================================
(set-info :smt-lib-version 2.6)
(set-info :status unsat)
(set-logic QF_UF)

(declare-sort Value 0)
(declare-sort Str 0)
(declare-fun isString (Value) Bool)
(declare-fun isAddressLoose (Value) Bool)   ; isAddress(x, { strict: false })
(declare-fun lowerCase (Value) Str)         ; x.toLowerCase()
(declare-const a Value)
(declare-const b Value)
; toEqualAddress: pass = isAddressReceived && isAddressExpected && isAddressEqual(received, expected)
(define-fun pass ((r Value) (e Value)) Bool
  (and (isString r) (isAddressLoose r) (isString e) (isAddressLoose e)
       (= (lowerCase r) (lowerCase e))))

(assert (not
(and (= (pass a b) (pass b a))
     (=> (not (isString a)) (and (not (pass a b)) (not (pass b a))))
     (=> (not (isAddressLoose a)) (and (not (pass a b)) (not (pass b a)))))))
(check-sat)
