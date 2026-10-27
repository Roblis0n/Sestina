import { decodeLocalJson } from "./kernel-dto.js";
import type { MaterialSourceRefDto } from "./material-dto.js";
import { decodeWorkflowInput, type WorkflowInputDto } from "./workflow-dto.js";
import type { AgentScopeDto } from "./agent-dto.js";
import type { ResultsSourceRefDto } from "./results-dto.js";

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
  schemaVersion: "1.0.0" | "1.1.0";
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
}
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
    presentationVersion?: "welch-readable/1";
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
    !["1.0.0", "1.1.0"].includes(String(c.schemaVersion)) ||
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
    } else if (t.reportedMethod !== undefined || t.reportedValueKind !== undefined) {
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
  object(v.readiness);
  return v as unknown as ReproductionView;
}
export function decodeReproductionList(input: unknown) {
  const v = object(input);
  if (!Array.isArray(v.groups)) throw Error("invalid_reproduction_projection");
  return { groups: v.groups.map(decodeReproductionView) };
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
  if (r.presentationVersion !== undefined && r.presentationVersion !== "welch-readable/1")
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
