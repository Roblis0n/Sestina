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
