---
"@tevm/test-node": minor
---

Add `loadFixture(client, fixture)`: run a setup function once, then restore the chain to the state it left before every test that loads it. It works with a memory client, a test snapshot client, a Tevm node, or any client that supports `evm_snapshot` and `evm_revert`, and it fails instead of continuing on leaked state when the snapshot no longer exists.
