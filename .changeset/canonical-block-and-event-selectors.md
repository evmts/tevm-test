---
"@tevm/test-node": patch
"@tevm/test-matchers": patch
---

Record block hash reads with `requireCanonical: true` separately. Re-record those reads to populate the new keys. Ordinary hash reads keep their existing keys.

An empty hex selector (`0x`) no longer matches every emitted event.
