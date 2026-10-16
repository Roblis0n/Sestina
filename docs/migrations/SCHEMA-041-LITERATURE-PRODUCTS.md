# Schema 041: literature evidence matrices and editable syntheses

Schema 041 is a feature-format gate without DDL. Base Kernel remains 25;
026–040 are frozen. Schema 040's closed workflow and managed-material parsers
cannot read the two new workflow kinds and `ManagedMaterial.literature`.
Existing verified-copy upgrade, backup, restore, and read-only paths accept
041; writers capped at 040 reject before writing. This is a local W02/W05
product increment, not completion of their wider research task definitions.

## Execution and source authority

`WorkflowInput.kind` adds `evidence_matrix` and `literature_draft`. The desktop
entry uses only fixed Windows Pi 0.99.1, managed multi-step, single-agent
execution. Strict-request and other external Host/team combinations are
rejected, without fallback. Existing Run, Grant, RequestBroker, actual tool
receipts, cumulative budgets, interruption, restoration and unknown outcomes
remain authoritative. The existing embedded test path remains available;
these desktop entries do not select it. There is no new scheduler or public
MCP mutation.

Matrix config contains `question`, `extractionGoal`, `materials` (unique
artifact/revision and `providedScope`), optional-origin `screeningRunId` (null
when unused), and explicit `confirmed:true`. Supplied scope is one of
`abstract`, `excerpt`, `full_text`, `unknown`; parsing does not establish full
text. A screening continuation displays actual user decisions and requires
the user to confirm the new collection. A model inclusion candidate does not
establish inclusion. All selected materials still require outbound grants.

Model matrix output is `{schemaVersion,kind,workflowRevision,rows}`. Each row
has an independent `id`, `materialId`, `concept`, `context`, `method`,
`finding`, `limitations`, `citations`, and `unverified`. One source may yield
multiple rows. Unknown/not-applicable fields remain explicit. Citations are
`{sourceKey,start,end,quote}` with fragment-relative UTF-16, end-exclusive
coordinates. Kernel checks exact original text, the actual permitted source
revision, and real `read_source` receipt coverage before adding authoritative
source references and absolute locators. An unread source or invented quote
cannot be certified. Valid location does not certify scientific interpretation.

Coverage separately records material and evidence counts, supplied text scope,
actual read ranges, supplied/read characters, parser gaps, and unread/partial/
complete-within-supplied-text states. It never upgrades an abstract to full
text. An incomplete matrix extraction remains `awaiting_user/output_incomplete`
while its valid rows can be edited and reviewed.

## Immutable products and local editing

Local commands `workflow_literature_read`, `workflow_literature_save`, and
`workflow_literature_prepare` use existing immutable managed candidates,
source ancestry, Run user messages, Review and canonical effects. A draft
binds project, run/candidate, normalized result digest, source dependencies,
version and previous draft. Source quotes, locators and model originals are
immutable; only selection, user summaries/notes or synthesis block text change.
Save uses request identity and expected previous draft; preparation binds the
complete preview, reason, selection and optional target revision.

The managed material's `literature` metadata contains `kind`,
`draftCandidateId`, `runId`, `candidateId`, and optional `target` with
artifact/revision. Kernel reconstructs immutable draft bindings and verifies
exact final bytes at Review preparation and commit. First adoption uses
`register_material`; an explicitly selected existing literature product uses
`append_revision` with the same target/current revision. Trusted user
confirmation, transaction, authority command and receipt remain mandatory.
Repeated identical preparation/commit returns the existing Review/receipt.
Adoption does not establish scientific truth.

Matrix adoption stores machine-readable JSON. Existing `exportMaterial`
supports `part:"literature_markdown"` for its human-readable Markdown table;
`original` exports JSON or the adopted synthesis Markdown. Old versions remain
immutable. Managed ancestry preserves backup, restoration, source forgetting
and explicit physical-copy cleanup. Source reads validate the requested
registered artifact and its complete ancestry without scanning unrelated
pending drafts on every tool read.

## Selected matrix to synthesis and claim checking

`workflow_literature_input` accepts an adopted matrix artifact/revision,
selected entry IDs, question, section and explicit outbound permission. It
reconstructs the immutable matrix digest, exact selected summaries/notes and
original citations. Workflow config contains these entries and inherited scope
limitations. Original source fragments remain separately authorized and must
be read again before citation. The matrix dependency has an empty fragment
grant so unselected matrix text cannot be read through `read_source`. The
matrix, original revisions, notes and research information remain inspectable
in the request/approval flow. Selection/config and current dependencies are
revalidated at creation and every dispatch.

Model writing output is `{schemaVersion,kind,workflowRevision,blocks}` with
`id`, plain `text`, `basis` (`evidence`, `synthesis`, `hypothesis`, `gap`),
`entryIds`, `citations`, and `limitations`. Evidence/synthesis requires original
citations belonging to the selected entries and actually read in this run.
The application renders Markdown with located original quotations and source
versions. It does not invent authors, dates, DOI, pages, or missing methods,
nor claim systematic retrieval or semantic-quality validation.

`workflow_literature_claims` reconstructs adopted Markdown and prefills the
existing `claim_check` document, original sources and mappings. Ranges are
derived from exact rendered text and the actual parsed manuscript fragments.
Editing a block invalidates its evidence correspondence (`uncertain`). A block
spanning paragraphs is split at exact parser boundaries, also `uncertain`;
unavailable evidence remains unavailable. More than 256 resulting passages
requires narrowing the product before prefill. There is no guessed offset or
second claim-check engine. Subsequent checking and precise manuscript revision
use the established workflows.

Current dependency checks run at prefill, new execution dispatch and adoption.
Newer source/matrix revisions or unavailable/forgotten ancestry cannot be used
as current valid evidence. Historical products remain identifiable; access to
forgotten bytes follows existing privacy rules. Reopening, reading, previewing
or exporting never starts a model request or rewrites the research product.
