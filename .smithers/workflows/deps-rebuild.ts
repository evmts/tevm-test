import { Flow } from '@smthrs/flow'
import { Node } from '@smthrs/plan'
import { CiJob } from '@smthrs/sandbox'
import { Schema } from 'effect'

const depsBuildTest = CiJob.make('deps-build-test', {
	steps: [
		{
			name: 'check-viem-and-patch',
			run: 'node -e \'const p = JSON.parse(require("node:fs").readFileSync("package.json", "utf8")); console.log("viem =", p.devDependencies?.viem, "patches =", Object.keys(p.pnpm?.patchedDependencies || {}));\'',
			timeoutSeconds: 60,
		},
		{
			name: 'install-build-test',
			run: 'pnpm install --frozen-lockfile && pnpm lint && pnpm typecheck && pnpm build && pnpm test && pnpm test:e2e',
			timeoutSeconds: 420,
		},
	],
})

const oidcAndDocsHygiene = CiJob.make('oidc-and-docs-hygiene', {
	steps: [
		{
			name: 'verify-oidc-and-links',
			run: 'test -s .github/workflows/release.yml && grep -q "id-token: write" .github/workflows/release.yml && ! grep -q "registry-url:" .github/workflows/release.yml && ! grep -q "NPM_TOKEN" .github/workflows/release.yml && ! grep -rn "utils.tevm.sh" docs/ README.md',
			timeoutSeconds: 60,
		},
		{
			name: 'build-docs-site',
			run: 'pnpm install --frozen-lockfile && pnpm --filter @tevm/test-docs typecheck && pnpm docs:build',
			timeoutSeconds: 300,
		},
	],
})

export default Flow.make('deps-rebuild', {
	description:
		'Daily @tevm/* and viem dependency rebuild, OIDC release workflow guard, and docs build check for evmts/tevm-test.',
	capabilities: ['sandbox:job'],
	modelInvocable: true,
	payload: {
		run: Schema.String,
		repo: Schema.String,
		sha: Schema.String,
		ref: Schema.String,
		event: Schema.String,
	},
	success: Schema.Struct({
		depsBuildTest: CiJob.Result,
		oidcAndDocsHygiene: CiJob.Result,
	}),
	body: (target) =>
		Node.all({
			depsBuildTest: depsBuildTest.call(target),
			oidcAndDocsHygiene: oidcAndDocsHygiene.call(target),
		}),
})
