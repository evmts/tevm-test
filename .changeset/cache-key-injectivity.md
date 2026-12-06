---
"@tevm/test-node": patch
"@tevm/test-matchers": patch
---

Fix cache-key collisions and snapshot-file handling in `@tevm/test-node`, and surface tracer errors in the `@tevm/test-matchers` balance matchers.

- `eth_estimateUserOperationGas` cache keys now label every user-operation field. Two user operations that carried the same value in different optional fields (for example `factory` and `paymaster`) no longer share a key. Recorded snapshots for this method are re-recorded on the next run.
- Transaction cache keys include `input`, the execution-client alias of `data`.
- `eth_estimateGas` cache keys include positional params after the state override (block overrides).
- String topics in `eth_getLogs` filters are lower-cased, so the same filter in another case hits the cache.
- A snapshot file that is not a JSON object is rejected with a descriptive error.
- A failed snapshot write removes its temp file.
- `toChangeBalance`, `toChangeBalances`, `toChangeTokenBalance` and `toChangeTokenBalances` rethrow a failed prestate trace instead of failing with a `TypeError`.
