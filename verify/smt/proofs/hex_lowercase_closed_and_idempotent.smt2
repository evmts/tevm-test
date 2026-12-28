;; ==========================================================================
;; Theorem : hex_lowercase_closed_and_idempotent
;; Suite   : verify/smt/run_smt_suite.py (generated; do not edit by hand)
;; Claim   :
;;   For EVERY hex character: toLowerCase() yields a hex character with the same nibble
;;   value, never an upper-case digit, and applying it twice equals applying it once.
;;   So normalizeHex / normalizeBlockTag map every valid hex string to one canonical
;;   valid hex string and normalizing a cache key twice cannot change it.
;; Method  : assert hypotheses and NOT(claim). Expected `unsat`: no
;;           counterexample exists over the whole input space.
;; Modeled TypeScript source and pinned dependencies:
;; --- packages/test-node/src/internal/normalizeHex.ts (normalizeHex)
;;   | export const normalizeHex = (hex: Hex | null | undefined) => hex?.toLowerCase() ?? '0x'
;; --- packages/test-node/src/internal/normalizeBlockTag.ts (normalizeBlockTag)
;;   | export const normalizeBlockTag = (tag: BlockTag | Hex | RpcBlockIdentifier | undefined) => {
;;   | 	if (typeof tag === 'object' && 'blockHash' in tag && tag.blockHash !== undefined) {
;;   | 		const hash = tag.blockHash.toLowerCase()
;;   | 		return 'requireCanonical' in tag && tag.requireCanonical === true ? `canonical:${hash}` : hash
;;   | 	}
;;   | 	if (typeof tag === 'object' && 'blockNumber' in tag && tag.blockNumber !== undefined) {
;;   | 		return tag.blockNumber.toLowerCase()
;;   | 	}
;;   | 	if (typeof tag === 'string') return tag.toLowerCase() // hex or block tag
;;   |
;;   | 	throw new Error('Invalid block tag') // this should never happen as it would have been filtered out by isCachedJsonRpcMethod
;;   | }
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

(assert (isHexChar c))
(assert (not
(and (isHexChar (lower c))
     (= (nibble (lower c)) (nibble c))
     (not (isUpperAF (lower c)))
     (= (lower (lower c)) (lower c)))))
(check-sat)
