# Schema 038: team analysis review

Schema 038 adds the persisted JSON contract for sharing an approved analysis
through an existing team run. It follows schema 037, which already contains
the single-task Pi analysis job ledger; schema 037 is the immediately previous
format for this upgrade.

The migration is a format gate and performs no DDL or historical rewrite.
Team task records may now carry `analysisOwner`, and opinion candidates may
carry bounded `analysisRefs` bound to the run, direction, approved plan, owner,
settled job, execution identity, and indexed artifact digest. Older records
remain valid without either optional field. Kernel reads still verify the
underlying plan, approval, task dependency, first-round barrier, execution
manifest, and published candidate before returning an artifact.

Projects at schema 037 upgrade through the existing verified-copy migration
path to schema 038, preserving the schema 037 backup. A schema 037 writer must
refuse schema 038 as a future format before writing. No change is made to the
meaning or history of schema 036 or 037.
