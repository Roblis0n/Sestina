import { createHash } from "node:crypto";
import { kernelHash, kernelRecord } from "./records.js";
import {
  ANALYSIS_LIMITS,
  AnalysisWorkflowError,
  parseAnalysisDataset,
  parseAnalysisMethod,
  parseAnalysisRecords,
  type AnalysisMethod,
  type AnalysisMethodOls,
  type AnalysisMethodV2,
  type AnalysisOlsResult,
  type AnalysisRow,
} from "./analysis-workflow.js";
import { checkWelchUnits } from "./welch-analysis.js";
import { computeOlsStatistics } from "./ols-analysis.js";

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
  failureLocationCount?: number;
  /** Present only for OLS; no regression values are projected as group/value. */
  ols?: {
    fields: readonly string[];
    originalRecords: number;
    missingByField: Readonly<Record<string, number>>;
    jointExcludedRows: number;
    validRows: number;
    /** Additional flow exists only when a separately confirmed common sample is used. */
    originalValidRows?: number;
    originalCompleteRecords?: readonly number[];
    commonExcludedRows?: number;
    commonExcludedRecords?: readonly number[];
    duplicateCandidateCount: number;
    duplicateCandidates: readonly { firstRecord: number; duplicateRecord: number }[];
    excludedRows: readonly { sourceRecord: number; missingFields: readonly string[] }[];
    completeRows: readonly { sourceRecord: number; subject: string | null; y: number; x: readonly number[] }[];
    subjectCheck: { status: "not_provided" | "informational"; missingRows: number | null; duplicateRows: number | null };
  };
}

export interface OlsCommonSampleRule {
  methods: readonly [AnalysisMethod, AnalysisMethod];
  side: 0 | 1;
}

/** Prepare each model independently, then intersect logical source records.
 * Record positions are meaningful only within the same exact parsed input. */
export function prepareOlsCommonSampleData(
  text: string,
  format: string,
  inputMethods: readonly [AnalysisMethod, AnalysisMethod],
) {
  const [leftMethod, rightMethod] = inputMethods.map(parseAnalysisMethod);
  if (!leftMethod || !rightMethod) throw new AnalysisWorkflowError("invalid_method");
  if (leftMethod.id !== "ols-hc3" || rightMethod.id !== "ols-hc3") throw new AnalysisWorkflowError("invalid_method");
  const leftOutcome = leftMethod.variables.outcome, rightOutcome = rightMethod.variables.outcome;
  if (leftOutcome !== rightOutcome ||
      kernelHash(leftMethod.preparation.dictionary[leftOutcome]) !== kernelHash(rightMethod.preparation.dictionary[rightOutcome]) ||
      leftMethod.preparation.observationUnit !== rightMethod.preparation.observationUnit ||
      leftMethod.preparation.sampleUnit !== rightMethod.preparation.sampleUnit)
    throw new AnalysisWorkflowError("incompatible_model_conditions");
  const checked = (item:PreparedAnalysisData) => {
    if (item.status !== "ready" || !item.ols || !item.snapshotDigest || !item.snapshotText) throw new AnalysisWorkflowError("invalid_dataset");
    return {item,ols:item.ols,snapshotDigest:item.snapshotDigest,snapshotText:item.snapshotText};
  };
  const left=checked(prepareOlsAnalysisData(text,format,leftMethod)),right=checked(prepareOlsAnalysisData(text,format,rightMethod));
  const originalRecords:[number[],number[]] = [left.ols.completeRows.map(row=>row.sourceRecord),right.ols.completeRows.map(row=>row.sourceRecord)];
  const rightRecords = new Set(originalRecords[1]);
  const commonRecords = originalRecords[0].filter(record=>rightRecords.has(record));
  const selected = new Set(commonRecords);
  const originalSnapshotDigests:[string,string] = [left.snapshotDigest,right.snapshotDigest];
  const recordDigests:[string,string] = [kernelHash(originalRecords[0]),kernelHash(originalRecords[1])];
  const commonRecordsDigest = kernelHash(commonRecords);
  const restrict = (original:ReturnType<typeof checked>,side:0|1)=>{
    const {item,ols}=original;
    const commonExcludedRecords = originalRecords[side].filter(record=>!selected.has(record));
    const restricted = {...ols, originalValidRows:ols.validRows, originalCompleteRecords:originalRecords[side], commonExcludedRows:commonExcludedRecords.length, commonExcludedRecords, completeRows:ols.completeRows.filter(row=>selected.has(row.sourceRecord)), validRows:commonRecords.length};
    const snapshotText = JSON.stringify({...JSON.parse(original.snapshotText) as Record<string,unknown>, ols:restricted,
      commonSample:{schemaVersion:"1.0.0",side,originalSnapshotDigests,recordDigests,commonRecordsDigest,sourceRecords:originalRecords,commonRecords}});
    if (Buffer.byteLength(snapshotText,"utf8") > ANALYSIS_LIMITS.maxInputBytes) throw new AnalysisWorkflowError("output_limit_exceeded");
    const snapshotDigest = digest(snapshotText);
    return {...item,ols:restricted,snapshotText,snapshotDigest,confirmationDigest:kernelHash({sourceDigest:item.sourceDigest,methodDigest:item.methodDigest,snapshotDigest})};
  };
  const prepared:[PreparedAnalysisData,PreparedAnalysisData] = [restrict(left,0),restrict(right,1)];
  const estimability = prepared.map((item,side)=>{
    if (!item.ols) throw new AnalysisWorkflowError("invalid_dataset");
    const method = side === 0 ? leftMethod : rightMethod;
    const model = computeOlsStatistics(item.ols.completeRows,["intercept",...method.variables.predictors.map(field=>`field:${field}`)]);
    return {status:model.status,reason:model.reason};
  });
  return {
    status:commonRecords.length ? "ready" as const : "empty" as const,
    relation:{status:commonRecords.length === originalRecords[0].length && commonRecords.length === originalRecords[1].length ? "same" as const : "different" as const,
      leftCount:originalRecords[0].length,rightCount:originalRecords[1].length,commonCount:commonRecords.length,
      leftOnlyCount:originalRecords[0].length-commonRecords.length,rightOnlyCount:originalRecords[1].length-commonRecords.length},
    originalRecords,commonRecords,originalSnapshotDigests,recordDigests,commonRecordsDigest,prepared,estimability,
  };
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
  if (typeof value === "number") return Number.isFinite(value) ? "valid" : "nonfinite";
  if (typeof value !== "string" || !NUMBER.test(value)) return "invalid";
  if (nonzeroDecimalUnderflow(value)) return "invalid";
  const parsed = Number(value);
  return Number.isFinite(parsed) ? "valid" : "nonfinite";
}

/** JSON.parse discards duplicate names before a reviver can observe them. Scan
 * the already parsed, size-bounded text and reject duplicate decoded names. */
function duplicateJsonField(text:string): {sourceRecord:number|null;field:string}|null {
  const source = text.replace(/^\uFEFF/, "");
  let pos = 0, duplicate: {sourceRecord:number|null;field:string}|null = null;
  const skip = () => {while (/\s/u.test(source[pos] ?? "")) pos++;};
  const readString = () => {
    const start = pos++;
    while (pos < source.length) {
      const ch = source[pos++];
      if (ch === "\\") pos++;
      else if (ch === '"') {
        const value: unknown = JSON.parse(source.slice(start,pos));
        if (typeof value !== "string") throw new Error("invalid_json");
        return value;
      }
    }
    throw new Error("invalid_json");
  };
  const readValue = (depth:number, record:number|null, recordsArray = false):void => {
    if (depth > 64) throw new Error("json_depth_limit");
    skip();
    const ch = source[pos];
    if (ch === '"') {readString(); return;}
    if (ch === "[") {
      pos++; skip(); let index = 0;
      while (source[pos] !== "]") {
        if (index) {pos++; skip();}
        readValue(depth+1,recordsArray || depth === 0 ? index+1 : record);
        index++; skip();
      }
      pos++; return;
    }
    if (ch === "{") {
      pos++; skip(); let count = 0;
      const keys = new Set<string>();
      while (source[pos] !== "}") {
        if (count++) {pos++; skip();}
        const key = readString();
        if (keys.has(key) && duplicate === null) duplicate = {sourceRecord:record,field:key};
        keys.add(key); skip(); pos++;
        readValue(depth+1,record,depth === 0 && key === "rows"); skip();
      }
      pos++; return;
    }
    while (pos < source.length && !/[\s,\]}]/u.test(source[pos] ?? "")) pos++;
  };
  readValue(0,null);
  return duplicate;
}

/** Only when the original mapping omitted the subject may the author select an
 * additional identifier. Bind to the complete original field, never a sample
 * or a join key. Keep missing markers and the original record order. */
export function analysisSubjectFields(
  text: string, format: string, method: AnalysisMethodV2, selected?: string,
) {
  if (format === "json") {
    // The duplicate-key scanner expects size-bounded, syntactically valid JSON.
    if (Buffer.byteLength(text, "utf8") > ANALYSIS_LIMITS.maxInputBytes)
      throw new AnalysisWorkflowError("input_limit_exceeded");
    try {
      JSON.parse(text.replace(/^\uFEFF/u, ""));
      if (duplicateJsonField(text)) throw new AnalysisWorkflowError("invalid_dataset");
    } catch { throw new AnalysisWorkflowError("invalid_dataset"); }
  }
  const { subject, group, value } = method.variables;
  if (subject !== null) {
    if (selected !== undefined && selected !== subject) throw new AnalysisWorkflowError("invalid_method");
    return { choices: [] as string[], identifiers: null };
  }
  const records = parseAnalysisRecords(text, format);
  if (records.columns.length > 128) throw new AnalysisWorkflowError("column_limit_exceeded");
  const choices = records.columns.filter(field => {
    if (field === value || field === group || !field.trim() || field.includes("\u0000") ||
        Buffer.byteLength(field, "utf8") > 128 || field !== field.normalize("NFC") ||
        ["constructor", "__proto__", "prototype"].includes(field)) return false;
    return records.every(row => {
      const raw = row[field];
      return raw == null || (typeof raw === "string" && raw.length <= 512 && !raw.includes("\u0000"));
    });
  });
  if (selected === undefined) return { choices, identifiers: null };
  if (!choices.includes(selected)) throw new AnalysisWorkflowError("invalid_method");
  const identifiers = parseAnalysisDataset(text, format, { ...method, variables: { ...method.variables, subject: selected } })
    .map(row => row.subject);
  return { choices, identifiers };
}

/** Node's reviver preserves numeric source tokens, including numbers that
 * binary64 would otherwise silently round to zero during JSON.parse. */
function jsonNumberTokens(text:string): readonly (Record<string,string>|undefined)[] {
  const tokens = new WeakMap<object,Record<string,string>>();
  const parse = JSON.parse as (text:string, reviver:(this:unknown,key:string,value:unknown,context?:{source?:string})=>unknown)=>unknown;
  const parsed = parse(text.replace(/^\uFEFF/,""),function(this:unknown,key,value,context) {
    if (this && typeof this === "object" && typeof value === "number" && context?.source) {
      let fields = tokens.get(this);
      if (!fields) {fields = Object.create(null) as Record<string,string>; tokens.set(this,fields);}
      fields[key] = context.source;
    }
    return value;
  });
  const rows: unknown = Array.isArray(parsed) ? parsed : parsed && typeof parsed === "object" && "rows" in parsed ? parsed.rows : null;
  if (!Array.isArray(rows)) return [];
  return (rows as unknown[]).map(row=>row && typeof row === "object" ? tokens.get(row) : undefined);
}
function nonzeroDecimalUnderflow(token:string):boolean {
  return NUMBER.test(token) && Number(token) === 0 && /[1-9]/u.test(token.split(/[eE]/u,1)[0] ?? "");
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
  if (method.id === "ols-hc3") return prepareOlsAnalysisData(text, format, method);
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

/** All selected numeric fields are parsed even on rows excluded for missingness. */
function prepareOlsAnalysisData(text: string, format: string, method: AnalysisMethodOls): PreparedAnalysisData {
  const sourceDigest = digest(text), methodDigest = kernelHash(method);
  const empty = {schemaVersion:"1.0.0" as const, methodVersion:"1.0.0" as const,sourceDigest,methodDigest,snapshotDigest:null, snapshotText:null, confirmationDigest:null, counts:null, retainedRows:[], excludedDuplicates:[]};
  let records: ReturnType<typeof parseAnalysisRecords>;
  try { records = parseAnalysisRecords(text, format); }
  catch (error) {
    const reason = error instanceof AnalysisWorkflowError ? error.reason : "invalid_dataset";
    return {...empty,status:"invalid",reason,failureLocations:[{sourceRecord:null,field:null,reason}]};
  }
  let numberTokens: readonly (Record<string,string>|undefined)[] = [];
  if (format === "json") {
    try {
      const duplicate = duplicateJsonField(text);
      if (duplicate) return {...empty,status:"invalid",reason:"duplicate_json_field",failureLocationCount:1,failureLocations:[{...duplicate,reason:"duplicate_json_field"}]};
      numberTokens = jsonNumberTokens(text);
    } catch {return {...empty,status:"invalid",reason:"invalid_dataset",failureLocations:[{sourceRecord:null,field:null,reason:"invalid_dataset"}]};}
  }
  if (records.columns.length > 128) return {...empty,status:"invalid",reason:"column_limit_exceeded",failureLocations:[{sourceRecord:null,field:null,reason:"column_limit_exceeded"}]};
  const fields = [method.variables.outcome, ...method.variables.predictors];
  const mapped = method.variables.subject === null ? fields : [method.variables.subject, ...fields];
  const absent = mapped.filter(field => !records.columns.includes(field));
  if (absent.length) return {...empty,status:"invalid",reason:"invalid_dataset",failureLocationCount:absent.length,failureLocations:absent.slice(0,50).map(field=>({sourceRecord:null,field,reason:"field_not_found"}))};
  const missingByField = Object.create(null) as Record<string,number>;
  for (const field of fields) missingByField[field] = 0;
  const failures: {sourceRecord:number;field:string;reason:string}[] = [];
  let failureLocationCount = 0;
  const failure = (sourceRecord:number,field:string,reason:string) => {failureLocationCount++; if (failures.length < 50) failures.push({sourceRecord,field,reason});};
  const excludedRows: {sourceRecord:number;missingFields:string[]}[] = [];
  const completeRows: {sourceRecord:number;subject:string|null;y:number;x:number[]}[] = [];
  const duplicateCandidates: {firstRecord:number;duplicateRecord:number}[] = [];
  const seenRows = new Map<string, number>();
  const seenSubjects = new Set<string>();
  let duplicateCandidateCount = 0, subjectMissing = 0, subjectDuplicates = 0;
  const isMissing = (field:string,value:unknown) => value === undefined || value === null || value === "" || (typeof value === "string" && (method.preparation.missingMarkers[field] ?? []).includes(value));
  for (const [index,record] of records.entries()) {
    const sourceRecord = index + 1;
    const rowKey = JSON.stringify(Object.fromEntries(Object.entries(record).sort(([a],[b])=>a.localeCompare(b))));
    const first = seenRows.get(rowKey);
    if (first === undefined) seenRows.set(rowKey,sourceRecord);
    else {duplicateCandidateCount++; duplicateCandidates.push({firstRecord:first,duplicateRecord:sourceRecord});}
    const values: (number|null)[] = [];
    const missingFields: string[] = [];
    let rowInvalid = false;
    for (const field of fields) {
      const raw = record[field];
      if (isMissing(field,raw)) {missingByField[field] = (missingByField[field] ?? 0) + 1; missingFields.push(field); values.push(null); continue;}
      let value: number;
      if (typeof raw === "number") value = raw;
      else if (typeof raw === "string" && NUMBER.test(raw)) value = Number(raw);
      else {failure(sourceRecord,field,"invalid_numeric"); rowInvalid = true; values.push(null); continue;}
      if (!Number.isFinite(value)) {failure(sourceRecord,field,"non_finite_numeric"); rowInvalid = true; values.push(null); continue;}
      const token = typeof raw === "string" ? raw : numberTokens[index]?.[field];
      if (token !== undefined && nonzeroDecimalUnderflow(token)) {failure(sourceRecord,field,"numeric_underflow"); rowInvalid = true; values.push(null); continue;}
      values.push(value);
    }
    let subject: string | null = null;
    if (method.variables.subject !== null) {
      const field = method.variables.subject, raw = record[field];
      if (!isMissing(field,raw)) {
        const rawToken = typeof raw === "number" ? numberTokens[index]?.[field] : undefined;
        if (rawToken !== undefined && nonzeroDecimalUnderflow(rawToken)) {failure(sourceRecord,field,"numeric_underflow"); rowInvalid = true;}
        else if ((typeof raw === "string" && raw.length <= 512 && !raw.includes("\u0000")) || (typeof raw === "number" && Number.isFinite(raw))) subject = String(raw);
        else {failure(sourceRecord,field,"invalid_identifier"); rowInvalid = true;}
      }
    }
    if (missingFields.length) excludedRows.push({sourceRecord,missingFields});
    else if (!rowInvalid) {
      if (method.variables.subject !== null) {
        if (subject === null) subjectMissing++;
        else if (seenSubjects.has(subject)) subjectDuplicates++;
        else seenSubjects.add(subject);
      }
      const y = values[0];
      if (y === undefined || y === null || values.some(value=>value === null)) throw new AnalysisWorkflowError("invalid_dataset");
      completeRows.push({sourceRecord,subject,y,x:values.slice(1).filter((value): value is number => value !== null)});
    }
  }
  if (failureLocationCount) return {...empty,status:"invalid",reason:"invalid_numeric_or_identifier",failureLocations:failures,failureLocationCount};
  const ols = {fields,originalRecords:records.length,missingByField,jointExcludedRows:excludedRows.length,validRows:completeRows.length,duplicateCandidateCount,duplicateCandidates,excludedRows,completeRows,subjectCheck:method.variables.subject === null ? {status:"not_provided" as const,missingRows:null,duplicateRows:null} : {status:"informational" as const,missingRows:subjectMissing,duplicateRows:subjectDuplicates}};
  const snapshotText = JSON.stringify({schemaVersion:"1.0.0",methodId:method.id,methodVersion:method.version,sourceDigest,methodDigest,variables:method.variables,preparation:method.preparation,missing:method.missing,duplicates:method.duplicates,independence:method.independence,ols});
  if (Buffer.byteLength(snapshotText,"utf8") > ANALYSIS_LIMITS.maxInputBytes) return {...empty,status:"invalid",reason:"output_limit_exceeded",failureLocations:[{sourceRecord:null,field:null,reason:"preparation_snapshot_limit_exceeded"}]};
  const snapshotDigest = digest(snapshotText), confirmationDigest = kernelHash({sourceDigest,methodDigest,snapshotDigest});
  return {...empty,status:"ready",reason:null,snapshotDigest,snapshotText,confirmationDigest,ols,failureLocations:[]};
}

/** Recompute the independent result for verification of the actual Python artifact. */
export function computeOlsAnalysisResult(text:string, format:string, inputMethod:AnalysisMethod, commonSample?: OlsCommonSampleRule):AnalysisOlsResult {
  const method = parseAnalysisMethod(inputMethod);
  if (method.id !== "ols-hc3") throw new AnalysisWorkflowError("invalid_method");
  if (commonSample) {
    const rule=kernelRecord(commonSample,["methods","side"]);
    if ((rule.side !== 0 && rule.side !== 1) || kernelHash(parseAnalysisMethod(commonSample.methods[rule.side])) !== kernelHash(method)) throw new AnalysisWorkflowError("invalid_method");
  }
  const prepared = commonSample ? prepareOlsCommonSampleData(text,format,commonSample.methods).prepared[commonSample.side] : prepareOlsAnalysisData(text,format,method);
  if (prepared.status !== "ready" || !prepared.ols) throw new AnalysisWorkflowError("invalid_dataset");
  const {originalRecords,jointExcludedRows,completeRows} = prepared.ols;
  return {schemaVersion:"1.0.0",methodId:"ols-hc3",methodVersion:"1.0.0",inputRows:originalRecords,processedRows:originalRecords,unprocessedRows:0,excludedRows:jointExcludedRows+(prepared.ols.commonExcludedRows ?? 0),ols:computeOlsStatistics(completeRows, ["intercept",...method.variables.predictors.map(field=>`field:${field}`)])};
}
