import { parseResearchBriefVersion, type ResearchBriefVersion } from "../brief/research-brief.js";
import { parseMaterialSourceRef, type MaterialSourceRef } from "../artifact/managed-material.js";
import { freezeKernel, kernelCanonicalJson, kernelHash, kernelId, kernelRecord, kernelText } from "./records.js";
import { agentFail, agentId, agentInt } from "./agent.js";

export const DESIGN_DRAFT_KINDS = [
  "screening",
  "evidence_matrix",
  "claim_check",
  "analysis",
  "opinion_decompose",
  "results_draft",
  "literature_draft",
] as const;
export type DesignWorkflowKind = (typeof DESIGN_DRAFT_KINDS)[number];

export const DESIGN_BRIEF_FIELD_KEYS = [
  "projectQuestion",
  "currentTask",
  "currentStage",
  "targetArtifacts",
  "fixedDecisions",
  "allowedChanges",
  "forbiddenChanges",
  "expectedDeltas",
  "evidenceBoundaries",
  "explicitNonGoals",
  "progressive",
] as const;
export type DesignBriefFieldKey = (typeof DESIGN_BRIEF_FIELD_KEYS)[number];

export interface ResearchDesignCitation {
  readonly sourceKey: string;
  /** UTF-16 code-unit offsets in the immutable selected fragment, end exclusive. */
  readonly start: number;
  readonly end: number;
  readonly quote: string;
}
export type ResearchDesignBasisKind =
  | "source_fact"
  | "user_setting"
  | "model_suggestion"
  | "testable_hypothesis";
export interface ResearchDesignBasis {
  readonly kind: ResearchDesignBasisKind;
  readonly statement: string;
  readonly citations: readonly ResearchDesignCitation[];
}
export interface ResearchDesignMethod {
  readonly name: string;
  readonly rationale: string;
  readonly conditions: readonly string[];
  readonly unsupportedReason?: string;
}
export interface ResearchDesignMaterials {
  readonly needed: readonly string[];
  readonly available: readonly string[];
  readonly missing: readonly string[];
}
export interface ResearchDesignStep {
  readonly id: string;
  readonly dependsOn?: readonly string[];
  readonly purpose: string;
  readonly inputs: readonly string[];
  readonly preconditions: readonly string[];
  readonly outputs: readonly string[];
  readonly workflowKind: DesignWorkflowKind | null;
  readonly sourceKeys: readonly string[];
  readonly requiredInputs: readonly string[];
  readonly missingInputs: readonly string[];
  readonly userDecisionsRequired: readonly string[];
  readonly workflowConfig: Readonly<Record<string, unknown>> | null;
  readonly briefFieldKeys: readonly DesignBriefFieldKey[];
}
export interface ResearchDesignContent {
  readonly researchQuestion: string;
  readonly researchObject: string;
  readonly analysisUnit: string;
  readonly proposedClaim: string;
  readonly evidenceTests: {
    readonly supports: readonly string[];
    readonly contradicts: readonly string[];
    readonly limits: readonly string[];
  };
  readonly materials: ResearchDesignMaterials;
  readonly method: ResearchDesignMethod;
  readonly steps: readonly ResearchDesignStep[];
  readonly expectedProducts: readonly string[];
  readonly alternatives: readonly string[];
  readonly risks: readonly string[];
  readonly unknowns: readonly string[];
  readonly nonGoals: readonly string[];
  readonly bases: readonly ResearchDesignBasis[];
}
/** A design proposal plus source refs bound by Kernel, never by the model. */
export interface ResearchDesignCandidate extends ResearchDesignContent {
  readonly sourceRefs: readonly MaterialSourceRef[];
}
/** Untrusted output from the fixed-Pi design_draft workflow. */
export interface DesignDraftPayload {
  readonly schemaVersion: "1.0.0";
  readonly kind: "design_draft";
  readonly workflowRevision: number;
  readonly candidate: ResearchDesignContent;
}
export interface DesignDraftConfig {
  readonly question: string;
  readonly goal: string;
  readonly briefVersionId: string | null;
  readonly briefContext: ResearchBriefVersion | null;
  readonly selectedSources: readonly MaterialSourceRef[];
  readonly userContext: string;
}

function strings(input: unknown, options: { max?: number; required?: boolean; textMax?: number } = {}): string[] {
  const max = options.max ?? 128;
  if (!Array.isArray(input) || input.length > max || (options.required && !input.length)) agentFail("invalid_record");
  const out: string[] = [];
  for (const value of input) {
    kernelText(value, options.textMax ?? 4096);
    if (!value.trim()) agentFail("invalid_record");
    out.push(value.trim());
  }
  return out;
}
function citation(input: unknown): ResearchDesignCitation {
  const c = kernelRecord(input, ["sourceKey", "start", "end", "quote"]);
  kernelText(c.sourceKey, 512);
  if (c.sourceKey.split(":").length !== 3) agentFail("invalid_record");
  agentInt(c.start);
  agentInt(c.end);
  kernelText(c.quote, 2048);
  if (c.end <= c.start || c.end - c.start !== c.quote.length || !c.quote.isWellFormed()) agentFail("quote_mismatch");
  return { sourceKey: c.sourceKey, start: c.start, end: c.end, quote: c.quote };
}
function basis(input: unknown): ResearchDesignBasis {
  const b = kernelRecord(input, ["kind", "statement", "citations"]);
  if (!["source_fact", "user_setting", "model_suggestion", "testable_hypothesis"].includes(String(b.kind))) agentFail("invalid_record");
  kernelText(b.statement, 8192);
  if (!b.statement.trim() || !Array.isArray(b.citations) || b.citations.length > 32) agentFail("invalid_record");
  const citations = b.citations.map(citation);
  if (b.kind === "source_fact" && !citations.length) agentFail("source_missing");
  if (b.kind === "user_setting" && citations.length) agentFail("invalid_record");
  return { kind: b.kind as ResearchDesignBasisKind, statement: b.statement.trim(), citations };
}
function method(input: unknown): ResearchDesignMethod {
  const m = kernelRecord(input, ["name", "rationale", "conditions", "unsupportedReason"]);
  kernelText(m.name, 256); kernelText(m.rationale, 8192);
  if (!m.name.trim() || !m.rationale.trim()) agentFail("invalid_record");
  const conditions = strings(m.conditions, { max: 64, textMax: 4096 });
  let unsupportedReason: string | undefined;
  if (m.unsupportedReason !== undefined) {
    kernelText(m.unsupportedReason, 2048);
    if (!m.unsupportedReason.trim()) agentFail("invalid_record");
    unsupportedReason = m.unsupportedReason.trim();
  }
  return { name: m.name.trim(), rationale: m.rationale.trim(), conditions, ...(unsupportedReason ? { unsupportedReason } : {}) };
}
function materials(input: unknown): ResearchDesignMaterials {
  const m = kernelRecord(input, ["needed", "available", "missing"]);
  return {
    needed: strings(m.needed, { max: 128 }),
    available: strings(m.available, { max: 128 }),
    missing: strings(m.missing, { max: 128 }),
  };
}
function objectConfig(input: unknown): Readonly<Record<string, unknown>> {
  if (!input || typeof input !== "object" || Array.isArray(input)) agentFail("invalid_record");
  if (Buffer.byteLength(kernelCanonicalJson(input)) > 65536) agentFail("output_limit_exceeded");
  const rejectApprovalClaim = (value: unknown): void => {
    if (!value || typeof value !== "object") return;
    for (const [key, nested] of Object.entries(value)) {
      if (key === "confirmed" && nested === true) agentFail("authority_required");
      rejectApprovalClaim(nested);
    }
  };
  rejectApprovalClaim(input);
  return freezeKernel(input as Record<string, unknown>);
}
function step(input: unknown): ResearchDesignStep {
  const s = kernelRecord(input, ["id", "dependsOn", "purpose", "inputs", "preconditions", "outputs", "workflowKind", "sourceKeys", "requiredInputs", "missingInputs", "userDecisionsRequired", "workflowConfig", "briefFieldKeys"]);
  agentId(s.id); kernelText(s.purpose, 4096);
  if (!s.purpose.trim()) agentFail("invalid_record");
  const dependsOn = s.dependsOn === undefined ? undefined : strings(s.dependsOn, { max: 32, textMax: 160 });
  if (dependsOn && (new Set(dependsOn).size !== dependsOn.length || dependsOn.includes(s.id))) agentFail("invalid_record");
  const inputs = strings(s.inputs, { max: 128 }), preconditions = strings(s.preconditions, { max: 128 }), outputs = strings(s.outputs, { max: 128, required: true });
  if (s.workflowKind !== null && !DESIGN_DRAFT_KINDS.includes(s.workflowKind as DesignWorkflowKind)) agentFail("invalid_record");
  const sourceKeys = strings(s.sourceKeys, { max: 128, textMax: 512 });
  if (new Set(sourceKeys).size !== sourceKeys.length || sourceKeys.some((key) => key.split(":").length !== 3)) agentFail("invalid_record");
  const requiredInputs = strings(s.requiredInputs, { max: 128 });
  const missingInputs = strings(s.missingInputs, { max: 128 });
  if (missingInputs.some((item) => !requiredInputs.includes(item))) agentFail("relation_mismatch");
  const userDecisionsRequired = strings(s.userDecisionsRequired, { max: 64 });
  const briefFieldKeys = strings(s.briefFieldKeys, { max: DESIGN_BRIEF_FIELD_KEYS.length, textMax: 64 }) as DesignBriefFieldKey[];
  if (new Set(briefFieldKeys).size !== briefFieldKeys.length || briefFieldKeys.some((key) => !DESIGN_BRIEF_FIELD_KEYS.includes(key))) agentFail("invalid_record");
  if (!briefFieldKeys.includes("projectQuestion") || !briefFieldKeys.includes("currentTask")) agentFail("invalid_record");
  let workflowConfig: Readonly<Record<string, unknown>> | null;
  if (s.workflowKind === null) {
    if (s.workflowConfig !== null) agentFail("permission_denied");
    workflowConfig = null;
  } else if (s.workflowConfig === null) {
    if (!missingInputs.length && !userDecisionsRequired.length) agentFail("invalid_record");
    workflowConfig = null;
  } else {
    workflowConfig = objectConfig(s.workflowConfig);
  }
  return { id: s.id, ...(dependsOn ? { dependsOn } : {}), purpose: s.purpose.trim(), inputs, preconditions, outputs, workflowKind: s.workflowKind as DesignWorkflowKind | null, sourceKeys, requiredInputs, missingInputs, userDecisionsRequired, workflowConfig, briefFieldKeys };
}
function content(input: unknown): ResearchDesignContent {
  const d = kernelRecord(input, ["researchQuestion", "researchObject", "analysisUnit", "proposedClaim", "evidenceTests", "materials", "method", "steps", "expectedProducts", "alternatives", "risks", "unknowns", "nonGoals", "bases"]);
  const researchQuestion = d.researchQuestion as string, researchObject = d.researchObject as string, analysisUnit = d.analysisUnit as string, proposedClaim = d.proposedClaim as string;
  kernelText(researchQuestion, 8192); kernelText(researchObject, 8192); kernelText(analysisUnit, 8192); kernelText(proposedClaim, 8192);
  if (!researchQuestion.trim() || !researchObject.trim() || !analysisUnit.trim() || !proposedClaim.trim()) agentFail("invalid_record");
  const tests = kernelRecord(d.evidenceTests, ["supports", "contradicts", "limits"]);
  const evidenceTests = {
    supports: strings(tests.supports, { max: 64, required: true }),
    contradicts: strings(tests.contradicts, { max: 64, required: true }),
    limits: strings(tests.limits, { max: 64, required: true }),
  };
  const parsedMaterials = materials(d.materials), parsedMethod = method(d.method);
  if (!Array.isArray(d.steps) || !d.steps.length || d.steps.length > 32) agentFail("invalid_record");
  const steps = d.steps.map(step);
  if (new Set(steps.map((item) => item.id)).size !== steps.length) agentFail("invalid_record");
  const stepIds = new Set(steps.map((item) => item.id));
  for (const item of steps) if (item.dependsOn?.some((id) => !stepIds.has(id))) agentFail("relation_mismatch");
  const visiting = new Set<string>(), visited = new Set<string>();
  const visit = (id: string): void => {
    if (visiting.has(id)) agentFail("relation_mismatch");
    if (visited.has(id)) return;
    visiting.add(id);
    steps.find((item) => item.id === id)?.dependsOn?.forEach((dependency) => { visit(dependency); });
    visiting.delete(id);
    visited.add(id);
  };
  steps.forEach((item) => { visit(item.id); });
  const expectedProducts = strings(d.expectedProducts, { max: 64, required: true });
  const alternatives = strings(d.alternatives, { max: 64 });
  const risks = strings(d.risks, { max: 64 });
  const unknowns = strings(d.unknowns, { max: 64 });
  const nonGoals = strings(d.nonGoals, { max: 64 });
  if (!Array.isArray(d.bases) || !d.bases.length || d.bases.length > 128) agentFail("invalid_record");
  const bases = d.bases.map(basis);
  if (steps.every((item) => item.workflowKind === null) && !parsedMethod.unsupportedReason) agentFail("permission_denied");
  return freezeKernel({ researchQuestion: researchQuestion.trim(), researchObject: researchObject.trim(), analysisUnit: analysisUnit.trim(), proposedClaim: proposedClaim.trim(), evidenceTests, materials: parsedMaterials, method: parsedMethod, steps, expectedProducts, alternatives, risks, unknowns, nonGoals, bases });
}

export function parseDesignDraftPayload(input: unknown): DesignDraftPayload {
  const v = kernelRecord(input, ["schemaVersion", "kind", "workflowRevision", "candidate"]);
  if (v.schemaVersion !== "1.0.0" || v.kind !== "design_draft") agentFail("unsupported_schema");
  agentInt(v.workflowRevision);
  if (!v.workflowRevision) agentFail("invalid_record");
  return freezeKernel({ schemaVersion: "1.0.0" as const, kind: "design_draft" as const, workflowRevision: v.workflowRevision, candidate: content(v.candidate) });
}

/** Bind persisted model citations to exact material refs that Kernel verified from its Run. */
export function parseResearchDesignCandidate(input: unknown): ResearchDesignCandidate {
  const v = kernelRecord(input, ["researchQuestion", "researchObject", "analysisUnit", "proposedClaim", "evidenceTests", "materials", "method", "steps", "expectedProducts", "alternatives", "risks", "unknowns", "nonGoals", "bases", "sourceRefs"]);
  if (!Array.isArray(v.sourceRefs) || v.sourceRefs.length > 128) agentFail("invalid_record");
  const sourceRefs = v.sourceRefs.map(parseMaterialSourceRef);
  const sourceKeys = sourceRefs.map(researchDesignSourceKey);
  if (new Set(sourceKeys).size !== sourceKeys.length) agentFail("invalid_record");
  const draftContent = { ...v };
  delete draftContent.sourceRefs;
  const parsed = content(draftContent);
  for (const sourceKey of parsed.bases.flatMap((item) => item.citations.map((c) => c.sourceKey))) {
    if (!sourceKeys.includes(sourceKey)) agentFail("source_missing");
  }
  for (const step of parsed.steps) {
    if (step.sourceKeys.some((key) => !sourceKeys.includes(key))) agentFail("source_missing");
  }
  return freezeKernel({ ...parsed, sourceRefs });
}

export function parseDesignDraftConfig(input: unknown): DesignDraftConfig {
  const c = kernelRecord(input, ["question", "goal", "briefVersionId", "briefContext", "selectedSources", "userContext"]);
  kernelText(c.question, 8192); kernelText(c.goal, 8192); kernelText(c.userContext, 16384, true);
  if (!c.question.trim() || !c.goal.trim()) agentFail("invalid_record");
  let briefVersionId: string | null = null;
  let briefContext: ResearchBriefVersion | null = null;
  if (c.briefVersionId !== null) { kernelId(c.briefVersionId, "rbrf_"); briefVersionId = c.briefVersionId; }
  if (c.briefContext !== null) {
    const parsed = parseResearchBriefVersion(c.briefContext);
    if (!parsed.ok) agentFail("invalid_record");
    briefContext = parsed.value;
  }
  if ((briefVersionId === null) !== (briefContext === null) || (briefContext && briefVersionId !== briefContext.id)) agentFail("relation_mismatch");
  if (!Array.isArray(c.selectedSources) || c.selectedSources.length > 64) agentFail("invalid_record");
  const selectedSources = c.selectedSources.map(parseMaterialSourceRef);
  if (new Set(selectedSources.map(researchDesignSourceKey)).size !== selectedSources.length) agentFail("invalid_record");
  return freezeKernel({ question: c.question.trim(), goal: c.goal.trim(), briefVersionId, briefContext, selectedSources, userContext: c.userContext });
}

export function researchDesignSourceKey(ref: MaterialSourceRef): string {
  return `${ref.artifactId}:${ref.revisionId}:${ref.fragmentId}`;
}

/** Check citation keys against the candidate tool call's actual read_source outputs and user selection. */
export function assertDesignDraftSources(
  payload: DesignDraftPayload,
  actualReadSourceKeys: readonly string[],
  selectedSources: readonly MaterialSourceRef[],
): void {
  const actual = new Set(actualReadSourceKeys), selected = new Set(selectedSources.map(researchDesignSourceKey));
  const citationKeys = payload.candidate.bases.flatMap((item) => item.citations.map((c) => c.sourceKey));
  const usedKeys = [...new Set([...citationKeys, ...payload.candidate.steps.flatMap((item) => item.sourceKeys)])];
  if (usedKeys.some((key) => !actual.has(key) || !selected.has(key))) agentFail("source_missing");
}

export interface DesignDraftReadPage {
  readonly sourceKey: string;
  readonly offset: number;
  readonly text: string;
}
/** Confirms that quoted spans occur in persisted pages returned by read_source. */
export function assertDesignDraftCitationPages(payload: DesignDraftPayload, pages: readonly DesignDraftReadPage[]): readonly string[] {
  const readKeys = new Set<string>();
  for (const page of pages) {
    kernelText(page.sourceKey, 512); agentInt(page.offset); kernelText(page.text, 6000, true);
    if (page.sourceKey.split(":").length !== 3) agentFail("invalid_record");
    readKeys.add(page.sourceKey);
  }
  for (const c of payload.candidate.bases.flatMap((item) => item.citations)) {
    if (!pages.some((page) => page.sourceKey === c.sourceKey && c.start >= page.offset && c.end <= page.offset + page.text.length && page.text.slice(c.start - page.offset, c.end - page.offset) === c.quote)) agentFail("quote_mismatch");
  }
  return [...readKeys];
}

export function designDraftPayloadDigest(payload: DesignDraftPayload): string {
  return kernelHash(payload);
}
