# PORT-4022: portable fork capsules

Record the declared pinned RPC dependency closure once; hand an isolated CI
worker one SQLite file that it can open read-only without an endpoint or an
RPC dependency. It checks the fork identity and suite closure before assertions.
A changed test gets a missing-request diagnostic rather than falling back to
live RPC. This is an experiment, not a TEVM or snapshot-format migration.

Use Node 24+ with built-in node:sqlite, without installs or environment setup:

    cd experiments/PORT-4022
    node --disable-warning=ExperimentalWarning run.mjs --test
    node --disable-warning=ExperimentalWarning run.mjs --demo
    node --disable-warning=ExperimentalWarning run.mjs --bench

The demo copies the capsule into a new directory before opening it. Everything
is synthetic and uses disposable temp directories; no servers run. Only
canonical pinned balance and storage reads are supported. The anchor is
supplied metadata, not verified upstream. The declared plans simulate inputs
from a previous trace; this does not discover data-dependent EVM reads. Do not
use the prototype's key format with existing TEVM snapshots.

## Comparators and methodology

* Suite JSON models per-suite miss/record and the existing onStop save-once
  layout. It is not the package binary; the benchmark adds common pinned
  preflight and bounds its calls just like every other layout.
* Coalesced JSON adds cross-suite miss elimination without changing per-suite
  files. Shared JSON additionally stores compact response rows once; each
  isolated worker parses the shared JSON and selects its suite's rows.
* SQLite keeps the same deduplication and ordinal references, but opens just
  one suite's rows via indexed lookups. Its worker has no live fallback.

Each layout sees the same plans, values, offered delay and concurrency limit.
The cases are overlapping reads (12 concurrent), the same plan against a
four-in-flight quota, disjoint reads, and a larger CPU/local-I/O case with no
added delay. The negative test exceeds the quota for all four layouts; the
benchmark respects it everywhere. Recording always starts with an empty
artifact, as when refreshing to a new pin. The benchmark alternates the
layout order, discards round 0 and takes the median of five rounds. Open time
is a fresh reader including preflight for the first suite, on a warm local
filesystem in the same process (not isolated process startup or download).
Replay checks first and last suites against the offline fixture each round.
Size is the uncompressed total and gzip of concatenated file contents, without
path/container overhead; fixtures are synthetic and unusually compressible.
