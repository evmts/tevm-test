---
"@tevm/test-matchers": patch
---

Report a zero balance change for an account touched by a transaction when its ETH balance stays the same. Previously, `toChangeBalance` and `toChangeBalances` could report a loss of the entire balance.

Match event arguments in declaration order even when two events share a selector but index different arguments, as with ERC-20 and ERC-721 transfers.
