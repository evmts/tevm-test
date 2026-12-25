---
"@tevm/test-matchers": patch
---

Fix wrong results in the balance and event matchers.

- `toChangeTokenBalance` and `toChangeTokenBalances` report the received amount for an account that held no tokens before the transaction. They reported `0`. Tests that expect `0` for such a recipient must be updated.
- `toChangeBalance` and `toChangeBalances` report `0` for an account that the transaction touched without changing its ETH balance. They reported a loss of the whole balance.
- `withEventArgs` compares arguments in ABI order when an indexed parameter follows an unindexed one, and accepts events without parameters.
