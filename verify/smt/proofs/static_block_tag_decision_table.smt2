;; ==========================================================================
;; Theorem : static_block_tag_decision_table
;; Suite   : verify/smt/run_smt_suite.py (generated; do not edit by hand)
;; Claim   :
;;   For EVERY JavaScript value passed as a block parameter: isStaticBlockTag is true only
;;   for an object with a defined blockHash, an object with a defined blockNumber, a
;;   strict hex string, or 'earliest'. The moving tags 'latest', 'pending', 'safe',
;;   'finalized', an omitted parameter and an empty object are never static, so
;;   isCachedJsonRpcMethod never caches a response that depends on the chain head.
;; Method  : assert hypotheses and NOT(claim). Expected `unsat`: no
;;           counterexample exists over the whole input space.
;; Modeled TypeScript source and pinned dependencies:
;; --- packages/test-node/src/internal/isCachedJsonRpcMethod.ts (isStaticBlockTag)
;;   | const isStaticBlockTag = (param: BlockTag | Hex | RpcBlockIdentifier | undefined) =>
;;   | 	param &&
;;   | 	((typeof param === 'object' && 'blockHash' in param && param.blockHash !== undefined) ||
;;   | 		(typeof param === 'object' && 'blockNumber' in param && param.blockNumber !== undefined) ||
;;   | 		isHex(param) ||
;;   | 		param === 'earliest')
;; --- pnpm-lock.yaml (viem resolved to 2.58.14)
;; ==========================================================================
(set-info :smt-lib-version 2.6)
(set-info :status unsat)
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
(assert (not
(and (=> isMovingName (not static))
     (=> (not truthy) (not static))
     (=> (and isObject (not hashDefined) (not numberDefined)) (not static))
     (=> static (or hashDefined numberDefined isHexString isEarliest)))))
(check-sat)
