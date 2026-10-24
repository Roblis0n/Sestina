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
again under parser `1.0.5` creates a separate candidate from stored `1.0.0`,
`1.0.1`, `1.0.2`, `1.0.3` or `1.0.4` snapshots; reading or resuming an old candidate never reparses or replaces it.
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

Supported DOCX changes are text in the product's paragraphs, headings, lists and
rectangular tables, plus mapped caption/interpretation text. Display formatting
is not imported as research content. Missing, duplicated or moved anchors,
unsupported structural changes, comments, unaccepted revisions, complex tables,
equations, embedded objects and image replacements remain explicit unresolved
items. ZIP paths, sizes, compression, XML and relationships are bounded and
validated. Word, macros, fields, external relationships and remote resources are
never executed by product import. Word is used only for development acceptance;
arbitrary Office round trips and preservation of all Word formatting or revision
semantics are not claimed. PDF remains an export format only.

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
