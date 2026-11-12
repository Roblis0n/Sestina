import { createHash } from "node:crypto";
import {
  KernelFault,
  kernelCanonicalJson,
  kernelHash,
  kernelInteger,
  kernelRecord,
  kernelSha,
  kernelText,
} from "./records.js";
import { computeWelchStatistics, createWelchPythonScript } from "./welch-analysis.js";
import { createLegacyOlsPythonScript, createOlsPythonScript, type OlsStatistics } from "./ols-analysis.js";
import type { OlsCommonSampleRule } from "./analysis-preparation.js";

export const ANALYSIS_METHOD_VERSION = "1.0.0" as const;
export const ANALYSIS_METHOD_VERSION_V2 = "2.0.0" as const;
/** Fixed terms are recorded in the Run identity, together with the exact code hash. */
export const WELCH_EXECUTION_CONTRACT = Object.freeze({
  methodReference: "NIST two-sample t-test, Welch-Satterthwaite: https://www.itl.nist.gov/div898/handbook/eda/section3/eda353.htm",
  methodParameters: "two-independent-samples; two-sided; null-difference=0; confidence=0.95; no-weights; comparison-minus-reference",
  numericalImplementation: "sestina-welch/1.0.0+jStat-incomplete-beta/1.9.6+stdlib-lgamma+stable-near-zero-tail/1+bounded-bisection/1",
  inputContract: "sestina-welch-preparation/1.0.0",
  outputContract: "sestina-welch-statistics/1.0.0",
});
/** This contract is independent of Welch and is part of each OLS Run identity. */
export const OLS_EXECUTION_CONTRACT = Object.freeze({
  methodReference: "HC3 heteroskedasticity-robust covariance, MacKinnon and White (1985): https://doi.org/10.1016/0304-4076(85)90158-7",
  methodParameters: "OLS; intercept; no-weights; HC3; two-sided; Student-t approximate inference with residual df=n-k; confidence=0.95; complete-cases",
  numericalImplementation: "sestina-ols-hc3/1.0.0; centered-scaled-column-pivoted-householder-qr; rank=32*eps*max(n,k)*sqrt(n); condition-inf<=1e10; leverage-gap>1e-10; stdlib-python",
  inputContract: "sestina-ols-preparation/1.0.0",
  outputContract: "sestina-ols-hc3-result/1.0.0",
});
const WELCH_PREVIOUS_EXECUTION_CONTRACT = Object.freeze({
  ...WELCH_EXECUTION_CONTRACT,
  numericalImplementation: "sestina-welch/1.0.0+jStat-incomplete-beta/1.9.6+stdlib-lgamma+bounded-bisection/1",
});
export interface AnalysisResourceLimits {
  maxInputBytes: number;
  maxRows: number;
  maxGroups: number;
  maxOutputBytes: number;
  timeoutMs: number;
}
export const ANALYSIS_LIMITS: Readonly<AnalysisResourceLimits> = Object.freeze({
  maxInputBytes: 2_097_152,
  maxRows: 10_000,
  maxGroups: 1000,
  maxOutputBytes: 1_048_576,
  timeoutMs: 5000,
});
export interface AnalysisMethodV1 {
  schemaVersion: "1.0.0";
  id: "descriptive-statistics";
  version: "1.0.0";
  variables: { subject: string; group: string; value: string };
  missing: "exclude_value_keep_record";
  duplicates: "subject_group_value_keep_first" | "keep_all";
  seed: number;
}
export interface AnalysisPreparationV2 {
  version: "1.0.0";
  numericConversion: "strict_decimal";
  missingMarkers: Record<string, string[]>;
  dictionary: {
    valueMeaning: string | null;
    unit: string | null;
    observationUnit: string | null;
    sampleUnit: string | null;
  };
}
export interface AnalysisMethodV2 {
  schemaVersion: "1.0.0";
  id: "descriptive-statistics";
  version: "2.0.0";
  variables: { subject: string | null; group: string | null; value: string };
  missing: "exclude_value_keep_record";
  duplicates: "subject_group_value_keep_first" | "keep_all";
  seed: number;
  preparation: AnalysisPreparationV2;
}
export interface AnalysisMethodWelch {
  schemaVersion: "1.0.0";
  id: "welch-two-sample";
  version: "1.0.0";
  variables: { subject: string | null; group: string; value: string };
  missing: "exclude_value_keep_record";
  duplicates: "keep_all";
  seed: 0;
  preparation: AnalysisPreparationV2;
  comparison: { referenceGroup: string; comparisonGroup: string };
  independence: { design: "independent"; rationale: string };
  algorithm: "sestina-welch/1.0.0";
}
export interface AnalysisMethodOls {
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
    dictionary: Record<string, { meaning: string; unit: string | null }>;
    observationUnit: string | null;
    sampleUnit: string | null;
  };
  independence: { design: "independent"; rationale: string };
  algorithm: "sestina-ols-hc3/1.0.0";
}
/** Distinct result envelope: regression is not a descriptive group/value result. */
export interface AnalysisOlsResult {
  schemaVersion: "1.0.0";
  methodId: "ols-hc3";
  methodVersion: "1.0.0";
  inputRows: number;
  processedRows: number;
  unprocessedRows: number;
  excludedRows: number;
  ols: OlsStatistics;
}
export interface AnalysisWelchStatistics {
  schemaVersion: "1.0.0";
  algorithm: "sestina-welch/1.0.0";
  referenceGroup: string;
  comparisonGroup: string;
  status: "estimable" | "not_estimable";
  reason: "insufficient_sample" | "both_zero_variance" | "numerical_failure" | null;
  estimate: number | null;
  standardError: number | null;
  degreesOfFreedom: number | null;
  t: number | null;
  pTwoSided: number | null;
  ci95: { lower: number | null; upper: number | null };
  sampleFlow: {
    inputRows: number; selectedRows: number; unselectedRows: number;
    missingValueRows: number; referenceValidRows: number; comparisonValidRows: number;
    unitCheck: "checked" | "not_provided";
  };
}
export type AnalysisMethod = AnalysisMethodV1 | AnalysisMethodV2 | AnalysisMethodWelch | AnalysisMethodOls;
export interface OlsCommonSampleOrigin {
  kind:"configuration"|"result";
  runId:string;
  inputHash:string;
  goalRevision:number;
  scopeDigest:string;
  workflow:{schemaVersion:"1.0.0";kind:"analysis";revision:number;config:Record<string,unknown>};
  sourceRef:unknown;
  modelId:string|null;
}
export interface OlsCommonSampleAgreement {
  schemaVersion: "1.0.0";
  source: {artifactId:string;revisionId:string;digest:string;originalDigest:string;parser:string;format:string;inputSnapshotDigest:string};
  labels: [string,string];
  methods: [AnalysisMethodOls,AnalysisMethodOls];
  originalSnapshotDigests: [string,string];
  recordDigests: [string,string];
  commonRecordsDigest: string;
  /** Absent only in previously saved v2 commitments. */
  origins?: [OlsCommonSampleOrigin,OlsCommonSampleOrigin];
}
export type AnalysisPreparationCommitment = {
  version:"1.0.0"; confirmationDigest:string; sourceDigest:string; snapshotDigest:string;
} | {
  version:"2.0.0"; confirmationDigest:string; sourceDigest:string; snapshotDigest:string;
  commonSample:{agreement:OlsCommonSampleAgreement; agreementDigest:string; side:0|1};
};
/** Strictly parse both historical preparation and the two-model commitment. */
export function parseAnalysisPreparationCommitment(input:unknown, methodInput:AnalysisMethod):AnalysisPreparationCommitment {
  const preparation = kernelRecord(input,["version","confirmationDigest","sourceDigest","snapshotDigest","commonSample"]);
  for (const key of ["confirmationDigest","sourceDigest","snapshotDigest"]) kernelSha(preparation[key]);
  if (preparation.version === "1.0.0" && preparation.commonSample === undefined) return input as AnalysisPreparationCommitment;
  if (preparation.version !== "2.0.0" || parseAnalysisMethod(methodInput).id !== "ols-hc3") throw new KernelFault("invalid_record");
  const common = kernelRecord(preparation.commonSample,["agreement","agreementDigest","side"]);
  kernelSha(common.agreementDigest);
  if (common.side !== 0 && common.side !== 1) throw new KernelFault("invalid_record");
  const agreement=kernelRecord(common.agreement,["schemaVersion","source","labels","methods","originalSnapshotDigests","recordDigests","commonRecordsDigest","origins"]);
  if (agreement.schemaVersion !== "1.0.0" || kernelHash(agreement) !== common.agreementDigest) throw new KernelFault("invalid_record");
  const source=kernelRecord(agreement.source,["artifactId","revisionId","digest","originalDigest","parser","format","inputSnapshotDigest"]);
  for (const key of ["artifactId","revisionId","parser"]) kernelText(source[key],512);
  for (const key of ["digest","originalDigest","inputSnapshotDigest"]) kernelSha(source[key]);
  if (source.digest !== preparation.sourceDigest || !["csv","json"].includes(String(source.format))) throw new KernelFault("invalid_record");
  if (!Array.isArray(agreement.labels) || agreement.labels.length !== 2) throw new KernelFault("invalid_record");
  agreement.labels.forEach(label=>{kernelText(label,512);});
  if (!Array.isArray(agreement.methods) || agreement.methods.length !== 2) throw new KernelFault("invalid_record");
  const rawMethods = agreement.methods;
  const methods = rawMethods.map(parseAnalysisMethod);
  if (methods.some((method,index)=>method.id !== "ols-hc3" || kernelHash(method) !== kernelHash(rawMethods[index])) || kernelHash(methods[common.side]) !== kernelHash(parseAnalysisMethod(methodInput))) throw new KernelFault("invalid_record");
  for (const key of ["originalSnapshotDigests","recordDigests"]) {
    const values = agreement[key];
    if (!Array.isArray(values) || values.length !== 2) throw new KernelFault("invalid_record");
    values.forEach(kernelSha);
  }
  kernelSha(agreement.commonRecordsDigest);
  if (agreement.origins !== undefined) {
    if (!Array.isArray(agreement.origins) || agreement.origins.length!==2) throw new KernelFault("invalid_record");
    const runIds:string[]=[];
    agreement.origins.forEach((entry,index)=>{
      const origin=kernelRecord(entry,["kind","runId","inputHash","goalRevision","scopeDigest","workflow","sourceRef","modelId"]);
      if (!["configuration","result"].includes(String(origin.kind))) throw new KernelFault("invalid_record");
      kernelText(origin.runId,160);kernelSha(origin.inputHash);kernelSha(origin.scopeDigest);kernelInteger(origin.goalRevision,1);
      runIds.push(origin.runId);
      const workflow=kernelRecord(origin.workflow,["schemaVersion","kind","revision","config"]);
      if (workflow.schemaVersion!=="1.0.0" || workflow.kind!=="analysis") throw new KernelFault("invalid_record");
      kernelInteger(workflow.revision,1);
      const config=kernelRecord(workflow.config,["sourceKey","format","method","backend","dataDictionary","preparation"]);
      if (kernelHash(parseAnalysisMethod(config.method))!==kernelHash(methods[index])) throw new KernelFault("invalid_record");
      const originalPreparation=kernelRecord(config.preparation,["version","confirmationDigest","sourceDigest","snapshotDigest"]);
      if (originalPreparation.version!=="1.0.0") throw new KernelFault("invalid_record");
      if (origin.kind==="configuration") {
        if (origin.sourceRef!==null || origin.modelId!==null) throw new KernelFault("invalid_record");
      } else {
        const ref=kernelRecord(origin.sourceRef,["schemaVersion","sourceKind","projectId","runId","jobAttemptId","ownerTaskId","ownerAgentId","goalRevision","grantRevision","executionIdentity","manifestDigest","inputSnapshotDigest","methodDigest","input","output","planId","planDigest","approvalMessageId"]);
        if (ref.runId!==origin.runId || typeof origin.modelId!=="string" || !/^olsmodel_[a-f0-9]{32}$/.test(origin.modelId)) throw new KernelFault("invalid_record");
      }
    });
    if (runIds[0]===runIds[1]) throw new KernelFault("invalid_record");
  }
  return input as AnalysisPreparationCommitment;
}
export function olsCommonSampleRule(preparation:AnalysisPreparationCommitment|undefined):OlsCommonSampleRule|undefined {
  return preparation?.version === "2.0.0" ? {methods:preparation.commonSample.agreement.methods,side:preparation.commonSample.side} : undefined;
}
export interface AnalysisRow {
  subject: string | null;
  group: string | null;
  value: number | null;
  sourceRecord?: number;
}
export interface AnalysisGroupStatistics {
  group: string | null;
  uniqueRows: number;
  nonmissingRows: number;
  missingValueRows: number;
  sum: number;
  mean: number | null;
  minimum?: number | null;
  maximum?: number | null;
  median?: number | null;
  sampleStandardDeviation?: number | null;
  undefinedMetrics?: Partial<Record<AnalysisMetricV2, AnalysisMetricUndefinedReason>>;
}
export type AnalysisMetricV2 = "minimum" | "maximum" | "median" | "sampleStandardDeviation";
export type AnalysisMetricUndefinedReason = "no_valid_values" | "requires_at_least_two_values";
export const ANALYSIS_V2_DEFINITION_SOURCES = Object.freeze({
  median: "NIST/SEMATECH e-Handbook of Statistical Methods, 1.3.5.1 Measures of Location: https://www.itl.nist.gov/div898/handbook/eda/section3/eda351.htm",
  sampleStandardDeviation: "NIST/SEMATECH e-Handbook of Statistical Methods, 1.3.5.6 Measures of Scale: https://itl.nist.gov/div898/handbook/eda/section3/eda356.htm",
});
/** Strict output identity check, with one v2 sample-SD-specific Python/JS libm allowance. */
export function analysisStatisticsMatch(observed: unknown, expected: AnalysisStatistics | AnalysisOlsResult, inputMethod: AnalysisMethod): boolean {
  const method = parseAnalysisMethod(inputMethod);
  const equal = (actual: unknown, wanted: unknown, key = "", path: readonly (string | number)[] = []): boolean => {
    if (typeof actual === "number" || typeof wanted === "number") {
      if (typeof actual !== "number" || typeof wanted !== "number" || !Number.isFinite(actual) || !Number.isFinite(wanted)) return false;
      if (actual === wanted) return true;
      if (method.id === "ols-hc3") {
        if (["inputRows", "processedRows", "unprocessedRows", "excludedRows", "n", "k", "degreesOfFreedom"].includes(key)) return false;
        if (key === "pTwoSided" && (actual <= 0 || wanted <= 0)) return false;
        let rounding = 0;
        if ("ols" in expected) {
          const model = expected.ols, factor = 64 * Number.EPSILON * Math.max(model.n, model.k);
          if (path[0] === "ols" && path[1] === "covariance" && typeof path[2] === "number" && typeof path[3] === "number" && model.covariance) {
            const a = model.covariance[path[2]]?.[path[2]], b = model.covariance[path[3]]?.[path[3]];
            if (typeof a === "number" && typeof b === "number" && a >= 0 && b >= 0) {
              const scale = Math.sqrt(a) * Math.sqrt(b);
              if (Number.isFinite(scale)) rounding = factor * scale;
            }
          } else if (path[0] === "ols" && path[1] === "coefficients" && typeof path[2] === "number" && key === "estimate") {
            const se = model.coefficients[path[2]]?.standardError;
            if (typeof se === "number" && Number.isFinite(se)) rounding = factor * Math.max(Math.abs(se), Math.abs(wanted));
          } else if (["t", "log10PTwoSided", "rSquared", "adjustedRSquared"].includes(key)) rounding = factor;
        }
        return Math.abs(actual - wanted) <= 5e-9 * Math.max(Math.abs(actual), Math.abs(wanted)) + rounding + 8 * Number.MIN_VALUE;
      }
      if (method.id === "welch-two-sample") {
        if (["inputRows","uniqueRows","duplicateRows","missingValueRows","nonmissingRows","processedRows","unprocessedRows","selectedRows","unselectedRows","referenceValidRows","comparisonValidRows"].includes(key)) return false;
        if (actual === 0 || wanted === 0) return false;
        if (key === "pTwoSided" && (actual <= 0 || wanted <= 0)) return false;
        const tolerance = 2e-10 * Math.max(Math.abs(actual), Math.abs(wanted)) + 8 * Number.MIN_VALUE;
        return Math.abs(actual - wanted) <= tolerance;
      }
      if (method.version === "2.0.0" && key === "sampleStandardDeviation") {
        if (actual === 0 || wanted === 0) return false;
        // Relative error scales with the statistic. The additive subnormal
        // allowance is capped at eight representable subnormal steps.
        const tolerance = 8 * Number.EPSILON * Math.max(Math.abs(actual), Math.abs(wanted)) + 8 * Number.MIN_VALUE;
        return Math.abs(actual - wanted) <= tolerance;
      }
      return false;
    }
    if (Object.is(actual, wanted)) return true;
    if (Array.isArray(actual) || Array.isArray(wanted)) {
      if (!Array.isArray(actual) || !Array.isArray(wanted) || actual.length !== wanted.length) return false;
      return actual.every((item,index)=>equal(item,wanted[index],key,[...path,index]));
    }
    if (!actual || !wanted || typeof actual !== "object" || typeof wanted !== "object") return false;
    const actualKeys = Object.keys(actual).sort(), wantedKeys = Object.keys(wanted).sort();
    if (actualKeys.length !== wantedKeys.length || actualKeys.some((item,index)=>item !== wantedKeys[index])) return false;
    return actualKeys.every((item)=>equal((actual as Record<string,unknown>)[item],(wanted as Record<string,unknown>)[item],item,[...path,item]));
  };
  return equal(observed,expected);
}
export interface AnalysisStatistics {
  schemaVersion: "1.0.0";
  methodVersion: "1.0.0" | "2.0.0";
  inputRows: number;
  uniqueRows: number;
  duplicateRows: number;
  missingValueRows: number;
  nonmissingRows: number;
  sum: number;
  mean: number | null;
  groups: AnalysisGroupStatistics[];
  minimum?: number | null;
  maximum?: number | null;
  median?: number | null;
  sampleStandardDeviation?: number | null;
  undefinedMetrics?: Partial<Record<AnalysisMetricV2, AnalysisMetricUndefinedReason>>;
  processedRows: number;
  unprocessedRows: number;
  welch?: AnalysisWelchStatistics;
}
export class AnalysisWorkflowError extends Error {
  constructor(
    readonly reason:
      | "invalid_method"
      | "invalid_dataset"
      | "malformed_syntax"
      | "input_limit_exceeded"
      | "row_limit_exceeded"
      | "column_limit_exceeded"
      | "group_limit_exceeded"
      | "invalid_notebook"
      | "unsupported_notebook_version"
      | "output_limit_exceeded"
      | "unit_missing"
      | "unit_duplicate"
      | "unit_cross_group"
      | "incompatible_model_conditions",
    readonly processedRows?: number,
    readonly location?: { record: number; field: string },
  ) {
    super(location ? `${reason}: record ${location.record}, field ${location.field}` : reason);
    this.name = "AnalysisWorkflowError";
  }
}
export function parseAnalysisMethod(input: unknown): AnalysisMethod {
  const m = kernelRecord(input, [
    "schemaVersion",
    "id",
    "version",
    "variables",
    "missing",
    "duplicates",
    "seed",
    "preparation",
    "comparison",
    "independence",
    "algorithm",
  ]);
  if (m.id === "ols-hc3") {
    if (m.schemaVersion !== "1.0.0" || m.version !== "1.0.0" || m.algorithm !== "sestina-ols-hc3/1.0.0" || m.seed !== 0 || m.missing !== "complete_cases" || m.duplicates !== "keep_all" || m.comparison !== undefined)
      throw new AnalysisWorkflowError("invalid_method");
    const variables = kernelRecord(m.variables, ["subject", "outcome", "predictors"]);
    if (!Array.isArray(variables.predictors) || variables.predictors.length < 1 || variables.predictors.length > 8) throw new AnalysisWorkflowError("invalid_method");
    const predictors: unknown[] = variables.predictors;
    const fields: unknown[] = [variables.outcome, ...predictors];
    const selected: unknown[] = variables.subject === null ? fields : [variables.subject, ...fields];
    for (const field of selected) {
      kernelText(field, 128);
      if (field !== field.normalize("NFC") || ["__proto__", "constructor", "prototype"].includes(field)) throw new AnalysisWorkflowError("invalid_method");
    }
    if (new Set(selected).size !== selected.length) throw new AnalysisWorkflowError("invalid_method");
    const prep = kernelRecord(m.preparation, ["version", "numericConversion", "missingMarkers", "dictionary", "observationUnit", "sampleUnit"]);
    if (prep.version !== "1.0.0" || prep.numericConversion !== "strict_decimal") throw new AnalysisWorkflowError("invalid_method");
    const markers = kernelRecord(prep.missingMarkers, selected as string[]), dictionary = kernelRecord(prep.dictionary, fields as string[]);
    const normalizedMarkers = Object.create(null) as Record<string, string[]>, normalizedDictionary = Object.create(null) as AnalysisMethodOls["preparation"]["dictionary"];
    for (const field of fields as string[]) {
      if (!Object.hasOwn(markers, field) || !Array.isArray(markers[field]) || (markers[field] as unknown[]).length > 32) throw new AnalysisWorkflowError("invalid_method");
      const values = (markers[field] as unknown[]).map(value => { kernelText(value, 256); return value; });
      if (new Set(values).size !== values.length) throw new AnalysisWorkflowError("invalid_method");
      normalizedMarkers[field] = values;
      const entry = kernelRecord(dictionary[field], ["meaning", "unit"]);
      kernelText(entry.meaning, 2048);
      if (entry.unit !== null) kernelText(entry.unit, 128);
      normalizedDictionary[field] = {meaning:entry.meaning,unit:entry.unit};
    }
    if (variables.subject !== null && Object.hasOwn(markers, variables.subject as string)) {
      const values = markers[variables.subject as string];
      if (!Array.isArray(values) || values.length > 32) throw new AnalysisWorkflowError("invalid_method");
      normalizedMarkers[variables.subject as string] = values.map(value => {kernelText(value, 256); return value;});
      if (new Set(normalizedMarkers[variables.subject as string]).size !== values.length) throw new AnalysisWorkflowError("invalid_method");
    }
    for (const key of ["observationUnit", "sampleUnit"] as const) if (prep[key] !== null) kernelText(prep[key], 128);
    const independence = kernelRecord(m.independence, ["design", "rationale"]);
    kernelText(independence.rationale, 2048);
    if (independence.design !== "independent") throw new AnalysisWorkflowError("invalid_method");
    return {schemaVersion:"1.0.0",id:"ols-hc3",version:"1.0.0",variables:{subject:variables.subject as string|null,outcome:variables.outcome as string,predictors:variables.predictors as string[]},missing:"complete_cases",duplicates:"keep_all",seed:0,preparation:{version:"1.0.0",numericConversion:"strict_decimal",missingMarkers:normalizedMarkers,dictionary:normalizedDictionary,observationUnit:prep.observationUnit as string|null,sampleUnit:prep.sampleUnit as string|null},independence:{design:"independent",rationale:independence.rationale},algorithm:"sestina-ols-hc3/1.0.0"};
  }
  if (m.id === "welch-two-sample") {
    if (m.version !== "1.0.0" || m.algorithm !== "sestina-welch/1.0.0" || m.seed !== 0 || m.duplicates !== "keep_all")
      throw new AnalysisWorkflowError("invalid_method");
    const normalized = parseAnalysisMethod({schemaVersion:m.schemaVersion,id:"descriptive-statistics",version:"2.0.0",variables:m.variables,missing:m.missing,duplicates:m.duplicates,seed:m.seed,preparation:m.preparation});
    if (normalized.id !== "descriptive-statistics" || normalized.version !== "2.0.0" || normalized.variables.group === null)
      throw new AnalysisWorkflowError("invalid_method");
    for (const value of Object.values(normalized.preparation.dictionary)) kernelText(value, 2048);
    const comparison = kernelRecord(m.comparison, ["referenceGroup", "comparisonGroup"]);
    kernelText(comparison.referenceGroup, 512); kernelText(comparison.comparisonGroup, 512);
    if (comparison.referenceGroup === comparison.comparisonGroup) throw new AnalysisWorkflowError("invalid_method");
    const independence = kernelRecord(m.independence, ["design", "rationale"]);
    kernelText(independence.rationale, 2048);
    if (independence.design !== "independent") throw new AnalysisWorkflowError("invalid_method");
    return { ...normalized, id:"welch-two-sample", version:"1.0.0", variables:{...normalized.variables,group:normalized.variables.group}, duplicates:"keep_all", seed:0, comparison:{referenceGroup:comparison.referenceGroup,comparisonGroup:comparison.comparisonGroup},independence:{design:"independent",rationale:independence.rationale},algorithm:"sestina-welch/1.0.0" };
  }
  if (m.comparison !== undefined || m.independence !== undefined || m.algorithm !== undefined) throw new AnalysisWorkflowError("invalid_method");
  const version = m.version;
  if (
    m.schemaVersion !== "1.0.0" ||
    (version !== "1.0.0" && version !== "2.0.0") ||
    m.id !== "descriptive-statistics" ||
    m.missing !== "exclude_value_keep_record" ||
    !["subject_group_value_keep_first", "keep_all"].includes(
      String(m.duplicates),
    )
  )
    throw new AnalysisWorkflowError("invalid_method");
  const variables = kernelRecord(m.variables, ["subject", "group", "value"]);
  const selected = [variables.subject, variables.group, variables.value];
  for (const field of selected) {
    if (field === null && version === "2.0.0") continue;
    kernelText(field, 128);
    if (field !== field.normalize("NFC"))
      throw new AnalysisWorkflowError("invalid_method");
  }
  if (
    (version === "1.0.0" && selected.some((v) => v === null)) ||
    variables.value === null ||
    new Set(selected.filter((v) => v !== null)).size !==
      selected.filter((v) => v !== null).length ||
    selected.some((v) =>
      ["__proto__", "constructor", "prototype"].includes(String(v)),
    ) ||
    (version === "2.0.0" && variables.subject === null && m.duplicates !== "keep_all")
  )
    throw new AnalysisWorkflowError("invalid_method");
  kernelInteger(m.seed, 0);
  kernelText(variables.value, 128);
  const base = {
    schemaVersion: "1.0.0",
    id: "descriptive-statistics",
    version,
    variables: { subject: variables.subject as string | null, group: variables.group as string | null, value: variables.value },
    missing: "exclude_value_keep_record",
    duplicates: m.duplicates as AnalysisMethod["duplicates"],
    seed: m.seed,
  };
  if (version === "1.0.0") {
    if (m.preparation !== undefined) throw new AnalysisWorkflowError("invalid_method");
    return base as AnalysisMethodV1;
  }
  const prep = kernelRecord(m.preparation, ["version", "numericConversion", "missingMarkers", "dictionary"]);
  if (prep.version !== "1.0.0" || prep.numericConversion !== "strict_decimal")
    throw new AnalysisWorkflowError("invalid_method");
  const missingMarkers = kernelRecord(prep.missingMarkers, Object.keys(prep.missingMarkers as object));
  if (Object.keys(missingMarkers).length > 128) throw new AnalysisWorkflowError("invalid_method");
  const normalizedMarkers: Record<string, string[]> = {};
  for (const [field, rawMarkers] of Object.entries(missingMarkers)) {
    kernelText(field, 128);
    if (field !== field.normalize("NFC") || !Array.isArray(rawMarkers) || rawMarkers.length > 32)
      throw new AnalysisWorkflowError("invalid_method");
    const markers = rawMarkers.map((marker) => {
      kernelText(marker, 256);
      return marker;
    });
    if (new Set(markers).size !== markers.length) throw new AnalysisWorkflowError("invalid_method");
    normalizedMarkers[field] = markers;
  }
  const dictionary = kernelRecord(prep.dictionary, ["valueMeaning", "unit", "observationUnit", "sampleUnit"]);
  const normalizedDictionary = {} as AnalysisPreparationV2["dictionary"];
  for (const key of ["valueMeaning", "unit", "observationUnit", "sampleUnit"] as const) {
    const value = dictionary[key];
    if (value !== null) kernelText(value, key === "valueMeaning" ? 2048 : 128);
    normalizedDictionary[key] = value;
  }
  if (variables.subject === variables.group && variables.subject !== null)
    throw new AnalysisWorkflowError("invalid_method");
  return {
    ...base,
    version: "2.0.0",
    variables: base.variables,
    preparation: { version: "1.0.0", numericConversion: "strict_decimal", missingMarkers: normalizedMarkers, dictionary: normalizedDictionary },
  } as AnalysisMethodV2;
}
function record(input: unknown): Record<string, unknown> {
  if (input === null || typeof input !== "object" || Array.isArray(input))
    throw new AnalysisWorkflowError("invalid_dataset");
  return input as Record<string, unknown>;
}
// Strict CSV state machine: quoted commas/newlines, escaped quotes and CRLF.
// It neither evaluates formulas nor treats malformed rows as missing data.
export type AnalysisRecords = Record<string, unknown>[] & { columns: readonly string[] };
function csvRows(text: string): AnalysisRecords {
  const table: string[][] = [];
  let row: string[] = [],
    field = "",
    quoted = false,
    closed = false;
  const addRow = () => {
    row.push(field);
    table.push(row);
    row = [];
    field = "";
    closed = false;
    if (table.length > ANALYSIS_LIMITS.maxRows + 1)
      throw new AnalysisWorkflowError("row_limit_exceeded");
  };
  for (let i = 0; i < text.length; i++) {
    const char = text.charAt(i);
    if (quoted) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
          closed = true;
        }
      } else field += char;
      continue;
    }
    if (char === ",") {
      row.push(field);
      field = "";
      closed = false;
      if (row.length > 128) throw new AnalysisWorkflowError("invalid_dataset");
    } else if (char === "\r" || char === "\n") {
      addRow();
      if (char === "\r" && text[i + 1] === "\n") i++;
    } else if (char === '"' && field === "" && !closed) quoted = true;
    else {
      if (closed || char === '"')
        throw new AnalysisWorkflowError("malformed_syntax");
      field += char;
    }
  }
  if (quoted) throw new AnalysisWorkflowError("malformed_syntax");
  if (field !== "" || row.length > 0 || closed) addRow();
  const headers = table.shift();
  if (
    !headers?.length ||
    headers.length > 128 ||
    headers.some((h) => !h || h.length > 128) ||
    new Set(headers).size !== headers.length
  )
    throw new AnalysisWorkflowError("invalid_dataset");
  const records = table.map((values) => {
    if (values.length !== headers.length)
      throw new AnalysisWorkflowError("invalid_dataset");
    return Object.fromEntries(
      headers.map((header, index) => [header, values[index] ?? ""]),
    );
  });
  Object.defineProperty(records, "columns", { value: headers, enumerable: false });
  return records as AnalysisRecords;
}
function label(value: unknown): string {
  if (typeof value !== "string" || value.length === 0 || value.length > 512)
    throw new AnalysisWorkflowError("invalid_dataset");
  return value;
}
export function parseAnalysisRecords(text: string, format: string): AnalysisRecords {
  if (
    typeof text !== "string" ||
    Buffer.byteLength(text, "utf8") > ANALYSIS_LIMITS.maxInputBytes
  )
    throw new AnalysisWorkflowError("input_limit_exceeded");
  let raw: unknown, columns: string[] = [];
  try {
    if (format === "csv") {
      raw = csvRows(text.replace(/^\uFEFF/, ""));
      columns = [...(raw as AnalysisRecords).columns];
    }
    else if (format === "json") {
      try {
        raw = JSON.parse(text.replace(/^\uFEFF/, ""));
      } catch {
        throw new AnalysisWorkflowError("malformed_syntax");
      }
      if (!Array.isArray(raw)) {
        const wrapper = record(raw);
        if (Object.keys(wrapper).some((key) => key !== "rows"))
          throw new AnalysisWorkflowError("invalid_dataset");
        raw = wrapper.rows;
      }
    } else throw new AnalysisWorkflowError("invalid_dataset");
  } catch (error) {
    if (error instanceof AnalysisWorkflowError) throw error;
    throw new AnalysisWorkflowError("malformed_syntax");
  }
  if (!Array.isArray(raw)) throw new AnalysisWorkflowError("invalid_dataset");
  if (raw.length > ANALYSIS_LIMITS.maxRows)
    throw new AnalysisWorkflowError("row_limit_exceeded");
  if (format === "json") columns = [...new Set((raw as unknown[]).flatMap((item) => Object.keys(record(item))))];
  const records = raw.map((item) => {
    const r = record(item);
    if (Object.keys(r).length > 128)
      throw new AnalysisWorkflowError("invalid_dataset");
    return r;
  });
  Object.defineProperty(records, "columns", { value: columns, enumerable: false });
  return records as AnalysisRecords;
}
export function parseAnalysisDataset(
  text: string,
  format: string,
  inputMethod: AnalysisMethod,
): AnalysisRow[] {
  const method = parseAnalysisMethod(inputMethod);
  if (method.id === "ols-hc3") throw new AnalysisWorkflowError("invalid_method");
  let raw: AnalysisRecords;
  try { raw = parseAnalysisRecords(text, format); }
  catch (error) {
    if (method.id === "descriptive-statistics" && method.version === "1.0.0" && error instanceof AnalysisWorkflowError && error.reason === "malformed_syntax")
      throw new AnalysisWorkflowError("invalid_dataset");
    throw error;
  }
  if (method.id === "welch-two-sample" || method.version === "2.0.0") {
    if (raw.columns.length > 128) throw new AnalysisWorkflowError("column_limit_exceeded");
    const markers = method.preparation.missingMarkers;
    const mapped = [method.variables.subject, method.variables.group, method.variables.value].filter((key): key is string => key !== null);
    for (const field of mapped) {
      if (!raw.columns.includes(field))
        throw new AnalysisWorkflowError("invalid_dataset", undefined, {record:1,field});
    }
    return raw.map((r, index) => {
      const isMissing = (field: string, value: unknown) => value === undefined || value === null || value === "" || (typeof value === "string" && (markers[field] ?? []).includes(value));
      const nullableLabel = (field: string | null) => {
        if (field === null) return null;
        const rawValue = r[field];
        if (isMissing(field, rawValue)) return null;
        return label(rawValue);
      };
      const rawValue = r[method.variables.value];
      let value: number | null = null;
      if (!isMissing(method.variables.value, rawValue)) {
        if (typeof rawValue === "number") value = rawValue;
        else if (typeof rawValue === "string" && /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(rawValue)) value = Number(rawValue);
        else throw new AnalysisWorkflowError("invalid_dataset", undefined, {record:index + 1,field:method.variables.value});
        if (!Number.isFinite(value)) throw new AnalysisWorkflowError("invalid_dataset", undefined, {record:index + 1,field:method.variables.value});
        if (Math.abs(value) > 1_000_000_000) throw new AnalysisWorkflowError("invalid_dataset", undefined, {record:index + 1,field:method.variables.value});
      }
      return {subject: nullableLabel(method.variables.subject), group: nullableLabel(method.variables.group), value, sourceRecord:index + 1};
    });
  }
  return raw.map((r) => {
    if (!Object.values(method.variables).every((key) => Object.hasOwn(r, key)))
      throw new AnalysisWorkflowError("invalid_dataset");
    const rawValue = r[method.variables.value];
    let value: number | null = null;
    if (rawValue !== null && rawValue !== "") {
      if (format === "csv") {
        if (
          typeof rawValue !== "string" ||
          !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(rawValue)
        )
          throw new AnalysisWorkflowError("invalid_dataset");
        value = Number(rawValue);
      } else {
        if (typeof rawValue !== "number")
          throw new AnalysisWorkflowError("invalid_dataset");
        value = rawValue;
      }
      if (!Number.isFinite(value) || Math.abs(value) > 1_000_000_000)
        throw new AnalysisWorkflowError("invalid_dataset");
    }
    return {
      subject: label(r[method.variables.subject]),
      group: label(r[method.variables.group]),
      value,
    };
  });
}
// Chunk boundaries permit a caller to yield and cancel this invocation only.
export function* iterateAnalysisStatistics(
  rows: readonly AnalysisRow[],
  input: AnalysisMethod,
): Generator<number, AnalysisStatistics> {
  const method = parseAnalysisMethod(input);
  if (method.id === "ols-hc3") throw new AnalysisWorkflowError("invalid_method");
  if (method.id === "welch-two-sample") return computeWelchStatistics(rows, method);
  if (method.version === "2.0.0") return yield* iterateAnalysisStatisticsV2(rows, method);
  if (rows.length > ANALYSIS_LIMITS.maxRows)
    throw new AnalysisWorkflowError("row_limit_exceeded");
  const seen = new Set<string>(),
    groups = new Map<string, AnalysisGroupStatistics>();
  const stats: AnalysisStatistics = {
    schemaVersion: "1.0.0",
    methodVersion: "1.0.0",
    inputRows: rows.length,
    uniqueRows: 0,
    duplicateRows: 0,
    missingValueRows: 0,
    nonmissingRows: 0,
    sum: 0,
    mean: null,
    groups: [],
    processedRows: 0,
    unprocessedRows: rows.length,
  };
  for (const row of rows) {
    if (row.subject === null || row.group === null) throw new AnalysisWorkflowError("invalid_dataset");
    label(row.subject);
    label(row.group);
    if (
      row.value !== null &&
      (typeof row.value !== "number" ||
        !Number.isFinite(row.value) ||
        Math.abs(row.value) > 1_000_000_000)
    )
      throw new AnalysisWorkflowError("invalid_dataset");
    const key = JSON.stringify([row.subject, row.group, row.value]);
    if (method.duplicates !== "keep_all" && seen.has(key))
      stats.duplicateRows++;
    else {
      seen.add(key);
      stats.uniqueRows++;
      let group = groups.get(row.group);
      if (!group) {
        if (groups.size >= ANALYSIS_LIMITS.maxGroups)
          throw new AnalysisWorkflowError(
            "group_limit_exceeded",
            stats.processedRows,
          );
        group = {
          group: row.group,
          uniqueRows: 0,
          nonmissingRows: 0,
          missingValueRows: 0,
          sum: 0,
          mean: null,
        };
        groups.set(row.group, group);
      }
      group.uniqueRows++;
      if (row.value === null) {
        stats.missingValueRows++;
        group.missingValueRows++;
      } else {
        stats.nonmissingRows++;
        stats.sum += row.value;
        group.nonmissingRows++;
        group.sum += row.value;
      }
    }
    stats.processedRows++;
    stats.unprocessedRows--;
    if (stats.processedRows % 128 === 0) yield stats.processedRows;
  }
  stats.mean = stats.nonmissingRows ? stats.sum / stats.nonmissingRows : null;
  // First-appearance order is deterministic and matches the exported Python.
  stats.groups = [...groups.values()].map((g) => ({
    ...g,
    mean: g.nonmissingRows ? g.sum / g.nonmissingRows : null,
  }));
  return stats;
}
function metricsV2(values: readonly number[]) {
  const sorted = [...values].sort((a, b) => a - b), n = sorted.length;
  const undefinedMetrics: Partial<Record<AnalysisMetricV2, AnalysisMetricUndefinedReason>> = {};
  let minimum: number | null = null, maximum: number | null = null, median: number | null = null, sampleStandardDeviation: number | null = null;
  if (n === 0) {
    for (const metric of ["minimum", "maximum", "median", "sampleStandardDeviation"] as const) undefinedMetrics[metric] = "no_valid_values";
  } else {
    minimum = sorted[0] ?? null;
    maximum = sorted[n - 1] ?? null;
    const middle = Math.floor(n / 2);
    median = n % 2 === 1 ? sorted[middle] ?? null : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
    if (n < 2) undefinedMetrics.sampleStandardDeviation = "requires_at_least_two_values";
    else {
      // Scale offsets from the first observation so both tiny squares and large
      // common offsets remain representable during the two-pass sample variance.
      const anchor = values[0] ?? 0;
      let scale = 0;
      for (const value of values) scale = Math.max(scale, Math.abs(value - anchor));
      if (scale === 0) sampleStandardDeviation = 0;
      else {
        const offsets = values.map((value) => (value - anchor) / scale), meanOffset = offsets.reduce((sum, value) => sum + value / n, 0);
        let squaredDeviation = 0, compensation = 0;
        for (const value of offsets) {
          const term = (value - meanOffset) ** 2 - compensation;
          const next = squaredDeviation + term;
          compensation = (next - squaredDeviation) - term;
          squaredDeviation = next;
        }
        sampleStandardDeviation = scale * Math.sqrt(Math.max(0, squaredDeviation / (n - 1)));
      }
    }
  }
  return {minimum, maximum, median, sampleStandardDeviation, undefinedMetrics};
}
function* iterateAnalysisStatisticsV2(rows: readonly AnalysisRow[], method: AnalysisMethodV2): Generator<number, AnalysisStatistics> {
  if (rows.length > ANALYSIS_LIMITS.maxRows) throw new AnalysisWorkflowError("row_limit_exceeded");
  const seen = new Set<string>(), grouped = new Map<string | null, {rows:number; missing:number; values:number[]}>(), values: number[] = [];
  let uniqueRows=0, duplicateRows=0, missingValueRows=0, sum=0, processedRows=0;
  for (const row of rows) {
    if (row.subject !== null) label(row.subject);
    if (row.group !== null) label(row.group);
    if (method.variables.subject === null && row.subject !== null || method.variables.group === null && row.group !== null)
      throw new AnalysisWorkflowError("invalid_dataset", processedRows, {record:processedRows+1,field:"mapping"});
    if (row.value !== null && (typeof row.value !== "number" || !Number.isFinite(row.value) || Math.abs(row.value) > 1_000_000_000))
      throw new AnalysisWorkflowError("invalid_dataset", processedRows, {record:processedRows+1,field:method.variables.value});
    const duplicateKey = JSON.stringify([row.subject, row.group, row.value]);
    const duplicate = method.duplicates !== "keep_all" && row.subject !== null && seen.has(duplicateKey);
    if (duplicate) duplicateRows++;
    else {
      if (row.subject !== null) seen.add(duplicateKey);
      uniqueRows++;
      if (row.value === null) missingValueRows++;
      else { values.push(row.value); sum += row.value; }
      if (method.variables.group !== null) {
        let group = grouped.get(row.group);
        if (!group) {
          if (grouped.size >= ANALYSIS_LIMITS.maxGroups) throw new AnalysisWorkflowError("group_limit_exceeded", processedRows);
          group = {rows:0,missing:0,values:[]}; grouped.set(row.group,group);
        }
        group.rows++;
        if (row.value === null) group.missing++;
        else group.values.push(row.value);
      }
    }
    processedRows++;
    if (processedRows % 128 === 0) yield processedRows;
  }
  const summary = (n:number, missing:number, selected:number, valuesForSummary:readonly number[], total:number) => ({
    uniqueRows:n, nonmissingRows:selected, missingValueRows:missing, sum:total,
    mean:selected ? total / selected : null, ...metricsV2(valuesForSummary),
  });
  const overall = summary(uniqueRows,missingValueRows,values.length,values,sum);
  const groups: AnalysisGroupStatistics[] = [...grouped.entries()].map(([group, value]) => ({
    group, ...summary(value.rows,value.missing,value.values.length,value.values,value.values.reduce((a,b)=>a+b,0)),
  }));
  return {
    schemaVersion:"1.0.0", methodVersion:"2.0.0", inputRows:rows.length,
    ...overall, duplicateRows, groups, processedRows, unprocessedRows:rows.length-processedRows,
  };
}
export function computeAnalysisStatistics(
  rows: readonly AnalysisRow[],
  method: AnalysisMethod,
): AnalysisStatistics {
  const iterator = iterateAnalysisStatistics(rows, method);
  let step = iterator.next();
  while (!step.done) step = iterator.next();
  return step.value;
}
export type AnalysisJobStatus =
  | "prepared"
  | "running"
  | "completed"
  | "failed"
  | "cancelled"
  | "uncertain"
  | "not_executed";
export function transitionAnalysisJob(
  from: AnalysisJobStatus,
  to: AnalysisJobStatus,
): AnalysisJobStatus {
  const next: Record<AnalysisJobStatus, readonly AnalysisJobStatus[]> = {
    prepared: ["running", "cancelled", "not_executed", "failed"],
    running: ["completed", "failed", "cancelled", "uncertain"],
    completed: [],
    failed: [],
    cancelled: [],
    uncertain: [],
    not_executed: [],
  };
  if (!Object.hasOwn(next, from) || !next[from].includes(to))
    throw new KernelFault("illegal_transition");
  return to;
}
export interface AnalysisExecutionIdentityInput {
  schemaVersion: "1.0.0";
  projectId: string;
  runId: string;
  taskId: string;
  agentId: string;
  goalRevision: number;
  inputs: readonly {
    materialId: string;
    revision: number | string;
    digest: string;
    originalDigest?: string;
    parser?: string;
  }[];
  method: AnalysisMethod;
  codeDigest: string;
  backend: string;
  environment: Record<string, string>;
  limits: Record<string, number>;
  dataDictionary?: Record<string, string>;
  preparation?: AnalysisPreparationCommitment;
  inputSnapshotDigest?: string;
  permissions?: {
    read: "approved_input_snapshot";
    write: "managed_candidates";
    network: false;
    subprocesses: false;
  };
  expectedArtifacts?: readonly string[];
}
export function analysisExecutionIdentity(
  input: AnalysisExecutionIdentityInput,
): string {
  const shape = kernelRecord(input, [
    "schemaVersion",
    "projectId",
    "runId",
    "taskId",
    "agentId",
    "goalRevision",
    "inputs",
    "method",
    "codeDigest",
    "backend",
    "environment",
    "limits",
    "dataDictionary",
    "preparation",
    "inputSnapshotDigest",
    "permissions",
    "expectedArtifacts",
  ]);
  if (shape.schemaVersion !== "1.0.0") throw new KernelFault("future_schema");
  for (const id of [
    input.projectId,
    input.runId,
    input.taskId,
    input.agentId,
    input.backend,
  ])
    kernelText(id, 512);
  kernelInteger(input.goalRevision, 0);
  kernelSha(input.codeDigest);
  const method = parseAnalysisMethod(input.method);
  if ((method.id === "welch-two-sample" || method.id === "ols-hc3" || method.version === "2.0.0") !== (input.preparation !== undefined)) throw new KernelFault("invalid_record");
  if (method.id === "ols-hc3" && !Object.entries(OLS_EXECUTION_CONTRACT).every(([key,value]) => input.environment[key] === value)) throw new KernelFault("invalid_record");
  if (method.id === "welch-two-sample") {
    const entries = Object.entries(WELCH_EXECUTION_CONTRACT);
    const current = entries.every(([key,value]) => input.environment[key] === value);
    const previous = Object.entries(WELCH_PREVIOUS_EXECUTION_CONTRACT).every(([key,value]) => input.environment[key] === value) && previousWelchCodeDigestMatches(method,input.codeDigest,true);
    const legacy = entries.every(([key]) => input.environment[key] === undefined) && legacyWelchCodeDigestMatches(method,input.codeDigest,true);
    if (!current && !previous && !legacy) throw new KernelFault("invalid_record");
  }
  if (input.preparation !== undefined) {
    parseAnalysisPreparationCommitment(input.preparation, method);
  }
  if (
    !Array.isArray(shape.inputs) ||
    !input.inputs.length ||
    input.inputs.length > 128
  )
    throw new KernelFault("invalid_record");
  for (const source of input.inputs) {
    kernelText(source.materialId, 512);
    kernelSha(source.digest);
    if (source.originalDigest !== undefined) kernelSha(source.originalDigest);
    if (source.parser !== undefined) kernelText(source.parser, 512);
    if (typeof source.revision === "number") kernelInteger(source.revision, 1);
    else kernelText(source.revision, 512);
  }
  for (const value of Object.values(input.environment)) kernelText(value, 2048);
  for (const value of Object.values(input.limits)) kernelInteger(value, 1);
  if (input.dataDictionary)
    for (const value of Object.values(input.dataDictionary))
      kernelText(value, 2048);
  if (input.inputSnapshotDigest !== undefined)
    kernelSha(input.inputSnapshotDigest);
  if (input.permissions !== undefined) {
    const p = kernelRecord(input.permissions, [
      "read",
      "write",
      "network",
      "subprocesses",
    ]);
    if (
      p.read !== "approved_input_snapshot" ||
      p.write !== "managed_candidates" ||
      p.network !== false ||
      p.subprocesses !== false
    )
      throw new KernelFault("invalid_record");
  }
  if (input.expectedArtifacts !== undefined) {
    if (
      !Array.isArray(shape.expectedArtifacts) ||
      !input.expectedArtifacts.length ||
      input.expectedArtifacts.length > 128 ||
      new Set(input.expectedArtifacts).size !== input.expectedArtifacts.length
    )
      throw new KernelFault("invalid_record");
    for (const name of input.expectedArtifacts) {
      kernelText(name, 128);
      if (!/^[a-zA-Z0-9 _-]+\.(json|csv|py|ipynb|txt)$/.test(name))
        throw new KernelFault("invalid_record");
    }
  }
  return kernelHash(input);
}
export interface AnalysisExecutionManifest {
  schemaVersion: "1.0.0";
  executionIdentity: string;
  identity: AnalysisExecutionIdentityInput;
  status: AnalysisJobStatus;
  exitCode: number | null;
  artifacts: readonly { name: string; digest: string; bytes: number }[];
  safeLog: readonly string[];
  unfinishedSteps: readonly string[];
}
export function createAnalysisExecutionManifest(
  input: Omit<AnalysisExecutionManifest, "schemaVersion" | "executionIdentity">,
): AnalysisExecutionManifest {
  const identity = analysisExecutionIdentity(input.identity);
  if (
    ![
      "prepared",
      "running",
      "completed",
      "failed",
      "cancelled",
      "uncertain",
      "not_executed",
    ].includes(input.status)
  )
    throw new KernelFault("invalid_record");
  if (input.exitCode !== null) {
    kernelInteger(input.exitCode, 0);
    if (input.exitCode > 255) throw new KernelFault("invalid_record");
  }
  if (
    (input.status === "not_executed" || input.status === "prepared") &&
    input.exitCode !== null
  )
    throw new KernelFault("invalid_record");
  if (
    input.artifacts.length > 128 ||
    input.safeLog.length > 128 ||
    input.unfinishedSteps.length > 128
  )
    throw new KernelFault("invalid_record");
  for (const artifact of input.artifacts) {
    kernelText(artifact.name, 128);
    kernelSha(artifact.digest);
    kernelInteger(artifact.bytes, 0);
    if (artifact.bytes > ANALYSIS_LIMITS.maxInputBytes)
      throw new KernelFault("invalid_record");
    if (
      /[/\\]/.test(artifact.name) ||
      Array.from(artifact.name).some((char) => char.charCodeAt(0) < 32)
    )
      throw new KernelFault("invalid_record");
  }
  for (const line of [...input.safeLog, ...input.unfinishedSteps])
    kernelText(line, 2048);
  return JSON.parse(
    kernelCanonicalJson({
      ...input,
      schemaVersion: "1.0.0",
      executionIdentity: identity,
    }),
  ) as AnalysisExecutionManifest;
}

export function createAnalysisPythonScript(input: AnalysisMethod, commonSample?:OlsCommonSampleRule): string {
  const method = parseAnalysisMethod(input);
  if (commonSample) {
    const rule=kernelRecord(commonSample,["methods","side"]);
    if (method.id !== "ols-hc3" || (rule.side !== 0 && rule.side !== 1) || kernelHash(parseAnalysisMethod(commonSample.methods[rule.side])) !== kernelHash(method)) throw new KernelFault("invalid_record");
    const other = parseAnalysisMethod(commonSample.methods[rule.side === 0 ? 1 : 0]);
    if (other.id !== "ols-hc3") throw new KernelFault("invalid_record");
    return createOlsPythonScript(method,other);
  }
  if (method.id === "ols-hc3") return createOlsPythonScript(method);
  if (method.id === "welch-two-sample") return createWelchPythonScript(method, createAnalysisPythonScriptV2({...method,id:"descriptive-statistics",version:"2.0.0"}));
  if (method.version === "2.0.0") return createAnalysisPythonScriptV2(method);
  // Standard-library reproduction only. This script is never executed by this module.
  return `# Sestina descriptive-statistics/1.0.0; candidate reproduction, not executed.\n# Run explicitly in your own reviewed environment: python analysis.py input.json result.json\n# JSON input: array of records or {"rows": [...]}; CSV uses UTF-8 with unique headers.\nimport csv, json, math, pathlib, sys\nMETHOD = json.loads(${JSON.stringify(JSON.stringify(method))})\n\ndef analyze(path):\n    text = pathlib.Path(path).read_text(encoding="utf-8-sig")\n    if len(text.encode("utf-8")) > 2097152:\n        raise ValueError("input_limit_exceeded")\n    is_csv = str(path).lower().endswith(".csv")\n    if is_csv:\n        import io\n        reader = csv.DictReader(io.StringIO(text), strict=True)\n        if not reader.fieldnames or len(set(reader.fieldnames)) != len(reader.fieldnames):\n            raise ValueError("invalid_dataset")\n        records = list(reader)\n    else:\n        records = json.loads(text)\n        if isinstance(records, dict):\n            if set(records) != {"rows"}:\n                raise ValueError("invalid_dataset")\n            records = records["rows"]\n    if not isinstance(records, list) or len(records) > 10000:\n        raise ValueError("row_limit_exceeded")\n    result = dict(schemaVersion="1.0.0", methodVersion="1.0.0", inputRows=len(records), uniqueRows=0, duplicateRows=0, missingValueRows=0, nonmissingRows=0, sum=0.0, mean=None, groups=[], processedRows=len(records), unprocessedRows=0)\n    seen, groups = set(), {}\n    for record in records:\n        subject, group, value = [record[METHOD["variables"][key]] for key in ("subject", "group", "value")]\n        if not isinstance(subject, str) or not subject or len(subject) > 512 or not isinstance(group, str) or not group or len(group) > 512:\n            raise ValueError("invalid_dataset")\n        if value is None or value == "":\n            value = None\n        else:\n            if not is_csv and (isinstance(value, bool) or not isinstance(value, (int, float))):\n                raise ValueError("invalid_dataset")\n            value = float(value)\n            if not math.isfinite(value) or abs(value) > 1000000000:\n                raise ValueError("invalid_dataset")\n        key = (subject, group, value)\n        if METHOD["duplicates"] != "keep_all" and key in seen:\n            result["duplicateRows"] += 1\n            continue\n        seen.add(key)\n        if group not in groups:\n            if len(groups) >= 1000:\n                raise ValueError("group_limit_exceeded")\n            groups[group] = dict(group=group, uniqueRows=0, nonmissingRows=0, missingValueRows=0, sum=0.0, mean=None)\n        current = groups[group]\n        for target in (result, current):\n            target["uniqueRows"] += 1\n            if value is None:\n                target["missingValueRows"] += 1\n            else:\n                target["nonmissingRows"] += 1\n                target["sum"] += value\n    for target in [result, *groups.values()]:\n        target["mean"] = target["sum"] / target["nonmissingRows"] if target["nonmissingRows"] else None\n    result["groups"] = list(groups.values())\n    return result\n\nif __name__ == "__main__":\n    if len(sys.argv) != 3:\n        raise SystemExit("Usage: python analysis.py input.json|input.csv result.json")\n    output = json.dumps(analyze(sys.argv[1]), ensure_ascii=False, indent=2, allow_nan=False)\n    if len(output.encode("utf-8")) > 1048576:\n        raise ValueError("output_limit_exceeded")\n    with open(sys.argv[2], "x", encoding="utf-8") as destination:\n        destination.write(output + "\\n")\n`;
}
function createAnalysisPythonScriptV2(method: AnalysisMethodV2): string {
  return `# Sestina descriptive-statistics/2.0.0
# Sample standard deviation uses n-1. Median averages the two middle values for even n.
import csv, json, math, pathlib, re, sys
METHOD = json.loads(${JSON.stringify(JSON.stringify(method))})
VARIABLES = METHOD["variables"]
MARKERS = METHOD["preparation"]["missingMarkers"]
NUMBER = re.compile(r"^[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:[eE][+-]?\\d+)?$")
def read_data(path):
    content = pathlib.Path(path).read_text(encoding="utf-8-sig")
    if len(content.encode("utf-8")) > 2097152: raise ValueError("input_limit_exceeded")
    if str(path).lower().endswith(".csv"):
        import io
        reader = csv.DictReader(io.StringIO(content, newline=""), strict=True)
        columns = reader.fieldnames
        if not columns or len(columns) > 128 or any(not field or len(field) > 128 for field in columns) or len(set(columns)) != len(columns): raise ValueError("invalid_dataset")
        rows = list(reader)
        if any(None in row or any(row.get(field) is None for field in columns) for row in rows): raise ValueError("invalid_dataset")
    else:
        rows = json.loads(content)
        if isinstance(rows, dict):
            if set(rows) != {"rows"}: raise ValueError("invalid_dataset")
            rows = rows["rows"]
        columns = None
    if not isinstance(rows, list): raise ValueError("invalid_dataset")
    if len(rows) > 10000: raise ValueError("row_limit_exceeded")
    if any(not isinstance(row, dict) or len(row) > 128 for row in rows): raise ValueError("invalid_dataset")
    if columns is None: columns = {field for row in rows for field in row}
    if len(columns) > 128: raise ValueError("column_limit_exceeded")
    return rows, set(columns)
def is_missing(field, value):
    return value is None or value == "" or (isinstance(value, str) and value in MARKERS.get(field, []))
def parse_numeric(field, value, row_number):
    if is_missing(field, value): return None
    if isinstance(value, bool): raise ValueError(f"invalid_dataset: record {row_number}, field {field}")
    if isinstance(value, (int, float)): number = float(value)
    elif isinstance(value, str) and NUMBER.fullmatch(value): number = float(value)
    else: raise ValueError(f"invalid_dataset: record {row_number}, field {field}")
    if not math.isfinite(number) or abs(number) > 1000000000: raise ValueError(f"invalid_dataset: record {row_number}, field {field}")
    return number
def parse_label(field, value, row_number):
    if field is None or is_missing(field, value): return None
    if not isinstance(value, str) or not value or len(value) > 512: raise ValueError(f"invalid_dataset: record {row_number}, field {field}")
    return value
def summary(values, unique, missing_count):
    total = 0.0
    for value in values: total += value
    n = len(values)
    mean = total / n if n else None
    undefined = {}
    if n == 0:
        minimum = maximum = median = sd = None
        undefined = {"minimum":"no_valid_values", "maximum":"no_valid_values", "median":"no_valid_values", "sampleStandardDeviation":"no_valid_values"}
    else:
        ordered = sorted(values)
        minimum, maximum = ordered[0], ordered[-1]
        middle = n // 2
        median = ordered[middle] if n % 2 else (ordered[middle - 1] + ordered[middle]) / 2
        if n < 2:
            sd = None
            undefined["sampleStandardDeviation"] = "requires_at_least_two_values"
        else:
            anchor = values[0]
            scale = max(abs(value - anchor) for value in values)
            if scale == 0:
                sd = 0.0
            else:
                offsets = [(value - anchor) / scale for value in values]
                mean_offset = 0.0
                for value in offsets: mean_offset += value / n
                squared = compensation = 0.0
                for value in offsets:
                    term = (value - mean_offset) ** 2 - compensation
                    next_value = squared + term
                    compensation = (next_value - squared) - term
                    squared = next_value
                sd = scale * math.sqrt(max(0.0, squared / (n - 1)))
    return dict(uniqueRows=unique, nonmissingRows=n, missingValueRows=missing_count, sum=total, mean=mean, minimum=minimum, maximum=maximum, median=median, sampleStandardDeviation=sd, undefinedMetrics=undefined)
def analyze(path):
    records, columns = read_data(path)
    selected = [field for field in VARIABLES.values() if field is not None]
    if len(selected) != len(set(selected)): raise ValueError("invalid_method")
    if any(field not in columns for field in selected): raise ValueError("invalid_dataset: record 1, field mapping")
    seen, grouped, values = set(), {}, []
    unique = duplicates = missing_count = 0
    for index, row in enumerate(records, 1):
        subject = parse_label(VARIABLES["subject"], row.get(VARIABLES["subject"]) if VARIABLES["subject"] else None, index)
        group = parse_label(VARIABLES["group"], row.get(VARIABLES["group"]) if VARIABLES["group"] else None, index)
        value = parse_numeric(VARIABLES["value"], row.get(VARIABLES["value"]), index)
        key = (subject, group, value)
        if METHOD["duplicates"] != "keep_all" and subject is not None and key in seen:
            duplicates += 1
            continue
        if subject is not None: seen.add(key)
        unique += 1
        if value is None: missing_count += 1
        else: values.append(value)
        if VARIABLES["group"] is not None:
            current = grouped.setdefault(group, {"unique":0, "missing":0, "values":[]})
            if len(grouped) > 1000: raise ValueError("group_limit_exceeded")
            current["unique"] += 1
            if value is None: current["missing"] += 1
            else: current["values"].append(value)
    output_groups = [dict(group=group, **summary(item["values"], item["unique"], item["missing"])) for group, item in grouped.items()]
    return dict(schemaVersion="1.0.0", methodVersion="2.0.0", inputRows=len(records), **summary(values, unique, missing_count), duplicateRows=duplicates, groups=output_groups, processedRows=len(records), unprocessedRows=0)
if __name__ == "__main__":
    if len(sys.argv) != 3: raise SystemExit("Usage: python analysis.py input.json|input.csv result.json")
    result = json.dumps(analyze(sys.argv[1]), ensure_ascii=False, indent=2, allow_nan=False)
    if len(result.encode("utf-8")) > 1048576: raise ValueError("output_limit_exceeded")
    with open(sys.argv[2], "x", encoding="utf-8") as destination: destination.write(result + "\\n")
`;
}
function notebookRecord(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    throw new AnalysisWorkflowError("invalid_notebook");
  return value as Record<string, unknown>;
}
function notebookKeys(
  value: Record<string, unknown>,
  allowed: readonly string[],
): void {
  if (Object.keys(value).some((key) => !allowed.includes(key)))
    throw new AnalysisWorkflowError("invalid_notebook");
}
function optionalNotebookText(
  value: Record<string, unknown>,
  fields: readonly string[],
): void {
  if (
    fields.some(
      (key) => value[key] !== undefined && typeof value[key] !== "string",
    )
  )
    throw new AnalysisWorkflowError("invalid_notebook");
}
function notebookCellMetadata(
  meta: Record<string, unknown>,
  kind: unknown,
): void {
  if (
    meta.name !== undefined &&
    (typeof meta.name !== "string" || !meta.name || /[\r\n]/.test(meta.name))
  )
    throw new AnalysisWorkflowError("invalid_notebook");
  if (
    meta.tags !== undefined &&
    (!Array.isArray(meta.tags) ||
      meta.tags.some(
        (tag) => typeof tag !== "string" || !tag || tag.includes(","),
      ) ||
      new Set(meta.tags).size !== meta.tags.length)
  )
    throw new AnalysisWorkflowError("invalid_notebook");
  if (meta.jupyter !== undefined) {
    const jupyter = notebookRecord(meta.jupyter);
    for (const key of ["source_hidden", "outputs_hidden"])
      if (jupyter[key] !== undefined && typeof jupyter[key] !== "boolean")
        throw new AnalysisWorkflowError("invalid_notebook");
  }
  if (kind === "raw") optionalNotebookText(meta, ["format"]);
  if (kind === "code") {
    if (meta.collapsed !== undefined && typeof meta.collapsed !== "boolean")
      throw new AnalysisWorkflowError("invalid_notebook");
    if (
      meta.scrolled !== undefined &&
      ![true, false, "auto"].includes(meta.scrolled as string | boolean)
    )
      throw new AnalysisWorkflowError("invalid_notebook");
    if (
      meta.execution !== undefined &&
      Object.values(notebookRecord(meta.execution)).some(
        (value) => typeof value !== "string",
      )
    )
      throw new AnalysisWorkflowError("invalid_notebook");
  }
}
function multiline(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value) && value.every((line) => typeof line === "string"))
    return value.join("");
  throw new AnalysisWorkflowError("invalid_notebook");
}
function executionCount(value: unknown, nullable = true): void {
  if (nullable && value === null) return;
  if (!Number.isSafeInteger(value) || Number(value) < 0)
    throw new AnalysisWorkflowError("invalid_notebook");
}
function validateMimeBundle(value: unknown): Record<string, unknown> {
  const bundle = notebookRecord(value);
  for (const [mime, data] of Object.entries(bundle)) {
    if (!mime.includes("/"))
      throw new AnalysisWorkflowError("invalid_notebook");
    if (!/^application\/(.*\+)?json$/.test(mime)) multiline(data);
  }
  return bundle;
}
export interface AnalysisNotebookInspection {
  nbformat: 4;
  minor: number;
  cellCount: number;
  codeCellCount: number;
  hiddenCellCount: number;
  outputCount: number;
  activeMimeCount: number;
  executionStatus: "not_executed";
  provenance: "external_unverified";
  safeTextPreview: string;
  previewTruncated: boolean;
}
// Validation of the supported nbformat 4.0–4.5 interchange subset, based on
// https://nbformat.readthedocs.io/en/latest/format_description.html . Unknown
// cell/output versions fail closed. No cell or rich output is evaluated/rendered.
export function inspectAnalysisNotebook(
  text: string,
): AnalysisNotebookInspection {
  if (
    typeof text !== "string" ||
    Buffer.byteLength(text, "utf8") > ANALYSIS_LIMITS.maxInputBytes
  )
    throw new AnalysisWorkflowError("input_limit_exceeded");
  let notebook: Record<string, unknown>;
  try {
    notebook = notebookRecord(JSON.parse(text));
  } catch {
    throw new AnalysisWorkflowError("invalid_notebook");
  }
  notebookKeys(notebook, ["nbformat", "nbformat_minor", "metadata", "cells"]);
  if (
    notebook.nbformat !== 4 ||
    !Number.isSafeInteger(notebook.nbformat_minor) ||
    Number(notebook.nbformat_minor) < 0 ||
    Number(notebook.nbformat_minor) > 5
  )
    throw new AnalysisWorkflowError("unsupported_notebook_version");
  const metadata = notebookRecord(notebook.metadata);
  if (metadata.kernelspec !== undefined) {
    const k = notebookRecord(metadata.kernelspec);
    if (typeof k.name !== "string" || typeof k.display_name !== "string")
      throw new AnalysisWorkflowError("invalid_notebook");
  }
  if (metadata.language_info !== undefined) {
    const language = notebookRecord(metadata.language_info);
    if (typeof language.name !== "string")
      throw new AnalysisWorkflowError("invalid_notebook");
    optionalNotebookText(language, [
      "file_extension",
      "mimetype",
      "pygments_lexer",
    ]);
    if (
      language.codemirror_mode !== undefined &&
      typeof language.codemirror_mode !== "string"
    )
      notebookRecord(language.codemirror_mode);
  }
  optionalNotebookText(metadata, ["title"]);
  if (
    metadata.orig_nbformat !== undefined &&
    (!Number.isSafeInteger(metadata.orig_nbformat) ||
      Number(metadata.orig_nbformat) < 1)
  )
    throw new AnalysisWorkflowError("invalid_notebook");
  if (metadata.authors !== undefined) {
    if (!Array.isArray(metadata.authors))
      throw new AnalysisWorkflowError("invalid_notebook");
    for (const author of metadata.authors)
      optionalNotebookText(notebookRecord(author), ["name"]);
  }
  if (!Array.isArray(notebook.cells) || notebook.cells.length > 1000)
    throw new AnalysisWorkflowError("invalid_notebook");
  const info: AnalysisNotebookInspection = {
    nbformat: 4,
    minor: Number(notebook.nbformat_minor),
    cellCount: notebook.cells.length,
    codeCellCount: 0,
    hiddenCellCount: 0,
    outputCount: 0,
    activeMimeCount: 0,
    executionStatus: "not_executed",
    provenance: "external_unverified",
    safeTextPreview: "",
    previewTruncated: false,
  };
  const ids = new Set<string>();
  const names = new Set<string>();
  const previews: string[] = [];
  for (const item of notebook.cells) {
    const cell = notebookRecord(item),
      meta = notebookRecord(cell.metadata);
    notebookCellMetadata(meta, cell.cell_type);
    if (typeof meta.name === "string") {
      if (names.has(meta.name))
        throw new AnalysisWorkflowError("invalid_notebook");
      names.add(meta.name);
    }
    multiline(cell.source);
    if (info.minor >= 5 || cell.id !== undefined) {
      if (
        typeof cell.id !== "string" ||
        !/^[a-zA-Z0-9_-]{1,64}$/.test(cell.id) ||
        ids.has(cell.id)
      )
        throw new AnalysisWorkflowError("invalid_notebook");
      ids.add(cell.id);
    }
    if (meta.jupyter !== undefined) {
      const j = notebookRecord(meta.jupyter);
      if (j.source_hidden === true || j.outputs_hidden === true)
        info.hiddenCellCount++;
    }
    if (cell.cell_type === "markdown" || cell.cell_type === "raw") {
      notebookKeys(cell, [
        "id",
        "cell_type",
        "metadata",
        "source",
        "attachments",
      ]);
      if (cell.attachments !== undefined)
        for (const value of Object.values(notebookRecord(cell.attachments)))
          validateMimeBundle(value);
      if (cell.outputs !== undefined || cell.execution_count !== undefined)
        throw new AnalysisWorkflowError("invalid_notebook");
      continue;
    }
    if (cell.cell_type !== "code" || !Array.isArray(cell.outputs))
      throw new AnalysisWorkflowError("invalid_notebook");
    notebookKeys(cell, [
      "id",
      "cell_type",
      "metadata",
      "source",
      "outputs",
      "execution_count",
    ]);
    executionCount(cell.execution_count);
    info.codeCellCount++;
    for (const raw of cell.outputs) {
      const output = notebookRecord(raw);
      info.outputCount++;
      if (info.outputCount > 5000)
        throw new AnalysisWorkflowError("invalid_notebook");
      if (output.output_type === "stream") {
        notebookKeys(output, ["output_type", "name", "text"]);
        if (output.name !== "stdout" && output.name !== "stderr")
          throw new AnalysisWorkflowError("invalid_notebook");
        previews.push(multiline(output.text));
      } else if (output.output_type === "error") {
        notebookKeys(output, ["output_type", "ename", "evalue", "traceback"]);
        if (
          typeof output.ename !== "string" ||
          typeof output.evalue !== "string" ||
          !Array.isArray(output.traceback) ||
          !output.traceback.every((v) => typeof v === "string")
        )
          throw new AnalysisWorkflowError("invalid_notebook");
        previews.push(`${output.ename}: ${output.evalue}`);
      } else if (
        output.output_type === "display_data" ||
        output.output_type === "execute_result"
      ) {
        notebookKeys(
          output,
          output.output_type === "execute_result"
            ? ["output_type", "metadata", "data", "execution_count"]
            : ["output_type", "metadata", "data"],
        );
        notebookRecord(output.metadata);
        if (output.output_type === "execute_result")
          executionCount(output.execution_count);
        const data = validateMimeBundle(output.data);
        if (data["text/plain"] !== undefined)
          previews.push(multiline(data["text/plain"]));
        info.activeMimeCount += Object.keys(data).filter((mime) =>
          [
            "text/html",
            "application/javascript",
            "text/javascript",
            "image/svg+xml",
          ].includes(mime),
        ).length;
      } else throw new AnalysisWorkflowError("invalid_notebook");
    }
  }
  const preview = previews.join("\n");
  info.safeTextPreview = preview.slice(0, 6000);
  info.previewTruncated = preview.length > 6000;
  return info;
}
export function createAnalysisNotebook(
  code: string,
  description: string,
): string {
  kernelText(code, 524_288);
  kernelText(description, 16_384);
  const marker = '\nif __name__ == "__main__":';
  const notebookCode =
    (code.startsWith("# Sestina descriptive-statistics/") || code.startsWith("# Sestina ols-hc3/")) &&
    code.includes(marker)
      ? code.slice(0, code.indexOf(marker)) +
        '\n# After reviewing the method, explicitly run with your approved input:\n# result = analyze("input.json")\n# print(json.dumps(result, ensure_ascii=False, indent=2))\n'
      : code;
  const notebook = JSON.stringify(
    {
      nbformat: 4,
      nbformat_minor: 5,
      metadata: {
        kernelspec: {
          name: "python3",
          display_name: "Python 3",
          language: "python",
        },
        language_info: { name: "python" },
        sestina: {
          schemaVersion: "1.0.0",
          executionStatus: "not_executed",
          candidate: true,
        },
      },
      cells: [
        {
          cell_type: "markdown",
          id: "analysis-plan",
          metadata: {},
          source: description,
        },
        {
          cell_type: "code",
          id: `analysis-${createHash("sha256").update(code).digest("hex").slice(0, 16)}`,
          metadata: {},
          source: notebookCode,
          execution_count: null,
          outputs: [],
        },
      ],
    },
    null,
    2,
  );
  inspectAnalysisNotebook(notebook);
  return notebook;
}

/** Exact variant for a preallocated output slot; never executes in the Kernel. */
export function createIsolatedAnalysisCode(method: AnalysisMethod, commonSample?:OlsCommonSampleRule): string {
  return createAnalysisPythonScript(method,commonSample).replace('open(sys.argv[2], "x",', 'open(sys.argv[2], "w",');
}
function replaceGeneratedSegment(source: string, current: string, historical: string): string | null {
  const start = source.indexOf(current);
  if (start < 0 || source.slice(start + current.length).includes(current)) return null;
  return `${source.slice(0, start)}${historical}${source.slice(start + current.length)}`;
}
/** Read the exact first Welch script already executed before its header and
 * explicit execution-contract fields were corrected; never emit it for a new Run. */
function initialWelchGeneratedCode(method: AnalysisMethodWelch): string | null {
  const prior = previousWelchGeneratedCode(method);
  if (prior === null) return null;
  return replaceGeneratedSegment(prior,
    "# Sestina welch-two-sample/1.0.0\n# Welch-Satterthwaite two-sided test; comparison minus reference; H0=0; 95% CI.\n# Source: https://www.itl.nist.gov/div898/handbook/eda/section3/eda353.htm\n# Numeric implementation: jStat incomplete beta/1.9.6, stdlib lgamma and bounded bisection.",
    "# Sestina descriptive-statistics/2.0.0\n# Sample standard deviation uses n-1. Median averages the two middle values for even n.");
}
/** The second exact script fixed the header but preceded the small-t stability repair. */
function previousWelchGeneratedCode(method: AnalysisMethodWelch): string | null {
  return replaceGeneratedSegment(createAnalysisPythonScript(method),
    "def two_sided(t, df):\n    if abs(t) < 1:\n        square = t*t\n        return 1-beta_i(square/(df+square), 0.5, df/2)\n    return beta_i(df/(df+t*t), df/2, 0.5)",
    "def two_sided(t, df):\n    return beta_i(df/(df+t*t), df/2, 0.5)");
}
function legacyWelchCodeDigestMatches(method: AnalysisMethodWelch, codeDigest: string, isolated: boolean): boolean {
  const source = initialWelchGeneratedCode(method);
  if (source === null) return false;
  const code = isolated ? source.replace('open(sys.argv[2], "x",', 'open(sys.argv[2], "w",') : source;
  return createHash("sha256").update(code,"utf8").digest("hex") === codeDigest;
}
function previousWelchCodeDigestMatches(method: AnalysisMethodWelch, codeDigest: string, isolated: boolean): boolean {
  const source = previousWelchGeneratedCode(method);
  if (source === null) return false;
  const code = isolated ? source.replace('open(sys.argv[2], "x",', 'open(sys.argv[2], "w",') : source;
  return createHash("sha256").update(code,"utf8").digest("hex") === codeDigest;
}
function initialV2GeneratedCode(method: AnalysisMethodV2): string | null {
  const current = createAnalysisPythonScriptV2(method),
    withInitialMedian = replaceGeneratedSegment(
      current,
      "median = ordered[middle] if n % 2 else (ordered[middle - 1] + ordered[middle]) / 2",
      "median = ordered[middle] if n % 2 else ordered[middle - 1] / 2 + ordered[middle] / 2",
    );
  if (withInitialMedian === null) return null;
  return replaceGeneratedSegment(
    withInitialMedian,
    "            anchor = values[0]\n            scale = max(abs(value - anchor) for value in values)\n            if scale == 0:\n                sd = 0.0\n            else:\n                offsets = [(value - anchor) / scale for value in values]\n                mean_offset = 0.0\n                for value in offsets: mean_offset += value / n\n                squared = compensation = 0.0\n                for value in offsets:\n                    term = (value - mean_offset) ** 2 - compensation\n                    next_value = squared + term\n                    compensation = (next_value - squared) - term\n                    squared = next_value\n                sd = scale * math.sqrt(max(0.0, squared / (n - 1)))",
    "            mean_term = 0.0\n            for value in values: mean_term += value / n\n            squared = compensation = 0.0\n            for value in values:\n                term = (value - mean_term) ** 2 - compensation\n                next_value = squared + term\n                compensation = (next_value - squared) - term\n                squared = next_value\n            sd = math.sqrt(max(0.0, squared / (n - 1)))",
  );
}
/**
 * Recognizes only exact built-in generated analysis code. The initial v2 Python
 * implementation is retained for completed Run identity checks; it is never
 * selected for new execution. User-selected code remains byte-for-byte checked.
 */
export function analysisGeneratedCodeDigestMatches(methodInput: AnalysisMethod, codeDigest: string, isolated: boolean, commonSample?:OlsCommonSampleRule): boolean {
  if (!/^[0-9a-f]{64}$/.test(codeDigest)) return false;
  const method = parseAnalysisMethod(methodInput),
    digest = (code: string) => createHash("sha256").update(code, "utf8").digest("hex"),
    current = isolated ? createIsolatedAnalysisCode(method,commonSample) : createAnalysisPythonScript(method,commonSample);
  if (digest(current) === codeDigest) return true;
  if (commonSample) return false;
  if (method.id === "welch-two-sample") {
    if (legacyWelchCodeDigestMatches(method,codeDigest,isolated)) return true;
    return previousWelchCodeDigestMatches(method,codeDigest,isolated);
  }
  if (method.id === "ols-hc3") {
    const legacy=createLegacyOlsPythonScript(method);
    const generated=isolated ? legacy.replace('open(sys.argv[2], "x",', 'open(sys.argv[2], "w",') : legacy;
    return digest(generated)===codeDigest;
  }
  if (method.version !== "2.0.0") return false;
  const initial = initialV2GeneratedCode(method);
  if (initial === null) return false;
  const generated = isolated ? initial.replace('open(sys.argv[2], "x",', 'open(sys.argv[2], "w",') : initial;
  return digest(generated) === codeDigest;
}
/** Explicit selection only. Prior notebook outputs are never executable evidence. */
export function approvedAnalysisCode(method: AnalysisMethod, execution?: {kind: "python" | "notebook"; source: string; digest: string}, commonSample?:OlsCommonSampleRule): string {
  if (!execution) return createIsolatedAnalysisCode(method,commonSample);
  if (commonSample) throw new KernelFault("invalid_record");
  kernelSha(execution.digest);
  if (createHash("sha256").update(execution.source, "utf8").digest("hex") !== execution.digest) throw new KernelFault("invalid_record");
  if (execution.kind === "python") return execution.source;
  const inspected = inspectAnalysisNotebook(execution.source);
  if (inspected.hiddenCellCount > 0) throw new AnalysisWorkflowError("invalid_notebook");
  const notebook = JSON.parse(execution.source) as {cells: {cell_type: string; source: string | string[]}[]};
  const cells = notebook.cells.filter(cell => cell.cell_type === "code").map(cell => Array.isArray(cell.source) ? cell.source.join("") : cell.source);
  if (!cells.length) throw new AnalysisWorkflowError("invalid_notebook");
  return cells.join("\n\n");
}
