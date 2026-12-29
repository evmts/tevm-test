# @tevm/test-matchers

Custom Vitest matchers for Tevm and EVM-related testing in TypeScript.

## Installation

Use Node.js `^24.24.0 || ^26.15.1`. For the published release candidate,
apply the [Tevm dependency overrides](https://test.tevm.sh/getting-started)
before installing Vitest, the matchers and their peers.

```sh
pnpm add -D vitest@4.1.12 @tevm/test-matchers@1.0.0-rc.151 tevm@1.0.0-rc.151 viem@^2.58.14
```

## Complete example

Install the memory client, token fixture and funding helpers for this example.

```sh
pnpm add -D @tevm/memory-client@1.0.0-rc.151 @tevm/test-utils@1.0.0-rc.151 @tevm/actions@1.0.0-rc.151 @tevm/utils@1.0.0-rc.151
```

Save this as `transfer.spec.ts` and run `pnpm exec vitest run transfer.spec.ts`.
Each test deploys a fresh ERC-20 in memory. The first funds the sender with
5,000 base units. The second checks the token's error when the sender owns
none. Both tests run without a fork or RPC endpoint. The fixture package may
warn that `TEVM_RPC_URLS_MAINNET` and `TEVM_RPC_URLS_OPTIMISM` are unset.
You can leave them unset for these tests.

```ts
import '@tevm/test-matchers'
import { dealHandler } from '@tevm/actions'
import { createMemoryClient } from '@tevm/memory-client'
import { TestERC20 } from '@tevm/test-utils'
import { PREFUNDED_ACCOUNTS } from '@tevm/utils'
import { assert, expect, it } from 'vitest'

const sender = PREFUNDED_ACCOUNTS[1].address
const recipient = PREFUNDED_ACCOUNTS[2].address

async function deployToken() {
	const client = createMemoryClient()
	const { createdAddress } = await client.tevmDeploy({
		...TestERC20.deploy('Example', 'EX'),
		addToBlockchain: true,
	})
	assert(createdAddress, 'token deployment failed')
	return { client, token: TestERC20.withAddress(createdAddress) }
}

it('transfers 1,000 units and emits Transfer', async () => {
	const { client, token } = await deployToken()
	await dealHandler(client.transport.tevm)({ erc20: token.address, account: sender, amount: 5_000n })

	const { txHash } = await client.tevmContract({
		...token.write.transfer(recipient, 1_000n),
		from: sender,
		addToBlockchain: true,
	})
	assert(txHash, 'missing transaction hash')
	expect(txHash).toBeHex({ size: 32 })
	const receipt = await client.getTransactionReceipt({ hash: txHash })
	await expect(receipt)
		.toEmit(token, 'Transfer')
		.withEventNamedArgs({ from: sender, to: recipient, value: 1_000n })
	expect((await client.tevmContract(token.read.balanceOf(sender))).data).toBe(4_000n)
	expect((await client.tevmContract(token.read.balanceOf(recipient))).data).toBe(1_000n)
})

it('rejects a transfer from an empty account', async () => {
	const { client, token } = await deployToken()
	await expect(client.tevmContract({ ...token.write.transfer(recipient, 1n), from: sender }))
		.toBeRevertedWithError(client, token, 'ERC20InsufficientBalance')
		.withErrorNamedArgs({ balance: 0n, needed: 1n })
})
```

## Register matchers across the suite

The example imports `@tevm/test-matchers` directly. To register the matchers
for all tests, import it once in `vitest.setup.ts` and include that file in
your TypeScript project.

```ts
import '@tevm/test-matchers'
```

In `vitest.config.ts`, point Vitest at the setup file.

```ts
import { defineConfig } from 'vitest/config'

export default defineConfig({
	test: {
		setupFiles: ['./vitest.setup.ts'],
	},
})
```

## Available Matchers

### Basic Matchers

#### `toBeAddress(opts?)`
Validates Ethereum addresses. By default viem accepts lowercase addresses and checks mixed-case addresses against EIP-55.
```typescript
expect('0xa5cc3c03994DB5b0d9A5eEdD10CabaB0813678AC').toBeAddress() // checksummed
expect('0x742d35cc5db4c8e9f8d4dc1ef70c4c7c8e5b7a6b').toBeAddress({ strict: false }) // any case
```

#### `toBeHex(opts?)`
Validates hex strings with optional size verification.
```typescript
expect('0x1234abcd').toBeHex()
expect('0xa9059cbb').toBeHex({ size: 4 }) // function selector (4 bytes)
expect(txHash).toBeHex({ size: 32 }) // transaction hash (32 bytes)
```

#### `toEqualAddress(expected)`
Case-insensitive address comparison.
```typescript
expect('0xa5cc3c03994DB5b0d9A5eEdD10CabaB0813678AC').toEqualAddress('0xa5cc3c03994db5b0d9a5eedd10cabab0813678ac')
```

#### `toEqualHex(expected, opts?)`
Hex comparison with normalization by default (trims leading zeros).
```typescript
expect('0x000123').toEqualHex('0x123') // normalized (default)
expect('0x000123').toEqualHex('0x000123', { exact: true }) // exact match
```

### Balance Matchers

#### `toChangeBalance(client, account, expectedChange)`
Tests ETH balance changes for a single account. Use `toChangeBalances` for multiple accounts.
```typescript
await expect(txHash).toChangeBalance(client, '0x123...', 100n) // gained 100 wei
await expect(txHash).toChangeBalance(client, account, -50n) // lost 50 wei
```

#### `toChangeBalances(client, balanceChanges)`
Tests ETH balance changes for multiple accounts in a single transaction.
```typescript
await expect(txHash).toChangeBalances(client, [
  { account: sender, amount: -100n },   // sender loses 100
  { account: recipient, amount: 100n }, // recipient gains 100
])
```

#### `toChangeTokenBalance(client, token, account, expectedChange)`
Tests ERC20 token balance changes. Use `toChangeTokenBalances` for multiple accounts.

The matcher identifies a directly stored balance by probing candidate slots on copies of the node. It compares the values before and after the selected transaction, even if later transfers changed the balance. A missing initial slot counts as zero. Tokens that calculate balances from shares or multiple slots may require a custom assertion.

```typescript
await expect(txHash).toChangeTokenBalance(client, tokenAddress, '0x123...', 100n)
await expect(txHash).toChangeTokenBalance(client, tokenContract, account, -50n)
```

#### `toChangeTokenBalances(client, token, balanceChanges)`
Tests token balance changes for multiple accounts.
```typescript
await expect(txHash).toChangeTokenBalances(client, tokenAddress, [
  { account: sender, amount: -100n },
  { account: recipient, amount: 100n },
])
```

### Event Matchers

#### `toEmit(contract, eventName)`
Pass a receipt or a Tevm call result containing logs. If you have a mined transaction hash, fetch the receipt first.
```typescript
const receipt = await client.getTransactionReceipt({ hash: txHash })
await expect(receipt).toEmit(token, 'Transfer')
await expect(receipt).toEmit('Transfer(address,address,uint256)')
```

#### `withEventArgs(...args)` / `withEventNamedArgs(args)`
Chain with `toEmit` to test event arguments.
```typescript
// Positional arguments
await expect(receipt)
  .toEmit(token, 'Transfer')
  .withEventArgs(from, to, 100n)

// Named arguments (partial matching supported)
await expect(receipt)
  .toEmit(token, 'Transfer')
  .withEventNamedArgs({ value: 100n })
```

**Limitation**: Cannot use `.not` before `withEventArgs`/`withEventNamedArgs`.

### Error Matchers

#### `toBeReverted(client?)`
Tests if a transaction reverted for any reason. A reverted receipt is conclusive even when replay cannot recover the reason. If fetching the receipt itself fails, both positive and negated assertions report the lookup error.
```typescript
await expect(writeContract(client, contract.write.failingFunction()))
  .toBeReverted(client)
```

#### `toBeRevertedWithString(client, message)`
Tests for specific revert string messages. An empty string matches an explicit `Error("")`. Missing or undecodable replay data does not match an empty string.
```typescript
await expect(writeContract(client, contract.write.requirePositive(-1)))
  .toBeRevertedWithString(client, 'Amount must be positive')
```

#### `toBeRevertedWithError(client, contract, errorName)`
Tests for custom contract errors. Use `toBeRevertedWithString` for `revert()` messages.
```typescript
await expect(writeContract(client, contract.write.transfer(to, 1000n)))
  .toBeRevertedWithError(client, contract, 'InsufficientBalance')

// Alternative: use signature or selector
await expect(transaction)
  .toBeRevertedWithError(client, 'InsufficientBalance(uint256,uint256)')
  .toBeRevertedWithError(client, '0x356680b7') // error selector
```

#### `withErrorArgs(...args)` / `withErrorNamedArgs(args)`
Chain with `toBeRevertedWithError` to test error arguments.
```typescript
// Positional arguments
await expect(transaction)
  .toBeRevertedWithError(client, contract, 'InsufficientBalance')
  .withErrorArgs(50n, 1000n) // available: 50, required: 1000

// Named arguments (partial matching supported)
await expect(transaction)
  .toBeRevertedWithError(client, contract, 'InsufficientBalance')
  .withErrorNamedArgs({ required: 1000n })
```

**Limitation**: Cannot use `.not` before `withErrorArgs`/`withErrorNamedArgs`.

### Contract Call Matchers

#### `toCallContractFunction(client, contract, functionName)`
Tests if a transaction called a specific contract function.
```typescript
await expect(txHash)
  .toCallContractFunction(client, contract, 'transfer')

// Alternative: use function signature or selector
await expect(txHash)
  .toCallContractFunction(client, contract, 'transfer(address,uint256)')
await expect(txHash)
  .toCallContractFunction(client, contract, '0xa9059cbb')
```

#### `withFunctionArgs(...args)` / `withFunctionNamedArgs(args)`
Chain with `toCallContractFunction` to test function call arguments.
```typescript
// Positional arguments
await expect(txHash)
  .toCallContractFunction(client, contract, 'transfer')
  .withFunctionArgs(recipient, 100n)

// Named arguments (partial matching supported)
await expect(txHash)
  .toCallContractFunction(client, contract, 'transfer')
  .withFunctionNamedArgs({ to: recipient, value: 100n })
```

**Limitation**: Cannot use `.not` before `withFunctionArgs`/`withFunctionNamedArgs`.

### State Matchers

#### `toBeInitializedAccount(client)`
Tests if an account is initialized. Both externally owned accounts and contracts can pass.
```typescript
await expect('0xa5cc3c03994DB5b0d9A5eEdD10CabaB0813678AC')
  .toBeInitializedAccount(client)
```

#### `toHaveState(client, expectedState)`
Tests account state properties (balance, nonce, deployedBytecode, storage). Only the keys you provide are checked.
```typescript
import { toHex } from 'viem'

await expect('0xa5cc3c03994DB5b0d9A5eEdD10CabaB0813678AC')
  .toHaveState(client, {
    balance: 1000n,
    nonce: 5n,
    deployedBytecode: '0x6080...',
    storage: { [toHex(0, { size: 32 })]: toHex(1, { size: 1 }) }
  })
```

#### `toHaveStorageAt(client, expectedStorage)`
Tests contract storage values at specific slots. Slots and values are compared exactly, so write slots as 32-byte hex and values as the node stores them.
```typescript
import { toHex } from 'viem'

// Single slot
await expect(contractAddress)
  .toHaveStorageAt(client, { slot: toHex(0, { size: 32 }), value: toHex(1, { size: 1 }) })

// Multiple slots
await expect(contractAddress)
  .toHaveStorageAt(client, [
    { slot: toHex(0, { size: 32 }), value: toHex(1, { size: 1 }) },
    { slot: toHex(1, { size: 32 }), value: toHex(2, { size: 1 }) }
  ])
```

## Gotchas & Best Practices

1. **Balance Changes**: When testing multiple balance changes with `.not`, i.e. `not.toChangeBalances` or `not.toChangeTokenBalances`, the assertion will pass as long as at least one of the specified changes is not met.
2. **Event Testing**: Use `withEventNamedArgs` for partial matching when you only care about specific arguments.
3. **Error Testing**: Use `toBeRevertedWithString` for `revert("message")` or `require(false, "message")` and `toBeRevertedWithError` for custom errors.
4. **Address Comparison**: Use `toEqualAddress` for case-insensitive comparison, `toBeAddress` for validation.
5. **Hex Comparison**: Default behavior normalizes (trims leading zeros). Use `{ exact: true }` for strict comparison.
6. **Chainable Limitations**: Cannot use `.not` before `withEventArgs`, `withEventNamedArgs`, `withErrorArgs`, or `withErrorNamedArgs`.
