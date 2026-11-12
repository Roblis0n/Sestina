import { createHash } from "node:crypto";
import { setImmediate } from "node:timers/promises";
import {
  ANALYSIS_LIMITS,
  AnalysisWorkflowError,
  iterateAnalysisStatistics,
  parseAnalysisDataset,
  parseAnalysisMethod,
  createIsolatedAnalysisCode,
  approvedAnalysisCode,
  computeAnalysisStatistics,
  computeOlsAnalysisResult,
  analysisStatisticsMatch,
  type AnalysisMethod,
  type AnalysisStatistics,
  type AnalysisOlsResult,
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
  statistics: AnalysisStatistics | AnalysisOlsResult | null;
  outputText: string | null;
  outputDigest: string | null;
  exitCode: number | null;
  backend:
    | "sestina-fixed-statistics/1.0.0"
    | "sestina-export-only/1.0.0"
    | "sestina-windows-lpac/1.0.0"
    | "sestina-linux-single-process/1.0.0";
  environment: Record<string, string>;
  artifacts?: IsolationArtifact[];
  isolationEvidence?: IsolationEvidence;
  executionEvidence?: import("./analysis-isolation-linux.js").LinuxIsolationResult["executionEvidence"];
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
    if (method.id === "welch-two-sample" || method.id === "ols-hc3") return { ...result, reason:"isolated_python_required", safeLog:["This analysis requires the managed isolated Python method."] };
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

import {
  runLinuxIsolatedCode,
  ANALYSIS_ISOLATION_PROFILE,
  type IsolationArtifact,
  type IsolationEvidence,
} from "./analysis-isolation-linux.js";
import { probeAnalysisIsolation as probeLinuxAnalysisIsolation } from "./analysis-isolation-linux.js";
import { runWindowsIsolatedCode, probeWindowsAnalysis, AnalysisExecutionUnknown } from "./analysis-isolation-windows.js";
export { configureWindowsAnalysisRuntime } from "./analysis-isolation-windows.js";
export function isolatedAnalysisBackendId() {
  return process.platform === "win32" ? "sestina-windows-lpac/1.0.0" as const : "sestina-linux-single-process/1.0.0" as const;
}
export async function probeAnalysisIsolation(input: {signal?:AbortSignal} = {}) {
  return process.platform === "win32" ? probeWindowsAnalysis(input) : probeLinuxAnalysisIsolation(input);
}
export {
  ANALYSIS_ISOLATION_PROFILE,
  ANALYSIS_ISOLATION_DIGEST,
  ANALYSIS_OUTPUT_NAMES,
  type IsolationEvidence,
} from "./analysis-isolation-linux.js";

/** Production execution uses the same locally verified profile for probes and
 * user code. It never dispatches Python without the OS isolation launcher. */
export async function runIsolatedAnalysis(input: {
  text: string;
  format: string;
  method: AnalysisMethod;
  commonSample?: Parameters<typeof computeOlsAnalysisResult>[3];
  code?: string;
  notebook?: string;
  signal?: AbortSignal;
  beforeExecute?: () => void;
  expectedRuntimeIdentityDigest?: string;
  limits?: Partial<typeof ANALYSIS_LIMITS>;
}): Promise<AnalysisBackendResult> {
  const empty: AnalysisBackendResult = {
    status: "not_executed",
    reason: null,
    statistics: null,
    outputText: null,
    outputDigest: null,
    exitCode: null,
    backend: isolatedAnalysisBackendId(),
    environment: {
      runtime: "python",
      version: "unverified",
      dependencies: "standard_library_only",
    },
    processedRows: 0,
    inputRows: null,
    unprocessedRows: null,
    safeLog: [],
    artifacts: [],
  };
  let boundaryError: unknown;
  try {
    if (input.format !== "json" && input.format !== "csv")
      return { ...empty, reason: "invalid_analysis_input" };
    if (input.code !== undefined && input.notebook !== undefined)
      return { ...empty, reason: "ambiguous_execution_source" };
    const method = parseAnalysisMethod(input.method);
    if (input.commonSample && method.id !== "ols-hc3") return {...empty,reason:"invalid_analysis_input"};
    if ((method.id === "welch-two-sample" || method.id === "ols-hc3") && (input.code !== undefined || input.notebook !== undefined)) return {...empty,reason:"custom_source_unsupported"};
    const limits = { ...ANALYSIS_LIMITS, ...input.limits };
    for (const [key, value] of Object.entries(limits)) {
      if (
        !Object.hasOwn(ANALYSIS_LIMITS, key) ||
        !Number.isSafeInteger(value) ||
        value < 1 ||
        value > ANALYSIS_LIMITS[key as keyof typeof ANALYSIS_LIMITS]
      )
        return { ...empty, reason: "invalid_resource_limits" };
    }
    if (Buffer.byteLength(input.text) > limits.maxInputBytes)
      return { ...empty, reason: "input_limit_exceeded" };
    const custom = input.code !== undefined || input.notebook !== undefined;
    const code =
      input.notebook !== undefined
        ? approvedAnalysisCode(method, {
            kind: "notebook",
            source: input.notebook,
            digest: createHash("sha256").update(input.notebook).digest("hex"),
          })
        : (input.code ?? createIsolatedAnalysisCode(method,input.commonSample));
    if (Buffer.byteLength(code) > ANALYSIS_ISOLATION_PROFILE.maxCodeBytes)
      return { ...empty, reason: "code_limit_exceeded" };
    // Parsing the data for the known algorithm is independent of process success.
    const expected = method.id === "ols-hc3" ? computeOlsAnalysisResult(input.text,input.format,method,input.commonSample) : custom && method.id === "descriptive-statistics" && method.version === "1.0.0"
      ? null
      : computeAnalysisStatistics(
          parseAnalysisDataset(input.text, input.format, method),
          method,
        );
    if (
      expected &&
      (expected.inputRows > limits.maxRows ||
        (!("methodId" in expected) && expected.groups.length > limits.maxGroups))
    )
      return { ...empty, reason: "analysis_limit_exceeded" };
    const executed = await (process.platform === "win32" ? runWindowsIsolatedCode : runLinuxIsolatedCode)({
      text: input.text,
      format: input.format,
      code,
      signal: input.signal,
      beforeExecute: () => {
        try {
          input.beforeExecute?.();
        } catch (error) {
          boundaryError = error;
          throw error;
        }
      },
      timeoutMs: limits.timeoutMs,
      maxOutputBytes: limits.maxOutputBytes,
      expectedRuntimeIdentity: input.expectedRuntimeIdentityDigest,
    });
    const result: AnalysisBackendResult = {
      ...empty,
      status: executed.status,
      reason: executed.reason,
      exitCode: executed.exitCode,
      environment: executed.evidence.environment,
      artifacts: executed.artifacts,
      isolationEvidence: executed.evidence,
      ...(executed.executionEvidence === undefined
        ? {}
        : { executionEvidence: executed.executionEvidence }),
      safeLog: executed.safeLog,
    };
    if (executed.status !== "completed" || expected === null)
      return result;
    const artifacts = executed.artifacts.filter((item) => item.name === "statistics.json" || (method.id === "descriptive-statistics" && method.version === "2.0.0" && item.name === "result.json"));
    const artifact = artifacts[0];
    if (!artifact)
      return { ...result, status: "failed", reason: "expected_output_missing" };
    let parsedOutputs: unknown[];
    try { parsedOutputs = artifacts.map(item => JSON.parse(item.text) as unknown); }
    catch {
      return { ...result, status: "failed", reason: "invalid_analysis_output", safeLog: [...result.safeLog, "Process output was not valid JSON; its original bounded artifact bytes are retained without statistical acceptance."] };
    }
    const observed = parsedOutputs[0];
    // Compare the actual subprocess result to an independently computed fixed
    // algorithm, without replacing or fabricating the subprocess's output.
    if (parsedOutputs.some(item => !analysisStatisticsMatch(item, expected, method)))
      return {...result,status:"failed",reason:"analysis_result_mismatch",safeLog:[...result.safeLog,"Process output did not match the independent method check."]};
    // A custom-source Job retains its existing observation shape; its real
    // artifact bytes have still passed the independent v2 method check above.
    if (custom) return result;
    return {
      ...result,
      statistics: observed as AnalysisStatistics | AnalysisOlsResult,
      outputText: artifact.text,
      outputDigest: artifact.digest,
      processedRows: expected.processedRows,
      inputRows: expected.inputRows,
      unprocessedRows: expected.unprocessedRows,
    };
  } catch (error) {
    if (error instanceof AnalysisExecutionUnknown) throw error;
    if (boundaryError !== undefined && error === boundaryError) throw error;
    return {
      ...empty,
      status: "failed",
      reason:
        error instanceof AnalysisWorkflowError
          ? error.reason
          : "invalid_analysis_output",
      safeLog: [
        "Analysis input or result validation failed; no unverified statistics were substituted.",
      ],
    };
  }
}
