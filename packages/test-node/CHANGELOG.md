# @tevm/test-node

## 1.1.0

### Minor Changes

- [#12](https://github.com/evmts/tevm-test/pull/12) [`9e92678`](https://github.com/evmts/tevm-test/commit/9e926786341e47936b8d47f6975e4ee70178c080) Thanks [@roninjin10](https://github.com/roninjin10)! - Add `loadFixture(client, fixture)`: run a setup function once, then restore the chain to the state it left before every test that loads it. It works with a memory client, a test snapshot client, a Tevm node, or any client that supports `evm_snapshot` and `evm_revert`, and it fails instead of continuing on leaked state when the snapshot no longer exists.

### Patch Changes

- [`e5e27c1`](https://github.com/evmts/tevm-test/commit/e5e27c154351e3985534e593a77fa79c1dc17908) Thanks [@roninjin10](https://github.com/roninjin10)! - Include state overrides in `eth_createAccessList` snapshot keys. Re-record this method once before offline replay, since old keys cannot distinguish calls with different overrides. Install `@tevm/common` alongside the public types that reference it.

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

- [`6b16a17`](https://github.com/evmts/tevm-test/commit/6b16a1757b0db5a452bc5bd7b513a12c06d90074) Thanks [@roninjin10](https://github.com/roninjin10)! - Independent snapshot transports in the same module now merge recordings when they save to a shared path. Failed saves retain pending edits for retry.

- [`f8d0458`](https://github.com/evmts/tevm-test/commit/f8d045853aebc8db9007d40d0d316ea4b2c1e2f9) Thanks [@roninjin10](https://github.com/roninjin10)! - Snapshot transports now call `request` on the original provider, preserving methods that read state through `this`. This works for provider objects and transport factories.

- [`c739ed6`](https://github.com/evmts/tevm-test/commit/c739ed66ed332a6e0eab01c7d6c0ab1e82984101) Thanks [@roninjin10](https://github.com/roninjin10)! - Retry pending transaction and user operation receipts until the provider returns a receipt. Old null entries no longer freeze polling. Other cacheable null results still replay offline.

- [`ca38987`](https://github.com/evmts/tevm-test/commit/ca3898783f56be799b52ea835a850c98ae8d9cde) Thanks [@roninjin10](https://github.com/roninjin10)! - A snapshot removed by fixture cleanup immediately before a read now behaves like any other absent file. Other read failures still reject the save and preserve pending edits.

## 1.0.0

### Patch Changes

- [`b5bd8e4`](https://github.com/evmts/tevm-test/commit/b5bd8e477b5668616a7e3c0f2bc984302f639781) Thanks [@roninjin10](https://github.com/roninjin10)! - Publish the TEVM test libraries from their standalone repository.

## 1.0.0-rc.151

### Patch Changes

- 2d9d44b: bumping potentially one last time before release
- 725f0ae: Bug fixes to lots of packages done with ai and no changeset
- Updated dependencies [2d9d44b]
- Updated dependencies [725f0ae]
  - @tevm/memory-client@1.0.0-rc.151
  - @tevm/actions@1.0.0-rc.151
  - @tevm/node@1.0.0-rc.151
  - @tevm/server@1.0.0-rc.151

## 1.0.0-next.150

### Patch Changes

- f1ecd2d: ### Summary

  Refactors the test-node snapshot system to use vitest-compatible snapshot paths and adds full support for bun test snapshots with improved configuration options.

  ### Changes

  #### Snapshot Path Structure

  - Moved snapshots from `.tevm/test-snapshots/<test-file>/snapshots.json` to `__rpc_snapshots__/<test-file>.snap.json`
  - Follows vitest snapshot naming conventions for better DX and consistency
  - Added biome ignore rule for `__rpc_snapshots__` directory

  #### Implementation

  - Removed `getCurrentTestFile` utility
  - Added dedicated snapshot path resolvers:
    - `resolveBunTestSnapshotPath` - resolves snapshot paths for bun test
    - `resolveVitestTestSnapshotPath` - resolves snapshot paths for vitest
  - Updated `SnapshotManager` to support new path resolution and configuration
  - Enhanced `TestOptions` type with granular snapshot configuration

  #### API Updates

  - `createTestSnapshotClient`, `createTestSnapshotNode`, and `createTestSnapshotTransport` now accept enhanced snapshot options
  - Updated all RPC tests to use new snapshot structure

  #### Documentation

  - Updated README with new snapshot configuration options
  - Regenerated TypeDoc documentation for all affected types and functions

## 1.0.0-next.149

### Patch Changes

- f9977b5: Extend test-matchers, add test-node package & improve 4byte tracer
- Updated dependencies [f9977b5]
  - @tevm/actions@1.0.0-next.149

## 1.0.0-next.148

### Patch Changes

- c337f69: Internal release
- Updated dependencies [c337f69]
  - @tevm/memory-client@1.0.0-next.148
  - @tevm/server@1.0.0-next.148
