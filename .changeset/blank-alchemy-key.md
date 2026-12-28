---
"@tevm/test-utils": patch
---

A blank `TEVM_TEST_ALCHEMY_KEY` counts as unset, so `getAlchemyUrl` falls back to the shared key and warns.
