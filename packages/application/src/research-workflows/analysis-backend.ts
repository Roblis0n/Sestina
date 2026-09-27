import { createHash } from "node:crypto";
import { setImmediate } from "node:timers/promises";
import {
  ANALYSIS_LIMITS,
  AnalysisWorkflowError,
  iterateAnalysisStatistics,
  parseAnalysisDataset,
  parseAnalysisMethod,
  type AnalysisMethod,
  type AnalysisStatistics,
} from "@sestina/core";

export function analysisBackendCapabilities() {
  return {
    backend: "sestina-fixed-statistics/1.0.0",
    fixedStatistics: "supported",
    arbitraryCode: "unsupported",
    notebookExecution: "unsupported",
    filesystem: "none",
    network: "none",
    subprocesses: "none",
    limits: { ...ANALYSIS_LIMITS },
    memoryLimit: "bounded_input_and_rows_not_os_quota",
    cpuLimit: "bounded_algorithm_not_os_quota",
  } as const;
}
export interface AnalysisBackendResult {
  status: "completed" | "failed" | "cancelled" | "not_executed";
  reason: string | null;
  statistics: AnalysisStatistics | null;
  outputText: string | null;
  outputDigest: string | null;
  exitCode: null;
  backend: "sestina-fixed-statistics/1.0.0" | "sestina-export-only/1.0.0";
  environment: { runtime: "node"; version: string; dependencies: "none" };
  processedRows: number;
  inputRows: number | null;
  unprocessedRows: number | null;
  safeLog: string[];
}
// This is a bounded trusted algorithm, not a Python/Notebook sandbox. It accepts
// data and a closed method enum; it has no file, process, code or network port.
export async function runTrustedAnalysis(input: {
  text: string;
  format: string;
  method: AnalysisMethod;
  signal?: AbortSignal;
  limits?: Partial<typeof ANALYSIS_LIMITS>;
}): Promise<AnalysisBackendResult> {
  const result: AnalysisBackendResult = {
    status: "failed",
    reason: null,
    statistics: null,
    outputText: null,
    outputDigest: null,
    exitCode: null,
    backend: "sestina-fixed-statistics/1.0.0",
    environment: {
      runtime: "node",
      version: process.versions.node,
      dependencies: "none",
    },
    processedRows: 0,
    inputRows: null,
    unprocessedRows: null,
    safeLog: [],
  };
  const started = performance.now();
  const limits = { ...ANALYSIS_LIMITS, ...input.limits };
  for (const [key, value] of Object.entries(limits)) {
    if (
      !Object.hasOwn(ANALYSIS_LIMITS, key) ||
      !Number.isSafeInteger(value) ||
      value < 1 ||
      value > ANALYSIS_LIMITS[key as keyof typeof ANALYSIS_LIMITS]
    )
      return {
        ...result,
        reason: "invalid_resource_limits",
        safeLog: ["Requested limits must tighten the fixed backend limits."],
      };
  }
  const checkpoint = () => {
    if (input.signal?.aborted) throw new Error("cancelled");
    if (performance.now() - started >= limits.timeoutMs)
      throw new Error("time_limit_exceeded");
  };
  try {
    checkpoint();
    if (input.format !== "json" && input.format !== "csv")
      return {
        ...result,
        status: "not_executed",
        reason: "arbitrary_code_unsupported",
        safeLog: [
          "No supported arbitrary-code backend is available. No code was executed.",
        ],
      };
    const method = parseAnalysisMethod(input.method);
    if (Buffer.byteLength(input.text, "utf8") > limits.maxInputBytes)
      throw new AnalysisWorkflowError("input_limit_exceeded");
    const rows = parseAnalysisDataset(input.text, input.format, method);
    result.inputRows = rows.length;
    result.unprocessedRows = rows.length;
    if (rows.length > limits.maxRows)
      throw new AnalysisWorkflowError("row_limit_exceeded");
    const iteration = iterateAnalysisStatistics(rows, method);
    await setImmediate();
    checkpoint();
    let step = iteration.next();
    while (!step.done) {
      result.processedRows = step.value;
      result.unprocessedRows = rows.length - step.value;
      await setImmediate();
      checkpoint();
      step = iteration.next();
    }
    result.processedRows = step.value.processedRows;
    result.unprocessedRows = step.value.unprocessedRows;
    checkpoint();
    if (step.value.groups.length > limits.maxGroups)
      throw new AnalysisWorkflowError("group_limit_exceeded");
    const outputText = JSON.stringify(step.value, null, 2);
    if (Buffer.byteLength(outputText, "utf8") > limits.maxOutputBytes)
      throw new AnalysisWorkflowError("output_limit_exceeded");
    return {
      ...result,
      status: "completed",
      statistics: step.value,
      outputText,
      outputDigest: createHash("sha256")
        .update(outputText, "utf8")
        .digest("hex"),
      processedRows: rows.length,
      safeLog: [
        "Completed fixed descriptive statistics over approved in-memory data.",
        "No Python, Notebook cells, subprocesses, files or network requests were executed.",
        "Execution completion does not establish the scientific suitability of the method.",
      ],
    };
  } catch (error) {
    if (
      error instanceof AnalysisWorkflowError &&
      error.processedRows !== undefined
    )
      result.processedRows = error.processedRows;
    result.unprocessedRows =
      result.inputRows === null
        ? null
        : result.inputRows - result.processedRows;
    const reason =
      error instanceof AnalysisWorkflowError
        ? error.reason
        : error instanceof Error &&
            ["cancelled", "time_limit_exceeded"].includes(error.message)
          ? error.message
          : "invalid_analysis_input";
    return {
      ...result,
      status: reason === "cancelled" ? "cancelled" : "failed",
      reason,
      safeLog: [
        `Fixed statistics stopped: ${reason}. No completed output was published.`,
      ],
    };
  }
}
