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

**2026-11-12 frozen baseline.** Formats 52–58 are integrated in `49127ba4`,
with the recovery and process tests and verification record in its direct
successor. The format ceiling at that baseline was 58. The protected progressive Brief test
retains its baseline SHA-256, and third-party material remains local via
`.git/info/exclude`. The full public-gate attempt on `19edad17` stopped at
one outdated Windows Pi manuscript fixture. The successor records the fixture
repair and its targeted pass. Continue from the top of
`docs/agent-cycle/IMPLEMENTATION-STATUS.md` for the exact results and next entry.

The authorized 2026-09-27 S08/S09 agent-cycle implementation builds on the existing S01–S07 implementation and follows
`docs/agent-cycle/IMPLEMENTATION-STATUS.md` and the accepted 2026-09-22 plan
package, in W17 → W21 → W22 → W23 order without a stop between the two implementation phases. It supersedes old execution-order and
per-stage-stop restrictions only within that scope. For the 2026-09-27
assignment, the S10 entrance was the stopping point. Later explicit
authorizations supersede that limit only within their stated scope.
Frozen G0–G13 evidence remains historical; missing release/platform acceptance
does not block this local development cycle.

For post-`v0.2.0` changes, use `docs/product/restructure/README.md` to find the
accepted plans governing the affected contracts, dependencies and product gates.
Read the complete set for cross-cutting changes where scope is unclear.
The accepted target supersedes conflicting older plans. Release documents
describe shipped behavior. Check implementation against current evidence.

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

## Task cleanup before delivery

- Cleanup is a required completion step, including after failed or cancelled
  work. Before reporting completion, inspect processes started for the task and
  their children, including Node.js, Python, Electron, test runners, development
  servers, watchers, synthetic services and temporary tool-service instances.
- Stop task-owned processes that are no longer needed. Close their sessions,
  listeners and file handles. Check for duplicate or abandoned tool-service
  instances; finishing a command or closing a test window does not prove that
  its child processes have exited.
- Verify ownership using the process ID, command line, start time and parent
  relationship before stopping a process. Prefer graceful shutdown, then stop
  a verified leftover process if necessary. Never kill every process with the
  same executable name or interrupt another task, a user application, or an
  explicitly retained long-running service.
- A shared parent process, matching executable/command, startup batch, age or
  apparent idleness proves neither task ownership nor a leak. In particular,
  one Codex app-server can host multiple chats with separate MCP connections.
  Require an explicit task-owned launch handle or verified session/connection
  identity; leave processes with uncertain ownership untouched.
- Host-managed MCP servers follow their owning connection's lifecycle. Release
  them through that lifecycle when available; do not deduplicate distinct live
  sessions, kill an older batch just to retain the newest one, or use an idle
  timeout as a substitute for ownership. Diagnose repeated startup with a
  bounded isolated reproduction before changing launchers, shared settings or
  cleanup policy. Do not claim a lifecycle defect is fixed from a lower process
  count alone.
- Recheck after cleanup that task processes have exited, temporary ports are
  released and stopped processes have not immediately respawned. Keep only
  necessary current application connections and explicitly retained services;
  do not leave obsolete duplicates running just because they are tool services.
- Remove only task-created temporary files confirmed to be unnecessary. Preserve
  user work, final builds, deliverables and evidence needed to reproduce or
  inspect the result.
- Do this cleanup autonomously within the task's authorization before the final
  handoff. If a process must remain, state its purpose and how to stop it. If
  permissions prevent cleanup, report the actual remaining process and blocker;
  do not claim cleanup is complete or leave the user to discover the residue.

## Git and release hygiene

- Preserve unrelated and untracked work. Stage only files belonging to the
  change.
- Do not commit generated project state, release output, test output, or local
  configuration.
- Do not weaken privacy, security, history, license, or artifact checks to make
  a build pass.
- Published artifacts must match the tag commit and the checksums attached to
  the same GitHub Release.
