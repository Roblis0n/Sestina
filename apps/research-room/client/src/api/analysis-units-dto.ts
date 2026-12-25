import type { AnalysisTableJoinObservationTargetDto } from "./analysis-table-join-dto.js";
import { decodeLocalJson } from "./kernel-dto.js";
import type { ResultsSourceRefDto } from "./results-dto.js";
import { decodeAnalysisMethod, type AnalysisMethodV2Dto } from "./workflow-dto.js";

type Group = AnalysisTableJoinObservationTargetDto;
interface SourceTable { artifactId: string; revisionId: string; name: string }
export interface AnalysisUnitsSupplementDto { candidateId: string; digest: string; subjectMean: number; difference: number | null }
export interface AnalysisUnitsEvidenceDto {
  sourceRef: ResultsSourceRefDto; group: Group; subjectField: string | null; confirmationDigest: string;
  effectiveRows: number; distinctSubjects: number | null; recordMean: number | null; supplement?: AnalysisUnitsSupplementDto;
}
export interface AnalysisUsesDto {
  items: { kind: "body" | "table" | "figure" | "reply"; title: string; version: number; current: boolean; artifactId: string;
    revisionId: string; manuscriptId: string; draftId: string; sectionTitle: string | null; blockId: string | null;
    responseId: string | null; excerpt: string }[];
  unavailable: number;
}
export interface AnalysisUnitsViewDto extends Omit<AnalysisUnitsEvidenceDto, "supplement"> {
  method: AnalysisMethodV2Dto; inputName: string; observation: SourceTable | null; reference: (SourceTable & { version: number }) | null;
  subjectOrigin: "prepared" | "author" | "not_provided"; subjectChoices: string[];
  inputRows: number; scopeRows: number; excludedDuplicates: number; missingValues: number;
  missingGroups: number | null; unmatchedRows: number | null; missingSubjects: number | null; knownSubjects: number | null;
  blockedReason: "subject_not_provided" | "missing_subject" | "no_valid_values" | null;
  preparedDigest: string; offset: number; subjectOffset: number; limit: number; rowTotal: number;
  rows: { sourceRecord: number; referenceRecord: number | null; subject: string | null; group: string | null;
    value: number | null; status: "duplicate" | "missing_value" | "included"; duplicateOf: number | null }[];
  subjects: { subject: string; effectiveRows: number; mean: number | null }[];
  supplement: (AnalysisUnitsSupplementDto & { createdAt: string }) | null;
  uses?: AnalysisUsesDto;
}

function invalid(): never { throw Error("invalid_analysis_units_projection"); }
function row(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid();
  return value as Record<string, unknown>;
}
function string(value: unknown): string { return typeof value === "string" ? value : invalid(); }
function id(value: unknown) { const result = string(value); return /^[A-Za-z0-9_.:-]{1,256}$/u.test(result) ? result : invalid(); }
function digest(value: unknown) { const result = string(value); return /^[a-f0-9]{64}$/u.test(result) ? result : invalid(); }
function count(value: unknown): number { return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : invalid(); }
function number(value: unknown): number { return typeof value === "number" && Number.isFinite(value) ? value : invalid(); }
function nullable<T>(value: unknown, decode: (value: unknown) => T) { return value === null ? null : decode(value); }
function list<T>(value: unknown, decode: (value: unknown) => T): T[] { return Array.isArray(value) ? value.map(decode) : invalid(); }
function oneOf<const T extends string>(raw: unknown, values: readonly T[]): T {
  return values.find(value => value === raw) ?? invalid();
}
function sourceTable(value: unknown): SourceTable {
  const v = row(value);
  return { artifactId: id(v.artifactId), revisionId: id(v.revisionId), name: string(v.name) };
}
function sourceRef(value: unknown): ResultsSourceRefDto {
  const ref = row(decodeLocalJson(value)), output = row(ref.output), input = ref.input === undefined ? undefined : row(ref.input);
  oneOf(ref.sourceKind, ["analysis-job", "pi-analysis-job"]);
  id(ref.runId); id(ref.jobAttemptId); string(ref.executionIdentity);
  id(output.candidateId); string(output.name); digest(output.digest); count(output.bytes);
  if (input) {
    digest(input.digest);
    if (input.artifactId !== undefined || input.revisionId !== undefined) { id(input.artifactId); id(input.revisionId); }
  }
  return ref as ResultsSourceRefDto;
}
function group(value: unknown): Group {
  const v = row(value), kind = oneOf(v.kind, ["overall", "group", "missing"]);
  if (kind === "group") return { kind, group: string(v.group) };
  if (v.group !== null) invalid();
  return { kind, group: null };
}
function supplement(value: unknown): AnalysisUnitsSupplementDto {
  const v = row(value);
  return { candidateId: id(v.candidateId), digest: digest(v.digest), subjectMean: number(v.subjectMean), difference: nullable(v.difference, number) };
}
function decodeUses(value: unknown): AnalysisUsesDto {
  const v = row(value);
  return { unavailable: count(v.unavailable), items: list(v.items, raw => {
    const r = row(raw);
    if (typeof r.current !== "boolean") invalid();
    return { kind: oneOf(r.kind, ["body", "table", "figure", "reply"]), title: string(r.title), version: count(r.version),
      current: r.current, artifactId: id(r.artifactId), revisionId: id(r.revisionId), manuscriptId: id(r.manuscriptId), draftId: id(r.draftId),
      sectionTitle: nullable(r.sectionTitle, string), blockId: nullable(r.blockId, id), responseId: nullable(r.responseId, id), excerpt: string(r.excerpt) };
  }) };
}
export function decodeAnalysisUnitsEvidence(value: unknown): AnalysisUnitsEvidenceDto {
  const v = row(value);
  return { sourceRef: sourceRef(v.sourceRef), group: group(v.group), subjectField: nullable(v.subjectField, string),
    confirmationDigest: digest(v.confirmationDigest), effectiveRows: count(v.effectiveRows),
    distinctSubjects: nullable(v.distinctSubjects, count), recordMean: nullable(v.recordMean, number),
    ...(v.supplement == null ? {} : { supplement: supplement(v.supplement) }) };
}

export function decodeAnalysisUnitsView(value: unknown): AnalysisUnitsViewDto {
  const v = row(value), method = decodeAnalysisMethod(v.method), evidence = decodeAnalysisUnitsEvidence(v);
  if (method.id !== "descriptive-statistics" || method.version !== "2.0.0") invalid();
  const limit = count(v.limit), inputRows = count(v.inputRows), scopeRows = count(v.scopeRows), offset = count(v.offset), rowTotal = count(v.rowTotal);
  const subjectOffset = count(v.subjectOffset), knownSubjects = nullable(v.knownSubjects, count);
  const blockedReason = nullable(v.blockedReason, value => oneOf(value, ["subject_not_provided", "missing_subject", "no_valid_values"]));
  const rows = list(v.rows, raw => {
    const r = row(raw);
    return { sourceRecord: count(r.sourceRecord), referenceRecord: nullable(r.referenceRecord, count), subject: nullable(r.subject, string),
      group: nullable(r.group, string), value: nullable(r.value, number), status: oneOf(r.status, ["duplicate", "missing_value", "included"]),
      duplicateOf: nullable(r.duplicateOf, count) };
  });
  const subjects = list(v.subjects, raw => {
    const r = row(raw);
    return { subject: string(r.subject), effectiveRows: count(r.effectiveRows), mean: nullable(r.mean, number) };
  });
  if (limit < 1 || limit > 50 || rows.length > limit || subjects.length > limit ||
    evidence.effectiveRows > scopeRows || scopeRows > inputRows || rowTotal > scopeRows ||
    rows.some(r => r.sourceRecord < 1 || r.status === "included" && r.value === null) ||
    new Set(rows.map(r => r.sourceRecord)).size !== rows.length || new Set(subjects.map(r => r.subject)).size !== subjects.length ||
    subjects.some(r => !r.effectiveRows) || knownSubjects !== null && knownSubjects > evidence.effectiveRows ||
    evidence.distinctSubjects !== null && evidence.distinctSubjects !== knownSubjects ||
    evidence.supplement && (blockedReason !== null || !evidence.distinctSubjects)) invalid();
  return { ...evidence, method, limit, inputRows, scopeRows, offset, subjectOffset, rowTotal, knownSubjects, rows, subjects, blockedReason,
    inputName: string(v.inputName), observation: nullable(v.observation, sourceTable),
    reference: nullable(v.reference, raw => ({ ...sourceTable(raw), version: count(row(raw).version) })),
    subjectOrigin: oneOf(v.subjectOrigin, ["prepared", "author", "not_provided"]), subjectChoices: list(v.subjectChoices, string),
    excludedDuplicates: count(v.excludedDuplicates), missingValues: count(v.missingValues),
    missingGroups: nullable(v.missingGroups, count), unmatchedRows: nullable(v.unmatchedRows, count),
    missingSubjects: nullable(v.missingSubjects, count), preparedDigest: digest(v.preparedDigest),
    supplement: evidence.supplement ? { ...evidence.supplement, createdAt: string(row(v.supplement).createdAt) } : null,
    ...(v.uses === undefined ? {} : { uses: decodeUses(v.uses) }) };
}

export function sameAnalysisRun(expected: ResultsSourceRefDto, actual: ResultsSourceRefDto) {
  const same = (a: unknown, b: unknown): boolean => {
    if (Object.is(a, b)) return true;
    if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
    const x = a as Record<string, unknown>, y = b as Record<string, unknown>;
    return Object.keys(x).length === Object.keys(y).length && Object.entries(x).every(([key, value]) => Object.hasOwn(y, key) && same(value, y[key]));
  };
  return same(expected, actual);
}
