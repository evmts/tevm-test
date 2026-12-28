---
"@tevm/test-matchers": patch
---

Fix matchers that gave a wrong answer:

- `withErrorArgs` fails when an argument is missing, as documented. Use `withErrorNamedArgs` to check only some arguments.
- `withEventArgs()` and `withEventNamedArgs({})` match an event without inputs instead of throwing a `TypeError`.
- Revert matchers accept a revert error without usable data instead of throwing a `TypeError`.
- The message of a failed `.not.toBeHex()` no longer says "not to be not a valid hex string".
