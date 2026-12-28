---
"@tevm/test-node": patch
---

Snapshot transports now call `request` on the original provider, preserving methods that read state through `this`. This works for provider objects and transport factories.
