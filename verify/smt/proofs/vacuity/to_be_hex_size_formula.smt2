;; ==========================================================================
;; Vacuity check for theorem : to_be_hex_size_formula
;; Suite   : verify/smt/run_smt_suite.py (generated; do not edit by hand)
;; Method  : assert ONLY the hypotheses. Expected `sat`: the hypotheses are
;;           consistent, so the theorem is not vacuously true.
;; ==========================================================================
(set-info :smt-lib-version 2.6)
(set-info :status sat)
(set-logic QF_LIRA)

(declare-const len Int)
(declare-const size Int)
; toBeHex: const receivedSize = (received.length - 2) / 2
(define-fun receivedSize () Real (/ (to_real (- len 2)) 2.0))

(assert (>= len 2))
(assert (>= size 0))
(check-sat)
