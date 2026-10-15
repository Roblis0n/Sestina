# Schema 039: managed Pi research workflows

Schema 039 is a format gate over the existing Run, Grant, and record tables.
It permits the fixed Windows Pi 0.99.1 managed execution path to persist
single-agent `claim_check` and `screening` workflows. The workflow and managed
Pi fields already exist in the ledger; no DDL or historical rewrite is needed.
Base Kernel format remains 25. Migrations 026–038 retain their original
implementations and meanings.

This gate is required because a schema 038 writer's closed `AgentScope` parser
rejects the newly valid combination of `managedPi` and either workflow. Leaving
such a Run under format 038 would let an older writer treat the project as
compatible, then fail while reading or validating that persisted Run. A schema
038 project upgrades through the existing verified-copy path to schema 039,
retaining its schema 038 backup; a schema 038 writer must refuse schema 039
before writing.

The Kernel still requires the fixed Windows Pi identity and single-agent scope.
Claim bodies, mappings, screening rules, and each source reference remain
subject to the Run's explicit outbound material grants. Only the existing
Kernel, Run, Grant, budget, source, and workflow-result contracts govern
execution and later human Review.
