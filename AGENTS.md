# Working on Sestina

This file is the public repository instruction entry for coding agents and
contributors. Keep changes aligned with the product described in `README.md`
and `docs/product/CURRENT-PRODUCT-DEFINITION.md`.

## Current target authority

The 2026-10-03 user authorization covers incremental integration of the
2026-10-01 source delivery, analysis execution-state repairs, directly related
cross-platform tests, and local verification/commits. Within that scope it
supersedes the historical S10 entrance stop. The sole current continuation
entry is `docs/agent-cycle/IMPLEMENTATION-STATUS.md`. This authorization does
not include a new Windows isolation backend, real model calls, installers,
publication, or multi-platform acceptance.

The authorized 2026-09-27 S08/S09 agent-cycle implementation builds on the existing S01–S07 implementation and follows
`docs/agent-cycle/IMPLEMENTATION-STATUS.md` and the accepted 2026-09-22 plan
package, in W17 → W21 → W22 → W23 order without a stop between the two implementation phases. It supersedes old execution-order and
per-stage-stop restrictions only within that scope. Stop at the S10 entrance.
Frozen G0–G13 evidence remains historical; missing release/platform acceptance
does not block this local development cycle.

For all post-`v0.2.0` product or implementation work, read
`docs/product/restructure/README.md` and the complete accepted plan set it
indexes. That authority supersedes older target direction where the two
conflict, while current release documents continue to describe what `v0.2.0`
actually ships. The accepted target is not implementation evidence.

G0 is frozen in `docs/product/restructure/IMPLEMENTATION-DECISIONS.md`,
`IMPLEMENTATION-STATUS.md`, and `contracts/`. Read the status record for the
current completed gates and execution entry; follow the G1-G13 dependency order.
Do not pull UI, Electron, Agent Corrector, migration cutover, legacy-path
removal, documentation claims, or release work ahead of their defined gates.
Do not use external trial feedback, adoption, market evidence, or
Provider-quality claims to decide or validate this product-only restructure.

## Product invariants

- Sestina is a local, interactive research application. Research Room is the
  primary interface; the Research Deliberation Kernel owns research state and
  rules.
- The user is the only research authority. A model, agent, tool, signature,
  hash, or consensus may provide a proposal or evidence, but may not accept,
  resolve, waive, close, supersede, or redirect research on the user's behalf.
- Missing evidence is reported as unknown or unproven. Never fabricate a
  Provider result, external-user result, or semantic-quality claim.
- Project state is local by default. Outbound Context must be explicit,
  inspectable, purpose-bound, and user-confirmed. Do not add telemetry,
  automatic upload, hidden logging, background sync, or automatic retry.
- CLI, MCP, Skills, and host adapters stay thin. Business rules belong in the
  Kernel, and the public MCP surface remains read-only.
- Do not collect, expose, or persist hidden reasoning. Store only public,
  structured reasons and provenance that users can inspect.

## Before changing code

1. Read the relevant product, architecture, privacy, and security documents.
2. Identify the user-visible product increment and its authority/data flow.
3. Preserve existing project data, migrations, receipts, and failure behavior.
4. Add a failing test for behavioral changes before implementing the change.

## Implementation boundaries

- Use public package entry points; do not reach across package roots with
  relative imports or private subpaths.
- Renderer code consumes typed API projections. It must not import storage,
  secrets, Provider runtimes, or Core internals.
- Validate untrusted files, HTTP payloads, Provider output, MCP content, and
  archive entries at the boundary. Fail closed on malformed, stale,
  cross-project, oversized, or future-schema input.
- Never overwrite an unknown `.sestina` directory or infer authority from an
  incomplete/corrupt store.
- Keep fixtures synthetic. Do not commit credentials, real research material,
  databases, logs, absolute personal paths, or Provider raw responses.
- Update contracts, schemas, tests, documentation, and migration guidance when
  an interface changes.

## Verification

Run the smallest relevant test while iterating, then complete the public gate:

```text
pnpm verify:public
```

Release-affecting changes must also pass the platform gate on every supported
target and produce deterministic, verified archives:

```text
pnpm verify:platform <win32|darwin|linux> <x64|arm64>
```

Inspect production UI changes in the real built Research Room across affected
states, English and Chinese, light/dark/high-contrast modes, desktop widths,
long content, keyboard use, and 200% text. Source review, snapshots, or generated
screenshots alone are not visual acceptance.

## Git and release hygiene

- Preserve unrelated and untracked work. Stage only files belonging to the
  change.
- Do not commit generated project state, release output, test output, or local
  configuration.
- Do not weaken privacy, security, history, license, or artifact checks to make
  a build pass.
- Published artifacts must match the tag commit and the checksums attached to
  the same GitHub Release.
