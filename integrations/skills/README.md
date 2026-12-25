# `@sestina/skills`

This private workspace package owns Sestina's host-neutral research-integrity instructions and deterministic Codex artifacts.

The internal desktop package copies these generated artifacts into companion
resources. Settings → Integrations → Read-only MCP and companion Skills opens
that installation's files. It does not generate a different policy or activate a
host listener. Agent Corrector remains same-agent/same-session proposal work;
an explicit user handoff creates a Review draft, never a research decision,
Memory selection, Manifest confirmation or Provider request.

- `canonical/research-integrity.md`, `canonical/scripts/candidate.mjs` and `canonical/agent-corrector/` are the hand-maintained sources for the two Skill families.
- `pnpm --filter @sestina/skills generate` refreshes the Codex host copies and the research-integrity constants consumed by the CLI.
- `pnpm --filter @sestina/skills check` is read-only and fails when a generated artifact drifts.
- The generated Skill contains no project Brief, project path, account, secret, benchmark, or provider data.

The project-scoped Codex installation is `.agents/skills/sestina-research-integrity/`. Its metadata declares a dependency on the local read-only MCP server named `sestina`; it does not add network access or write capabilities.

The companion CLI writes the project MCP block to `.codex/config.toml`. Codex
must trust the project before project configuration is loaded, and users must
reopen or restart the host after configuration changes. File status
`configured` is deliberately distinct from `hostVerification: unverified`.
Removing the generated Skill or MCP block does not remove Sestina Core data.


## Agent Corrector companion

`canonical/agent-corrector/` contains the host-neutral companion and its bounded
references. The generator produces `hosts/codex/agent-corrector/` for the desktop
companion. Both Skill families are checked by `generate --check`. The package's
legacy Corrector exports read these same files; the `research-integrity`
subentry lets hosts use that Skill without loading Corrector resources.

Agent Corrector provides temporary correction within the current agent. A user
may explicitly hand off a public proposal through the same Review envelope used
by manual import and the temporary Host bridge. Repeating an invocation preserves
one draft. The Skill does not confirm outbound content, select Memory, call a
Provider or commit research changes; the public MCP surface remains read-only.
Host restarts and hooks never resubmit or retry automatically. No model benchmark
or claim of independent supervision accompanies this integration.
