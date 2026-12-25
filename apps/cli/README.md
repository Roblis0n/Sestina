# @sestina/cli

The CLI provides read-only research context and diagnostics, historical reads,
local backup and recovery, and project-scoped Codex configuration. Create
projects and confirm research changes in Research Room. Ordinary commands remain
local and offline. Explicit `connection-status --verify-host --yes` starts one
bounded Codex model call.

## Use an existing project

Run these commands from the project directory.

```sh
sestina context --json
sestina doctor
sestina decision list
sestina data status --json
```

Use `sestina data backup` to create a local backup. To restore a chosen backup,
run `sestina data restore <backup-id> --yes`. For project-scoped connections,
start with `sestina connection-status --json`.

## Historical private-preview installation

The following tarball command describes the older private preview. The current
workspace package is private and is not separately published to npm.

```sh
npm install --global ./sestina-cli-0.1.0.tgz --ignore-scripts --offline
sestina --version --json
```

The installed package is self-contained, including the production read-only MCP
server. It has no install lifecycle script, telemetry, background service,
network upload, crash upload, or update check. Uninstalling `@sestina/cli`
preserves all project data. See the release bundle's Windows, macOS, or Linux
guide for the complete fresh-install workflow.

## Project-scoped Codex connection

RI-39 adds one Tier A host workflow:

```text
sestina connect [--project <dir>] [--host codex] [--yes] [--json]
sestina connection-status [--project <dir>] [--host codex] [--verify-host] [--codex-executable <absolute-path>] [--yes] [--json]
sestina disconnect [--project <dir>] [--host codex] [--yes] [--json]
```

`connect` installs the generated Skill at
`.agents/skills/sestina-research-integrity/` and adds one marked
`[mcp_servers.sestina]` block to the project's `.codex/config.toml`. It never
edits the user's global `~/.codex/config.toml`, project trust, or any other MCP
server. A real change requires `--yes`; without it, the CLI emits only a plan
containing relative paths.

Codex loads project `.codex` configuration only after the project is trusted.
Reopen or restart Codex after a connect or disconnect. A reported
`configuration: configured` means the project files match the generated
contract; it does not mean Codex loaded them. Ordinary status therefore keeps
`hostVerification: unverified`. Explicit verification without `--yes` starts
nothing and returns confirmation-required. With `--verify-host --yes`, the CLI
uses a fresh read-only `codex exec --ephemeral` process and returns `verified`
only after successful JSONL MCP events for both `health` and
`get_research_context` plus an exact project/Brief binding. The invocation-only
trust and MCP launch overrides are not written to user configuration.

`--codex-executable` is accepted only together with `--verify-host --yes` and
must be an absolute path. Native `codex` binaries are launched directly. An
official npm `@openai/codex/bin/codex.js` launcher, or its adjacent `codex.cmd`
shim, is resolved to the JavaScript launcher and run through the current Node
executable without executing or parsing the shell shim. Other scripts, missing
paths, directories, and relative paths fail closed. The real E2E selects this
same production path through `SESTINA_CODEX_EXECUTABLE`; that variable is a test
harness input, not a separate launch implementation.

The managed TOML editor preserves every byte outside the Sestina marker block,
including comments, formatting, and other MCP servers. Foreign ownership,
malformed markers, modified Skills, and project-escaping links fail closed.
Changed existing targets receive local exact-byte backups before an atomic,
rollback-capable transaction. An idempotent connect does not change mtimes or
create a backup.

`disconnect` removes only an unmodified generated Skill and the Sestina marker
block. It preserves later user edits outside that block and never deletes the
project's `.sestina` directory, database, Research Brief, or research objects.
The MCP configured by this workflow remains read-only and enables only
`health` and `get_research_context`.

Run `sestina help` for the current commands. Use `--json` for machine output.
The historical research writers, including `init` and Capsule commands, return
`legacy_write_disabled`. Historical reading and explicit backup or restore remain
available. Restore requires `--yes`.

The 0.2.0 public-preview Research Room archive includes bilingual platform,
security, support, and recovery guides. CLI remains a subordinate diagnostic
and recovery interface; it is not separately published to npm.
