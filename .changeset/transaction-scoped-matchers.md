---
"@tevm/test-matchers": patch
---

Keep the native balance unchanged for storage-only writes. Measure token changes from the asserted transaction, including transfers to new holders, without writing to the caller's node. Scope async negation to one matcher, recognize ABI names containing `function`, and support zero-argument custom errors.
