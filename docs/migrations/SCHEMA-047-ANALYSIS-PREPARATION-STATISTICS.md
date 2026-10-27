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

## Format 50 addendum: managed two-sample Welch inference

Migration `050-welch-two-sample` is a format gate over the same stores, without
DDL or historical record rewriting. The reader, copy-on-write migration,
backup/restore and writer ceiling advance together. A format49 writer must
reject a format50 project. Earlier descriptive methods, generated code and
frozen figure assets retain their original identities and interpretation.

The single new method is `welch-two-sample/1.0.0`, with algorithm identity
`sestina-welch/1.0.0`. Dispatch uses method **id and version**, including the
special handling of descriptive version1 output. Its closed contract freezes
one CSV/JSON input, one numeric outcome, one grouping column, distinct
`comparison.referenceGroup` and `comparison.comparisonGroup`, `keep_all`,
field-scoped missing markers and strict decimal conversion. Weights, pairing,
repeated measurements, clustering, variance pretesting, pooled tests, multiple
comparisons, regressions and causal analysis are unsupported. The method is
always a two-sided test of zero difference, with a fixed 95% Student-t interval.

Outcome meaning, measurement unit, observation unit and sample unit are
required. New Welch Run creation also requires a nonempty explanation for the
mapped grouping column in the existing `config.dataDictionary`. The exact
dictionary is committed in the execution identity and rechecked against the
Results projection; Methods and Results display that explanation. Historical
Runs with an absent explanation stay readable with that limitation, without
rewriting their dictionary or identity. `independence.design: "independent"`
and its nonempty rationale are
the researcher's explicit judgment; they do not establish independence as a
system finding. A supplied subject identifier is checked only among the final
included nonmissing observations: a missing identifier, repeated identifier or
cross-group identifier blocks execution. Without that column, `unitCheck` is
`not_provided`; technical row positions and exact duplicate-row detection never
stand in for this check. The prepared snapshot retains every source row and
separately records selected, unselected, missing and each group's valid counts,
the ordered groups, dictionary and researcher judgment. Other groups remain
visible in the exclusion flow and cannot enter the test silently.

Execution requires the existing isolated Python backend with
`standard_library_only`, and refuses custom code/notebooks for this managed
method. There is no runtime installation or new isolation profile. Student-t
tails use the regularized incomplete beta continued fraction adapted from the
MIT-licensed [jStat 1.9.6 special functions](https://github.com/jstat/jstat/blob/1.9.6/src/special.js).
The frozen generated Python carries attribution, the full license, convergence
bounds and a bounded inversion of that tail for the 95% critical value.
Python uses `math.lgamma`; the independent Kernel validator uses the frozen
JavaScript implementation. The exact generated code digest, method, preparation,
runtime identity, actual output bytes and artifact digests remain bound in the
existing Run/attempt manifest. Neither validator substitutes its computed
values for the actual Python output. Malformed JSON or a numerical mismatch
retains the original bounded output artifact and an explicit failed status;
it cannot become a verified statistic or Results source.

`statistics.welch` contains the ordered labels, estimability/reason, estimate,
standard error, Welch–Satterthwaite degrees of freedom, t, two-sided p,
`ci95.lower/upper`, and sample flow. Group statistics retain valid n, mean and
sample standard deviation. Fewer than two valid observations in either group,
both groups with zero variance and numerical failure are distinct unavailable
states with null inferential fields. One zero-variance group is estimable when
the other group supplies positive variance. Nonfinite input and the existing
absolute 1e9 input bound remain strict input failures. Unrepresentable tails,
collapsed intervals and failed convergence report numerical failure rather than
claiming p is exactly zero. Small representable contrast values use scientific
notation; raw binary64 values remain inspectable.

Independent development references are frozen in
`tests/agent-cycle/fixtures/welch-scipy-1.18.1.json`: SciPy1.18.1/NumPy2.4.6,
`ttest_ind(comparison, reference, equal_var=False, alternative="two-sided")`
and `confidence_interval(0.95)`. Extreme unit scales are normalized before the
independent reference calculation and transformed back, with the transformation
recorded. Reference acceptance uses relative error 2e-10 for t/df/p
and 2e-9 for CI, plus bounded subnormal allowances. Product output verification
uses relative error 2e-10 for non-count numeric fields (including p) plus eight
minimum-subnormal steps; integer flow/counts and zero remain exact. These are
numerical implementation tolerances, not researcher-defined scientific or W04
reproduction tolerances. The reference environment is not part of the product
Python runtime. See [NIST's formula](https://www.itl.nist.gov/div898/handbook/eda/section3/eda353.htm)
and [SciPy's documented parameters](https://docs.scipy.org/doc/scipy/reference/generated/scipy.stats.ttest_ind.html).

Results introduces separate contrast metrics (`meanDifference`, `standardError`,
`degreesOfFreedom`, `tStatistic`, `pTwoSided`, `ci95Lower`, `ci95Upper`). Their
bindings carry `contrast: {referenceGroup, comparisonGroup}` with `group: null`;
they cannot be interpreted as a single group's mean. `workflow_results_local`
creates an immutable local table/observation candidate from an exact verified
Welch source. It creates no analysis Run or Provider request. Its base and edits
use user-owned managed-material pointers on the actual analysis Run; the exact
Review envelope supplies the persistent Review link. It never fabricates a
runtime candidate. `workflow_results_sources.localDrafts` and the existing
`workflow_results_read` support recovery. Official adoption continues through
the existing Review and receipt. No p-value automatically becomes a scientific
or causal conclusion. W04 Welch reproduction mapping is explicitly unsupported.

The dedicated figure spec/plot kind is `welch-mean-difference-ci` and its
managed-material marker is `welch_mean_difference_ci`. A single point is the
comparison-minus-reference estimate, its interval is exactly the frozen 95% CI,
and the axis contains a zero reference line. The interval includes both bound
endpoint bindings, each group's n, direction, unit and inspectable raw values.
New Welch figures explicitly select `layoutVersion: "welch-publication/1"`,
using a 960px canvas, 20px group labels and at least 18px axis/value/notes text.
The exported document scales this canvas to its usable width; long labels wrap
and crowded numeric ticks are reduced. An absent layoutVersion preserves the
earlier 1440px layout exactly. Title/precision/layout changes create immutable
figure versions without another analysis. Historical figures are read from
their stored assets, never regenerated to alter history.

Manuscript Methods, tables, observation bindings and adopted figure blocks
retain the same ordered contrast and execution source. Selected Results and
figure updates use the existing difference/conflict/Review path; unselected
blocks and author explanations retain their prior values. Markdown, editable
DOCX, PDF and local handoff use the common verified projection. Figure handoff
entries retain the exact spec, plot data, SVG/PNG bytes and method/applicability
identity. This increment does not claim completion of W03/ST-025, general
method packages, installation or platform/release acceptance.
