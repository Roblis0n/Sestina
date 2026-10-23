# Schema 48: scientific figures and binary manuscript handoff

Format 48 stores immutable descriptive summary point figures in the existing
managed-material store. Migration 048 changes the format ceiling only; it
adds no tables and does not rewrite earlier migrations or research history.
Figures use the existing `analysis` artifact category, identified by their strict
`managedMaterial.figure` marker; the frozen SQL artifact-kind constraint stays intact.
Formats 026–047 retain their contracts. Migration, backup/restore and the
read/write ceiling advance together; older writers reject format 48.

The figure Kernel accepts only an exact verified Results source. Each figure
freezes that projection and its Run, Job, input, method, preparation and output
identities. It never reads raw CSV to recalculate statistics or starts another
analysis. Mean is available on historical v1 results; median and sample standard
deviation require the existing v2 metrics. Original precision is retained
separately from display rounding. An absent or undefined metric is not zero.

The only figure family is a linear numerical axis with independent categorical
summary points. The selected group identities and order are explicit, including
distinct overall, missing-group and literal-string identities. The optional
mean ±1 sample standard deviation range is off by default. It describes data
dispersion, not a standard error, confidence interval or significance test;
median has no standard-deviation range. Selected groups are distinct from rows
excluded by analysis preparation. Units, valid counts and sample definitions
remain attached to every point, with unknowns preserved.

The frozen document contains settings, source projection, bound plot data,
linear axis/layout, specification and renderer versions, SVG text, PNG pixels
and dimensions, and asset byte counts and SHA-256 digests. PNG is rendered from
the same SVG layout. Text is escaped, and generated SVG has no script, imported
HTML, external resources, remote fonts or personal absolute paths. Explicit
resource and numerical limits fail with an identifiable state rather than
dropping groups or silently truncating labels. Author captions and explanations
remain user-authored and are not scientifically verified by a numeric binding.

The current renderer records an available local font family in the SVG root
and rasterizes that same layout with pinned `@napi-rs/canvas` 0.1.100. CJK text
requires a supported local CJK font; absence is an explicit rendering failure,
not a successful image with missing glyphs. The root-font-family renderer is
versioned separately from the initial renderer, whose saved assets remain
readable without regeneration. SVG text remains editable and uses local font
fallbacks when viewed elsewhere; PNG freezes the actual pixels and dimensions.
The native renderer loads only when generating a preview. A loading failure
reports `render_failed` with `figure_renderer_unavailable`; ordinary Kernel
startup and frozen asset reads do not require that native renderer to load.
Limits are 32 selected groups, 192 UTF-8 bytes per label, precision 0–12,
1440×4096 maximum pixels, 768 KiB per SVG, 1 MiB per PNG, and 2 MiB per figure document.

Saving settings creates an immutable draft under a stable figure identity.
Formal adoption uses the existing Review, user authority, register-material or
append-revision effect, and receipt. The `figure:` request namespace and managed
figure marker are reserved to the Kernel. Prepare and commit revalidate the
source and frozen asset relationships. Reading adopted versions returns their
saved assets; later renderer changes cannot replace historical pixels.

Manuscript figure blocks reference exact adopted artifact/revision identities.
They retain numerical evidence, captions, alt text and author explanations
separately. Numbering follows manuscript block order. Selective updates require
explicit block choices, leave other blocks and author interpretations intact,
and preserve the prior version. A newer source is a review signal, not proof
that a historical figure was wrong. Forgotten, unavailable, cross-project or
corrupt dependencies cannot be reused through a cached figure.

The handoff preview binds the selected adopted manuscript revision and every
exported file. Figure SVG/PNG assets, specifications and plot data accompany the
existing Markdown and provenance index. Markdown uses package-relative paths.
Dependency discovery does not authorize copying original data or attachments.
New text files use explicit `utf8` encoding and `text`; binary files use canonical
`base64` encoding and `base64`. Byte limits and digests apply to decoded bytes,
not encoded string length. Historical text-only callers remain readable.

Native saving revalidates the frozen preview, writes a temporary file, checks
its actual bytes and archive contents, atomically publishes it, and verifies the
final read-back. Cancellation or failure preserves the manuscript, figure
history and prior destination. Individual adopted SVG and PNG exports use the
same staged-write mechanism and exact source revalidation.

This format does not add arbitrary SVG/HTML import, generic chart code,
statistical inference, new analysis execution backends or Office exports.
