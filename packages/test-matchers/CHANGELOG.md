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

- [#13](https://github.com/evmts/tevm-test/pull/13) [`dd547c8`](https://github.com/evmts/tevm-test/commit/dd547c8498436dbdb4b7556f3124eb81391406d9) Thanks [@roninjin10](https://github.com/roninjin10)! - Report a mined transaction as reverted whenever its receipt says so. `toBeReverted` used to re-run the transaction on the latest state and trust that result, so `not.toBeReverted()` passed for a transaction that had reverted if the state had changed since or it had run out of gas.

- [#5](https://github.com/evmts/tevm-test/pull/5) [`551bd5e`](https://github.com/evmts/tevm-test/commit/551bd5ed59be2e55b73de2932ea999486453a5a1) Thanks [@roninjin10](https://github.com/roninjin10)! - Compare traced token balances numerically so that quantities with an odd number of hex digits and padded storage words represent the same balance.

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
