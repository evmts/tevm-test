;; ==========================================================================
;; Vacuity check for theorem : cached_transport_miss_calls_once_and_records
;; Suite   : verify/smt/run_smt_suite.py (generated; do not edit by hand)
;; Method  : assert ONLY the hypotheses. Expected `sat`: the hypotheses are
;;           consistent, so the theorem is not vacuously true.
;; ==========================================================================
(set-info :smt-lib-version 2.6)
(set-info :status sat)
(set-logic QF_AUFLIA)

; SnapshotManager: present denotes replayable entries, excluding legacy null receipts
(declare-fun cacheable (Int) Bool)   ; isCachedJsonRpcMethod(request)
(declare-fun recordable (Int Int) Bool) ; false for pending receipt responses
(declare-fun keyOf (Int) Int)        ; ethMethodToCacheKey(method)(request)
(declare-fun upstream (Int Int) Int) ; answer of the n-th upstream call for a request
(define-fun hit ((present (Array Int Bool)) (r Int)) Bool
  (and (cacheable r) (select present (keyOf r))))
(define-fun miss ((present (Array Int Bool)) (r Int)) Bool
  (and (cacheable r) (not (select present (keyOf r)))))
(define-fun record ((present (Array Int Bool)) (calls Int) (r Int)) Bool
  (and (miss present r) (recordable r (upstream calls r))))
; createCachedTransport request(): state after the call
(define-fun nextPresent ((present (Array Int Bool)) (calls Int) (r Int)) (Array Int Bool)
  (ite (record present calls r) (store present (keyOf r) true) present))
(define-fun nextVals ((present (Array Int Bool)) (vals (Array Int Int)) (calls Int) (r Int)) (Array Int Int)
  (ite (record present calls r) (store vals (keyOf r) (upstream calls r)) vals))
(define-fun nextCalls ((present (Array Int Bool)) (calls Int) (r Int)) Int
  (ite (hit present r) calls (+ calls 1)))
; createCachedTransport request(): returned response
(define-fun response ((present (Array Int Bool)) (vals (Array Int Int)) (calls Int) (r Int)) Int
  (ite (hit present r) (select vals (keyOf r)) (upstream calls r)))
(declare-const present (Array Int Bool))
(declare-const vals (Array Int Int))
(declare-const calls Int)
(declare-const r Int)

(assert (cacheable r))
(assert (not (select present (keyOf r))))
(assert (recordable r (upstream calls r)))
(check-sat)
