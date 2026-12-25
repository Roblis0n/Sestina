import {
  ANALYSIS_LIMITS,
  AnalysisWorkflowError,
  parseAnalysisRecords,
  type AnalysisRecords,
} from "./kernel/analysis-workflow.js";
import { kernelRecord } from "./kernel/records.js";

export interface AnalysisTableJoinRule {
  observationKey: string;
  referenceKey: string;
  columns: readonly { referenceColumn: string; outputColumn: string }[];
}

export interface AnalysisTableJoinCounts {
  observationRows: number;
  referenceRows: number;
  matchedRows: number;
  unmatchedRows: number;
  emptyKeyRows: number;
  unusedReferenceRows: number;
}

export interface AnalysisTableJoinRow {
  /** One-based logical positions in the CSV bodies, excluding headers. */
  observationRecord: number;
  referenceRecord: number | null;
  status: "matched" | "matched_empty_value" | "unmatched" | "empty_key" | "duplicate_reference_key";
  key: string;
  attachedValues: readonly string[] | null;
}

export interface AnalysisTableJoinPlan {
  status: "ready" | "conflict" | "output_limit_exceeded";
  observation: AnalysisRecords;
  reference: AnalysisRecords;
  counts: AnalysisTableJoinCounts;
  rows: readonly AnalysisTableJoinRow[];
  conflicts: readonly { key: string; referenceRecords: readonly number[] }[];
  outputCsv: string | null;
}

export class AnalysisTableJoinError extends Error {
  constructor(readonly reason:
    | "invalid_rule"
    | "invalid_output_column"
    | "observation_key_missing"
    | "reference_key_missing"
    | "reference_column_missing"
    | "output_column_collision",
  ) {
    super(reason);
    this.name = "AnalysisTableJoinError";
  }
}

function sourceColumn(input: unknown): string {
  // The CSV parser accepts literal headers, including names with spaces.
  if (typeof input !== "string" || input.length === 0 || input.length > 128)
    throw new AnalysisTableJoinError("invalid_rule");
  return input;
}

export function parseAnalysisTableJoinRule(input: unknown): AnalysisTableJoinRule {
  const rule = kernelRecord(input, ["observationKey", "referenceKey", "columns"]);
  if (!Array.isArray(rule.columns) || !rule.columns.length || rule.columns.length > 128)
    throw new AnalysisTableJoinError("invalid_rule");
  const columns: AnalysisTableJoinRule["columns"][number][] = [];
  for (const item of rule.columns) {
    const entry = kernelRecord(item, ["referenceColumn", "outputColumn"]);
    const output = entry.outputColumn;
    if (typeof output !== "string" || !output.trim() || Buffer.byteLength(output) > 128 ||
        output.includes("\u0000") || output !== output.normalize("NFC") ||
        ["__proto__", "constructor", "prototype"].includes(output))
      throw new AnalysisTableJoinError("invalid_output_column");
    columns.push({ referenceColumn: sourceColumn(entry.referenceColumn), outputColumn: output });
  }
  return {
    observationKey: sourceColumn(rule.observationKey),
    referenceKey: sourceColumn(rule.referenceKey),
    columns,
  };
}

function csvValue(record: Record<string, unknown>, column: string): string {
  // CSV parsing produces a string for each declared column of every record.
  return record[column] as string;
}

function renderJoinedCsv(
  observation: AnalysisRecords,
  rows: readonly AnalysisTableJoinRow[],
  columns: AnalysisTableJoinRule["columns"],
): string | null {
  const lines: string[] = [];
  let bytes = 0;
  const append = (cells: readonly string[]): boolean => {
    const escaped: string[] = [];
    for (const cell of cells) {
      const quoted = '"' + cell.replaceAll('"', '""') + '"';
      bytes += Buffer.byteLength(quoted) + 1;
      if (bytes > ANALYSIS_LIMITS.maxInputBytes) return false;
      escaped.push(quoted);
    }
    lines.push(escaped.join(","));
    return true;
  };

  if (!append([...observation.columns, ...columns.map(({ outputColumn }) => outputColumn)]))
    return null;
  const missing = columns.map(() => "");
  for (const [index, original] of observation.entries()) {
    const cells = observation.columns.map((column) => csvValue(original, column));
    if (!append([...cells, ...(rows[index]?.attachedValues ?? missing)])) return null;
  }
  return lines.join("\n") + "\n";
}

/** Plan one exact many-to-one left join over complete CSV snapshots. */
export function planAnalysisTableJoin(
  observationCsv: string,
  referenceCsv: string,
  inputRule: unknown,
): AnalysisTableJoinPlan {
  const rule = parseAnalysisTableJoinRule(inputRule);
  const observation = parseAnalysisRecords(observationCsv, "csv");
  const reference = parseAnalysisRecords(referenceCsv, "csv");
  const outputColumns = new Set(observation.columns);
  const referenceColumns = new Set(reference.columns);
  if (!outputColumns.has(rule.observationKey)) throw new AnalysisTableJoinError("observation_key_missing");
  if (!referenceColumns.has(rule.referenceKey)) throw new AnalysisTableJoinError("reference_key_missing");
  for (const { referenceColumn, outputColumn } of rule.columns) {
    if (!referenceColumns.has(referenceColumn)) throw new AnalysisTableJoinError("reference_column_missing");
    if (outputColumns.has(outputColumn)) throw new AnalysisTableJoinError("output_column_collision");
    outputColumns.add(outputColumn);
  }
  if (outputColumns.size > 128) throw new AnalysisWorkflowError("column_limit_exceeded");

  const byKey = new Map<string, { record: number; cells: Record<string, unknown>; duplicates: number[] }>();
  reference.forEach((cells, index) => {
    const key = csvValue(cells, rule.referenceKey);
    if (key === "") return;
    const record = index + 1;
    const first = byKey.get(key);
    if (first) first.duplicates.push(record);
    else byKey.set(key, { record, cells, duplicates: [] });
  });
  const conflicts: AnalysisTableJoinPlan["conflicts"][number][] = [];
  for (const [key, { record, duplicates }] of byKey) {
    if (duplicates.length) conflicts.push({ key, referenceRecords: [record, ...duplicates] });
  }

  const counts: AnalysisTableJoinCounts = {
    observationRows: observation.length,
    referenceRows: reference.length,
    matchedRows: 0,
    unmatchedRows: 0,
    emptyKeyRows: 0,
    unusedReferenceRows: 0,
  };
  const usedReferences = new Set<number>();
  const rows = observation.map<AnalysisTableJoinRow>((cells, index) => {
    const key = csvValue(cells, rule.observationKey);
    const base = { observationRecord: index + 1, key, referenceRecord: null, attachedValues: null };
    if (key === "") {
      counts.emptyKeyRows++;
      return { ...base, status: "empty_key" };
    }
    const match = byKey.get(key);
    if (!match) {
      counts.unmatchedRows++;
      return { ...base, status: "unmatched" };
    }
    if (match.duplicates.length) return { ...base, status: "duplicate_reference_key" };
    const attachedValues = rule.columns.map(({ referenceColumn }) => csvValue(match.cells, referenceColumn));
    counts.matchedRows++;
    usedReferences.add(match.record);
    return {
      ...base,
      referenceRecord: match.record,
      attachedValues,
      status: attachedValues.every((value) => value === "") ? "matched_empty_value" : "matched",
    };
  });
  counts.unusedReferenceRows = reference.length - usedReferences.size;

  const summary = { observation, reference, counts, rows, conflicts };
  if (conflicts.length) return { ...summary, status: "conflict", outputCsv: null };
  const outputCsv = renderJoinedCsv(observation, rows, rule.columns);
  return { ...summary, status: outputCsv === null ? "output_limit_exceeded" : "ready", outputCsv };
}
