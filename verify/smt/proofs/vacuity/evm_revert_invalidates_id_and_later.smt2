;; ==========================================================================
;; Vacuity check for theorem : evm_revert_invalidates_id_and_later
;; Suite   : verify/smt/run_smt_suite.py (generated; do not edit by hand)
;; Method  : assert ONLY the hypotheses. Expected `sat`: the hypotheses are
;;           consistent, so the theorem is not vacuously true.
;; ==========================================================================
(set-info :smt-lib-version 2.6)
(set-info :status sat)
(set-logic QF_AUFLIA)

(declare-const valid (Array Int Bool))   ; snapshots.has(id)
(declare-const id Int)
(declare-const j Int)
; @tevm/node deleteSnapshotsFrom(id): delete every snapshot with number >= id
(define-fun validAfter ((i Int)) Bool (and (select valid i) (< i id)))

(assert (select valid id))
(check-sat)
