import {
  ANALYSIS_LIMITS,
  AgentFault,
  KernelFault,
  agentFail,
  buildResultsBindings,
  kernelInteger,
  kernelRecord,
  type AnalysisMethodV2,
  type ResultsNumericBinding,
  type ResultsSourceProjection,
  type ResultsSourceRef,
} from "@sestina/research";
import { withReadSnapshot } from "@sestina/storage";
import { displayTableJoinCell, inspectAnalysisTableJoinRelation, resolveAnalysisTableJoinRelation } from "./kernel-analysis-table-join.js";
import { verifyAnalysisPreparation } from "./kernel-analysis-preparation.js";
import { KernelMaterials, MaterialFault, withMaterialVerificationScope } from "./kernel-materials.js";
import { KernelResults } from "./kernel-results.js";

type Relation = ReturnType<typeof inspectAnalysisTableJoinRelation>;
type RelationSide = Relation["old"];
type Difference = Relation["differences"][number] |
  "method_id" | "method_version" | "value_column" | "group_column" | "subject_column" |
  "missing_rule" | "duplicates_rule" | "seed" | "missing_markers" | "numeric_conversion" |
  "value_meaning" | "unit" | "observation_unit" | "sample_unit" | "data_dictionary" |
  "backend" | "output_incomplete";

export interface ComparisonSide extends RelationSide {
  runId: string;
  sourceRef: ResultsSourceRef;
}
export interface Candidate extends RelationSide {
  runId: string;
  sourceRef: ResultsSourceRef | null;
  status: "ready" | "incompatible" | "incomplete";
  differences: Difference[];
}
interface RowSide {
  effectiveRows: number;
  mean: number | null;
  reason: "group_absent" | "no_valid_values" | null;
}
export interface ComparisonRow {
  kind: "overall" | "group" | "missing";
  group: string | null;
  presence: "both" | "old_only" | "new_only";
  before: RowSide;
  after: RowSide;
  delta: { effectiveRows: number; mean: number | null; meanReason: "group_absent" | "no_valid_values" | "numerical_range" | null };
}
interface BindingPair { count?: ResultsNumericBinding; mean?: ResultsNumericBinding }
interface BindingIndex { overall: BindingPair; groups: Map<string | null, BindingPair> }

type DescriptiveSource = Extract<ResultsSourceProjection, { method: AnalysisMethodV2 }>;

function assertDescriptive(source: ResultsSourceProjection): asserts source is DescriptiveSource {
  if (source.method.id !== "descriptive-statistics" || source.method.version !== "2.0.0")
    agentFail("unsupported_schema");
}

function exactValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(exactValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
      .map(([key, entry]) => [key, exactValue(entry)]));
  }
  return value;
}

function sameValue(a: unknown, b: unknown) {
  return JSON.stringify(exactValue(a)) === JSON.stringify(exactValue(b));
}

export function verifiedDescriptiveSource(results: KernelResults, ref: unknown): {
  source: DescriptiveSource; format: "csv" | "json";
} {
  const source = results.verifiedSource(ref);
  const run = results.runs.read(source.ref.runId);
  assertDescriptive(source);
  if (source.status !== "completed" || run.status !== "completed" ||
      source.ref.sourceKind !== "analysis-job" || source.ref.output.name !== "statistics.json" ||
      source.coverage.unprocessedRows !== 0 ||
      run.scope.workflow?.kind !== "analysis" || run.scope.workflow.config.backend !== "trusted_statistics" ||
      results.executionBackend(source) !== "sestina-fixed-statistics/1.0.0")
    agentFail("unsupported_schema");
  const format = run.scope.workflow.config.format;
  if (format !== "csv" && format !== "json") agentFail("unsupported_schema");
  return { source, format };
}

function supportedBaseline(results: KernelResults, ref: unknown) {
  const { source, format } = verifiedDescriptiveSource(results, ref);
  if (format !== "csv") agentFail("unsupported_schema");
  return source;
}

export function sourceDifferences(results: KernelResults, old: ResultsSourceProjection, next: ResultsSourceProjection): Difference[] {
  const differences: Difference[] = [];
  const before = old.method;
  const after = next.method;
  const add = (field: Difference, a: unknown, b: unknown) => { if (!sameValue(a, b)) differences.push(field); };
  add("method_id", before.id, after.id);
  add("method_version", before.version, after.version);
  if (before.id === "descriptive-statistics" && before.version === "2.0.0" &&
      after.id === "descriptive-statistics" && after.version === "2.0.0") {
    add("value_column", before.variables.value, after.variables.value);
    add("group_column", before.variables.group, after.variables.group);
    add("subject_column", before.variables.subject, after.variables.subject);
    add("missing_rule", before.missing, after.missing);
    add("duplicates_rule", before.duplicates, after.duplicates);
    add("seed", before.seed, after.seed);
    add("missing_markers", before.preparation.missingMarkers, after.preparation.missingMarkers);
    add("numeric_conversion", before.preparation.numericConversion, after.preparation.numericConversion);
    add("value_meaning", before.preparation.dictionary.valueMeaning, after.preparation.dictionary.valueMeaning);
    add("unit", before.preparation.dictionary.unit, after.preparation.dictionary.unit);
    add("observation_unit", before.preparation.dictionary.observationUnit, after.preparation.dictionary.observationUnit);
    add("sample_unit", before.preparation.dictionary.sampleUnit, after.preparation.dictionary.sampleUnit);
  }
  add("data_dictionary", old.dataDictionary, next.dataDictionary);
  const run = results.runs.read(next.ref.runId);
  if (next.ref.sourceKind !== "analysis-job" || next.ref.output.name !== "statistics.json" ||
      run.scope.workflow?.kind !== "analysis" || run.scope.workflow.config.backend !== "trusted_statistics" ||
      run.scope.workflow.config.format !== "csv" || results.executionBackend(next) !== "sestina-fixed-statistics/1.0.0")
    differences.push("backend");
  if (next.status !== "completed" || run.status !== "completed" || next.coverage.unprocessedRows !== 0)
    differences.push("output_incomplete");
  return differences;
}

function version(input: ResultsSourceRef["input"]) {
  return { artifactId: input.artifactId, revisionId: input.revisionId };
}

function sourceSide(source: ResultsSourceProjection, relation: RelationSide): ComparisonSide {
  return { ...relation, runId: source.ref.runId, sourceRef: source.ref };
}

function metricBindings(source: ResultsSourceProjection): BindingIndex {
  assertDescriptive(source);
  const groups = source.statistics.groups.flatMap(group => group.group === null ? [] : [group.group]);
  const missing = source.statistics.groups.some(group => group.group === null);
  const bindings = buildResultsBindings(source, ["nonmissingRows", "mean"], groups, missing);
  const index: BindingIndex = { overall: {}, groups: new Map() };
  for (const binding of bindings) {
    let pair: BindingPair;
    if (binding.group === null && binding.groupKind === undefined) pair = index.overall;
    else {
      pair = index.groups.get(binding.group) ?? {};
      index.groups.set(binding.group, pair);
    }
    if (binding.metric === "nonmissingRows") pair.count = binding;
    else if (binding.metric === "mean") pair.mean = binding;
  }
  return index;
}

function rowSide(index: BindingIndex, group: string | null, kind: ComparisonRow["kind"]): RowSide {
  const pair = kind === "overall" ? index.overall : index.groups.get(group);
  if (!pair && kind !== "overall") return { effectiveRows: 0, mean: null, reason: "group_absent" };
  const count = pair?.count, mean = pair?.mean;
  if (!count || !mean || count.rawValue === null) agentFail("result_unproven");
  if (mean.rawValue === null && mean.undefinedReason !== "no_valid_values") agentFail("result_unproven");
  return {
    effectiveRows: count.rawValue,
    mean: mean.rawValue,
    reason: mean.rawValue === null ? "no_valid_values" : null,
  };
}

export function comparisonRows(old: ResultsSourceProjection, next: ResultsSourceProjection): ComparisonRow[] {
  assertDescriptive(old);
  assertDescriptive(next);
  const before = metricBindings(old), after = metricBindings(next);
  const groups = new Set<string>();
  for (const source of [old, next]) for (const entry of source.statistics.groups) {
    if (entry.group !== null) groups.add(entry.group);
  }
  const missing = [old, next].some(source => source.statistics.groups.some(entry => entry.group === null));
  const targets: { kind: ComparisonRow["kind"]; group: string | null }[] = [
    { kind: "overall", group: null },
    ...[...groups].map(group => ({ kind: "group" as const, group })),
    ...(missing ? [{ kind: "missing" as const, group: null }] : []),
  ];
  return targets.map(({ kind, group }) => {
    const oldSide = rowSide(before, group, kind), nextSide = rowSide(after, group, kind);
    const presence = oldSide.reason === "group_absent" ? "new_only" as const
      : nextSide.reason === "group_absent" ? "old_only" as const : "both" as const;
    let mean: number | null = null;
    let meanReason: ComparisonRow["delta"]["meanReason"] = null;
    if (presence !== "both") meanReason = "group_absent";
    else if (oldSide.mean === null || nextSide.mean === null) meanReason = "no_valid_values";
    else {
      const difference = nextSide.mean - oldSide.mean;
      if (Number.isFinite(difference)) mean = difference;
      else meanReason = "numerical_range";
    }
    return {
      kind, group, presence, before: oldSide, after: nextSide,
      delta: { effectiveRows: nextSide.effectiveRows - oldSide.effectiveRows, mean, meanReason },
    };
  });
}

function sameReferenceArtifact(relation: Relation) {
  return !relation.differences.includes("reference_artifact");
}

export function analysisTableJoinResultChoices(materials: KernelMaterials, input: unknown): {
  candidates: Candidate[]; unavailable: { runId: string; reason: string }[];
} {
  const { resultRef, fixedSide } = kernelRecord(input, ["resultRef", "fixedSide"]);
  if (fixedSide !== undefined && fixedSide !== "old" && fixedSide !== "new") throw new KernelFault("invalid_record");
  return withReadSnapshot(materials.db, () => withMaterialVerificationScope(materials.db, materials.projectId, () => {
    const results = new KernelResults(materials.db, materials.projectId);
    const fixed = supportedBaseline(results, resultRef);
    const original = version(fixed.ref.input);
    const baseline = inspectAnalysisTableJoinRelation(materials, original, original);
    const sources = results.sources({}).sources;
    const artifacts = materials.list().artifacts;
    const derived = new Map<string, { tombstoned: boolean }>(artifacts.flatMap(artifact => artifact.revisions.flatMap(revision => {
      const join = revision.managedMaterial?.tableJoin;
      return join?.reference.artifactId === baseline.old.reference.artifactId
        ? [[`${artifact.id}:${revision.id}`, { tombstoned: Boolean(artifact.tombstone) }] as const] : [];
    })));
    const candidates: Candidate[] = [];
    const seenRuns = new Set<string>();
    const unavailable = new Map<string, string>();
    const inspect = (runId: string, target: { artifactId: string; revisionId: string }) => {
      const key = `${target.artifactId}:${target.revisionId}`;
      const entry = derived.get(key);
      if (!entry) return null;
      if (entry.tombstoned) {
        unavailable.set(runId, "material_unavailable");
        return null;
      }
      try {
        return fixedSide === "new"
          ? inspectAnalysisTableJoinRelation(materials, target, original)
          : inspectAnalysisTableJoinRelation(materials, original, target);
      } catch (error) {
        if (error instanceof MaterialFault) unavailable.set(runId, error.reasons[0] ?? "material_unavailable");
        else if (error instanceof AgentFault || error instanceof KernelFault) unavailable.set(runId, error.code);
        else throw error;
        return null;
      }
    };
    for (const source of sources) {
      if (source.ref.runId === fixed.ref.runId || source.ref.sourceKind !== "analysis-job" ||
          results.runs.read(source.ref.runId).status !== "completed" ||
          !derived.has(`${source.ref.input.artifactId}:${source.ref.input.revisionId}`)) continue;
      seenRuns.add(source.ref.runId);
      const relation = inspect(source.ref.runId, version(source.ref.input));
      if (!relation || !sameReferenceArtifact(relation)) continue;
      if (fixedSide === "new") {
        try { supportedBaseline(results, source.ref); }
        catch (error) {
          if (error instanceof AgentFault || error instanceof KernelFault) {
            unavailable.set(source.ref.runId, error.code);
            continue;
          }
          throw error;
        }
      }
      const differences: Difference[] = [...relation.differences, ...(fixedSide === "new"
        ? sourceDifferences(results, source, fixed) : sourceDifferences(results, fixed, source))];
      candidates.push({ ...(fixedSide === "new" ? relation.old : relation.next), runId: source.ref.runId, sourceRef: source.ref,
        status: differences.includes("output_incomplete") ? "incomplete" : differences.length ? "incompatible" : "ready",
        differences });
      unavailable.delete(source.ref.runId);
    }
    for (const run of results.runs.list()) {
      if (run.forgotten || run.status !== "completed" || run.id === fixed.ref.runId || seenRuns.has(run.id) || run.scope.workflow?.kind !== "analysis") continue;
      const sourceKey = run.scope.workflow.config.sourceKey;
      if (typeof sourceKey !== "string") continue;
      const [artifactId, revisionId] = sourceKey.split(":");
      if (!artifactId || !revisionId || !derived.has(`${artifactId}:${revisionId}`) ||
          !run.scope.materials.some(material => material.artifactId === artifactId && material.revisionId === revisionId)) continue;
      const relation = inspect(run.id, { artifactId, revisionId });
      if (!relation || !sameReferenceArtifact(relation)) continue;
      candidates.push({ ...(fixedSide === "new" ? relation.old : relation.next), runId: run.id, sourceRef: null, status: "incomplete",
        differences: [...relation.differences, "output_incomplete"] });
    }
    const availableRuns = new Set(candidates.map(candidate => candidate.runId));
    return { candidates, unavailable: [...unavailable].flatMap(([runId, reason]) =>
      availableRuns.has(runId) ? [] : [{ runId, reason }]) };
  }));
}

export function compareAnalysisTableJoinResults(materials: KernelMaterials, input: unknown): {
  old: ComparisonSide; next: ComparisonSide; differences: Difference[]; rows: ComparisonRow[];
} {
  const value = kernelRecord(input, ["resultRef", "newSourceRef"]);
  return withReadSnapshot(materials.db, () => withMaterialVerificationScope(materials.db, materials.projectId,
    () => resolveComparison(materials, value).comparison));
}

function resolveComparison(materials: KernelMaterials, pair: Record<string, unknown>) {
  const results = new KernelResults(materials.db, materials.projectId);
  const old = supportedBaseline(results, pair.resultRef);
  const next = results.verifiedSource(pair.newSourceRef);
  const { relation, oldJoin, nextJoin } = resolveAnalysisTableJoinRelation(materials, version(old.ref.input), version(next.ref.input));
  const differences: Difference[] = [...relation.differences, ...sourceDifferences(results, old, next)];
  const comparison = {
    old: sourceSide(old, relation.old), next: sourceSide(next, relation.next), differences,
    rows: differences.length ? [] : comparisonRows(old, next),
  };
  return { results, comparison, oldJoin, nextJoin, oldSource: old, nextSource: next };
}

export type TableJoinObservationGroup =
  { kind: "group"; group: string } | { kind: "missing"; group: null };
type TableJoinObservationTarget = TableJoinObservationGroup | { kind: "overall"; group: null };

export function parseTableJoinObservationGroup(input: unknown): TableJoinObservationGroup {
  const { kind, group } = kernelRecord(input, ["kind", "group"]);
  if (kind === "missing" && group === null) return { kind, group };
  if (kind === "group" && typeof group === "string" && group.length > 0 && group.length <= 512) return { kind, group };
  throw new KernelFault("invalid_record");
}

export function parseTableJoinObservationTarget(input: unknown): TableJoinObservationTarget {
  const value = kernelRecord(input, ["kind", "group"]);
  if (value.kind === "overall" && value.group === null) return { kind: "overall", group: null };
  return parseTableJoinObservationGroup(input);
}

export function verifiedPreparedObservations(materials: KernelMaterials, results: KernelResults, ref: ResultsSourceRef) {
  const { scope } = results.runs.read(ref.runId);
  const key = scope.workflow?.config.sourceKey;
  if (typeof key !== "string" || key.split(":").slice(0, 2).join(":") !== [ref.input.artifactId, ref.input.revisionId].join(":"))
    agentFail("source_changed");
  const prepared = verifyAnalysisPreparation(materials.db, materials.projectId, scope)?.prepared;
  if (prepared?.status !== "ready" || prepared.sourceDigest !== ref.inputSnapshotDigest ||
      prepared.methodDigest !== ref.methodDigest) agentFail("source_changed");
  const retained = new Map(prepared.retainedRows.map(row => [row.sourceRecord, row]));
  const duplicates = new Map(prepared.excludedDuplicates.map(row => [row.sourceRecord, row.firstSourceRecord]));
  const read = (record: number, referenceRecord: number | null) => {
    const duplicateOf = duplicates.get(record) ?? null;
    // Preparation only drops exact matches of subject, group and numeric value.
    const row = retained.get(duplicateOf ?? record) ?? agentFail("result_unproven");
    const status = duplicateOf !== null ? "duplicate" as const : row.value === null ? "missing_value" as const : "included" as const;
    return { subject: row.subject, group: row.group, value: row.value, status, referenceRecord, duplicateOf };
  };
  return { prepared, read };
}

/** Keep the original comparison and manuscript projections free of subject identifiers. */
export function preparedObservations(materials: KernelMaterials, results: KernelResults, ref: ResultsSourceRef) {
  const { read } = verifiedPreparedObservations(materials, results, ref);
  return (record: number, referenceRecord: number | null) => {
    const { group, value, status, duplicateOf } = read(record, referenceRecord);
    return { group, value, status, referenceRecord, duplicateOf };
  };
}

function observationDetails<T extends TableJoinObservationTarget>(materials: KernelMaterials, value: Record<string, unknown>, group: T) {
  const { results, comparison, oldJoin, nextJoin, oldSource, nextSource } = resolveComparison(materials, value);
  assertDescriptive(oldSource);
  assertDescriptive(nextSource);
  if (comparison.differences.length || oldJoin.rows.length !== nextJoin.rows.length) agentFail("relation_mismatch");
  if (oldJoin.rows.length !== oldSource.statistics.inputRows || nextJoin.rows.length !== nextSource.statistics.inputRows)
    agentFail("result_unproven");
  const summary = comparison.rows.find(row => row.kind === group.kind && row.group === group.group) ?? agentFail("relation_mismatch");
  const beforeRow = preparedObservations(materials, results, comparison.old.sourceRef);
  const afterRow = preparedObservations(materials, results, comparison.next.sourceRef);
  const describe = (side: ReturnType<typeof beforeRow>) => {
    const inGroup = group.kind === "overall" || side.group === group.group;
    const counted = inGroup && side.status === "included";
    const reason = counted ? "included" as const : !inGroup
      ? side.referenceRecord === null ? "unmatched_reference" as const : "other_group" as const
      : side.status;
    return { ...side, counted, reason };
  };
  const rows = [];
  let beforeEffectiveRows = 0, afterEffectiveRows = 0, beforeSum = 0, afterSum = 0;
  for (const [index, old] of oldJoin.rows.entries()) {
    const next = nextJoin.rows[index];
    if (!next || old.observationRecord !== index + 1 || next.observationRecord !== old.observationRecord || next.key !== old.key)
      agentFail("result_unproven");
    const before = describe(beforeRow(old.observationRecord, old.referenceRecord));
    const after = describe(afterRow(next.observationRecord, next.referenceRecord));
    if (group.kind !== "overall" && before.group !== group.group && after.group !== group.group) continue;
    if (before.counted) {
      if (before.value === null) agentFail("result_unproven");
      beforeEffectiveRows++;
      beforeSum += before.value;
    }
    if (after.counted) {
      if (after.value === null) agentFail("result_unproven");
      afterEffectiveRows++;
      afterSum += after.value;
    }
    rows.push({ observationRecord: old.observationRecord, key: old.key, before, after });
  }
  if (beforeEffectiveRows !== summary.before.effectiveRows || afterEffectiveRows !== summary.after.effectiveRows)
    agentFail("result_unproven");
  const matchesMean = (sum: number, count: number, expected: number | null) => {
    if (!count) return expected === null;
    if (expected === null) return false;
    return Math.abs(sum / count - expected) <= 1e-12 * Math.max(1, Math.abs(expected));
  };
  if (!matchesMean(beforeSum, beforeEffectiveRows, summary.before.mean) ||
      !matchesMean(afterSum, afterEffectiveRows, summary.after.mean)) agentFail("result_unproven");
  return { group, old: comparison.old, next: comparison.next, beforeEffectiveRows, afterEffectiveRows, beforeSum, afterSum, rows };
}

export function analysisTableJoinObservationDetails(materials: KernelMaterials, input: unknown) {
  const value = kernelRecord(input, ["resultRef", "newSourceRef", "group"]);
  const group = parseTableJoinObservationGroup(value.group);
  return withReadSnapshot(materials.db, () => withMaterialVerificationScope(materials.db, materials.projectId,
    () => observationDetails(materials, value, group)));
}

export function analysisTableJoinOverallObservationDetails(materials: KernelMaterials, input: unknown) {
  const value = kernelRecord(input, ["resultRef", "newSourceRef"]);
  return withReadSnapshot(materials.db, () => withMaterialVerificationScope(materials.db, materials.projectId,
    () => observationDetails(materials, value, { kind: "overall", group: null })));
}

export function analysisTableJoinObservations(materials: KernelMaterials, input: unknown) {
  const value = kernelRecord(input, ["resultRef", "newSourceRef", "group", "offset", "limit"]);
  const offset = value.offset === undefined ? 0 : value.offset;
  const limit = value.limit === undefined ? 20 : value.limit;
  kernelInteger(offset, 0);
  kernelInteger(limit, 1);
  if (offset > ANALYSIS_LIMITS.maxRows || limit > 50) throw new KernelFault("invalid_record");
  const group = parseTableJoinObservationTarget(value.group);
  return withReadSnapshot(materials.db, () => withMaterialVerificationScope(materials.db, materials.projectId, () => {
    const details = observationDetails(materials, value, group);
    const rows = details.rows.slice(offset, offset + limit).map(row => {
      const project = ({ group, value, status, referenceRecord, duplicateOf, counted, reason }: typeof row.before) =>
        ({ group, value, status, referenceRecord, duplicateOf, counted, reason });
      return { observationRecord: row.observationRecord, key: displayTableJoinCell(row.key, 128),
        before: project(row.before), after: project(row.after) };
    });
    return { offset, total: details.rows.length, beforeEffectiveRows: details.beforeEffectiveRows, afterEffectiveRows: details.afterEffectiveRows,
      ...(group.kind === "overall" ? { beforeSum: details.beforeSum, afterSum: details.afterSum } : {}), rows };
  }));
}
