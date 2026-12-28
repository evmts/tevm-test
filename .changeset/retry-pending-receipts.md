---
"@tevm/test-node": patch
---

Retry pending transaction and user operation receipts until the provider returns a receipt. Old null entries no longer freeze polling. Other cacheable null results still replay offline.
