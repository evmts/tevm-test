/-
Matcher soundness for `@tevm/test-matchers` `toEqualHex` (normalized mode).

Production code: `packages/test-matchers/src/matchers/utils/toEqualHex.ts`.
In normalized mode the matcher computes `trim(received)` and `trim(expected)`
with viem's `trim`, converts both to bytes and compares the bytes. Byte equality
of two even-length digit strings is digit-list equality, so the matcher passes
exactly when `trim a = trim b`.

A hex string is modeled as its list of nibble values (most significant first).
Case folding is out of scope here: the SMT suite proves that ASCII case folding
of hex characters preserves the nibble value (`hex_char_case_fold_nibble.smt2`).

The model of viem `trim` (direction `left`):

    sliceLength = number of leading '0' characters among the first `length - 1`
    data        = data.slice(sliceLength)
    result      = data.length % 2 === 1 ? '0' + data : data
-/
namespace TevmTestVerify.Hex

/-- Drop leading zero nibbles but always keep the last nibble (viem `trim` loop bound). -/
def stripZeros : List Nat → List Nat
  | [] => []
  | [d] => [d]
  | d :: e :: ds => if d = 0 then stripZeros (e :: ds) else d :: e :: ds

/-- viem re-pads an odd number of nibbles with one leading zero. -/
def padEven (ds : List Nat) : List Nat :=
  if ds.length % 2 = 1 then 0 :: ds else ds

/-- viem `trim(hex)` on nibble lists. -/
def trim (ds : List Nat) : List Nat := padEven (stripZeros ds)

/-- Big-endian base-16 value of a nibble list. -/
def value : List Nat → Nat
  | [] => 0
  | d :: ds => d * 16 ^ ds.length + value ds

/-- `toEqualHex(a, b)` in normalized mode. -/
def equalHex (a b : List Nat) : Bool := decide (trim a = trim b)

/-- All elements are nibbles. -/
def Nibbles (ds : List Nat) : Prop := ∀ d ∈ ds, d < 16

/-! ### `stripZeros` -/

theorem stripZeros_zero_cons (e : Nat) (ds : List Nat) :
    stripZeros (0 :: e :: ds) = stripZeros (e :: ds) := by
  simp [stripZeros]

theorem stripZeros_nonzero_cons (d e : Nat) (ds : List Nat) (h : d ≠ 0) :
    stripZeros (d :: e :: ds) = d :: e :: ds := by
  simp [stripZeros, h]

theorem stripZeros_ne_nil : ∀ ds : List Nat, ds ≠ [] → stripZeros ds ≠ []
  | [], h => absurd rfl h
  | [_], _ => by simp [stripZeros]
  | d :: e :: ds, _ => by
    by_cases hd : d = 0
    · subst hd
      rw [stripZeros_zero_cons]
      exact stripZeros_ne_nil (e :: ds) (by simp)
    · rw [stripZeros_nonzero_cons d e ds hd]
      simp

theorem stripZeros_eq_nil_iff (ds : List Nat) : stripZeros ds = [] ↔ ds = [] := by
  constructor
  · intro h
    apply Classical.byContradiction
    intro hne
    exact stripZeros_ne_nil ds hne h
  · intro h
    subst h
    rfl

/-- Stripping preserves the numeric value. -/
theorem value_stripZeros : ∀ ds : List Nat, value (stripZeros ds) = value ds
  | [] => rfl
  | [_] => rfl
  | d :: e :: ds => by
    by_cases hd : d = 0
    · subst hd
      rw [stripZeros_zero_cons, value_stripZeros (e :: ds)]
      simp [value]
    · rw [stripZeros_nonzero_cons d e ds hd]

/-- Stripping is idempotent. -/
theorem stripZeros_idem : ∀ ds : List Nat, stripZeros (stripZeros ds) = stripZeros ds
  | [] => rfl
  | [_] => rfl
  | d :: e :: ds => by
    by_cases hd : d = 0
    · subst hd
      rw [stripZeros_zero_cons]
      exact stripZeros_idem (e :: ds)
    · rw [stripZeros_nonzero_cons d e ds hd, stripZeros_nonzero_cons d e ds hd]

theorem stripZeros_nibbles : ∀ ds : List Nat, Nibbles ds → Nibbles (stripZeros ds)
  | [], h => h
  | [_], h => h
  | d :: e :: ds, h => by
    by_cases hd : d = 0
    · subst hd
      rw [stripZeros_zero_cons]
      apply stripZeros_nibbles (e :: ds)
      intro x hx
      exact h x (List.mem_cons_of_mem _ hx)
    · rw [stripZeros_nonzero_cons d e ds hd]
      exact h

/-- Canonical output shape of `stripZeros`: a single nibble, or a nonzero leading nibble. -/
def Canon : List Nat → Prop
  | [] => True
  | [_] => True
  | d :: _ :: _ => d ≠ 0

theorem stripZeros_canon : ∀ ds : List Nat, Canon (stripZeros ds)
  | [] => trivial
  | [_] => trivial
  | d :: e :: ds => by
    by_cases hd : d = 0
    · subst hd
      rw [stripZeros_zero_cons]
      exact stripZeros_canon (e :: ds)
    · rw [stripZeros_nonzero_cons d e ds hd]
      exact hd

/-! ### `padEven` and `trim` -/

theorem value_padEven (ds : List Nat) : value (padEven ds) = value ds := by
  unfold padEven
  split
  · simp [value]
  · rfl

/-- **Value preservation.** viem `trim` never changes the number a hex string denotes. -/
theorem value_trim (ds : List Nat) : value (trim ds) = value ds := by
  unfold trim
  rw [value_padEven, value_stripZeros]

theorem padEven_eq_nil_iff (ds : List Nat) : padEven ds = [] ↔ ds = [] := by
  unfold padEven
  split
  · constructor
    · intro h
      exact absurd h (by simp)
    · intro h
      subst h
      rename_i hlen
      simp at hlen
  · exact Iff.rfl

theorem trim_eq_nil_iff (ds : List Nat) : trim ds = [] ↔ ds = [] := by
  unfold trim
  rw [padEven_eq_nil_iff, stripZeros_eq_nil_iff]

/-- The trimmed output always has an even number of nibbles, so `hexToBytes` cannot throw. -/
theorem trim_length_even (ds : List Nat) : (trim ds).length % 2 = 0 := by
  unfold trim padEven
  split
  · rename_i h
    simp only [List.length_cons]
    omega
  · rename_i h
    omega

/-- **Idempotence.** Trimming a trimmed string is a no-op. -/
theorem trim_idem (ds : List Nat) : trim (trim ds) = trim ds := by
  unfold trim
  by_cases h : (stripZeros ds).length % 2 = 1
  · have hpad : padEven (stripZeros ds) = 0 :: stripZeros ds := by simp [padEven, h]
    rw [hpad]
    cases hs : stripZeros ds with
    | nil => rw [hs] at h; simp at h
    | cons e es =>
      rw [stripZeros_zero_cons, ← hs, stripZeros_idem, hpad]
  · have hpad : padEven (stripZeros ds) = stripZeros ds := by simp [padEven, h]
    rw [hpad, stripZeros_idem, hpad]

/-! ### Equivalence-relation laws of the matcher (AGENTS.md invariant 2: symmetry) -/

theorem equalHex_refl (a : List Nat) : equalHex a a = true := by
  simp [equalHex]

theorem equalHex_symm (a b : List Nat) : equalHex a b = equalHex b a := by
  simp only [equalHex]
  exact decide_eq_decide.mpr ⟨Eq.symm, Eq.symm⟩

theorem equalHex_trans (a b c : List Nat)
    (hab : equalHex a b = true) (hbc : equalHex b c = true) : equalHex a c = true := by
  simp only [equalHex, decide_eq_true_eq] at *
  exact hab.trans hbc

/-- Leading-zero padding is invisible to the matcher (for a nonempty string). -/
theorem equalHex_zero_cons (e : Nat) (ds : List Nat) :
    equalHex (0 :: e :: ds) (e :: ds) = true := by
  simp [equalHex, trim, stripZeros_zero_cons]

/-! ### Soundness: a passing matcher implies numeric equality -/

/-- **Soundness.** If `toEqualHex` passes, both strings denote the same number. -/
theorem equalHex_sound (a b : List Nat) (h : equalHex a b = true) : value a = value b := by
  simp only [equalHex, decide_eq_true_eq] at h
  rw [← value_trim a, ← value_trim b, h]

/-! ### Completeness: numeric equality of nonempty nibble strings implies a pass -/

theorem value_lt_pow : ∀ ds : List Nat, Nibbles ds → value ds < 16 ^ ds.length
  | [], _ => by simp [value]
  | d :: ds, h => by
    have hd : d < 16 := h d (by simp)
    have ih : value ds < 16 ^ ds.length :=
      value_lt_pow ds (fun x hx => h x (List.mem_cons_of_mem _ hx))
    have hmul : d * 16 ^ ds.length ≤ 15 * 16 ^ ds.length :=
      Nat.mul_le_mul_right _ (by omega)
    simp only [value, List.length_cons, Nat.pow_succ]
    generalize 16 ^ ds.length = p at *
    omega

theorem pow_le_value_of_head_ne_zero (d : Nat) (ds : List Nat) (hd : d ≠ 0) :
    16 ^ ds.length ≤ value (d :: ds) := by
  have h1 : 1 * 16 ^ ds.length ≤ d * 16 ^ ds.length :=
    Nat.mul_le_mul_right _ (by omega)
  simp only [value]
  generalize 16 ^ ds.length = p at *
  omega

/-- Equal-length nibble strings with equal values are equal. -/
theorem eq_of_value_eq_of_length_eq :
    ∀ a b : List Nat, a.length = b.length → Nibbles a → Nibbles b → value a = value b → a = b
  | [], [], _, _, _, _ => rfl
  | [], _ :: _, hl, _, _, _ => by simp at hl
  | _ :: _, [], hl, _, _, _ => by simp at hl
  | d :: ds, e :: es, hl, ha, hb, hv => by
    have hlen : ds.length = es.length := by simpa using hl
    have hds : Nibbles ds := fun x hx => ha x (List.mem_cons_of_mem _ hx)
    have hes : Nibbles es := fun x hx => hb x (List.mem_cons_of_mem _ hx)
    have h1 : value ds < 16 ^ ds.length := value_lt_pow ds hds
    have h2 : value es < 16 ^ es.length := value_lt_pow es hes
    simp only [value] at hv
    rw [← hlen] at hv h2
    have hde : d = e := by
      apply Classical.byContradiction
      intro hne
      rcases Nat.lt_or_gt_of_ne hne with hlt | hgt
      · have hm : (d + 1) * 16 ^ ds.length ≤ e * 16 ^ ds.length :=
          Nat.mul_le_mul_right _ hlt
        rw [Nat.succ_mul] at hm
        generalize 16 ^ ds.length = p at *
        generalize d * p = x at *
        generalize e * p = y at *
        omega
      · have hm : (e + 1) * 16 ^ ds.length ≤ d * 16 ^ ds.length :=
          Nat.mul_le_mul_right _ hgt
        rw [Nat.succ_mul] at hm
        generalize 16 ^ ds.length = p at *
        generalize d * p = x at *
        generalize e * p = y at *
        omega
    subst hde
    have hv' : value ds = value es := by omega
    rw [eq_of_value_eq_of_length_eq ds es hlen hds hes hv']

/-- Canonical nibble strings (outputs of `stripZeros`) with equal values are equal. -/
theorem canon_eq_of_value_eq :
    ∀ a b : List Nat, a ≠ [] → b ≠ [] → Canon a → Canon b → Nibbles a → Nibbles b →
      value a = value b → a = b
  | [], _, ha, _, _, _, _, _, _ => absurd rfl ha
  | _, [], _, hb, _, _, _, _, _ => absurd rfl hb
  | [d], [e], _, _, _, _, na, nb, hv =>
    eq_of_value_eq_of_length_eq [d] [e] rfl na nb hv
  | [d], e :: f :: es, _, _, _, cb, na, _, hv => by
    have hd : d < 16 := na d (by simp)
    have hlow : 16 ^ (f :: es).length ≤ value (e :: f :: es) :=
      pow_le_value_of_head_ne_zero e (f :: es) cb
    have h16 : 16 ^ 1 ≤ 16 ^ (f :: es).length :=
      Nat.pow_le_pow_right (by omega) (by simp)
    have hvd : value [d] = d := by simp [value]
    omega
  | d :: f :: ds, [e], _, _, ca, _, _, nb, hv => by
    have he : e < 16 := nb e (by simp)
    have hlow : 16 ^ (f :: ds).length ≤ value (d :: f :: ds) :=
      pow_le_value_of_head_ne_zero d (f :: ds) ca
    have h16 : 16 ^ 1 ≤ 16 ^ (f :: ds).length :=
      Nat.pow_le_pow_right (by omega) (by simp)
    have hve : value [e] = e := by simp [value]
    omega
  | d :: f :: ds, e :: g :: es, _, _, ca, cb, na, nb, hv => by
    have hla : 16 ^ (f :: ds).length ≤ value (d :: f :: ds) :=
      pow_le_value_of_head_ne_zero d (f :: ds) ca
    have hlb : 16 ^ (g :: es).length ≤ value (e :: g :: es) :=
      pow_le_value_of_head_ne_zero e (g :: es) cb
    have hua : value (d :: f :: ds) < 16 ^ (d :: f :: ds).length := value_lt_pow _ na
    have hub : value (e :: g :: es) < 16 ^ (e :: g :: es).length := value_lt_pow _ nb
    have hlen : (d :: f :: ds).length = (e :: g :: es).length := by
      apply Classical.byContradiction
      intro hne
      rcases Nat.lt_or_gt_of_ne hne with hlt | hgt
      · have hp : 16 ^ (d :: f :: ds).length ≤ 16 ^ (g :: es).length :=
          Nat.pow_le_pow_right (by omega) (by simp only [List.length_cons] at *; omega)
        omega
      · have hp : 16 ^ (e :: g :: es).length ≤ 16 ^ (f :: ds).length :=
          Nat.pow_le_pow_right (by omega) (by simp only [List.length_cons] at *; omega)
        omega
    exact eq_of_value_eq_of_length_eq _ _ hlen na nb hv

/-- `padEven` is injective on canonical strings. -/
theorem padEven_injective_of_canon (a b : List Nat) (ca : Canon a) (cb : Canon b)
    (h : padEven a = padEven b) : a = b := by
  unfold padEven at h
  split at h <;> split at h
  · exact List.tail_eq_of_cons_eq h
  · rename_i ha hb
    subst h
    cases a with
    | nil => simp at ha
    | cons x xs => exact absurd rfl cb
  · rename_i ha hb
    subst h
    cases b with
    | nil => simp at hb
    | cons x xs => exact absurd rfl ca
  · exact h

/--
**Completeness.** Two nonempty nibble strings that denote the same number always
satisfy `toEqualHex` in normalized mode.
-/
theorem equalHex_complete (a b : List Nat) (ha : a ≠ []) (hb : b ≠ [])
    (na : Nibbles a) (nb : Nibbles b) (hv : value a = value b) : equalHex a b = true := by
  have hs : stripZeros a = stripZeros b :=
    canon_eq_of_value_eq (stripZeros a) (stripZeros b)
      (stripZeros_ne_nil a ha) (stripZeros_ne_nil b hb)
      (stripZeros_canon a) (stripZeros_canon b)
      (stripZeros_nibbles a na) (stripZeros_nibbles b nb)
      (by rw [value_stripZeros, value_stripZeros, hv])
  have ht : trim a = trim b := by
    unfold trim
    rw [hs]
  simp [equalHex, ht]

/-- **Exact characterization** of normalized `toEqualHex` on nonempty hex strings. -/
theorem equalHex_iff_value_eq (a b : List Nat) (ha : a ≠ []) (hb : b ≠ [])
    (na : Nibbles a) (nb : Nibbles b) : equalHex a b = true ↔ value a = value b :=
  ⟨equalHex_sound a b, equalHex_complete a b ha hb na nb⟩

/--
The empty string `0x` only equals itself: `toEqualHex('0x', '0x0')` fails even
though both denote zero. This is viem's byte semantics (zero bytes vs one byte)
and is recorded here so the documented behavior cannot drift silently.
-/
theorem equalHex_nil_iff (b : List Nat) : equalHex [] b = true ↔ b = [] := by
  simp only [equalHex, decide_eq_true_eq]
  constructor
  · intro h
    have h' : trim b = [] := by rw [← h]; rfl
    exact (trim_eq_nil_iff b).mp h'
  · intro h
    subst h
    rfl

/-! ### Non-vacuity witnesses (the hypotheses above are satisfiable and the claims bite) -/

example : equalHex [0, 0, 1, 2, 3] [1, 2, 3] = true := by decide
example : equalHex [1, 2, 3] [1, 2, 4] = false := by decide
example : equalHex [] [0] = false := by decide
example : trim [0, 0, 1, 2, 3] = [0, 1, 2, 3] := by decide
example : value [1, 2, 3] = 0x123 := by decide
example : trim [0, 0] = [0, 0] := by decide

theorem equalHex_trim_left (a b : List Nat) :
    equalHex (trim a) b = equalHex a b := by
  unfold equalHex
  rw [trim_idem]

theorem equalHex_trim_right (a b : List Nat) :
    equalHex a (trim b) = equalHex a b := by
  unfold equalHex
  rw [trim_idem]

end TevmTestVerify.Hex
