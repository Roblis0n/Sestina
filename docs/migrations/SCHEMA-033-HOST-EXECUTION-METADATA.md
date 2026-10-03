# Schema 033: Host execution metadata format boundary

This local candidate appends `033-host-execution-metadata` to the existing
agent migration chain. The current project feature-format ceiling is 33.
The base Kernel schema and minimum readable Kernel schema both remain 25.
Migrations 026–032 and their historical meaning are unchanged.

## Why a format marker is required

The schema-32 `parseAgentHost` decoder accepts a closed set of keys. It rejects
the new optional `scope.host.execution` field as `invalid_record`, even though
the underlying SQLite tables are unchanged. Keeping the project at schema 32
would advertise compatibility to a runtime that cannot decode its records.
Schema 33 lets the old runtime reject the project as `future_schema` before
opening a research writer. It does not grant execution permission.

## Migration and recovery

- Migration 033 creates no tables, rewrites no research rows, and adds no
  permissions to existing Runs or TaskGrants
- An old Host selection stays exactly as stored; missing execution metadata
  means no new network or authentication grant
- The existing migration coordinator verifies the source, preserves a verified
  schema-32 backup, applies the marker transactionally to a staging copy,
  validates all records and row fingerprints, and only then swaps the database
- Existing copy inventory records the retained pre-migration backup. No
  Provider or Host starts during migration, reopening, or recovery
- Failure before the swap preserves the original database bytes. Interrupted
  operations use the existing journal and explicit project-open recovery;
  recovery never guesses at an unknown replacement or replays external work
- Managed schema-33 backups retain the same database/Brief/material closure,
  identity, privacy-history and execution-history checks. They cannot roll back
  a later grant, direction, external attempt, forgotten body, or branch history
- A newer format such as schema 34 is refused. Schema downgrade by editing
  migration rows or reverse SQL is unsupported; returning to an older runtime
  requires a verified compatible backup under the existing recovery policy

Read-only MCP/context inspection accepts supported schemas 25–33, reports the
actual version, and does not migrate the source. A writable open still uses
the existing separate operational lease database and may create empty SQLite
read sidecars during preflight; rejection does not modify research rows or
create a migration backup.

## Local synthetic verification

`tests/agent-cycle/recovery/host-execution-format.test.ts` covers the no-DDL
marker, exact schema-32 row and table-shape preservation, schema-33 execution
JSON reopen, the independently frozen max-32 compatibility boundary, future-34
refusal, migration-transaction rollback, and managed-backup execution fencing.
The existing process-kill migration matrix also includes `migration_33`.
Read-only WAL/fingerprint and desktop recovery/artifact checks use the current
ceiling. These tests do not establish real Host execution, platform acceptance,
or acceptance of an upgraded real user project.
