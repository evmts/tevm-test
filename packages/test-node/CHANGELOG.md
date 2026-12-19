# @tevm/test-node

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
