# Daily Repository Gardening — `evmts/tevm-test`

Act as the autonomous maintainer of `evmts/tevm-test` (`@tevm/test-matchers`, `@tevm/test-node`, `@tevm/test-utils`, docs at `https://test.tevm.sh`). Work end-to-end on a clean isolated `jj` checkout rooted at `main@origin`.

## Canonical Daily Gardening Checklist

1. **Remove Dead Code & Clean Up Loose Ends**
   - Audit `packages/test-matchers`, `packages/test-node`, `packages/test-utils`, `docs/`, and `patches/` for unused config relics (`.depcheckrc`, `.review-slices/`) and Biome lint issues (`pnpm lint`).

2. **Handle Unblocked Open Issues & PRs**
   - Triage open PRs and issues (`gh pr list`, `gh issue list`).
   - **HUMAN RELEASE GATE:** `@tevm/test-matchers`, `@tevm/test-node`, and `@tevm/test-utils` are bumped to `1.0.0` on `main`, awaiting human-only 2FA npm Trusted Publishing setup on npmjs.com linking each package to `evmts/tevm-test` + `release.yml`.

3. **Strictly Verify Docs, README, TypeDoc & Vocs Site Links**
   - Verify `README.md`, `docs/vocs.config.ts`, `docs/src/components/tevm-sites.ts`, and `docs/src/pages/relation-to-tevm.mdx` stay accurate (`pnpm --filter @tevm/test-docs typecheck` and `pnpm docs:build` pass, zero dead `https://utils.tevm.sh` links, homepage `https://test.tevm.sh`).
   - Watch generated `packages/*/docs/` TypeDoc markdown for stale `evmts/tevm-monorepo` source links and regenerate when releasing.

4. **Add Useful Tests & Integration Coverage**
   - Keep `pnpm lint`, `pnpm typecheck`, `pnpm build`, `pnpm test`, `pnpm test:e2e`, and `pnpm bench` 100% green across all workspace packages.

5. **Repo-Specific Gardening Tasks (`evmts/tevm-test`)**
   - Verify `.github/workflows/release.yml` preserves clean npm 12 OIDC Trusted Publishing (`id-token: write`, no `registry-url`, no empty `NPM_TOKEN`/`NODE_AUTH_TOKEN`, full pre-publish gates including `pnpm test:e2e`).
   - Track `pnpm.patchedDependencies` (`@tevm/common@1.0.0-rc.151` patch in `patches/@tevm__common@1.0.0-rc.151.patch`) and `viem@^2.58.14` so the patch can be retired cleanly once `evmts/tevm` ships `1.0.0` upstream.

6. **Flag Major Issues & Blockers Clearly**
   - Report npm Trusted Publishing gate status for the 3 packages, upstream `@tevm/common` patch retirement readiness, cross-repo `viem` alignment, and any RPC/fork test flakiness.

## Graduated Deterministic Smithers Cloud Workflows

The following recurring checks have already graduated into deterministic Smithers Cloud workflows in `.smithers/workflows/` (scheduled in `.smithers/factory.json`):

- **`gardening`** (`.smithers/workflows/gardening.ts`) — Daily at `45 7 * * *` (`America/Los_Angeles`) + manual trigger. Verifies prompt/manifest hygiene, Biome lint, workspace typecheck, build, unit tests, and E2E tests.
- **`deps-rebuild`** (`.smithers/workflows/deps-rebuild.ts`) — Daily at `15 4 * * *` (`America/Los_Angeles`) + manual trigger. Verifies `@tevm/*`/`viem` & `@tevm/common` patch install, build, typecheck, unit/E2E tests, OIDC release workflow hygiene, and docs build.
