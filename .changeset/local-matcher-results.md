---
"@tevm/test-matchers": patch
---

Use the original TEVM node when tracing a memory client or reading its state. A failed account lookup now throws even under negation. Transaction validation and provider failures preserve the original cause instead of being formatted as execution reverts. Custom error matchers compare all four selector bytes regardless of hex case and read argument names from the supplied ABI.
