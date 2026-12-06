/-
Checkpoint / commit / revert stack semantics of the state manager behind
`createTestSnapshotNode` and `createTestSnapshotClient`.

`@tevm/test-node` hands every test a TEVM node whose state manager exposes
`checkpoint()`, `commit()` and `revert()`. AGENTS.md invariant 1 requires that a
revert restores balances, nonces, code and storage bit for bit. This module is
the reference model: `scripts/fuzz-differential.mjs` replays random operation
traces against the real state manager and against `run` (through the
`tevm-test-lean-ref` oracle) and requires identical storage after every trace.

The state type `σ` is abstract, so every theorem holds for the whole account
state (balance, nonce, code, storage), not just for one storage map.
-/
namespace TevmTestVerify.Journal

/-- Live state plus the stack of states saved by open checkpoints (newest first). -/
structure Journal (σ : Type) where
  cur : σ
  saved : List σ

/-- Journal operations. `write f` is any state mutation (putStorage, putAccount, ...). -/
inductive Op (σ : Type) where
  | write (f : σ → σ)
  | checkpoint
  | commit
  | revert

/-- One operation. `commit` and `revert` with no open checkpoint are no-ops. -/
def step {σ : Type} (j : Journal σ) : Op σ → Journal σ
  | .write f => { cur := f j.cur, saved := j.saved }
  | .checkpoint => { cur := j.cur, saved := j.cur :: j.saved }
  | .commit =>
    match j.saved with
    | [] => j
    | _ :: rest => { cur := j.cur, saved := rest }
  | .revert =>
    match j.saved with
    | [] => j
    | s :: rest => { cur := s, saved := rest }

/-- Run a trace of operations. -/
def run {σ : Type} (j : Journal σ) : List (Op σ) → Journal σ
  | [] => j
  | op :: ops => run (step j op) ops

/-- Number of open checkpoints. -/
def depth {σ : Type} (j : Journal σ) : Nat := j.saved.length

/--
Relative nesting depth after a trace that starts at relative depth `d`, or `none`
if the trace closes a checkpoint it did not open.
-/
def nesting {σ : Type} (d : Nat) : List (Op σ) → Option Nat
  | [] => some d
  | .write _ :: ops => nesting d ops
  | .checkpoint :: ops => nesting (d + 1) ops
  | .commit :: ops => if d = 0 then none else nesting (d - 1) ops
  | .revert :: ops => if d = 0 then none else nesting (d - 1) ops

/-! ### Single-step laws -/

/-- **Revert undoes a checkpoint.** -/
theorem revert_checkpoint {σ : Type} (j : Journal σ) :
    step (step j .checkpoint) .revert = j := by
  cases j
  rfl

/-- **Commit closes a checkpoint without touching the live state.** -/
theorem commit_checkpoint {σ : Type} (j : Journal σ) :
    step (step j .checkpoint) .commit = j := by
  cases j
  rfl

theorem depth_checkpoint {σ : Type} (j : Journal σ) :
    depth (step j .checkpoint) = depth j + 1 := rfl

theorem depth_write {σ : Type} (j : Journal σ) (f : σ → σ) :
    depth (step j (.write f)) = depth j := rfl

theorem depth_revert {σ : Type} (j : Journal σ) :
    depth (step j .revert) = depth j - 1 := by
  cases j with
  | mk cur saved =>
    cases saved <;> simp [step, depth]

theorem depth_commit {σ : Type} (j : Journal σ) :
    depth (step j .commit) = depth j - 1 := by
  cases j with
  | mk cur saved =>
    cases saved <;> simp [step, depth]

/-- Commit never changes the live state. -/
theorem cur_commit {σ : Type} (j : Journal σ) : (step j .commit).cur = j.cur := by
  cases j with
  | mk cur saved =>
    cases saved <;> rfl

/-- Checkpoint never changes the live state. -/
theorem cur_checkpoint {σ : Type} (j : Journal σ) : (step j .checkpoint).cur = j.cur := rfl

/-- Revert with an open checkpoint restores exactly the state saved by that checkpoint. -/
theorem cur_revert {σ : Type} (cur s : σ) (rest : List σ) :
    (step { cur := cur, saved := s :: rest } .revert).cur = s := rfl

theorem run_append {σ : Type} (ops₁ ops₂ : List (Op σ)) (j : Journal σ) :
    run j (ops₁ ++ ops₂) = run (run j ops₁) ops₂ := by
  induction ops₁ generalizing j with
  | nil => rfl
  | cons op ops ih => exact ih (step j op)

/-! ### Frame theorem: well-nested traces never touch the checkpoints below them -/

/--
**Frame.** A trace that never closes a checkpoint it did not open leaves the
enclosing checkpoint stack `base` untouched and ends with exactly as many extra
open checkpoints as `nesting` reports.
-/
theorem run_frame {σ : Type} (base : List σ) :
    ∀ (ops : List (Op σ)) (j : Journal σ) (extras : List σ) (n : Nat),
      j.saved = extras ++ base → nesting extras.length ops = some n →
      ∃ extras', (run j ops).saved = extras' ++ base ∧ extras'.length = n
  | [], j, extras, n, hs, hn => by
    simp only [nesting, Option.some.injEq] at hn
    exact ⟨extras, hs, hn⟩
  | .write f :: ops, j, extras, n, hs, hn => by
    simp only [nesting] at hn
    exact run_frame base ops (step j (.write f)) extras n hs hn
  | .checkpoint :: ops, j, extras, n, hs, hn => by
    simp only [nesting] at hn
    refine run_frame base ops (step j .checkpoint) (j.cur :: extras) n ?_ hn
    simp [step, hs]
  | .commit :: ops, j, extras, n, hs, hn => by
    cases extras with
    | nil => simp [nesting] at hn
    | cons e es =>
      simp only [nesting, List.length_cons, Nat.add_one_ne_zero, ite_false,
        Nat.add_sub_cancel] at hn
      refine run_frame base ops (step j .commit) es n ?_ hn
      cases j with
      | mk cur saved =>
        simp only at hs
        subst hs
        rfl
  | .revert :: ops, j, extras, n, hs, hn => by
    cases extras with
    | nil => simp [nesting] at hn
    | cons e es =>
      simp only [nesting, List.length_cons, Nat.add_one_ne_zero, ite_false,
        Nat.add_sub_cancel] at hn
      refine run_frame base ops (step j .revert) es n ?_ hn
      cases j with
      | mk cur saved =>
        simp only at hs
        subst hs
        rfl

/--
**Snapshot fidelity (AGENTS.md invariant 1).** Take a checkpoint, run *any*
well-nested trace that closes everything it opens, then revert: the journal is
exactly the one before the checkpoint. Every write made in between is undone,
no matter how many nested checkpoints, commits and reverts happened.
-/
theorem revert_restores {σ : Type} (j : Journal σ) (ops : List (Op σ))
    (h : nesting 0 ops = some 0) :
    step (run (step j .checkpoint) ops) .revert = j := by
  have hs : (step j .checkpoint).saved = [] ++ (j.cur :: j.saved) := rfl
  obtain ⟨extras', hsaved, hlen⟩ :=
    run_frame (j.cur :: j.saved) ops (step j .checkpoint) [] 0 hs h
  have hnil : extras' = [] := List.eq_nil_of_length_eq_zero hlen
  subst hnil
  cases hr : run (step j .checkpoint) ops with
  | mk cur saved =>
    rw [hr] at hsaved
    simp only [List.nil_append] at hsaved
    subst hsaved
    cases j
    rfl

/--
**Commit keeps the work.** The same trace followed by a commit closes the
checkpoint, keeps the live state the trace produced, and restores the enclosing
checkpoint stack.
-/
theorem commit_keeps {σ : Type} (j : Journal σ) (ops : List (Op σ))
    (h : nesting 0 ops = some 0) :
    (step (run (step j .checkpoint) ops) .commit).saved = j.saved ∧
      (step (run (step j .checkpoint) ops) .commit).cur = (run (step j .checkpoint) ops).cur := by
  have hs : (step j .checkpoint).saved = [] ++ (j.cur :: j.saved) := rfl
  obtain ⟨extras', hsaved, hlen⟩ :=
    run_frame (j.cur :: j.saved) ops (step j .checkpoint) [] 0 hs h
  have hnil : extras' = [] := List.eq_nil_of_length_eq_zero hlen
  subst hnil
  cases hr : run (step j .checkpoint) ops with
  | mk cur saved =>
    rw [hr] at hsaved
    simp only [List.nil_append] at hsaved
    subst hsaved
    exact ⟨rfl, rfl⟩

/-- Writes alone never open or close a checkpoint. -/
theorem nesting_writes {σ : Type} (d : Nat) (fs : List (σ → σ)) :
    nesting d (fs.map Op.write) = some d := by
  induction fs with
  | nil => rfl
  | cons f fs ih => simpa [nesting] using ih

/-- **Corollary.** Any number of plain writes between checkpoint and revert is undone. -/
theorem revert_undoes_writes {σ : Type} (j : Journal σ) (fs : List (σ → σ)) :
    step (run (step j .checkpoint) (fs.map Op.write)) .revert = j :=
  revert_restores j (fs.map Op.write) (nesting_writes 0 fs)

/-! ### Non-vacuity witnesses on a concrete `Nat` state -/

example :
    (run ({ cur := 7, saved := [] } : Journal Nat)
      [.checkpoint, .write (· + 1), .checkpoint, .write (· * 2), .commit, .revert]).cur = 7 := rfl

example :
    (run ({ cur := 7, saved := [] } : Journal Nat)
      [.checkpoint, .write (· + 1), .commit]).cur = 8 := rfl

example : nesting (σ := Nat) 0 [.checkpoint, .write id, .revert] = some 0 := rfl
example : nesting (σ := Nat) 0 [.revert] = none := rfl

end TevmTestVerify.Journal
