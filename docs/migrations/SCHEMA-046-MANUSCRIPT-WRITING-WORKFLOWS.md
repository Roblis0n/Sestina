# Schema 46: manuscript writing workflows

## Selective reproduction-report refresh (2026-10-29)

This increment uses the existing manuscript document format and project format
51; it does not rewrite historical drafts, reports, or adoption receipts. The
manuscript source status lists verifiable adopted report candidates without
choosing a replacement. Contract group, shared target identities and their
exact paper sources establish a related candidate. Where those relationships
are incomplete, the selection is marked uncertain and requires explicit author
confirmation. Neither report title nor creation time supplies this relationship.
Related reports that are not adopted or cannot be verified are listed as
unavailable candidates; unreadable reports whose relationship cannot be
established are counted as an explicit coverage limit rather than silently
treated as proof of no change. A missing or unverifiable selected report is
marked unavailable.

`manuscript_check_updates` accepts an optional `reproductionReportId` to compare
that exact adopted report against the current draft's report. The preview
contains both report and contract identities, receipts, execution references,
frozen targets and comparisons, report text, and a three-way conflict between
the original report, current manuscript text and selected report. Candidate
adoption, bytes, receipt and comparison are revalidated in the Kernel. A report
may remain historically valid even if another report exists.

`manuscript_update` selects the report and affected block identities. Author
edits require an explicit `keep` or `replace` resolution. `keep` preserves the
author text as an author claim needing calibration while the selected report and
execution references change; `replace` uses the new report text. The existing
manuscript, section and block identities and unrelated content remain intact.
The resulting managed candidate is an ordinary draft, not a formal revision;
the existing Review and user confirmation append any adopted revision.

The update preview binds the exact candidate, document and report projections.
The selected request is stored as a managed, versioned update intent so retries
can be checked for identical parameters. Publication of the draft rechecks the
preview and manuscript head inside the existing SQLite write transaction that
inserts the candidate, preventing another database writer from changing that
baseline between the final check and insertion. Interrupted publication is not
an adoption, and re-reading or comparing reports does not execute analysis.

## Exact bibliography bindings and format 49 (2026-10-26)

Format 49 adds optional, Kernel-verified `bibliographyBinding` and
`bibliographyProjection` records to manuscript references. Migration 049 is a
format gate without DDL or historical rewriting. Old unbound manuscripts retain
their original JSON, missing metadata and adoption receipts. Format 48 writers
must reject format 49 before acquiring write access; the existing staged backup,
upgrade, read-only context and recovery paths admit the new ceiling together.

A binding identifies the exact adopted bibliography artifact, revision, adoption
receipt, entry ID and content digest, projection version and the researcher's
confirmation reason. The existing reference identity continues to identify the
actual material revision; quotations, fragment locations, access scope and read
coverage retain their separate meaning. A bibliography link provides metadata
provenance and does not validate a scientific claim, full-text access, retraction
status or the equivalence of different files. DOI and citekey conflicts remain
visible and never create automatic bindings.

Only the Kernel resolves selected entries and creates the restricted projection.
Saving, reading, Review adoption and export verify it against the same immutable
adopted entry. Renderer-supplied author/year/title/DOI values cannot create a
trusted relationship. Author order and original parser fields are preserved;
unsupported conversion fields remain inspectable. Missing years and DOI remain
missing, and the sequential numbering style makes no APA or GB/T conformance
claim.

Binding and selective metadata updates create ordinary manuscript drafts for the
existing Review and trusted user adoption path. Each selected reference names an
exact entry, including when citekey, DOI or entry ID changes. Unselected
references, author blocks, quotations, Results, figures and opinion relations
are preserved. Historical drafts continue to resolve their pinned versions.
Bibliography dependencies enter the existing material derivation/forget closure;
updating metadata cannot clear an unavailable material or invalid quotation.

The unified export projection supplies Markdown, editable DOCX references,
searchable PDF text and local handoff. The handoff source index records only
bibliography versions and entries used by that manuscript. Optional standard
bibliography files contain that selected subset. Generated references and source
indexes remain untrusted on external reimport and cannot grant new local
bibliography authority. Existing stable author-block anchors continue to govern
ordinary external edits and DOCX comment locations.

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

## Frozen DOCX and PDF delivery (2026-10-23)

These outputs do not change the persisted manuscript protocol or project format.
The Kernel verifies the exact manuscript/draft/artifact/revision tuple, adoption
receipt, managed material and every referenced figure before producing the
versioned `sestina-manuscript-export` projection. Historical adopted revisions
remain selectable while their evidence can legally be read. Unsaved edits never
enter this projection. A single ordered content sequence supplies both outputs,
including stable section/block identities, visible calibration/missing/plan
states, bibliography records and a source/version appendix. It is derived export
data and grants no additional research authority.

The bounded Markdown subset covers paragraphs, headings, emphasis/strong/code,
ordered/unordered lists, block quotations, fenced code and rectangular pipe
tables. Editable tables are limited to eight columns. Unsupported HTML, authored
images, formula syntax and wider/irregular tables remain literal source text with
an explicit limitation; arbitrary Markdown or mathematical typesetting is not
claimed. Only Kernel-verified, adopted figure PNG bytes become embedded images.
Figure SVG, specification and plot-data files remain in the handoff package.

The DOCX generator is pinned to `docx` 9.7.1 (MIT), creates native Word paragraphs,
lists and editable cells, embeds PNGs and alternative text, and uses A4 single
column layout, explicit Western/CJK fonts, page numbers and repeated table headers.
It requires no Office program, Pandoc, LibreOffice or development runtime. Missing
bibliographic fields and units remain missing. Author content is not rewritten.
Word font substitution and pagination may differ across installed fonts/versions.

PDF generation uses Electron's local print engine in a dedicated sandboxed,
in-memory document window. Its fixed markup escapes author text; network, local
file paths, active manuscript scripts and arbitrary resource loading are denied.
Printing waits for selected local fonts and every embedded PNG to decode.
Resource/size/layout failures and cancellation release the owned window. PDF text
remains text; the Research Room renders the actual generated PDF pages through a
local PDF.js worker. PDF and DOCX have separate pagination and render acceptance.

The desktop retains one frozen export at a time, bound to its project session,
exact revision, projection, format choices and generator/layout versions. The
preview lists actual file byte sizes and SHA-256 digests. Independent saves and
the optional DOCX/PDF handoff additions use those retained bytes, revalidating the
same source identities before publication. The handoff index records generated
file digests without expanding original-attachment selection. Existing Markdown
and figure-only handoffs remain available. Session/selection changes and explicit
release revoke retained bytes; generation never accepts HTML or file bytes from
the renderer. The existing temporary-write, target-change check, atomic replacement
and final read-back recovery path protects existing destinations, including changes
made while asynchronous source revalidation is pending.

## Opinion targets in structured manuscripts (2026-10-25)

The existing opinion round can bind an exact adopted built-in manuscript using
its manuscript/draft/artifact/revision/receipt identities and document digest.
Confirmed targets retain stable section/block identities and a field-relative
exact quote/range; rectangular-table targets also identify the row and column.
Generated appendices, reference records, status labels and figure assets are
excluded from author-text targets. Ordinary TXT/Markdown opinion targets retain
their existing path.

Authors explicitly associate selected edits with one or more opinion items;
one item may have multiple edits. Identical replacement text does not establish
that another opinion was addressed. The Kernel verifies exact original text,
rejects overlapping ranges and binds each candidate to its adopted baseline.
Selected changes are saved through `KernelManuscripts` as immutable drafts and
adopted through the existing Review, trusted confirmation and `append_revision`
receipt. No renderer writer or additional manuscript version ledger is added.
Parallel formal changes are compared before saving; independent drafts and
unsaved editor content do not become implicit opinion edits.
Saved previews expose the candidate's manuscript ID, draft ID and preview hash;
these identify a saved draft, not an adoption. The current formal manuscript is
resolved from its artifact's active revision and verified receipt, even when a
newer unadopted draft exists.

The managed opinion provenance records each edit's item IDs, structural target,
before/after ranges and text, baseline/new manuscript revisions and true receipt.
If the manuscript commit succeeds before association is saved, the existing
receipt-repair path restores the associations without appending another version.
An unadopted candidate, empty edit, cancelled review or unrelated receipt cannot
establish an adopted change. Historical relations and replies are preserved when
affected target content later requires review.

Source references, citations, Results bindings and frozen figure references stay
with their blocks. Text adoption does not validate new numbers, units, scope or
interpretations; ordinary manuscript calibration/review rules still apply.
Reply context distinguishes adopted wording from scientific verification, result
evidence without a manuscript edit, unadopted proposals and deferred work.
When an author's disposition or selected reply basis changes, the affected reply
requires an explicit author review with a reason. The Kernel records the exact
current item-basis digest for that one reply in a new immutable opinion snapshot.
Only a matching review releases that specific stale-basis gate; old snapshots,
other replies, source/target invalidations and scientific calibration status are
preserved. A later basis change requires review again. Saving replacement prose
alone cannot clear the gate or establish a verified scientific claim.

One synchronous opinion read, list or preview can reuse verified immutable
material bytes, external-snapshot projections and exact manuscript-draft
projections while building its adoption projection. Each comment's provenance
and each target or receipt association are still checked separately.
The existing verification scope is discarded when that call returns; it cannot
cross asynchronous work, a write or a later command. Every later read checks
sources again, including forgotten or damaged sources, and the existing ancestry
depth, size and cycle checks remain in effect.

DOCX comment preview/import are explicit typed Kernel commands. Import selects
comment IDs within one frozen snapshot and parser version, retains the complete
provenance in the existing opinion source, and creates unprocessed comments for
author confirmation. Repeating the same snapshot and selection reuses the round;
another file snapshot cannot inherit comment identity or completion. Required
snapshot and manuscript sources are revalidated after reopen and forgetting.
These optional opinion/provenance fields use the existing managed JSON storage;
the highest project format remains 48 and old records are not rewritten.

## External edits as manuscript candidates (2026-10-23)

Markdown and Sestina-generated DOCX share one import and adoption path. The
researcher explicitly selects an adopted local draft and its receipt before the
native picker reads a file. The desktop takes a bounded, complete snapshot and
checks descriptor identity, file metadata and repeated byte digests; it never
writes the selected file or follows its references. Frozen bytes, their digest,
the format/parser version, exact local baseline, parsed locations and unresolved
items are retained in existing managed candidates. No watcher, synchronization,
remote fetch or new canonical ledger is introduced.

Parser version participates in new snapshot identity. Selecting the same bytes
again under parser `1.0.8` creates a separate candidate from stored `1.0.0`,
`1.0.1`, `1.0.2`, `1.0.3`, `1.0.4`, `1.0.5`, `1.0.6` or `1.0.7` snapshots; reading or resuming an old candidate never reparses or replaces it.
Repeating a selection under the same parser, baseline and file identity reuses
the frozen candidate.
DOCX block locations use the part and stable section/block identity rather than
concatenating every cell bookmark. The complete bookmarks remain in the frozen
file and are checked against the exact local export projection; individual
anchor issues retain their precise bookmark locations, including in long tables.

New handoff Markdown includes readable comment anchors. New DOCX uses stable
bookmarks and a generator-versioned manifest. Both are matching hints only: the
Kernel obtains the original document, adoption receipt, references and bindings
from the local project. File names, document properties and embedded manifests
cannot grant identity, verified bindings or collaborator authority. Older files
without these locators require an explicit, bounded mapping to an existing block;
the importer does not infer identity from title, position or similar text.

DOCX generator `1.0.2` separates consecutive native tables with an empty Word
paragraph, so Word preserves their distinct column grids. Parser `1.0.8`
recognizes this manifest while continuing to read `1.0.0` and `1.0.1` DOCX
locators. Its version change prevents reuse of earlier parser snapshots; old
frozen files, locators and snapshots are not regenerated or rewritten.

Parser `1.0.7` also reads ordinary DOCX comments as a separate source in the
same frozen external snapshot. It verifies the comments relationship and the
matching comment IDs across `comments.xml`, `commentRangeStart`,
`commentRangeEnd` and `commentReference`. Each comment keeps its complete body,
quoted external range, source part and range locator, file-reported author/date,
and any identifiable reply/resolution metadata. Comment IDs are interpreted
only within that file snapshot. Reported identity and Word's resolved flag do
not establish a local researcher, permission, or completed action. The Word
2012 `commentEx/@done` state defaults to open when the attribute is absent;
recognized on/off values are retained, while unknown values remain pending.

A comment is only offered as a mapping candidate when both ends of its nonempty
range fall within one uniquely verified Sestina author bookmark and the exact
selected baseline text matches. A changed or ambiguous anchor, unmatched range,
point comment, cross-block/cell range, generated-content target, or unverified
relationship remains pending for explicit mapping or whole-manuscript handling.
The preview retains both the quoted external text and current local content.
Ordinary DOCX body edits continue through the separate external-reflow review;
importing a comment neither adopts nor completes those edits. Replies, durable
IDs, and other extension records that cannot be interpreted are retained in
the frozen file and listed as pending. The additive snapshot `comments` field
uses the existing managed-candidate JSON storage and remains readable for older
snapshots without that field; no project-format or database migration is added.

DOCX generator `1.0.1` keeps bookmark names within
[Word's 40-character limit](https://learn.microsoft.com/en-us/office/vba/api/word.bookmarks.add).
The importer can reconstruct the exact local `1.0.0` and `1.0.1` locator
manifests; it never reconstructs a missing identity by matching a truncated name.
Earlier `1.0.0` files whose names Word truncated are unresolved input, while
their original frozen bytes and any previously stored candidate remain intact.

Comparison uses stable section/block identity and the export baseline, current
adopted revision and frozen external content. Unselected blocks and concurrent
local edits survive. The user chooses external text, retains current text, or
enters merged text for a conflict. Saving produces an isolated manuscript draft;
the existing Review, trusted confirmation, `append_revision` and receipt path
adopts it into the same manuscript. Formal-head changes invalidate the preview.
Unchanged selections create no content revision. Saved candidates and Reviews
remain recoverable, and equivalent retries reuse their existing result.
When an adopted external draft predates another unadopted candidate, the
researcher can explicitly continue writing from the selected version. This
uses the existing immutable draft-save path to create a separate editable
draft; it preserves the other candidates and does not advance the formal head.

Changed source-bound text retains historical provenance but requires review;
numeric bindings remain `needs_calibration` until actual source reconciliation.
Accepting wording is not scientific verification. Imported metadata cannot
restore `verified`, alter a Run or modify frozen figure data. Caption and author
interpretation changes are distinct from the embedded figure bytes. External
editor identity is unknown; the existing `author` edit category does not identify
or authenticate a person.

Supported DOCX body changes are text in the product's paragraphs, headings,
lists and rectangular tables, plus mapped caption/interpretation text. Display
formatting is not imported as research content. Ordinary comments with a
complete, uniquely anchored range can be separately selected as opinion sources;
their ranges do not become manuscript edits. Missing, duplicated or moved
anchors, unsupported structural changes, cross-block comments, unaccepted
revisions, complex tables, equations, embedded objects and image replacements
remain explicit unresolved items. ZIP paths, sizes, compression, XML and
relationships are bounded and validated. Word, macros, fields, external
relationships and remote resources are never executed by product import. Word
is used only for development acceptance; arbitrary Office round trips and
preservation of all Word formatting or revision semantics are not claimed. PDF
remains an export format only.

Current input limits are 32 MiB per selected file, 4,096 ZIP entries, 64 MiB
total expansion, 32 MiB per expanded entry, a 2,000:1 maximum compression ratio,
16 MiB per XML part, 64 MiB total XML and 500,000 XML nodes. Author block text is
bounded at 2 MiB. Existing managed text and JSON records also retain their 2 MiB
total limit, so the effective candidate limit includes its baseline, edited text
and mapping metadata. A record beyond that limit is rejected explicitly; it is
never truncated into an accepted edit, and the selected original is untouched.
Within record limits, unsupported edits remain complete in unresolved chunks
and the frozen file.
Malformed UTF-8, CRC mismatch, overlapping ZIP entries, invalid relationships
and unsupported package variants fail explicitly. Unmapped content is never
silently accepted merely because other blocks can be imported.

The snapshot records use versioned JSON inside the existing managed-candidate
storage protocol. They do not add manuscript authority fields or change SQL;
the project-format ceiling remains 48. This closes only the authorized external
manuscript-edit subset, not the full ST-035 task or the planning package.
