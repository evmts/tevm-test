;; ==========================================================================
;; Theorem : unlabeled_key_collision_witness
;; Suite   : verify/smt/run_smt_suite.py (generated; do not edit by hand)
;; Claim   :
;;   WITNESS (expected sat): with the unlabeled encoding [value, ...] that
;;   normalizeUserOperation used before this audit, two records with different fields
;;   present share one key. This is the defect the field labels fix; the witness keeps
;;   the reason for the labels machine-checked.
;; Method  : assert the existence claim. Expected `sat`: the solver exhibits a witness.
;; Modeled TypeScript source and pinned dependencies:
;; --- packages/test-node/src/internal/normalizeUserOperation.ts (field)
;;   | const field = (label: string, value: Hex | null | undefined) => (value ? [label, normalizeHex(value)] : [])
;; --- packages/test-node/src/internal/normalizeUserOperation.ts (normalizeUserOperation)
;;   | export const normalizeUserOperation = (userOp: RpcUserOperation) => [
;;   | 	// Authorization handling (SignedAuthorization)
;;   | 	...(userOp.authorization
;;   | 		? [
;;   | 				...field('authorization.address', userOp.authorization.address),
;;   | 				...field('authorization.chainId', userOp.authorization.chainId),
;;   | 				...field('authorization.nonce', userOp.authorization.nonce),
;;   | 				...field('authorization.r', userOp.authorization.r),
;;   | 				...field('authorization.s', userOp.authorization.s),
;;   | 				...(userOp.authorization.v ? ['authorization.v', userOp.authorization.v] : []),
;;   | 				...field('authorization.yParity', userOp.authorization.yParity),
;;   | 			]
;;   | 		: []),
;;   | 	// EIP-7702 authorization handling (RpcAuthorization)
;;   | 	...(userOp.eip7702Auth
;;   | 		? [
;;   | 				...field('eip7702Auth.address', userOp.eip7702Auth.address),
;;   | 				...field('eip7702Auth.chainId', userOp.eip7702Auth.chainId),
;;   | 				...field('eip7702Auth.nonce', userOp.eip7702Auth.nonce),
;;   | 				...field('eip7702Auth.r', userOp.eip7702Auth.r),
;;   | 				...field('eip7702Auth.s', userOp.eip7702Auth.s),
;;   | 				...field('eip7702Auth.yParity', userOp.eip7702Auth.yParity),
;;   | 			]
;;   | 		: []),
;;   | 	// Required fields (common across all versions)
;;   | 	...field('callData', userOp.callData),
;;   | 	...field('callGasLimit', userOp.callGasLimit),
;;   | 	...field('maxFeePerGas', userOp.maxFeePerGas),
;;   | 	...field('maxPriorityFeePerGas', userOp.maxPriorityFeePerGas),
;;   | 	...field('nonce', userOp.nonce),
;;   | 	...field('preVerificationGas', userOp.preVerificationGas),
;;   | 	...field('sender', userOp.sender),
;;   | 	...field('signature', userOp.signature),
;;   | 	...field('verificationGasLimit', userOp.verificationGasLimit),
;;   | 	// Version 0.6 specific fields
;;   | 	...field('initCode', userOp.initCode),
;;   | 	...field('paymasterAndData', userOp.paymasterAndData),
;;   | 	// Version 0.7+ specific fields
;;   | 	...field('factory', userOp.factory),
;;   | 	...field('factoryData', userOp.factoryData),
;;   | 	...field('paymaster', userOp.paymaster),
;;   | 	...field('paymasterData', userOp.paymasterData),
;;   | 	...field('paymasterPostOpGasLimit', userOp.paymasterPostOpGasLimit),
;;   | 	...field('paymasterVerificationGasLimit', userOp.paymasterVerificationGasLimit),
;;   | ]
;; ==========================================================================
(set-info :smt-lib-version 2.6)
(set-info :status sat)
(set-logic QF_LIA)

; Two optional fields (think `factory` and `paymaster`), each present or absent.
(declare-const f1 Bool) (declare-const p1 Bool) (declare-const vf1 Int) (declare-const vp1 Int)
(declare-const f2 Bool) (declare-const p2 Bool) (declare-const vf2 Int) (declare-const vp2 Int)
; old normalizeUserOperation: ...(factory ? [v] : []), ...(paymaster ? [v] : [])
(define-fun len ((f Bool) (p Bool)) Int (+ (ite f 1 0) (ite p 1 0)))
(define-fun s0 ((f Bool) (p Bool) (vf Int) (vp Int)) Int (ite f vf (ite p vp 0)))
(define-fun s1 ((f Bool) (p Bool) (vp Int)) Int (ite (and f p) vp 0))
(define-fun sameKey () Bool
  (and (= (len f1 p1) (len f2 p2))
       (= (s0 f1 p1 vf1 vp1) (s0 f2 p2 vf2 vp2))
       (= (s1 f1 p1 vp1) (s1 f2 p2 vp2))))

(assert
(and (>= vf1 100) (>= vp1 100) (>= vf2 100) (>= vp2 100) sameKey (not (= f1 f2))))
(check-sat)
