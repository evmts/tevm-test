/-
JSON-RPC snapshot cache semantics of `createCachedTransport` + `SnapshotManager`.

Production sources and pseudocode:
  `packages/test-node/src/snapshot/createCachedTransport.ts`
  `packages/test-node/src/snapshot/SnapshotManager.ts` (`has` / `get` / `set`)

    if (!isCachedJsonRpcMethod(params)) return provider.request(params, options)
    const cacheKey = ethMethodToCacheKey(params.method)(params)
    if (hasRecordableResponse(cacheKey)) return snapshotManager.get(cacheKey)
    const response = await provider.request(params, options)
    if (recordable(r, response)) snapshotManager.set(cacheKey, response)
    return response

The logical cache contains replayable entries. Legacy null receipts are treated
as absent. A null result on a non-receipt method may still be a replayable value.
The model describes sequential requests, with a separate per-path merge below.

The upstream is modeled as a function of the *call index* and the request, so it
may answer the same request differently on every call (a live chain does).
AGENTS.md invariant 1: cached responses replay deterministically and a cache hit
never invokes the upstream transport.
-/
namespace TevmTestVerify.RpcCache

/-- Transport state: the snapshot map and the number of upstream calls made so far. -/
structure State (K V : Type) where
  cache : K → Option V
  calls : Nat

/-- Static configuration of one cached transport. -/
structure Config (R K V : Type) where
  /-- `isCachedJsonRpcMethod` -/
  cacheable : R → Bool
  /-- `ethMethodToCacheKey(method)(request)` -/
  key : R → K
  /-- Upstream transport: answer of the `n`-th upstream call for a request. -/
  upstream : Nat → R → V
  /-- A pending null receipt is not recordable. -/
  recordable : R → V → Bool := fun _ _ => true

/-- `SnapshotManager.set`. -/
def insert {K V : Type} [DecidableEq K] (c : K → Option V) (k : K) (v : V) : K → Option V :=
  fun k' => if k' = k then some v else c k'

/-- One `request` through the cached transport: new state and the response. -/
def request {R K V : Type} [DecidableEq K] (cfg : Config R K V) (s : State K V) (r : R) :
    State K V × V :=
  if cfg.cacheable r then
    match s.cache (cfg.key r) with
    | some v => (s, v)
    | none =>
      let v := cfg.upstream s.calls r
      let updated := if cfg.recordable r v then insert s.cache (cfg.key r) v else s.cache
      ({ cache := updated, calls := s.calls + 1 }, v)
  else
    ({ cache := s.cache, calls := s.calls + 1 }, cfg.upstream s.calls r)

/-- Run a list of requests, returning the final state. -/
def runState {R K V : Type} [DecidableEq K] (cfg : Config R K V) (s : State K V) :
    List R → State K V
  | [] => s
  | r :: rs => runState cfg (request cfg s r).1 rs

/-! ### Hit / miss / pass-through -/

/-- **Cache hit.** No upstream call, no state change, the recorded response is returned. -/
theorem hit {R K V : Type} [DecidableEq K] (cfg : Config R K V) (s : State K V) (r : R) (v : V)
    (hc : cfg.cacheable r = true) (hk : s.cache (cfg.key r) = some v) :
    request cfg s r = (s, v) := by
  simp [request, hc, hk]

/-- **Recordable cache miss.** Exactly one upstream call, and its response is recorded under the key. -/
theorem miss {R K V : Type} [DecidableEq K] (cfg : Config R K V) (s : State K V) (r : R)
    (hc : cfg.cacheable r = true) (hk : s.cache (cfg.key r) = none)
    (hr : cfg.recordable r (cfg.upstream s.calls r) = true) :
    (request cfg s r).2 = cfg.upstream s.calls r ∧
      (request cfg s r).1.calls = s.calls + 1 ∧
      (request cfg s r).1.cache (cfg.key r) = some (cfg.upstream s.calls r) := by
  simp [request, hc, hk, hr, insert]

/-- A pending receipt returns upstream's answer without recording a cache hit. -/
theorem pending {R K V : Type} [DecidableEq K] (cfg : Config R K V) (s : State K V) (r : R)
    (hc : cfg.cacheable r = true) (hk : s.cache (cfg.key r) = none)
    (hr : cfg.recordable r (cfg.upstream s.calls r) = false) :
    request cfg s r = ({ s with calls := s.calls + 1 }, cfg.upstream s.calls r) := by
  simp [request, hc, hk, hr]

/-- **Pass-through.** Uncacheable requests always reach upstream and never write the cache. -/
theorem passthrough {R K V : Type} [DecidableEq K] (cfg : Config R K V) (s : State K V) (r : R)
    (hc : cfg.cacheable r = false) :
    (request cfg s r).2 = cfg.upstream s.calls r ∧
      (request cfg s r).1.calls = s.calls + 1 ∧
      (request cfg s r).1.cache = s.cache := by
  simp [request, hc]

/-! ### Replay determinism -/

/-- A recorded entry is never overwritten by a later request. -/
theorem cache_stable_step {R K V : Type} [DecidableEq K] (cfg : Config R K V) (s : State K V)
    (r : R) (k : K) (v : V) (hk : s.cache k = some v) :
    (request cfg s r).1.cache k = some v := by
  unfold request
  split
  · split
    · exact hk
    · rename_i hnone
      have hne : k ≠ cfg.key r := by
        intro h
        rw [h, hnone] at hk
        cases hk
      by_cases hr : cfg.recordable r (cfg.upstream s.calls r) = true <;>
        simp [hr, insert, hne, hk]
  · exact hk

/-- A recorded entry survives any trace of later requests. -/
theorem cache_stable {R K V : Type} [DecidableEq K] (cfg : Config R K V) (rs : List R) :
    ∀ (s : State K V) (k : K) (v : V), s.cache k = some v → (runState cfg s rs).cache k = some v := by
  induction rs with
  | nil => intro s k v hk; exact hk
  | cons r rs ih =>
    intro s k v hk
    exact ih (request cfg s r).1 k v (cache_stable_step cfg s r k v hk)

/-- After a cacheable request with a recordable answer, its key is recorded with the response that was returned. -/
theorem recorded_after_request {R K V : Type} [DecidableEq K] (cfg : Config R K V)
    (s : State K V) (r : R) (hc : cfg.cacheable r = true)
    (hr : cfg.recordable r (request cfg s r).2 = true) :
    (request cfg s r).1.cache (cfg.key r) = some (request cfg s r).2 := by
  unfold request
  simp only [hc, ite_true]
  split
  · rename_i v hv
    exact hv
  · rename_i hnone
    simp [request, hc, hnone] at hr
    simp [insert, hr]

/--
**Deterministic replay (AGENTS.md invariant 1).** Once a cacheable request has
received a recordable answer, every later request with the same cache key returns that same
response and makes no upstream call, whatever happened in between and however
the upstream's answers changed.
-/
theorem replay_deterministic {R K V : Type} [DecidableEq K] (cfg : Config R K V)
    (s : State K V) (r : R) (between : List R) (r' : R)
    (hc : cfg.cacheable r = true) (hc' : cfg.cacheable r' = true)
    (hkey : cfg.key r' = cfg.key r)
    (hr : cfg.recordable r (request cfg s r).2 = true) :
    let s₁ := (request cfg s r).1
    let s₂ := runState cfg s₁ between
    request cfg s₂ r' = (s₂, (request cfg s r).2) := by
  intro s₁ s₂
  have h1 : s₁.cache (cfg.key r) = some (request cfg s r).2 := recorded_after_request cfg s r hc hr
  have h2 : s₂.cache (cfg.key r) = some (request cfg s r).2 :=
    cache_stable cfg between s₁ (cfg.key r) (request cfg s r).2 h1
  exact hit cfg s₂ r' (request cfg s r).2 hc' (by rw [hkey]; exact h2)

/--
**Replay across transports.** A second transport that loads the persisted cache
answers from it without consulting its own upstream: the response does not
depend on `cfg'.upstream` at all (the replay upstream may even be offline).
-/
theorem replay_ignores_upstream {R K V : Type} [DecidableEq K] (cfg cfg' : Config R K V)
    (s : State K V) (r : R) (v : V)
    (hcache : cfg'.cacheable = cfg.cacheable) (hkey : cfg'.key = cfg.key)
    (hc : cfg.cacheable r = true) (hk : s.cache (cfg.key r) = some v) :
    request cfg' s r = (s, v) :=
  hit cfg' s r v (by rw [hcache]; exact hc) (by rw [hkey]; exact hk)

/-- The upstream call counter never decreases. -/
theorem calls_monotone {R K V : Type} [DecidableEq K] (cfg : Config R K V) (s : State K V)
    (r : R) : s.calls ≤ (request cfg s r).1.calls := by
  unfold request
  split
  · split
    · exact Nat.le_refl _
    · exact Nat.le_succ _
  · exact Nat.le_succ _

/-! ### Transparency: why cache keys must not collide -/

/--
**Transparency.** Assume the upstream is a pure function of the request and that
requests sharing a cache key have the same upstream answer (key soundness). If
every recorded entry agrees with the upstream, the cached transport is
observationally identical to the upstream for every cacheable request.

The key-soundness hypothesis is exactly what an unlabeled key encoding violates
(see `CacheKey.unlabeled_collision`): two different requests share a key, so the
second one replays the first one's answer.
-/
theorem transparent {R K V : Type} [DecidableEq K] (cfg : Config R K V) (answer : R → V)
    (hpure : ∀ n r, cfg.upstream n r = answer r)
    (hsound : ∀ r r', cfg.key r = cfg.key r' → answer r = answer r')
    (s : State K V)
    (hinv : ∀ r v, s.cache (cfg.key r) = some v → v = answer r) (r : R) :
    (request cfg s r).2 = answer r ∧
      (∀ r' v, (request cfg s r).1.cache (cfg.key r') = some v → v = answer r') := by
  unfold request
  split
  · split
    · rename_i v hv
      exact ⟨hinv r v hv, hinv⟩
    · refine ⟨hpure s.calls r, ?_⟩
      intro r' v hv
      by_cases hr : cfg.recordable r (cfg.upstream s.calls r) = true
      · simp only [hr, ite_true, insert] at hv
        split at hv
        · rename_i heq
          cases hv
          rw [hpure]
          exact hsound r r' heq.symm
        · exact hinv r' v hv
      · simp only [hr] at hv
        exact hinv r' v hv
  · exact ⟨hpure s.calls r, hinv⟩

/-! ### Persistence

Model one successful atomic replacement in the per-path queue. A batch contains
only edited keys. An absent edit differs from a present JSON null value.
This abstraction assumes successful I/O and serialization by one loaded module. -/

def mergeEdits {K V : Type} (disk batch : K → Option V) : K → Option V :=
  fun k => match batch k with
    | some v => some v
    | none => disk k

theorem merge_preserves {K V : Type} (disk batch : K → Option V) (k : K)
    (h : batch k = none) : mergeEdits disk batch k = disk k := by
  simp [mergeEdits, h]

theorem later_edit_wins {K V : Type} (disk first second : K → Option V) (k : K) (v : V)
    (h : second k = some v) : mergeEdits (mergeEdits disk first) second k = some v := by
  simp [mergeEdits, h]

theorem retry_equivalent {K V : Type} (disk failed next : K → Option V) :
    mergeEdits disk (mergeEdits failed next) = mergeEdits (mergeEdits disk failed) next := by
  funext k
  cases h : next k <;> simp [mergeEdits, h]

theorem disjoint_commute {K V : Type} (disk first second : K → Option V)
    (disjoint : ∀ k, first k = none ∨ second k = none) :
    mergeEdits (mergeEdits disk first) second = mergeEdits (mergeEdits disk second) first := by
  funext k
  rcases disjoint k with left | right
  · simp [mergeEdits, left]
  · simp [mergeEdits, right]

/-- Retrying an already persisted batch is idempotent, even for a present null. -/
theorem merge_idempotent {K V : Type} (disk batch : K → Option V) :
    mergeEdits (mergeEdits disk batch) batch = mergeEdits disk batch := by
  funext k
  cases h : batch k <;> simp [mergeEdits, h]

/-- Two writers can overlap, provided they agree on every overlapping key. -/
theorem agreeing_commute {K V : Type} (disk first second : K → Option V)
    (agree : ∀ k a b, first k = some a → second k = some b → a = b) :
    mergeEdits (mergeEdits disk first) second = mergeEdits (mergeEdits disk second) first := by
  funext k
  cases h₁ : first k with
  | none => simp [mergeEdits, h₁]
  | some a =>
    cases h₂ : second k with
    | none => simp [mergeEdits, h₂]
    | some b => simp [mergeEdits, h₁, h₂, agree k a b h₁ h₂]

/-- Conflicting writes to a key are observably order-dependent. -/
theorem conflict_order {K V : Type} (disk first second : K → Option V) (k : K) (a b : V)
    (ha : first k = some a) (hb : second k = some b) (different : a ≠ b) :
    mergeEdits (mergeEdits disk first) second k ≠ mergeEdits (mergeEdits disk second) first k := by
  rw [later_edit_wins disk first second k b hb, later_edit_wins disk second first k a ha]
  exact fun h => different (Option.some.inj h.symm)

/-- No batch in a sequence edits the key, so the original on-disk value survives. -/
theorem untouched_across_saves {K V : Type} (batches : List (K → Option V))
    (disk : K → Option V) (k : K) (clean : ∀ batch ∈ batches, batch k = none) :
    batches.foldl mergeEdits disk k = disk k := by
  induction batches generalizing disk with
  | nil => rfl
  | cons batch rest ih =>
    rw [List.foldl_cons, ih _ (fun b hb => clean b (List.Mem.tail batch hb))]
    exact merge_preserves disk batch k (clean batch (List.Mem.head rest))

/-- Replaying an entire warm trace has no observable effect on the transport. -/
theorem warm_trace {R K V : Type} [DecidableEq K] (cfg : Config R K V)
    (s : State K V) (rs : List R)
    (warm : ∀ r ∈ rs, cfg.cacheable r = true ∧ ∃ v, s.cache (cfg.key r) = some v) :
    runState cfg s rs = s := by
  induction rs with
  | nil => rfl
  | cons r rest ih =>
    obtain ⟨hc, v, hv⟩ := warm r (List.Mem.head rest)
    rw [runState, hit cfg s r v hc hv]
    exact ih (fun q hq => warm q (List.Mem.tail r hq))

/-- An arbitrary sequence of moving-tag reads is never recorded. -/
theorem passthrough_trace {R K V : Type} [DecidableEq K] (cfg : Config R K V)
    (s : State K V) (rs : List R) (live : ∀ r ∈ rs, cfg.cacheable r = false) :
    (runState cfg s rs).calls = s.calls + rs.length ∧ (runState cfg s rs).cache = s.cache := by
  induction rs generalizing s with
  | nil => exact ⟨rfl, rfl⟩
  | cons r rest ih =>
    obtain ⟨_, stepCalls, stepCache⟩ := passthrough cfg s r (live r (List.Mem.head rest))
    obtain ⟨calls, cache⟩ := ih (request cfg s r).1 (fun q hq => live q (List.Mem.tail r hq))
    rw [runState, calls, cache, stepCalls, stepCache, List.length_cons]
    exact ⟨by omega, rfl⟩

/-! ### Non-vacuity witnesses -/

/-- Upstream that answers with its own call index: every call differs. -/
def demo : Config (Bool × Nat) Nat Nat :=
  { cacheable := fun r => r.1, key := fun r => r.2, upstream := fun n _ => n }

def empty : State Nat Nat := { cache := fun _ => none, calls := 0 }

example : (request demo empty (true, 5)).2 = 0 := rfl
example : (request demo (request demo empty (true, 5)).1 (true, 5)).2 = 0 := rfl
example : (request demo (request demo empty (true, 5)).1 (true, 5)).1.calls = 1 := rfl
example : (request demo (request demo empty (false, 5)).1 (false, 5)).2 = 1 := rfl
example : (request demo (request demo empty (false, 5)).1 (false, 5)).1.calls = 2 := rfl

/-- Poll once while pending, then replay the first mined answer. -/
def polling : Config (Bool × Nat) Nat Nat :=
  { demo with recordable := fun r v => !r.1 || v != 0 }

example : (runState polling empty [(true, 5), (true, 5), (true, 5)]).calls = 2 := rfl
example : (runState polling empty [(true, 5), (true, 5), (true, 5)]).cache 5 = some 1 := rfl

end TevmTestVerify.RpcCache
