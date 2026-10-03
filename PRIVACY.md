# Current source privacy note (2026-10-03)

The 2026-10-01 delivery is integrated into the main repository; current evidence
and continuation are maintained in [agent-cycle status](docs/agent-cycle/IMPLEMENTATION-STATUS.md).
Project feature format33 protects optional Host execution metadata; base Kernel25
and historical migrations remain unchanged. Host keys stay in project-session
memory only. Definite nonexecution is saved with its refusal reason; lost results
after dispatch remain unknown and never replay on reopen. Windows/macOS isolated
Host and arbitrary-code execution remain unsupported. This increment makes no
real model calls or external uploads.

# Historical local candidate privacy addendum (2026-09-30)

The delegated-task path authorizes bounded future actions through one TaskGrant; it does not preapprove research adoption. Local reading, sending to a Host, and long-term memory remain separate. External supervised Hosts receive only approved, version-bound context after final fence/source/configuration checks. Their internal model requests, retries, usage and retention are not represented as fully controlled; no existing account tokens or global configuration are copied. Missing tool/process boundaries fail closed. Hidden protocol reasoning is discarded before the governed ledger.

Optional Linux x64 analysis uses a verified OS namespace/seccomp/resource-limited single process, no network/threads/subprocesses/host HOME, read-only input and four fixed writable output slots. No bare-Python fallback or runtime package installer exists. Selected code, approved inputs, manifests and candidate outputs are local research data; they participate in the existing backup/forget closure. Prior Notebook outputs never become current execution proof. Schema32 adds version-gated contracts to existing governed tables; old grants do not gain new capabilities. Startup/reopen never resumes external execution automatically.

The following sections preserve older published-preview and schema25 context. Current details: [Linux continuation](docs/agent-cycle/LINUX-CONTINUATION.md).

# Privacy

The published v0.2.0 preview privacy contract is machine-readable through:

```text
sestina privacy show --json
```

The command reports `networkDefault: denied`, no automatic telemetry, no crash reports or crash upload, no background research-content logging, no automatic upload, and no authority mutation by an external model. The same production manifest supplies the confirmation disclosure for Codex host verification.

## What stays local by default

Core/CLI state, the active Research Brief, Decisions, Issues, Reviews, and local recovery metadata stay in the project's `.sestina/` directory. Manual and pre-restore bundles stay under `.sestina/backups/`. There is no background synchronization, retry queue, telemetry process, crash uploader, or automatic content log.

The default offline path includes deterministic review, reports, local Capsule export/import, project-state backup/restore, and the read-only stdio MCP. Explicit content commands such as `brief show`, `report`, `capsule export`, and MCP `get_research_context` return the research content the user requested; that response is not background logging.

## Published preview network exceptions and historical workflows

Codex host verification and active host-assisted work can contact the user-selected Codex model provider only after an explicit user action. In particular, `connection-status --verify-host` requires `--yes`. It may send bounded research context, project/active-Brief identifiers, and current research boundaries. This is not a background or default connection, and the read-only MCP response cannot change user authority.

Static `connect`, ordinary `connection-status`, and `disconnect` are local project-configuration operations. `disconnect` removes only managed Codex Skill/MCP configuration; it does not remove `.sestina/`, the database, Briefs, or backups.

The production Research Room also supports an explicitly configured
`openai_compatible` Semantic Judge and a separately configured second-opinion
Provider. Both are disabled by default. Saving or deleting configuration does
not send research content; connection testing performs metadata-only
`GET /models`. A research assessment is sent only after the user inspects and
confirms the exact Context Manifest. The Manifest identifies included and
excluded fields, source/config/state hashes, endpoint/model/locality, request
size, limits, privacy, and—when applicable—the independence basis.

Provider configuration is App-level and secrets remain in the OS-backed secret
store. They do not enter project state, Manifest content, logs, exports, backup
bundles, or Git. The original Judge and second-opinion Provider use separate
config generations, secret references, and runtime identities. The second
opinion omits the original verdict, reason, confidence, and raw response. Raw
Provider envelopes are validated in memory and are not persisted; only the
strict normalized assessment and safe binding metadata may enter the project
ledger. Provider, Agent, comparison, or agreement cannot mutate research
authority.

With no explicit configuration or confirmation there is no semantic-provider
network call: RI-48 remains `ledger_only` and RI-49 remains fully usable as
`appeal_record_only`. A local loopback endpoint follows the same confirmation
contract even though it may not leave the machine.

RI-50 Deliberation Rooms use two explicitly selected connection/runtime
bindings and two separately reviewable Context Manifests. Both initial requests
are frozen before either Provider result is accepted. Participant A never
receives Participant B's output, private Context, or session, and the symmetric
rule applies to B. User-only Resolution data is excluded from Provider input.
There is no automatic discovery, fallback, retry, external search, tool call,
file/shell access, cross-project memory, or third synthesis Provider; one Room
can make at most four external calls under its user-confirmed budget.

Only strict normalized public assessments and safe identity/hash metadata may
be persisted. Raw Provider responses, secrets, authentication headers, complete
network payloads, hidden reasoning, and participant-private sessions are not
stored. Manual external opinions retain source, capture time, and exposure
disclosure and cannot claim protocol blindness. Without two valid explicit
bindings, RI-50 remains locally operable through draft, failure/partial records,
manual disclosure, and user Resolution, while real two-Provider evidence stays
`blocked_missing_user_config`.

## Internal schema-25 application

The internal Research Room and Electron candidate use schema 25 through the
shared application service. Unlike the legacy workflows above,
its persistent Context Manifest stores the exact prepared request body locally
so that restart can recover the confirmed bytes. A no-Provider Manifest has no
request body. Treat the target database and any copies of it as sensitive
research material; a full database copy can contain that prepared context.
Receipt/Trace projections and migration journals contain references and hashes,
not copied request bodies, authentication headers, raw Provider output or hidden
reasoning. No startup, migration or workflow recovery automatically sends data.

The new privacy ledger and managed-copy inventory record what is known. They do
not claim that manual or Provider-side copies were deleted. A new Forget blocks
downgrade to a pre-migration backup that could restore the forgotten body.
Memory governance includes explicit managed-copy cleanup or recorded retention;
schema-25 restore refuses a different privacy history and any retired backup.
Retaining a copy is reported as retention, never deletion. See the
[foundation operation and recovery boundaries](docs/product/restructure/G1-G3-OPERATIONS.md).

## Currently unavailable model paths

There is no formal local-model runtime. Sestina does not claim that a model ran offline when no such runtime exists.

## Capsule and exports

A Capsule is created and transferred only by an explicit user action. Sestina does not upload it. An imported Capsule response remains a `model_proposed` candidate and cannot mutate research authority. Other user-selected exports live at the destination explicitly supplied by the user; they are not added to recovery bundles automatically.

## Data retention

Uninstalling a CLI package, removing the local App, or disconnecting a host does not automatically delete project research data. Current package manifests are locked against `preuninstall`, `uninstall`, or `postuninstall` data-deletion scripts. Delete `.sestina/` or explicit exports only as a separate, deliberate user filesystem action after preserving any required recovery copies.

For the exact flow inventory, see [docs/security/DATA-FLOW.md](docs/security/DATA-FLOW.md). For recovery locations and commands, see [docs/recovery/BACKUP-RESTORE.md](docs/recovery/BACKUP-RESTORE.md).

## Internal Electron candidate

The schema-25 desktop candidate loads installed static resources without the Research Room HTTP server. Main owns project sessions, the default-off temporary Host bridge, OS-encrypted credentials and explicit Provider sends. The research renderer receives typed projections and named operations. Credentials are entered in a separate OS dialog; no API key is accepted from the research renderer. Linux basic_text storage is rejected. The candidate has no configured trusted production update source and performs no automatic update check. Candidate implementation and unverified lifecycle requirements are listed in [desktop operations](apps/desktop/README.md).

Earlier-settings migration is explicit and limited to the known application
directory. It verifies credential read-back before publishing configuration and
retains original copies. Preference text import does not restore old tokens or
Host permissions. If encrypted storage is unavailable, explicit session-only use
keeps the key in memory until project close, suspension or exit. Schema-25 backup
and restore stay local and refuse incompatible privacy history. Update staging
stores operational metadata and installation files separately from research data;
any explicitly configured trusted update request carries no research context.
