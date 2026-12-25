import { decodeAnalysisTableJoinComparisonRows, type AnalysisTableJoinComparisonRowDto } from "./analysis-table-join-dto.js";
import { decodeAnalysisUnitsEvidence, sameAnalysisRun, type AnalysisUnitsEvidenceDto } from "./analysis-units-dto.js";
import { decodeLocalJson } from "./kernel-dto.js";
import type { ResultsSourceRefDto } from "./results-dto.js";
import { decodeAnalysisMethod } from "./workflow-dto.js";

export interface CorrectionVersionKey { artifactId: string; revisionId: string }
export interface CorrectionVersionDto extends CorrectionVersionKey { name: string; version: number; digest: string }
export interface CorrectionRecordDto { record: number; line: number; endLine: number; values: string[] }
export interface CorrectionPageDto { observation: CorrectionVersionDto; columns: string[]; rows: CorrectionRecordDto[]; offset: number; rowTotal: number }
export interface CorrectionInput {
  observation: CorrectionVersionKey; record: number; column: string; original: string; replacement: string; reason: string;
}
export interface ObservationCorrectionDto extends CorrectionInput {
  observation: CorrectionVersionDto; line: number; endLine: number; rowTotal: number; outputDigest: string;
  confirmationDigest: string; candidateId: string | null; corrected: CorrectionVersionDto | null; reviewId: string | null; current: boolean;
}
export type CorrectionRefs = [ResultsSourceRefDto, ResultsSourceRefDto];
export interface CorrectionPairDto { observation: CorrectionVersionDto; beforeRefs: CorrectionRefs; references: [CorrectionVersionDto, CorrectionVersionDto] }
export interface CorrectionListDto {
  observations: CorrectionVersionDto[]; corrections: ObservationCorrectionDto[]; pairs: CorrectionPairDto[];
  unavailable: { id: string; reason: string }[];
}
export interface CorrectionSideDto {
  reference: CorrectionVersionDto; rule: { observationKey: string; referenceKey: string; columns: { referenceColumn: string; outputColumn: string }[] };
  method: ReturnType<typeof decodeAnalysisMethod>; counts: Record<string, number>; dataDictionary: Record<string, string>;
  joinCandidateId: string | null; joinReviewId: string | null; table: CorrectionVersionDto | null;
  runId: string | null; runStatus: string | null; canReplace: boolean; reason: string | null; sourceRef: ResultsSourceRefDto | null;
  rows: AnalysisTableJoinComparisonRowDto[]; beforeUnits: AnalysisUnitsEvidenceDto[]; afterUnits: AnalysisUnitsEvidenceDto[];
  beforeSum: number; afterSum: number | null;
  preparation: { originalRecords: number; retainedRecords: number; excludedDuplicateRecords: number; retainedValidValues: number; retainedMissingValues: number } | null;
}
export interface CorrectionPlanDto {
  correction: ObservationCorrectionDto; beforeRefs: CorrectionRefs; confirmationDigest: string;
  sides: [CorrectionSideDto, CorrectionSideDto]; complete: boolean; afterRefs: CorrectionRefs | null;
}

function invalid(): never { throw Error("invalid_observation_correction_projection"); }
export function correctionObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid();
  return value as Record<string, unknown>;
}
export function correctionText(value: unknown): string { return typeof value === "string" ? value : invalid(); }
export function correctionId(value: unknown): string {
  const text = correctionText(value);
  return /^[A-Za-z0-9_.:-]{1,256}$/u.test(text) ? text : invalid();
}
export function correctionDigest(value: unknown): string { const text = correctionText(value); return /^[a-f0-9]{64}$/u.test(text) ? text : invalid(); }
export function correctionCount(value: unknown): number { return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : invalid(); }
export function correctionNumber(value: unknown): number { return typeof value === "number" && Number.isFinite(value) ? value : invalid(); }
export function correctionBoolean(value: unknown): boolean { return typeof value === "boolean" ? value : invalid(); }
export function correctionNullable<T>(value: unknown, decode: (value: unknown) => T): T | null { return value === null ? null : decode(value); }
export function correctionArray<T>(value: unknown, decode: (value: unknown) => T): T[] { return Array.isArray(value) ? value.map(decode) : invalid(); }
function pair<T>(value: unknown, decode: (value: unknown) => T): [T, T] {
  if (!Array.isArray(value) || value.length !== 2) invalid();
  return [decode(value[0]), decode(value[1])];
}
export function correctionVersionKey(value: unknown): CorrectionVersionKey {
  const row = correctionObject(value);
  return { artifactId: correctionId(row.artifactId), revisionId: correctionId(row.revisionId) };
}
export function sameCorrectionVersion(a: CorrectionVersionKey, b: CorrectionVersionKey) {
  return a.artifactId === b.artifactId && a.revisionId === b.revisionId;
}
function version(value: unknown): CorrectionVersionDto {
  const row = correctionObject(value), number = correctionCount(row.version);
  if (!number) invalid();
  return { ...correctionVersionKey(row), name: correctionText(row.name), version: number, digest: correctionDigest(row.digest) };
}
export function correctionSource(value: unknown): ResultsSourceRefDto {
  const row = correctionObject(value), input = correctionObject(row.input), output = correctionObject(row.output);
  if (row.sourceKind !== "analysis-job" || row.schemaVersion !== "1.0.0" || output.name !== "statistics.json") invalid();
  for (const id of [row.runId, row.projectId, row.jobAttemptId, row.ownerTaskId, row.ownerAgentId, output.candidateId]) correctionId(id);
  for (const hash of [row.executionIdentity, row.manifestDigest, row.inputSnapshotDigest, row.methodDigest, input.digest, input.originalDigest, output.digest]) correctionDigest(hash);
  correctionCount(row.grantRevision); correctionCount(row.goalRevision); correctionCount(output.bytes);
  correctionVersionKey(input);
  if (input.parser !== "csv-parse/6.1.0" && input.parser !== "csv-parse/6.1.0+sestina/1") invalid();
  return row as ResultsSourceRefDto;
}
function refs(value: unknown): CorrectionRefs { return pair(value, correctionSource); }
function physicalLocation(row: Record<string, unknown>) {
  const record = correctionCount(row.record), line = correctionCount(row.line), endLine = correctionCount(row.endLine);
  if (record < 1 || line < 2 || endLine < line) invalid();
  return { record, line, endLine };
}

export function decodeCorrectionPage(value: unknown): CorrectionPageDto {
  const row = correctionObject(decodeLocalJson(value)), observation = version(row.observation);
  const columns = correctionArray(row.columns, correctionText), offset = correctionCount(row.offset), rowTotal = correctionCount(row.rowTotal);
  if (!columns.length || new Set(columns).size !== columns.length) invalid();
  const rows = correctionArray(row.rows, raw => {
    const cell = correctionObject(raw), location = physicalLocation(cell), values = correctionArray(cell.values, correctionText);
    if (values.length !== columns.length) invalid();
    return { ...location, values };
  });
  if (offset + rows.length > rowTotal || rows.some((row, index) => {
    const previous = rows[index - 1];
    return row.record !== offset + index + 1 || previous !== undefined && previous.endLine >= row.line;
  })) invalid();
  return { observation, columns, rows, offset, rowTotal };
}

function correction(value: unknown): ObservationCorrectionDto {
  const row = correctionObject(value), observation = version(row.observation), location = physicalLocation(row);
  const rowTotal = correctionCount(row.rowTotal), original = correctionText(row.original), replacement = correctionText(row.replacement), reason = correctionText(row.reason);
  const candidateId = correctionNullable(row.candidateId, correctionId), corrected = correctionNullable(row.corrected, version);
  const reviewId = correctionNullable(row.reviewId, correctionId), current = correctionBoolean(row.current);
  if (location.record > rowTotal || original === replacement || !reason.trim() || (!candidateId && (corrected || reviewId))) invalid();
  return { observation, ...location, column: correctionText(row.column), original, replacement, reason, rowTotal, candidateId, corrected, reviewId, current,
    outputDigest: correctionDigest(row.outputDigest), confirmationDigest: correctionDigest(row.confirmationDigest) };
}
export function decodeObservationCorrection(value: unknown): ObservationCorrectionDto { return correction(decodeLocalJson(value)); }
export function decodeCorrectionList(value: unknown): CorrectionListDto {
  const row = correctionObject(decodeLocalJson(value));
  return { observations: correctionArray(row.observations, version), corrections: correctionArray(row.corrections, correction),
    pairs: correctionArray(row.pairs, raw => {
      const item = correctionObject(raw);
      return { observation: version(item.observation), beforeRefs: refs(item.beforeRefs), references: pair(item.references, version) };
    }), unavailable: correctionArray(row.unavailable, raw => {
      const item = correctionObject(raw);
      return { id: correctionId(item.id), reason: correctionText(item.reason) };
    }) };
}
function side(value: unknown): CorrectionSideDto {
  const item = correctionObject(value), rule = correctionObject(item.rule), rows = correctionArray(item.rows, x => x);
  return { reference: version(item.reference), method: decodeAnalysisMethod(item.method),
    rule: { observationKey: correctionText(rule.observationKey), referenceKey: correctionText(rule.referenceKey), columns: correctionArray(rule.columns, raw => {
      const column = correctionObject(raw);
      return { referenceColumn: correctionText(column.referenceColumn), outputColumn: correctionText(column.outputColumn) };
    }) },
    counts: Object.fromEntries(Object.entries(correctionObject(item.counts)).map(([key, count]) => [key, correctionCount(count)])),
    dataDictionary: Object.fromEntries(Object.entries(correctionObject(item.dataDictionary)).map(([key, definition]) => [key, correctionText(definition)])),
    joinCandidateId: correctionNullable(item.joinCandidateId, correctionId), joinReviewId: correctionNullable(item.joinReviewId, correctionId),
    table: correctionNullable(item.table, version), runId: correctionNullable(item.runId, correctionId), runStatus: correctionNullable(item.runStatus, correctionText),
    canReplace: correctionBoolean(item.canReplace), reason: correctionNullable(item.reason, correctionText), sourceRef: correctionNullable(item.sourceRef, correctionSource),
    rows: rows.length ? decodeAnalysisTableJoinComparisonRows(rows) : [],
    beforeUnits: correctionArray(item.beforeUnits, decodeAnalysisUnitsEvidence), afterUnits: correctionArray(item.afterUnits, decodeAnalysisUnitsEvidence),
    preparation: correctionNullable(item.preparation, raw => {
      const prep = correctionObject(raw);
      return { originalRecords: correctionCount(prep.originalRecords), retainedRecords: correctionCount(prep.retainedRecords),
        excludedDuplicateRecords: correctionCount(prep.excludedDuplicateRecords), retainedValidValues: correctionCount(prep.retainedValidValues), retainedMissingValues: correctionCount(prep.retainedMissingValues) };
    }),
    beforeSum: correctionNumber(item.beforeSum), afterSum: correctionNullable(item.afterSum, correctionNumber) };
}
export function decodeCorrectionPlan(value: unknown): CorrectionPlanDto {
  const row = correctionObject(decodeLocalJson(value)), sides = pair(row.sides, side), beforeRefs = refs(row.beforeRefs);
  const complete = correctionBoolean(row.complete), afterRefs = correctionNullable(row.afterRefs, refs);
  if (complete !== Boolean(afterRefs)) invalid();
  for (const index of [0, 1] as const) {
    const { sourceRef, runId, beforeUnits, afterUnits } = sides[index];
    if (sourceRef && (sourceRef.runId !== runId || afterRefs && !sameAnalysisRun(sourceRef, afterRefs[index])) ||
        !sourceRef && afterRefs || beforeUnits.some(unit => !sameAnalysisRun(unit.sourceRef, beforeRefs[index])) ||
        afterUnits.some(unit => !sourceRef || !sameAnalysisRun(unit.sourceRef, sourceRef))) invalid();
  }
  return { correction: correction(row.correction), beforeRefs, confirmationDigest: correctionDigest(row.confirmationDigest), sides, complete, afterRefs };
}
