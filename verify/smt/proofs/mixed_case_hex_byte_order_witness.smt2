;; ==========================================================================
;; Theorem : mixed_case_hex_byte_order_witness
;; Suite   : verify/smt/run_smt_suite.py (generated; do not edit by hand)
;; Claim   :
;;   WITNESS (expected sat): there are hex characters whose raw code-unit order is the
;;   opposite of their nibble order (for example 'B' < 'a' but 11 > 10). Sorting before
;;   normalizing would therefore produce case-dependent cache keys; the production code
;;   must map(normalizeHex) first and sort second.
;; Method  : assert the existence claim. Expected `sat`: the solver exhibits a witness.
;; Modeled TypeScript source and pinned dependencies:
;; --- packages/test-node/src/internal/ethMethodToCacheKey.ts (normalizeLogAddress)
;;   | const normalizeLogAddress = (address: Hex | Hex[] | undefined) =>
;;   | 	Array.isArray(address) ? address.map(normalizeHex).sort() : address === undefined ? undefined : normalizeHex(address)
;; --- packages/test-node/src/internal/ethMethodToCacheKey.ts (normalizeLogTopics)
;;   | const normalizeLogTopics = (topics: unknown[] | undefined) =>
;;   | 	topics?.map((topic) =>
;;   | 		Array.isArray(topic)
;;   | 			? topic.map((item) => (item ? normalizeHex(item as Hex) : item)).sort()
;;   | 			: typeof topic === 'string'
;;   | 				? normalizeHex(topic as Hex)
;;   | 				: topic,
;;   | 	)
;; ==========================================================================
(set-info :smt-lib-version 2.6)
(set-info :status sat)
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

(assert
(and (isHexChar c) (isHexChar d) (bvult c d) (bvugt (nibble c) (nibble d))))
(check-sat)
