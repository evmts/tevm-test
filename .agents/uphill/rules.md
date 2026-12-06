# Rules

These rules restate each metric's `description` and target from `uphill.yaml` and `uphill.baseline.yaml`. Write code that meets them. `uphill` scores each metric against its target, and `uphill --compare HEAD --compact` lists what a change made worse.

## Formal Verification

Lean 4 and SMT-LIB2 proofs of matcher soundness, snapshot fidelity and cache-key safety, with source drift pins.

- Never commit sorry, admit, axiom or native_decide in verify/lean/**/*.lean; close every proof.
- Expand Lean 4 theorem coverage in verify/lean/ for matchers, snapshot semantics and the RPC cache. At least 60.
- Add SMT-LIB2 proofs in verify/smt/proofs/ for character-level, arithmetic and state-machine invariants. At least 16.
- Pin every modeled TypeScript function and dependency version in verify/smt/model_pins.json. At least 20.

## Safety Audit

SAFETY.md registry coverage and type-system escapes in production TypeScript.

- Register every production file that touches the filesystem, network, environment or errors in SAFETY.md.
- Resolve TODO, FIXME, XXX and HACK markers in production packages/*/src instead of deferring work.
- Remove as any, as unknown as, @ts-expect-error and @ts-ignore from production packages/*/src. At most 0.

## Tests & Fuzzing

Spec coverage, fuzz targets and skipped tests across the packages.

- Give every production module in packages/*/src a colocated spec or an integration spec. At least 95.
- Add fuzz and property targets for matchers, the snapshot cache and snapshot/revert semantics. At least 4.
- Re-enable or delete it.skip, describe.skip and it.todo tests. At most 0.

## Footprint

Source file size limits that keep the test libraries auditable.

- Keep production TypeScript files focused and under 350 lines. At most 350.

## Documentation

Link integrity of the root Markdown files.

- Fix broken relative links in README.md, AGENTS.md and SAFETY.md.
