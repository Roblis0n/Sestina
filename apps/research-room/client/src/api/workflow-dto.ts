import { decodeLocalJson } from "./kernel-dto.js";
import type { MaterialSourceDto } from "./material-dto.js";
import type { MaterialSourceRefDto } from "./material-dto.js";
import type { ResultsSourceRefDto } from "./results-dto.js";

export interface ClaimMappingDto {
  id: string;
  sourceKey: string;
  start: number;
  end: number;
  claim: string;
  sourceKeys: string[];
  mappingStatus: "confirmed" | "uncertain" | "unavailable";
}
export interface ScreeningRulesDto {
  revision: number;
  object: string;
  time: string;
  region: string;
  materialTypes: string;
  include: string;
  exclude: string;
  confirmed: boolean;
}
interface AnalysisMethodBaseDto {
  schemaVersion: "1.0.0";
  id: "descriptive-statistics";
  missing: "exclude_value_keep_record";
  duplicates: "subject_group_value_keep_first" | "keep_all";
  seed: number;
}
export interface AnalysisMethodV1Dto extends AnalysisMethodBaseDto {
  version: "1.0.0";
  variables: { subject: string; group: string; value: string };
}
export interface AnalysisPreparationDefinitionDto {
  version: "1.0.0";
  missingMarkers: Record<string, string[]>;
  numericConversion: "strict_decimal";
  dictionary: {
    valueMeaning: string | null;
    unit: string | null;
    observationUnit: string | null;
    sampleUnit: string | null;
  };
}
export interface AnalysisMethodV2Dto extends AnalysisMethodBaseDto {
  version: "2.0.0";
  variables: { subject: string | null; group: string | null; value: string };
  preparation: AnalysisPreparationDefinitionDto;
}
export interface AnalysisWelchMethodDto {
  schemaVersion: "1.0.0";
  id: "welch-two-sample";
  version: "1.0.0";
  variables: { subject: string | null; group: string; value: string };
  missing: "exclude_value_keep_record";
  duplicates: "keep_all";
  seed: 0;
  preparation: AnalysisPreparationDefinitionDto & {
    dictionary: { valueMeaning: string; unit: string; observationUnit: string; sampleUnit: string };
  };
  comparison: { referenceGroup: string; comparisonGroup: string };
  independence: { design: "independent"; rationale: string };
  algorithm: "sestina-welch/1.0.0";
}
export interface AnalysisOlsMethodDto {
  schemaVersion: "1.0.0";
  id: "ols-hc3";
  version: "1.0.0";
  variables: { subject: string | null; outcome: string; predictors: string[] };
  missing: "complete_cases";
  duplicates: "keep_all";
  seed: 0;
  preparation: {
    version: "1.0.0";
    numericConversion: "strict_decimal";
    missingMarkers: Record<string, string[]>;
    dictionary: Record<string, { meaning: string | null; unit: string | null }>;
    observationUnit: string | null;
    sampleUnit: string | null;
  };
  independence: { design: "independent"; rationale: string };
  algorithm: "sestina-ols-hc3/1.0.0";
}
export type AnalysisMethodDto = AnalysisMethodV1Dto | AnalysisMethodV2Dto | AnalysisWelchMethodDto | AnalysisOlsMethodDto;
/** The dictionary is carried into the execution identity and must explain the
 * selected grouping field for a newly created Welch analysis. */
export function analysisDictionaryForSave(method: AnalysisMethodDto, groupMeaning: string, existing: Record<string, string>): Record<string, string> {
  if (method.id === "ols-hc3") return Object.fromEntries(Object.entries(method.preparation.dictionary).map(([field, definition]) => [field, definition.meaning ?? ""]));
  if (method.id !== "welch-two-sample") return { ...existing };
  if (!method.variables.group || !groupMeaning.trim()) throw Error("group_meaning_required");
  if (new TextEncoder().encode(groupMeaning.trim()).byteLength > 2048) throw Error("group_meaning_too_long");
  return { ...existing, [method.variables.group]: groupMeaning.trim() };
}
export interface AnalysisPreparationProvenanceDto {
  version: "1.0.0" | "2.0.0";
  confirmationDigest: string;
  sourceDigest: string;
  snapshotDigest: string;
  commonSample?: {
    agreementDigest: string; side: 0 | 1;
    agreement: {
      schemaVersion: "1.0.0";
      source: {artifactId: string; revisionId: string; digest: string; originalDigest: string; parser: string; format: string; inputSnapshotDigest: string};
      labels: [string, string]; methods: [AnalysisOlsMethodDto, AnalysisOlsMethodDto];
      originalSnapshotDigests: [string, string]; recordDigests: [string, string]; commonRecordsDigest: string;
      origins?: [OlsCommonSampleOriginDto,OlsCommonSampleOriginDto];
    };
  };
}
export interface OlsCommonSampleOriginDto {
  kind:"configuration"|"result";
  runId:string; inputHash:string; goalRevision:number; scopeDigest:string;
  workflow:Extract<WorkflowInputDto,{kind:"analysis"}>;
  sourceRef:ResultsSourceRefDto|null; modelId:string|null;
}
export interface OlsCommonSamplePreviewDto {
  schemaVersion: "1.0.0"; status: "ready" | "empty";
  source: NonNullable<AnalysisPreparationProvenanceDto["commonSample"]>["agreement"]["source"];
  labels: [string, string]; methods: [AnalysisOlsMethodDto, AnalysisOlsMethodDto];
  relation: {status: "same" | "different"; leftCount: number; rightCount: number; commonCount: number; leftOnlyCount: number; rightOnlyCount: number};
  estimability: {status: "estimable" | "not_estimable"; reason: string | null}[];
  agreementDigest: string;
  ruleDifferences: {field: string; leftMarkers: string[]; rightMarkers: string[]}[];
  commitments: [AnalysisPreparationProvenanceDto | null, AnalysisPreparationProvenanceDto | null];
  models: {originalValidRows: number; ownMissingExcludedRows: number; commonExcludedRows: number; finalRows: number; missingByField: Record<string, number>}[];
}
export interface AnalysisDataPreviewDto {
  schemaVersion: "1.0.0";
  status: "ready" | "invalid" | "input_limit_exceeded" | "row_limit_exceeded";
  reason: string | null;
  sourceDigest: string | null;
  byteLength: number | null;
  readStatus: "complete" | "incomplete";
  inputRows: number | null;
  columns: {
    name: string;
    observedType: "number" | "string" | "mixed" | "empty" | "boolean" | "other";
    missingRows: number;
    numericRows: number;
    invalidNumericRows: number;
  }[];
  sampleRows: { sourceRecord: number; values: Record<string, unknown>; truncatedFields: string[] }[];
  issues: {
    sourceRecord: number;
    field: string;
    kind: "ordinary_missing" | "invalid_numeric" | "non_finite_numeric";
    value: string | null;
  }[];
  duplicateCandidates: { firstRecord: number; duplicateRecord: number; kind: "exact_row" }[];
  duplicateCandidateCount: number;
}
export interface AnalysisPreparationResultDto {
  schemaVersion: "1.0.0";
  methodVersion: "1.0.0" | "2.0.0";
  status: "ready" | "invalid";
  reason: string | null;
  sourceDigest: string;
  methodDigest: string;
  snapshotDigest: string | null;
  snapshotText: string | null;
  confirmationDigest: string | null;
  counts: {
    originalRecords: number;
    retainedRecords: number;
    excludedDuplicateRecords: number;
    retainedValidValues: number;
    retainedMissingValues: number;
    selectedRows?: number;
    unselectedRows?: number;
    selectedMissingValueRows?: number;
    referenceValidRows?: number;
    comparisonValidRows?: number;
    unitCheck?: "checked" | "not_provided";
  } | null;
  retainedRows: {
    preparedRecord: number;
    sourceRecord: number;
    subject: string | null;
    group: string | null;
    value: number | null;
  }[];
  excludedDuplicates: { sourceRecord: number; firstSourceRecord: number }[];
  failureLocations: { sourceRecord: number | null; field: string | null; reason: string }[];
  failureLocationCount?: number;
  ols?: {
    fields: string[]; originalRecords: number; missingByField: Record<string, number>;
    jointExcludedRows: number; validRows: number; duplicateCandidateCount: number;
    duplicateCandidates: { firstRecord: number; duplicateRecord: number }[];
    excludedRows: { sourceRecord: number; missingFields: string[] }[];
    completeRows: { sourceRecord: number; subject: string | null; y: number; x: number[] }[];
    subjectCheck: { status: "not_provided" | "informational"; missingRows: number; duplicateRows: number };
  };
}
export interface AnalysisPreparationPreviewDto {
  source: {
    artifactId: string;
    revisionId: string;
    digest: string;
    originalDigest: string;
    parser: string;
  };
  preview: AnalysisDataPreviewDto;
  prepared: AnalysisPreparationResultDto | null;
  confirmationDigest: string | null;
  preparedSnapshotDigest: string | null;
}
export function decodeAnalysisMethod(input: unknown): AnalysisMethodDto {
  const method = record(input), variables = record(method.variables);
  if (method.id === "ols-hc3") {
    const preparation = record(method.preparation), dictionary = record(preparation.dictionary), markers = record(preparation.missingMarkers), independence = record(method.independence);
    const text = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0 && new TextEncoder().encode(value).byteLength <= 2048;
    const allowed = ["schemaVersion", "id", "version", "variables", "missing", "duplicates", "seed", "preparation", "independence", "algorithm"];
    if (Object.keys(method).some(key => !allowed.includes(key)) || method.schemaVersion !== "1.0.0" || method.version !== "1.0.0" || method.algorithm !== "sestina-ols-hc3/1.0.0" ||
      method.missing !== "complete_cases" || method.duplicates !== "keep_all" || method.seed !== 0 ||
      !(variables.subject === null || text(variables.subject)) || !text(variables.outcome) || !Array.isArray(variables.predictors) || variables.predictors.length < 1 || variables.predictors.length > 8 || !variables.predictors.every(text) ||
      Object.keys(variables).some(key => !["subject", "outcome", "predictors"].includes(key)) ||
      new Set([variables.subject, variables.outcome, ...variables.predictors].filter(value => value !== null)).size !== variables.predictors.length + 1 + (variables.subject === null ? 0 : 1) ||
      preparation.version !== "1.0.0" || preparation.numericConversion !== "strict_decimal" ||
      !(preparation.observationUnit === null || text(preparation.observationUnit)) || !(preparation.sampleUnit === null || text(preparation.sampleUnit)) ||
      independence.design !== "independent" || !text(independence.rationale)) throw Error("invalid_workflow_projection");
    const fields = [variables.outcome, ...variables.predictors] as string[];
    const markerFields = typeof variables.subject === "string" ? [...fields, variables.subject] : fields;
    if (Object.keys(dictionary).length !== fields.length || fields.some(field => !Object.hasOwn(dictionary, field)) ||
      Object.entries(dictionary).some(([, raw]) => { const d = record(raw); return Object.keys(d).length !== 2 || !text(d.meaning) || !(d.unit === null || text(d.unit)); }) ||
      fields.some(field => !Object.hasOwn(markers, field)) ||
      Object.entries(markers).some(([field, values]) => !markerFields.includes(field) || !Array.isArray(values) || values.length > 32 || new Set(values).size !== values.length || values.some(value => typeof value !== "string"))) throw Error("invalid_workflow_projection");
    return method as unknown as AnalysisOlsMethodDto;
  }
  if (method.id === "welch-two-sample") {
    const preparation = record(method.preparation), markers = record(preparation.missingMarkers),
      dictionary = record(preparation.dictionary), comparison = record(method.comparison), independence = record(method.independence);
    const nonempty = (value: unknown) => typeof value === "string" && value.trim().length > 0;
    if (
      method.schemaVersion !== "1.0.0" || method.version !== "1.0.0" || method.missing !== "exclude_value_keep_record" ||
      method.duplicates !== "keep_all" || method.seed !== 0 || method.algorithm !== "sestina-welch/1.0.0" ||
      !(variables.subject === null || nonempty(variables.subject)) || !nonempty(variables.group) || !nonempty(variables.value) ||
      new Set([variables.subject, variables.group, variables.value].filter((value) => value !== null)).size !==
        [variables.subject, variables.group, variables.value].filter((value) => value !== null).length ||
      preparation.version !== "1.0.0" || preparation.numericConversion !== "strict_decimal" ||
      Object.keys(dictionary).length !== 4 || !["valueMeaning", "unit", "observationUnit", "sampleUnit"].every((key) => nonempty(dictionary[key])) ||
      Object.values(markers).some((values) => !Array.isArray(values) || values.length > 32 || values.some((value) => typeof value !== "string")) ||
      !nonempty(comparison.referenceGroup) || !nonempty(comparison.comparisonGroup) || comparison.referenceGroup === comparison.comparisonGroup ||
      independence.design !== "independent" || !nonempty(independence.rationale)
    ) throw Error("invalid_workflow_projection");
    return method as unknown as AnalysisWelchMethodDto;
  }
  if (
    method.schemaVersion !== "1.0.0" ||
    method.id !== "descriptive-statistics" ||
    !["1.0.0", "2.0.0"].includes(String(method.version)) ||
    method.missing !== "exclude_value_keep_record" ||
    !["subject_group_value_keep_first", "keep_all"].includes(
      String(method.duplicates),
    ) ||
    !Number.isSafeInteger(method.seed) || Number(method.seed) < 0 ||
    typeof variables.value !== "string" || !variables.value.trim()
  )
    throw Error("invalid_workflow_projection");
  if (method.version === "1.0.0") {
    if (
      typeof variables.subject !== "string" || !variables.subject ||
      typeof variables.group !== "string" || !variables.group ||
      new Set([variables.subject, variables.group, variables.value]).size !== 3 ||
      Object.hasOwn(method, "preparation")
    )
      throw Error("invalid_workflow_projection");
    return method as unknown as AnalysisMethodV1Dto;
  }
  const preparation = record(method.preparation),
    markers = record(preparation.missingMarkers),
    dictionary = record(preparation.dictionary),
    subject = variables.subject,
    group = variables.group;
  if (
    !(subject === null || (typeof subject === "string" && subject.length > 0)) ||
    !(group === null || (typeof group === "string" && group.length > 0)) ||
    (subject === null && method.duplicates !== "keep_all") ||
    new Set([subject, group, variables.value].filter((x) => x !== null)).size !==
      [subject, group, variables.value].filter((x) => x !== null).length ||
    preparation.version !== "1.0.0" ||
    preparation.numericConversion !== "strict_decimal" ||
    Object.keys(dictionary).length !== 4 ||
    !["valueMeaning", "unit", "observationUnit", "sampleUnit"].every(
      (key) => dictionary[key] === null || typeof dictionary[key] === "string",
    ) ||
    Object.values(markers).some((values) =>
      !Array.isArray(values) || values.length > 128 || values.some((marker) => typeof marker !== "string"),
    )
  )
    throw Error("invalid_workflow_projection");
  return method as unknown as AnalysisMethodV2Dto;
}
const isDigest = (value: unknown): value is string =>
  typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
export function decodeAnalysisPreparationCommitment(input: unknown): AnalysisPreparationProvenanceDto {
  const p = record(input);
  if (!["1.0.0", "2.0.0"].includes(String(p.version)) || ![p.confirmationDigest,p.sourceDigest,p.snapshotDigest].every(isDigest)) throw Error("invalid_workflow_projection");
  if (p.version === "1.0.0") { if (p.commonSample !== undefined) throw Error("invalid_workflow_projection"); }
  else {
    const c = record(p.commonSample), a = record(c.agreement), s = record(a.source);
    if (![0,1].includes(Number(c.side)) || !Number.isInteger(c.side) || !isDigest(c.agreementDigest) || a.schemaVersion !== "1.0.0" || !Array.isArray(a.labels) || a.labels.length !== 2 || a.labels.some(label => typeof label !== "string" || !label.trim()) || !Array.isArray(a.methods) || a.methods.length !== 2 || a.methods.some(method => decodeAnalysisMethod(method).id !== "ols-hc3") || typeof s.artifactId !== "string" || typeof s.revisionId !== "string" || typeof s.parser !== "string" || !["csv","json"].includes(String(s.format)) || ![s.digest,s.originalDigest,s.inputSnapshotDigest,a.commonRecordsDigest].every(isDigest) || s.digest !== p.sourceDigest) throw Error("invalid_workflow_projection");
    for (const values of [a.recordDigests,a.originalSnapshotDigests]) if (!Array.isArray(values) || values.length !== 2 || !values.every(isDigest)) throw Error("invalid_workflow_projection");
    if (a.origins !== undefined) {
      if (!Array.isArray(a.origins) || a.origins.length!==2) throw Error("invalid_workflow_projection");
      a.origins.forEach((value,index)=>{
        const origin=record(value),workflow=record(origin.workflow),config=record(workflow.config);
        if (!["configuration","result"].includes(String(origin.kind)) || typeof origin.runId!=="string" || !origin.runId || !isDigest(origin.inputHash) || !isDigest(origin.scopeDigest) || !Number.isSafeInteger(origin.goalRevision) || Number(origin.goalRevision)<1 || workflow.schemaVersion!=="1.0.0" || workflow.kind!=="analysis" || !Number.isSafeInteger(workflow.revision) || Number(workflow.revision)<1 || decodeAnalysisMethod(config.method).id!=="ols-hc3" || decodeAnalysisPreparationCommitment(config.preparation).version!=="1.0.0") throw Error("invalid_workflow_projection");
        if (origin.kind==="configuration") {if (origin.sourceRef!==null || origin.modelId!==null) throw Error("invalid_workflow_projection");}
        else {const ref=record(origin.sourceRef);if (ref.runId!==origin.runId || typeof origin.modelId!=="string" || !/^olsmodel_[a-f0-9]{32}$/.test(origin.modelId)) throw Error("invalid_workflow_projection");}
        if (index===1 && origin.runId===record((a.origins as unknown[])[0]).runId) throw Error("invalid_workflow_projection");
      });
    }
  }
  return p as unknown as AnalysisPreparationProvenanceDto;
}
export function decodeOlsCommonSamplePreview(input: unknown): OlsCommonSamplePreviewDto {
  decodeLocalJson(input);
  const p = record(input), r = record(p.relation), count = (value: unknown) => Number.isSafeInteger(value) && Number(value) >= 0;
  if (p.schemaVersion !== "1.0.0" || !["ready","empty"].includes(String(p.status)) || !isDigest(p.agreementDigest) || !["same","different"].includes(String(r.status)) || ![r.leftCount,r.rightCount,r.commonCount,r.leftOnlyCount,r.rightOnlyCount].every(count) || Number(r.commonCount)+Number(r.leftOnlyCount) !== r.leftCount || Number(r.commonCount)+Number(r.rightOnlyCount) !== r.rightCount || (p.status === "empty") !== (r.commonCount === 0) || !Array.isArray(p.methods) || p.methods.length !== 2 || p.methods.some(method => decodeAnalysisMethod(method).id !== "ols-hc3") || !Array.isArray(p.labels) || p.labels.length !== 2 || !Array.isArray(p.commitments) || p.commitments.length !== 2 || !Array.isArray(p.models) || p.models.length !== 2 || !Array.isArray(p.estimability) || p.estimability.length !== 2) throw Error("invalid_workflow_projection");
  p.commitments.forEach((item,index) => { if (item === null) { if (p.status !== "empty") throw Error("invalid_workflow_projection"); } else { const commitment=decodeAnalysisPreparationCommitment(item); if (commitment.version !== "2.0.0" || commitment.commonSample?.side !== index || commitment.commonSample.agreementDigest !== p.agreementDigest) throw Error("invalid_workflow_projection"); } });
  p.models.forEach(item => { const m=record(item); if (![m.originalValidRows,m.ownMissingExcludedRows,m.commonExcludedRows,m.finalRows].every(count) || Number(m.originalValidRows)-Number(m.commonExcludedRows) !== m.finalRows || m.finalRows !== r.commonCount) throw Error("invalid_workflow_projection"); });
  return p as unknown as OlsCommonSamplePreviewDto;
}
export function decodeAnalysisPreparationPreview(
  input: unknown,
): AnalysisPreparationPreviewDto {
  decodeLocalJson(input);
  const value = record(input), source = record(value.source),
    preview = record(value.preview);
  if (
    typeof source.artifactId !== "string" ||
    typeof source.revisionId !== "string" ||
    !isDigest(source.digest) || !isDigest(source.originalDigest) ||
    typeof source.parser !== "string" ||
    preview.schemaVersion !== "1.0.0" ||
    !["ready", "invalid", "input_limit_exceeded", "row_limit_exceeded"].includes(String(preview.status)) ||
    !(preview.reason === null || typeof preview.reason === "string") ||
    !(preview.sourceDigest === null || isDigest(preview.sourceDigest)) ||
    !(preview.byteLength === null || Number.isSafeInteger(preview.byteLength)) ||
    !["complete", "incomplete"].includes(String(preview.readStatus)) ||
    !(preview.inputRows === null || (Number.isSafeInteger(preview.inputRows) && Number(preview.inputRows) >= 0)) ||
    !Array.isArray(preview.columns) || preview.columns.length > 128 ||
    !Array.isArray(preview.sampleRows) || preview.sampleRows.length > 50 ||
    !Array.isArray(preview.issues) || preview.issues.length > 50 ||
    !Array.isArray(preview.duplicateCandidates) || preview.duplicateCandidates.length > 50 ||
    !Number.isSafeInteger(preview.duplicateCandidateCount) || Number(preview.duplicateCandidateCount) < 0
  ) throw Error("invalid_workflow_projection");
  for (const raw of preview.columns) {
    const column = record(raw);
    if (typeof column.name !== "string" || !column.name ||
      !["number", "string", "mixed", "empty", "boolean", "other"].includes(String(column.observedType)) ||
      ![column.missingRows, column.numericRows, column.invalidNumericRows].every((n) => Number.isSafeInteger(n) && Number(n) >= 0))
      throw Error("invalid_workflow_projection");
  }
  for (const raw of preview.sampleRows) {
    const row = record(raw);
    if (!Number.isSafeInteger(row.sourceRecord) || Number(row.sourceRecord) < 1) throw Error("invalid_workflow_projection");
    record(row.values);
    if (!Array.isArray(row.truncatedFields) || row.truncatedFields.some((field) => typeof field !== "string")) throw Error("invalid_workflow_projection");
  }
  for (const raw of preview.issues) {
    const issue = record(raw);
    if (!Number.isSafeInteger(issue.sourceRecord) || Number(issue.sourceRecord) < 1 ||
      typeof issue.field !== "string" ||
      !["ordinary_missing", "invalid_numeric", "non_finite_numeric"].includes(String(issue.kind)) ||
      !(issue.value === null || typeof issue.value === "string")) throw Error("invalid_workflow_projection");
  }
  for (const raw of preview.duplicateCandidates) {
    const duplicate = record(raw);
    if (!Number.isSafeInteger(duplicate.firstRecord) || Number(duplicate.firstRecord) < 1 ||
      !Number.isSafeInteger(duplicate.duplicateRecord) || Number(duplicate.duplicateRecord) < 1 ||
      Number(duplicate.firstRecord) >= Number(duplicate.duplicateRecord) || duplicate.kind !== "exact_row") throw Error("invalid_workflow_projection");
  }
  let prepared: AnalysisPreparationResultDto | null = null;
  if (value.prepared !== null) {
    const p = record(value.prepared), counts = p.counts === null ? null : record(p.counts);
    if (
      p.schemaVersion !== "1.0.0" || !["1.0.0", "2.0.0"].includes(String(p.methodVersion)) ||
      !["ready", "invalid"].includes(String(p.status)) ||
      !(p.reason === null || typeof p.reason === "string") ||
      !isDigest(p.sourceDigest) || !isDigest(p.methodDigest) ||
      !(p.snapshotDigest === null || isDigest(p.snapshotDigest)) ||
      !(p.snapshotText === null || typeof p.snapshotText === "string") ||
      !(p.confirmationDigest === null || isDigest(p.confirmationDigest)) ||
      !Array.isArray(p.retainedRows) || p.retainedRows.length > 50 ||
      !Array.isArray(p.excludedDuplicates) || p.excludedDuplicates.length > 50 ||
      !Array.isArray(p.failureLocations) || p.failureLocations.length > 50
    ) throw Error("invalid_workflow_projection");
    if (p.sourceDigest !== preview.sourceDigest) throw Error("invalid_workflow_projection");
    if (counts && !["originalRecords", "retainedRecords", "excludedDuplicateRecords", "retainedValidValues", "retainedMissingValues"].every((key) => Number.isSafeInteger(counts[key]) && Number(counts[key]) >= 0)) throw Error("invalid_workflow_projection");
    if (p.ols !== undefined) {
      const ols = record(p.ols), check = record(ols.subjectCheck), missing = record(ols.missingByField);
      const count = (value: unknown) => Number.isSafeInteger(value) && Number(value) >= 0;
      if (p.methodVersion !== "1.0.0" || counts !== null || p.retainedRows.length || p.excludedDuplicates.length ||
        !Array.isArray(ols.fields) || ols.fields.length < 2 || ols.fields.length > 9 || ols.fields.some(field => typeof field !== "string" || !field) || new Set(ols.fields).size !== ols.fields.length ||
        ![ols.originalRecords, ols.jointExcludedRows, ols.validRows, ols.duplicateCandidateCount, check.missingRows, check.duplicateRows].every(count) ||
        Number(ols.jointExcludedRows) + Number(ols.validRows) !== Number(ols.originalRecords) || ols.originalRecords !== preview.inputRows ||
        Object.keys(missing).length !== ols.fields.length || ols.fields.some(field => !count(missing[String(field)])) ||
        !["not_provided", "informational"].includes(String(check.status)) ||
        !Array.isArray(ols.excludedRows) || ols.excludedRows.length > 50 || !Array.isArray(ols.completeRows) || ols.completeRows.length > 50 || !Array.isArray(ols.duplicateCandidates) || ols.duplicateCandidates.length > 50) throw Error("invalid_workflow_projection");
      for (const raw of ols.completeRows) { const row = record(raw); if (!count(row.sourceRecord) || Number(row.sourceRecord) < 1 || !(row.subject === null || typeof row.subject === "string") || typeof row.y !== "number" || !Number.isFinite(row.y) || !Array.isArray(row.x) || row.x.length !== ols.fields.length - 1 || row.x.some(value => typeof value !== "number" || !Number.isFinite(value))) throw Error("invalid_workflow_projection"); }
      for (const raw of ols.excludedRows) { const row = record(raw); if (!count(row.sourceRecord) || Number(row.sourceRecord) < 1 || !Array.isArray(row.missingFields) || !row.missingFields.length || row.missingFields.some(field => !(ols.fields as unknown[]).includes(field))) throw Error("invalid_workflow_projection"); }
    }
    if (p.methodVersion === "1.0.0" && p.ols === undefined && counts && (
      !["selectedRows", "unselectedRows", "selectedMissingValueRows", "referenceValidRows", "comparisonValidRows"].every((key) => Number.isSafeInteger(counts[key]) && Number(counts[key]) >= 0) ||
      !["checked", "not_provided"].includes(String(counts.unitCheck)) ||
      Number(counts.selectedRows) + Number(counts.unselectedRows) !== Number(counts.originalRecords) ||
      Number(counts.selectedMissingValueRows) + Number(counts.referenceValidRows) + Number(counts.comparisonValidRows) !== Number(counts.selectedRows)
    )) throw Error("invalid_workflow_projection");
    for (const raw of p.retainedRows) {
      const row = record(raw);
      if (![row.preparedRecord, row.sourceRecord].every((n) => Number.isSafeInteger(n) && Number(n) >= 1) ||
        !(row.subject === null || typeof row.subject === "string") ||
        !(row.group === null || typeof row.group === "string") ||
        !(row.value === null || (typeof row.value === "number" && Number.isFinite(row.value)))) throw Error("invalid_workflow_projection");
    }
    for (const raw of p.excludedDuplicates) {
      const duplicate = record(raw);
      if (![duplicate.sourceRecord, duplicate.firstSourceRecord].every((n) => Number.isSafeInteger(n) && Number(n) >= 1) ||
        Number(duplicate.firstSourceRecord) >= Number(duplicate.sourceRecord)) throw Error("invalid_workflow_projection");
    }
    for (const raw of p.failureLocations) {
      const failure = record(raw);
      if (!(failure.sourceRecord === null || (Number.isSafeInteger(failure.sourceRecord) && Number(failure.sourceRecord) >= 1)) || !(failure.field === null || typeof failure.field === "string") || typeof failure.reason !== "string") throw Error("invalid_workflow_projection");
    }
    if (p.status === "ready" && ((!counts && !p.ols) || !p.snapshotDigest || !p.confirmationDigest)) throw Error("invalid_workflow_projection");
    if (p.status === "invalid" && p.confirmationDigest !== null) throw Error("invalid_workflow_projection");
    prepared = p as unknown as AnalysisPreparationResultDto;
  }
  if (
    !(value.confirmationDigest === null || isDigest(value.confirmationDigest)) ||
    !(value.preparedSnapshotDigest === null || isDigest(value.preparedSnapshotDigest)) ||
    value.preparedSnapshotDigest !== (prepared?.snapshotDigest ?? null) ||
    (prepared?.status === "ready" && value.confirmationDigest === null) ||
    (prepared?.status === "invalid" && value.confirmationDigest !== null)
  ) throw Error("invalid_workflow_projection");
  return value as unknown as AnalysisPreparationPreviewDto;
}
export type WorkflowInputDto = {
  schemaVersion: "1.0.0";
  revision: number;
} & (
  | {
      kind: "claim_check";
      config: { document: string; mappings: ClaimMappingDto[] };
    }
  | {
      kind: "screening";
      config: { rules: ScreeningRulesDto; previousRunId: string | null };
    }
  | { kind: "evidence_matrix" | "literature_draft" | "results_draft"; config: Record<string, unknown> }
  | { kind: "opinion_decompose" | "opinion_reply"; config: Record<string, unknown> }
  | { kind: "manuscript_draft"; config: Record<string, unknown> }
  | {
      kind: "analysis";
      config: {
        sourceKey: string;
        format: "json" | "csv";
        method: AnalysisMethodDto;
        backend: "trusted_statistics" | "export_only" | "isolated_python";
        preparation?: AnalysisPreparationProvenanceDto;
        execution?: {kind:"python"|"notebook";source:string;digest:string;expectedArtifacts:string[]};
        dataDictionary: Record<string, string>;
      }
    }
  | {
      kind: "design_draft";
      config: {
        question: string;
        goal: string;
        briefVersionId: string | null;
        briefContext: Record<string, unknown> | null;
        selectedSources: MaterialSourceRefDto[];
        userContext: string;
      };
    }
);
export interface WorkflowResultDto {
  candidateId: string;
  name: string;
  kind: WorkflowInputDto["kind"];
  rows: Record<string, unknown>[];
  total: number;
  shown: number;
  identity: Record<string, unknown>;
  executionStatus: string;
  digest: string;
  payload?: Record<string, unknown>;
  blockCount?: number;
  createdAt?: string;
}
export interface WorkflowResultsDto {
  input: WorkflowInputDto;
  results: WorkflowResultDto[];
  decisions: Record<string, unknown>[];
  claimCoverage?: {rowId:string;impactStatus:string;status:string;reason?:string;runId?:string;candidateId?:string;row?:Record<string,unknown>}[];
  duplicateRelations?: {
    left: string;
    right: string;
    kind: string;
    disposition: string;
  }[];
  counts: {
    total: number;
    processed: number;
    unprocessed: number;
    unread: number;
    failed: number | null;
    failedAttempts: number;
    needsHuman: number;
    duplicates: number;
    byStatus: Record<string, number>;
  };
  offset: number;
  limit: number;
  revision: number;
}
const record = (input: unknown): Record<string, unknown> => {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw Error("invalid_workflow_projection");
  return input as Record<string, unknown>;
};
export function decodeWorkflowInput(input: unknown): WorkflowInputDto {
  decodeLocalJson(input);
  const v = record(input);
  if (
    v.schemaVersion !== "1.0.0" ||
    !Number.isSafeInteger(v.revision) ||
    Number(v.revision) < 1 ||
      !["claim_check", "screening", "analysis", "evidence_matrix", "literature_draft", "results_draft", "opinion_decompose", "opinion_reply", "design_draft", "manuscript_draft"].includes(String(v.kind))
  )
    throw Error("invalid_workflow_projection");
  const config = record(v.config);
  if (
    v.kind === "claim_check" &&
    (typeof config.document !== "string" || !Array.isArray(config.mappings))
  )
    throw Error("invalid_workflow_projection");
  if (v.kind === "screening" && typeof record(config.rules).confirmed !== "boolean")
    throw Error("invalid_workflow_projection");
  if (
    v.kind === "analysis" &&
    (typeof config.sourceKey !== "string" ||
      !["json", "csv"].includes(String(config.format)) ||
      !["trusted_statistics", "export_only", "isolated_python"].includes(String(config.backend)))
  )
    throw Error("invalid_workflow_projection");
  if (v.kind === "analysis") {
    const method = decodeAnalysisMethod(config.method);
    if (method.id === "ols-hc3" || method.id === "welch-two-sample" || method.version === "2.0.0") {
      if (!config.preparation) throw Error("invalid_workflow_projection");
      const provenance = decodeAnalysisPreparationCommitment(config.preparation);
      if (provenance.version === "2.0.0" && method.id !== "ols-hc3") throw Error("invalid_workflow_projection");
    }
    if (!config.dataDictionary || typeof config.dataDictionary !== "object" || Array.isArray(config.dataDictionary))
      throw Error("invalid_workflow_projection");
  }
  if (v.kind === "design_draft") {
    if (typeof config.question !== "string" || typeof config.goal !== "string" || !(config.briefVersionId === null || typeof config.briefVersionId === "string") ||
      !(config.briefContext === null || (config.briefContext && typeof config.briefContext === "object" && !Array.isArray(config.briefContext))) ||
      !Array.isArray(config.selectedSources) || typeof config.userContext !== "string") throw Error("invalid_workflow_projection");
  }
  return v as unknown as WorkflowInputDto;
}
export function decodeWorkflowResults(input: unknown): WorkflowResultsDto {
  decodeLocalJson(input);
  const v = record(input);
  decodeWorkflowInput(v.input);
  if (!Array.isArray(v.results) || !Array.isArray(v.decisions))
    throw Error("invalid_workflow_projection");
  for (const entry of v.results) {
    const row = record(entry);
    if (
      typeof row.candidateId !== "string" ||
      typeof row.name !== "string" ||
      !["claim_check", "screening", "analysis", "evidence_matrix", "literature_draft", "results_draft", "opinion_decompose", "opinion_reply", "design_draft", "manuscript_draft"].includes(String(row.kind)) ||
      !Array.isArray(row.rows) ||
      !Number.isSafeInteger(row.total) ||
      Number(row.total) < row.rows.length ||
      row.shown !== row.rows.length ||
      typeof row.executionStatus !== "string" ||
      typeof row.digest !== "string"
    )
      throw Error("invalid_workflow_projection");
    row.rows.forEach(record);
    record(row.identity);
    if (row.kind === "manuscript_draft") {
      const payload = record(row.payload);
      if (row.name !== "manuscript-draft.json" || !Number.isSafeInteger(row.blockCount) || Number(row.blockCount) < 0 || typeof row.createdAt !== "string" || !Number.isSafeInteger(Date.parse(row.createdAt)) || payload.schemaVersion !== "1.0.0" || payload.kind !== "manuscript_draft" || !Number.isSafeInteger(payload.workflowRevision) || typeof payload.manuscriptId !== "string" || typeof payload.draftId !== "string" || typeof payload.draftDigest !== "string" || !Array.isArray(payload.blocks)) throw Error("invalid_workflow_projection");
      for (const rawBlock of payload.blocks) {
        const block = record(rawBlock);
        if (typeof block.id !== "string" || typeof block.text !== "string" || !["expression", "restructure", "interpretation", "analysis_suggestion"].includes(String(block.editKind))) throw Error("invalid_workflow_projection");
      }
      if (Number(row.blockCount) !== payload.blocks.length) throw Error("invalid_workflow_projection");
    }
  }
  v.decisions.forEach(record);
  const counts = record(v.counts);
  for (const key of [
    "total",
    "processed",
    "unprocessed",
    "unread",
    "failedAttempts",
    "needsHuman",
    "duplicates",
  ])
    if (!Number.isSafeInteger(counts[key]) || Number(counts[key]) < 0)
      throw Error("invalid_workflow_projection");
  if (
    counts.failed !== null &&
    (!Number.isSafeInteger(counts.failed) || Number(counts.failed) < 0)
  )
    throw Error("invalid_workflow_projection");
  for (const count of Object.values(record(counts.byStatus)))
    if (!Number.isSafeInteger(count) || Number(count) < 0)
      throw Error("invalid_workflow_projection");
  for (const key of ["offset", "limit", "revision"])
    if (!Number.isSafeInteger(v[key]) || Number(v[key]) < 0)
      throw Error("invalid_workflow_projection");
  return v as unknown as WorkflowResultsDto;
}

/** Extract candidates only from real parsed text, preserving UTF-16 positions. */
export function extractClaimMappings(
  artifactId: string,
  revisionId: string,
  text: string,
  fragments: MaterialSourceDto["fragments"],
): ClaimMappingDto[] {
  const result: ClaimMappingDto[] = [];
  for (const fragment of fragments) {
    const { start, end } = fragment.locator;
    if (
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(end) ||
      Number(start) < 0 ||
      Number(end) < Number(start) ||
      Number(end) > text.length
    )
      throw Error("invalid_source_location");
    const passage = text.slice(Number(start), Number(end));
    for (const match of passage.matchAll(
      /[^\r\n]+(?:\r?\n(?!\r?\n)[^\r\n]+)*/g,
    )) {
      const claim = match[0].trim();
      if (!claim) continue;
      const offset = match.index + match[0].indexOf(claim);
      result.push({
        id: `claim-${result.length + 1}`,
        sourceKey: `${artifactId}:${revisionId}:${fragment.id}`,
        start: offset,
        end: offset + claim.length,
        claim,
        sourceKeys: [],
        mappingStatus: "uncertain",
      });
    }
  }
  return result;
}
