import type {
  AnalysisTableJoinAnalysisChoices,
  AnalysisTableJoinPreview,
  AnalysisTableJoinReferenceChoices,
  AnalysisTableJoinReferenceImpact,
  AnalysisTableJoinSave,
  AnalysisTableJoinSource,
  AnalysisTableJoinVersion,
  AnalysisTableJoinVersionLabel,
} from "@sestina/application-ports";
import { decodeLocalJson } from "./kernel-dto.js";
import type { ResultsSourceRefDto } from "./results-dto.js";
import { decodeAnalysisMethod, type AnalysisMethodV2Dto } from "./workflow-dto.js";

export interface AnalysisTableJoinOriginalMethodDto {
  table: AnalysisTableJoinVersion;
  format: "csv";
  backend: "trusted_statistics";
  method: AnalysisMethodV2Dto;
  dataDictionary: Record<string, string>;
}

export const analysisTableJoinComparisonDifferences = [
  "observation", "rule", "reference_artifact", "reference_version",
  "method_id", "method_version", "value_column", "group_column", "subject_column",
  "missing_rule", "duplicates_rule", "seed", "missing_markers", "numeric_conversion",
  "value_meaning", "unit", "observation_unit", "sample_unit", "data_dictionary", "backend", "output_incomplete",
] as const;
export type AnalysisTableJoinComparisonDifference = typeof analysisTableJoinComparisonDifferences[number];

interface AnalysisTableJoinRunSourceDto {
  runId: string;
  output: AnalysisTableJoinSource;
  observation: AnalysisTableJoinSource;
  reference: AnalysisTableJoinVersionLabel;
}

export interface AnalysisTableJoinRunChoiceDto extends AnalysisTableJoinRunSourceDto {
  sourceRef: ResultsSourceRefDto | null;
  status: "ready" | "incompatible" | "incomplete";
  differences: AnalysisTableJoinComparisonDifference[];
}

export interface AnalysisTableJoinRunChoicesDto {
  candidates: AnalysisTableJoinRunChoiceDto[];
  unavailable: { runId: string; reason: string }[];
}

export function analysisTableJoinRunChoiceKey({ runId, sourceRef }: Pick<AnalysisTableJoinRunChoiceDto, "runId" | "sourceRef">) {
  return sourceRef === null ? runId : JSON.stringify([runId, sourceRef.jobAttemptId, sourceRef.output.candidateId]);
}

export interface AnalysisTableJoinComparisonSideDto extends AnalysisTableJoinRunSourceDto {
  runNumber?: number;
  sourceRef: ResultsSourceRefDto;
}

type MeanReason = "group_absent" | "no_valid_values" | "numerical_range";
export interface AnalysisTableJoinComparisonValuesDto {
  effectiveRows: number;
  mean: number | null;
  reason: Exclude<MeanReason, "numerical_range"> | null;
}

export interface AnalysisTableJoinComparisonRowDto {
  kind: "overall" | "group" | "missing";
  group: string | null;
  presence: "both" | "old_only" | "new_only";
  before: AnalysisTableJoinComparisonValuesDto;
  after: AnalysisTableJoinComparisonValuesDto;
  delta: { effectiveRows: number; mean: number | null; meanReason: MeanReason | null };
}

export interface AnalysisTableJoinComparisonDto {
  old: AnalysisTableJoinComparisonSideDto;
  next: AnalysisTableJoinComparisonSideDto;
  differences: AnalysisTableJoinComparisonDifference[];
  rows: AnalysisTableJoinComparisonRowDto[];
}

export type AnalysisTableJoinObservationGroupDto =
  { kind: "group"; group: string } | { kind: "missing"; group: null };
export type AnalysisTableJoinObservationTargetDto = AnalysisTableJoinObservationGroupDto | { kind: "overall"; group: null };

export type AnalysisTableJoinAuthorDecisionDto =
  { kind: "old_only" | "new" } | { kind: "comparison"; group: AnalysisTableJoinObservationGroupDto };

export interface AnalysisTableJoinAuthorReviewPreviewDto {
  previewHash: string;
  originalText: string;
  text: string;
  reason: string;
  decision: AnalysisTableJoinAuthorDecisionDto;
  beforeSourceRefs: ResultsSourceRefDto[];
  afterSourceRefs: ResultsSourceRefDto[];
}

export function decodeAnalysisTableJoinAuthorDecision(value: unknown): AnalysisTableJoinAuthorDecisionDto {
  const { kind, group } = record(value);
  if ((kind === "old_only" || kind === "new") && group === undefined) return { kind };
  if (kind !== "comparison") invalid();
  const selection = record(group);
  if (selection.kind === "missing" && selection.group === null) return { kind, group: { kind: "missing", group: null } };
  if (selection.kind === "group" && boundedText(selection.group, 512) && selection.group !== "")
    return { kind, group: { kind: "group", group: selection.group } };
  return invalid();
}

export function decodeAnalysisTableJoinAuthorReviewPreview(input: unknown): AnalysisTableJoinAuthorReviewPreviewDto {
  const value = record(decodeLocalJson(input));
  const { previewHash, originalText, text, reason, beforeSourceRefs, afterSourceRefs } = value;
  const decision = decodeAnalysisTableJoinAuthorDecision(value.decision);
  if (!digest(previewHash) || !boundedText(originalText, 32768) || !boundedText(text, 32768) ||
      !boundedText(reason, 4096) || !reason.trim() || !boundedList(beforeSourceRefs, 16) || beforeSourceRefs.length === 0 ||
      !boundedList(afterSourceRefs, 16) || afterSourceRefs.length === 0 ||
      (decision.kind === "comparison" && afterSourceRefs.length !== 2) ||
      (decision.kind === "new" && afterSourceRefs.length !== 1) ||
      (decision.kind === "old_only" && JSON.stringify(beforeSourceRefs) !== JSON.stringify(afterSourceRefs))) invalid();
  for (const raw of [...beforeSourceRefs, ...afterSourceRefs]) {
    const ref = record(raw);
    comparisonRef(ref, ref.runId, record(ref.input));
  }
  return value as unknown as AnalysisTableJoinAuthorReviewPreviewDto;
}

export interface AnalysisTableJoinObservationSideDto {
  group: string | null;
  value: number | null;
  status: "included" | "missing_value" | "duplicate";
  referenceRecord: number | null;
  duplicateOf: number | null;
  counted: boolean;
  reason: "included" | "missing_value" | "duplicate" | "other_group" | "unmatched_reference";
}

export interface AnalysisTableJoinObservationPageDto {
  beforeSum?: number;
  afterSum?: number;
  offset: number;
  total: number;
  beforeEffectiveRows: number;
  afterEffectiveRows: number;
  rows: {
    observationRecord: number;
    key: { value: string; truncated: boolean };
    before: AnalysisTableJoinObservationSideDto;
    after: AnalysisTableJoinObservationSideDto;
  }[];
}

export function decodeAnalysisTableJoinObservations(input: unknown): AnalysisTableJoinObservationPageDto {
  const value = record(decodeLocalJson(input));
  const { offset, total, beforeEffectiveRows, afterEffectiveRows, rows } = value;
  if ((value.beforeSum !== undefined || value.afterSum !== undefined) && (!finite(value.beforeSum) || !finite(value.afterSum))) invalid();
  if (!count(offset) || !count(total) || !count(beforeEffectiveRows) || !count(afterEffectiveRows) ||
      beforeEffectiveRows > total || afterEffectiveRows > total || !boundedList(rows, 50) ||
      rows.length > Math.max(0, total - offset)) invalid();
  let last = 0;
  for (const raw of rows) {
    const row = record(raw);
    if (!count(row.observationRecord) || row.observationRecord <= last) invalid();
    last = row.observationRecord;
    impactText(row.key);
    for (const rawSide of [row.before, row.after]) {
      const { group, value: numeric, status, referenceRecord, duplicateOf, counted, reason } = record(rawSide);
      if (!(group === null || (boundedText(group, 512) && group !== "")) || !(numeric === null || finite(numeric)) ||
          !(referenceRecord === null || (count(referenceRecord) && referenceRecord > 0)) ||
          !(status === "duplicate" ? count(duplicateOf) && duplicateOf > 0 && duplicateOf < last :
            duplicateOf === null && (status === "included" ? numeric !== null : status === "missing_value" && numeric === null)) ||
          typeof counted !== "boolean" || counted !== (reason === "included") ||
          (reason !== status && reason !== (referenceRecord === null ? "unmatched_reference" : "other_group"))) invalid();
    }
  }
  return value as unknown as AnalysisTableJoinObservationPageDto;
}

export interface AnalysisTableJoinDraftChoiceDto {
  target: AnalysisTableJoinVersion;
  runId: string;
  candidateId: string;
  draftId: string;
  writingGoal: string;
  version: number;
}

export interface AnalysisTableJoinDraftPreviewDto {
  previewHash: string;
  rows: AnalysisTableJoinComparisonRowDto[];
  beforeTable: string;
  afterTable: string;
}

function invalid(): never {
  throw Error("invalid_analysis_table_join_projection");
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid();
  return value as Record<string, unknown>;
}

function count(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function boundedText(value: unknown, limit: number): value is string {
  return typeof value === "string" && value.length <= limit;
}

function boundedList(value: unknown, limit: number): value is unknown[] {
  return Array.isArray(value) && value.length <= limit;
}

function versionIds(item: Record<string, unknown>) {
  if (typeof item.artifactId !== "string" || !item.artifactId ||
      typeof item.revisionId !== "string" || !item.revisionId) invalid();
}

function versionLabel(value: unknown) {
  const item = record(value);
  versionIds(item);
  if (typeof item.name !== "string" || !count(item.version) || item.version < 1) invalid();
}

function source(value: unknown) {
  const item = record(value);
  if (
    typeof item.artifactId !== "string" || typeof item.revisionId !== "string" ||
    typeof item.name !== "string" || !(item.newerRevisionId === null || typeof item.newerRevisionId === "string")
  ) invalid();
}

export function decodeAnalysisTableJoinAnalysisChoices(input: unknown): AnalysisTableJoinAnalysisChoices {
  const value = record(decodeLocalJson(input));
  if (!Array.isArray(value.versions) || !Array.isArray(value.unavailable)) invalid();
  const revisions = new Set<string>();
  for (const raw of value.versions) {
    const item = record(raw);
    versionIds(item);
    source(item);
    versionLabel(item.reference);
    const id = String(item.revisionId);
    if (revisions.has(id)) invalid();
    revisions.add(id);
  }
  for (const raw of value.unavailable) {
    const item = record(raw);
    versionIds(item);
    if (typeof item.name !== "string" || typeof item.reason !== "string" || !item.reason ||
        revisions.has(String(item.revisionId))) invalid();
    revisions.add(String(item.revisionId));
  }
  return value as unknown as AnalysisTableJoinAnalysisChoices;
}

export function decodeAnalysisTableJoinOriginalMethod(input: unknown): AnalysisTableJoinOriginalMethodDto {
  const value = record(decodeLocalJson(input));
  versionIds(record(value.table));
  const method = decodeAnalysisMethod(value.method);
  if (value.format !== "csv" || value.backend !== "trusted_statistics" ||
      method.id !== "descriptive-statistics" || method.version !== "2.0.0" ||
      Object.values(record(value.dataDictionary)).some(definition => typeof definition !== "string")) invalid();
  return value as unknown as AnalysisTableJoinOriginalMethodDto;
}

const digest = (value: unknown) => typeof value === "string" && /^[a-f0-9]{64}$/u.test(value);
const nonempty = (value: unknown) => typeof value === "string" && value.length > 0;
const finite = (value: unknown) => typeof value === "number" && Number.isFinite(value);

function comparisonSource(raw: unknown, requireRef: boolean) {
  const value = record(raw);
  const derived = record(value.output);
  source(derived);
  source(value.observation);
  versionLabel(value.reference);
  if (!nonempty(value.runId) || (value.runNumber !== undefined && (!count(value.runNumber) || value.runNumber < 1))) invalid();
  if (value.sourceRef === null && !requireRef) return value;
  comparisonRef(record(value.sourceRef), value.runId, derived);
  return value;
}

function comparisonRef(ref: Record<string, unknown>, runId: unknown, derived: Record<string, unknown>) {
  const input = record(ref.input);
  const output = record(ref.output);
  if (ref.schemaVersion !== "1.0.0" || ref.runId !== runId || ref.sourceKind !== "analysis-job" ||
      ![ref.runId, ref.projectId, ref.jobAttemptId, ref.ownerTaskId, ref.ownerAgentId, input.artifactId, input.revisionId, input.parser, output.candidateId].every(nonempty) ||
      ![ref.goalRevision, ref.grantRevision].every(count) ||
      ![ref.executionIdentity, ref.manifestDigest, ref.inputSnapshotDigest, ref.methodDigest, input.digest, input.originalDigest, output.digest].every(digest) ||
      input.artifactId !== derived.artifactId || input.revisionId !== derived.revisionId ||
      (output.name !== "statistics.json" && output.name !== "result.json") || !count(output.bytes) || output.bytes > 1_048_576) invalid();
}

function comparisonDifferences(raw: unknown) {
  if (!Array.isArray(raw) || new Set(raw).size !== raw.length ||
      raw.some(code => !(analysisTableJoinComparisonDifferences as readonly string[]).includes(String(code)))) invalid();
  return raw as AnalysisTableJoinComparisonDifference[];
}

export function decodeAnalysisTableJoinResultChoices(input: unknown): AnalysisTableJoinRunChoicesDto {
  const value = record(decodeLocalJson(input));
  if (!Array.isArray(value.candidates) || !Array.isArray(value.unavailable)) invalid();
  const runIds = new Set<unknown>();
  const sources = new Set<string>();
  for (const raw of value.candidates) {
    const item = comparisonSource(raw, false);
    const differences = comparisonDifferences(item.differences);
    const status = differences.includes("output_incomplete") ? "incomplete" : differences.length ? "incompatible" : "ready";
    const key = analysisTableJoinRunChoiceKey(item as unknown as AnalysisTableJoinRunChoiceDto);
    if (sources.has(key) || item.status !== status || (item.sourceRef === null && status !== "incomplete")) invalid();
    sources.add(key);
    runIds.add(item.runId);
  }
  for (const raw of value.unavailable) {
    const item = record(raw);
    if (!nonempty(item.runId) || !nonempty(item.reason) || runIds.has(item.runId)) invalid();
    runIds.add(item.runId);
  }
  return value as unknown as AnalysisTableJoinRunChoicesDto;
}

function comparisonValues(raw: unknown) {
  const value = record(raw);
  if (!count(value.effectiveRows) || (value.mean !== null && !finite(value.mean)) ||
      (value.mean === null
        ? value.effectiveRows !== 0 || !["group_absent", "no_valid_values"].includes(String(value.reason))
        : value.effectiveRows === 0 || value.reason !== null)) invalid();
  return value as unknown as AnalysisTableJoinComparisonValuesDto;
}

function comparisonRows(rows: unknown, hasDifferences: boolean) {
  if (!Array.isArray(rows) || hasDifferences === (rows.length > 0)) invalid();
  const groups = new Set<string>();
  for (const [index, raw] of rows.entries()) {
    const row = record(raw);
    const before = comparisonValues(row.before), after = comparisonValues(row.after);
    const delta = record(row.delta);
    const rowKey = JSON.stringify([row.kind, row.group]);
    const presence = before.reason === "group_absent" ? "new_only" : after.reason === "group_absent" ? "old_only" : "both";
    const difference = before.mean === null || after.mean === null ? null : after.mean - before.mean;
    const mean = difference !== null && Number.isFinite(difference) ? difference : null;
    const meanReason = mean !== null ? null : presence !== "both" ? "group_absent" : difference === null ? "no_valid_values" : "numerical_range";
    if (groups.has(rowKey) || !["overall", "group", "missing"].includes(String(row.kind)) ||
        (index === 0) !== (row.kind === "overall") || (row.kind === "overall" && presence !== "both") ||
        (row.kind === "group" ? typeof row.group !== "string" : row.group !== null) ||
        (before.reason === "group_absent" && after.reason === "group_absent") || row.presence !== presence ||
        delta.effectiveRows !== after.effectiveRows - before.effectiveRows || delta.mean !== mean || delta.meanReason !== meanReason) invalid();
    groups.add(rowKey);
  }
}

export function decodeAnalysisTableJoinComparisonRows(input: unknown): AnalysisTableJoinComparisonRowDto[] {
  comparisonRows(input, false);
  return input as AnalysisTableJoinComparisonRowDto[];
}

export function decodeAnalysisTableJoinComparisonBasis(input: unknown): Omit<AnalysisTableJoinComparisonDto, "rows"> {
  const value = record(decodeLocalJson(input));
  comparisonSource(value.old, true);
  comparisonSource(value.next, true);
  comparisonDifferences(value.differences);
  return value as unknown as Omit<AnalysisTableJoinComparisonDto, "rows">;
}

export function decodeAnalysisTableJoinComparison(input: unknown): AnalysisTableJoinComparisonDto {
  const basis = decodeAnalysisTableJoinComparisonBasis(input);
  const value = record(input);
  comparisonRows(value.rows, basis.differences.length > 0);
  return value as unknown as AnalysisTableJoinComparisonDto;
}

export function decodeAnalysisTableJoinDraftChoices(input: unknown): { choices: AnalysisTableJoinDraftChoiceDto[] } {
  const value = record(decodeLocalJson(input));
  if (!boundedList(value.choices, 10000)) invalid();
  const revisions = new Set<string>();
  for (const raw of value.choices) {
    const choice = record(raw), target = record(choice.target);
    versionIds(target);
    const key = JSON.stringify([target.artifactId, target.revisionId]);
    if (revisions.has(key) || ![choice.runId, choice.candidateId, choice.draftId, choice.writingGoal].every(nonempty) ||
        !count(choice.version) || choice.version < 1) invalid();
    revisions.add(key);
  }
  return value as unknown as { choices: AnalysisTableJoinDraftChoiceDto[] };
}

export function decodeAnalysisTableJoinDraftPreview(input: unknown): AnalysisTableJoinDraftPreviewDto {
  const value = record(decodeLocalJson(input));
  if (!digest(value.previewHash) || !boundedText(value.beforeTable, 1_048_576) || !boundedText(value.afterTable, 1_048_576)) invalid();
  comparisonRows(value.rows, false);
  return value as unknown as AnalysisTableJoinDraftPreviewDto;
}

function referenceRow(value: unknown) {
  const item = record(value);
  if (!count(item.referenceRecord) || !item.referenceRecord || !boundedText(item.key, 128) || typeof item.truncated !== "boolean") invalid();
}

export function decodeAnalysisTableJoinPreview(input: unknown): AnalysisTableJoinPreview {
  const value = record(decodeLocalJson(input));
  const rule = record(value.rule);
  const counts = record(value.counts);
  source(value.observation);
  source(value.reference);
  if (value.output !== null) source(value.output);
  if (
    value.schemaVersion !== "1.0.0" || value.kind !== "exact_text_many_to_one_left" ||
    !["ready", "conflict", "output_limit_exceeded"].includes(String(value.status)) ||
    !(value.confirmationDigest === null || (typeof value.confirmationDigest === "string" && /^[a-f0-9]{64}$/.test(value.confirmationDigest))) ||
    (value.status === "ready") !== (value.confirmationDigest !== null) ||
    !boundedText(rule.observationKey, 128) || !boundedText(rule.referenceKey, 128) ||
    !boundedList(rule.columns, 128) || !rule.columns.length ||
    !["observationRows", "referenceRows", "matchedRows", "unmatchedRows", "emptyKeyRows", "unusedReferenceRows"].every((key) => count(counts[key])) ||
    ![value.offset, value.rowTotal, value.conflictOffset, value.conflictTotal, value.unusedOffset].every(count) ||
    !boundedList(value.rows, 50) || !boundedList(value.conflicts, 50) || !boundedList(value.unusedReferences, 50)
  ) invalid();
  for (const raw of rule.columns) {
    const column = record(raw);
    if (!boundedText(column.referenceColumn, 128) || !boundedText(column.outputColumn, 128)) invalid();
  }
  for (const raw of value.rows) {
    const row = record(raw);
    if (
      !count(row.observationRecord) || !row.observationRecord ||
      !(row.referenceRecord === null || (count(row.referenceRecord) && row.referenceRecord > 0)) ||
      !["matched", "matched_empty_value", "unmatched", "empty_key", "duplicate_reference_key"].includes(String(row.status)) ||
      !boundedText(row.key, 128) || typeof row.truncated !== "boolean" ||
      !(row.attachedValues === null || (boundedList(row.attachedValues, 128) && row.attachedValues.length === rule.columns.length && row.attachedValues.every((cell) => boundedText(cell, 128))))
    ) invalid();
  }
  value.conflicts.forEach(referenceRow);
  value.unusedReferences.forEach(referenceRow);
  if (value.sourceRecord !== null) {
    const picked = record(value.sourceRecord);
    if (!["observation", "reference"].includes(String(picked.table)) || !count(picked.record) || !picked.record || !boundedList(picked.cells, 128)) invalid();
    for (const raw of picked.cells) {
      const cell = record(raw);
      if (!boundedText(cell.column, 128) || !boundedText(cell.value, 512) || typeof cell.truncated !== "boolean") invalid();
    }
  }
  return value as unknown as AnalysisTableJoinPreview;
}

export function decodeAnalysisTableJoinSave(input: unknown): AnalysisTableJoinSave {
  const { candidateId, status } = record(decodeLocalJson(input));
  if (typeof candidateId !== "string" || !/^mat_[a-f0-9]{32}$/u.test(candidateId) ||
      (status !== "pending" && status !== "adopted")) invalid();
  return { candidateId, status };
}

export function decodeAnalysisTableJoinReferenceChoices(input: unknown): AnalysisTableJoinReferenceChoices {
  const { versions } = record(decodeLocalJson(input));
  if (!boundedList(versions, 10000)) invalid();
  return {
    versions: versions.map(raw => {
      const { artifactId, revisionId, version, name, current } = record(raw);
      if (typeof artifactId !== "string" || typeof revisionId !== "string" ||
          !count(version) || version === 0 || typeof name !== "string" || typeof current !== "boolean") invalid();
      return { artifactId, revisionId, version, name, current };
    }),
  };
}

const impactChanges = ["gained", "lost", "changed", "unchanged"];

function impactText(raw: unknown) {
  const cell = record(raw);
  if (!boundedText(cell.value, 128) || typeof cell.truncated !== "boolean") invalid();
}

function impactSide(raw: unknown, columns: number) {
  const side = record(raw);
  if (side.referenceRecord === null) {
    if (side.values !== null) invalid();
    return;
  }
  if (!count(side.referenceRecord) || side.referenceRecord === 0 ||
      !boundedList(side.values, columns) || side.values.length !== columns) invalid();
  side.values.forEach(impactText);
}

export function decodeAnalysisTableJoinReferenceImpact(input: unknown): AnalysisTableJoinReferenceImpact {
  const value = record(decodeLocalJson(input, 0, 2_097_152));
  source(value.observation);
  source(value.oldReference);
  source(value.newReference);
  if (!boundedList(value.columns, 128) || value.columns.length === 0 || !value.columns.every(column => boundedText(column, 128)) ||
      !count(value.offset) || !count(value.rowTotal) || !boundedList(value.rows, 20) ||
      !["changed", "unchanged", "all"].includes(String(value.rowFilter)) ||
      !(value.confirmationDigest === null || (typeof value.confirmationDigest === "string" && /^[a-f0-9]{64}$/u.test(value.confirmationDigest))))
    invalid();
  const counts = record(value.counts);
  let sum = 0;
  for (const kind of impactChanges) {
    const amount = counts[kind];
    if (!count(amount)) invalid();
    sum += amount;
  }
  if (counts.observationRows !== sum || value.rowTotal > sum) invalid();
  for (const raw of value.rows) {
    const row = record(raw);
    if (!count(row.observationRecord) || row.observationRecord === 0 || row.observationRecord > sum ||
        !impactChanges.includes(String(row.change))) invalid();
    impactText(row.key);
    impactSide(row.before, value.columns.length);
    impactSide(row.after, value.columns.length);
  }
  if (value.detail !== null) {
    const { observationRecord, column, before, after } = record(value.detail);
    if (!count(observationRecord) || observationRecord === 0 || observationRecord > sum ||
        !count(column) || column >= value.columns.length ||
        !(before === null || typeof before === "string") || !(after === null || typeof after === "string")) invalid();
  }
  return value as unknown as AnalysisTableJoinReferenceImpact;
}
