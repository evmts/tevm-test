/-
Cache-key soundness for `@tevm/test-node`.

Production code:
  `packages/test-node/src/internal/isCachedJsonRpcMethod.ts` (`isStaticBlockTag`)
  `packages/test-node/src/internal/normalizeTx.ts`
  `packages/test-node/src/internal/normalizeUserOperation.ts`

Two properties make a cached response safe to replay:

1. The request is only cached when its block tag is *static*, so the block it
   names cannot change as the chain head advances.
2. The key encoding is injective on the fields it covers, so two different
   requests never share a key.

Property 2 failed for `normalizeUserOperation` before this audit: it emitted
field values without field names, so user operations that differ only in which
optional field carries a value produced the same key. `unlabeled_collision`
is the counterexample, `encode_injective` is the proof for the labeled encoding
that `normalizeTx` already used and `normalizeUserOperation` now uses.
-/
namespace TevmTestVerify.CacheKey

/-! ### Static block tags -/

/-- A block parameter as accepted by the cacheable `eth_*` methods. -/
inductive Tag where
  | latest
  | pending
  | safe
  | finalized
  | earliest
  | number (n : Nat)
  | hash (h : Nat)
  | absent
  deriving DecidableEq, Repr

/-- `isStaticBlockTag`: block hashes, hex block numbers and `earliest`. -/
def isStatic : Tag → Bool
  | .earliest => true
  | .number _ => true
  | .hash _ => true
  | _ => false

/-- A chain view: blocks by number, blocks by hash, and the moving head pointers. -/
structure Chain (B : Type) where
  byNumber : Nat → B
  byHash : Nat → B
  head : Nat
  pendingHead : Nat
  safeHead : Nat
  finalizedHead : Nat

/-- The block a tag resolves to (an absent tag defaults to `latest`). -/
def resolve {B : Type} (c : Chain B) : Tag → B
  | .latest => c.byNumber c.head
  | .pending => c.byNumber c.pendingHead
  | .safe => c.byNumber c.safeHead
  | .finalized => c.byNumber c.finalizedHead
  | .earliest => c.byNumber 0
  | .number n => c.byNumber n
  | .hash h => c.byHash h
  | .absent => c.byNumber c.head

/--
**Static tags are head-independent.** Two views of the same block history that
differ only in their head pointers resolve every static tag to the same block.
This is why `isCachedJsonRpcMethod` may cache exactly those requests.
-/
theorem static_resolve_stable {B : Type} (c₁ c₂ : Chain B)
    (hn : c₁.byNumber = c₂.byNumber) (hh : c₁.byHash = c₂.byHash)
    (t : Tag) (ht : isStatic t = true) : resolve c₁ t = resolve c₂ t := by
  cases t <;> simp [isStatic] at ht <;> simp [resolve, hn, hh]

/-- The dynamic tags are exactly the ones rejected by `isStatic`. -/
theorem dynamic_tags_not_static :
    isStatic .latest = false ∧ isStatic .pending = false ∧ isStatic .safe = false ∧
      isStatic .finalized = false ∧ isStatic .absent = false :=
  ⟨rfl, rfl, rfl, rfl, rfl⟩

/--
**Dynamic tags really move.** For `latest` there are two views of one block
history that resolve to different blocks, so caching it would be unsound.
-/
theorem latest_is_head_dependent :
    ∃ c₁ c₂ : Chain Nat, c₁.byNumber = c₂.byNumber ∧ c₁.byHash = c₂.byHash ∧
      resolve c₁ .latest ≠ resolve c₂ .latest :=
  ⟨{ byNumber := id, byHash := id, head := 1, pendingHead := 0, safeHead := 0, finalizedHead := 0 },
   { byNumber := id, byHash := id, head := 2, pendingHead := 0, safeHead := 0, finalizedHead := 0 },
   rfl, rfl, by decide⟩

/-! ### Key encodings over optional fields -/

/-- A record with optional fields, indexed by field id. -/
abbrev Record (V : Type) := Nat → Option V

/-- Unlabeled encoding (old `normalizeUserOperation`): present values in schema order. -/
def encodeUnlabeled {V : Type} (r : Record V) : List Nat → List V
  | [] => []
  | l :: ls =>
    match r l with
    | some v => v :: encodeUnlabeled r ls
    | none => encodeUnlabeled r ls

/-- Labeled encoding (`normalizeTx`, new `normalizeUserOperation`): `(field, value)` pairs. -/
def encode {V : Type} (r : Record V) : List Nat → List (Nat × V)
  | [] => []
  | l :: ls =>
    match r l with
    | some v => (l, v) :: encode r ls
    | none => encode r ls

/-- Read a field back out of a labeled encoding. -/
def lookup {V : Type} (l : Nat) : List (Nat × V) → Option V
  | [] => none
  | (k, v) :: rest => if k = l then some v else lookup l rest

/--
**The collision.** Two different records (the value sits in field 0 in one and
in field 1 in the other, e.g. `factory` vs `paymaster`) have the same unlabeled
encoding.
-/
theorem unlabeled_collision :
    ∃ r₁ r₂ : Record Nat, r₁ 0 ≠ r₂ 0 ∧ encodeUnlabeled r₁ [0, 1] = encodeUnlabeled r₂ [0, 1] :=
  ⟨fun l => if l = 0 then some 7 else none, fun l => if l = 1 then some 7 else none,
   by decide, by decide⟩

theorem lookup_encode_of_not_mem {V : Type} (r : Record V) (l : Nat) :
    ∀ schema : List Nat, l ∉ schema → lookup l (encode r schema) = none
  | [], _ => rfl
  | k :: ks, h => by
    have hk : k ≠ l := fun e => h (by simp [e])
    have hks : l ∉ ks := fun m => h (List.mem_cons_of_mem _ m)
    have ih := lookup_encode_of_not_mem r l ks hks
    simp only [encode]
    split
    · simp [lookup, hk, ih]
    · exact ih

/-- The labeled encoding has a left inverse on every field of a duplicate-free schema. -/
theorem lookup_encode {V : Type} (r : Record V) (l : Nat) :
    ∀ schema : List Nat, schema.Nodup → l ∈ schema → lookup l (encode r schema) = r l
  | [], _, h => by simp at h
  | k :: ks, hnd, h => by
    have hnd' := List.nodup_cons.mp hnd
    simp only [encode]
    by_cases hkl : k = l
    · subst hkl
      split
      · rename_i v hv
        simp [lookup, hv]
      · rename_i hv
        rw [hv]
        exact lookup_encode_of_not_mem r k ks hnd'.1
    · have hmem : l ∈ ks := by
        cases h with
        | head => exact absurd rfl hkl
        | tail _ hm => exact hm
      have ih := lookup_encode r l ks hnd'.2 hmem
      split
      · simp [lookup, hkl, ih]
      · exact ih

/--
**Injectivity of the labeled encoding.** Over a duplicate-free schema, equal
keys imply equal records on every schema field: no two distinct requests collide.
-/
theorem encode_injective {V : Type} (r₁ r₂ : Record V) (schema : List Nat)
    (hnd : schema.Nodup) (h : encode r₁ schema = encode r₂ schema) :
    ∀ l ∈ schema, r₁ l = r₂ l := by
  intro l hl
  rw [← lookup_encode r₁ l schema hnd hl, ← lookup_encode r₂ l schema hnd hl, h]

/-- Encoding two schema segments separately preserves the order of present fields. -/
theorem encode_append {V : Type} (r : Record V) (left right : List Nat) :
    encode r (left ++ right) = encode r left ++ encode r right := by
  induction left with
  | nil => rfl
  | cons k ks ih => cases hk : r k <;> simp [encode, hk, ih]

/-- Joining independently encoded segments still identifies each field in a duplicate-free schema. -/
theorem encode_append_injective {V : Type} (r₁ r₂ : Record V)
    (left right : List Nat) (hnd : (left ++ right).Nodup)
    (h : encode r₁ left ++ encode r₁ right = encode r₂ left ++ encode r₂ right) :
    ∀ l ∈ left ++ right, r₁ l = r₂ l := by
  apply encode_injective r₁ r₂ (left ++ right) hnd
  simpa only [encode_append] using h

/-! ### Non-vacuity witnesses -/

example : encode (fun l => if l = 0 then some 7 else none) [0, 1] = [(0, 7)] := by decide
example : encode (fun l => if l = 1 then some 7 else none) [0, 1] = [(1, 7)] := by decide
example : isStatic (.number 5) = true := rfl
example : isStatic .latest = false := rfl

end TevmTestVerify.CacheKey
