---
"@tevm/test-matchers": patch
---

Fix wrong results in two matchers.

- `toChangeBalance` and `toChangeBalances` report `0` for an account that the transaction touched without changing its ETH balance. They reported a loss of the whole balance.
- `withEventArgs` compares arguments in ABI order when an indexed parameter follows an unindexed one, and accepts events without parameters.
