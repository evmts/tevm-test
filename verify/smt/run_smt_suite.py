#!/usr/bin/env python3
"""
evmts/tevm-test standalone SMT-LIB2 verification suite.

Generates one self-contained, human-readable `.smt2` file per theorem into
`verify/smt/proofs/`, solves each with Z3, and guards every modeled production
source span with a hash pin.

Every theorem file asserts its hypotheses and the NEGATION of its claim, so the
expected answer is `unsat` (no counterexample exists). Every theorem with
hypotheses also gets a vacuity file in `proofs/vacuity/` that asserts only the
hypotheses; its expected answer is `sat`, which proves the hypotheses are not
contradictory (a contradictory hypothesis set would make any claim vacuously
`unsat`). A *witness* theorem asserts an existence claim directly and expects
`sat`: it exhibits a concrete counterexample to a property that does not hold.

Replay any proof by hand:
    z3 verify/smt/proofs/hex_char_case_fold_nibble.smt2

Model drift guard: the TypeScript source text of every modeled function, and the
resolved versions of the third-party packages whose behavior the models assume,
are hashed and compared with `verify/smt/model_pins.json`. A changed function or
a dependency bump fails the suite until a human re-reviews the model and runs
`--update-pins`. A missing pin file also fails; only `--update-pins` creates it.
The committed `.smt2` files must equal the generated text byte for byte, so a
hand-edited or stale proof file fails too.

The suite fails closed: `unknown`, a timeout, a missing solver, a missing or
extra proof file, a missing or stale pin all exit non-zero.

Usage:
    python3 verify/smt/run_smt_suite.py               # pins + drift + solve everything
    python3 verify/smt/run_smt_suite.py --check       # pins + drift only, no solver
    python3 verify/smt/run_smt_suite.py --emit        # rewrite proofs/*.smt2
    python3 verify/smt/run_smt_suite.py --update-pins # re-pin after reviewing the models
    python3 verify/smt/run_smt_suite.py --self-test   # prove the guards fail closed
    python3 verify/smt/run_smt_suite.py --list

Dependencies: Python 3 standard library and `z3` on PATH.
"""

from __future__ import annotations

import argparse
import concurrent.futures
import dataclasses
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Tuple

HERE = Path(__file__).resolve().parent
REPO = HERE.parent.parent
PROOFS = HERE / "proofs"
VACUITY = PROOFS / "vacuity"
PINS_FILE = HERE / "model_pins.json"
LOCKFILE = "pnpm-lock.yaml"

MATCHERS = "packages/test-matchers/src/matchers/utils"
NODE = "packages/test-node/src"

TO_EQUAL_HEX = f"{MATCHERS}/toEqualHex.ts"
TO_EQUAL_ADDRESS = f"{MATCHERS}/toEqualAddress.ts"
TO_BE_HEX = f"{MATCHERS}/toBeHex.ts"
NORMALIZE_HEX = f"{NODE}/internal/normalizeHex.ts"
NORMALIZE_BLOCK_TAG = f"{NODE}/internal/normalizeBlockTag.ts"
NORMALIZE_TX = f"{NODE}/internal/normalizeTx.ts"
NORMALIZE_USER_OP = f"{NODE}/internal/normalizeUserOperation.ts"
IS_CACHED = f"{NODE}/internal/isCachedJsonRpcMethod.ts"
CACHE_KEY = f"{NODE}/internal/ethMethodToCacheKey.ts"
CACHED_TRANSPORT = f"{NODE}/snapshot/createCachedTransport.ts"
SNAPSHOT_MANAGER = f"{NODE}/snapshot/SnapshotManager.ts"
SNAPSHOT_NODE = f"{NODE}/createTestSnapshotNode.ts"
SNAPSHOT_CLIENT = f"{NODE}/createTestSnapshotClient.ts"

# ---------------------------------------------------------------------------
# TypeScript source extraction (read-only)
# ---------------------------------------------------------------------------


@dataclasses.dataclass(frozen=True)
class SourceRef:
    """A pinned source span: `fn` is a top-level name or `Class.member`."""

    path: str
    fn: str


@dataclasses.dataclass(frozen=True)
class LockRef:
    """A pinned third-party package: the set of versions the lockfile resolves."""

    package: str


_source_cache: Dict[str, str] = {}


def read_source(rel: str) -> str:
    if rel not in _source_cache:
        _source_cache[rel] = (REPO / rel).read_text()
    return _source_cache[rel]


def _indent_of(line: str) -> int:
    return len(line) - len(line.lstrip("\t "))


def _statement_end(text: str, start: int) -> int:
    """
    Index one past the statement that starts at `start`.

    Brackets are balanced while skipping comments and quoted strings. The
    statement ends at the first newline at bracket depth zero whose following
    non-blank line is not indented deeper than the statement's first line
    (deeper lines are continuations of a multi-line expression).
    """
    line_start = text.rfind("\n", 0, start) + 1
    base_indent = _indent_of(text[line_start : text.find("\n", line_start) if "\n" in text[line_start:] else len(text)])
    depth = 0
    i = start
    n = len(text)
    while i < n:
        c = text[i]
        two = text[i : i + 2]
        if two == "//":
            j = text.find("\n", i)
            i = n if j == -1 else j
            continue
        if two == "/*":
            j = text.find("*/", i + 2)
            if j == -1:
                raise LookupError("unterminated block comment")
            i = j + 2
            continue
        if c in "'\"`":
            j = i + 1
            while j < n and text[j] != c:
                j += 2 if text[j] == "\\" else 1
            if j >= n:
                raise LookupError("unterminated string literal")
            i = j + 1
            continue
        if c in "([{":
            depth += 1
        elif c in ")]}":
            depth -= 1
            if depth < 0:
                raise LookupError("unbalanced brackets")
        elif c == "\n" and depth == 0:
            k = i + 1
            while k < n:
                eol = text.find("\n", k)
                eol = n if eol == -1 else eol
                if text[k:eol].strip():
                    break
                k = eol + 1
            # Biome puts the closing generic delimiter at column zero, immediately
            # before the parameter list. Continue into that list without treating
            # comparisons or arrow tokens elsewhere as balanced angle brackets.
            if k < n and re.match(r"^\s*>[ \t]*\(", text[k:eol]):
                i = k
                continue
            if k >= n or _indent_of(text[k : text.find("\n", k) if text.find("\n", k) != -1 else n]) <= base_indent:
                return i
        i += 1
    if depth != 0:
        raise LookupError("unbalanced brackets at end of file")
    return n


def extract_span(ref: SourceRef, text: Optional[str] = None) -> Tuple[int, str]:
    """Return (1-based line, full text) of the pinned declaration."""
    if text is None:
        text = read_source(ref.path)
    if "." in ref.fn:
        cls, member = ref.fn.split(".", 1)
        cm = re.search(r"^(?:export )?class " + re.escape(cls) + r"\b", text, re.M)
        if not cm:
            raise LookupError(f"{ref.path}: class `{cls}` not found (model is stale)")
        cls_end = _statement_end(text, cm.start())
        body = text[cm.start() : cls_end]
        mm = re.search(
            r"^\t(?:(?:private|public|protected|static|async|get|set) )*" + re.escape(member) + r"\s*[(:=]",
            body,
            re.M,
        )
        if not mm:
            raise LookupError(f"{ref.path}: member `{ref.fn}` not found (model is stale)")
        start = cm.start() + mm.start()
    else:
        m = re.search(
            r"^(?:export )?(?:async )?(?:const|let|function|class) " + re.escape(ref.fn) + r"\b",
            text,
            re.M,
        )
        if not m:
            raise LookupError(f"{ref.path}: declaration `{ref.fn}` not found (model is stale)")
        start = m.start()
    end = _statement_end(text, start)
    line = text.count("\n", 0, start) + 1
    return line, text[start:end]


def span_hash(ref: SourceRef, text: Optional[str] = None) -> str:
    _, body = extract_span(ref, text)
    normalized = "\n".join(l.rstrip() for l in body.strip().splitlines())
    return hashlib.sha256(normalized.encode()).hexdigest()[:16]


def lock_versions(ref: LockRef, text: Optional[str] = None) -> List[str]:
    """Sorted versions of `ref.package` that the lockfile resolves."""
    if text is None:
        text = read_source(LOCKFILE)
    pattern = re.compile(r"^  '?" + re.escape(ref.package) + r"@([^'(:\s]+)", re.M)
    versions = sorted(set(pattern.findall(text)))
    if not versions:
        raise LookupError(f"{LOCKFILE}: package `{ref.package}` not found (model is stale)")
    return versions


def lock_hash(ref: LockRef, text: Optional[str] = None) -> str:
    return hashlib.sha256(",".join(lock_versions(ref, text)).encode()).hexdigest()[:16]


def pin_key(ref) -> str:
    if isinstance(ref, LockRef):
        return f"{LOCKFILE}::{ref.package}"
    return f"{ref.path}::{ref.fn}"


def pin_hash(ref) -> str:
    return lock_hash(ref) if isinstance(ref, LockRef) else span_hash(ref)


# ---------------------------------------------------------------------------
# Theorems
# ---------------------------------------------------------------------------


@dataclasses.dataclass(frozen=True)
class Theorem:
    name: str
    claim: str
    logic: str
    decls: str
    hyps: Sequence[str]
    goal: str
    sources: Sequence[object]
    witness: bool = False  # True: existence claim, asserted directly, expected `sat`


THEOREMS: List[Theorem] = []


def theorem(t: Theorem) -> None:
    if any(x.name == t.name for x in THEOREMS):
        raise ValueError(f"duplicate theorem {t.name}")
    THEOREMS.append(t)


# Lean models are pinned too: the same drift guard covers verify/lean.
LEAN_MODEL_SOURCES: Dict[str, Sequence[object]] = {
    "verify/lean/TevmTestVerify/Hex.lean": [SourceRef(TO_EQUAL_HEX, "toEqualHex"), LockRef("viem")],
    "verify/lean/TevmTestVerify/Journal.lean": [
        SourceRef(SNAPSHOT_NODE, "createTestSnapshotNode"),
        SourceRef(SNAPSHOT_CLIENT, "createTestSnapshotClient"),
        LockRef("@tevm/state"),
    ],
    "verify/lean/TevmTestVerify/Snapshot.lean": [
        SourceRef(SNAPSHOT_NODE, "createTestSnapshotNode"),
        SourceRef(SNAPSHOT_CLIENT, "createTestSnapshotClient"),
        LockRef("@tevm/node"),
        LockRef("@tevm/actions"),
    ],
    "verify/lean/TevmTestVerify/RpcCache.lean": [
        SourceRef(CACHED_TRANSPORT, "createCachedTransport"),
        SourceRef(SNAPSHOT_MANAGER, "SnapshotManager.get"),
        SourceRef(SNAPSHOT_MANAGER, "SnapshotManager.set"),
        SourceRef(SNAPSHOT_MANAGER, "SnapshotManager.has"),
        SourceRef(SNAPSHOT_MANAGER, "SnapshotManager.save"),
        SourceRef(SNAPSHOT_MANAGER, "SnapshotManager.write"),
    ],
    "verify/lean/TevmTestVerify/CacheKey.lean": [
        SourceRef(IS_CACHED, "isStaticBlockTag"),
        SourceRef(IS_CACHED, "isCachedJsonRpcMethod"),
        SourceRef(NORMALIZE_USER_OP, "field"),
        SourceRef(NORMALIZE_USER_OP, "normalizeUserOperation"),
        SourceRef(NORMALIZE_TX, "normalizeTx"),
    ],
}

ASCII = """(define-sort Byte () (_ BitVec 8))
; ASCII classes used by the strict hex regex /^0x[0-9a-fA-F]*$/
(define-fun isDigit ((c Byte)) Bool (and (bvuge c #x30) (bvule c #x39)))
(define-fun isLowerAF ((c Byte)) Bool (and (bvuge c #x61) (bvule c #x66)))
(define-fun isUpperAF ((c Byte)) Bool (and (bvuge c #x41) (bvule c #x46)))
(define-fun isHexChar ((c Byte)) Bool (or (isDigit c) (isLowerAF c) (isUpperAF c)))
(define-fun isUpper ((c Byte)) Bool (and (bvuge c #x41) (bvule c #x5a)))
(define-fun isLetter ((c Byte)) Bool (or (isUpper c) (and (bvuge c #x61) (bvule c #x7a))))
; String.prototype.toLowerCase on one ASCII code unit
(define-fun lower ((c Byte)) Byte (ite (isUpper c) (bvadd c #x20) c))
; numeric value of a hex digit
(define-fun nibble ((c Byte)) (_ BitVec 4)
  (ite (isDigit c) ((_ extract 3 0) (bvsub c #x30))
  (ite (isLowerAF c) ((_ extract 3 0) (bvsub c #x57))
                     ((_ extract 3 0) (bvsub c #x37)))))"""

theorem(
    Theorem(
        name="hex_char_case_fold_nibble",
        claim="""For ALL pairs of hex characters: they are equal after toLowerCase() exactly when
they denote the same nibble. So the case-insensitive string comparisons in
toEqualHex (exact mode), toEqualAddress (isAddressEqual) and the cache-key
normalizers compare hex payloads by value, digit for digit.""",
        logic="QF_BV",
        decls=ASCII + "\n(declare-const c Byte)\n(declare-const d Byte)",
        hyps=["(isHexChar c)", "(isHexChar d)"],
        goal="(= (= (lower c) (lower d)) (= (nibble c) (nibble d)))",
        sources=[
            SourceRef(TO_EQUAL_HEX, "toEqualHex"),
            SourceRef(TO_EQUAL_ADDRESS, "toEqualAddress"),
            SourceRef(NORMALIZE_HEX, "normalizeHex"),
            LockRef("viem"),
        ],
    )
)

theorem(
    Theorem(
        name="hex_lowercase_closed_and_idempotent",
        claim="""For EVERY hex character: toLowerCase() yields a hex character with the same nibble
value, never an upper-case digit, and applying it twice equals applying it once.
So normalizeHex / normalizeBlockTag map every valid hex string to one canonical
valid hex string and normalizing a cache key twice cannot change it.""",
        logic="QF_BV",
        decls=ASCII + "\n(declare-const c Byte)",
        hyps=["(isHexChar c)"],
        goal="""(and (isHexChar (lower c))
     (= (nibble (lower c)) (nibble c))
     (not (isUpperAF (lower c)))
     (= (lower (lower c)) (lower c)))""",
        sources=[SourceRef(NORMALIZE_HEX, "normalizeHex"), SourceRef(NORMALIZE_BLOCK_TAG, "normalizeBlockTag")],
    )
)

theorem(
    Theorem(
        name="canonical_block_hash_key_injective",
        claim="""For normalized hash strings beginning with 0x, two encoded keys agree
exactly when both the hash and the canonicality requirement agree.
The optional flag is modeled after defaulting an omitted value to false.""",
        logic="QF_SLIA",
        decls="""(declare-const h1 String)
(declare-const h2 String)
(declare-const strict1 Bool)
(declare-const strict2 Bool)
(define-fun encode ((h String) (strict Bool)) String
  (ite strict (str.++ "canonical:" h) h))""",
        hyps=['(str.prefixof "0x" h1)', '(str.prefixof "0x" h2)'],
        goal="""(= (= (encode h1 strict1) (encode h2 strict2))
   (and (= h1 h2) (= strict1 strict2)))""",
        sources=[SourceRef(NORMALIZE_BLOCK_TAG, "normalizeBlockTag")],
    )
)

theorem(
    Theorem(
        name="ascii_lowercase_equality_is_case_insensitivity",
        claim="""For ALL pairs of ASCII code units: toLowerCase() makes them equal exactly when they
are the same unit or the two cases of one letter. So two cache keys normalized by
normalizeHex collide only if the original strings were equal up to letter case:
lower-casing never merges two different payloads.""",
        logic="QF_BV",
        decls=ASCII + "\n(declare-const c Byte)\n(declare-const d Byte)",
        hyps=["(bvult c #x80)", "(bvult d #x80)"],
        goal="""(= (= (lower c) (lower d))
   (or (= c d) (and (isLetter c) (isLetter d) (= (bvxor c d) #x20))))""",
        sources=[SourceRef(NORMALIZE_HEX, "normalizeHex"), SourceRef(NORMALIZE_BLOCK_TAG, "normalizeBlockTag")],
    )
)

theorem(
    Theorem(
        name="lowercase_hex_byte_order_is_nibble_order",
        claim="""For ALL pairs of hex characters: after toLowerCase(), code-unit order equals nibble
order. Array.prototype.sort() compares code units, so sorting already-normalized
addresses / topics in normalizeLogAddress and normalizeLogTopics is a canonical
numeric order, independent of the case the caller used.""",
        logic="QF_BV",
        decls=ASCII + "\n(declare-const c Byte)\n(declare-const d Byte)",
        hyps=["(isHexChar c)", "(isHexChar d)"],
        goal="(= (bvult (lower c) (lower d)) (bvult (nibble c) (nibble d)))",
        sources=[SourceRef(CACHE_KEY, "normalizeLogAddress"), SourceRef(CACHE_KEY, "normalizeLogTopics")],
    )
)

theorem(
    Theorem(
        name="mixed_case_hex_byte_order_witness",
        claim="""WITNESS (expected sat): there are hex characters whose raw code-unit order is the
opposite of their nibble order (for example 'B' < 'a' but 11 > 10). Sorting before
normalizing would therefore produce case-dependent cache keys; the production code
must map(normalizeHex) first and sort second.""",
        logic="QF_BV",
        decls=ASCII + "\n(declare-const c Byte)\n(declare-const d Byte)",
        hyps=[],
        goal="(and (isHexChar c) (isHexChar d) (bvult c d) (bvugt (nibble c) (nibble d)))",
        sources=[SourceRef(CACHE_KEY, "normalizeLogAddress"), SourceRef(CACHE_KEY, "normalizeLogTopics")],
        witness=True,
    )
)

theorem(
    Theorem(
        name="to_be_hex_size_formula",
        claim="""For ALL string lengths len >= 2 and integer byte sizes size >= 0: the JavaScript check
(received.length - 2) / 2 === size holds exactly when len = 2 * size + 2. So
toBeHex(hex, { size }) accepts precisely the hex strings with `size` whole bytes and
an odd-length hex string never satisfies any integer size.""",
        logic="QF_LIRA",
        decls="""(declare-const len Int)
(declare-const size Int)
; toBeHex: const receivedSize = (received.length - 2) / 2
(define-fun receivedSize () Real (/ (to_real (- len 2)) 2.0))""",
        hyps=["(>= len 2)", "(>= size 0)"],
        goal="""(and (= (= receivedSize (to_real size)) (= len (+ (* 2 size) 2)))
     (=> (= (mod len 2) 1) (not (= receivedSize (to_real size)))))""",
        sources=[SourceRef(TO_BE_HEX, "toBeHex")],
    )
)

theorem(
    Theorem(
        name="trim_keeps_last_digit_and_pads_even",
        claim="""For ALL digit counts n and any number s of leading zeros removed by viem trim (its loop
runs for i < n - 1): a nonempty string keeps at least one digit, the re-padded
result has an even digit count and grows by at most one digit. So the hexToBytes
call in toEqualHex always receives byte-aligned hex and its catch branch is
unreachable for validated input.""",
        logic="QF_LIA",
        decls="""(declare-const n Int)
(declare-const s Int)
; viem trim (left): data = data.slice(count); data.length % 2 === 1 ? '0' + data : data
(define-fun kept () Int (- n s))
(define-fun out () Int (+ kept (mod kept 2)))""",
        hyps=["(>= n 0)", "(>= s 0)", "(=> (>= n 1) (<= s (- n 1)))", "(=> (= n 0) (= s 0))"],
        goal="""(and (= (mod out 2) 0)
     (=> (>= n 1) (>= kept 1))
     (>= out kept)
     (<= out (+ kept 1)))""",
        sources=[SourceRef(TO_EQUAL_HEX, "toEqualHex"), LockRef("viem")],
    )
)

theorem(
    Theorem(
        name="to_equal_address_symmetric",
        claim="""For ALL received / expected values: toEqualAddress(a, b).pass = toEqualAddress(b, a).pass,
and a value that is not a string or not an address never passes on either side.
(AGENTS.md invariant 2: matcher symmetry.)""",
        logic="QF_UF",
        decls="""(declare-sort Value 0)
(declare-sort Str 0)
(declare-fun isString (Value) Bool)
(declare-fun isAddressLoose (Value) Bool)   ; isAddress(x, { strict: false })
(declare-fun lowerCase (Value) Str)         ; x.toLowerCase()
(declare-const a Value)
(declare-const b Value)
; toEqualAddress: pass = isAddressReceived && isAddressExpected && isAddressEqual(received, expected)
(define-fun pass ((r Value) (e Value)) Bool
  (and (isString r) (isAddressLoose r) (isString e) (isAddressLoose e)
       (= (lowerCase r) (lowerCase e))))""",
        hyps=[],
        goal="""(and (= (pass a b) (pass b a))
     (=> (not (isString a)) (and (not (pass a b)) (not (pass b a))))
     (=> (not (isAddressLoose a)) (and (not (pass a b)) (not (pass b a)))))""",
        sources=[SourceRef(TO_EQUAL_ADDRESS, "toEqualAddress"), LockRef("viem")],
    )
)

theorem(
    Theorem(
        name="to_equal_hex_symmetric",
        claim="""For ALL received / expected values and both comparison modes:
toEqualHex(a, b, opts).pass = toEqualHex(b, a, opts).pass, and a value that is not
strict hex never passes on either side. (AGENTS.md invariant 2: matcher symmetry.)""",
        logic="QF_UF",
        decls="""(declare-sort Value 0)
(declare-sort Str 0)
(declare-sort Bytes 0)
(declare-fun isString (Value) Bool)
(declare-fun isHexStrict (Value) Bool)      ; isHex(x, { strict: true })
(declare-fun lowerCase (Value) Str)         ; x.toLowerCase()
(declare-fun trimmedBytes (Value) Bytes)    ; hexToBytes(trim(x))
(declare-const a Value)
(declare-const b Value)
(declare-const exact Bool)
; toEqualHex: both sides must be strict hex, then exact => lower-case string equality,
; otherwise byte equality of the trimmed values
(define-fun pass ((r Value) (e Value)) Bool
  (and (isString r) (isHexStrict r) (isString e) (isHexStrict e)
       (ite exact (= (lowerCase r) (lowerCase e)) (= (trimmedBytes r) (trimmedBytes e)))))""",
        hyps=[],
        goal="""(and (= (pass a b) (pass b a))
     (=> (not (isHexStrict a)) (and (not (pass a b)) (not (pass b a))))
     (=> (not (isString a)) (and (not (pass a b)) (not (pass b a)))))""",
        sources=[SourceRef(TO_EQUAL_HEX, "toEqualHex")],
    )
)

theorem(
    Theorem(
        name="static_block_tag_decision_table",
        claim="""For EVERY JavaScript value passed as a block parameter: isStaticBlockTag is true only
for an object with a defined blockHash, an object with a defined blockNumber, a
strict hex string, or 'earliest'. The moving tags 'latest', 'pending', 'safe',
'finalized', an omitted parameter and an empty object are never static, so
isCachedJsonRpcMethod never caches a response that depends on the chain head.""",
        logic="QF_UF",
        decls="""(declare-const truthy Bool)        ; the leading `param &&`
(declare-const isString Bool)
(declare-const isObject Bool)
(declare-const hashDefined Bool)   ; 'blockHash' in param && param.blockHash !== undefined
(declare-const numberDefined Bool) ; 'blockNumber' in param && param.blockNumber !== undefined
(declare-const isHexString Bool)   ; isHex(param)
(declare-const isEarliest Bool)    ; param === 'earliest'
(declare-const isMovingName Bool)  ; 'latest' | 'pending' | 'safe' | 'finalized'
; isCachedJsonRpcMethod.ts isStaticBlockTag
(define-fun static () Bool
  (and truthy
       (or (and isObject hashDefined) (and isObject numberDefined) isHexString isEarliest)))""",
        hyps=[
            "(=> isHexString (and isString truthy))",
            "(=> isEarliest (and isString truthy (not isHexString)))",
            "(=> isMovingName (and isString truthy (not isHexString) (not isEarliest)))",
            "(=> isObject (not isString))",
            "(=> isString (not isObject))",
            "(=> hashDefined isObject)",
            "(=> numberDefined isObject)",
        ],
        goal="""(and (=> isMovingName (not static))
     (=> (not truthy) (not static))
     (=> (and isObject (not hashDefined) (not numberDefined)) (not static))
     (=> static (or hashDefined numberDefined isHexString isEarliest)))""",
        sources=[SourceRef(IS_CACHED, "isStaticBlockTag"), LockRef("viem")],
    )
)

TRANSPORT = """; SnapshotManager: present denotes replayable entries, excluding legacy null receipts
(declare-fun cacheable (Int) Bool)   ; isCachedJsonRpcMethod(request)
(declare-fun recordable (Int Int) Bool) ; false for pending receipt responses
(declare-fun keyOf (Int) Int)        ; ethMethodToCacheKey(method)(request)
(declare-fun upstream (Int Int) Int) ; answer of the n-th upstream call for a request
(define-fun hit ((present (Array Int Bool)) (r Int)) Bool
  (and (cacheable r) (select present (keyOf r))))
(define-fun miss ((present (Array Int Bool)) (r Int)) Bool
  (and (cacheable r) (not (select present (keyOf r)))))
(define-fun record ((present (Array Int Bool)) (calls Int) (r Int)) Bool
  (and (miss present r) (recordable r (upstream calls r))))
; createCachedTransport request(): state after the call
(define-fun nextPresent ((present (Array Int Bool)) (calls Int) (r Int)) (Array Int Bool)
  (ite (record present calls r) (store present (keyOf r) true) present))
(define-fun nextVals ((present (Array Int Bool)) (vals (Array Int Int)) (calls Int) (r Int)) (Array Int Int)
  (ite (record present calls r) (store vals (keyOf r) (upstream calls r)) vals))
(define-fun nextCalls ((present (Array Int Bool)) (calls Int) (r Int)) Int
  (ite (hit present r) calls (+ calls 1)))
; createCachedTransport request(): returned response
(define-fun response ((present (Array Int Bool)) (vals (Array Int Int)) (calls Int) (r Int)) Int
  (ite (hit present r) (select vals (keyOf r)) (upstream calls r)))
(declare-const present (Array Int Bool))
(declare-const vals (Array Int Int))
(declare-const calls Int)
(declare-const r Int)"""

TRANSPORT_SOURCES = [
    SourceRef(CACHED_TRANSPORT, "createCachedTransport"),
    SourceRef(SNAPSHOT_MANAGER, "SnapshotManager.get"),
    SourceRef(SNAPSHOT_MANAGER, "SnapshotManager.set"),
    SourceRef(SNAPSHOT_MANAGER, "SnapshotManager.has"),
]

theorem(
    Theorem(
        name="cached_transport_hit_makes_no_upstream_call",
        claim="""For EVERY cache state and request: when the request is cacheable and its key is
recorded, the transport returns the recorded value, makes zero upstream calls and
leaves the snapshot map untouched. (AGENTS.md invariant 1.)""",
        logic="QF_AUFLIA",
        decls=TRANSPORT,
        hyps=["(cacheable r)", "(select present (keyOf r))"],
        goal="""(and (= (nextCalls present calls r) calls)
     (= (response present vals calls r) (select vals (keyOf r)))
     (= (nextPresent present calls r) present)
     (= (nextVals present vals calls r) vals))""",
        sources=TRANSPORT_SOURCES,
    )
)

theorem(
    Theorem(
        name="cached_transport_miss_calls_once_and_records",
        claim="""For EVERY cache state and request: when the request is cacheable and its key is not
recorded and the answer is recordable, the transport calls upstream once, returns and
records exactly that answer under the key.""",
        logic="QF_AUFLIA",
        decls=TRANSPORT,
        hyps=["(cacheable r)", "(not (select present (keyOf r)))", "(recordable r (upstream calls r))"],
        goal="""(and (= (nextCalls present calls r) (+ calls 1))
     (= (response present vals calls r) (upstream calls r))
     (select (nextPresent present calls r) (keyOf r))
     (= (select (nextVals present vals calls r) (keyOf r)) (upstream calls r)))""",
        sources=TRANSPORT_SOURCES,
    )
)

theorem(
    Theorem(
        name="cached_transport_passthrough_never_writes",
        claim="""For EVERY cache state and request: an uncacheable request always reaches the upstream
and never adds or changes a snapshot entry, so head-dependent answers are never
persisted.""",
        logic="QF_AUFLIA",
        decls=TRANSPORT,
        hyps=["(not (cacheable r))"],
        goal="""(and (= (nextCalls present calls r) (+ calls 1))
     (= (response present vals calls r) (upstream calls r))
     (= (nextPresent present calls r) present)
     (= (nextVals present vals calls r) vals))""",
        sources=TRANSPORT_SOURCES,
    )
)

theorem(
    Theorem(
        name="cached_transport_entry_never_overwritten",
        claim="""For EVERY cache state, request and key k: an entry recorded under k is still recorded
with the same value after the request. Snapshot entries are write-once.""",
        logic="QF_AUFLIA",
        decls=TRANSPORT + "\n(declare-const k Int)",
        hyps=["(select present k)"],
        goal="""(and (select (nextPresent present calls r) k)
     (= (select (nextVals present vals calls r) k) (select vals k)))""",
        sources=TRANSPORT_SOURCES,
    )
)

theorem(
    Theorem(
        name="cached_transport_replay_is_deterministic",
        claim="""For EVERY cache state and two consecutive cacheable requests with the same cache key:
after a hit or recordable miss, the second response equals the first with no upstream
call, even though the upstream may answer differently on every call.""",
        logic="QF_AUFLIA",
        decls=TRANSPORT
        + """
(declare-const r2 Int)
(define-fun present1 () (Array Int Bool) (nextPresent present calls r))
(define-fun vals1 () (Array Int Int) (nextVals present vals calls r))
(define-fun calls1 () Int (nextCalls present calls r))""",
        hyps=[
            "(cacheable r)", "(cacheable r2)", "(= (keyOf r2) (keyOf r))",
            "(or (hit present r) (recordable r (upstream calls r)))",
        ],
        goal="""(and (= (response present1 vals1 calls1 r2) (response present vals calls r))
     (= (nextCalls present1 calls1 r2) calls1)
     (<= calls1 (+ calls 1)))""",
        sources=TRANSPORT_SOURCES,
    )
)

theorem(
    Theorem(
        name="cached_transport_pending_retries",
        claim="""A cacheable miss with a pending receipt returns that response, preserves
all entries and leaves the next poll free to reach upstream again.""",
        logic="QF_AUFLIA",
        decls=TRANSPORT,
        hyps=["(miss present r)", "(not (recordable r (upstream calls r)))"],
        goal="""(and (= (nextCalls present calls r) (+ calls 1))
     (= (response present vals calls r) (upstream calls r))
     (= (nextPresent present calls r) present)
     (= (nextVals present vals calls r) vals)
     (= (nextCalls (nextPresent present calls r) (nextCalls present calls r) r) (+ calls 2)))""",
        sources=TRANSPORT_SOURCES,
    )
)

ENCODING = """; Two optional fields (think `factory` and `paymaster`), each present or absent.
(declare-const f1 Bool) (declare-const p1 Bool) (declare-const vf1 Int) (declare-const vp1 Int)
(declare-const f2 Bool) (declare-const p2 Bool) (declare-const vf2 Int) (declare-const vp2 Int)"""

theorem(
    Theorem(
        name="labeled_key_no_cross_field_collision",
        claim="""For ALL pairs of records with two optional fields: if their labeled encodings
[label, value, ...] are equal, the same fields are present with the same values.
Labels are distinct and disjoint from values (values start with "0x", labels do
not). So the labeled normalizeUserOperation / normalizeTx encodings cannot map two
different requests to one cache key.""",
        logic="QF_LIA",
        decls=ENCODING
        + """
(define-fun LF () Int 1)
(define-fun LP () Int 2)
; normalizeUserOperation: ...field('factory', v), ...field('paymaster', v)
(define-fun len ((f Bool) (p Bool)) Int (+ (ite f 2 0) (ite p 2 0)))
(define-fun s0 ((f Bool) (p Bool)) Int (ite f LF (ite p LP 0)))
(define-fun s1 ((f Bool) (p Bool) (vf Int) (vp Int)) Int (ite f vf (ite p vp 0)))
(define-fun s2 ((f Bool) (p Bool)) Int (ite (and f p) LP 0))
(define-fun s3 ((f Bool) (p Bool) (vp Int)) Int (ite (and f p) vp 0))
(define-fun sameKey () Bool
  (and (= (len f1 p1) (len f2 p2))
       (= (s0 f1 p1) (s0 f2 p2))
       (= (s1 f1 p1 vf1 vp1) (s1 f2 p2 vf2 vp2))
       (= (s2 f1 p1) (s2 f2 p2))
       (= (s3 f1 p1 vp1) (s3 f2 p2 vp2))))""",
        hyps=["(>= vf1 100)", "(>= vp1 100)", "(>= vf2 100)", "(>= vp2 100)", "sameKey"],
        goal="""(and (= f1 f2) (= p1 p2)
     (=> f1 (= vf1 vf2))
     (=> p1 (= vp1 vp2)))""",
        sources=[
            SourceRef(NORMALIZE_USER_OP, "field"),
            SourceRef(NORMALIZE_USER_OP, "normalizeUserOperation"),
            SourceRef(NORMALIZE_TX, "normalizeTx"),
        ],
    )
)

theorem(
    Theorem(
        name="unlabeled_key_collision_witness",
        claim="""WITNESS (expected sat): with the unlabeled encoding [value, ...] that
normalizeUserOperation used before this audit, two records with different fields
present share one key. This is the defect the field labels fix; the witness keeps
the reason for the labels machine-checked.""",
        logic="QF_LIA",
        decls=ENCODING
        + """
; old normalizeUserOperation: ...(factory ? [v] : []), ...(paymaster ? [v] : [])
(define-fun len ((f Bool) (p Bool)) Int (+ (ite f 1 0) (ite p 1 0)))
(define-fun s0 ((f Bool) (p Bool) (vf Int) (vp Int)) Int (ite f vf (ite p vp 0)))
(define-fun s1 ((f Bool) (p Bool) (vp Int)) Int (ite (and f p) vp 0))
(define-fun sameKey () Bool
  (and (= (len f1 p1) (len f2 p2))
       (= (s0 f1 p1 vf1 vp1) (s0 f2 p2 vf2 vp2))
       (= (s1 f1 p1 vp1) (s1 f2 p2 vp2))))""",
        hyps=[],
        goal="(and (>= vf1 100) (>= vp1 100) (>= vf2 100) (>= vp2 100) sameKey (not (= f1 f2)))",
        sources=[SourceRef(NORMALIZE_USER_OP, "field"), SourceRef(NORMALIZE_USER_OP, "normalizeUserOperation")],
        witness=True,
    )
)

SNAPSHOT_SOURCES = [
    SourceRef(SNAPSHOT_NODE, "createTestSnapshotNode"),
    SourceRef(SNAPSHOT_CLIENT, "createTestSnapshotClient"),
    LockRef("@tevm/node"),
    LockRef("@tevm/actions"),
]

theorem(
    Theorem(
        name="evm_revert_invalidates_id_and_later",
        claim="""For EVERY set of live snapshot ids and every successful evm_revert(id): afterwards the
id itself and every later id are invalid, and every earlier id is exactly as valid
as before. Snapshot ids are single use. (AGENTS.md invariant 1.)""",
        logic="QF_AUFLIA",
        decls="""(declare-const valid (Array Int Bool))   ; snapshots.has(id)
(declare-const id Int)
(declare-const j Int)
; @tevm/node deleteSnapshotsFrom(id): delete every snapshot with number >= id
(define-fun validAfter ((i Int)) Bool (and (select valid i) (< i id)))""",
        hyps=["(select valid id)"],
        goal="""(and (not (validAfter id))
     (=> (>= j id) (not (validAfter j)))
     (=> (< j id) (= (validAfter j) (select valid j))))""",
        sources=SNAPSHOT_SOURCES,
    )
)

theorem(
    Theorem(
        name="evm_snapshot_id_is_fresh_and_increasing",
        claim="""For EVERY node state in which all live snapshot ids are below the counter:
evm_snapshot returns an id that was not live before, keeps all live ids below the
new counter, and the counter strictly grows. A stale id can never alias a new
snapshot.""",
        logic="QF_AUFLIA",
        decls="""(declare-const valid (Array Int Bool))   ; snapshots.has(id)
(declare-const counter Int)              ; snapshotIdCounter
(declare-const j Int)
(define-fun inv ((v (Array Int Bool)) (c Int) (i Int)) Bool (=> (select v i) (< i c)))
; @tevm/node addSnapshot: id = counter; snapshots.set(id, ...); counter++
(define-fun newId () Int counter)
(define-fun valid2 () (Array Int Bool) (store valid counter true))
(define-fun counter2 () Int (+ counter 1))""",
        hyps=["(inv valid counter j)", "(inv valid counter counter)"],
        goal="""(and (not (select valid newId))
     (select valid2 newId)
     (inv valid2 counter2 j)
     (> counter2 newId))""",
        sources=SNAPSHOT_SOURCES,
    )
)


# ---------------------------------------------------------------------------
# Emission
# ---------------------------------------------------------------------------


def all_sources() -> List[object]:
    seen: Dict[str, object] = {}
    for t in THEOREMS:
        for ref in t.sources:
            seen.setdefault(pin_key(ref), ref)
    for refs in LEAN_MODEL_SOURCES.values():
        for ref in refs:
            seen.setdefault(pin_key(ref), ref)
    return [seen[k] for k in sorted(seen)]


def _comment(text: str, prefix: str = ";;   ") -> str:
    return "\n".join((prefix + line).rstrip() for line in text.splitlines())


def _source_block(ref) -> str:
    if isinstance(ref, LockRef):
        return f";; --- {LOCKFILE} ({ref.package} resolved to {', '.join(lock_versions(ref))})"
    _, body = extract_span(ref)
    return f";; --- {ref.path} ({ref.fn})\n" + _comment(body, ";;   | ")


def render(t: Theorem) -> str:
    expected = "sat" if t.witness else "unsat"
    method = (
        "assert the existence claim. Expected `sat`: the solver exhibits a witness."
        if t.witness
        else "assert hypotheses and NOT(claim). Expected `unsat`: no\n;;           counterexample exists over the whole input space."
    )
    lines = [
        ";; ==========================================================================",
        f";; Theorem : {t.name}",
        ";; Suite   : verify/smt/run_smt_suite.py (generated; do not edit by hand)",
        ";; Claim   :",
        _comment(t.claim),
        f";; Method  : {method}",
        ";; Modeled TypeScript source and pinned dependencies:",
    ]
    lines += [_source_block(ref) for ref in t.sources]
    lines += [
        ";; ==========================================================================",
        "(set-info :smt-lib-version 2.6)",
        f"(set-info :status {expected})",
        f"(set-logic {t.logic})",
        "",
        t.decls,
        "",
    ]
    for h in t.hyps:
        lines.append(f"(assert {h})")
    if t.witness:
        lines.append(f"(assert\n{t.goal})")
    else:
        lines.append(f"(assert (not\n{t.goal}))")
    lines += ["(check-sat)", ""]
    return "\n".join(lines)


def render_vacuity(t: Theorem) -> str:
    lines = [
        ";; ==========================================================================",
        f";; Vacuity check for theorem : {t.name}",
        ";; Suite   : verify/smt/run_smt_suite.py (generated; do not edit by hand)",
        ";; Method  : assert ONLY the hypotheses. Expected `sat`: the hypotheses are",
        ";;           consistent, so the theorem is not vacuously true.",
        ";; ==========================================================================",
        "(set-info :smt-lib-version 2.6)",
        "(set-info :status sat)",
        f"(set-logic {t.logic})",
        "",
        t.decls,
        "",
    ]
    for h in t.hyps:
        lines.append(f"(assert {h})")
    lines += ["(check-sat)", ""]
    return "\n".join(lines)


def generated_files() -> Dict[Path, Tuple[str, str]]:
    """Map of proof path -> (text, expected answer)."""
    out: Dict[Path, Tuple[str, str]] = {}
    for t in THEOREMS:
        out[PROOFS / f"{t.name}.smt2"] = (render(t), "sat" if t.witness else "unsat")
        if t.hyps and not t.witness:
            out[VACUITY / f"{t.name}.smt2"] = (render_vacuity(t), "sat")
    return out


def emit() -> None:
    files = generated_files()
    PROOFS.mkdir(parents=True, exist_ok=True)
    VACUITY.mkdir(parents=True, exist_ok=True)
    for stale in list(PROOFS.glob("*.smt2")) + list(VACUITY.glob("*.smt2")):
        if stale not in files:
            stale.unlink()
    for path, (text, _) in files.items():
        path.write_text(text)


def check_emitted() -> List[str]:
    """Fail closed when the committed proof files differ from the generated text."""
    errs = []
    files = generated_files()
    for path, (text, _) in sorted(files.items()):
        rel = path.relative_to(REPO)
        if not path.exists():
            errs.append(f"{rel}: missing; run --emit")
        elif path.read_text() != text:
            errs.append(f"{rel}: differs from the generated proof (stale or hand-edited); run --emit")
    on_disk = set(PROOFS.glob("*.smt2")) | set(VACUITY.glob("*.smt2"))
    for extra in sorted(on_disk - set(files)):
        errs.append(f"{extra.relative_to(REPO)}: not generated by this suite; delete it or add its theorem")
    return errs


# ---------------------------------------------------------------------------
# Pins
# ---------------------------------------------------------------------------


def current_pins() -> Dict[str, str]:
    return {pin_key(r): pin_hash(r) for r in all_sources()}


def compare_pins(current: Dict[str, str], pinned: Dict[str, str]) -> List[str]:
    errs = []
    for key, h in current.items():
        if key not in pinned:
            errs.append(f"{key}: no pin; review the model and run --update-pins")
        elif pinned[key] != h:
            errs.append(f"{key}: source changed since the model was reviewed (pin {pinned[key]}, now {h})")
    for key in pinned:
        if key not in current:
            errs.append(f"{key}: pinned but no model references it; run --update-pins")
    return errs


def check_pins(update: bool) -> List[str]:
    try:
        current = current_pins()
    except LookupError as e:
        return [str(e)]
    if update:
        PINS_FILE.write_text(json.dumps(current, indent="\t", sort_keys=True) + "\n")
        return []
    # Fail closed: a missing pin file must never be regenerated silently, or
    # unreviewed source drift would pass as "proved".
    if not PINS_FILE.exists():
        return [f"{PINS_FILE.relative_to(REPO)} is missing; review the models and run --update-pins"]
    try:
        pinned = json.loads(PINS_FILE.read_text())
    except json.JSONDecodeError as e:
        return [f"{PINS_FILE.relative_to(REPO)} is not valid JSON: {e}"]
    if not isinstance(pinned, dict):
        return [f"{PINS_FILE.relative_to(REPO)} must be a JSON object"]
    errs = compare_pins(current, pinned)
    for lean_file in LEAN_MODEL_SOURCES:
        if not (REPO / lean_file).exists():
            errs.append(f"{lean_file}: pinned Lean model is missing")
    return errs


# ---------------------------------------------------------------------------
# Solving
# ---------------------------------------------------------------------------


def solve(path: Path, timeout: int) -> Tuple[str, float]:
    """Run z3 on one file; return (answer, seconds). Anything unexpected is `error:...`."""
    t0 = time.time()
    try:
        proc = subprocess.run(
            ["z3", f"-T:{timeout}", str(path)],
            capture_output=True,
            text=True,
            timeout=timeout + 10,
        )
    except subprocess.TimeoutExpired:
        return "timeout", time.time() - t0
    out = proc.stdout.strip().splitlines()
    answer = out[0].strip() if out else ""
    if answer not in ("sat", "unsat", "unknown", "timeout"):
        answer = "error:" + (proc.stdout + proc.stderr).strip().replace("\n", " ")[:200]
    elif len(out) > 1 or proc.returncode != 0:
        answer = "error:" + (proc.stdout + proc.stderr).strip().replace("\n", " ")[:200]
    return answer, time.time() - t0


def run_solver(only: str, timeout: int, jobs: int) -> Tuple[int, int, List[str]]:
    files = generated_files()
    selected = [
        (path, expected)
        for path, (_, expected) in sorted(files.items())
        if not only or re.search(only, path.stem)
    ]
    if not selected:
        return 0, 0, [f"--only {only!r} matches no theorem"]
    errs: List[str] = []
    passed = 0
    with concurrent.futures.ThreadPoolExecutor(max_workers=jobs or os.cpu_count() or 1) as pool:
        results = list(pool.map(lambda pe: solve(pe[0], timeout), selected))
    for (path, expected), (answer, secs) in zip(selected, results):
        rel = path.relative_to(HERE)
        ok = answer == expected
        print(f"  {'ok  ' if ok else 'FAIL'} {str(rel):<64} {answer:<8} {secs * 1000:7.0f} ms")
        if ok:
            passed += 1
        else:
            errs.append(f"{rel}: expected {expected}, solver answered {answer}")
    return passed, len(selected), errs


# ---------------------------------------------------------------------------
# Self-test: the guards must fail closed
# ---------------------------------------------------------------------------


def self_test() -> List[str]:
    errs: List[str] = []

    def expect(cond: bool, what: str) -> None:
        print(f"  {'ok  ' if cond else 'FAIL'} {what}")
        if not cond:
            errs.append(f"self-test: {what}")

    # 1. A mutated pin is reported.
    current = current_pins()
    mutated = dict(current)
    first = sorted(mutated)[0]
    mutated[first] = "0" * 16
    expect(any(first in e for e in compare_pins(current, mutated)), "a mutated pin is rejected")

    # 2. A missing pin and an unreferenced pin are reported.
    missing = {k: v for k, v in current.items() if k != first}
    expect(any("no pin" in e for e in compare_pins(current, missing)), "a missing pin is rejected")
    extra = dict(current)
    extra["packages/nowhere.ts::ghost"] = "0" * 16
    expect(any("ghost" in e for e in compare_pins(current, extra)), "an unreferenced pin is rejected")

    # 3. A one-character source edit changes the span hash; an edit outside the span does not.
    ref = SourceRef(NORMALIZE_HEX, "normalizeHex")
    text = read_source(ref.path)
    expect(span_hash(ref, text.replace("?? '0x'", "?? '0X'")) != span_hash(ref, text), "a source edit changes its pin")
    expect(span_hash(ref, "// unrelated\n" + text) == span_hash(ref, text), "an edit outside the span keeps its pin")

    # 4. A deleted declaration is an error, not a silent pass.
    try:
        span_hash(ref, text.replace("normalizeHex", "renamedHex"))
        expect(False, "a deleted declaration is rejected")
    except LookupError:
        expect(True, "a deleted declaration is rejected")

    # A filter that selects nothing is an error, not a pass.
    expect(bool(run_solver("no-such-theorem", 1, 1)[2]), "a filter that matches no theorem is rejected")

    # 5. A dependency bump changes its lock pin.
    lock = LockRef("viem")
    lock_text = read_source(LOCKFILE)
    bumped = re.sub(r"(^  '?viem@)", r"\g<1>9.", lock_text, flags=re.M)
    expect(lock_hash(lock, bumped) != lock_hash(lock, lock_text), "a dependency bump changes its pin")

    # 6. The span extractor handles methods, multi-line arrows and nested template literals.
    _, method = extract_span(SourceRef(SNAPSHOT_MANAGER, "SnapshotManager.get"))
    expect(method.lstrip().startswith("get(key: string)") and method.rstrip().endswith("}"), "class members are extracted")
    _, arrow = extract_span(SourceRef(IS_CACHED, "isStaticBlockTag"))
    expect("param === 'earliest')" in arrow and "isStaticTxParams" not in arrow, "multi-line arrows are extracted whole")
    _, fn = extract_span(SourceRef(TO_BE_HEX, "toBeHex"))
    expect(fn.rstrip().endswith("}") and "Expected ${received} to be" in fn, "functions with template literals are extracted")

    for path, name, marker in [
        (CACHED_TRANSPORT, "createCachedTransport", "snapshotManager.set("),
        (SNAPSHOT_CLIENT, "createTestSnapshotClient", "createMemoryClient("),
    ]:
        generic = SourceRef(path, name)
        code = read_source(path)
        _, body = extract_span(generic, code)
        expect(marker in body and body.rstrip().endswith("}"), f"{name}: complete generic body")
        edited = code.replace(marker, "changedCall(")
        expect(span_hash(generic, edited) != span_hash(generic, code), f"{name}: body edits change pin")
        neighbor = code + "\nexport const unrelated = () => 1\n"
        expect(span_hash(generic, neighbor) == span_hash(generic, code), f"{name}: excludes next declaration")

    # 7. The solver wiring fails closed: a false claim is not reported `unsat`,
    #    and garbage input is an error.
    if shutil.which("z3") is None:
        expect(False, "z3 is on PATH")
        return errs
    with tempfile.TemporaryDirectory() as tmp:
        false_claim = Path(tmp) / "false_claim.smt2"
        false_claim.write_text("(set-logic QF_LIA)\n(declare-const x Int)\n(assert (not (> x 0)))\n(check-sat)\n")
        expect(solve(false_claim, 10)[0] == "sat", "a false claim yields a counterexample, not unsat")
        garbage = Path(tmp) / "garbage.smt2"
        garbage.write_text("(set-logic QF_LIA)\n(assert (undefined-symbol))\n(check-sat)\n")
        expect(solve(garbage, 10)[0].startswith("error:"), "a malformed proof file is an error")

        # 8. Every `unsat` theorem really depends on its claim: with the negated
        #    claim removed the query must be satisfiable (covered by vacuity files
        #    when hypotheses exist; here for hypothesis-free theorems).
        for t in THEOREMS:
            if t.witness or t.hyps:
                continue
            probe = Path(tmp) / f"{t.name}.probe.smt2"
            probe.write_text(f"(set-logic {t.logic})\n{t.decls}\n(check-sat)\n")
            expect(solve(probe, 10)[0] == "sat", f"{t.name}: declarations alone are satisfiable")

        # 9. Mutation: weakening a model must break its theorem. Drop the lower-casing
        #    from the case-fold model and the proof must stop being `unsat`.
        base = next(t for t in THEOREMS if t.name == "hex_char_case_fold_nibble")
        broken = dataclasses.replace(base, decls=base.decls.replace("(ite (isUpper c) (bvadd c #x20) c))", "c)"))
        mutant = Path(tmp) / "mutant.smt2"
        mutant.write_text(render(broken).replace("(set-info :status unsat)\n", ""))
        expect(solve(mutant, 10)[0] == "sat", "a mutated model (no lower-casing) is refuted")
    return errs


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--only", default="", help="regex; solve only matching theorems")
    ap.add_argument("--timeout", type=int, default=60, help="per-query solver timeout in seconds")
    ap.add_argument("--jobs", type=int, default=0, help="parallel solver processes (default: CPU count)")
    ap.add_argument("--update-pins", action="store_true", help="re-pin modeled sources after review")
    ap.add_argument("--emit", action="store_true", help="rewrite proofs/*.smt2 from the theorem definitions")
    ap.add_argument(
        "--check",
        "--check-pins",
        dest="check",
        action="store_true",
        help="verify model_pins.json and the committed proof files without invoking a solver",
    )
    ap.add_argument("--self-test", action="store_true", help="prove that the drift guards and solver wiring fail closed")
    ap.add_argument("--list", action="store_true", help="list theorems and exit")
    ap.add_argument("--stats", action="store_true", help="print machine-readable counts and exit")
    args = ap.parse_args()

    try:
        files = generated_files()
    except LookupError as error:
        print(f"model drift detected:\n  {error}", file=sys.stderr)
        return 1
    counts = {
        "theorems": len(THEOREMS),
        "unsat_theorems": sum(1 for t in THEOREMS if not t.witness),
        "sat_witnesses": sum(1 for t in THEOREMS if t.witness),
        "vacuity_checks": sum(1 for p in files if p.parent == VACUITY),
        "solver_queries": len(files),
        "source_pins": len(all_sources()),
        "lean_models_pinned": len(LEAN_MODEL_SOURCES),
    }
    if args.stats:
        print(json.dumps(counts, indent=2))
        return 0
    if args.list:
        for t in THEOREMS:
            print(f"{'witness' if t.witness else 'theorem'}  {t.name}")
        return 0

    if args.update_pins:
        errs = check_pins(update=True)
        if errs:
            print("\n".join(errs), file=sys.stderr)
            return 1
        print(f"pinned {counts['source_pins']} sources in {PINS_FILE.relative_to(REPO)}")
    if args.emit:
        emit()
        print(f"wrote {len(files)} proof files under {PROOFS.relative_to(REPO)}")
    if args.update_pins or args.emit:
        return 0

    if args.self_test:
        print("self-test: drift guards and solver wiring")
        errs = self_test()
        if errs:
            print(f"\nSMT self-test FAILED ({len(errs)} problems)", file=sys.stderr)
            return 1
        print("SMT self-test OK: every guard fails closed")
        return 0

    errs = check_pins(update=False)
    errs += check_emitted() if not errs else []
    if errs:
        print("model drift detected:", file=sys.stderr)
        for e in errs:
            print(f"  {e}", file=sys.stderr)
        return 1
    print(f"pins OK: {counts['source_pins']} source pins match, {len(files)} proof files match the generator")
    if args.check:
        return 0

    if shutil.which("z3") is None:
        print("z3 not found on PATH (fail closed)", file=sys.stderr)
        return 1
    version = subprocess.run(["z3", "--version"], capture_output=True, text=True).stdout.strip()
    print(f"solver: {version}")
    passed, total, errs = run_solver(args.only, args.timeout, args.jobs)
    if errs:
        print(f"\nSMT suite FAILED: {passed}/{total} queries as expected", file=sys.stderr)
        for e in errs:
            print(f"  {e}", file=sys.stderr)
        return 1
    if not args.only:
        print(
            f"SMT suite OK: {counts['unsat_theorems']} unsat theorems + {counts['sat_witnesses']} sat witnesses"
            f" + {counts['vacuity_checks']} vacuity checks = {total}/{total} queries,"
            f" {counts['source_pins']} source pins"
        )
    else:
        print(f"SMT suite OK (filtered): {passed}/{total} queries")
    return 0


if __name__ == "__main__":
    sys.exit(main())
