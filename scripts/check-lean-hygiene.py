#!/usr/bin/env python3
"""Lean 4 proof hygiene for verify/lean: zero `sorry`, `admit`, `axiom`, `native_decide`.

Run from the repository root:

    python3 scripts/check-lean-hygiene.py           # exit 0 or 1
    python3 scripts/check-lean-hygiene.py --stats   # also print module / theorem counts as JSON
    python3 scripts/check-lean-hygiene.py --self-test

The check is lexical and runs without a Lean toolchain, so it gates every pull
request cheaply. Comments (`--` and nested `/- -/`) and string literals are
removed first. The kernel-level check is `#assert_axioms` in
`verify/lean/TevmTestVerify/Audit.lean`, which fails `lake build` if a headline
theorem depends on any axiom outside `propext`, `Classical.choice`, `Quot.sound`.

It also requires every theorem named in `Audit.lean` to exist, and every Lean
module to be listed in the SMT suite's model pins (`LEAN_MODEL_SOURCES`), so a
new model cannot be added without a source drift guard.
"""

from __future__ import annotations

import argparse
import ast
import json
import pathlib
import re
import sys
import tempfile
import unittest

REPO_ROOT = pathlib.Path(__file__).resolve().parent.parent
LEAN_DIR = REPO_ROOT / "verify" / "lean"
AUDIT = LEAN_DIR / "TevmTestVerify" / "Audit.lean"
SMT_SUITE = REPO_ROOT / "verify" / "smt" / "run_smt_suite.py"
# Only these two files have no production model of their own.
UNPINNED_MODULES = {"TevmTestVerify/Audit.lean", "TevmTestVerify/Oracle.lean"}

FORBIDDEN = (
    (re.compile(r"\bsorry\b"), "sorry"),
    (re.compile(r"\badmit\b"), "admit"),
    (re.compile(r"^\s*(?:@\[[^\]]*\]\s*)*(?:(?:private|protected|noncomputable|unsafe)\s+)*axiom\s"), "axiom"),
    (re.compile(r"\bnative_decide\b"), "native_decide"),
    (re.compile(r"\bunsafe\b"), "unsafe"),
    (re.compile(r"\bimplemented_by\b"), "implemented_by"),
)
THEOREM_RE = re.compile(r"^\s*(?:@\[[^\]]*\]\s*)*(?:private |protected )?(?:theorem|lemma)\s+([\w.']+)")
# A quote inside a character literal such as `'"'` does not open a string.
CHAR_RE = re.compile(r"'(?:\\(?:x[0-9a-fA-F]{2}|u[0-9a-fA-F]{4}|.)|[^\\'\n])'")
EXAMPLE_RE = re.compile(r"^\s*example\b")


def strip(src: str) -> str:
    """Remove nested block comments, line comments and string contents; keep newlines."""
    out = []
    depth = 0
    in_string = False
    i = 0
    while i < len(src):
        two = src[i : i + 2]
        c = src[i]
        if in_string:
            if c == "\\":
                i += 2
                continue
            if c == '"':
                in_string = False
            out.append("\n" if c == "\n" else " ")
            i += 1
            continue
        if two == "/-":
            depth += 1
            i += 2
            continue
        if depth > 0:
            if two == "-/":
                depth -= 1
                i += 2
                continue
            out.append("\n" if c == "\n" else " ")
            i += 1
            continue
        if two == "--":
            j = src.find("\n", i)
            i = len(src) if j == -1 else j
            continue
        char = CHAR_RE.match(src, i) if c == "'" and not re.match(r"[\w']", src[i - 1 : i]) else None
        if char:
            out.append(" " * len(char.group()))
            i = char.end()
            continue
        if c == '"':
            in_string = True
            out.append(" ")
            i += 1
            continue
        out.append(c)
        i += 1
    return "".join(out)


def scan(src: str) -> dict:
    violations = []
    theorems = []
    examples = 0
    for number, line in enumerate(strip(src).split("\n"), 1):
        for regex, name in FORBIDDEN:
            if regex.search(line):
                violations.append((number, name))
        m = THEOREM_RE.match(line)
        if m:
            theorems.append(m.group(1))
        if EXAMPLE_RE.match(line):
            examples += 1
    return {"violations": violations, "theorems": theorems, "examples": examples}


def audited_names(src: str) -> list:
    """Names listed after each `#assert_axioms`, up to the next blank line."""
    names = []
    for chunk in strip(src).split("#assert_axioms")[1:]:
        names += re.split(r"\n\s*\n", chunk, maxsplit=1)[0].split()
    return names


def lean_files(lean_dir: pathlib.Path) -> list:
    return sorted(p for p in lean_dir.rglob("*.lean") if ".lake" not in p.parts)


def check(lean_dir: pathlib.Path) -> tuple:
    errors = []
    stats = {"modules": 0, "proof_modules": 0, "theorems": 0, "examples": 0, "axiom_audited_theorems": 0}
    declared = set()
    files = lean_files(lean_dir)
    if not files:
        errors.append(f"no Lean files under {lean_dir}")
    for path in files:
        rel = path.relative_to(lean_dir.parent.parent).as_posix()
        result = scan(path.read_text())
        stats["modules"] += 1
        stats["proof_modules"] += 1 if result["theorems"] else 0
        stats["theorems"] += len(result["theorems"])
        stats["examples"] += result["examples"]
        namespace = path.stem
        declared.update(f"{namespace}.{name}" for name in result["theorems"])
        for number, name in result["violations"]:
            errors.append(f"{rel}:{number}: forbidden `{name}`")
    audit_path = lean_dir / "TevmTestVerify" / "Audit.lean"
    if audit_path.exists():
        names = audited_names(audit_path.read_text())
        stats["axiom_audited_theorems"] = len(names)
        if not names:
            errors.append("Audit.lean audits no theorem")
        for name in names:
            if name not in declared:
                errors.append(f"Audit.lean names `{name}`, which is not a theorem in verify/lean")
    else:
        errors.append("verify/lean/TevmTestVerify/Audit.lean is missing")
    return errors, stats


def model_paths(text: str) -> set:
    """Read the top-level mapping without executing the SMT suite or its source references."""
    mapping = None
    for node in ast.parse(text).body:
        if isinstance(node, ast.AnnAssign):
            targets = [node.target]
        elif isinstance(node, ast.Assign):
            targets = node.targets
        else:
            continue
        if any(isinstance(t, ast.Name) and t.id == "LEAN_MODEL_SOURCES" for t in targets):
            mapping = node.value
    if not isinstance(mapping, ast.Dict):
        return set()
    return {
        key.value
        for key, refs in zip(mapping.keys, mapping.values)
        if isinstance(key, ast.Constant) and isinstance(key.value, str)
        and isinstance(refs, (ast.List, ast.Tuple)) and refs.elts
    }


def check_pinned(lean_dir: pathlib.Path, smt_suite: pathlib.Path) -> list:
    try:
        pinned = model_paths(smt_suite.read_text())
    except (OSError, SyntaxError) as exc:
        return [f"Cannot read LEAN_MODEL_SOURCES from {smt_suite}: {exc}"]
    errors = []
    for path in lean_files(lean_dir):
        if path.relative_to(lean_dir).as_posix() in UNPINNED_MODULES:
            continue
        rel = path.relative_to(lean_dir.parent.parent).as_posix()
        if rel not in pinned:
            errors.append(f"{rel}: Lean model has no source pins in verify/smt/run_smt_suite.py LEAN_MODEL_SOURCES")
    return errors


class SelfTest(unittest.TestCase):
    def test_forbidden_tokens_are_found(self):
        src = "theorem a : True := by\n  sorry\naxiom bad : False\ntheorem b : 1 = 1 := by native_decide\n"
        names = [name for _, name in scan(src)["violations"]]
        self.assertEqual(names, ["sorry", "axiom", "native_decide"])

    def test_comments_and_strings_are_ignored(self):
        src = '/- sorry /- nested admit -/ axiom x -/\n-- sorry\ndef s := "sorry admit"\ntheorem ok : True := trivial\n'
        result = scan(src)
        self.assertEqual(result["violations"], [])
        self.assertEqual(result["theorems"], ["ok"])

    def test_character_literals_do_not_open_strings(self):
        src = "def q : Char := '\"'\ntheorem x' : P := by sorry\ndef e := '\\''\n@[simp] axiom bad : False\n@[simp] theorem y : Q := h\n"
        result = scan(src)
        self.assertEqual(result["violations"], [(2, "sorry"), (4, "axiom")])
        self.assertEqual(result["theorems"], ["x'", "y"])

    def test_counts(self):
        src = "theorem a : True := trivial\n  theorem b : True := trivial\nexample : True := trivial\n-- theorem c\n"
        result = scan(src)
        self.assertEqual(result["theorems"], ["a", "b"])
        self.assertEqual(result["examples"], 1)

    def test_nested_model_pins(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            lean_dir = root / "verify/lean"
            module = lean_dir / "TevmTestVerify/Nested/Oracle.lean"
            module.parent.mkdir(parents=True)
            module.touch()
            suite = root / "run_smt_suite.py"
            key = module.relative_to(root).as_posix()
            for other in ["", f'# "{key}"', f'OTHER = {{"{key}": [1]}}']:
                with self.subTest(other=other):
                    suite.write_text("LEAN_MODEL_SOURCES = {}\n" + other)
                    self.assertIn(key, "\n".join(check_pinned(lean_dir, suite)))
            suite.write_text(f"LEAN_MODEL_SOURCES = {{'{key}': []}}")
            self.assertTrue(check_pinned(lean_dir, suite))
            suite.write_text(f"LEAN_MODEL_SOURCES: dict = {{'{key}': [SourceRef(FILE, 'name')]}}")
            self.assertEqual(check_pinned(lean_dir, suite), [])

    def test_comment_is_not_a_model_pin(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            lean_dir = root / "verify/lean"
            module = lean_dir / "TevmTestVerify/Model.lean"
            module.parent.mkdir(parents=True)
            module.touch()
            suite = root / "run_smt_suite.py"
            suite.write_text('LEAN_MODEL_SOURCES = {\n# "verify/lean/TevmTestVerify/Model.lean": [ref],\n}')
            self.assertTrue(check_pinned(lean_dir, suite))

    def test_audited_names(self):
        self.assertEqual(audited_names("#assert_axioms\n  A.x A.y\n  B.z\n\nend T\n"), ["A.x", "A.y", "B.z"])


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--stats", action="store_true", help="print counts as JSON")
    ap.add_argument("--self-test", action="store_true", help="run embedded regression tests")
    args = ap.parse_args()
    if args.self_test:
        suite = unittest.defaultTestLoader.loadTestsFromTestCase(SelfTest)
        return 0 if unittest.TextTestRunner(verbosity=1).run(suite).wasSuccessful() else 1
    errors, stats = check(LEAN_DIR)
    errors += check_pinned(LEAN_DIR, SMT_SUITE)
    if args.stats:
        print(json.dumps(stats, indent=2))
    if errors:
        print(f"Lean hygiene FAILED: {len(errors)} problem(s)", file=sys.stderr)
        for e in errors:
            print(f"  {e}", file=sys.stderr)
        return 1
    print(
        f"Lean hygiene OK: {stats['modules']} modules, {stats['theorems']} theorems, {stats['examples']} examples,"
        f" {stats['axiom_audited_theorems']} axiom-audited, 0 sorry/admit/axiom/native_decide"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
