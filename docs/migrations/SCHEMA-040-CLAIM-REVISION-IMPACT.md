# Schema 040: exact claim revisions and incremental claim review

Schema 040 adds a feature-format gate without DDL. Base Kernel remains 25;
migrations 026–039 are unchanged. Schema 039's closed material/workflow parsers
cannot read the new `ManagedMaterial.textRevision` and claim workflow
`config.incremental` fields. Existing verified-copy migration, backup, restore,
and read-only inspection paths accept 040. Writers capped at 039 must reject
the project before writing; no old records receive invented dependency proof.

## Exact text revision

The local `workflow_text_revision`, `workflow_text_revision_save`, and
`workflow_text_revision_prepare` commands bind the project, original
run/candidate/row, manuscript artifact/revision, original and parsed digests,
fragment, UTF-16 range, original byte range, original/proposed/replacement text,
selection, reason, and citation sources. They do not add an alternate canonical
writer or a public MCP mutation.

Only reversible UTF-8 TXT/Markdown decoded by `sestina-text/1` qualifies.
Fragment-relative UTF-16 coordinates are checked against the complete parsed
text, mapped across an optional BOM, verified at surrogate boundaries, and
converted to UTF-8 byte ranges. Every selected edit uses the same immutable
base. Overlap, out-of-bounds, ambiguous location, original mismatch, malformed
replacement Unicode, or a stale active revision refuses application. The
system does not normalize, fuzzy-match, or rewrite the unaffected bytes.
PDF/DOCX remain read-only sources.

Each saved draft is an immutable managed material with source ancestry; a user
message in the original Run stores the latest draft identity. Exact proposal
and location fields are reconstructed from the original candidate. Only the
selection and replacement are user-editable. Save requests and optimistic
draft identity preserve retriable operations. Full previews bind exact draft
bytes and output bytes, including canonically equivalent but byte-different
Unicode. A stale preview leaves the saved candidate and user input available.

Preparation creates an immutable material with `textRevision` containing
`artifactId`, `baseRevisionId`, `draftCandidateId`, and `previewHash`. The draft
must be in its ancestry and the output/draft digest binding must verify on
read. The original Review/CanonicalEffect `append_revision` path requires the
same artifact and `expectedCurrentRevision`. Existing trusted confirmation,
transaction, authority command, and receipt govern adoption. Retries recover
the existing Review/receipt rather than append another revision. Adoption does
not change a claim verdict to `supported`.

Original sources, proposal, user draft, and adopted revision remain distinct.
New content resides in managed blobs and uses existing ancestry-based backup,
export, access revocation, and privacy-copy handling. Forgetting a source makes
its derived draft and adopted material unavailable; physical managed-copy
cleanup retains the existing explicit privacy workflow.

## Per-claim impact and reuse

The existing impact plan hash, idempotent preparation, Run, Grant, budget,
RequestBroker, tool validation, and managed Pi execution remain authoritative.
Claim plans expose `stale`, `needs_review`, `reusable`, `blocked`, and `unknown`,
with original run/candidate/row identities, reasons, and a verified current
mapping. Exact adopted edits transform unaffected positions. External imports
require a unique exact context; deleted, ambiguous, partially overlapping, or
context-changed claims retain unresolved/uncertain mappings.

New normalized rows carry server-owned `claim-context/1` dependencies. They
record the whole observed request context, all declared material fragments,
actual provider attempts and request hashes, all mappings in the shared
prompt, goal/method/workflow identity, execution identity, and permission
revisions. Full tool-read coverage is required for a complete certificate.
Rows with absent or incomplete evidence remain unknown. Citations alone and
an unchanged sentence never certify independent applicability. A changed
source version invalidates reuse without reversing the scientific verdict.

`config.incremental` stores the origin Run, plan hash, selected row identities,
row digests and binding hashes, `recheck`/`reuse` modes, and the full impact
coverage. Its actual `mappings` contains only selected rows needing execution.
The outbound workflow projection omits local reuse metadata and all unselected
mappings, while retaining the observed/shared material dependency closure.
Fresh material versions and outbound scope still require a new user-approved
Grant; preparing the Run performs no model request.

Historical reuse is a local server projection. It revalidates the original
candidate row and its complete dependencies; it does not create a fabricated
model result, accept model-supplied `reusedFrom`, or use `screeningReuse`.
Changed bindings revert to pending recheck. Results distinguish newly checked,
historical reuse, pending recheck, and unselected claims. The denominator is
the selected set, with the full original coverage retained separately. Later
impact previews retain that coverage and may use actual results of earlier
incremental Runs. All new judgments remain candidates for user Review.
