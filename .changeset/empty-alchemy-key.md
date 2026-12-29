---
'@tevm/test-utils': patch
---

Treat an empty `TEVM_TEST_ALCHEMY_KEY` as unset, so `getAlchemyUrl` falls back to the shared key instead of returning a URL without one.
