#!/usr/bin/env python3
"""Enforce complete, up-to-date safety audit coverage in SAFETY.md.

Run from the repository root:

    python3 scripts/check-safety-audit.py             # exit 0 or 1
    python3 scripts/check-safety-audit.py --stats     # coverage and proof-tier summary
    python3 scripts/check-safety-audit.py --dump-json # machine-readable scan output
    python3 scripts/check-safety-audit.py --scaffold  # registry rows for unaudited scopes
    python3 scripts/check-safety-audit.py --fix-stats # rewrite the generated summary block
    python3 scripts/check-safety-audit.py --self-test # run embedded regression tests

What this linter enforces
-------------------------
1. Every production TypeScript file under `packages/test-matchers/src`,
   `packages/test-node/src` and `packages/test-utils/src` is lexically scanned.
   Comments and string contents are removed first (code inside template-literal
   `${...}` holes is kept). Specs, type specs, benchmarks, declaration files and
   `src/test/` helpers are excluded.
2. Every safety-relevant operation is extracted and grouped by
   `(file, scope)` with an exact sorted operation-count signature, for example
   `fs.rename:1, fs.writeFile:1, catch:1`. The tracked classes are:
     - filesystem access (`fs.*`, `fsPromises.*`),
     - (de)serialization (`JSON.parse`, `JSON.stringify`),
     - host and nondeterminism (`process.*`, `Math.random`, `Date.now`),
     - error boundaries (`throw`, `catch`),
     - network and upstream RPC (`createServer`, `server.*`, `http`, `request`,
       `*Procedure(...)`, `*Handler(...)`, `waitForTransactionReceipt`),
     - state mutation (`.set(`, `.delete(`, `.clear(`),
     - global test-runner mutation (`expect.extend`, `chai.use`,
       `addChainableMethod`, `globalThis.*`),
     - type-system escapes (`as any`, `as unknown as`, `@ts-expect-error`,
       `@ts-ignore`),
     - dynamic code (`eval`, `new Function`, `import()`, `require()`).
3. Every scanned `(file, scope)` must appear in `SAFETY.md` between
   `<!-- SAFETY_AUDIT_REGISTRY_START -->` and `<!-- SAFETY_AUDIT_REGISTRY_END -->`
   with:
     - an exact matching operation signature (adding even ONE new operation
       inside an existing function fails CI immediately),
     - no stale or duplicate entries,
     - an `[ARG]` tag and a substantive English safety argument (at least 25
       non-placeholder characters),
     - at least one of `[FV]`, `[FUZZ]`, `[TEST]`, each with on-disk paths.
4. The summary table between `<!-- SAFETY_AUDIT_STATS_START -->` and
   `<!-- SAFETY_AUDIT_STATS_END -->` must equal the text this script generates,
   so no count in SAFETY.md can drift from the code.
"""

from __future__ import annotations

import argparse
import collections
import json
import pathlib
import re
import sys
import tempfile
import unittest

REPO_ROOT = pathlib.Path(__file__).resolve().parent.parent
AUDIT_FILE = "SAFETY.md"

REGISTRY_START = "<!-- SAFETY_AUDIT_REGISTRY_START -->"
REGISTRY_END = "<!-- SAFETY_AUDIT_REGISTRY_END -->"
STATS_START = "<!-- SAFETY_AUDIT_STATS_START -->"
STATS_END = "<!-- SAFETY_AUDIT_STATS_END -->"

SCAN_DIRS = (
    "packages/test-matchers/src",
    "packages/test-node/src",
    "packages/test-utils/src",
)
EXCLUDED_SUFFIXES = (".spec.ts", ".type-spec.ts", ".bench.ts", ".d.ts")
EXCLUDED_DIR_PARTS = ("test", "bench", "__rpc_snapshots__")

TIERS = ("FV", "FUZZ", "TEST", "ARG")
MODULE_SCOPE = "<module>"
MIN_ARGUMENT_CHARS = 25
PLACEHOLDER_RE = re.compile(r"\b(?:TODO|TBD|FIXME|XXX|PLACEHOLDER)\b", re.I)

# (operation name template, regex). `{1}` is replaced by the first capture group.
OPERATIONS = (
    ("fs.{1}", re.compile(r"\bfs(?:Promises)?\.(\w+)\s*\(")),
    ("JSON.{1}", re.compile(r"\bJSON\.(parse|stringify)\s*\(")),
    ("process.{1}", re.compile(r"\bprocess\.(\w+)")),
    ("Math.random", re.compile(r"\bMath\.random\s*\(")),
    ("Date.now", re.compile(r"\bDate\.now\s*\(")),
    ("throw", re.compile(r"\bthrow\b")),
    ("catch", re.compile(r"(?<![\w.])catch\s*[({]|\.catch\s*\(")),
    ("net.createServer", re.compile(r"\bcreateServer\s*\(")),
    ("net.server.{1}", re.compile(r"\bserver\.(listen|close|once|address)\s*\(")),
    ("net.http", re.compile(r"(?<![\w.])http\s*\(")),
    ("rpc.request", re.compile(r"(?<![\w])request\s*\(")),
    ("rpc.{1}", re.compile(r"\b(\w+(?:Procedure|Handler))\s*\(")),
    ("rpc.waitForTransactionReceipt", re.compile(r"\bwaitForTransactionReceipt\s*\(")),
    ("state.set", re.compile(r"\.set\s*\(")),
    ("state.delete", re.compile(r"\.delete\s*\(")),
    ("state.clear", re.compile(r"\.clear\s*\(")),
    ("global.expect.extend", re.compile(r"\bexpect\.extend\s*\(")),
    ("global.chai.use", re.compile(r"\bchai\.use\s*\(")),
    ("global.addChainableMethod", re.compile(r"\baddChainableMethod\s*\(")),
    ("global.globalThis", re.compile(r"\bglobalThis\.\w+")),
    ("cast.any", re.compile(r"\bas any\b")),
    ("cast.unknown", re.compile(r"\bas unknown as\b")),
    ("dynamic.eval", re.compile(r"(?<![\w.])eval\s*\(")),
    ("dynamic.Function", re.compile(r"\bnew Function\s*\(")),
    ("dynamic.import", re.compile(r"(?<![\w.])import\s*\(")),
    ("dynamic.require", re.compile(r"(?<![\w.])require\s*\(")),
)
# Type-check suppressions live in comments, so they are counted before stripping.
SUPPRESSION_RE = re.compile(r"@ts-(expect-error|ignore)\b")

TOP_LEVEL_RE = re.compile(
    r"^(?:export )?(?:default )?(?:declare )?(?:async )?(?:const|let|var|function\*?|class|type|interface|enum) (\w+)"
)
MEMBER_RE = re.compile(r"^\t(?:(?:private|public|protected|static|async|readonly|get|set) )*(\w+)\s*(?:<[^>]*>)?\(")
MEMBER_KEYWORDS = {"if", "for", "while", "switch", "return", "catch", "function", "constructor_"}


# ---------------------------------------------------------------------------
# Lexing
# ---------------------------------------------------------------------------


def strip_comments_and_strings(src: str) -> str:
    """Blank out comments and string contents, keeping newlines and `${...}` code."""
    out = []
    i = 0
    n = len(src)
    # Stack of contexts: "code" (with brace depth) or "template".
    stack = [["code", 0]]
    while i < n:
        c = src[i]
        mode = stack[-1][0]
        if mode == "template":
            if c == "\\":
                out.append("  " if i + 1 < n and src[i + 1] != "\n" else " \n")
                i += 2
                continue
            if c == "`":
                stack.pop()
                out.append("`")
                i += 1
                continue
            if src.startswith("${", i):
                stack.append(["code", 0])
                out.append("${")
                i += 2
                continue
            out.append("\n" if c == "\n" else " ")
            i += 1
            continue
        # code mode
        if src.startswith("//", i):
            j = src.find("\n", i)
            j = n if j == -1 else j
            out.append(" " * (j - i))
            i = j
            continue
        if src.startswith("/*", i):
            j = src.find("*/", i + 2)
            j = n if j == -1 else j + 2
            out.append("".join("\n" if ch == "\n" else " " for ch in src[i:j]))
            i = j
            continue
        if c in "'\"":
            j = i + 1
            while j < n and src[j] != c and src[j] != "\n":
                j += 2 if src[j] == "\\" else 1
            j = min(j, n)
            closed = j < n and src[j] == c
            out.append(c + "".join("\n" if ch == "\n" else " " for ch in src[i + 1 : j]) + (c if closed else ""))
            # An unterminated quote ends at the newline, which the next step emits.
            i = j + 1 if closed else j
            continue
        if c == "`":
            stack.append(["template", 0])
            out.append("`")
            i += 1
            continue
        if c == "{":
            stack[-1][1] += 1
        elif c == "}":
            if stack[-1][1] == 0 and len(stack) > 1:
                stack.pop()
                out.append("}")
                i += 1
                continue
            stack[-1][1] -= 1
        out.append(c)
        i += 1
    return "".join(out)


def scan_source(src: str) -> "collections.OrderedDict[str, collections.Counter]":
    """Return scope -> Counter(operation name) for one file."""
    stripped = strip_comments_and_strings(src).split("\n")
    raw = src.split("\n")
    scopes: "collections.OrderedDict[str, collections.Counter]" = collections.OrderedDict()
    top = MODULE_SCOPE
    member = None
    in_class = False
    for raw_line, line in zip(raw, stripped):
        m = TOP_LEVEL_RE.match(line)
        if m:
            top = m.group(1)
            member = None
            in_class = bool(re.match(r"^(?:export )?(?:default )?(?:abstract )?class ", line))
        elif in_class:
            mm = MEMBER_RE.match(line)
            if mm and mm.group(1) not in MEMBER_KEYWORDS:
                member = mm.group(1)
        elif re.match(r"[A-Za-z_$]", line) and not re.match(r"(?:import|export)\b", line):
            # Module-level statement that is not a declaration (e.g. `expect.extend({`).
            top = MODULE_SCOPE
            member = None
        scope = f"{top}.{member}" if in_class and member else top
        found = collections.Counter()
        for template, regex in OPERATIONS:
            for hit in regex.finditer(line):
                name = template.replace("{1}", hit.group(1)) if "{1}" in template else template
                found[name] += 1
        for hit in SUPPRESSION_RE.finditer(raw_line):
            found[f"cast.ts-{hit.group(1)}"] += 1
        if found:
            scopes.setdefault(scope, collections.Counter()).update(found)
    return scopes


def signature(counter: collections.Counter) -> str:
    return ", ".join(f"{name}:{count}" for name, count in sorted(counter.items()))


def is_production(path: pathlib.Path, root: pathlib.Path) -> bool:
    rel = path.relative_to(root)
    if path.suffix != ".ts" or any(str(rel).endswith(s) for s in EXCLUDED_SUFFIXES):
        return False
    return not any(part in EXCLUDED_DIR_PARTS for part in rel.parts[:-1])


def production_files(repo: pathlib.Path) -> list:
    files = []
    for d in SCAN_DIRS:
        root = repo / d
        if not root.is_dir():
            raise SystemExit(f"scan root missing: {d}")
        files += sorted(p for p in root.rglob("*.ts") if is_production(p, root))
    return files


def scan_repo(repo: pathlib.Path) -> dict:
    """Return {(file, scope): signature} plus per-file counts."""
    entries = collections.OrderedDict()
    files = production_files(repo)
    for path in files:
        rel = path.relative_to(repo).as_posix()
        for scope, counter in scan_source(path.read_text()).items():
            entries[(rel, scope)] = counter
    return {"files": [p.relative_to(repo).as_posix() for p in files], "entries": entries}


# ---------------------------------------------------------------------------
# Registry parsing
# ---------------------------------------------------------------------------


def block(text: str, start: str, end: str, what: str) -> str:
    if start not in text or end not in text:
        raise SystemExit(f"{AUDIT_FILE}: missing {what} markers {start} / {end}")
    return text.split(start, 1)[1].split(end, 1)[0]


def split_row(line: str) -> list:
    cells = re.split(r"(?<!\\)\|", line.strip())
    return [c.strip().replace("\\|", "|") for c in cells[1:-1]]


def unquote(cell: str) -> str:
    return cell.strip().strip("`").strip()


def parse_registry(text: str) -> tuple:
    rows = []
    errors = []
    for number, line in enumerate(block(text, REGISTRY_START, REGISTRY_END, "registry").splitlines(), 1):
        if not line.strip().startswith("|"):
            continue
        cells = split_row(line)
        if len(cells) != 5:
            errors.append(f"registry row {number}: expected 5 columns, found {len(cells)}")
            continue
        if cells[0] in ("File", "") or set(cells[0]) <= set("-: "):
            continue
        rows.append(
            {
                "file": unquote(cells[0]),
                "scope": unquote(cells[1]),
                "ops": unquote(cells[2]),
                "proofs": cells[3],
                "argument": cells[4],
            }
        )
    return rows, errors


def parse_proofs(cell: str) -> dict:
    """`[FV] `a`, `b`; [TEST] `c`; [ARG]` -> {"FV": [a, b], "TEST": [c], "ARG": []}."""
    tiers = {}
    for part in cell.split(";"):
        m = re.match(r"\s*\[(\w+)\]\s*(.*)$", part.strip(), re.S)
        if not m:
            if part.strip():
                tiers.setdefault("?", []).append(part.strip())
            continue
        tiers.setdefault(m.group(1), []).extend(re.findall(r"`([^`]+)`", m.group(2)))
    return tiers


def check_registry(scan: dict, text: str, repo: pathlib.Path) -> list:
    rows, errors = parse_registry(text)
    entries = scan["entries"]
    seen = set()
    for row in rows:
        key = (row["file"], row["scope"])
        label = f"{row['file']} :: {row['scope']}"
        if key in seen:
            errors.append(f"{label}: duplicate registry entry")
            continue
        seen.add(key)
        if key not in entries:
            errors.append(f"{label}: stale registry entry (no such scope with tracked operations)")
            continue
        expected = signature(entries[key])
        if row["ops"] != expected:
            errors.append(f"{label}: operation signature drift (registry `{row['ops']}`, code `{expected}`)")
        tiers = parse_proofs(row["proofs"])
        unknown = [t for t in tiers if t not in TIERS]
        if unknown:
            errors.append(f"{label}: unknown proof tier(s) {unknown}")
        if "ARG" not in tiers:
            errors.append(f"{label}: missing mandatory [ARG] tag")
        if not any(t in tiers for t in ("FV", "FUZZ", "TEST")):
            errors.append(f"{label}: needs at least one of [FV], [FUZZ], [TEST]")
        for tier in ("FV", "FUZZ", "TEST"):
            if tier in tiers and not tiers[tier]:
                errors.append(f"{label}: [{tier}] lists no artifact path")
            for artifact in tiers.get(tier, []):
                if not (repo / artifact).exists():
                    errors.append(f"{label}: [{tier}] artifact does not exist: {artifact}")
        argument = row["argument"]
        if len(re.sub(r"\s+", " ", argument)) < MIN_ARGUMENT_CHARS or PLACEHOLDER_RE.search(argument):
            errors.append(f"{label}: safety argument is missing, too short, or a placeholder")
    for key in entries:
        if key not in seen:
            errors.append(f"{key[0]} :: {key[1]}: unaudited scope (`{signature(entries[key])}`); add it to {AUDIT_FILE}")
    return errors


# ---------------------------------------------------------------------------
# Stats
# ---------------------------------------------------------------------------


def compute_stats(scan: dict, text: str) -> dict:
    rows, _ = parse_registry(text)
    entries = scan["entries"]
    tier_counts = collections.Counter()
    for row in rows:
        for tier in parse_proofs(row["proofs"]):
            if tier in TIERS:
                tier_counts[tier] += 1
    ops = collections.Counter()
    for counter in entries.values():
        ops.update(counter)
    classes = collections.Counter()
    for name, count in ops.items():
        classes[name.split(".")[0]] += count
    return {
        "files_scanned": len(scan["files"]),
        "files_with_operations": len({file for file, _ in entries}),
        "audited_entries": len(rows),
        "scanned_entries": len(entries),
        "operations": sum(ops.values()),
        "operation_kinds": len(ops),
        "by_class": dict(sorted(classes.items())),
        "tier_fv": tier_counts["FV"],
        "tier_fuzz": tier_counts["FUZZ"],
        "tier_test": tier_counts["TEST"],
        "tier_arg": tier_counts["ARG"],
    }


def render_stats(stats: dict) -> str:
    total = stats["audited_entries"]

    def pct(n: int) -> str:
        return f"{round(100 * n / total)}%" if total else "0%"

    classes = ", ".join(f"`{name}` {count}" for name, count in stats["by_class"].items())
    lines = [
        "| Metric | Audited and enforced count |",
        "| --- | ---: |",
        f"| Production TypeScript files scanned | **{stats['files_scanned']}** |",
        f"| Files with tracked operations | **{stats['files_with_operations']}** |",
        f"| Audited `(file, scope)` entries | **{total}** |",
        f"| Tracked operations | **{stats['operations']}** ({stats['operation_kinds']} kinds) |",
        f"| Operations by class | {classes} |",
        f"| Entries backed by `[FV]` (Lean 4 / SMT) | **{stats['tier_fv']} / {total}** ({pct(stats['tier_fv'])}) |",
        f"| Entries backed by `[FUZZ]` | **{stats['tier_fuzz']} / {total}** ({pct(stats['tier_fuzz'])}) |",
        f"| Entries backed by `[TEST]` | **{stats['tier_test']} / {total}** ({pct(stats['tier_test'])}) |",
        f"| Entries with an `[ARG]` safety argument | **{stats['tier_arg']} / {total}** ({pct(stats['tier_arg'])}) |",
    ]
    return "\n".join(lines)


def check_stats(scan: dict, text: str) -> list:
    expected = render_stats(compute_stats(scan, text))
    actual = block(text, STATS_START, STATS_END, "stats").strip()
    if actual != expected:
        return [f"{AUDIT_FILE}: summary table is out of date; run scripts/check-safety-audit.py --fix-stats"]
    return []


def fix_stats(scan: dict, repo: pathlib.Path) -> None:
    path = repo / AUDIT_FILE
    text = path.read_text()
    before, rest = text.split(STATS_START, 1)
    _, after = rest.split(STATS_END, 1)
    path.write_text(f"{before}{STATS_START}\n{render_stats(compute_stats(scan, text))}\n{STATS_END}{after}")


def scaffold(scan: dict, text: str) -> str:
    rows, _ = parse_registry(text) if REGISTRY_START in text else ([], [])
    known = {(r["file"], r["scope"]) for r in rows}
    out = []
    for (file, scope), counter in scan["entries"].items():
        if (file, scope) not in known:
            out.append(f"| `{file}` | `{scope}` | `{signature(counter)}` | [TEST] ``; [ARG] | TODO |")
    return "\n".join(out)


# ---------------------------------------------------------------------------
# Self-test
# ---------------------------------------------------------------------------


class SelfTest(unittest.TestCase):
    SAMPLE = (
        "import fs from 'node:fs'\n"
        "// fs.readFileSync( in a comment is ignored\n"
        "const note = 'JSON.parse( in a string is ignored'\n"
        "export class Store {\n"
        "\tprivate load(): void {\n"
        "\t\tconst data = JSON.parse(fs.readFileSync(this.path, 'utf-8'))\n"
        "\t\tthis.map.set('k', data)\n"
        "\t}\n"
        "\tasync save() {\n"
        "\t\tconst tmp = `${this.path}.${process.pid}.${Date.now()}.tmp`\n"
        "\t\ttry {\n"
        "\t\t\tawait fsPromises.rename(tmp, this.path)\n"
        "\t\t} catch (error) {\n"
        "\t\t\tthrow error\n"
        "\t\t}\n"
        "\t}\n"
        "}\n"
        "export const run = (x: unknown) => {\n"
        "\t// @ts-expect-error - deliberate\n"
        "\treturn (x as any).request(x as unknown as string)\n"
        "}\n"
        "expect.extend({})\n"
    )

    def scan(self, src=None):
        return {scope: signature(c) for scope, c in scan_source(self.SAMPLE if src is None else src).items()}

    def test_scopes_and_signatures(self):
        self.assertEqual(
            self.scan(),
            {
                "Store.load": "JSON.parse:1, fs.readFileSync:1, state.set:1",
                "Store.save": "Date.now:1, catch:1, fs.rename:1, process.pid:1, throw:1",
                "run": "cast.any:1, cast.ts-expect-error:1, cast.unknown:1, rpc.request:1",
                MODULE_SCOPE: "global.expect.extend:1",
            },
        )

    def test_comments_and_strings_are_ignored(self):
        self.assertEqual(self.scan("const a = 'throw new Error()' // JSON.parse(x)\n/* fs.rm( */\n"), {})

    def test_template_holes_are_scanned(self):
        self.assertEqual(self.scan("const p = `a${Math.random()}b throw c`\n"), {"p": "Math.random:1"})

    def test_added_operation_changes_signature(self):
        before = self.scan()["Store.load"]
        after = self.scan(self.SAMPLE.replace("this.map.set('k', data)", "this.map.set('k', data)\n\t\tfs.rmSync(this.path)"))
        self.assertNotEqual(before, after["Store.load"])
        self.assertIn("fs.rmSync:1", after["Store.load"])

    def _repo(self, registry_rows: str, stats: str = "") -> pathlib.Path:
        tmp = pathlib.Path(tempfile.mkdtemp())
        for d in SCAN_DIRS:
            (tmp / d).mkdir(parents=True)
        (tmp / SCAN_DIRS[1] / "store.ts").write_text(self.SAMPLE)
        (tmp / SCAN_DIRS[1] / "store.spec.ts").write_text("throw new Error('spec files are not scanned')\n")
        (tmp / "proof.lean").write_text("")
        (tmp / AUDIT_FILE).write_text(
            f"{STATS_START}\n{stats}\n{STATS_END}\n{REGISTRY_START}\n"
            "| File | Scope | Ops | Proofs | Safety Argument |\n| --- | --- | --- | --- | --- |\n"
            f"{registry_rows}\n{REGISTRY_END}\n"
        )
        return tmp

    def _rows(self, **overrides) -> str:
        file = f"{SCAN_DIRS[1]}/store.ts"
        argument = "Reads only the path chosen by the caller and fails closed on bad input."
        rows = {
            "Store.load": "JSON.parse:1, fs.readFileSync:1, state.set:1",
            "Store.save": "Date.now:1, catch:1, fs.rename:1, process.pid:1, throw:1",
            "run": "cast.any:1, cast.ts-expect-error:1, cast.unknown:1, rpc.request:1",
            MODULE_SCOPE: "global.expect.extend:1",
        }
        rows.update(overrides)
        return "\n".join(
            f"| `{file}` | `{scope}` | `{ops}` | [FV] `proof.lean`; [ARG] | {argument} |"
            for scope, ops in rows.items()
            if ops is not None
        )

    def _errors(self, repo: pathlib.Path) -> list:
        return check_registry(scan_repo(repo), (repo / AUDIT_FILE).read_text(), repo)

    def test_complete_registry_passes(self):
        self.assertEqual(self._errors(self._repo(self._rows())), [])

    def test_signature_drift_fails(self):
        errors = self._errors(self._repo(self._rows(run="cast.any:1")))
        self.assertTrue(any("operation signature drift" in e for e in errors), errors)

    def test_unaudited_scope_fails(self):
        errors = self._errors(self._repo(self._rows(run=None)))
        self.assertTrue(any("unaudited scope" in e for e in errors), errors)

    def test_stale_and_duplicate_entries_fail(self):
        file = f"{SCAN_DIRS[1]}/store.ts"
        stale = f"| `{file}` | `gone` | `throw:1` | [FV] `proof.lean`; [ARG] | A real argument that is long enough. |"
        errors = self._errors(self._repo(self._rows() + "\n" + stale + "\n" + self._rows().splitlines()[0]))
        self.assertTrue(any("stale registry entry" in e for e in errors), errors)
        self.assertTrue(any("duplicate registry entry" in e for e in errors), errors)

    def test_missing_artifact_placeholder_and_tier_fail(self):
        repo = self._repo(self._rows())
        path = repo / AUDIT_FILE
        text = path.read_text()
        path.write_text(text.replace("`proof.lean`; [ARG] | Reads", "`missing.lean`; [ARG] | Reads", 1))
        self.assertTrue(any("artifact does not exist" in e for e in self._errors(repo)))
        path.write_text(text.replace("Reads only the path chosen by the caller and fails closed on bad input.", "TODO", 1))
        self.assertTrue(any("safety argument" in e for e in self._errors(repo)))
        path.write_text(text.replace("[FV] `proof.lean`; [ARG]", "[FV] `proof.lean`", 1))
        self.assertTrue(any("missing mandatory [ARG]" in e for e in self._errors(repo)))
        path.write_text(text.replace("[FV] `proof.lean`; [ARG]", "[ARG]", 1))
        self.assertTrue(any("at least one of" in e for e in self._errors(repo)))

    def test_stats_block_must_match(self):
        repo = self._repo(self._rows(), stats="| stale |")
        scan = scan_repo(repo)
        self.assertTrue(check_stats(scan, (repo / AUDIT_FILE).read_text()))
        fix_stats(scan, repo)
        self.assertEqual(check_stats(scan, (repo / AUDIT_FILE).read_text()), [])
        self.assertEqual(self._errors(repo), [])


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--stats", action="store_true", help="print coverage and proof-tier summary as JSON")
    ap.add_argument("--dump-json", action="store_true", help="print the raw scan as JSON")
    ap.add_argument("--scaffold", action="store_true", help="print registry rows for unaudited scopes")
    ap.add_argument("--fix-stats", action="store_true", help="rewrite the generated summary block in SAFETY.md")
    ap.add_argument("--self-test", action="store_true", help="run embedded regression tests")
    args = ap.parse_args()

    if args.self_test:
        suite = unittest.defaultTestLoader.loadTestsFromTestCase(SelfTest)
        result = unittest.TextTestRunner(verbosity=1).run(suite)
        return 0 if result.wasSuccessful() else 1

    scan = scan_repo(REPO_ROOT)
    if args.dump_json:
        print(
            json.dumps(
                {
                    "files": scan["files"],
                    "entries": [
                        {"file": f, "scope": s, "ops": signature(c)} for (f, s), c in scan["entries"].items()
                    ],
                },
                indent=2,
            )
        )
        return 0

    audit_path = REPO_ROOT / AUDIT_FILE
    text = audit_path.read_text() if audit_path.exists() else ""
    if args.scaffold:
        print(scaffold(scan, text))
        return 0
    if not text:
        print(f"{AUDIT_FILE} is missing", file=sys.stderr)
        return 1
    if args.fix_stats:
        fix_stats(scan, REPO_ROOT)
        text = audit_path.read_text()
    if args.stats:
        print(json.dumps(compute_stats(scan, text), indent=2))
        return 0

    errors = check_registry(scan, text, REPO_ROOT) + check_stats(scan, text)
    if errors:
        print(f"safety audit FAILED: {len(errors)} problem(s)", file=sys.stderr)
        for e in errors:
            print(f"  {e}", file=sys.stderr)
        return 1
    stats = compute_stats(scan, text)
    print(
        f"safety audit OK: {stats['audited_entries']} entries cover {stats['operations']} operations"
        f" in {stats['files_with_operations']} of {stats['files_scanned']} production files, 0 drift"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
