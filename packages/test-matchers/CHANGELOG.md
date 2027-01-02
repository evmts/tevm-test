# @tevm/test-matchers

## 1.0.1

### Patch Changes

- [`8eebe1c`](https://github.com/evmts/tevm-test/commit/8eebe1cf083a7e440372959b00ff46c50f825fa5) Thanks [@roninjin10](https://github.com/roninjin10)! - Fix cache-key collisions and snapshot-file handling in `@tevm/test-node`, and surface tracer errors in the `@tevm/test-matchers` balance matchers.
  
  - `eth_estimateUserOperationGas` cache keys now label every user-operation field. Two user operations that carried the same value in different optional fields (for example `factory` and `paymaster`) no longer share a key. Recorded snapshots for this method are re-recorded on the next run.
  - Transaction cache keys include `input`, the execution-client alias of `data`.
  - `eth_estimateGas` cache keys include positional params after the state override (block overrides).
  - String topics in `eth_getLogs` filters are lower-cased, so the same filter in another case hits the cache.
  - A snapshot file that is not a JSON object is rejected with a descriptive error.
  - A failed snapshot write removes its temp file.
  - `toChangeBalance`, `toChangeBalances`, `toChangeTokenBalance` and `toChangeTokenBalances` rethrow a failed prestate trace instead of failing with a `TypeError`.

- [`2a24c7b`](https://github.com/evmts/tevm-test/commit/2a24c7bfacd1c8e51e722bc08f39f161e4f144fa) Thanks [@roninjin10](https://github.com/roninjin10)! - Record block hash reads with `requireCanonical: true` separately. Re-record those reads to populate the new keys. Ordinary hash reads keep their existing keys.
  
  An empty hex selector (`0x`) no longer matches every emitted event.

- [`59e7ea5`](https://github.com/evmts/tevm-test/commit/59e7ea59e59451db3348fdd0ee16bab4907af274) Thanks [@roninjin10](https://github.com/roninjin10)! - Use the original TEVM node when tracing a memory client or reading its state. A failed account lookup now throws even under negation. Transaction validation and provider failures preserve the original cause instead of being formatted as execution reverts. Custom error matchers compare all four selector bytes regardless of hex case and read argument names from the supplied ABI.

- [#14](https://github.com/evmts/tevm-test/pull/14) [`f802afe`](https://github.com/evmts/tevm-test/commit/f802afe362b6c885e533b2004586a4e226b532d1) Thanks [@roninjin10](https://github.com/roninjin10)! - Report a zero balance change for an account touched by a transaction when its ETH balance stays the same. Previously, `toChangeBalance` and `toChangeBalances` could report a loss of the entire balance.
  
  Match event arguments in declaration order even when two events share a selector but index different arguments, as with ERC-20 and ERC-721 transfers.

- [`adcd1fb`](https://github.com/evmts/tevm-test/commit/adcd1fb8313e050bf6e437238d446b3dc36052db) Thanks [@roninjin10](https://github.com/roninjin10)! - Keep mined reverts when reason lookup fails, distinguish an explicit empty revert string from missing data, and report receipt lookup failures in both positive and negated assertions.

- [#13](https://github.com/evmts/tevm-test/pull/13) [`dd547c8`](https://github.com/evmts/tevm-test/commit/dd547c8498436dbdb4b7556f3124eb81391406d9) Thanks [@roninjin10](https://github.com/roninjin10)! - Report a mined transaction as reverted whenever its receipt says so. `toBeReverted` used to re-run the transaction on the latest state and trust that result, so `not.toBeReverted()` passed for a transaction that had reverted if the state had changed since or it had run out of gas.

- [#5](https://github.com/evmts/tevm-test/pull/5) [`551bd5e`](https://github.com/evmts/tevm-test/commit/551bd5ed59be2e55b73de2932ea999486453a5a1) Thanks [@roninjin10](https://github.com/roninjin10)! - Compare traced token balances numerically so that quantities with an odd number of hex digits and padded storage words represent the same balance.

- [`a16bdae`](https://github.com/evmts/tevm-test/commit/a16bdaec7767fe7f7c6384b42334e48bdffcb4e4) Thanks [@roninjin10](https://github.com/roninjin10)! - Keep the native balance unchanged for storage-only writes. Measure token changes from the asserted transaction, including transfers to new holders, without writing to the caller's node. Scope async negation to one matcher, recognize ABI names containing `function`, and support zero-argument custom errors.

## 1.0.0

### Patch Changes

- [`8f91c27`](https://github.com/evmts/tevm-test/commit/8f91c278725c2407185fb7c4d39465663572c72b) Thanks [@roninjin10](https://github.com/roninjin10)! - Correct and expand JSDoc: `toBeInitializedAccount` documents that it asserts the account exists in state (not that it has code), `toHaveState` documents `deployedBytecode` rather than a nonexistent `code` field and its strict-equality comparison, and `getAlchemyUrl` and `transports` gain full docs with examples.

- [#2](https://github.com/evmts/tevm-test/pull/2) [`1cfa328`](https://github.com/evmts/tevm-test/commit/1cfa3284fdffdde4a85e3e0892c2c2d1c7a2a616) Thanks [@roninjin10](https://github.com/roninjin10)! - `@tevm/test-matchers`: `toEmit` (and `.not.toEmit`) now fail with the transaction error when the received promise rejects instead of passing; chained matchers such as `withEventArgs` surface the earlier failure instead of a misleading "requires a contract" error. The package is no longer marked `sideEffects: false`, so bundlers keep `import '@tevm/test-matchers'`.

  `@tevm/test-utils`: `getAlchemyUrl('mainnet')` uses `eth-mainnet.g.alchemy.com` instead of the retired `alchemyapi.io` host. New `normalizeRpcUrl` rewrites retired hosts, and `transports` trims, filters, and normalizes `TEVM_RPC_URLS_*` entries.

- [`b5bd8e4`](https://github.com/evmts/tevm-test/commit/b5bd8e477b5668616a7e3c0f2bc984302f639781) Thanks [@roninjin10](https://github.com/roninjin10)! - Publish the TEVM test libraries from their standalone repository.

## 1.0.0-rc.151

### Patch Changes

- 2d9d44b: bumping potentially one last time before release
- 725f0ae: Bug fixes to lots of packages done with ai and no changeset
- Updated dependencies [2d9d44b]
- Updated dependencies [725f0ae]
  - @tevm/actions@1.0.0-rc.151
  - @tevm/utils@1.0.0-rc.151
  - @tevm/node@1.0.0-rc.151
  - @tevm/contract@1.0.0-rc.151
  - @tevm/errors@1.0.0-rc.151

## 1.0.0-next.149

### Patch Changes

- f9977b5: Extend test-matchers, add test-node package & improve 4byte tracer
- Updated dependencies [f9977b5]
  - @tevm/contract@1.0.0-next.149
  - @tevm/actions@1.0.0-next.149

## 1.0.0-next.148

### Patch Changes

- c337f69: Internal release
- Updated dependencies [826c7fa]
- Updated dependencies [9e0e1cd]
- Updated dependencies [c337f69]
- Updated dependencies [05fa934]
  - @tevm/actions@1.0.0-next.148
  - @tevm/errors@1.0.0-next.148
  - @tevm/utils@1.0.0-next.148
