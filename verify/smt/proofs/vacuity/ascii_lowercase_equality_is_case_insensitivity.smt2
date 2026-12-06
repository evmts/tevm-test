;; ==========================================================================
;; Vacuity check for theorem : ascii_lowercase_equality_is_case_insensitivity
;; Suite   : verify/smt/run_smt_suite.py (generated; do not edit by hand)
;; Method  : assert ONLY the hypotheses. Expected `sat`: the hypotheses are
;;           consistent, so the theorem is not vacuously true.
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

(assert (bvult c #x80))
(assert (bvult d #x80))
(check-sat)
