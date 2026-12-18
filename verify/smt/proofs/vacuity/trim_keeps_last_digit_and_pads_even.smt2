;; ==========================================================================
;; Vacuity check for theorem : trim_keeps_last_digit_and_pads_even
;; Suite   : verify/smt/run_smt_suite.py (generated; do not edit by hand)
;; Method  : assert ONLY the hypotheses. Expected `sat`: the hypotheses are
;;           consistent, so the theorem is not vacuously true.
;; ==========================================================================
(set-info :smt-lib-version 2.6)
(set-info :status sat)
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
(check-sat)
