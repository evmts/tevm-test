/-
`evm_snapshot` / `evm_revert` semantics of the TEVM node returned by
`createTestSnapshotNode` / `createTestSnapshotClient`.

The node keeps a map from snapshot id to saved state and a counter that only
grows (`@tevm/node` `addSnapshot`, `getSnapshot`, `deleteSnapshotsFrom`):

    evm_snapshot      id = counter; snapshots[id] = state; counter++; return id
    evm_revert(id)    if id is unknown: return false
                      state = snapshots[id]; delete every snapshot with id' ≥ id; return true

AGENTS.md invariant 1 names the two properties proved here: a revert restores
the saved state exactly, and a snapshot id is single use (a successful revert
invalidates that id and every later one).

`scripts/fuzz-differential.mjs` checks this model against the real node over
balances, nonces, code and storage.
-/
namespace TevmTestVerify.Snapshot

/-- Node state: live state, next snapshot id, and saved snapshots (newest first). -/
structure Node (σ : Type) where
  cur : σ
  nextId : Nat
  snaps : List (Nat × σ)

/-- Look a snapshot up by id. -/
def find {σ : Type} (id : Nat) : List (Nat × σ) → Option σ
  | [] => none
  | (k, s) :: rest => if k = id then some s else find id rest

/-- Delete every snapshot with id ≥ `id` (`deleteSnapshotsFrom`). -/
def prune {σ : Type} (id : Nat) : List (Nat × σ) → List (Nat × σ)
  | [] => []
  | (k, s) :: rest => if k < id then (k, s) :: prune id rest else prune id rest

/-- `evm_snapshot`: returns the new node and the snapshot id. -/
def snapshot {σ : Type} (n : Node σ) : Node σ × Nat :=
  ({ cur := n.cur, nextId := n.nextId + 1, snaps := (n.nextId, n.cur) :: n.snaps }, n.nextId)

/-- `evm_revert(id)`: returns the new node and whether the revert happened. -/
def revertTo {σ : Type} (n : Node σ) (id : Nat) : Node σ × Bool :=
  match find id n.snaps with
  | none => (n, false)
  | some s => ({ cur := s, nextId := n.nextId, snaps := prune id n.snaps }, true)

/-- Any state mutation between snapshots (set balance / nonce / code / storage). -/
def write {σ : Type} (n : Node σ) (f : σ → σ) : Node σ :=
  { cur := f n.cur, nextId := n.nextId, snaps := n.snaps }

/-- Apply a list of mutations. -/
def writes {σ : Type} (n : Node σ) : List (σ → σ) → Node σ
  | [] => n
  | f :: fs => writes (write n f) fs

/-- Every stored snapshot id is below the counter. -/
def WF {σ : Type} (n : Node σ) : Prop := ∀ p ∈ n.snaps, p.1 < n.nextId

/-! ### Lookup after pruning -/

/-- Ids at or above the reverted id are gone. -/
theorem find_prune_ge {σ : Type} (id id' : Nat) (h : id ≤ id') :
    ∀ l : List (Nat × σ), find id' (prune id l) = none
  | [] => rfl
  | (k, s) :: rest => by
    simp only [prune]
    split
    · rename_i hk
      have hne : k ≠ id' := by omega
      simp [find, hne, find_prune_ge id id' h rest]
    · exact find_prune_ge id id' h rest

/-- Ids below the reverted id are untouched. -/
theorem find_prune_lt {σ : Type} (id id' : Nat) (h : id' < id) :
    ∀ l : List (Nat × σ), find id' (prune id l) = find id' l
  | [] => rfl
  | (k, s) :: rest => by
    simp only [prune]
    split
    · simp [find, find_prune_lt id id' h rest]
    · rename_i hk
      have hne : k ≠ id' := by omega
      simp [find, hne, find_prune_lt id id' h rest]

theorem find_none_of_all_lt {σ : Type} (id : Nat) :
    ∀ l : List (Nat × σ), (∀ p ∈ l, p.1 < id) → find id l = none
  | [], _ => rfl
  | (k, s) :: rest, h => by
    have hk : k < id := h (k, s) (by simp)
    have hne : k ≠ id := by omega
    have ih := find_none_of_all_lt id rest (fun p hp => h p (List.mem_cons_of_mem _ hp))
    simp [find, hne, ih]

theorem mem_prune {σ : Type} (id : Nat) (p : Nat × σ) :
    ∀ l : List (Nat × σ), p ∈ prune id l → p ∈ l
  | [], h => h
  | (k, s) :: rest, h => by
    simp only [prune] at h
    split at h
    · cases h with
      | head => exact List.mem_cons_self
      | tail _ hm => exact List.mem_cons_of_mem _ (mem_prune id p rest hm)
    · exact List.mem_cons_of_mem _ (mem_prune id p rest h)

/-! ### Fidelity -/

theorem writes_snaps {σ : Type} (fs : List (σ → σ)) :
    ∀ n : Node σ, (writes n fs).snaps = n.snaps ∧ (writes n fs).nextId = n.nextId := by
  induction fs with
  | nil => intro n; exact ⟨rfl, rfl⟩
  | cons f fs ih => intro n; exact ih (write n f)

/--
**Snapshot fidelity (AGENTS.md invariant 1).** Snapshot, apply any mutations,
revert to the returned id: the revert succeeds and the live state is exactly the
state at snapshot time.
-/
theorem revert_restores {σ : Type} (n : Node σ) (fs : List (σ → σ)) :
    (revertTo (writes (snapshot n).1 fs) (snapshot n).2).2 = true ∧
      (revertTo (writes (snapshot n).1 fs) (snapshot n).2).1.cur = n.cur := by
  have hs := (writes_snaps fs (snapshot n).1).1
  have hfind : find (snapshot n).2 (writes (snapshot n).1 fs).snaps = some n.cur := by
    rw [hs]
    simp [snapshot, find]
  simp [revertTo, hfind]

/-! ### Single-use ids -/

/--
**Single use (AGENTS.md invariant 1).** After a successful `evm_revert(id)`, the
id `id` and every later id are invalid: reverting to any of them returns `false`
and changes nothing.
-/
theorem revert_single_use {σ : Type} (n : Node σ) (id id' : Nat)
    (hok : (revertTo n id).2 = true) (hge : id ≤ id') :
    revertTo (revertTo n id).1 id' = ((revertTo n id).1, false) := by
  unfold revertTo at hok ⊢
  cases hf : find id n.snaps with
  | none => simp [hf] at hok
  | some s =>
    simp only [find_prune_ge id id' hge n.snaps]

/-- Snapshots taken before the reverted one stay valid and keep their saved state. -/
theorem revert_keeps_earlier {σ : Type} (n : Node σ) (id id' : Nat)
    (hok : (revertTo n id).2 = true) (hlt : id' < id) :
    find id' (revertTo n id).1.snaps = find id' n.snaps := by
  unfold revertTo at hok ⊢
  cases hf : find id n.snaps with
  | none => simp [hf] at hok
  | some s => exact find_prune_lt id id' hlt n.snaps

/-- A failed revert (unknown id) is a no-op. -/
theorem revert_unknown_noop {σ : Type} (n : Node σ) (id : Nat) (h : find id n.snaps = none) :
    revertTo n id = (n, false) := by
  simp [revertTo, h]

/-! ### Ids are fresh: a snapshot id is never reused -/

theorem wf_snapshot {σ : Type} (n : Node σ) (h : WF n) : WF (snapshot n).1 := by
  intro p hp
  simp only [snapshot] at hp ⊢
  cases hp with
  | head => exact Nat.lt_succ_self _
  | tail _ hm => exact Nat.lt_succ_of_lt (h p hm)

theorem wf_write {σ : Type} (n : Node σ) (f : σ → σ) (h : WF n) : WF (write n f) := h

theorem wf_revertTo {σ : Type} (n : Node σ) (id : Nat) (h : WF n) : WF (revertTo n id).1 := by
  unfold revertTo
  split
  · exact h
  · intro p hp
    exact h p (mem_prune id p n.snaps hp)

/--
**Fresh ids.** The id returned by `evm_snapshot` was not a valid snapshot id
before the call, so a stale id held by a test can never alias a new snapshot.
-/
theorem snapshot_id_fresh {σ : Type} (n : Node σ) (h : WF n) :
    find (snapshot n).2 n.snaps = none :=
  find_none_of_all_lt n.nextId n.snaps h

/-- Snapshot ids strictly increase. -/
theorem snapshot_id_increasing {σ : Type} (n : Node σ) :
    (snapshot n).2 < (snapshot (snapshot n).1).2 := Nat.lt_succ_self _

/-! ### Non-vacuity witnesses -/

def start : Node Nat := { cur := 10, nextId := 1, snaps := [] }

example : (snapshot start).2 = 1 := rfl
example : (revertTo (write (snapshot start).1 (· + 5)) 1).1.cur = 10 := rfl
example : (revertTo (write (snapshot start).1 (· + 5)) 1).2 = true := rfl
example : (revertTo (revertTo (write (snapshot start).1 (· + 5)) 1).1 1).2 = false := rfl
example : (revertTo start 9).2 = false := rfl
example : (snapshot (revertTo (snapshot start).1 1).1).2 = 2 := rfl

end TevmTestVerify.Snapshot
