import { decodeLocalJson } from "./kernel-dto.js";
import { decodeWorkflowInput, type WorkflowInputDto } from "./workflow-dto.js";
import type { MaterialSourceRefDto } from "./material-dto.js";

export type ResearchDesignWorkflowKind = Extract<
  WorkflowInputDto["kind"],
  | "screening"
  | "evidence_matrix"
  | "claim_check"
  | "analysis"
  | "opinion_decompose"
  | "results_draft"
  | "literature_draft"
>;

export interface DesignCitationDto {
  sourceKey: string;
  start: number;
  end: number;
  quote: string;
}

export interface ResearchDesignStepDto {
  id: string;
  dependsOn?: string[];
  purpose: string;
  inputs: string[];
  preconditions: string[];
  outputs: string[];
  workflowKind: ResearchDesignWorkflowKind | null;
  sourceKeys: string[];
  requiredInputs: string[];
  missingInputs: string[];
  userDecisionsRequired: string[];
  workflowConfig: Record<string, unknown> | null;
  briefFieldKeys: string[];
}

export interface ResearchDesignCandidateDto {
  researchQuestion: string;
  researchObject: string;
  analysisUnit: string;
  proposedClaim: string;
  evidenceTests: { supports: string[]; contradicts: string[]; limits: string[] };
  materials: { needed: string[]; available: string[]; missing: string[] };
  method: {
    name: string;
    rationale: string;
    conditions: string[];
    unsupportedReason?: string;
  };
  steps: ResearchDesignStepDto[];
  expectedProducts: string[];
  alternatives: string[];
  risks: string[];
  unknowns: string[];
  nonGoals: string[];
  bases: {
    kind: "source_fact" | "user_setting" | "model_suggestion" | "testable_hypothesis";
    statement: string;
    citations: DesignCitationDto[];
  }[];
  sourceRefs?: MaterialSourceRefDto[];
}

export type ResearchDesignStepStatusDto =
  | "ready"
  | "waiting_material"
  | "waiting_user"
  | "waiting_dependency"
  | "unsupported"
  | "stale";

export interface ResearchDesignRunLinkDto {
  runId: string;
  requestId: string;
  status: "draft" | "authorized" | "running" | "waiting_user" | "unknown" | "failed" | "completed";
  candidateIds: string[];
  reviewIds: string[];
  updatedAt: string;
  resultAvailable: boolean;
}

export interface ResearchDesignStepViewDto {
  step: ResearchDesignStepDto;
  status: ResearchDesignStepStatusDto;
  reasons: string[];
  staleFields: string[];
  runs: ResearchDesignRunLinkDto[];
}

export interface ResearchDesignAdoptionDto {
  reviewId: string;
  receiptId: string;
  briefId: string;
  briefVersionId: string;
  briefDigest: string;
  action: "initialize" | "patch" | "formal_direction_change";
}

export interface ResearchDesignViewDto {
  candidateId: string;
  draftId: string;
  design: ResearchDesignCandidateDto;
  question: string;
  goal: string;
  userContext: string;
  briefBasis: { versionId: string | null; digest: string | null; version: Record<string, unknown> | null };
  origin: { runId: string; agentCandidateId: string } | null;
  pendingReview: Record<string, unknown> | null;
  adoption: ResearchDesignAdoptionDto | null;
  steps: ResearchDesignStepViewDto[];
  staleReasons: string[];
}

export interface ResearchDesignComparisonRowDto {
  key:
    | "question"
    | "object"
    | "analysisUnit"
    | "claim"
    | "method"
    | "materialGaps"
    | "risksAndUnknowns"
    | "steps"
    | "sourceVersions";
  current: string;
  compared: string;
}

export function projectResearchDesignComparison(
  current: ResearchDesignCandidateDto,
  compared: ResearchDesignCandidateDto,
): ResearchDesignComparisonRowDto[] {
  const serialize = (value: unknown) =>
    typeof value === "string" ? value : JSON.stringify(value, null, 2);
  return [
    { key: "question", current: current.researchQuestion, compared: compared.researchQuestion },
    { key: "object", current: current.researchObject, compared: compared.researchObject },
    { key: "analysisUnit", current: current.analysisUnit, compared: compared.analysisUnit },
    { key: "claim", current: current.proposedClaim, compared: compared.proposedClaim },
    { key: "method", current: serialize(current.method), compared: serialize(compared.method) },
    { key: "materialGaps", current: serialize(current.materials), compared: serialize(compared.materials) },
    { key: "risksAndUnknowns", current: serialize({ risks: current.risks, unknowns: current.unknowns }), compared: serialize({ risks: compared.risks, unknowns: compared.unknowns }) },
    { key: "steps", current: serialize(current.steps), compared: serialize(compared.steps) },
    { key: "sourceVersions", current: serialize(current.sourceRefs ?? []), compared: serialize(compared.sourceRefs ?? []) },
  ];
}

export interface ResearchDesignListDto {
  designs: ResearchDesignViewDto[];
}

export interface ResearchDesignAdoptionPreviewDto {
  action: "initialize_brief" | "patch_brief" | "formal_direction_change";
  payload: Record<string, unknown>;
  payloadHash: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown>;
  baseBriefVersionId: string | null;
}

export interface ResearchDesignContextDto {
  schemaVersion: "1.0.0";
  memories: { id: string; version: number; contentHash: string; outbound: boolean }[];
  constraints: { kind: "brief" | "decision" | "issue"; id: string; version: number; contentHash: string; outbound: boolean }[];
  retention: "candidates_only" | "memory_proposals";
  compression: "deterministic" | "model_summary";
  maxBytes: number;
}

export interface ResearchDesignStepPrefillDto {
  requestId: string;
  origin: { candidateId: string; draftId: string; stepId: string; requestId: string; [key: string]: unknown };
  prefill: {
    workflow: WorkflowInputDto;
    materials: {
      artifactId: string;
      revisionId: string;
      fragmentIds: string[];
      contentHash: string;
      permissionVersion: number;
      outbound: boolean;
    }[];
    goal: string;
    expectedProducts: string[];
    sources: MaterialSourceRefDto[];
    outboundContext: Record<string, unknown>;
    context: ResearchDesignContextDto;
  };
}

export interface ResearchDesignDraftInputDto {
  requestId: string;
  goal: string;
  workflow: Extract<WorkflowInputDto, { kind: "design_draft" }>;
  materials: ResearchDesignStepPrefillDto["prefill"]["materials"];
  sources: MaterialSourceRefDto[];
  outboundContext: Record<string, unknown>;
}

const record = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw Error("invalid_research_design");
  return value as Record<string, unknown>;
};
const string = (value: unknown) => typeof value === "string";
const stringArray = (value: unknown) =>
  Array.isArray(value) && value.every(string);
const oneOf = (value: unknown, options: readonly string[]) =>
  typeof value === "string" && options.includes(value);

function decodeCandidate(value: unknown): ResearchDesignCandidateDto {
  const candidate = record(value), tests = record(candidate.evidenceTests),
    materials = record(candidate.materials), method = record(candidate.method);
  if (
    !["researchQuestion", "researchObject", "analysisUnit", "proposedClaim"].every((key) => string(candidate[key])) ||
    !stringArray(tests.supports) || !stringArray(tests.contradicts) || !stringArray(tests.limits) ||
    !stringArray(materials.needed) || !stringArray(materials.available) || !stringArray(materials.missing) ||
    !string(method.name) || !string(method.rationale) || !stringArray(method.conditions) ||
    (method.unsupportedReason !== undefined && !string(method.unsupportedReason)) ||
    !Array.isArray(candidate.steps) || !stringArray(candidate.expectedProducts) ||
    !stringArray(candidate.alternatives) || !stringArray(candidate.risks) || !stringArray(candidate.unknowns) ||
    !stringArray(candidate.nonGoals) || !Array.isArray(candidate.bases)
  ) throw Error("invalid_research_design");
  for (const raw of candidate.steps) {
    const step = record(raw);
    if (
      !string(step.id) || !string(step.purpose) || !stringArray(step.inputs) ||
      !stringArray(step.preconditions) || !stringArray(step.outputs) ||
      (step.workflowKind !== null && !oneOf(step.workflowKind, ["screening", "evidence_matrix", "claim_check", "analysis", "opinion_decompose", "results_draft", "literature_draft"])) ||
      !stringArray(step.sourceKeys) || !stringArray(step.requiredInputs) || !stringArray(step.missingInputs) ||
      !stringArray(step.userDecisionsRequired) || !stringArray(step.briefFieldKeys) ||
      !step.briefFieldKeys.includes("projectQuestion") || !step.briefFieldKeys.includes("currentTask") ||
      (step.dependsOn !== undefined && !stringArray(step.dependsOn))
    ) throw Error("invalid_research_design");
    if (step.workflowConfig !== null) record(step.workflowConfig);
  }
  for (const raw of candidate.bases) {
    const basis = record(raw);
    if (!oneOf(basis.kind, ["source_fact", "user_setting", "model_suggestion", "testable_hypothesis"]) || !string(basis.statement) || !Array.isArray(basis.citations))
      throw Error("invalid_research_design");
    for (const citationRaw of basis.citations) {
      const citation = record(citationRaw);
      if (!string(citation.sourceKey) || !Number.isSafeInteger(citation.start) || !Number.isSafeInteger(citation.end) || Number(citation.start) < 0 || Number(citation.end) < Number(citation.start) || !string(citation.quote))
        throw Error("invalid_research_design");
    }
  }
  return candidate as unknown as ResearchDesignCandidateDto;
}

export function decodeResearchDesignView(value: unknown): ResearchDesignViewDto {
  decodeLocalJson(value);
  const view = record(value);
  if (
    !string(view.candidateId) || !string(view.draftId) || !string(view.question) ||
    !string(view.goal) || !string(view.userContext) ||
    !(record(view.briefBasis).versionId === null || string(record(view.briefBasis).versionId)) ||
    !(record(view.briefBasis).digest === null || string(record(view.briefBasis).digest)) ||
    !(record(view.briefBasis).version === null || (typeof record(view.briefBasis).version === "object" && !Array.isArray(record(view.briefBasis).version))) ||
    !(view.origin === null || typeof view.origin === "object") ||
    !(view.pendingReview === null || typeof view.pendingReview === "object") ||
    !(view.adoption === null || typeof view.adoption === "object") ||
    !Array.isArray(view.steps) || !stringArray(view.staleReasons)
  ) throw Error("invalid_research_design");
  decodeCandidate(view.design);
  if (!Array.isArray(record(view.design).sourceRefs)) throw Error("invalid_research_design");
  for (const ref of record(view.design).sourceRefs as unknown[]) {
    const source = record(ref);
    record(source.locator);
    if (source.schemaVersion !== "1.0.0" || !string(source.projectId) || !string(source.artifactId) || !string(source.revisionId) || !string(source.digest) || !string(source.originalDigest) || !string(source.fragmentId) || !oneOf(source.availability, ["parsed", "partial"]) || !Number.isSafeInteger(source.permissionVersion))
      throw Error("invalid_research_design");
  }
  if (view.adoption !== null) {
    const adoption = record(view.adoption);
    if (!["reviewId", "receiptId", "briefId", "briefVersionId", "briefDigest"].every((key) => string(adoption[key])) || !oneOf(adoption.action, ["initialize", "patch", "formal_direction_change"]))
      throw Error("invalid_research_design");
  }
  for (const raw of view.steps) {
    const step = record(raw);
    decodeCandidate({ ...emptyCandidateProjection(), steps: [step.step] });
    if (!oneOf(step.status, ["ready", "waiting_material", "waiting_user", "waiting_dependency", "unsupported", "stale"]) || !stringArray(step.reasons) || !stringArray(step.staleFields) || !Array.isArray(step.runs))
      throw Error("invalid_research_design");
    for (const rawRun of step.runs) {
      const run = record(rawRun);
      if (!string(run.runId) || !string(run.requestId) || !oneOf(run.status, ["draft", "authorized", "running", "waiting_user", "unknown", "failed", "completed"]) || !stringArray(run.candidateIds) || !stringArray(run.reviewIds) || !string(run.updatedAt) || typeof run.resultAvailable !== "boolean") throw Error("invalid_research_design");
    }
  }
  return view as unknown as ResearchDesignViewDto;
}

function emptyCandidateProjection() {
  return { researchQuestion: "", researchObject: "", analysisUnit: "", proposedClaim: "", evidenceTests: { supports: [], contradicts: [], limits: [] }, materials: { needed: [], available: [], missing: [] }, method: { name: "", rationale: "", conditions: [] }, expectedProducts: [], alternatives: [], risks: [], unknowns: [], nonGoals: [], bases: [] };
}

export function decodeResearchDesignList(value: unknown): ResearchDesignListDto {
  decodeLocalJson(value);
  const result = record(value);
  if (!Array.isArray(result.designs)) throw Error("invalid_research_design");
  return { designs: result.designs.map(decodeResearchDesignView) };
}

export function decodeResearchDesignAdoptionPreview(value: unknown): ResearchDesignAdoptionPreviewDto {
  decodeLocalJson(value);
  const result = record(value);
  if (result.before !== null) record(result.before);
  record(result.after);
  if (!oneOf(result.action, ["initialize_brief", "patch_brief", "formal_direction_change"]) || !string(result.payloadHash) || !(result.baseBriefVersionId === null || string(result.baseBriefVersionId))) throw Error("invalid_research_design");
  const payload = record(result.payload);
  if (!oneOf(payload.kind, ["patch_brief", "formal_direction_change"])) throw Error("invalid_research_design");
  return result as unknown as ResearchDesignAdoptionPreviewDto;
}

export function decodeResearchDesignStepPrefill(value: unknown): ResearchDesignStepPrefillDto {
  decodeLocalJson(value);
  const result = record(value), origin = record(result.origin), prefill = record(result.prefill);
  if (!string(result.requestId) || !["candidateId", "draftId", "stepId", "requestId"].every((key) => string(origin[key])) || origin.requestId !== result.requestId ||
    !prefill.workflow ||
    !Array.isArray(prefill.materials) || !string(prefill.goal) || !stringArray(prefill.expectedProducts))
    throw Error("invalid_research_design");
  decodeWorkflowInput(prefill.workflow);
  for (const raw of prefill.materials) {
    const material = record(raw);
    if (!string(material.artifactId) || !string(material.revisionId) || !stringArray(material.fragmentIds) || !string(material.contentHash) || !Number.isSafeInteger(material.permissionVersion) || material.outbound !== false)
      throw Error("invalid_research_design");
  }
  if (!Array.isArray(prefill.sources)) throw Error("invalid_research_design");
  for (const raw of prefill.sources) decodeSourceRef(raw);
  record(prefill.outboundContext);
  decodeResearchDesignContext(prefill.context);
  return result as unknown as ResearchDesignStepPrefillDto;
}

function decodeResearchDesignContext(value: unknown): ResearchDesignContextDto {
  const context = record(value);
  if (
    context.schemaVersion !== "1.0.0" ||
    !Array.isArray(context.memories) || context.memories.length > 32 ||
    !Array.isArray(context.constraints) || context.constraints.length > 32 ||
    !oneOf(context.retention, ["candidates_only", "memory_proposals"]) ||
    !oneOf(context.compression, ["deterministic", "model_summary"]) ||
    !Number.isSafeInteger(context.maxBytes) || Number(context.maxBytes) < 16384 || Number(context.maxBytes) > 262144
  ) throw Error("invalid_research_design");
  for (const raw of context.memories) {
    const memory = record(raw);
    if (!string(memory.id) || !Number.isSafeInteger(memory.version) || Number(memory.version) < 1 || !string(memory.contentHash) || !/^[a-f0-9]{64}$/i.test(memory.contentHash) || typeof memory.outbound !== "boolean") throw Error("invalid_research_design");
  }
  for (const raw of context.constraints) {
    const constraint = record(raw);
    if (!oneOf(constraint.kind, ["brief", "decision", "issue"]) || !string(constraint.id) || !Number.isSafeInteger(constraint.version) || Number(constraint.version) < 1 || !string(constraint.contentHash) || !/^[a-f0-9]{64}$/i.test(constraint.contentHash) || typeof constraint.outbound !== "boolean") throw Error("invalid_research_design");
  }
  return context as unknown as ResearchDesignContextDto;
}

function decodeSourceRef(value: unknown) {
  const source = record(value);
  record(source.locator);
  if (source.schemaVersion !== "1.0.0" || !string(source.projectId) || !string(source.artifactId) || !string(source.revisionId) || !string(source.digest) || !string(source.originalDigest) || !string(source.fragmentId) || !oneOf(source.availability, ["parsed", "partial"]) || !Number.isSafeInteger(source.permissionVersion))
    throw Error("invalid_research_design");
}

export function decodeResearchDesignDraftInput(value: unknown): ResearchDesignDraftInputDto {
  decodeLocalJson(value);
  const result = record(value);
  if (!string(result.requestId) || !string(result.goal) || !Array.isArray(result.materials) || !Array.isArray(result.sources))
    throw Error("invalid_research_design");
  const workflow = decodeWorkflowInput(result.workflow);
  if (workflow.kind !== "design_draft") throw Error("invalid_research_design");
  for (const raw of result.materials) {
    const material = record(raw);
    if (!string(material.artifactId) || !string(material.revisionId) || !stringArray(material.fragmentIds) || !string(material.contentHash) || !Number.isSafeInteger(material.permissionVersion) || typeof material.outbound !== "boolean")
      throw Error("invalid_research_design");
  }
  for (const raw of result.sources) decodeSourceRef(raw);
  record(result.outboundContext);
  return result as unknown as ResearchDesignDraftInputDto;
}
