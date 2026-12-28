# TEVM Test

TEVM Test is the standalone home for TEVM's testing libraries. It provides
Vitest matchers for EVM behavior, a snapshot-aware test node, and reusable
contract fixtures and test utilities.

These packages build on [TEVM](https://tevm.sh), but release independently so
test tooling can evolve without locking its version to the core monorepo.
Full documentation — guides and API reference — is at
[test.tevm.sh](https://test.tevm.sh). Its source is in [`docs/`](./docs).

## Packages

| Package | Purpose |
| --- | --- |
| [`@tevm/test-matchers`](./packages/test-matchers) | Vitest matchers for balances, events, reverts, contract calls, and state |
| [`@tevm/test-node`](./packages/test-node) | A TEVM test node and transport with deterministic JSON-RPC snapshots and state fixtures shared between tests |
| [`@tevm/test-utils`](./packages/test-utils) | Reusable contracts, fixtures, transports, and testing helpers |

## Install

First add the [version overrides](https://test.tevm.sh/getting-started#1-pin-tevm-core)
to your project. The current release candidate does not load without them.

Then install Vitest and the packages you need with pnpm:

```sh
pnpm add -D vitest@^4.1.12 @tevm/test-matchers@^1.0.0-rc.151 @tevm/test-node@^1.0.0-rc.151 @tevm/test-utils@^1.0.0-rc.151
```

The matcher and test-node packages use TEVM at runtime, and tests import its
memory client and viem, so applications should also install them:

```sh
pnpm add --save-exact tevm@1.0.0-rc.151 @tevm/memory-client@^1.0.0-rc.151 viem@^2.58.14
```

## Vitest matchers

Load the matchers from a Vitest setup file:

```ts
import '@tevm/test-matchers'
```

Then register that setup file in `vitest.config.ts`:

```ts
import { defineConfig } from 'vitest/config'

export default defineConfig({
	test: {
		setupFiles: ['./vitest.setup.ts'],
	},
})
```

## Snapshot test node

`@tevm/test-node` records forked JSON-RPC responses next to a test, making
fork-based suites reproducible:

```ts
import { createTestSnapshotNode } from '@tevm/test-node'
import { http } from 'viem'

const node = createTestSnapshotNode({
	fork: { transport: http('https://mainnet.optimism.io')() },
})

await node.server.start()
// Run assertions against the node.
await node.server.stop()
```

## Documentation

The docs site is a [Vocs](https://vocs.dev) 2.x site in [`docs/`](./docs):

```sh
pnpm docs:dev
pnpm docs:build
```

## Development

For development, use Node.js 26.15.1 from `.nvmrc` and pnpm 12.30.1 from `package.json`. The supported Node.js range is `^26.15.1`.

```sh
pnpm install
pnpm lint
pnpm build
pnpm typecheck     # reads the types that build emits
pnpm test          # unit, property (fast-check), and integration suites
pnpm test:e2e      # imports the built dist packages like a consumer; run after build
pnpm test:fuzz     # stateful EVM snapshot/revert, RPC cache, evm_snapshot/evm_revert and matcher fuzzers + property specs
pnpm bench         # parity-gated, interleaved min/p50/p95/p99/IQR/CV/ops/s benchmarks (-- --smoke for CI)
pnpm bench:vitest  # vitest bench for matcher hot paths and transaction matchers
```

Formal verification and audits (Python 3; `z3` for SMT; `elan`/`lake` for Lean):

```sh
pnpm verify:safety            # SAFETY.md zero-drift audit + Lean proof hygiene
pnpm verify:smt               # SMT-LIB2 suite: source pins, generated proofs, Z3
pnpm verify:lean              # Lean 4.35.0 kernel proofs + reference oracle
pnpm test:fuzz:differential   # Lean oracle vs production TypeScript (after verify:lean and build)
```

`pnpm verify:safety` checks every Lean module recursively, excluding `.lake` and
the top-level audit and oracle in `TevmTestVerify`. For each new model, add its
repository-relative path and a nonempty list of source references to
`LEAN_MODEL_SOURCES` in [the SMT suite](verify/smt/run_smt_suite.py). A path in
a comment or another mapping does not count.

See [`AGENTS.md`](./AGENTS.md) for maintainer invariants, snapshot fidelity rules, and `jj` workflow conventions.

## Verification, testing, safety audit and benchmarks

Every number below was produced by the listed command on Node 26.5.0, Lean 4.35.0 and Z3 4.8.12 in a 4-vCPU Linux container. The commands are deterministic (fixed seeds) except for benchmark timings.

| Layer | What it establishes | Result | Command |
| --- | --- | --- | --- |
| Lean 4 proofs ([`verify/lean`](./verify/lean)) | `toEqualHex` passes exactly when two nonempty hex strings are numerically equal; checkpoint/revert and `evm_snapshot`/`evm_revert` restore state exactly and snapshot ids are single use; a cache hit never reaches upstream and replay is deterministic; labeled cache keys are injective | 7 modules, 73 theorems, 25 non-vacuity examples, 42 theorems axiom-audited, 0 `sorry`, 0 warnings | `pnpm verify:lean` |
| SMT-LIB2 proofs ([`verify/smt`](./verify/smt)) | Case folding, sort order and size arithmetic of hex strings; matcher symmetry; the static block tag gate and canonical hash keys; cache hit/miss/write-once transitions; snapshot id freshness | 19 `unsat` theorems + 2 `sat` witnesses + 17 vacuity checks = 38/38 queries | `pnpm verify:smt` |
| Source pins ([`model_pins.json`](./verify/smt/model_pins.json)) | An edit to a modeled function, or a bump of a modeled dependency, fails CI until the model is re-reviewed | 22 pins (18 TypeScript spans, 4 dependency versions); self-test proves the guards fail closed | `python3 verify/smt/run_smt_suite.py --self-test` |
| Differential fuzz | The Lean definitions, run as an oracle, agree with the production TypeScript | 4,700 vectors (4,000 hex, 400 journal, 100 snapshot, 200 cache), 19,522 comparisons, 0 mismatches | `pnpm test:fuzz:differential` |
| Stateful fuzz | State manager, RPC snapshot cache, `evm_snapshot`/`evm_revert`, adversarial matcher inputs against reference models | 200 + 150 + 400 + 600 operations, 9,708 assertions | `node scripts/fuzz.mjs` |
| Property specs | Matcher laws (fast-check) and cache-key laws (seeded) | 16 + 7 properties | `pnpm test:fuzz` |
| Unit and integration tests | Package behavior, including a regression test for each defect in [`SAFETY.md`](./SAFETY.md) | 610 passed | `pnpm test` |
| Built-package tests | Consumers can import and use the published `dist/` | 21 passed | `pnpm test:e2e` |
| Safety audit ([`SAFETY.md`](./SAFETY.md)) | Every filesystem, serialization, environment, error-boundary, network/RPC, state-mutation and type-escape operation is registered with evidence | 53 entries, 127 operations, 39 of 72 production files, 0 drift | `pnpm verify:safety` |
| Uphill metrics ([`.agents/uphill`](./.agents/uphill)) | Continuous scores with a committed baseline | Verification 96, Safety 86, Tests 76, Footprint 100, Documentation 100 | `bunx uphill` |

Benchmarks (`pnpm bench`: 8 warmup rounds, 40 measured rounds, interleaved, microseconds per operation). The run printed these numbers only after its parity gate passed: 19,000 oracle checks, 0 violations.

| Benchmark | cold | min | p50 | p95 | p99 | IQR | ops/s |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `toBeAddress` (strict) | 37.27 | 0.176 | 0.186 | 0.250 | 0.877 | 0.026 | 5,362,060 |
| `toEqualAddress` | 65.87 | 1.354 | 1.431 | 1.615 | 1.850 | 0.107 | 698,570 |
| `toBeHex` (size 32) | 38.46 | 0.040 | 0.046 | 0.106 | 0.279 | 0.015 | 21,621,622 |
| `toEqualHex` (normalized) | 99.65 | 0.559 | 0.600 | 0.676 | 0.705 | 0.047 | 1,666,499 |
| `deepEqual` (nested + BigInt) | 56.39 | 0.146 | 0.162 | 0.206 | 0.423 | 0.014 | 6,186,989 |
| snapshot transport cache hit | 50.95 | 0.443 | 0.504 | 0.721 | 1.097 | 0.049 | 1,984,915 |
| state manager checkpoint + revert | 98.47 | 1.811 | 6.590 | 15.731 | 33.294 | 3.802 | 151,745 |

`cold` is the first call in the process. Timings vary by machine; rerun `pnpm bench` for yours.

`@tevm/test-matchers` and `@tevm/test-node` are ESM-only in practice: they import
Vitest, which has no loadable CommonJS entry.

Releases are managed with Changesets and published from GitHub Actions with npm
provenance once npm trusted publishing is configured for `evmts/tevm-test` and
`release.yml`.

## License

[MIT](./LICENSE)

## Tested behavior

Use safe integers for `--trials` and `--snapshot-steps`. A count of `9007199254740993` fails validation. Seeds must be unsigned 32-bit integers. Both `--seed 0` and `--seed 0xffffffff` are valid.

The [fuzz option tests](scripts/fuzz-options.test.mjs) check that `--seed 0x2a` means 42. Repeating `--trials 10 --trials 99` selects 10. Omitting the flag uses the default, while supplying it without a valid count raises an error.

Run from the repository root.

```sh
node --test --test-concurrency=1 scripts/fuzz-options.test.mjs
```

If you change a linked test, update this guide in the same change. [How Smithers checks changes](https://github.com/smithersai/action/blob/201f5da6e2334d60b13ad220f33c391a5403cbab/docs/impact.md)
