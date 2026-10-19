# Schema 46: manuscript writing workflows

Format 46 admits governed, version-bound manuscript documents and the
`manuscript_draft` writing workflow. Manuscript blocks, selected source
references, Results references, Run candidates and Review receipts use the
existing material, Run, candidate and Review ledgers.

This is a format gate only. Migration 046 performs no DDL and rewrites no
historical records. Format 45 and earlier migrations remain frozen. Readers,
backup and restore compatibility, and the writer ceiling advance together so
older writers reject format 46 before obtaining write access.

Manuscript drafts preserve their language, stable section/block identities,
author text, exact adopted source revisions, citation locations and governed
Results bindings. Plans, execution facts, author claims, model candidates and
missing content remain distinct. Optional `citationRemaps` records exact
original/current citation snapshots for a user-selected source update; each
mapping must preserve the quote and pass unique-location verification. The
field is omitted when unused so reading an older draft does not change its
digest or adoption receipt.

Only the Kernel can issue the managed manuscript marker. Initial adoption
registers a `manuscript` artifact through Review and a trusted user confirmation;
later adoption appends a revision to the same artifact. Ordinary material intake
cannot write the reserved `manuscript:` snapshot namespace or grant this marker.
Writing candidates freeze the exact target and read-only context blocks,
selected material/Results projections, numeric binding identities and writing
intent. They retain the existing Run, Grant, budget and restricted tool checks.

The local handoff projection freezes one adopted manuscript revision and the
explicit attachment selections. Required source/run relationships include
derived block ancestry and citation remaps without copying unselected original
files. Package paths are relative, file digests bind the preview, and the desktop
save path revalidates the selection and reads the saved ZIP back before reporting
success. A handoff grants no research authority and does not establish independent
rerun conditions.
