---
"@tevm/test-node": patch
---

A snapshot removed by fixture cleanup immediately before a read now behaves like any other absent file. Other read failures still reject the save and preserve pending edits.
