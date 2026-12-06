/-
Executable reference oracle for differential fuzzing: `lake exe tevm-test-lean-ref`.

Reads one query per line on stdin and writes one answer per line on stdout. The
answers are computed by the very definitions the theorems in this library are
about (`Hex.trim`, `Journal.run`, `Snapshot.revertTo`, `RpcCache.request`), so a
disagreement with the TypeScript implementation is a disagreement with the
proved model.

Queries (space-separated tokens, numbers are decimal):

  H <a> <b>        hex digit strings ('-' = empty)  ->  <pass> <trim a> <trim b>
  J <op>*          c | m | r | w<slot>:<val>        ->  <depth> <slot 0..7>
  S <op>*          s | r<id> | w<slot>:<val>        ->  <op results> | <slot 0..7>
  C <req>*         q<cacheable 0|1>:<key>           ->  <upstream calls> <responses>
-/
import TevmTestVerify.Hex
import TevmTestVerify.Journal
import TevmTestVerify.Snapshot
import TevmTestVerify.RpcCache

namespace TevmTestVerify.Oracle

/-- Split on a separator character, dropping empty pieces. -/
def splitOn (sep : Char) (cs : List Char) : List (List Char) :=
  let p := cs.foldl
    (fun (p : List Char × List (List Char)) c =>
      if c = sep then ([], p.1.reverse :: p.2) else (c :: p.1, p.2))
    ([], [])
  ((p.1.reverse :: p.2).reverse).filter (fun t => !t.isEmpty)

def parseNat (cs : List Char) : Nat :=
  cs.foldl (fun acc c => acc * 10 + (c.toNat - 48)) 0

def hexVal (c : Char) : Nat :=
  if c.toNat ≥ 97 then c.toNat - 87 else c.toNat - 48

def hexChar (n : Nat) : Char :=
  if n < 10 then Char.ofNat (48 + n) else Char.ofNat (87 + n)

def parseDigits (cs : List Char) : List Nat :=
  if cs = ['-'] then [] else cs.map hexVal

def showDigits (ds : List Nat) : String :=
  if ds.isEmpty then "-" else ds.foldl (fun s d => s.push (hexChar d)) ""

def joinNats (ns : List Nat) : String :=
  String.intercalate " " (ns.map toString)

/-- Storage cells: slot -> value, all zero initially. -/
abbrev Cells := Nat → Nat

def setCell (slot val : Nat) (s : Cells) : Cells :=
  fun k => if k = slot then val else s k

def showCells (s : Cells) : String :=
  joinNats ((List.range 8).map s)

def parseWrite (rest : List Char) : Option (Cells → Cells) :=
  match splitOn ':' rest with
  | [a, b] => some (setCell (parseNat a) (parseNat b))
  | _ => none

def answerHex (toks : List (List Char)) : String :=
  match toks with
  | [a, b] =>
    let da := parseDigits a
    let db := parseDigits b
    let pass := if Hex.equalHex da db then "1" else "0"
    pass ++ " " ++ showDigits (Hex.trim da) ++ " " ++ showDigits (Hex.trim db)
  | _ => "error"

def parseJournalOp (tok : List Char) : Option (Journal.Op Cells) :=
  match tok with
  | ['c'] => some .checkpoint
  | ['m'] => some .commit
  | ['r'] => some .revert
  | 'w' :: rest => (parseWrite rest).map Journal.Op.write
  | _ => none

def answerJournal (toks : List (List Char)) : String :=
  let ops := toks.filterMap parseJournalOp
  if ops.length ≠ toks.length then "error"
  else
    let j := Journal.run ({ cur := fun _ => 0, saved := [] } : Journal.Journal Cells) ops
    toString (Journal.depth j) ++ " " ++ showCells j.cur

def answerSnapshot (toks : List (List Char)) : String :=
  let init : Snapshot.Node Cells := { cur := fun _ => 0, nextId := 1, snaps := [] }
  let p := toks.foldl
    (fun (p : Snapshot.Node Cells × List String) tok =>
      match tok with
      | ['s'] =>
        let r := Snapshot.snapshot p.1
        (r.1, toString r.2 :: p.2)
      | 'r' :: rest =>
        let r := Snapshot.revertTo p.1 (parseNat rest)
        (r.1, (if r.2 then "t" else "f") :: p.2)
      | 'w' :: rest =>
        match parseWrite rest with
        | some f => (Snapshot.write p.1 f, p.2)
        | none => (p.1, "error" :: p.2)
      | _ => (p.1, "error" :: p.2))
    (init, [])
  String.intercalate " " p.2.reverse ++ " | " ++ showCells p.1.cur

def answerCache (toks : List (List Char)) : String :=
  let p := toks.foldl
    (fun (p : RpcCache.State Nat Nat × List Nat) tok =>
      match tok with
      | 'q' :: rest =>
        match splitOn ':' rest with
        | [c, k] =>
          let r := RpcCache.request RpcCache.demo p.1 (parseNat c == 1, parseNat k)
          (r.1, r.2 :: p.2)
        | _ => p
      | _ => p)
    (RpcCache.empty, [])
  toString p.1.calls ++ " " ++ joinNats p.2.reverse

def answer (line : List Char) : String :=
  match splitOn ' ' line with
  | ['H'] :: rest => answerHex rest
  | ['J'] :: rest => answerJournal rest
  | ['S'] :: rest => answerSnapshot rest
  | ['C'] :: rest => answerCache rest
  | _ => "error"

partial def loop (stdin stdout : IO.FS.Stream) : IO Unit := do
  let line ← stdin.getLine
  if line.isEmpty then
    return
  let chars := line.toList.filter (fun c => c != '\n' && c != '\r')
  stdout.putStrLn (answer chars)
  loop stdin stdout

end TevmTestVerify.Oracle

def main : IO Unit := do
  let stdin ← IO.getStdin
  let stdout ← IO.getStdout
  TevmTestVerify.Oracle.loop stdin stdout
  stdout.flush
