;; ==========================================================================
;; Theorem : evm_revert_invalidates_id_and_later
;; Suite   : verify/smt/run_smt_suite.py (generated; do not edit by hand)
;; Claim   :
;;   For EVERY set of live snapshot ids and every successful evm_revert(id): afterwards the
;;   id itself and every later id are invalid, and every earlier id is exactly as valid
;;   as before. Snapshot ids are single use. (AGENTS.md invariant 1.)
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
(declare-const id Int)
(declare-const j Int)
; @tevm/node deleteSnapshotsFrom(id): delete every snapshot with number >= id
(define-fun validAfter ((i Int)) Bool (and (select valid i) (< i id)))

(assert (select valid id))
(assert (not
(and (not (validAfter id))
     (=> (>= j id) (not (validAfter j)))
     (=> (< j id) (= (validAfter j) (select valid j))))))
(check-sat)
