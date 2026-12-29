# @tevm/test-node

A utility package for testing applications with Tevm. It provides a simple way to spin up a local, forked Tevm instance with built-in JSON-RPC snapshotting for fast, reliable, and deterministic tests.

## Features

- **Auto-managed Test Server**: Zero-config test server that automatically starts/stops per test file
- **JSON-RPC Snapshotting**: Automatically caches JSON-RPC requests to disk. Subsequent test runs are served from the cache, making them orders of magnitude faster and immune to network flakiness
- **Forking Support**: Test against a fork of any EVM-compatible network
- **Seamless Vitest Integration**: Designed to work perfectly with Vitest's lifecycle hooks
- **Automatic Snapshot Placement**: Snapshots stored in `__rpc_snapshots__/<testFileName>.snap.json` next to test files

## Installation

```bash
pnpm add -D @tevm/test-node vitest
npm install -D @tevm/test-node vitest
```

## Quick Start

```typescript
import { createTestSnapshotClient } from '@tevm/test-node'
import { http } from 'viem'

const client = createTestSnapshotClient({
  fork: {
    transport: http('https://mainnet.optimism.io')
  }
})

// Use in tests
await client.getBlock({ blockNumber: 123456n })
// Snapshots automatically saved to __rpc_snapshots__/yourTest.spec.ts.snap.json
```

### With Viem Client

```typescript
import { createTestSnapshotTransport } from '@tevm/test-node'
import { createTevmTransport } from '@tevm/memory-client'
import { createClient, http } from 'viem'
import { mainnet } from 'viem/chains'

const cachedTransport = createTestSnapshotTransport({
  transport: http('https://mainnet.optimism.io')
})

const client = createClient({
  chain: mainnet,
  transport: createTevmTransport({
		fork: { transport: cachedTransport },
	})
})

await client.getBlock({ blockNumber: 123456n })
// Snapshots cached automatically
```

### As Standalone Server

```typescript
import { createTestSnapshotClient } from '@tevm/test-node'
import { createClient, http } from 'viem'

const client = createTestSnapshotClient({
  fork: { transport: http('https://mainnet.optimism.io') }
})

// Start HTTP server
await client.server.start()
console.log(client.server.rpcUrl)  // http://localhost:<port> (assigned at start)

// Connect other clients to the server (these will hit the server directly and not be cached)
const otherClient = createClient({
  transport: http(client.server.rpcUrl)
})

await client.server.stop()
```

## API Reference

### `createTestSnapshotClient(options)`

Creates a memory client with automatic RPC response snapshotting.

**Options:**
- `fork.transport` (required): Viem transport to fork from
- `fork.blockTag?`: Block number to fork from
- `common?`: Chain configuration
- `test.resolveSnapshotPath?`: How to resolve snapshot paths (default: `'vitest'`)
  - `'vitest'`: Automatic resolution using vitest context (places in `__rpc_snapshots__/` subdirectory)
  - `() => string`: Custom function returning full absolute path to snapshot file
- `test.autosave?`: When to save snapshots (default: `'onRequest'`)
  - `'onRequest'`: Save after each cached request
  - `'onStop'`: Save when stopping the server
  - `'onSave'`: Save only when manually calling `saveSnapshots()`

**Returns:**
- All `MemoryClient` properties
- `server.http`: HTTP server instance
- `server.rpcUrl`: URL of running server
- `server.start()`: Start the server
- `server.stop()`: Stop the server (auto-saves if autosave is `'onStop'`)
- `saveSnapshots()`: Manually save snapshots

**Example:**
```typescript
const client = createTestSnapshotClient({
  fork: {
    transport: http('https://mainnet.optimism.io'),
    blockTag: 123456n
  }
})

await client.server.start()
const block = await client.getBlock({ blockNumber: 123456n })
await client.server.stop()
```

### `createTestSnapshotNode(options)`

Creates a Tevm node with automatic RPC response snapshotting.

**Options:**
- Same as `createTestSnapshotClient`, but accepts `TevmNodeOptions`

**Returns:**
- All `TevmNode` properties
- `server`: Server instance (same as `createTestSnapshotClient`)
- `saveSnapshots()`: Manually save snapshots

**Example:**
```typescript
import { blockNumberProcedure } from '@tevm/actions'

const node = createTestSnapshotNode({
  fork: { transport: http('https://mainnet.optimism.io') }
})

const result = await blockNumberProcedure(node)({
  jsonrpc: '2.0',
  method: 'eth_blockNumber',
  id: 1,
  params: []
})
```

### `createTestSnapshotTransport(options)`

Creates a transport with automatic RPC response snapshotting.

**Options:**
- `transport` (required): Viem transport to wrap
- `test.autosave?`: When to save snapshots (default: `'onRequest'`)

**Returns:**
- `request`: EIP-1193 request function
- `server`: Server instance (same as `createTestSnapshotClient`)
- `saveSnapshots()`: Manually save snapshots

**Example:**
```typescript
const transport = createTestSnapshotTransport({
  transport: http('https://mainnet.optimism.io')
})

const result = await transport.request({
  method: 'eth_getBlockByNumber',
  params: ['0x123', false]
})
```

### `loadFixture(client, fixture)`

Runs a setup function once, then restores the chain to the state it left on every later call.

**Parameters:**
- `client`: A Tevm client or node, or any client that supports `evm_snapshot` and `evm_revert`
- `fixture`: A named async function declared outside the tests. It receives `client`

**Returns:**
- The value returned by the first run of the fixture

**Example:**
```typescript
import { createMemoryClient } from '@tevm/memory-client'
import { loadFixture } from '@tevm/test-node'
import { SimpleContract } from '@tevm/test-utils'

const client = createMemoryClient()

const deployContract = async () => {
  const { createdAddress } = await client.tevmDeploy({ ...SimpleContract.deploy(420n), addToBlockchain: true })
  return SimpleContract.withAddress(createdAddress!)
}

it('starts from the deployed state', async () => {
  const contract = await loadFixture(client, deployContract)
})
```

## Autosave Modes

### `'onRequest'` (default)
Saves snapshots immediately after each cached request. Provides real-time persistence.

```typescript
const client = createTestSnapshotClient({
  fork: { transport: http('https://mainnet.optimism.io') },
  test: { autosave: 'onRequest' } // default, can be omitted
})
```

### `'onStop'`
Call `await client.server.stop()` to drain active HTTP requests and save the final snapshot. This saves even if you never started the server. A failed write rejects the promise after the server closes.

```typescript
const client = createTestSnapshotClient({
  fork: { transport: http('https://mainnet.optimism.io') },
  test: { autosave: 'onStop' }
})

// No snapshots saved during these calls
await client.getBlock({ blockNumber: 1n })
await client.getBlock({ blockNumber: 2n })

// All snapshots saved here
await client.server.stop()
```

### `'onSave'`
No automatic saving. Complete manual control via `saveSnapshots()`.

```typescript
const client = createTestSnapshotClient({
  fork: { transport: http('https://mainnet.optimism.io') },
  test: { autosave: 'onSave' }
})

await client.getBlock({ blockNumber: 1n })
await client.server.stop() // Does not save

// Manually trigger save
await client.saveSnapshots() // Now saved
```

## Snapshot Location

Snapshots are automatically placed in a `__rpc_snapshots__` subdirectory next to your test file:

```
src/
├── myTest.spec.ts
└── __rpc_snapshots__/
    └── myTest.spec.ts.snap.json
```

No configuration needed - snapshot paths are resolved automatically using Vitest's test context.

When upgrading, record `eth_createAccessList` requests once with the upstream available before running offline. Older recordings cannot distinguish state overrides. The new keys keep each override separate, including calls without overrides.

## Examples

### Global Setup

```typescript
// vitest.setup.ts
import { createTestSnapshotClient } from '@tevm/test-node'
import { http } from 'viem'
import { afterAll, beforeAll } from 'vitest'

export const client = createTestSnapshotClient({
  fork: {
    transport: http('https://mainnet.optimism.io'),
    blockTag: 123456n
  }
})

beforeAll(() => client.server.start())
afterAll(() => client.server.stop())
```

```typescript
// myTest.spec.ts
import { client } from './vitest.setup'

it('fetches block', async () => {
  const block = await client.getBlock({ blockNumber: 123456n })
  expect(block.number).toBe(123456n)
})
```

### Per-Test Client

```typescript
import { createTestSnapshotClient } from '@tevm/test-node'
import { http } from 'viem'

it('works with local client', async () => {
  const client = createTestSnapshotClient({
    fork: { transport: http('https://mainnet.optimism.io') }
  })

  const block = await client.getBlock({ blockNumber: 1n })
  expect(block.number).toBe(1n)
})
```

### Using with Viem Client

```typescript
import { createMemoryClient } from '@tevm/memory-client'
import { createTestSnapshotTransport } from '@tevm/test-node'
import { http } from 'viem'

const transport = createTestSnapshotTransport({
  transport: http('https://mainnet.optimism.io')
})

const client = createMemoryClient({
  fork: { transport }
})

const block = await client.getBlock({ blockNumber: 1n })
```

### Custom Snapshot Path

```typescript
import { createTestSnapshotClient } from '@tevm/test-node'
import { http } from 'viem'
import path from 'node:path'

const client = createTestSnapshotClient({
  fork: { transport: http('https://mainnet.optimism.io') },
  test: {
    resolveSnapshotPath: () => path.join(process.cwd(), 'custom-snapshots', 'my-test.snap.json')
  }
})

// Snapshots saved to custom-snapshots/my-test.snap.json
```
### Polling for receipts

A pending `eth_getTransactionReceipt` or `eth_getUserOperationReceipt` can return
`null`. The transport asks upstream again on the next poll, including when an
older file contains a pending receipt. Once a receipt arrives, it can replay
offline. Stable null results for other cacheable methods still replay.

### Replaying specific blocks and transactions

`eth_getLogs` can replay a filter with a single `blockHash`. Omit `fromBlock` and `toBlock` when using a hash. The cache keeps different hashes, addresses and topic filters separate.

When upgrading a suite that used empty transaction access lists, remove the affected recordings and record them again before running offline. Older snapshots could reuse the same entry for a missing access list and `accessList: []`. User-operation authorization `v` now accepts bigint values, including `0n`, and records them as hex quantities.

### Sharing a snapshot file

Transports using one loaded copy of `@tevm/test-node` can save to the same path.
Saves merge only edited entries, in save-call order. When two writers edit the same
key, the later save wins. Reopen a transport to read another writer's changes.
A failed save rejects and its changes are retried on the next save.

Use separate files for separate processes, worker threads, or isolated test modules.
Atomic file replacement prevents partial reads but does not coordinate those writers.
