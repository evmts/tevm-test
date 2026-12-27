;; ==========================================================================
;; Vacuity check for theorem : canonical_block_hash_key_injective
;; Suite   : verify/smt/run_smt_suite.py (generated; do not edit by hand)
;; Method  : assert ONLY the hypotheses. Expected `sat`: the hypotheses are
;;           consistent, so the theorem is not vacuously true.
;; ==========================================================================
(set-info :smt-lib-version 2.6)
(set-info :status sat)
(set-logic QF_SLIA)

(declare-const h1 String)
(declare-const h2 String)
(declare-const strict1 Bool)
(declare-const strict2 Bool)
(define-fun encode ((h String) (strict Bool)) String
  (ite strict (str.++ "canonical:" h) h))

(assert (str.prefixof "0x" h1))
(assert (str.prefixof "0x" h2))
(check-sat)
