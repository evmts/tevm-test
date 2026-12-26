;; ==========================================================================
;; Theorem : cached_transport_replay_is_deterministic
;; Suite   : verify/smt/run_smt_suite.py (generated; do not edit by hand)
;; Claim   :
;;   For EVERY cache state and two consecutive cacheable requests with the same cache key:
;;   the second response equals the first and the second request makes no upstream
;;   call, even though the upstream may answer differently on every call.
;; Method  : assert hypotheses and NOT(claim). Expected `unsat`: no
;;           counterexample exists over the whole input space.
;; Modeled TypeScript source and pinned dependencies:
;; --- packages/test-node/src/snapshot/createCachedTransport.ts (createCachedTransport)
;;   | export const createCachedTransport = <
;;   | 	TTransportType extends string = string,
;;   | 	TRpcAttributes = Record<string, any>,
;;   | 	TEip1193RequestFn extends EIP1193RequestFn = EIP1193RequestFn,
;;   | >(
;;   | 	originalTransport: Transport<TTransportType, TRpcAttributes, TEip1193RequestFn> | { request: TEip1193RequestFn },
;;   | 	snapshotManager: SnapshotManager,
;;   | 	autosave: SnapshotAutosaveMode,
;;   | ): { request: TEip1193RequestFn } => {
;;   | 	// A provider method may read connection state through its receiver.
;;   | 	const provider = 'request' in originalTransport ? originalTransport : originalTransport({})
;;   |
;;   | 	return {
;;   | 		request: async (_params, options) => {
;;   | 			const params = _params as EIP1193Parameters<EIP1474Methods> & { jsonrpc: string }
;;   | 			// If it's not a cached method, pass through to original
;;   | 			if (!isCachedJsonRpcMethod(params)) return provider.request(params, options)
;;   |
;;   | 			// Generate cache key
;;   | 			const cacheKey = ethMethodToCacheKey(params.method)(params)
;;   |
;;   | 			// Check if we have a cached response
;;   | 			if (snapshotManager.has(cacheKey)) return snapshotManager.get(cacheKey)
;;   |
;;   | 			// Otherwise fetch and cache the response
;;   | 			const response = await provider.request(params, options)
;;   | 			snapshotManager.set(cacheKey, response)
;;   |
;;   | 			if (autosave === 'onRequest') await snapshotManager.save()
;;   |
;;   | 			return response
;;   | 		},
;;   | 	} as { request: TEip1193RequestFn }
;;   | }
;; --- packages/test-node/src/snapshot/SnapshotManager.ts (SnapshotManager.get)
;;   | 	get(key: string): any | undefined {
;;   | 		return this.snapshots.get(key)
;;   | 	}
;; --- packages/test-node/src/snapshot/SnapshotManager.ts (SnapshotManager.set)
;;   | 	set(key: string, value: any): void {
;;   | 		this.snapshots.set(key, value)
;;   | 		this.changes.set(key, value)
;;   | 	}
;; --- packages/test-node/src/snapshot/SnapshotManager.ts (SnapshotManager.has)
;;   | 	has(key: string): boolean {
;;   | 		return this.snapshots.has(key)
;;   | 	}
;; ==========================================================================
(set-info :smt-lib-version 2.6)
(set-info :status unsat)
(set-logic QF_AUFLIA)

; SnapshotManager: `present` is has(key), `vals` is get(key)
(declare-fun cacheable (Int) Bool)   ; isCachedJsonRpcMethod(request)
(declare-fun keyOf (Int) Int)        ; ethMethodToCacheKey(method)(request)
(declare-fun upstream (Int Int) Int) ; answer of the n-th upstream call for a request
(define-fun hit ((present (Array Int Bool)) (r Int)) Bool
  (and (cacheable r) (select present (keyOf r))))
(define-fun miss ((present (Array Int Bool)) (r Int)) Bool
  (and (cacheable r) (not (select present (keyOf r)))))
; createCachedTransport request(): state after the call
(define-fun nextPresent ((present (Array Int Bool)) (r Int)) (Array Int Bool)
  (ite (miss present r) (store present (keyOf r) true) present))
(define-fun nextVals ((present (Array Int Bool)) (vals (Array Int Int)) (calls Int) (r Int)) (Array Int Int)
  (ite (miss present r) (store vals (keyOf r) (upstream calls r)) vals))
(define-fun nextCalls ((present (Array Int Bool)) (calls Int) (r Int)) Int
  (ite (hit present r) calls (+ calls 1)))
; createCachedTransport request(): returned response
(define-fun response ((present (Array Int Bool)) (vals (Array Int Int)) (calls Int) (r Int)) Int
  (ite (hit present r) (select vals (keyOf r)) (upstream calls r)))
(declare-const present (Array Int Bool))
(declare-const vals (Array Int Int))
(declare-const calls Int)
(declare-const r Int)
(declare-const r2 Int)
(define-fun present1 () (Array Int Bool) (nextPresent present r))
(define-fun vals1 () (Array Int Int) (nextVals present vals calls r))
(define-fun calls1 () Int (nextCalls present calls r))

(assert (cacheable r))
(assert (cacheable r2))
(assert (= (keyOf r2) (keyOf r)))
(assert (not
(and (= (response present1 vals1 calls1 r2) (response present vals calls r))
     (= (nextCalls present1 calls1 r2) calls1)
     (<= calls1 (+ calls 1)))))
(check-sat)
