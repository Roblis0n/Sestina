import { decodeLocalJson } from "./kernel-dto.js";
import type { MaterialSourceRefDto } from "./material-dto.js";
import { decodeWorkflowInput, type WorkflowInputDto } from "./workflow-dto.js";
import type { AgentScopeDto } from "./agent-dto.js";
import { decodeResultsSources, type ResultsSourceRefDto } from "./results-dto.js";

export type ReproductionRule =
  | { kind: "unconfirmed" }
  | { kind: "absolute"; absolute: number; reason: string }
  | {
      kind: "relative";
      relative: number;
      nearZero: number;
      zeroPolicy: "uncomparable";
      reason: string;
    }
  | {
      kind: "combined";
      absolute: number;
      relative: number;
      combine: "all" | "any";
      nearZero: number;
      zeroPolicy: "uncomparable" | "absolute";
      reason: string;
    }
  | {
      kind: "interval";
      lower: number;
      upper: number;
      lowerInclusive: boolean;
      upperInclusive: boolean;
      reason: string;
    };
export interface ReproductionTarget {
  id: string;
  kind: "numeric" | "qualitative" | "proof";
  source: {
    ref: MaterialSourceRefDto;
    start: number;
    end: number;
    quote: string;
  } | null;
  manualLocator: string | null;
  metric: string;
  definition: string | null;
  sample: string | null;
  reportedText: string;
  value: number | null;
  unit: string | null;
  precision: string | null;
  /** Present on versioned contracts; absence preserves legacy report semantics. */
  reportedMethod?: {
    id: "welch-two-sample" | "other" | "unknown";
    tails: "two-sided" | "one-sided" | "unknown";
    confidenceLevel: number | null;
  };
  reportedValueKind?: "exact" | "rounded" | "threshold" | "unknown";
  /** OLS uses a term identity, never a group label or a conversion. */
  olsMapping?: { termId: string | null; metric: string } | null;
  requiredData: string[];
  requiredCode: string[];
  missing: string[];
  mapping: {
    metric: string;
    group: string | null;
    groupKind?: "missing";
    contrast?: { referenceGroup: string; comparisonGroup: string };
    outputUnit: string | null;
    scopeBasis: string | null;
    conversion: { scale: number; offset: number; reason: string } | null;
  } | null;
  rule: ReproductionRule;
}
export interface ReproductionContract {
  schemaVersion: "1.0.0" | "1.1.0" | "ols-reproduction/1.0.0";
  title: string;
  dataOrigin:
    | "original_declared"
    | "reconstructed_declared"
    | "synthetic_demo"
    | "unknown";
  dataOriginNote: string;
  targets: ReproductionTarget[];
  workflow: WorkflowInputDto | null;
  patch: {
    originalCode: string;
    reason: string;
    semanticImpact: string;
  } | null;
  conditions: string;
  confirmed: boolean;
  ols?: OlsReproductionDetails;
}
export interface OlsPaperVariable {
  name: string | null;
  definition: string | null;
  unit: string | null;
  localField: string | null;
}
export interface OlsReproductionDetails {
  paper: {
    source: ReproductionTarget["source"];
    tableLocator: string | null;
    modelColumn: string | null;
    outcome: OlsPaperVariable;
    predictors: (OlsPaperVariable & { role: "predictor" | "control" })[];
    intercept: "included" | "excluded" | "unknown";
    weights: "none" | "weighted" | "unknown";
    sample: string | null;
    missing: "complete_cases" | "other" | "unknown";
    estimator: "ols" | "other" | "unknown";
    covariance: "hc3" | "classical" | "clustered" | "other" | "unknown";
    tails: "two-sided" | "one-sided" | "unknown";
    confidenceLevel: number | null;
    referenceDistribution: "student-t" | "normal" | "other" | "unknown";
    degreesOfFreedom: "n-k" | "other" | "unknown";
  };
  selection: { kind: "prospective" } | {
    kind: "result";
    sourceRef: ResultsSourceRefDto;
    modelId: string;
    table?: { artifactId: string; revisionId: string; column: "left" | "right" };
  };
}
export interface OlsReproductionSourceChoice {
  source: import("./results-dto.js").ResultsSourceDto;
  modelId: string;
  workflow: Extract<WorkflowInputDto, { kind: "analysis" }>;
}
export interface OlsReproductionTableChoice {
  artifactId: string;
  revisionId: string;
  columns: import("./results-dto.js").OlsComparisonTableDto["columns"];
}
export interface OlsUnavailableTable { artifactId: string; revisionId: string; reason: string }
export interface ReproductionView {
  id: string;
  groupId: string;
  parentId: string | null;
  createdAt: string;
  digest: string;
  latestId: string;
  contract: ReproductionContract;
  versions: { id: string; createdAt: string }[];
  readiness: { status: string; reasons: string[] };
  sourceChecks: { targetId: string; status: string }[];
  runs: {
    id: string;
    requestId: string;
    status: string;
    lastError: string | null;
    grantRevision: number;
  }[];
  reports: {
    id: string;
    parentId: string | null;
    runId: string | null;
    timing: string;
    createdAt: string;
  }[];
}
export interface ReproductionPrefill {
  requestId: string;
  goal: string;
  workflow: WorkflowInputDto;
  materials: AgentScopeDto["materials"];
  reproductionOrigin: {
    schemaVersion: "1.0.0";
    contractId: string;
    contractDigest: string;
    requestId: string;
  };
  resourceLimits: Record<string, number>;
}
export interface ReproductionComparison {
  contractId: string;
  modelId?: string | null;
  runId: string | null;
  timing: "prospective" | "post_hoc";
  executionStatus: string;
  executionError: string | null;
  sourceRef: ResultsSourceRefDto | null;
  scientificValidity: "not_established";
  rows: {
    targetId: string;
    rawActual: number | null;
    actual: number | null;
    absoluteDifference: number | null;
    relativeDifference: number | null;
    judgment: string;
    comparisonReason?: string | null;
    undefinedReason?: string | null;
    numericJudgment?: string;
    conditions?: Record<string, unknown>;
    log10Probability?: number | null;
    valueStatus?: string;
  }[];
  counts: {
    total: number;
    compared: number;
    withinTolerance: number;
    notCompared: number;
  };
  coverage: {
    inputRows: number;
    processedRows: number;
    unprocessedRows: number;
  } | null;
  manifest: unknown;
  compatibility: unknown;
}
export interface ReproductionAuthor {
  summary: string;
  limitations: string;
  rerunConditions: string;
  explanations: {
    targetId: string;
    category:
      | "reporting"
      | "data"
      | "implementation"
      | "environment"
      | "randomness"
      | "unknown";
    text: string;
  }[];
}
export interface ReproductionReport {
  id: string;
  createdAt: string;
  verified: boolean;
  markdown: string;
  contract: { id: string; contract: ReproductionContract };
  value: {
    presentationVersion?: "welch-readable/1" | "ols-readable/1" | "ols-readable/2";
    contractId: string;
    runId: string | null;
    timing: "prospective" | "post_hoc";
    sourceRef: ResultsSourceRefDto | null;
    comparison: ReproductionComparison;
    author: ReproductionAuthor;
  };
  adoption: {
    artifactId: string;
    revisionId: string;
    candidateId: string;
    digest: string;
  } | null;
}
function object(input: unknown) {
  decodeLocalJson(input);
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw Error("invalid_reproduction_projection");
  return input as Record<string, unknown>;
}
export function decodeReproductionView(input: unknown): ReproductionView {
  const v = object(input),
    c = object(v.contract);
  if (
    typeof v.id !== "string" ||
    typeof v.groupId !== "string" ||
    !["1.0.0", "1.1.0", "ols-reproduction/1.0.0"].includes(String(c.schemaVersion)) ||
    typeof c.title !== "string" ||
    !Array.isArray(c.targets) ||
    !Array.isArray(v.runs) ||
    !Array.isArray(v.versions) ||
    !Array.isArray(v.reports) ||
    !Array.isArray(v.sourceChecks)
  )
    throw Error("invalid_reproduction_projection");
  if (c.workflow !== null) decodeWorkflowInput(c.workflow);
  for (const raw of c.targets) {
    const t = object(raw);
    if (
      typeof t.id !== "string" ||
      typeof t.metric !== "string" ||
      !Array.isArray(t.missing)
    )
      throw Error("invalid_reproduction_projection");
    if (c.schemaVersion === "1.1.0") {
      const reportedMethod = object(t.reportedMethod);
      if (!['welch-two-sample', 'other', 'unknown'].includes(String(reportedMethod.id)) ||
          !['two-sided', 'one-sided', 'unknown'].includes(String(reportedMethod.tails)) ||
          !(reportedMethod.confidenceLevel === null || typeof reportedMethod.confidenceLevel === "number" &&
            Number.isFinite(reportedMethod.confidenceLevel) && reportedMethod.confidenceLevel > 0 && reportedMethod.confidenceLevel < 1) ||
          !['exact', 'rounded', 'threshold', 'unknown'].includes(String(t.reportedValueKind)))
        throw Error("invalid_reproduction_projection");
    } else if (c.schemaVersion === "ols-reproduction/1.0.0") {
      if (t.reportedMethod !== undefined || !["exact", "rounded", "threshold", "unknown"].includes(String(t.reportedValueKind)) || t.mapping !== null) throw Error("invalid_reproduction_projection");
      if (t.reportedValueKind === "threshold" && t.value !== null) throw Error("invalid_reproduction_projection");
      if (t.olsMapping !== null) {
        const mapping = object(t.olsMapping);
        const modelMetrics = ["effectiveRows", "rSquared", "adjustedRSquared"], termMetrics = ["coefficient", "standardError", "degreesOfFreedom", "tStatistic", "pTwoSided", "ci95Lower", "ci95Upper"];
        if (typeof mapping.metric !== "string" || (mapping.termId === null ? !modelMetrics.includes(mapping.metric) : typeof mapping.termId !== "string" || !(mapping.termId === "intercept" || mapping.termId.startsWith("field:") && mapping.termId.slice(6).trim()) || !termMetrics.includes(mapping.metric))) throw Error("invalid_reproduction_projection");
      }
    } else if (t.reportedMethod !== undefined || t.reportedValueKind !== undefined || t.olsMapping !== undefined) {
      throw Error("invalid_reproduction_projection");
    }
    if (t.mapping !== null && t.mapping !== undefined) {
      const mapping = object(t.mapping);
      if (typeof mapping.metric !== "string" ||
        !(mapping.group === null || typeof mapping.group === "string") ||
        !(mapping.groupKind === undefined || mapping.groupKind === "missing") ||
        (mapping.groupKind === "missing" && mapping.group !== null))
        throw Error("invalid_reproduction_projection");
      if (mapping.contrast !== undefined) {
        const contrast = object(mapping.contrast);
        if (c.schemaVersion !== "1.1.0" || mapping.group !== null || mapping.groupKind !== undefined ||
            typeof contrast.referenceGroup !== "string" || !contrast.referenceGroup.trim() ||
            typeof contrast.comparisonGroup !== "string" || !contrast.comparisonGroup.trim() ||
            contrast.referenceGroup === contrast.comparisonGroup ||
            !["meanDifference", "standardError", "degreesOfFreedom", "tStatistic", "pTwoSided", "ci95Lower", "ci95Upper"].includes(mapping.metric))
          throw Error("invalid_reproduction_projection");
      }
    }
    object(t.rule);
  }
  if (c.schemaVersion === "ols-reproduction/1.0.0") {
    const ols = object(c.ols), paper = object(ols.paper), selection = object(ols.selection);
    const variable = (input: unknown, predictor: boolean) => {
      const v = object(input);
      if (![v.name, v.definition, v.unit, v.localField].every(item => item === null || typeof item === "string" && item.trim()) || predictor && !["predictor", "control"].includes(String(v.role))) throw Error("invalid_reproduction_projection");
    };
    variable(paper.outcome, false);
    if (!Array.isArray(paper.predictors) || !["prospective", "result"].includes(String(selection.kind)) ||
      !["included", "excluded", "unknown"].includes(String(paper.intercept)) || !["none", "weighted", "unknown"].includes(String(paper.weights)) ||
      !["complete_cases", "other", "unknown"].includes(String(paper.missing)) || !["ols", "other", "unknown"].includes(String(paper.estimator)) ||
      !["hc3", "classical", "clustered", "other", "unknown"].includes(String(paper.covariance)) || !["two-sided", "one-sided", "unknown"].includes(String(paper.tails)) ||
      !["student-t", "normal", "other", "unknown"].includes(String(paper.referenceDistribution)) || !["n-k", "other", "unknown"].includes(String(paper.degreesOfFreedom)) ||
      !(paper.confidenceLevel === null || typeof paper.confidenceLevel === "number" && Number.isFinite(paper.confidenceLevel) && paper.confidenceLevel > 0 && paper.confidenceLevel < 1)) throw Error("invalid_reproduction_projection");
    paper.predictors.forEach(item => { variable(item, true); });
    if (selection.kind === "result" && (typeof selection.modelId !== "string" || !/^olsmodel_[a-f0-9]{32}$/.test(selection.modelId) || !selection.sourceRef)) throw Error("invalid_reproduction_projection");
    if (selection.table !== undefined) {
      const table = object(selection.table);
      if (typeof table.artifactId !== "string" || typeof table.revisionId !== "string" || !["left", "right"].includes(String(table.column))) throw Error("invalid_reproduction_projection");
    }
  } else if (c.ols !== undefined) throw Error("invalid_reproduction_projection");
  object(v.readiness);
  return v as unknown as ReproductionView;
}
export function decodeReproductionList(input: unknown) {
  const v = object(input);
  if (!Array.isArray(v.groups)) throw Error("invalid_reproduction_projection");
  if (v.olsSources !== undefined && !Array.isArray(v.olsSources) || v.olsTables !== undefined && !Array.isArray(v.olsTables) || v.olsUnavailableTables !== undefined && !Array.isArray(v.olsUnavailableTables)) throw Error("invalid_reproduction_projection");
  for (const raw of (v.olsSources ?? []) as unknown[]) {
    const choice = object(raw), workflow = decodeWorkflowInput(choice.workflow);
    const sources = decodeResultsSources({ sources: [choice.source] }).sources;
    if (typeof choice.modelId !== "string" || !/^olsmodel_[a-f0-9]{32}$/.test(choice.modelId) || workflow.kind !== "analysis" || workflow.config.method.id !== "ols-hc3" || sources[0]?.method.id !== "ols-hc3") throw Error("invalid_reproduction_projection");
  }
  for (const raw of (v.olsTables ?? []) as unknown[]) {
    const table = object(raw);
    if (typeof table.artifactId !== "string" || typeof table.revisionId !== "string" || !Array.isArray(table.columns) || table.columns.length !== 2) throw Error("invalid_reproduction_projection");
    table.columns.forEach(rawColumn => { const column = object(rawColumn); if (typeof column.modelId !== "string" || !/^olsmodel_[a-f0-9]{32}$/.test(column.modelId) || typeof column.label !== "string" || !column.ref) throw Error("invalid_reproduction_projection"); });
  }
  for (const raw of (v.olsUnavailableTables ?? []) as unknown[]) {
    const table = object(raw);
    if (typeof table.artifactId !== "string" || typeof table.revisionId !== "string" || typeof table.reason !== "string" || !table.reason.trim()) throw Error("invalid_reproduction_projection");
  }
  return { groups: v.groups.map(decodeReproductionView), olsSources: (v.olsSources ?? []) as OlsReproductionSourceChoice[], olsTables: (v.olsTables ?? []) as OlsReproductionTableChoice[], olsUnavailableTables: (v.olsUnavailableTables ?? []) as OlsUnavailableTable[] };
}
export function decodeReproductionPrefill(input: unknown): ReproductionPrefill {
  const v = object(input);
  if (
    typeof v.requestId !== "string" ||
    typeof v.goal !== "string" ||
    !Array.isArray(v.materials) ||
    object(v.reproductionOrigin).requestId !== v.requestId
  )
    throw Error("invalid_reproduction_projection");
  decodeWorkflowInput(v.workflow);
  return v as unknown as ReproductionPrefill;
}
export function decodeReproductionComparison(
  input: unknown,
): ReproductionComparison {
  const v = object(input);
  if (
    typeof v.contractId !== "string" ||
    !Array.isArray(v.rows) ||
    v.scientificValidity !== "not_established" ||
    !["prospective", "post_hoc"].includes(String(v.timing))
  )
    throw Error("invalid_reproduction_projection");
  for (const raw of v.rows) {
    const r = object(raw);
    if (typeof r.targetId !== "string" || typeof r.judgment !== "string")
      throw Error("invalid_reproduction_projection");
    if (![r.comparisonReason, r.undefinedReason].every((value) => value === undefined || value === null || typeof value === "string"))
      throw Error("invalid_reproduction_projection");
    if (r.numericJudgment !== undefined && typeof r.numericJudgment !== "string" || r.log10Probability !== undefined && r.log10Probability !== null && (typeof r.log10Probability !== "number" || !Number.isFinite(r.log10Probability)) || r.valueStatus !== undefined && (typeof r.valueStatus !== "string" || !["available", "not_in_model", "not_estimable", "probability_underflow", "representation_unavailable", "missing_result", "not_executed", "failed", "cancelled", "execution_unknown", "running"].includes(r.valueStatus))) throw Error("invalid_reproduction_projection");
    if (r.conditions !== undefined) {
      const conditions = object(r.conditions);
      for (const key of ["identity", "model", "variables", "units", "sample", "inference"]) if (!["matched", "mismatch", "unproven", ...(key === "inference" ? ["not_required"] : [])].includes(String(conditions[key]))) throw Error("invalid_reproduction_projection");
    }
    for (const k of [
      "rawActual",
      "actual",
      "absoluteDifference",
      "relativeDifference",
    ])
      if (r[k] !== null && (typeof r[k] !== "number" || !Number.isFinite(r[k])))
        throw Error("invalid_reproduction_projection");
  }
  object(v.counts);
  return v as unknown as ReproductionComparison;
}
export function decodeReproductionReport(input: unknown): ReproductionReport {
  const v = object(input),
    r = object(v.value);
  if (
    typeof v.id !== "string" ||
    typeof v.markdown !== "string" ||
    typeof v.verified !== "boolean"
  )
    throw Error("invalid_reproduction_projection");
  decodeReproductionComparison(r.comparison);
  if (r.presentationVersion !== undefined && r.presentationVersion !== "welch-readable/1" && r.presentationVersion !== "ols-readable/1" && r.presentationVersion !== "ols-readable/2")
    throw Error("invalid_reproduction_projection");
  object(r.author);
  return v as unknown as ReproductionReport;
}
export function decodeReproductionExport(input: unknown) {
  const v = object(input);
  if (!Array.isArray(v.files) || !Array.isArray(v.excluded))
    throw Error("invalid_reproduction_projection");
  for (const raw of v.files) {
    const f = object(raw);
    if (
      typeof f.name !== "string" ||
      typeof f.text !== "string" ||
      typeof f.digest !== "string"
    )
      throw Error("invalid_reproduction_projection");
  }
  return v as unknown as {
    reportId: string;
    files: { name: string; text: string; digest: string; bytes: number }[];
    excluded: string[];
    inclusion: string;
  };
}
