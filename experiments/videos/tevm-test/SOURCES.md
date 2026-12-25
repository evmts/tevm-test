# Sources

Everything was read on 25 December 2026 (UTC). Repository facts are from `evmts/tevm-test` at
`d66ff5dbbb1fb6208fecac83239ecde7b9816fdf`, the head of `main` that day.

| Claim | Primary source |
| --- | --- |
| Three packages and what they do | `README.md` |
| Unit-test and fork-test workflows | `docs/src/pages/guides/events.mdx`, `docs/src/pages/guides/snapshot-testing.mdx` |
| Versions, tags, publish dates, source repository of the last release | `https://registry.npmjs.org/@tevm%2ftest-matchers`, `...%2ftest-node`, `...%2ftest-utils`; stored in `evidence/npm_snapshot.json` |
| Weekly downloads and dependents, for these packages and the alternatives | `https://registry.npmjs.org/-/v1/search?text=<name>`; stored in `evidence/npm_snapshot.json` |
| `main` last moved on 19 December 2026 | file times in the GitHub source archive of the pinned commit |
| Source version 1.0.0 | `packages/*/package.json` |
| Release branch at 1.0.1 for two packages | `packages/*/package.json` on `changeset-release/main` at `9daa2f660d8c994ef9e3d74b2178741818e2e0ef` |
| Tutorial result, pass and fail | `demo/tutorial.spec.ts`, run at the pinned commit; `evidence/tutorial_pass.txt`, `evidence/tutorial_fail.txt` |
| Request path, cache key, method counts, upstream call counts | `demo/trace.spec.ts`, run at the pinned commit; `evidence/trace.json` |
| On-screen project code (MIT) | paths and line numbers in `excerpts.py` |
| Guide and code disagree on `eth_call` | `docs/src/pages/guides/snapshot-testing.mdx:106`, `packages/test-node/src/internal/isCachedJsonRpcMethod.ts:74` |

## Unavailable

GitHub's web pages and API refused this repository from the build sandbox, and `api.npmjs.org` was
blocked. So there are no figures for stars, forks, issues, contributors, pull request status or download
history. Named users and documentation traffic were not found in the sources that were reachable. The
state video labels all of these as unavailable and makes no growth claim.

npm downloads count installs, including automated ones. They do not measure people. The trace uses the
project's own mock upstream, so its call counts are real but it says nothing about network latency.
