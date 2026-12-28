;; ==========================================================================
;; Theorem : canonical_block_hash_key_injective
;; Suite   : verify/smt/run_smt_suite.py (generated; do not edit by hand)
;; Claim   :
;;   For normalized hash strings beginning with 0x, two encoded keys agree
;;   exactly when both the hash and the canonicality requirement agree.
;;   The optional flag is modeled after defaulting an omitted value to false.
;; Method  : assert hypotheses and NOT(claim). Expected `unsat`: no
;;           counterexample exists over the whole input space.
;; Modeled TypeScript source and pinned dependencies:
;; --- packages/test-node/src/internal/normalizeBlockTag.ts (normalizeBlockTag)
;;   | export const normalizeBlockTag = (tag: BlockTag | Hex | RpcBlockIdentifier | undefined) => {
;;   | 	if (typeof tag === 'object' && 'blockHash' in tag && tag.blockHash !== undefined) {
;;   | 		const hash = tag.blockHash.toLowerCase()
;;   | 		return 'requireCanonical' in tag && tag.requireCanonical === true ? `canonical:${hash}` : hash
;;   | 	}
;;   | 	if (typeof tag === 'object' && 'blockNumber' in tag && tag.blockNumber !== undefined) {
;;   | 		return tag.blockNumber.toLowerCase()
;;   | 	}
;;   | 	if (typeof tag === 'string') return tag.toLowerCase() // hex or block tag
;;   |
;;   | 	throw new Error('Invalid block tag') // this should never happen as it would have been filtered out by isCachedJsonRpcMethod
;;   | }
;; ==========================================================================
(set-info :smt-lib-version 2.6)
(set-info :status unsat)
(set-logic QF_SLIA)

(declare-const h1 String)
(declare-const h2 String)
(declare-const strict1 Bool)
(declare-const strict2 Bool)
(define-fun encode ((h String) (strict Bool)) String
  (ite strict (str.++ "canonical:" h) h))

(assert (str.prefixof "0x" h1))
(assert (str.prefixof "0x" h2))
(assert (not
(= (= (encode h1 strict1) (encode h2 strict2))
   (and (= h1 h2) (= strict1 strict2)))))
(check-sat)
