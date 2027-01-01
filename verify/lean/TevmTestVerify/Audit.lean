/-
Axiom audit. `#assert_axioms` fails the build if a named theorem depends on any
axiom outside Lean's three standard ones (`propext`, `Classical.choice`,
`Quot.sound`). In particular it rejects `sorryAx` (an unfinished proof) and
`Lean.ofReduceBool` (`native_decide`), and it fails on a misspelled or deleted
theorem name, so the headline results cannot silently disappear.
-/
import Lean
import TevmTestVerify.Hex
import TevmTestVerify.Journal
import TevmTestVerify.Snapshot
import TevmTestVerify.RpcCache
import TevmTestVerify.CacheKey

open Lean Elab Command

elab "#assert_axioms " ids:ident+ : command => do
  let allowed : List Name := [``propext, ``Classical.choice, ``Quot.sound]
  for id in ids do
    let name ← liftCoreM <| realizeGlobalConstNoOverloadWithInfo id
    let axioms ← liftCoreM <| collectAxioms name
    for a in axioms do
      unless allowed.contains a do
        throwErrorAt id "{name} depends on the non-standard axiom {a}"

namespace TevmTestVerify

#assert_axioms
  Hex.value_trim Hex.trim_idem Hex.trim_length_even
  Hex.equalHex_refl Hex.equalHex_symm Hex.equalHex_trans Hex.equalHex_zero_cons
  Hex.equalHex_trim_left Hex.equalHex_trim_right
  Hex.equalHex_sound Hex.equalHex_complete Hex.equalHex_iff_value_eq Hex.equalHex_nil_iff

#assert_axioms
  Journal.revert_checkpoint Journal.commit_checkpoint Journal.run_frame
  Journal.revert_restores Journal.commit_keeps Journal.revert_undoes_writes
  Journal.depth_revert Journal.depth_commit Journal.cur_commit

#assert_axioms
  Snapshot.revert_restores Snapshot.revert_single_use Snapshot.revert_keeps_earlier
  Snapshot.revert_unknown_noop Snapshot.snapshot_id_fresh Snapshot.snapshot_id_increasing
  Snapshot.wf_snapshot Snapshot.wf_revertTo Snapshot.run_counter
  Snapshot.find_run_iff Snapshot.revert_restores_trace_iff Snapshot.revert_single_use_trace

#assert_axioms
  RpcCache.hit RpcCache.miss RpcCache.pending RpcCache.passthrough RpcCache.cache_stable
  RpcCache.replay_deterministic RpcCache.replay_ignores_upstream RpcCache.calls_monotone
  RpcCache.transparent
  RpcCache.merge_idempotent RpcCache.agreeing_commute RpcCache.conflict_order
  RpcCache.untouched_across_saves RpcCache.warm_trace RpcCache.passthrough_trace
  RpcCache.merge_preserves RpcCache.later_edit_wins RpcCache.retry_equivalent RpcCache.disjoint_commute

#assert_axioms
  CacheKey.static_resolve_stable CacheKey.dynamic_tags_not_static
  CacheKey.latest_is_head_dependent CacheKey.unlabeled_collision
  CacheKey.lookup_encode CacheKey.encode_injective
  CacheKey.encode_append CacheKey.encode_append_injective

end TevmTestVerify
