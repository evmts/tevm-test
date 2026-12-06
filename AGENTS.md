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

## Verification Commands

```bash
pnpm lint               # Biome format + lint check
pnpm typecheck          # Strict TypeScript checks across all packages
pnpm build              # Build dist/ and types for all packages
pnpm test               # Unit, property (fast-check), and integration suites
pnpm test:e2e           # Built-package consumer integration tests
pnpm test:fuzz          # Stateful 600-trial snapshot/revert/matcher fuzzer + fast-check properties
pnpm bench              # Reproducible warmup + p50/p95/p99/ops/s matcher & snapshot-node benchmarks
pnpm bench -- --smoke   # Fast CI benchmark smoke run
pnpm bench:vitest       # Per-package Vitest benchmarks
```

## VCS Workflow

Use Jujutsu (`jj`) exclusively (never invoke raw `git`):

```bash
jj describe -m "feat: ..."
jj bookmark set main -r @
jj git push --bookmark main
```
