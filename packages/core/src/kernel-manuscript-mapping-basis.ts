import { agentFail, parseManuscriptMappingBasis, type ManuscriptMappingBasis,
  type OpinionAuthorVersionRef, type ResultsSourceProjection, type ResultsSourceRef } from "@sestina/research";
import { parse as parseCsv } from "csv-parse/sync";
import { compareAnalysisTableJoinResults, preparedObservations } from "./kernel-analysis-table-join-comparison.js";
import { resolveAnalysisTableJoinRelation } from "./kernel-analysis-table-join.js";
import { KernelMaterials } from "./kernel-materials.js";
import { KernelResults } from "./kernel-results.js";
import { referenceGroupChanges } from "./kernel-manuscript-executed-method-evidence.js";

/** The material parser's CSV records and line counters, checked against the execution snapshot. */
export function csvRecordStartLines(text: string, expected: { columns: readonly string[]; rows: readonly Record<string, unknown>[] }): number[] {
  try {
    const rows = parseCsv(text, { bom: true, skip_empty_lines: false, max_record_size: 2 * 1024 * 1024,
      relax_column_count: true, info: true }) as unknown as { record: string[]; info: { lines: number } }[];
    const expectedRows = [expected.columns, ...expected.rows.map(row => expected.columns.map(column => row[column]))];
    if (rows.length !== expectedRows.length || rows.some((row, index) => JSON.stringify(row.record) !== JSON.stringify(expectedRows[index]))) return [];
    return rows.map((_, index) => index === 0 ? 1 : (rows[index - 1]?.info.lines ?? 0) + 1);
  } catch { return []; }
}

/** Both references must come from the saved Results comparison associated with the methods block. */
export function projectManuscriptMappingBasis(input: {
  materials: KernelMaterials;
  version: OpinionAuthorVersionRef;
  sectionId: string;
  blockId: string;
  oldSourceRef: ResultsSourceRef;
  newSource: ResultsSourceProjection;
  key?: string;
  observationRecord?: number;
}) {
  const { materials, version, sectionId, blockId, oldSourceRef, newSource, key, observationRecord } = input;
  const newSourceRef = newSource.ref;
  const results = new KernelResults(materials.db, materials.projectId);
  const comparison = compareAnalysisTableJoinResults(materials, { resultRef: oldSourceRef, newSourceRef });
  if (comparison.differences.length) agentFail("relation_mismatch");
  const sourceVersion = (ref: ResultsSourceRef) => ({ artifactId: ref.input.artifactId, revisionId: ref.input.revisionId });
  const { relation, oldJoin, nextJoin } = resolveAnalysisTableJoinRelation(materials, sourceVersion(oldSourceRef), sourceVersion(newSourceRef));
  if (relation.differences.length || newSource.method.id !== "descriptive-statistics" || newSource.method.version !== "2.0.0") agentFail("relation_mismatch");
  const method = newSource.method;
  const rule = materials.read(sourceVersion(newSourceRef)).material.tableJoin?.rule ?? agentFail("relation_mismatch");
  const groupColumn = rule.columns.find(column => column.outputColumn === method.variables.group);
  if (!groupColumn) agentFail("relation_mismatch");
  const mappingChanges = referenceGroupChanges(oldJoin.reference, nextJoin.reference, rule.referenceKey, groupColumn.referenceColumn);
  const observationSource = materials.read({ artifactId: relation.next.observation.artifactId, revisionId: relation.next.observation.revisionId });
  const bytes = materials.blob(observationSource.material.original.digest, observationSource.material.original.bytes);
  let csvLines: number[] = [];
  try {
    if (observationSource.material.encoding !== "document") {
      const csv = new TextDecoder(observationSource.material.encoding, { fatal: true }).decode(bytes);
      csvLines = csvRecordStartLines(csv, { columns: nextJoin.observation.columns, rows: nextJoin.observation });
    }
  } catch { /* A logical record remains usable if its physical line is unavailable. */ }
  const prepared = preparedObservations(materials, results, newSourceRef);
  const groupValues = new Map<string | null, number[]>();
  const rowsByKey = new Map<string, { row: typeof nextJoin.rows[number]; data: ReturnType<typeof prepared> }[]>();
  for (const row of nextJoin.rows) {
    const data = prepared(row.observationRecord, row.referenceRecord);
    const keyed = rowsByKey.get(row.key) ?? [];
    keyed.push({ row, data }); rowsByKey.set(row.key, keyed);
    if (data.status === "included" && data.value !== null) {
      const values = groupValues.get(data.group) ?? [];
      values.push(data.value); groupValues.set(data.group, values);
    }
  }
  const statistics = (newSource as Extract<ResultsSourceProjection, { method: import("@sestina/research").AnalysisMethodV2 }>).statistics;
  const outputGroups = new Map(statistics.groups.map(group => [group.group, group]));
  const comparisonGroups = new Map(comparison.rows.filter(row => row.kind !== "overall").map(row => [row.group, row]));
  const verifiedGroups = new Set<string | null>();
  const changes = [];
  for (const { key: candidateKey, before, after, oldRecord, newRecord } of mappingChanges) {
    if (key !== undefined && candidateKey !== key) continue;
    const oldReference = { artifactId: relation.old.reference.artifactId, revisionId: relation.old.reference.revisionId,
      version: relation.old.reference.version, record: oldRecord };
    const newReference = { artifactId: relation.next.reference.artifactId, revisionId: relation.next.reference.revisionId,
      version: relation.next.reference.version, record: newRecord };
    const mapping = { key: candidateKey, before, after, oldReference, newReference };
    const observations: ManuscriptMappingBasis[] = [];
    for (const { row, data } of rowsByKey.get(candidateKey) ?? []) {
      if (observationRecord !== undefined && row.observationRecord !== observationRecord) continue;
      if (!verifiedGroups.has(data.group)) {
        const outputGroup = outputGroups.get(data.group);
        const summary = comparisonGroups.get(data.group);
        const values = groupValues.get(data.group) ?? [], sum = values.reduce((total, value) => total + value, 0);
        if (!outputGroup || summary?.after.effectiveRows !== values.length ||
            outputGroup.nonmissingRows !== values.length || outputGroup.sum !== sum ||
            outputGroup.mean !== (values.length ? sum / values.length : null)) agentFail("result_unproven");
        verifiedGroups.add(data.group);
      }
      observations.push(parseManuscriptMappingBasis({ version, sectionId, blockId, mapping,
        observation: { artifactId: relation.next.observation.artifactId, revisionId: relation.next.observation.revisionId,
          record: row.observationRecord, csvLine: csvLines[row.observationRecord] ?? null, value: data.value,
          group: data.group, status: data.status, referenceRecord: row.referenceRecord }, oldSourceRef, newSourceRef }));
    }
    changes.push({ ...mapping, observations });
  }
  return { version, sectionId, blockId, oldSourceRef, newSourceRef, changes };
}
