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

export const ANALYSIS_METHOD_VERSION = "1.0.0" as const;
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
export interface AnalysisMethod {
  schemaVersion: "1.0.0";
  id: "descriptive-statistics";
  version: "1.0.0";
  variables: { subject: string; group: string; value: string };
  missing: "exclude_value_keep_record";
  duplicates: "subject_group_value_keep_first" | "keep_all";
  seed: number;
}
export interface AnalysisRow {
  subject: string;
  group: string;
  value: number | null;
}
export interface AnalysisGroupStatistics {
  group: string;
  uniqueRows: number;
  nonmissingRows: number;
  missingValueRows: number;
  sum: number;
  mean: number | null;
}
export interface AnalysisStatistics {
  schemaVersion: "1.0.0";
  methodVersion: "1.0.0";
  inputRows: number;
  uniqueRows: number;
  duplicateRows: number;
  missingValueRows: number;
  nonmissingRows: number;
  sum: number;
  mean: number | null;
  groups: AnalysisGroupStatistics[];
  processedRows: number;
  unprocessedRows: number;
}
export class AnalysisWorkflowError extends Error {
  constructor(
    readonly reason:
      | "invalid_method"
      | "invalid_dataset"
      | "input_limit_exceeded"
      | "row_limit_exceeded"
      | "group_limit_exceeded"
      | "invalid_notebook"
      | "unsupported_notebook_version"
      | "output_limit_exceeded",
    readonly processedRows?: number,
  ) {
    super(reason);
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
  ]);
  if (
    m.schemaVersion !== "1.0.0" ||
    m.version !== "1.0.0" ||
    m.id !== "descriptive-statistics" ||
    m.missing !== "exclude_value_keep_record" ||
    !["subject_group_value_keep_first", "keep_all"].includes(
      String(m.duplicates),
    )
  )
    throw new AnalysisWorkflowError("invalid_method");
  const variables = kernelRecord(m.variables, ["subject", "group", "value"]);
  for (const field of Object.values(variables)) {
    kernelText(field, 128);
    if (field !== field.normalize("NFC"))
      throw new AnalysisWorkflowError("invalid_method");
  }
  if (
    new Set(Object.values(variables)).size !== 3 ||
    Object.values(variables).some((v) =>
      ["__proto__", "constructor", "prototype"].includes(String(v)),
    )
  )
    throw new AnalysisWorkflowError("invalid_method");
  kernelInteger(m.seed, 0);
  return {
    schemaVersion: "1.0.0",
    id: "descriptive-statistics",
    version: "1.0.0",
    variables: {
      subject: String(variables.subject),
      group: String(variables.group),
      value: String(variables.value),
    },
    missing: "exclude_value_keep_record",
    duplicates: m.duplicates as AnalysisMethod["duplicates"],
    seed: m.seed,
  };
}
function record(input: unknown): Record<string, unknown> {
  if (input === null || typeof input !== "object" || Array.isArray(input))
    throw new AnalysisWorkflowError("invalid_dataset");
  return input as Record<string, unknown>;
}
// Strict CSV state machine: quoted commas/newlines, escaped quotes and CRLF.
// It neither evaluates formulas nor treats malformed rows as missing data.
function csvRows(text: string): Record<string, string>[] {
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
        throw new AnalysisWorkflowError("invalid_dataset");
      field += char;
    }
  }
  if (quoted) throw new AnalysisWorkflowError("invalid_dataset");
  if (field !== "" || row.length > 0 || closed) addRow();
  const headers = table.shift();
  if (
    !headers?.length ||
    headers.length > 128 ||
    headers.some((h) => !h || h.length > 128) ||
    new Set(headers).size !== headers.length
  )
    throw new AnalysisWorkflowError("invalid_dataset");
  return table.map((values) => {
    if (values.length !== headers.length)
      throw new AnalysisWorkflowError("invalid_dataset");
    return Object.fromEntries(
      headers.map((header, index) => [header, values[index] ?? ""]),
    );
  });
}
function label(value: unknown): string {
  if (typeof value !== "string" || value.length === 0 || value.length > 512)
    throw new AnalysisWorkflowError("invalid_dataset");
  return value;
}
export function parseAnalysisDataset(
  text: string,
  format: string,
  method: AnalysisMethod,
): AnalysisRow[] {
  parseAnalysisMethod(method);
  if (
    typeof text !== "string" ||
    Buffer.byteLength(text, "utf8") > ANALYSIS_LIMITS.maxInputBytes
  )
    throw new AnalysisWorkflowError("input_limit_exceeded");
  let raw: unknown;
  try {
    if (format === "csv") raw = csvRows(text.replace(/^\uFEFF/, ""));
    else if (format === "json") {
      raw = JSON.parse(text.replace(/^\uFEFF/, ""));
      if (!Array.isArray(raw)) {
        const wrapper = record(raw);
        if (Object.keys(wrapper).some((key) => key !== "rows"))
          throw new AnalysisWorkflowError("invalid_dataset");
        raw = wrapper.rows;
      }
    } else throw new AnalysisWorkflowError("invalid_dataset");
  } catch (error) {
    if (error instanceof AnalysisWorkflowError) throw error;
    throw new AnalysisWorkflowError("invalid_dataset");
  }
  if (!Array.isArray(raw)) throw new AnalysisWorkflowError("invalid_dataset");
  if (raw.length > ANALYSIS_LIMITS.maxRows)
    throw new AnalysisWorkflowError("row_limit_exceeded");
  return raw.map((item) => {
    const r = record(item);
    if (
      Object.keys(r).length > 128 ||
      !Object.values(method.variables).every((key) => Object.hasOwn(r, key))
    )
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
  parseAnalysisMethod(input.method);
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

export function createAnalysisPythonScript(input: AnalysisMethod): string {
  const method = parseAnalysisMethod(input);
  // Standard-library reproduction only. This script is never executed by this module.
  return `# Sestina descriptive-statistics/1.0.0; candidate reproduction, not executed.\n# Run explicitly in your own reviewed environment: python analysis.py input.json result.json\n# JSON input: array of records or {"rows": [...]}; CSV uses UTF-8 with unique headers.\nimport csv, json, math, pathlib, sys\nMETHOD = json.loads(${JSON.stringify(JSON.stringify(method))})\n\ndef analyze(path):\n    text = pathlib.Path(path).read_text(encoding="utf-8-sig")\n    if len(text.encode("utf-8")) > 2097152:\n        raise ValueError("input_limit_exceeded")\n    is_csv = str(path).lower().endswith(".csv")\n    if is_csv:\n        import io\n        reader = csv.DictReader(io.StringIO(text), strict=True)\n        if not reader.fieldnames or len(set(reader.fieldnames)) != len(reader.fieldnames):\n            raise ValueError("invalid_dataset")\n        records = list(reader)\n    else:\n        records = json.loads(text)\n        if isinstance(records, dict):\n            if set(records) != {"rows"}:\n                raise ValueError("invalid_dataset")\n            records = records["rows"]\n    if not isinstance(records, list) or len(records) > 10000:\n        raise ValueError("row_limit_exceeded")\n    result = dict(schemaVersion="1.0.0", methodVersion="1.0.0", inputRows=len(records), uniqueRows=0, duplicateRows=0, missingValueRows=0, nonmissingRows=0, sum=0.0, mean=None, groups=[], processedRows=len(records), unprocessedRows=0)\n    seen, groups = set(), {}\n    for record in records:\n        subject, group, value = [record[METHOD["variables"][key]] for key in ("subject", "group", "value")]\n        if not isinstance(subject, str) or not subject or len(subject) > 512 or not isinstance(group, str) or not group or len(group) > 512:\n            raise ValueError("invalid_dataset")\n        if value is None or value == "":\n            value = None\n        else:\n            if not is_csv and (isinstance(value, bool) or not isinstance(value, (int, float))):\n                raise ValueError("invalid_dataset")\n            value = float(value)\n            if not math.isfinite(value) or abs(value) > 1000000000:\n                raise ValueError("invalid_dataset")\n        key = (subject, group, value)\n        if METHOD["duplicates"] != "keep_all" and key in seen:\n            result["duplicateRows"] += 1\n            continue\n        seen.add(key)\n        if group not in groups:\n            if len(groups) >= 1000:\n                raise ValueError("group_limit_exceeded")\n            groups[group] = dict(group=group, uniqueRows=0, nonmissingRows=0, missingValueRows=0, sum=0.0, mean=None)\n        current = groups[group]\n        for target in (result, current):\n            target["uniqueRows"] += 1\n            if value is None:\n                target["missingValueRows"] += 1\n            else:\n                target["nonmissingRows"] += 1\n                target["sum"] += value\n    for target in [result, *groups.values()]:\n        target["mean"] = target["sum"] / target["nonmissingRows"] if target["nonmissingRows"] else None\n    result["groups"] = list(groups.values())\n    return result\n\nif __name__ == "__main__":\n    if len(sys.argv) != 3:\n        raise SystemExit("Usage: python analysis.py input.json|input.csv result.json")\n    output = json.dumps(analyze(sys.argv[1]), ensure_ascii=False, indent=2, allow_nan=False)\n    if len(output.encode("utf-8")) > 1048576:\n        raise ValueError("output_limit_exceeded")\n    with open(sys.argv[2], "x", encoding="utf-8") as destination:\n        destination.write(output + "\\n")\n`;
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
    code.startsWith("# Sestina descriptive-statistics/") &&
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
export function createIsolatedAnalysisCode(method: AnalysisMethod): string {
  return createAnalysisPythonScript(method).replace('open(sys.argv[2], "x",', 'open(sys.argv[2], "w",');
}
/** Explicit selection only. Prior notebook outputs are never executable evidence. */
export function approvedAnalysisCode(method: AnalysisMethod, execution?: {kind: "python" | "notebook"; source: string; digest: string}): string {
  if (!execution) return createIsolatedAnalysisCode(method);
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
