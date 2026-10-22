# Schema 47: frozen data preparation and descriptive statistics v2

Format 47 adds a closed preparation confirmation to the existing analysis
workflow and a new `descriptive-statistics/2.0.0` method. Migration 047 performs
no DDL or historical rewrite. Formats 026–046 stay frozen; migration, read,
backup/restore and the writer ceiling advance together. Older writers must
reject format 47 before writing.

The local `workflow_analysis_preview` command reads only the selected managed
CSV/JSON revision. Complete counts and bounded examples are distinct. Invalid
syntax, exceeded resource limits, incomplete material parsing, ordinary missing
values and failed numeric conversion have distinct states and reasons. Only
complete readable input without uncovered conversion failures can establish a
valid prepared snapshot; ordinary missing values are retained under the frozen
rules. It sends no model request. A technical record number locates a record and never represents
a research subject or establishes observation independence.

The v2 method freezes the exact mapped columns, explicit no-group/no-subject
choices, field-scoped missing markers, strict decimal conversion, duplicate
policy and a structured dictionary. Meaning, measurement unit, observation
unit and sample unit are independently nullable. Meaning is bounded at 2048
characters and each unit at 128, consistently with downstream bindings.
Historical free-text data
dictionaries remain free text; they never establish a confirmed unit.

`config.preparation` and the execution identity commit the confirmation digest,
managed source digest and prepared snapshot digest. The confirmation also binds
the original digest, parser, exact artifact/revision and full method. Core
rebuilds this identity before Run creation, grant approval and dispatch. A
changed source/mapping/rule needs a new preparation confirmation and Run. The
prepared rows retain original record positions; missing subject IDs are retained
and cannot be deduplicated. Duplicate exclusion precedes valid/missing counts,
so original = retained + excluded, and retained = valid + missing.

The existing Job retains the actual input snapshot digest separately from the
prepared snapshot digest. Python reconstructs preparation from those frozen
rules; an independent implementation checks the actual process output. The
generated code, environment, source versions, preparation snapshot
(`preparation.json`), artifacts and reproduction package stay in the original
Run/candidate/manifest ledger. Approval, Grant, budget and isolation checks are
unchanged; uncertain executions are not replayed automatically.

Version 1 output keeps its original interpretation. Version 2 adds minimum,
maximum, median and sample standard deviation. Median is the middle ordered
value (the average of the two middle values for even n). Sample standard
deviation is sqrt(sum((x-mean)^2)/(n-1)); it is undefined below two valid values.
Empty/all-missing extrema and median are null, with explicit reasons. Zero
variance for a constant sample with n>=2 is zero. Existing empty sum remains
zero by the additive-identity convention; empty mean remains null.

Definitions: [NIST measures of location](https://www.itl.nist.gov/div898/handbook/eda/section3/eda351.htm)
and [NIST measures of scale](https://itl.nist.gov/div898/handbook/eda/section3/eda356.htm).
The same definitions and denominators apply overall and within groups. Values
remain finite and within the existing absolute 1e9 bound; no statistical method
or resource limit is expanded beyond this increment.

Independent execution verification remains exact for every v1 field and all v2
fields except `sampleStandardDeviation`. Only that v2 field (overall and groups)
allows 8 * IEEE-754 double epsilon * max(abs(actual), abs(expected)) plus eight
minimum-subnormal steps for final sqrt/libm rounding. Both operands must be
finite, and zero must match zero exactly; a positive tiny deviation cannot pass
as zero. The v2 calculation anchors and scales offsets before the compensated
two-pass sample variance to avoid avoidable square underflow, and averages the
middle values before division within the existing absolute 1e9 input bound.
Values and results use IEEE-754 binary64 precision. This numerical implementation
check is separate from all researcher-defined W04 reproduction tolerances.

Historical v2 Jobs keep the exact generated code and code digest that actually
ran. Read validation recognizes only the exact initial v2 generator and the
current numerically stable generator for the frozen method, including their
distinct preallocated-output variant. New execution always emits the current
generator. An implementation repair cannot replace old executed code or make
its Results/manuscript provenance disappear. Version 1 and explicitly selected
custom Python/notebook code retain exact code identity checks; arbitrary edits
are never accepted as a historical generator.

Results metric bindings retain method version, units, effective denominator,
undefined reasons and exact execution provenance. W04 compares the selected
metric by its existing explicit scientific rules. For post-hoc v2 comparisons,
the researcher explicitly copies the completed Run's exact analysis workflow
into an unconfirmed contract draft, inspects the frozen settings, and saves a
new confirmed contract version. This preserves workflow revision, source
fragment, backend, dictionary, preparation and selected execution code; it never
rebuilds them from v1 defaults or starts another analysis. The compared code
digest comes from the verified execution manifest, not a newly generated
candidate. Manuscript Methods and the
local handoff index retain the same source/method/preparation relations.
Discovering a dependency does not authorize copying original data. Selective
updates keep unselected blocks, author explanations and historical identities.

The v2 Results projection requires `preparationCommitment` matching the actual
Job manifest. Its source digest must equal the selected managed input digest.
The actual input snapshot and the prepared snapshot retain distinct digest
fields. Missing mapped group labels form a real null bucket in v2 statistics;
an explicit `includeMissingGroup` selection produces bindings with
`groupKind: "missing"` and distinct IDs/field paths. The historical absence of
`groupKind` with `group: null` continues to mean overall. W04 preserves the same
explicit distinction; missing group labels cannot silently map to overall.
