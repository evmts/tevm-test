# AGENTS.md — `evmts/tevm-test`

## Repository Role

Standalone workspace housing TEVM's testing libraries and documentation:

- `packages/test-matchers` (`@tevm/test-matchers`) — Vitest matchers for EVM addresses, hex values, balances, events, reverts, contract calls, and account/storage state.
- `packages/test-node` (`@tevm/test-node`) — Snapshot-aware TEVM test node, client, and JSON-RPC caching transport (`createTestSnapshotNode`, `createTestSnapshotClient`, `createTestSnapshotTransport`).
- `packages/test-utils` (`@tevm/test-utils`) — Reusable contract fixtures, transports, and testing helpers.
- `docs/` (`@tevm/test-docs`) — Vocs 2.x documentation site deployed to [test.tevm.sh](https://test.tevm.sh).

## Non-Negotiable Invariants

1. **Snapshot Fidelity & Single-Use Revert Semantics:** EVM state snapshots (`evm_snapshot` / `evm_revert`) must restore balances, nonces, code, and storage bit-for-bit; RPC snapshots (`SnapshotManager` / `createTestSnapshotTransport`) must deterministically replay cached JSON-RPC responses without invoking upstream transports on cache hits.
2. **Matcher Precision & Symmetry:** Address and hex matchers (`toBeAddress`, `toEqualAddress`, `toBeHex`, `toEqualHex`) must reject non-hex/malformed inputs cleanly without unhandled throws and preserve symmetry and normalization invariants.
3. **ESM Consumer Compatibility:** Keep `pnpm test:e2e` passing against built `dist/` artifacts.
4. **Strict Biome Formatting & Linting:** Every source, test, script, and benchmark file must pass `pnpm lint` (tabs, single quotes, trailing commas, semicolons as needed).
5. **Zero-Drift Safety Audit:** Every filesystem, serialization, environment, error-boundary, network/RPC, state-mutation and type-escape operation in production TypeScript is registered in [`SAFETY.md`](./SAFETY.md). `python3 scripts/check-safety-audit.py` fails on any unregistered, stale or changed operation. When it fails, update the row and its safety argument; never edit the linter to make it pass.
6. **Pinned Formal Models:** [`verify/smt/model_pins.json`](./verify/smt/model_pins.json) hashes every TypeScript function and dependency version that a Lean or SMT model describes. When a pin fails, re-read the model against the new code, fix the model or the code, then run `python3 verify/smt/run_smt_suite.py --update-pins --emit`. Never re-pin without reviewing.
7. **Proof Hygiene:** No `sorry`, `admit`, `axiom` or `native_decide` in `verify/lean`. `lake build` must finish with zero warnings; `TevmTestVerify/Audit.lean` rejects non-standard axioms.
8. **Cache Keys Are Injective:** A cache key must separate any two requests whose upstream answers can differ. Every value in a key encoding is preceded by its field name; a new request field must be added to the key in the same change.

## Verification Commands

```bash
pnpm lint               # Biome format + lint check
pnpm build              # Build dist/ and types for all packages
pnpm typecheck          # Strict TypeScript checks across all packages; needs `pnpm build` first
pnpm test               # Unit, property (fast-check), and integration suites
pnpm test:e2e           # Built-package consumer integration tests
pnpm test:fuzz          # Stateful snapshot/revert, RPC cache, evm_snapshot/evm_revert and matcher fuzzers + property specs
pnpm test:fuzz:differential  # Lean reference oracle vs production TypeScript (needs `pnpm verify:lean` and `pnpm build`)
pnpm verify:safety      # SAFETY.md zero-drift audit + Lean proof hygiene (Python 3 only)
pnpm verify:smt         # SMT-LIB2 suite: model pins, generated proof files, Z3 (needs z3)
pnpm verify:lean        # Lean 4.35.0 kernel proofs and the reference oracle (needs elan/lake)
pnpm bench              # Parity-gated, interleaved min/p50/p95/p99/IQR/CV/ops/s matcher & snapshot-node benchmarks
pnpm bench -- --smoke   # Fast CI benchmark smoke run (same parity gate)
pnpm bench:vitest       # Per-package Vitest benchmarks
```

Self-tests for the gates themselves:

```bash
python3 scripts/check-safety-audit.py --self-test
python3 scripts/check-lean-hygiene.py --self-test
python3 verify/smt/run_smt_suite.py --self-test    # proves the pin and solver guards fail closed
```

## Verification Layout

- `verify/lean/` — Lean 4.35.0 project `TevmTestVerify` (core Lean only, no dependencies) and the `tevm-test-lean-ref` oracle executable.
- `verify/smt/` — `run_smt_suite.py` generates `proofs/*.smt2` and `proofs/vacuity/*.smt2`; never edit those files by hand.
- `SAFETY.md` + `scripts/check-safety-audit.py` — the audited operation registry and its linter.
- `.agents/uphill/` — Uphill metrics (`uphill.yaml`, `metrics/*.ts`, `uphill.baseline.yaml`, `rules.md`).

## VCS Workflow

Use Jujutsu (`jj`) exclusively (never invoke raw `git`):

```bash
jj describe -m "feat: ..."
jj bookmark set main -r @
jj git push --bookmark main
```
