import {
  agentFail,
  kernelHash,
  type AnalysisMethodV2,
  type AnalysisTableJoinRow,
  type MaterialSourceRef,
  type ResultsSourceProjection,
  type ResultsSourceRef,
} from "@sestina/research";
import { withReadSnapshot, type StorageDatabase } from "@sestina/storage";
import { verifyAnalysisPreparation } from "./kernel-analysis-preparation.js";
import {
  displayTableJoinCell,
  readAnalysisTableJoin,
  resolveAnalysisTableJoinRelation,
  type SourceVersion,
} from "./kernel-analysis-table-join.js";
import { compareAnalysisTableJoinResults, type ComparisonSide } from "./kernel-analysis-table-join-comparison.js";
import { KernelMaterials, withMaterialVerificationScope } from "./kernel-materials.js";
import { buildExecutedMethodText } from "./kernel-manuscript-method-text.js";
import { KernelResults } from "./kernel-results.js";

type DescriptiveSource = Extract<ResultsSourceProjection, { method: AnalysisMethodV2 }>;

export interface ManuscriptExecutedMethodEvidence {
  source: ResultsSourceProjection;
  sourceRefs: MaterialSourceRef[];
  evidence: {
    rulesMatch: boolean | null;
    sameObservations: boolean | null;
    observationCount: number;
    groupField: string | null;
    valueField: string;
    missingRule: string;
    duplicatesRule: string;
    numericConversion: string;
    missingMarkers: Record<string, string[]>;
    changesAvailable: boolean;
    changesCount: number;
    changesTruncated: boolean;
    changes: { key: string; before: string | null; after: string | null; truncated: boolean }[];
    comparison: { old: ComparisonSide; next: ComparisonSide; differences: string[] } | null;
  };
  suggestedText: string;
}

function checkedSource(results: KernelResults, projection: ResultsSourceProjection) {
  const actual = results.verifiedSource(projection.ref);
  if (kernelHash(actual) !== kernelHash(projection)) agentFail("source_changed");
  if (actual.method.id !== "descriptive-statistics" || actual.method.version !== "2.0.0" ||
      actual.status !== "completed" || actual.coverage.unprocessedRows !== 0 ||
      actual.ref.sourceKind !== "analysis-job" || actual.ref.output.name !== "statistics.json")
    agentFail("unsupported_schema");
  const run = results.runs.read(actual.ref.runId);
  if (run.status !== "completed" || run.scope.workflow?.kind !== "analysis" ||
      run.scope.workflow.config.backend !== "trusted_statistics" ||
      run.scope.workflow.config.format !== "csv" ||
      results.executionBackend(actual) !== "sestina-fixed-statistics/1.0.0")
    agentFail("unsupported_schema");
  const prepared = verifyAnalysisPreparation(results.materials.db, results.projectId, run.scope, results.runs)?.prepared;
  if (prepared?.status !== "ready" || prepared.sourceDigest !== actual.ref.inputSnapshotDigest ||
      prepared.methodDigest !== actual.ref.methodDigest ||
      kernelHash(run.scope.workflow.config.preparation) !== kernelHash(actual.preparationCommitment))
    agentFail("source_changed");
  return { source: actual as DescriptiveSource, prepared };
}

function materialAnchor(materials: KernelMaterials, version: SourceVersion): MaterialSourceRef {
  const material = materials.read(version);
  const fragment = material.fragments[0] ?? agentFail("source_parse_incomplete");
  const source = materials.read({ ...version, fragmentId: fragment.id });
  if (!source.sourceRef) agentFail("source_parse_incomplete");
  return { ...source.sourceRef, revisionId: version.revisionId };
}

export function referenceGroupChanges(
  oldRows: readonly Record<string, unknown>[],
  newRows: readonly Record<string, unknown>[],
  keyColumn: string,
  groupColumn: string,
) {
  const values = (rows: readonly Record<string, unknown>[]) => new Map(rows.flatMap((row, index) => {
    const key = row[keyColumn];
    const value = row[groupColumn];
    return typeof key === "string" && key !== "" && typeof value === "string" ? [[key, { value, record: index + 1 }] as const] : [];
  }));
  const before = values(oldRows);
  const after = values(newRows);
  return [...new Set([...before.keys(), ...after.keys()])].flatMap(key => {
    const previous = before.get(key), next = after.get(key);
    const oldValue = previous?.value ?? null, newValue = next?.value ?? null;
    return oldValue === newValue ? [] : [{ key, before: oldValue, after: newValue,
      oldRecord: previous?.record ?? null, newRecord: next?.record ?? null }];
  });
}

export function compareReferenceGroupValues(
  oldRows: readonly Record<string, unknown>[],
  newRows: readonly Record<string, unknown>[],
  keyColumn: string,
  groupColumn: string,
) {
  const allChanges = referenceGroupChanges(oldRows, newRows, keyColumn, groupColumn);
  const changes: ManuscriptExecutedMethodEvidence["evidence"]["changes"] = [];
  const changesCount = allChanges.length;
  for (const { key, before: oldValue, after: newValue } of allChanges.slice(0, 50)) {
    const keyDisplay = displayTableJoinCell(key, 128);
    const beforeDisplay = oldValue === null ? null : displayTableJoinCell(oldValue, 128);
    const afterDisplay = newValue === null ? null : displayTableJoinCell(newValue, 128);
    changes.push({ key: keyDisplay.value, before: beforeDisplay?.value ?? null, after: afterDisplay?.value ?? null,
      truncated: keyDisplay.truncated || beforeDisplay?.truncated === true || afterDisplay?.truncated === true });
  }
  return { changes, changesCount, changesTruncated: changesCount > changes.length || changes.some(change => change.truncated) };
}

export function referenceGroupMappingApplied(
  rows: readonly AnalysisTableJoinRow[],
  retainedRows: readonly { sourceRecord: number; group: string | null }[],
  key: string,
  group: string,
  groupColumnIndex: number,
): boolean {
  const retained = new Map(retainedRows.map(row => [row.sourceRecord, row]));
  return rows.some(row => row.key === key && row.attachedValues?.[groupColumnIndex] === group &&
    retained.get(row.observationRecord)?.group === group);
}

/** Recheck an explicitly selected table source and its optional comparison. */
export function readManuscriptExecutedMethodEvidence(
  db: StorageDatabase,
  projectId: string,
  source: ResultsSourceProjection,
  comparisonSource?: ResultsSourceRef,
): ManuscriptExecutedMethodEvidence {
  return withReadSnapshot(db, () => withMaterialVerificationScope(db, projectId, () => {
    const materials = new KernelMaterials(db, projectId);
    const results = new KernelResults(db, projectId);
    const checked = checkedSource(results, source);
    const selected = checked.source;
    const method = selected.method;
    const selectedMaterial = materials.read({ artifactId: selected.ref.input.artifactId, revisionId: selected.ref.input.revisionId });
    if (!selectedMaterial.material.tableJoin) {
      if (comparisonSource) agentFail("relation_mismatch");
      return {
        source: selected,
        sourceRefs: [],
        evidence: {
          rulesMatch: null, sameObservations: null, observationCount: selected.coverage.inputRows,
          groupField: method.variables.group, valueField: method.variables.value,
          missingRule: method.missing, duplicatesRule: method.duplicates,
          numericConversion: method.preparation.numericConversion,
          missingMarkers: method.preparation.missingMarkers,
          changesAvailable: false, changesCount: 0, changesTruncated: false, changes: [], comparison: null,
        },
        suggestedText: buildExecutedMethodText(selected),
      };
    }
    const join = readAnalysisTableJoin(materials, {
      artifactId: selected.ref.input.artifactId,
      revisionId: selected.ref.input.revisionId,
    });
    if (join.counts.observationRows !== selected.coverage.inputRows) agentFail("result_unproven");
    let changes: ManuscriptExecutedMethodEvidence["evidence"]["changes"] = [];
    let changesCount = 0, changesTruncated = false;
    let changesAvailable = false;
    let changedMappingApplied = false;
    let rulesMatch: boolean | null = null;
    let sameObservations: boolean | null = null;
    let comparison: ReturnType<typeof compareAnalysisTableJoinResults> | null = null;
    const versions: SourceVersion[] = [];
    if (comparisonSource) {
      const old = checkedSource(results, results.verifiedSource(comparisonSource)).source;
      comparison = compareAnalysisTableJoinResults(materials, { resultRef: old.ref, newSourceRef: selected.ref });
      const relation = resolveAnalysisTableJoinRelation(materials,
        { artifactId: old.ref.input.artifactId, revisionId: old.ref.input.revisionId },
        { artifactId: selected.ref.input.artifactId, revisionId: selected.ref.input.revisionId });
      const ruleDifferences = new Set([
        "method_id", "method_version", "value_column", "group_column", "subject_column", "missing_rule",
        "duplicates_rule", "seed", "missing_markers", "numeric_conversion", "value_meaning", "unit",
        "observation_unit", "sample_unit", "data_dictionary", "backend", "output_incomplete",
      ]);
      rulesMatch = !comparison.differences.some(difference => ruleDifferences.has(difference));
      sameObservations = !relation.relation.differences.includes("observation");
      const groupColumn = join.rule.columns.find(column => column.outputColumn === method.variables.group);
      if (groupColumn && !relation.relation.differences.includes("rule") &&
          !relation.relation.differences.includes("reference_artifact") &&
          !relation.relation.differences.includes("reference_version")) {
        ({ changes, changesCount, changesTruncated } = compareReferenceGroupValues(
          relation.oldJoin.reference, relation.nextJoin.reference, join.rule.referenceKey, groupColumn.referenceColumn));
        changesAvailable = true;
        const change = changes[0];
        if (changesCount === 1 && change && !change.truncated && change.before === null && change.after) {
          const groupIndex = join.rule.columns.findIndex(column => column.outputColumn === method.variables.group);
          changedMappingApplied = referenceGroupMappingApplied(
            relation.nextJoin.rows, checked.prepared.retainedRows, change.key, change.after, groupIndex);
        }
      }
      versions.push(comparison.old.reference);
    }
    versions.push(join.reference);
    const sourceRefs = versions.map(version => materialAnchor(materials, {
      artifactId: version.artifactId, revisionId: version.revisionId,
    }));
    const groupText = method.variables.group ? `按“${method.variables.group}”字段分组。` : "，不按字段分组。";
    const comparisonPrefix = comparison && rulesMatch && sameObservations
      ? `本次分析沿用第 ${comparison.old.reference.version} 版对照表所用的描述统计规则，对相同的 ${join.counts.observationRows} 条观测`
      : `本次描述统计以 ${join.counts.observationRows} 条观测为输入`;
    const duplicateText = method.duplicates === "keep_all" ? "重复记录均保留" : "主体、分组和数值相同的重复记录仅保留第一条";
    const parts = [
      `${comparisonPrefix}${groupText}`,
      `数值缺失时保留记录，该数值不计入统计，${duplicateText}。`,
    ];
    if (comparison && changedMappingApplied && changes[0]?.after) {
      parts.push(`按第 ${comparison.next.reference.version} 版对照表匹配${join.rule.observationKey}并补入分组，其中较第 ${comparison.old.reference.version} 版新增的映射将${join.rule.observationKey} ${changes[0].key} 归入${changes[0].after}组。`);
    } else if (comparison && changesAvailable && changesCount === 1 && !changes[0]?.truncated && changes[0]?.before === null && changes[0].after) {
      parts.push(`按第 ${comparison.next.reference.version} 版对照表匹配${join.rule.observationKey}并补入分组。第 ${comparison.next.reference.version} 版较第 ${comparison.old.reference.version} 版新增映射“${join.rule.observationKey} ${changes[0].key} → ${changes[0].after}”。`);
    } else if (method.variables.group && join.rule.columns.some(column => column.outputColumn === method.variables.group)) {
      const version = comparison?.next.reference.version;
      parts.push(`按${version ? `第 ${version} 版` : "所选"}对照表匹配${join.rule.observationKey}并补入分组。`);
    }
    return {
      source: selected,
      sourceRefs,
      evidence: {
        rulesMatch, sameObservations, observationCount: join.counts.observationRows,
        groupField: method.variables.group, valueField: method.variables.value,
        missingRule: method.missing, duplicatesRule: method.duplicates,
        numericConversion: method.preparation.numericConversion,
        missingMarkers: method.preparation.missingMarkers,
        changesAvailable, changesCount, changesTruncated, changes,
        comparison: comparison && { old: comparison.old, next: comparison.next, differences: comparison.differences },
      },
      suggestedText: comparison && rulesMatch && sameObservations ? parts.join("") : buildExecutedMethodText(selected),
    };
  }));
}
