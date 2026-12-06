;; ==========================================================================
;; Theorem : labeled_key_no_cross_field_collision
;; Suite   : verify/smt/run_smt_suite.py (generated; do not edit by hand)
;; Claim   :
;;   For ALL pairs of records with two optional fields: if their labeled encodings
;;   [label, value, ...] are equal, the same fields are present with the same values.
;;   Labels are distinct and disjoint from values (values start with "0x", labels do
;;   not). So the labeled normalizeUserOperation / normalizeTx encodings cannot map two
;;   different requests to one cache key.
;; Method  : assert hypotheses and NOT(claim). Expected `unsat`: no
;;           counterexample exists over the whole input space.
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
;; --- packages/test-node/src/internal/normalizeTx.ts (normalizeTx)
;;   | export const normalizeTx = (
;;   | 	tx: ExactPartial<RpcTransactionRequest> & { chainId?: Hex | undefined; input?: Hex | undefined },
;;   | ) => [
;;   | 	...(tx.accessList?.map(({ address, storageKeys }) => [
;;   | 		'accessList',
;;   | 		normalizeHex(address),
;;   | 		...storageKeys.map(normalizeHex),
;;   | 	]) ?? []),
;;   | 	...(tx.authorizationList?.map((list) =>
;;   | 		Object.entries(list)
;;   | 			.sort(([a], [b]) => a.localeCompare(b))
;;   | 			.map(([key, value]) => [key, normalizeHex(value)]),
;;   | 	) ?? []),
;;   | 	...(tx.blobVersionedHashes?.map((hash) => ['blobVersionedHash', normalizeHex(hash)]) ?? []),
;;   | 	...(tx.blobs?.map((blob) => ['blob', normalizeHex(typeof blob === 'string' ? blob : bytesToHex(blob))]) ?? []),
;;   | 	...(tx.chainId ? ['chainId', normalizeHex(tx.chainId)] : []),
;;   | 	...(tx.data ? ['data', normalizeHex(tx.data)] : []),
;;   | 	...(tx.from ? ['from', normalizeHex(tx.from)] : []),
;;   | 	...(tx.gas ? ['gas', normalizeHex(tx.gas)] : []),
;;   | 	...(tx.gasPrice ? ['gasPrice', normalizeHex(tx.gasPrice)] : []),
;;   | 	// `input` is the execution-client alias of `data`; without it two calls that differ
;;   | 	// only in `input` calldata shared one cache key.
;;   | 	...(tx.input ? ['input', normalizeHex(tx.input)] : []),
;;   | 	...(tx.maxFeePerBlobGas ? ['maxFeePerBlobGas', normalizeHex(tx.maxFeePerBlobGas)] : []),
;;   | 	...(tx.maxFeePerGas ? ['maxFeePerGas', normalizeHex(tx.maxFeePerGas)] : []),
;;   | 	...(tx.maxPriorityFeePerGas ? ['maxPriorityFeePerGas', normalizeHex(tx.maxPriorityFeePerGas)] : []),
;;   | 	...(tx.nonce ? ['nonce', normalizeHex(tx.nonce)] : []),
;;   | 	...(tx.sidecars?.map((sidecar) =>
;;   | 		Object.entries(sidecar)
;;   | 			.sort(([a], [b]) => a.localeCompare(b))
;;   | 			.map(([key, value]) => [key, normalizeHex(value)]),
;;   | 	) ?? []),
;;   | 	...(tx.to ? ['to', normalizeHex(tx.to)] : []),
;;   | 	...(tx.type ? ['type', normalizeHex(tx.type)] : []),
;;   | 	...(tx.value ? ['value', normalizeHex(tx.value)] : []),
;;   | ]
;; ==========================================================================
(set-info :smt-lib-version 2.6)
(set-info :status unsat)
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
(assert (not
(and (= f1 f2) (= p1 p2)
     (=> f1 (= vf1 vf2))
     (=> p1 (= vp1 vp2)))))
(check-sat)
