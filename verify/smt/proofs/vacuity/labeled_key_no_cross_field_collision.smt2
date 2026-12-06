;; ==========================================================================
;; Vacuity check for theorem : labeled_key_no_cross_field_collision
;; Suite   : verify/smt/run_smt_suite.py (generated; do not edit by hand)
;; Method  : assert ONLY the hypotheses. Expected `sat`: the hypotheses are
;;           consistent, so the theorem is not vacuously true.
;; ==========================================================================
(set-info :smt-lib-version 2.6)
(set-info :status sat)
(set-logic QF_LIA)

; Two optional fields (think `factory` and `paymaster`), each present or absent.
(declare-const f1 Bool) (declare-const p1 Bool) (declare-const vf1 Int) (declare-const vp1 Int)
(declare-const f2 Bool) (declare-const p2 Bool) (declare-const vf2 Int) (declare-const vp2 Int)
(define-fun LF () Int 1)
(define-fun LP () Int 2)
; normalizeUserOperation: ...field('factory', v), ...field('paymaster', v)
(define-fun len ((f Bool) (p Bool)) Int (+ (ite f 2 0) (ite p 2 0)))
(define-fun s0 ((f Bool) (p Bool)) Int (ite f LF (ite p LP 0)))
(define-fun s1 ((f Bool) (p Bool) (vf Int) (vp Int)) Int (ite f vf (ite p vp 0)))
(define-fun s2 ((f Bool) (p Bool)) Int (ite (and f p) LP 0))
(define-fun s3 ((f Bool) (p Bool) (vp Int)) Int (ite (and f p) vp 0))
(define-fun sameKey () Bool
  (and (= (len f1 p1) (len f2 p2))
       (= (s0 f1 p1) (s0 f2 p2))
       (= (s1 f1 p1 vf1 vp1) (s1 f2 p2 vf2 vp2))
       (= (s2 f1 p1) (s2 f2 p2))
       (= (s3 f1 p1 vp1) (s3 f2 p2 vp2))))

(assert (>= vf1 100))
(assert (>= vp1 100))
(assert (>= vf2 100))
(assert (>= vp2 100))
(assert sameKey)
(check-sat)
