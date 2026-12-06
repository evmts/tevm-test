;; ==========================================================================
;; Vacuity check for theorem : evm_snapshot_id_is_fresh_and_increasing
;; Suite   : verify/smt/run_smt_suite.py (generated; do not edit by hand)
;; Method  : assert ONLY the hypotheses. Expected `sat`: the hypotheses are
;;           consistent, so the theorem is not vacuously true.
;; ==========================================================================
(set-info :smt-lib-version 2.6)
(set-info :status sat)
(set-logic QF_AUFLIA)

(declare-const valid (Array Int Bool))   ; snapshots.has(id)
(declare-const counter Int)              ; snapshotIdCounter
(declare-const j Int)
(define-fun inv ((v (Array Int Bool)) (c Int) (i Int)) Bool (=> (select v i) (< i c)))
; @tevm/node addSnapshot: id = counter; snapshots.set(id, ...); counter++
(define-fun newId () Int counter)
(define-fun valid2 () (Array Int Bool) (store valid counter true))
(define-fun counter2 () Int (+ counter 1))

(assert (inv valid counter j))
(assert (inv valid counter counter))
(check-sat)
