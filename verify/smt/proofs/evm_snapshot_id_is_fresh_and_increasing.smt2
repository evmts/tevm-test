;; ==========================================================================
;; Theorem : evm_snapshot_id_is_fresh_and_increasing
;; Suite   : verify/smt/run_smt_suite.py (generated; do not edit by hand)
;; Claim   :
;;   For EVERY node state in which all live snapshot ids are below the counter:
;;   evm_snapshot returns an id that was not live before, keeps all live ids below the
;;   new counter, and the counter strictly grows. A stale id can never alias a new
;;   snapshot.
;; Method  : assert hypotheses and NOT(claim). Expected `unsat`: no
;;           counterexample exists over the whole input space.
;; Modeled TypeScript source and pinned dependencies:
;; --- packages/test-node/src/createTestSnapshotNode.ts (createTestSnapshotNode)
;;   | export const createTestSnapshotNode = (options: TestSnapshotNodeOptions): TestSnapshotNode => {
;;   | 	const client = createTestSnapshotClient(options)
;;   | 	const node = client.transport.tevm as TevmNode<'fork'>
;;   |
;;   | 	return node.extend(() => ({
;;   | 		server: client.server,
;;   | 		saveSnapshots: client.saveSnapshots,
;;   | 	}))
;;   | }
;; --- packages/test-node/src/createTestSnapshotClient.ts (createTestSnapshotClient)
;;   | export const createTestSnapshotClient = <
;;   | 	TCommon extends Common & Chain = Common & Chain,
;;   | 	TAccountOrAddress extends Account | Address | undefined = undefined,
;;   | 	TRpcSchema extends RpcSchema | undefined = TevmRpcSchema,
;; --- pnpm-lock.yaml (@tevm/node resolved to 1.0.0-rc.151)
;; --- pnpm-lock.yaml (@tevm/actions resolved to 1.0.0-rc.151)
;; ==========================================================================
(set-info :smt-lib-version 2.6)
(set-info :status unsat)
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
(assert (not
(and (not (select valid newId))
     (select valid2 newId)
     (inv valid2 counter2 j)
     (> counter2 newId))))
(check-sat)
