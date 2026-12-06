;; ==========================================================================
;; Theorem : to_be_hex_size_formula
;; Suite   : verify/smt/run_smt_suite.py (generated; do not edit by hand)
;; Claim   :
;;   For ALL string lengths len >= 2 and integer byte sizes size >= 0: the JavaScript check
;;   (received.length - 2) / 2 === size holds exactly when len = 2 * size + 2. So
;;   toBeHex(hex, { size }) accepts precisely the hex strings with `size` whole bytes and
;;   an odd-length hex string never satisfies any integer size.
;; Method  : assert hypotheses and NOT(claim). Expected `unsat`: no
;;           counterexample exists over the whole input space.
;; Modeled TypeScript source and pinned dependencies:
;; --- packages/test-matchers/src/matchers/utils/toBeHex.ts (toBeHex)
;;   | export function toBeHex(received: unknown, opts?: IsHexOptions) {
;;   | 	const isStringReceived = typeof received === 'string'
;;   | 	const isValidHex = isStringReceived && isHex(received, opts)
;;   | 	const receivedSize = isStringReceived ? (received.length - 2) / 2 : 0
;;   | 	const isValidSize = opts?.size === undefined || receivedSize === opts.size
;;   | 	const pass = isValidHex && isValidSize
;;   |
;;   | 	const expectedDescription = pass
;;   | 		? 'not a valid hex string'
;;   | 		: `a valid hex string${opts?.size ? ` with size ${opts.size} bytes` : ''}`
;;   | 	return {
;;   | 		pass,
;;   | 		actual: received,
;;   | 		message: () => {
;;   | 			if (pass) return `Expected ${received} not to be ${expectedDescription}`
;;   | 			if (!isStringReceived) return `Expected ${typeof received} to be a hex string`
;;   | 			if (!received.startsWith('0x')) return `Expected ${received} to start with "0x"`
;;   | 			if (!isValidHex) return `Expected ${received} to contain only hex characters (0-9, a-f, A-F) after "0x"`
;;   | 			if (!isValidSize) return `Expected ${received} to have ${opts?.size} bytes, but got ${receivedSize} bytes`
;;   | 			return `Expected ${received} to be ${expectedDescription}`
;;   | 		},
;;   | 	}
;;   | }
;; ==========================================================================
(set-info :smt-lib-version 2.6)
(set-info :status unsat)
(set-logic QF_LIRA)

(declare-const len Int)
(declare-const size Int)
; toBeHex: const receivedSize = (received.length - 2) / 2
(define-fun receivedSize () Real (/ (to_real (- len 2)) 2.0))

(assert (>= len 2))
(assert (>= size 0))
(assert (not
(and (= (= receivedSize (to_real size)) (= len (+ (* 2 size) 2)))
     (=> (= (mod len 2) 1) (not (= receivedSize (to_real size)))))))
(check-sat)
