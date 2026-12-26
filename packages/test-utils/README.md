# @tevm/test-utils

Precompiled contract fixtures and RPC transports for TEVM tests. The fixtures
include their ABI and bytecode, so tests can deploy them without a Solidity compiler.

## Try a fixture

Use Node.js `^24.24.0 || ^26.15.1` and the viem peer dependency. This example
also needs a memory client. Follow the [workspace setup](https://test.tevm.sh/getting-started)
for compatible TEVM dependency overrides.

```sh
pnpm add -D @tevm/test-utils@1.0.0-rc.151 viem@^2.58.14 @tevm/memory-client@1.0.0-rc.151
```

Save this as `fixture.mjs` and run `node fixture.mjs`. It deploys a counter
in memory, reads the constructor value and then commits a write. No RPC
endpoint is required.

```js
import assert from 'node:assert/strict'
import { createMemoryClient } from '@tevm/memory-client'
import { SimpleContract } from '@tevm/test-utils'

const client = createMemoryClient()
const { createdAddress } = await client.tevmDeploy({
	...SimpleContract.deploy(7n),
	addToBlockchain: true,
})
assert.ok(createdAddress)
const counter = SimpleContract.withAddress(createdAddress)
assert.equal((await client.tevmContract(counter.read.get())).data, 7n)

await client.tevmContract({ ...counter.write.set(42n), addToBlockchain: true })
assert.equal((await client.tevmContract(counter.read.get())).data, 42n)
console.log('Counter changed from 7 to 42')
```

For other cases, import `ErrorContract` for reverts, `TestERC20` or `TestERC721`
for tokens, and `BlockReader` for block context. The package also exports
`AdvancedContract` and `MUDTestSystem`.

## RPC configuration in this checkout

The package reads `TEVM_RPC_URLS_MAINNET` and `TEVM_RPC_URLS_OPTIMISM` on import.
Warnings about missing URLs are expected for the local example. To use
`transports.mainnet` or `transports.optimism`, set the corresponding variable
to a comma-separated list of endpoints before starting Node. A transport
with an empty list has no endpoint to serve a request.

This checkout also exports `normalizeRpcUrl` to update legacy Alchemy hostnames.
The `1.0.0-rc.151` release used above lacks that export. `getAlchemyUrl` accepts a
network and an optional key, defaulting to Optimism and `TEVM_TEST_ALCHEMY_KEY`.
Without a key it warns and uses a shared, throttled fallback.
