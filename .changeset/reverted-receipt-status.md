---
"@tevm/test-matchers": patch
---

Report a mined transaction as reverted whenever its receipt says so. `toBeReverted` used to re-run the transaction on the latest state and trust that result, so `not.toBeReverted()` passed for a transaction that had reverted if the state had changed since or it had run out of gas.
