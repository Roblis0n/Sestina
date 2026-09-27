# Legacy to Research migration

This section describes the published preview importer. Schema-25 desktop
migration uses the separately frozen copied-migration mapping and verified
pre-migration backup; current operations are in
[desktop recovery](../recovery/BACKUP-RESTORE.md#internal-desktop-candidate).
The preview importer is the boundary allowed to interpret the
legacy project, contract, correction, and evidence tables. It opens the source
database read-only and follows one explicit flow:

`scan → dry-run plan → user selection → target transaction → verification report`

Scanning never writes either database. A plan binds a content fingerprint, a
database-identity fingerprint, mapping version, stable candidate identities,
and a canonical plan hash. Execution rejects a changed source, altered plan,
non-user selection, unsafe dependency selection, mapping failure, or target
identity conflict. All selected target writes use one research-store unit of
work, so a failed write rolls back the whole batch.

Imported values retain `imported_unconfirmed` authority. Contract data becomes
an inactive Research Brief draft and a supporting empty artifact. Corrections
become proposed Decisions only. Evidence and legacy completion facts remain
typed deferred candidates; they are not verified evidence or accepted Episodes.
Only an explicit user transition can activate or confirm imported research
state.

The importer does not add a migration, dual-write, mark legacy rows, disclose a
source path, or include unknown raw JSON in reports and errors. Re-running an
unchanged import skips identical deterministic Research IDs. The same identity
with changed mapped content fails closed as a conflict.

## S08–S09 local schema upgrade

The current local development cycle adds schema 31 for research branches and
impact-review records. This is separate from the published preview importer and
from the frozen legacy-to-schema-25 migration above. A writable Kernel open
upgrades an existing verified schema-25–30 project through the registered
material/agent migrations to schema 31. Read-only inspection does not perform
this upgrade, and an existing open Run service cannot migrate its own live
SQLite handle.

`migrateAgentProject` acquires the project writer lease and the common maintenance
fence. It creates and hashes a SQLite snapshot, including committed WAL contents,
and applies pending migrations only to a staging copy. It verifies the Kernel
state and material closure and compares the row fingerprints of every existing
table before publishing. Existing Grant scopes, user decisions, source records,
Run history and budgets are preserved; old Grants acquire no memory, retention,
compression or workflow permissions. The schema-31 table is an additional
projection/execution store within the same project database, not a research
authority.

The `.agent-migration.json` journal records the verified source/backup/target
hashes and exchange stage. A partial exchange blocks ordinary storage writes.
The next writable project open checks the recorded files and either completes
the verified target or restores the exact original file pair before retrying the
copied upgrade. It does not replay a Run or send a request. Unknown replacements,
an altered backup or a future schema fail closed. Do not manually remove the
journal to force an open.

Verified pre-upgrade snapshots remain under the managed `backups/` directory.
Privacy-copy inspection also recognizes verified same-project snapshots left
between file publication and inventory registration by an interrupted process.
Their removal remains an explicit privacy-cleanup decision. The metadata-only
rescue described in [backup and restore](../recovery/BACKUP-RESTORE.md#s08s09-local-development-cycle-schemas-2531)
can report an unverifiable project without manufacturing a usable database or
granting permission to resurrect an older privacy state.
