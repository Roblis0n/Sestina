import { createHash } from "node:crypto";
import { kernelHash } from "./records.js";
import {
  ANALYSIS_LIMITS,
  AnalysisWorkflowError,
  parseAnalysisDataset,
  parseAnalysisMethod,
  parseAnalysisRecords,
  type AnalysisMethod,
  type AnalysisRow,
} from "./analysis-workflow.js";
import { checkWelchUnits } from "./welch-analysis.js";

export type AnalysisObservedType = "number" | "string" | "mixed" | "empty" | "boolean" | "other";
export interface AnalysisDataPreview {
  schemaVersion: "1.0.0";
  status: "ready" | "invalid" | "input_limit_exceeded" | "row_limit_exceeded";
  reason: string | null;
  sourceDigest: string | null;
  byteLength: number | null;
  readStatus: "complete" | "incomplete";
  inputRows: number | null;
  columns: readonly {
    name: string;
    observedType: AnalysisObservedType;
    missingRows: number;
    numericRows: number;
    invalidNumericRows: number;
  }[];
  sampleRows: readonly { sourceRecord: number; values: Record<string, unknown>; truncatedFields: readonly string[] }[];
  issues: readonly { sourceRecord: number; field: string; kind: "ordinary_missing" | "invalid_numeric" | "non_finite_numeric"; value: string | null }[];
  duplicateCandidates: readonly { firstRecord: number; duplicateRecord: number; kind: "exact_row" }[];
  duplicateCandidateCount: number;
}
export interface PreparedAnalysisData {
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
  retainedRows: readonly { preparedRecord: number; sourceRecord: number; subject: string | null; group: string | null; value: number | null }[];
  excludedDuplicates: readonly { sourceRecord: number; firstSourceRecord: number }[];
  failureLocations: readonly { sourceRecord: number | null; field: string | null; reason: string }[];
}

const NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
function digest(text: string): string { return createHash("sha256").update(text, "utf8").digest("hex"); }
function rawType(value: unknown): "number" | "string" | "boolean" | "other" | "missing" {
  if (value === undefined || value === null || value === "") return "missing";
  if (typeof value === "number") return "number";
  if (typeof value === "string") return "string";
  if (typeof value === "boolean") return "boolean";
  return "other";
}
function numericStatus(value: unknown): "missing" | "valid" | "invalid" | "nonfinite" {
  if (value === undefined || value === null || value === "") return "missing";
  if (typeof value === "number") return Number.isFinite(value) && Math.abs(value) <= 1_000_000_000 ? "valid" : "nonfinite";
  if (typeof value !== "string" || !NUMBER.test(value)) return "invalid";
  const parsed = Number(value);
  return Number.isFinite(parsed) && Math.abs(parsed) <= 1_000_000_000 ? "valid" : "nonfinite";
}
function partialPreview(text: string, format: string, reason: string): AnalysisDataPreview {
  return {
    schemaVersion: "1.0.0", status: reason === "input_limit_exceeded" ? "input_limit_exceeded" : reason === "row_limit_exceeded" ? "row_limit_exceeded" : "invalid",
    reason, sourceDigest: digest(text), byteLength: Buffer.byteLength(text, "utf8"), readStatus: "incomplete", inputRows: null,
    columns: [], sampleRows: [], issues: [], duplicateCandidates: [], duplicateCandidateCount: 0,
  };
}
/** Complete bounded-file scan for profiling; displayed examples remain bounded. */
export function previewAnalysisData(text: string, format: string): AnalysisDataPreview {
  if (typeof text !== "string") return partialPreview("", format, "invalid_dataset");
  if (Buffer.byteLength(text, "utf8") > ANALYSIS_LIMITS.maxInputBytes) return partialPreview(text, format, "input_limit_exceeded");
  let rows: ReturnType<typeof parseAnalysisRecords>;
  try { rows = parseAnalysisRecords(text, format); }
  catch (error) {
    const reason = error instanceof AnalysisWorkflowError ? error.reason : "invalid_dataset";
    return partialPreview(text, format, reason);
  }
  const names = [...rows.columns];
  if (names.length > 128) return partialPreview(text, format, "column_limit_exceeded");
  const columnStats = names.map((name) => {
    const values = rows.map((row) => row[name]);
    const types = new Set(values.map(rawType).filter((type) => type !== "missing"));
    const parsed = values.map(numericStatus);
    const missingRows = parsed.filter((value) => value === "missing").length;
    const numericRows = parsed.filter((value) => value === "valid").length;
    const invalidNumericRows = parsed.filter((value) => value === "invalid" || value === "nonfinite").length;
    const observedType: AnalysisObservedType = types.size > 1 ? "mixed" : (types.values().next().value ?? "empty");
    return { name, observedType, missingRows, numericRows, invalidNumericRows, parsed, values };
  });
  const issues: AnalysisDataPreview["issues"][number][] = [];
  for (const column of columnStats) for (let index = 0; index < rows.length; index++) {
    const status = column.parsed[index];
    if (status && status !== "valid") {
      if (issues.length < 50) issues.push({ sourceRecord: index + 1, field: column.name, kind: status === "missing" ? "ordinary_missing" : status === "nonfinite" ? "non_finite_numeric" : "invalid_numeric", value: typeof column.values[index] === "string" ? (column.values[index] as string).slice(0,512) : null });
    }
  }
  const samples = rows.slice(0,20).map((row, index) => {
    const values: Record<string, unknown> = {}, truncatedFields: string[] = [];
    for (const [field, value] of Object.entries(row)) {
      if (typeof value === "string" && value.length > 512) { values[field] = `${value.slice(0,512)}…`; truncatedFields.push(field); }
      else values[field] = value;
    }
    return { sourceRecord:index+1, values, truncatedFields };
  });
  const prior = new Map<string,number>(), duplicateCandidates: AnalysisDataPreview["duplicateCandidates"][number][] = [];
  let duplicateCandidateCount = 0;
  for (let index=0; index<rows.length; index++) {
    const key = JSON.stringify(
      Object.fromEntries(
        Object.entries(rows[index] ?? {}).sort(([a],[b])=>a.localeCompare(b)),
      ),
    );
    const first = prior.get(key);
    if (first !== undefined) { duplicateCandidateCount++; if (duplicateCandidates.length < 50) duplicateCandidates.push({firstRecord:first,duplicateRecord:index+1,kind:"exact_row"}); }
    else prior.set(key,index+1);
  }
  return {
    schemaVersion:"1.0.0", status:"ready", reason:null, sourceDigest:digest(text), byteLength:Buffer.byteLength(text,"utf8"), readStatus:"complete", inputRows:rows.length,
    columns:columnStats.map(({name,observedType,missingRows,numericRows,invalidNumericRows})=>({name,observedType,missingRows,numericRows,invalidNumericRows})), sampleRows:samples, issues, duplicateCandidates, duplicateCandidateCount,
  };
}

/** Rebuilds the exact analyzed rows from a frozen rule set without changing source bytes. */
export function prepareAnalysisData(text: string, format: string, inputMethod: AnalysisMethod): PreparedAnalysisData {
  const method = parseAnalysisMethod(inputMethod);
  if (method.id !== "welch-two-sample" && method.version !== "2.0.0") throw new AnalysisWorkflowError("invalid_method");
  const methodDigest = kernelHash(method), sourceDigest = digest(text);
  let rows: AnalysisRow[];
  try { rows = parseAnalysisDataset(text, format, method); if (method.id === "welch-two-sample") checkWelchUnits(rows,method); }
  catch (error) {
    const fault = error instanceof AnalysisWorkflowError ? error : new AnalysisWorkflowError("invalid_dataset");
    return { schemaVersion:"1.0.0", methodVersion:method.version, status:"invalid", reason:fault.reason, sourceDigest, methodDigest, snapshotDigest:null, snapshotText:null, confirmationDigest:null, counts:null, retainedRows:[], excludedDuplicates:[], failureLocations:[{sourceRecord:fault.location?.record ?? fault.processedRows ?? null,field:fault.location?.field ?? null,reason:fault.reason}] };
  }
  const seen = new Map<string,number>(), retainedRows: {preparedRecord:number;sourceRecord:number;subject:string|null;group:string|null;value:number|null}[] = [], excludedDuplicates: {sourceRecord:number;firstSourceRecord:number}[] = [];
  for (const [index,row] of rows.entries()) {
    const sourceRecord = row.sourceRecord ?? index+1, key = JSON.stringify([row.subject,row.group,row.value]);
    const first = method.duplicates !== "keep_all" && row.subject !== null ? seen.get(key) : undefined;
    if (first !== undefined) excludedDuplicates.push({sourceRecord,firstSourceRecord:first});
    else {
      if (method.duplicates !== "keep_all" && row.subject !== null) seen.set(key,sourceRecord);
      retainedRows.push({preparedRecord:retainedRows.length+1,sourceRecord,subject:row.subject,group:row.group,value:row.value});
    }
  }
  const welchFlow = method.id === "welch-two-sample" ? (() => {
    const selected = retainedRows.filter(row=>row.group===method.comparison.referenceGroup || row.group===method.comparison.comparisonGroup);
    return {selectedRows:selected.length,unselectedRows:retainedRows.length-selected.length,selectedMissingValueRows:selected.filter(row=>row.value===null).length,referenceValidRows:selected.filter(row=>row.group===method.comparison.referenceGroup && row.value!==null).length,comparisonValidRows:selected.filter(row=>row.group===method.comparison.comparisonGroup && row.value!==null).length,unitCheck:method.variables.subject===null?"not_provided" as const:"checked" as const};
  })() : null;
  const snapshotText = JSON.stringify({schemaVersion:"1.0.0",methodVersion:method.version,sourceDigest,methodDigest,rows:retainedRows,...(method.id === "welch-two-sample" ? {methodId:method.id,comparison:method.comparison,preparation:method.preparation,independence:method.independence,missing:method.missing,duplicates:method.duplicates,sampleFlow:welchFlow} : {})});
  const snapshotDigest = digest(snapshotText), confirmationDigest = kernelHash({sourceDigest,methodDigest,snapshotDigest});
  const retainedMissingValues = retainedRows.filter((row)=>row.value===null).length;
  return {
    schemaVersion:"1.0.0",methodVersion:method.version,status:"ready",reason:null,sourceDigest,methodDigest,snapshotDigest,snapshotText,confirmationDigest,
    counts:{originalRecords:rows.length,retainedRecords:retainedRows.length,excludedDuplicateRecords:excludedDuplicates.length,retainedValidValues:retainedRows.length-retainedMissingValues,retainedMissingValues,...(welchFlow ?? {})},
    retainedRows,excludedDuplicates,failureLocations:[],
  };
}
