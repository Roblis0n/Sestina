import {
  ANALYSIS_LIMITS, AnalysisWorkflowError, KernelFault, agentFail, analysisSubjectFields, kernelBytesHash,
  kernelCanonicalJson, kernelInteger, kernelRecord, kernelSha, kernelText, parseResultsSourceRef,
  type AnalysisMethodV2, type ResultsSourceRef,
} from "@sestina/research";
import { withReadSnapshot } from "@sestina/storage";
import { executionSnapshot } from "./kernel-analysis-preparation.js";
import { analysisUnitUses, type AnalysisUnitUses } from "./kernel-analysis-unit-uses.js";
import { resolveAnalysisTableJoinRelation, type SourceVersion } from "./kernel-analysis-table-join.js";
import {
  parseTableJoinObservationTarget, verifiedDescriptiveSource, verifiedPreparedObservations,
} from "./kernel-analysis-table-join-comparison.js";
import {
  KernelMaterials, withMaterialVerificationMemo, withMaterialVerificationScope, type MaterialCandidate,
} from "./kernel-materials.js";
import { KernelResults } from "./kernel-results.js";

type Target = ReturnType<typeof parseTableJoinObservationTarget>;
interface RecordDetail {
  sourceRecord: number;
  referenceRecord: number | null;
  subject: string | null;
  group: string | null;
  value: number | null;
  status: "included" | "duplicate" | "missing_value";
  duplicateOf: number | null;
}
interface Contribution {
  subject: string;
  effectiveRows: number;
  mean: number | null;
}
export interface Supplement {
  candidateId: string;
  digest: string;
  createdAt: string;
  subjectMean: number;
  difference: number | null;
}
export interface AnalysisUnitsView {
  sourceRef: ResultsSourceRef;
  group: Target;
  method: AnalysisMethodV2;
  inputName: string;
  observation: (SourceVersion & { name: string }) | null;
  reference: (SourceVersion & { name: string; version: number }) | null;
  subjectField: string | null;
  subjectOrigin: "prepared" | "author" | "not_provided";
  subjectChoices: string[];
  inputRows: number;
  scopeRows: number;
  effectiveRows: number;
  excludedDuplicates: number;
  missingValues: number;
  missingGroups: number | null;
  unmatchedRows: number | null;
  missingSubjects: number | null;
  knownSubjects: number | null;
  distinctSubjects: number | null;
  recordMean: number | null;
  blockedReason: "subject_not_provided" | "missing_subject" | "no_valid_values" | null;
  preparedDigest: string;
  confirmationDigest: string;
  offset: number;
  subjectOffset: number;
  limit: number;
  rowTotal: number;
  rows: RecordDetail[];
  subjects: Contribution[];
  supplement: Supplement | null;
  uses?: AnalysisUnitUses;
}

const SCOPE = ["sourceRef", "group", "subjectField"];
const PAGE = ["offset", "subjectOffset", "limit", "rowsSubject"];
const OPERATION = "sestina-subject-means/1.0.0";
const NAME = "主体等权补充统计.json";
const PREFIX = "analysis-subject-means:";

function authorPrefix(sourceRef: ResultsSourceRef) {
  return PREFIX + kernelBytesHash(JSON.stringify(sourceRef)) + ":";
}

function snapshot<T>(materials: KernelMaterials, read: () => T): T {
  return withReadSnapshot(materials.db, () => withMaterialVerificationScope(materials.db, materials.projectId, read));
}

function page(view: AnalysisUnitsView, input: Record<string, unknown>): AnalysisUnitsView {
  const { offset = 0, subjectOffset = 0, limit = 20, rowsSubject } = input;
  kernelInteger(offset, 0);
  kernelInteger(subjectOffset, 0);
  kernelInteger(limit);
  if (offset > ANALYSIS_LIMITS.maxRows || subjectOffset > ANALYSIS_LIMITS.maxRows || limit > 50)
    throw new KernelFault("invalid_record");
  let rows = view.rows;
  if (rowsSubject !== undefined) {
    if (typeof rowsSubject !== "string" || !view.subjects.some(item => item.subject === rowsSubject))
      throw new KernelFault("invalid_record");
    rows = rows.filter(row => row.status === "included" && row.subject === rowsSubject);
  }
  return {
    ...view, offset, subjectOffset, limit, rowTotal: rows.length, rows: rows.slice(offset, offset + limit),
    subjects: view.subjects.slice(subjectOffset, subjectOffset + limit),
  };
}

function subjectFields(
  snapshotText: string, format: string, method: AnalysisMethodV2, selected: unknown,
  originalColumns: readonly string[] | undefined,
) {
  if (selected !== undefined) kernelText(selected, 128);
  try {
    const fields = analysisSubjectFields(snapshotText, format, method, selected);
    const choices = originalColumns ? fields.choices.filter(name => originalColumns.includes(name)) : fields.choices;
    if (method.variables.subject === null && selected !== undefined && !choices.includes(selected))
      throw new KernelFault("invalid_record");
    return { subjectChoices: choices, identifiers: fields.identifiers, subjectField: method.variables.subject ?? selected ?? null };
  } catch (error) {
    if (error instanceof AnalysisWorkflowError)
      agentFail(error.reason === "invalid_method" ? "invalid_record" : "result_unproven");
    throw error;
  }
}

/** Rebuild the full population for this executed output before applying any display filters. */
function population(materials: KernelMaterials, refInput: ResultsSourceRef, selected?: string) {
  const results = new KernelResults(materials.db, materials.projectId);
  const { source, format } = verifiedDescriptiveSource(results, refInput);
  const { ref, method, statistics } = source;
  const { artifactId, revisionId } = ref.input;
  const version = { artifactId, revisionId };
  const material = materials.read(version);
  const { prepared, read } = verifiedPreparedObservations(materials, results, ref);
  const preparedDigest = prepared.snapshotDigest ?? agentFail("result_unproven");
  if (preparedDigest !== source.preparationCommitment.snapshotDigest ||
      prepared.counts?.originalRecords !== statistics.inputRows ||
      prepared.retainedRows.length !== statistics.uniqueRows ||
      prepared.excludedDuplicates.length !== statistics.duplicateRows ||
      prepared.counts.retainedValidValues !== statistics.nonmissingRows ||
      prepared.counts.retainedMissingValues !== statistics.missingValueRows) agentFail("result_unproven");
  const join = material.material.tableJoin ? resolveAnalysisTableJoinRelation(materials, version, version) : null;
  if (join && (format !== "csv" || join.oldJoin.rows.length !== statistics.inputRows)) agentFail("result_unproven");
  const { subjectField, subjectChoices, identifiers } = subjectFields(
    executionSnapshot(material, format), format, method, selected, join?.oldJoin.observation.columns,
  );
  const subjectOrigin = method.variables.subject !== null ? "prepared" : subjectField === null ? "not_provided" : "author";
  if (identifiers && identifiers.length !== statistics.inputRows) agentFail("result_unproven");
  const all: RecordDetail[] = [];
  const groups = new Map(statistics.groups.map(summary => [summary.group, { summary, rows: [] as RecordDetail[] }]));
  for (let index = 0; index < statistics.inputRows; index++) {
    const sourceRecord = index + 1;
    const matched = join?.oldJoin.rows[index];
    if (join && matched?.observationRecord !== sourceRecord) agentFail("result_unproven");
    const row = read(sourceRecord, matched?.referenceRecord ?? null);
    const identifier = identifiers ? identifiers[index] : row.subject;
    if (identifier === undefined || identifier?.includes("\u0000")) agentFail("result_unproven");
    const subject = identifier?.trim() ? identifier : null;
    const details = { sourceRecord, ...row, subject };
    all.push(details);
    if (method.variables.group !== null) (groups.get(row.group) ?? agentFail("result_unproven")).rows.push(details);
  }
  const sourceRef = parseResultsSourceRef(JSON.parse(kernelCanonicalJson(ref)) as unknown);
  return {
    sourceRef, preparedDigest, method, statistics, all, groups, origin: join?.relation.old,
    subjectField, subjectOrigin, subjectChoices, inputName: material.material.name, inputCandidateId: material.material.candidateId,
  } as const;
}

function verifiedPopulation(materials: KernelMaterials, input: Record<string, unknown>) {
  const ref = parseResultsSourceRef(input.sourceRef), selected = input.subjectField;
  if (selected !== undefined) kernelText(selected, 128);
  const key = "analysis-units:" + kernelBytesHash(JSON.stringify([ref, selected]));
  return withMaterialVerificationMemo(materials.db, materials.projectId, key, () => population(materials, ref, selected));
}

function project(data: ReturnType<typeof population>, group: Target) {
  const {
    sourceRef, preparedDigest, method, statistics, origin,
    subjectField, subjectOrigin, subjectChoices, inputName, inputCandidateId,
  } = data;
  const { rows, summary } = group.kind === "overall" ? { rows: data.all, summary: statistics }
    : data.groups.get(group.group) ?? agentFail("relation_mismatch");
  const contributions = new Map<string, number>();
  let effectiveRows = 0, excludedDuplicates = 0, missingValues = 0, missingGroups = 0;
  let unmatchedRows = 0, missingSubjects = 0, sum = 0;
  for (const row of rows) {
    const { subject } = row;
    if (row.group === null) missingGroups++;
    if (origin && row.referenceRecord === null) unmatchedRows++;
    if (row.status === "duplicate") { excludedDuplicates++; continue; }
    if (row.value === null) { missingValues++; continue; }
    effectiveRows++;
    sum += row.value;
    if (subject === null) missingSubjects++;
    else contributions.set(subject, (contributions.get(subject) ?? 0) + 1);
  }
  if (rows.length - excludedDuplicates !== summary.uniqueRows || missingValues !== summary.missingValueRows ||
      effectiveRows !== summary.nonmissingRows || sum !== summary.sum ||
      (effectiveRows ? sum / effectiveRows : null) !== summary.mean) agentFail("result_unproven");

  const knownSubjects = subjectField === null ? null : contributions.size;
  const distinctSubjects = missingSubjects ? null : knownSubjects;
  const blockedReason = !effectiveRows ? "no_valid_values" : !subjectField ? "subject_not_provided"
    : missingSubjects ? "missing_subject" : null;
  // SourceRef is a validated, structured identity. Preserve exact Unicode group
  // and subject labels separately because kernelCanonicalJson normalizes strings.
  const recordsDigest = kernelBytesHash(JSON.stringify(rows));
  const operation = {
    operation: OPERATION, sourceRef, inputCandidateId, preparedDigest, group, subjectField, subjectOrigin, recordsDigest,
  };
  const confirmationDigest = kernelBytesHash(JSON.stringify(operation));
  const requestId = (subjectOrigin === "author" ? authorPrefix(sourceRef) : PREFIX) + confirmationDigest;
  const view: AnalysisUnitsView = {
    sourceRef, group, method, inputName,
    observation: origin ? { artifactId: origin.observation.artifactId, revisionId: origin.observation.revisionId,
      name: origin.observation.name } : null,
    reference: origin ? { artifactId: origin.reference.artifactId, revisionId: origin.reference.revisionId,
      name: origin.reference.name, version: origin.reference.version } : null,
    subjectField, subjectOrigin, subjectChoices, inputRows: statistics.inputRows, scopeRows: rows.length,
    effectiveRows, excludedDuplicates, missingValues, missingGroups: method.variables.group === null ? null : missingGroups,
    unmatchedRows: origin ? unmatchedRows : null, missingSubjects: subjectField === null ? null : missingSubjects,
    knownSubjects, distinctSubjects, recordMean: summary.mean, blockedReason, preparedDigest, confirmationDigest,
    offset: 0, subjectOffset: 0, limit: rows.length, rowTotal: rows.length, rows, supplement: null,
    subjects: [...contributions].map(([subject, count]) => ({ subject, effectiveRows: count, mean: null })),
  };
  return { view, operation, requestId };
}
function derive(materials: KernelMaterials, input: Record<string, unknown>) {
  const group = parseTableJoinObservationTarget(input.group);
  return project(verifiedPopulation(materials, input), group);
}
type Derived = ReturnType<typeof derive>;

/** Only run after explicit confirmation or to verify an existing managed result. */
function calculate(derived: Derived) {
  const { view, operation } = derived;
  if (view.blockedReason || !view.distinctSubjects || view.recordMean === null) agentFail("result_unproven");
  const totals = new Map<string, { sum: number; firstRecord: number }>();
  for (const row of view.rows) {
    if (row.status !== "included") continue;
    if (row.subject === null || row.value === null) agentFail("result_unproven");
    const total = totals.get(row.subject) ?? { sum: 0, firstRecord: row.sourceRecord };
    total.sum += row.value;
    totals.set(row.subject, total);
  }
  // Store contributions by logical record to avoid another copy of raw identifiers.
  const contributions = view.subjects.map(({ subject, effectiveRows }) => {
    const { sum, firstRecord } = totals.get(subject) ?? agentFail("result_unproven");
    return { firstRecord, effectiveRows, mean: sum / effectiveRows };
  });
  const subjectMean = contributions.reduce((sum, item) => sum + item.mean, 0) / view.distinctSubjects;
  const difference = subjectMean - view.recordMean;
  if (!Number.isFinite(subjectMean) || !Number.isFinite(difference)) agentFail("result_unproven");
  const result = {
    effectiveRows: view.effectiveRows, distinctSubjects: view.distinctSubjects, recordMean: view.recordMean,
    contributions, subjectMean, difference,
  };
  const text = JSON.stringify({ ...operation, confirmationDigest: view.confirmationDigest, confirmed: true, result });
  return { result, text };
}

function verifySaved(materials: KernelMaterials, derived: Derived, candidate: MaterialCandidate): AnalysisUnitsView {
  const { view, operation } = derived;
  const { material, id, createdAt } = candidate;
  const { result, text } = calculate(derived);
  if (material.name !== NAME || material.mode !== "text" ||
      material.derivedFromCandidateIds?.length !== 1 || material.derivedFromCandidateIds[0] !== operation.inputCandidateId ||
      material.original.digest !== kernelBytesHash(text) || material.parsed.digest !== material.original.digest ||
      materials.read({ candidateId: id }).text !== text) agentFail("result_unproven");
  const subjects = view.subjects.map((item, index) => ({
    ...item, mean: result.contributions[index]?.mean ?? agentFail("result_unproven"),
  }));
  const supplement = {
    candidateId: id, digest: material.original.digest, createdAt,
    subjectMean: result.subjectMean, difference: result.difference,
  };
  return { ...view, subjects, supplement };
}

function confirmed(materials: KernelMaterials, input: Record<string, unknown>) {
  kernelSha(input.confirmationDigest);
  const derived = derive(materials, input);
  if (derived.view.confirmationDigest !== input.confirmationDigest) agentFail("source_changed");
  return derived;
}

function savedView(materials: KernelMaterials, derived: Derived, candidateId?: string) {
  const candidate = materials.byRequest(derived.requestId);
  if (candidateId !== undefined && candidate?.id !== candidateId) agentFail("relation_mismatch");
  return candidate ? verifySaved(materials, derived, candidate) : derived.view;
}

function publicPage(materials: KernelMaterials, view: AnalysisUnitsView, input: Record<string, unknown>) {
  const result = page(view, input);
  if (!result.offset && !result.subjectOffset && input.rowsSubject === undefined)
    result.uses = analysisUnitUses(materials, result.sourceRef);
  return result;
}

export function analysisUnits(materials: KernelMaterials, input: unknown): AnalysisUnitsView {
  const value = kernelRecord(input, [...SCOPE, ...PAGE]);
  return snapshot(materials, () => publicPage(materials, savedView(materials, derive(materials, value)), value));
}

type Summary = Pick<AnalysisUnitsView, "group" | "sourceRef" | "reference" | "confirmationDigest" | "effectiveRows" |
  "subjectField" | "distinctSubjects" | "recordMean" | "supplement">;

function summarize(view: AnalysisUnitsView): Summary {
  const { group, sourceRef, reference, confirmationDigest, effectiveRows, subjectField, distinctSubjects, recordMean, supplement } = view;
  return { group, sourceRef, reference, confirmationDigest, effectiveRows, subjectField, distinctSubjects, recordMean, supplement };
}

/** One preparation and one pass over the records, even for many group choices.
 * No raw record or participant label enters the opinion choice list. */
export function analysisUnitSummaries(materials: KernelMaterials, sourceRef: ResultsSourceRef): Summary[] {
  return snapshot(materials, () => {
    const data = verifiedPopulation(materials, { sourceRef });
    const groups: Target[] = [{ kind: "overall", group: null }];
    for (const group of data.groups.keys())
      groups.push(group === null ? { kind: "missing", group } : { kind: "group", group });
    const summaries = groups.map(group => summarize(savedView(materials, project(data, group))));
    if (data.subjectOrigin === "not_provided") {
      // Discover only confirmed choices for this exact execution. Recompute each
      // from the original field, without giving earlier citations a new subject.
      const prefix = authorPrefix(data.sourceRef);
      const saved = materials.db.all<{ candidate_id: string }>(
        "SELECT candidate_id FROM research_material_candidates WHERE project_id=? AND status<>'forgotten' AND request_id LIKE ? ORDER BY rowid",
        materials.projectId, prefix + "%",
      );
      for (const item of saved) {
        const view = readCalculation(materials, item.candidate_id);
        if (view.subjectOrigin !== "author" || authorPrefix(view.sourceRef) !== prefix) agentFail("relation_mismatch");
        summaries.push(summarize(view));
      }
    }
    return summaries;
  });
}

/** Author-selected, unpaged projection. A later calculation must not change a historical record-only citation. */
export function analysisUnitsEvidence(materials: KernelMaterials, input: unknown): AnalysisUnitsView {
  const value = kernelRecord(input, [...SCOPE, "confirmationDigest", "candidateId"]);
  return snapshot(materials, () => {
    const derived = confirmed(materials, value);
    if (value.candidateId === undefined) return derived.view;
    kernelText(value.candidateId, 80);
    return savedView(materials, derived, value.candidateId);
  });
}

export async function runSubjectMeans(materials: KernelMaterials, input: unknown): Promise<AnalysisUnitsView> {
  const value = kernelRecord(structuredClone(input), [...SCOPE, "confirmationDigest", "confirmed"]);
  if (value.confirmed !== true) throw new KernelFault("authority_required");
  const derived = snapshot(materials, () => confirmed(materials, value));
  const { text } = calculate(derived);
  const candidate = await materials.intake({
    requestId: derived.requestId, name: NAME, mode: "text", text,
    derivedFromCandidateIds: [derived.operation.inputCandidateId],
  }, undefined, undefined, undefined, undefined, undefined, undefined, undefined, () => {
    // Parsing runs in a worker. Check the same source, scope and result again inside the write transaction.
    const checked = snapshot(materials, () => confirmed(materials, value));
    if (calculate(checked).text !== text) agentFail("source_changed");
  });
  return readSubjectMeans(materials, { candidateId: candidate.id });
}

export function readSubjectMeans(materials: KernelMaterials, input: unknown): AnalysisUnitsView {
  const value = kernelRecord(input, ["candidateId", ...PAGE]);
  return snapshot(materials, () => publicPage(materials, readCalculation(materials, value.candidateId), value));
}

function readCalculation(materials: KernelMaterials, candidateId: unknown): AnalysisUnitsView {
  kernelText(candidateId, 80);
  const saved = materials.read({ candidateId });
  if (saved.material.name !== NAME || saved.material.mode !== "text") agentFail("relation_mismatch");
  let raw: unknown;
  try { raw = JSON.parse(saved.text); } catch { return agentFail("result_unproven"); }
  const receipt = kernelRecord(raw, [
    "operation", "sourceRef", "inputCandidateId", "preparedDigest", "group", "subjectField", "subjectOrigin",
    "recordsDigest", "confirmationDigest", "confirmed", "result",
  ]);
  if (receipt.operation !== OPERATION || receipt.confirmed !== true) agentFail("unsupported_schema");
  return savedView(materials, confirmed(materials, receipt), candidateId);
}
