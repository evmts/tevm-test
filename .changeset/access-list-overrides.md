---
"@tevm/test-node": patch
---

Include state overrides in `eth_createAccessList` snapshot keys. Re-record this method once before offline replay, since old keys cannot distinguish calls with different overrides. Install `@tevm/common` alongside the public types that reference it.
