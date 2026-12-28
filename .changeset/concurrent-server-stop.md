---
"@tevm/test-node": patch
---

Overlapping `server.stop()` calls share one close instead of rejecting with `ERR_SERVER_NOT_RUNNING`.
