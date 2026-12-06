;; ==========================================================================
;; Vacuity check for theorem : static_block_tag_decision_table
;; Suite   : verify/smt/run_smt_suite.py (generated; do not edit by hand)
;; Method  : assert ONLY the hypotheses. Expected `sat`: the hypotheses are
;;           consistent, so the theorem is not vacuously true.
;; ==========================================================================
(set-info :smt-lib-version 2.6)
(set-info :status sat)
(set-logic QF_UF)

(declare-const truthy Bool)        ; the leading `param &&`
(declare-const isString Bool)
(declare-const isObject Bool)
(declare-const hashDefined Bool)   ; 'blockHash' in param && param.blockHash !== undefined
(declare-const numberDefined Bool) ; 'blockNumber' in param && param.blockNumber !== undefined
(declare-const isHexString Bool)   ; isHex(param)
(declare-const isEarliest Bool)    ; param === 'earliest'
(declare-const isMovingName Bool)  ; 'latest' | 'pending' | 'safe' | 'finalized'
; isCachedJsonRpcMethod.ts isStaticBlockTag
(define-fun static () Bool
  (and truthy
       (or (and isObject hashDefined) (and isObject numberDefined) isHexString isEarliest)))

(assert (=> isHexString (and isString truthy)))
(assert (=> isEarliest (and isString truthy (not isHexString))))
(assert (=> isMovingName (and isString truthy (not isHexString) (not isEarliest))))
(assert (=> isObject (not isString)))
(assert (=> isString (not isObject)))
(assert (=> hashDefined isObject))
(assert (=> numberDefined isObject))
(check-sat)
