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
| [`@tevm/test-node`](./packages/test-node) | A TEVM test node and transport with deterministic JSON-RPC snapshots |
| [`@tevm/test-utils`](./packages/test-utils) | Reusable contracts, fixtures, transports, and testing helpers |

## Install

Install the packages you need with pnpm:

```sh
pnpm add -D @tevm/test-matchers @tevm/test-node @tevm/test-utils
```

The matcher and test-node packages use TEVM at runtime, so applications should
also install the core package:

```sh
pnpm add tevm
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

This repository requires Node 24 and pnpm 9.

```sh
pnpm install
pnpm lint
pnpm typecheck
pnpm build
pnpm test          # unit, property (fast-check), and integration suites
pnpm test:e2e      # imports the built dist packages like a consumer; run after build
pnpm test:fuzz     # 600-trial stateful EVM snapshot/revert + RPC cache + matcher edge-case fuzzer
pnpm bench         # reproducible warmup + p50/p95/p99/ops/s matcher & snapshot-node benchmarks (-- --smoke for CI)
pnpm bench:vitest  # vitest bench for matcher hot paths and transaction matchers
```

See [`AGENTS.md`](./AGENTS.md) for maintainer invariants, snapshot fidelity rules, and `jj` workflow conventions.

`@tevm/test-matchers` and `@tevm/test-node` are ESM-only in practice: they import
Vitest, which has no loadable CommonJS entry.

Releases are managed with Changesets and published from GitHub Actions with npm
provenance once npm trusted publishing is configured for `evmts/tevm-test` and
`release.yml`.

## License

[MIT](./LICENSE)
