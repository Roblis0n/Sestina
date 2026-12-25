import { randomUUID } from "node:crypto";
import {
  KernelFault,
  agentFail,
  agentId,
  agentInt,
  kernelHash,
  kernelRecord,
  kernelText,
  parseAgentDesignOrigin,
  parseAgentScope,
  parseDesignDraftConfig,
  parseDesignDraftPayload,
  parseMaterialSourceRef,
  parseResearchBriefVersion,
  parseResearchBrief,
  parseResearchDesignCandidate,
  parseKernelReview,
  parseKernelReceipt,
  parseWorkflowInput,
  researchDesignSourceKey,
  assertDesignDraftCitationPages,
  assertDesignDraftSources,
  type AgentDesignOrigin,
  type AgentMaterialScope,
  type DesignDraftConfig,
  type MaterialSourceRef,
  type ResearchBriefVersion,
  type ResearchBrief,
  type ResearchDesignCandidate,
  type ResearchDesignStep,
  type WorkflowInput,
} from "@sestina/research";
import { RunRepository, readKernelSnapshot } from "@sestina/research-store";
import type { StorageDatabase } from "@sestina/storage";
import { projectBrief } from "./kernel-brief.js";
import { KernelMaterials } from "./kernel-materials.js";
import type { MaterialCandidate } from "./kernel-materials.js";
import { KernelRuns } from "./kernel-runs.js";
import { parseCanonicalEffect } from "./kernel-effects.js";

const SNAPSHOT_FORMAT = "sestina-research-design-snapshot";
const ADOPTION_FORMAT = "sestina-research-design-adoption";

interface BriefBasis {
  versionId: string | null;
  digest: string | null;
  version: ResearchBriefVersion | null;
}
interface DesignSnapshot {
  format: typeof SNAPSHOT_FORMAT;
  schemaVersion: "1.0.0";
  projectId: string;
  candidateId: string | null;
  parentDraftId: string | null;
  createdByRequestId: string;
  question: string;
  goal: string;
  userContext: string;
  design: ResearchDesignCandidate;
  sourceRefs: readonly MaterialSourceRef[];
  briefBasis: BriefBasis;
  originRunId: string | null;
  originAgentCandidateId: string | null;
}
interface AdoptionProposal {
  format: typeof ADOPTION_FORMAT;
  schemaVersion: "1.0.0";
  projectId: string;
  candidateId: string;
  draftId: string;
  designDigest: string;
  reviewId: string;
  action: "initialize" | "patch" | "formal_direction_change";
  payloadHash: string;
  effectPreviewHash: string;
  preparedBriefId: string;
  preparedBriefVersionId: string;
  preparedBriefObjectVersion: number;
  preparedBriefObject: ResearchBrief;
  preparedBriefVersion: ResearchBriefVersion;
  requestId: string;
}
interface AdoptionReceipt {
  format: typeof ADOPTION_FORMAT;
  schemaVersion: "1.0.0";
  projectId: string;
  candidateId: string;
  draftId: string;
  designDigest: string;
  reviewId: string;
  receiptId: string;
  action: "initialize" | "patch" | "formal_direction_change";
  briefId: string;
  briefObjectVersion: number;
  briefObject: ResearchBrief;
  briefVersionId: string;
  briefDigest: string;
  briefVersion: ResearchBriefVersion;
  createdAt: string;
}
interface StoredRecord<T> {
  candidate: MaterialCandidate;
  value: T;
}
export interface ResearchDesignStepView {
  step: ResearchDesignStep;
  status: "ready" | "waiting_material" | "waiting_user" | "waiting_dependency" | "unsupported" | "stale";
  reasons: string[];
  staleFields: string[];
  runs: {
    runId: string;
    requestId: string;
    status: "draft" | "authorized" | "running" | "waiting_user" | "unknown" | "failed" | "completed";
    candidateIds: string[];
    reviewIds: string[];
    updatedAt: string;
    resultAvailable: boolean;
  }[];
}
export interface ResearchDesignView {
  candidateId: string;
  draftId: string;
  parentDraftId: string | null;
  requestId: string;
  question: string;
  goal: string;
  userContext: string;
  design: ResearchDesignCandidate;
  briefBasis: BriefBasis;
  createdAt: string;
  origin: { runId: string; agentCandidateId: string } | null;
  adoption: AdoptionReceipt | null;
  pendingReview: AdoptionProposal | null;
  steps: readonly ResearchDesignStepView[];
  staleReasons: string[];
}

function parseBriefBasis(input: unknown): BriefBasis {
  const b = kernelRecord(input, ["versionId", "digest", "version"]);
  if (b.versionId === null) {
    if (b.digest !== null || b.version !== null) agentFail("invalid_record");
    return { versionId: null, digest: null, version: null };
  }
  kernelText(b.versionId, 160); kernelText(b.digest, 64);
  if (!/^[a-f0-9]{64}$/.test(b.digest)) agentFail("invalid_record");
  const parsed = parseResearchBriefVersion(b.version);
  if (!parsed.ok || parsed.value.id !== b.versionId || kernelHash(parsed.value) !== b.digest) agentFail("relation_mismatch");
  return { versionId: b.versionId, digest: b.digest, version: parsed.value };
}

function parseSnapshot(input: unknown, projectId: string): DesignSnapshot {
  const v = kernelRecord(input, ["format", "schemaVersion", "projectId", "candidateId", "parentDraftId", "createdByRequestId", "question", "goal", "userContext", "design", "sourceRefs", "briefBasis", "originRunId", "originAgentCandidateId"]);
  if (v.format !== SNAPSHOT_FORMAT || v.schemaVersion !== "1.0.0" || v.projectId !== projectId) throw new KernelFault("relation_mismatch");
  if (v.candidateId !== null && (typeof v.candidateId !== "string" || !/^mat_[a-f0-9]{32}$/.test(v.candidateId))) agentFail("invalid_record");
  if (v.parentDraftId !== null && (typeof v.parentDraftId !== "string" || !/^mat_[a-f0-9]{32}$/.test(v.parentDraftId))) agentFail("invalid_record");
  kernelText(v.createdByRequestId, 160); kernelText(v.question, 8192); kernelText(v.goal, 8192); kernelText(v.userContext, 16384, true);
  if (v.originRunId !== null) agentId(v.originRunId);
  if (v.originAgentCandidateId !== null) agentId(v.originAgentCandidateId);
  const design = parseResearchDesignCandidate(v.design), briefBasis = parseBriefBasis(v.briefBasis);
  if (!Array.isArray(v.sourceRefs) || kernelHash(v.sourceRefs) !== kernelHash(design.sourceRefs)) agentFail("relation_mismatch");
  return { ...v, design, sourceRefs: design.sourceRefs, briefBasis } as unknown as DesignSnapshot;
}
function parseProposal(input: unknown, projectId: string): AdoptionProposal {
  const v = kernelRecord(input, ["format", "schemaVersion", "projectId", "candidateId", "draftId", "designDigest", "reviewId", "action", "payloadHash", "effectPreviewHash", "preparedBriefId", "preparedBriefVersionId", "preparedBriefObjectVersion", "preparedBriefObject", "preparedBriefVersion", "requestId"]);
  if (v.format !== ADOPTION_FORMAT || v.schemaVersion !== "1.0.0" || v.projectId !== projectId || !["initialize", "patch", "formal_direction_change"].includes(String(v.action))) agentFail("relation_mismatch");
  for (const key of ["candidateId", "draftId", "reviewId", "preparedBriefId", "preparedBriefVersionId"]) agentId(v[key]);
  for (const key of ["designDigest", "payloadHash", "effectPreviewHash"]) if (typeof v[key] !== "string" || !/^[a-f0-9]{64}$/.test(v[key])) agentFail("invalid_record");
  kernelText(v.requestId, 160);
  agentInt(v.preparedBriefObjectVersion, 1_000_000);
  const parsedBrief = parseResearchBrief(v.preparedBriefObject);
  if (!parsedBrief.ok || parsedBrief.value.id !== v.preparedBriefId || parsedBrief.value.version !== v.preparedBriefObjectVersion || parsedBrief.value.currentVersionId !== v.preparedBriefVersionId) agentFail("relation_mismatch");
  const brief = parseResearchBriefVersion(v.preparedBriefVersion);
  if (!brief.ok || brief.value.id !== v.preparedBriefVersionId) agentFail("relation_mismatch");
  if (kernelHash(parsedBrief.value.versions.find((version) => version.id === brief.value.id)) !== kernelHash(brief.value)) agentFail("relation_mismatch");
  return { ...(v as unknown as AdoptionProposal), preparedBriefObject: parsedBrief.value, preparedBriefVersion: brief.value };
}
function parseAdoption(input: unknown, projectId: string): AdoptionReceipt {
  const v = kernelRecord(input, ["format", "schemaVersion", "projectId", "candidateId", "draftId", "designDigest", "reviewId", "receiptId", "action", "briefId", "briefObjectVersion", "briefObject", "briefVersionId", "briefDigest", "briefVersion", "createdAt"]);
  if (v.format !== ADOPTION_FORMAT || v.schemaVersion !== "1.0.0" || v.projectId !== projectId || !["initialize", "patch", "formal_direction_change"].includes(String(v.action))) agentFail("relation_mismatch");
  for (const key of ["candidateId", "draftId", "reviewId", "receiptId", "briefId", "briefVersionId"]) agentId(v[key]);
  for (const key of ["designDigest", "briefDigest"]) if (typeof v[key] !== "string" || !/^[a-f0-9]{64}$/.test(v[key])) agentFail("invalid_record");
  agentInt(v.briefObjectVersion, 1_000_000); kernelText(v.createdAt, 64);
  const parsedBrief = parseResearchBrief(v.briefObject);
  if (!parsedBrief.ok || parsedBrief.value.id !== v.briefId || parsedBrief.value.version !== v.briefObjectVersion || parsedBrief.value.currentVersionId !== v.briefVersionId) agentFail("relation_mismatch");
  const brief = parseResearchBriefVersion(v.briefVersion);
  if (!brief.ok || brief.value.id !== v.briefVersionId || kernelHash(brief.value) !== v.briefDigest) agentFail("relation_mismatch");
  if (kernelHash(parsedBrief.value.versions.find((version) => version.id === brief.value.id)) !== kernelHash(brief.value)) agentFail("relation_mismatch");
  return { ...(v as unknown as AdoptionReceipt), briefObject: parsedBrief.value, briefVersion: brief.value };
}
function designDigest(snapshot: DesignSnapshot) {
  return kernelHash({ question: snapshot.question, goal: snapshot.goal, userContext: snapshot.userContext, design: snapshot.design, briefBasis: snapshot.briefBasis });
}
function sortedUnique<T>(values: readonly T[], key: (value: T) => string): T[] {
  const map = new Map<string, T>();
  for (const value of values) map.set(key(value), value);
  return [...map.values()];
}
function currentBrief(db: StorageDatabase, projectId: string): BriefBasis {
  const brief = projectBrief(readKernelSnapshot(db, projectId)).brief;
  const version = brief?.versions.at(-1) ?? null;
  return version ? { versionId: version.id, digest: kernelHash(version), version } : { versionId: null, digest: null, version: null };
}
function storedReview(db: StorageDatabase, projectId: string, reviewId: string) {
  const row = db.get<{ data: string }>("SELECT data FROM research_reviews WHERE project_id=? AND review_id=?", projectId, reviewId);
  if (!row) return null;
  try { return parseKernelReview(JSON.parse(row.data)); } catch { return null; }
}
function proposalMatchesReview(proposal:AdoptionProposal,review:ReturnType<typeof storedReview>):boolean{
  const effect=review?.effectDraft;
  if(effect?.previewHash!==proposal.effectPreviewHash||!effect.payload||kernelHash(effect.payload)!==proposal.payloadHash)return false;
  const preview=effect.preview as unknown as {objects?:unknown[]}|undefined;
  if(!preview||!Array.isArray(preview.objects))return false;
  const brief=preview.objects.map((raw)=>kernelRecord(raw,["kind","id","version","before","after"])).find((object)=>object.kind==="brief");
  if(brief?.id!==proposal.preparedBriefId||brief.version!==proposal.preparedBriefObjectVersion)return false;
  const parsed=parseResearchBrief(brief.after);
  if(!parsed.ok||parsed.value.currentVersionId!==proposal.preparedBriefVersionId||kernelHash(parsed.value)!==kernelHash(proposal.preparedBriefObject))return false;
  const version=parsed.value.versions.find((item)=>item.id===parsed.value.currentVersionId);
  return Boolean(version&&kernelHash(version)===kernelHash(proposal.preparedBriefVersion));
}
function exactSource(materials: KernelMaterials, projectId: string, input: unknown) {
  const ref = parseMaterialSourceRef(input);
  if (ref.projectId !== projectId) agentFail("relation_mismatch");
  const actual = materials.read({ artifactId: ref.artifactId, revisionId: ref.revisionId, fragmentId: ref.fragmentId });
  if (!actual.sourceRef || kernelHash(actual.sourceRef) !== kernelHash(ref)) agentFail("relation_mismatch");
  return { ref, text: actual.text, candidateId: actual.material.candidateId, activeRevision: materials.list().artifacts.find((a) => a.id === ref.artifactId)?.activeRevisionId ?? null };
}
function validateCandidateSources(materials: KernelMaterials, projectId: string, design: ResearchDesignCandidate) {
  const texts = new Map<string, string>();
  const candidateIds: string[] = [];
  const refs = design.sourceRefs.map((input) => {
    const actual = exactSource(materials, projectId, input);
    texts.set(researchDesignSourceKey(actual.ref), actual.text);
    candidateIds.push(actual.candidateId);
    return actual.ref;
  });
  for (const basis of design.bases) for (const citation of basis.citations) {
    const text = texts.get(citation.sourceKey);
    if (text?.slice(citation.start, citation.end) !== citation.quote) agentFail("quote_mismatch");
  }
  return { refs, candidateIds: sortedUnique(candidateIds, (id) => id) };
}
function snapshotBody(candidateId: string | null, parentDraftId: string | null, requestId: string, question: string, goal: string, userContext: string, design: ResearchDesignCandidate, briefBasis: BriefBasis, originRunId: string | null, originAgentCandidateId: string | null, projectId: string): DesignSnapshot {
  return { format: SNAPSHOT_FORMAT, schemaVersion: "1.0.0", projectId, candidateId, parentDraftId, createdByRequestId: requestId, question, goal, userContext, design, sourceRefs: design.sourceRefs, briefBasis, originRunId, originAgentCandidateId };
}
function runStatus(status: string): ResearchDesignStepView["runs"][number]["status"] {
  if (status === "draft") return "draft";
  if (status === "ready") return "authorized";
  if (["running", "pause_requested", "cancel_requested"].includes(status)) return "running";
  if (status === "awaiting_user" || status === "paused") return "waiting_user";
  if (status === "uncertain") return "unknown";
  if (status === "failed" || status === "cancelled") return "failed";
  if (status === "completed") return "completed";
  return "unknown";
}
function briefField(version: ResearchBriefVersion | null, key: string) {
  if (!version) return null;
  if (key === "acceptedDecisions") return version.progressive?.acceptedDecisions ?? [];
  if (key === "knownUnknowns") return version.progressive?.knownUnknowns ?? [];
  if (key === "evidenceThresholds") return version.progressive?.evidenceThresholds ?? [];
  if (key.startsWith("progressive.")) {
    const [, section, field] = key.split(".");
    return section === "sections" ? version.progressive?.sections[field as keyof NonNullable<ResearchBriefVersion["progressive"]>["sections"]] ?? null : version.progressive?.[section as keyof NonNullable<ResearchBriefVersion["progressive"]>] ?? null;
  }
  return (version as unknown as Record<string, unknown>)[key] ?? null;
}

/** Research design candidates and audit links share the managed material lifecycle. */
export class KernelDesigns {
  readonly materials: KernelMaterials;
  readonly runs: KernelRuns;
  constructor(readonly db: StorageDatabase, readonly projectId: string) {
    this.materials = new KernelMaterials(db, projectId);
    this.runs = new KernelRuns(db, projectId);
  }
  private candidateRow(candidateId: string, expectedFormat: string): StoredRecord<DesignSnapshot> {
    agentId(candidateId);
    const candidate = this.materials.candidate(candidateId);
    const row = this.db.get<{ request_id: string }>("SELECT request_id FROM research_material_candidates WHERE project_id=? AND candidate_id=?", this.projectId, candidateId);
    if (!row?.request_id.startsWith("designs:")) agentFail("invalid_record");
    let parsed: unknown;
    try { parsed = JSON.parse(this.materials.blob(candidate.material.parsed.digest, candidate.material.parsed.bytes).toString("utf8")); } catch { return agentFail("corrupt_state"); }
    const v = kernelRecord(parsed, ["format", "schemaVersion"]);
    if (v.format !== expectedFormat) agentFail("invalid_record");
    return { candidate, value: parseSnapshot(parsed, this.projectId) };
  }
  private snapshots(): StoredRecord<DesignSnapshot>[] {
    return this.db.all<{ candidate_id: string; request_id: string }>("SELECT candidate_id,request_id FROM research_material_candidates WHERE project_id=? AND status='pending' AND request_id LIKE 'designs:%' ORDER BY rowid", this.projectId)
      .flatMap((row) => {
        try {
          const candidate = this.materials.candidate(row.candidate_id), bytes = this.materials.blob(candidate.material.parsed.digest, candidate.material.parsed.bytes), value = JSON.parse(bytes.toString("utf8")) as Record<string, unknown>;
          if (value.format !== SNAPSHOT_FORMAT) return [];
          return [{ candidate, value: parseSnapshot(value, this.projectId) }];
        } catch { return []; }
      });
  }
  private proposals(): AdoptionProposal[] {
    return this.db.all<{ candidate_id: string; request_id: string }>("SELECT candidate_id,request_id FROM research_material_candidates WHERE project_id=? AND status='pending' AND request_id LIKE 'designs:adoption-proposal:%' ORDER BY rowid", this.projectId)
      .flatMap((row) => {
        try {
          const candidate = this.materials.candidate(row.candidate_id), v: unknown = JSON.parse(this.materials.blob(candidate.material.parsed.digest, candidate.material.parsed.bytes).toString("utf8"));
          return [parseProposal(v, this.projectId)];
        } catch { return []; }
      });
  }
  private adoptions(): AdoptionReceipt[] {
    const stored = this.db.all<{ candidate_id: string; request_id: string }>("SELECT candidate_id,request_id FROM research_material_candidates WHERE project_id=? AND status='pending' AND request_id LIKE 'designs:adoption:%' ORDER BY rowid", this.projectId)
      .flatMap((row) => {
        try {
          const candidate = this.materials.candidate(row.candidate_id), v: unknown = JSON.parse(this.materials.blob(candidate.material.parsed.digest, candidate.material.parsed.bytes).toString("utf8"));
          return [parseAdoption(v, this.projectId)];
        } catch { return []; }
      });
    const derived: AdoptionReceipt[] = [], receiptRows = this.db.all<{ data: string }>("SELECT data FROM research_transition_receipts WHERE project_id=?", this.projectId);
    for (const proposal of this.proposals()) {
      if (stored.some((record) => record.reviewId === proposal.reviewId)) continue;
      for (const row of receiptRows) {
        try {
          const receipt = parseKernelReceipt(JSON.parse(row.data)), review = storedReview(this.db, this.projectId, proposal.reviewId);
          const suggestion = review ? JSON.parse(review.suggestion) as Record<string, unknown> : null;
          if (review?.status !== "committed" || review.terminalOutcome?.receiptId !== receipt.id || !proposalMatchesReview(proposal,review) || receipt.projectId !== this.projectId || receipt.reviewId !== proposal.reviewId || receipt.previewHash !== proposal.effectPreviewHash || !["patch_brief", "formal_direction_change"].includes(receipt.effectKind) || !receipt.resultingObjects.some((object) => object.kind === "brief" && object.id === proposal.preparedBriefId && object.version === proposal.preparedBriefObjectVersion) || suggestion?.kind !== "research_design_adoption" || suggestion.candidateId !== proposal.candidateId || suggestion.draftId !== proposal.draftId || suggestion.designDigest !== proposal.designDigest || suggestion.payloadHash !== proposal.payloadHash || suggestion.action !== proposal.action) continue;
          const draft = this.readSnapshotById(proposal.draftId);
          if (designDigest(draft.value) !== proposal.designDigest) continue;
          const briefRef = receipt.resultingObjects.find((object) => object.kind === "brief");
          if (briefRef?.id !== proposal.preparedBriefId || briefRef.version !== proposal.preparedBriefObjectVersion) continue;
          derived.push(parseAdoption({ format: ADOPTION_FORMAT, schemaVersion: "1.0.0", projectId: this.projectId, candidateId: proposal.candidateId, draftId: proposal.draftId, designDigest: proposal.designDigest, reviewId: proposal.reviewId, receiptId: receipt.id, action: proposal.action, briefId: briefRef.id, briefObjectVersion: briefRef.version, briefObject: proposal.preparedBriefObject, briefVersionId: proposal.preparedBriefVersionId, briefDigest: kernelHash(proposal.preparedBriefVersion), briefVersion: proposal.preparedBriefVersion, createdAt: receipt.createdAt }, this.projectId));
        } catch { /* unrelated/corrupt receipts cannot establish adoption */ }
      }
    }
    return [...stored, ...derived];
  }
  private sourceState(snapshot: DesignSnapshot) {
    return snapshot.design.sourceRefs.map((raw) => {
      const ref = parseMaterialSourceRef(raw), key = researchDesignSourceKey(ref);
      try {
        const actual = exactSource(this.materials, this.projectId, ref), stale = actual.activeRevision !== ref.revisionId;
        return { key, state: stale ? "stale" as const : "current" as const, reason: stale ? "A newer material revision is active." : "" };
      } catch { return { key, state: "stale" as const, reason: "The exact selected material revision is unavailable." }; }
    });
  }
  private stepViews(snapshot: DesignSnapshot, candidateId: string, draftId: string, adoption: AdoptionReceipt | null): ResearchDesignStepView[] {
    const sourceState = this.sourceState(snapshot), current = currentBrief(this.db, this.projectId), runs = new RunRepository(this.db, this.projectId).list();
    const originRuns = runs.filter((run) => {
      const origin = run.scope.designOrigin;
      return origin?.candidateId === candidateId && origin.draftId === draftId;
    });
    const views: ResearchDesignStepView[] = snapshot.design.steps.map((step) => {
      const reasons: string[] = [], staleFields: string[] = [];
      let status: ResearchDesignStepView["status"] = "ready";
      const sourceStale = sourceState.filter((source) => step.sourceKeys.includes(source.key) && source.state === "stale");
      if (sourceStale.length) { status = "stale"; reasons.push(...sourceStale.map((source) => source.reason)); }
      if (adoption && step.briefFieldKeys.some((key) => kernelHash(briefField(adoption.briefVersion, key)) !== kernelHash(briefField(current.version, key)))) {
        status = "stale"; staleFields.push(...step.briefFieldKeys.filter((key) => kernelHash(briefField(adoption.briefVersion, key)) !== kernelHash(briefField(current.version, key)))); reasons.push("A Brief field used by this step changed after adoption.");
      }
      if (!adoption) { status = "waiting_user"; reasons.push("Adopt this design through Review before preparing a task."); }
      else if (status !== "stale") {
        if (!step.workflowKind) { status = "unsupported"; reasons.push("No supported in-app workflow is assigned to this step."); }
        else if (step.missingInputs.length) { status = "waiting_material"; reasons.push(...step.missingInputs.map((name) => `Required input is missing: ${name}.`)); }
        else if (step.userDecisionsRequired.length) { status = "waiting_user"; reasons.push(...step.userDecisionsRequired); }
        else if (step.sourceKeys.some((key) => !snapshot.design.sourceRefs.some((ref) => researchDesignSourceKey(ref) === key))) { status = "waiting_material"; reasons.push("A required source is not attached to this design."); }
        else if (step.workflowKind === "analysis" && step.workflowConfig === null) { status = "waiting_material"; reasons.push("The analysis input and method configuration are not available."); }
      }
      const stepRuns = originRuns.filter((run) => run.scope.designOrigin?.stepId === step.id).map((run) => {
        const records = this.runs.repository.records(run.id), candidates = records.filter((record) => record.kind === "candidate" && record.payload.status !== "forgotten"), reviews = candidates.map((record) => typeof record.payload.reviewId === "string" ? record.payload.reviewId : null).filter((id): id is string => Boolean(id));
        const hasUnknownAttempt = records.some((record) => record.kind === "attempt" && ["dispatch_intent_saved", "sent", "unknown_after_dispatch"].includes(String(record.payload.state)));
        return { runId: run.id, requestId: run.requestId, status: runStatus(hasUnknownAttempt && !["completed", "failed", "cancelled"].includes(run.status) ? "uncertain" : run.status), candidateIds: candidates.map((record) => record.id), reviewIds: reviews, updatedAt: run.updatedAt, resultAvailable: candidates.some((record) => record.payload.status === "indexed") };
      });
      return { step, status, reasons: [...new Set(reasons)], staleFields: [...new Set(staleFields)], runs: stepRuns };
    });
    const byId=new Map(views.map((view)=>[view.step.id,view]));
    const hasCurrentResult=(step:ResearchDesignStep)=>{
      if(!adoption)return false;
      return originRuns.some((run)=>{
      const origin=run.scope.designOrigin;
      if(origin?.stepId!==step.id||origin.stepDigest!==kernelHash(step)||origin.candidateDigest!==designDigest(snapshot)||origin.adoptionReceiptId!==adoption.receiptId||run.status!=="completed")return false;
      return this.runs.repository.records(run.id,"candidate").some((candidate)=>candidate.payload.status==="indexed");
      });
    };
    let changed=true,passes=0;
    while(changed&&passes++<=views.length){
      changed=false;
      for(const view of views){
        const blocked=(view.step.dependsOn??[]).some((id)=>{const parent=byId.get(id);return parent?.status!=="ready"||!hasCurrentResult(parent.step);});
        if(blocked&&view.status==="ready"){
          const next={...view,status:"waiting_dependency" as const,reasons:[...new Set([...view.reasons,"A directly required step is stale or has no matching completed result for this adopted design."])]};
          byId.set(view.step.id,next);views[views.indexOf(view)]=next;changed=true;
        }
      }
    }
    return views;
  }
  private view(record: StoredRecord<DesignSnapshot>): ResearchDesignView {
    const { candidate, value } = record, candidateId = value.candidateId ?? candidate.id;
    const adoption = this.adoptions().filter((item) => item.candidateId === candidateId && item.draftId === candidate.id).at(-1) ?? null;
    const pendingReview = this.proposals().filter((item) => item.candidateId === candidateId && item.draftId === candidate.id).at(-1) ?? null;
    const steps = this.stepViews(value, candidateId, candidate.id, adoption);
    return { candidateId, draftId: candidate.id, parentDraftId: value.parentDraftId, requestId: value.createdByRequestId, question: value.question, goal: value.goal, userContext: value.userContext, design: value.design, briefBasis: value.briefBasis, createdAt: candidate.createdAt, origin: value.originRunId && value.originAgentCandidateId ? { runId: value.originRunId, agentCandidateId: value.originAgentCandidateId } : null, adoption, pendingReview, steps, staleReasons: steps.flatMap((step) => step.status === "stale" ? step.reasons : []) };
  }
  list() {
    const snapshots = this.snapshots(), latest = new Map<string, StoredRecord<DesignSnapshot>>();
    for (const record of snapshots) {
      const id = record.value.candidateId ?? record.candidate.id;
      latest.set(id, record);
    }
    return { designs: [...latest.values()].map((record) => this.view(record)) };
  }
  read(input: unknown) {
    const v = kernelRecord(input, ["candidateId", "draftId"]); agentId(v.candidateId);
    const candidates = this.snapshots().filter((row) => (row.value.candidateId ?? row.candidate.id) === v.candidateId);
    if (v.draftId !== undefined) { agentId(v.draftId); const found = candidates.find((row) => row.candidate.id === v.draftId); if (!found) agentFail("relation_mismatch"); return this.view(found); }
    const found = candidates.at(-1); if (!found) agentFail("relation_mismatch"); return this.view(found);
  }
  private async writeSnapshot(input: Omit<DesignSnapshot, "format" | "schemaVersion" | "projectId" | "sourceRefs">) {
    const body = snapshotBody(input.candidateId, input.parentDraftId, input.createdByRequestId, input.question, input.goal, input.userContext, input.design, input.briefBasis, input.originRunId, input.originAgentCandidateId, this.projectId);
    const validated = parseSnapshot(body, this.projectId), checked = validateCandidateSources(this.materials, this.projectId, validated.design);
    const parentIds = sortedUnique([...(input.parentDraftId ? [input.parentDraftId] : []), ...checked.candidateIds], (id) => id);
    const candidate = await this.materials.intake({ requestId: `designs:${input.createdByRequestId}`, name: "research-design.json", mode: "text", text: JSON.stringify(validated), derivedFromCandidateIds: parentIds });
    const persisted = this.readSnapshotById(candidate.id);
    return this.view(persisted);
  }
  private readSnapshotById(id: string) {
    const candidate = this.materials.candidate(id), row = this.db.get<{ request_id: string }>("SELECT request_id FROM research_material_candidates WHERE project_id=? AND candidate_id=?", this.projectId, id);
    if (!row?.request_id.startsWith("designs:")) agentFail("invalid_record");
    const parsed: unknown = JSON.parse(this.materials.blob(candidate.material.parsed.digest, candidate.material.parsed.bytes).toString("utf8"));
    return { candidate, value: parseSnapshot(parsed, this.projectId) };
  }
  async create(input: unknown) {
    const v = kernelRecord(input, ["requestId", "question", "goal", "userContext", "selectedSources", "design"]);
    kernelText(v.requestId, 128); kernelText(v.question, 8192); kernelText(v.goal, 8192); kernelText(v.userContext, 16384, true);
    if (!v.question.trim() || !v.goal.trim() || !Array.isArray(v.selectedSources)) agentFail("invalid_record");
    const refs = v.selectedSources.map(parseMaterialSourceRef), design = parseResearchDesignCandidate({ ...(v.design as object), sourceRefs: refs });
    const briefBasis = currentBrief(this.db, this.projectId);
    return this.writeSnapshot({ candidateId: null, parentDraftId: null, createdByRequestId: v.requestId, question: v.question, goal: v.goal, userContext: v.userContext, design, briefBasis, originRunId: null, originAgentCandidateId: null });
  }
  async save(input: unknown) {
    const v = kernelRecord(input, ["candidateId", "draftId", "requestId", "question", "goal", "userContext", "selectedSources", "design"]);
    agentId(v.candidateId); agentId(v.draftId); kernelText(v.requestId, 128); kernelText(v.question, 8192); kernelText(v.goal, 8192); kernelText(v.userContext, 16384, true);
    this.read({ candidateId: v.candidateId, draftId: v.draftId });
    if (!Array.isArray(v.selectedSources)) agentFail("invalid_record");
    const refs = v.selectedSources.map(parseMaterialSourceRef), design = parseResearchDesignCandidate({ ...(v.design as object), sourceRefs: refs });
    const parent = this.readSnapshotById(v.draftId);
    return this.writeSnapshot({ candidateId: v.candidateId, parentDraftId: v.draftId, createdByRequestId: v.requestId, question: v.question, goal: v.goal, userContext: v.userContext, design, briefBasis: parent.value.briefBasis, originRunId: parent.value.originRunId, originAgentCandidateId: parent.value.originAgentCandidateId });
  }
  draftInput(input: unknown) {
    const v = kernelRecord(input, ["question", "goal", "userContext", "selectedSources", "outbound"]);
    kernelText(v.question, 8192); kernelText(v.goal, 8192); kernelText(v.userContext, 16384, true);
    if (v.outbound !== true) agentFail("outbound_permission_denied");
    if (!v.question.trim() || !v.goal.trim() || !Array.isArray(v.selectedSources) || v.selectedSources.length > 64) agentFail("invalid_record");
    const refs = v.selectedSources.map((raw: unknown) => exactSource(this.materials, this.projectId, raw).ref);
    const basis = currentBrief(this.db, this.projectId), config: DesignDraftConfig = parseDesignDraftConfig({ question: v.question, goal: v.goal, briefVersionId: basis.versionId, briefContext: basis.version, selectedSources: refs, userContext: v.userContext });
    const materials = this.materialScopes(refs, true), requestId = `design-draft:${randomUUID().replaceAll("-", "")}`;
    const workflow = parseWorkflowInput({ schemaVersion: "1.0.0", kind: "design_draft", revision: 1, config });
    return { requestId, goal: `Propose an editable research design candidate for: ${config.question}`, workflow, materials, sources: refs, outboundContext: { purpose: "research_design_candidate", question: config.question, goal: config.goal, briefVersionId: config.briefVersionId, selectedSources: refs, userContext: config.userContext } };
  }
  private materialScopes(refs: readonly MaterialSourceRef[], outbound: boolean): AgentMaterialScope[] {
    const groups = new Map<string, AgentMaterialScope>();
    for (const ref of refs) {
      const key = `${ref.artifactId}:${ref.revisionId}`, prior = groups.get(key);
      if (prior && (prior.contentHash !== ref.digest || prior.permissionVersion !== ref.permissionVersion)) agentFail("relation_mismatch");
      if (prior) { if (!prior.fragmentIds.includes(ref.fragmentId)) prior.fragmentIds.push(ref.fragmentId); }
      else groups.set(key, { artifactId: ref.artifactId, revisionId: ref.revisionId, fragmentIds: [ref.fragmentId], contentHash: ref.digest, permissionVersion: ref.permissionVersion, outbound });
    }
    return [...groups.values()];
  }
  async saveCandidate(input: unknown) {
    const v = kernelRecord(input, ["runId", "agentCandidateId", "requestId", "candidateId", "draftId"]);
    agentId(v.runId); agentId(v.agentCandidateId); kernelText(v.requestId, 128);
    const run = this.runs.read(v.runId);
    if (run.status !== "completed" || run.forgotten || run.scope.workflow?.kind !== "design_draft") agentFail("illegal_transition");
    const candidateRecord = this.runs.repository.record(run.id, "candidate", v.agentCandidateId);
    if (candidateRecord?.payload.status !== "indexed") agentFail("source_missing");
    if (Boolean(v.candidateId) !== Boolean(v.draftId)) agentFail("invalid_record");
    const base = v.candidateId !== undefined && v.draftId !== undefined ? this.read({ candidateId: v.candidateId, draftId: v.draftId }) : null;
    const existing = this.snapshots().filter((row) => row.value.originRunId === run.id && row.value.originAgentCandidateId === String(v.agentCandidateId) && row.value.candidateId === (base?.candidateId ?? null));
    if (existing.length) {
      const latest = existing.at(-1) ?? agentFail("invalid_record");
      return this.read({ candidateId: latest.value.candidateId ?? latest.candidate.id });
    }
    const payload = parseDesignDraftPayload(JSON.parse(this.runs.candidateText(run.id, v.agentCandidateId)));
    if (payload.workflowRevision !== run.scope.workflow.revision) agentFail("direction_stale");
    const config = parseDesignDraftConfig(run.scope.workflow.config);
    if (!run.grantRevision || kernelHash(this.runs.repository.grant(run.id, run.grantRevision).scope) !== kernelHash(run.scope)) agentFail("authority_required");
    const sources = (candidateRecord.payload.sources as unknown[] | undefined)?.map(parseMaterialSourceRef) ?? [];
    const pages = this.persistedReadPages(run.id, run.runEpoch, run.goalRevision, run.grantRevision, config.selectedSources);
    const readKeys = assertDesignDraftCitationPages(payload, pages);
    assertDesignDraftSources(payload, readKeys, config.selectedSources);
    if (sources.some((source) => !config.selectedSources.some((ref) => researchDesignSourceKey(source) === researchDesignSourceKey(ref)) || !readKeys.includes(researchDesignSourceKey(source)))) agentFail("source_missing");
    const design = parseResearchDesignCandidate({ ...payload.candidate, sourceRefs: sources });
    if (design.researchQuestion.normalize("NFC").trim() !== config.question.normalize("NFC").trim()) agentFail("direction_stale");
    const parent = base ? this.readSnapshotById(base.draftId) : null;
    return this.writeSnapshot({ candidateId: base?.candidateId ?? null, parentDraftId: base?.draftId ?? null, createdByRequestId: v.requestId, question: config.question, goal: config.goal, userContext: config.userContext, design, briefBasis: parent?.value.briefBasis ?? currentBrief(this.db, this.projectId), originRunId: run.id, originAgentCandidateId: v.agentCandidateId });
  }
  private persistedReadPages(runId: string, runEpoch: number, goalRevision: number, grantRevision: number, selected: readonly MaterialSourceRef[]) {
    const selectedByKey = new Map(selected.map((ref) => [researchDesignSourceKey(ref), ref])), pages: { sourceKey: string; offset: number; text: string }[] = [];
    for (const attempt of this.runs.repository.records(runId, "attempt")) {
      if (attempt.actorKind !== "runtime" || attempt.projectId !== this.projectId || attempt.runId !== runId || attempt.runEpoch !== runEpoch || attempt.goalRevision !== goalRevision || attempt.grantRevision !== grantRevision || attempt.payload.type !== "tool" || !["settled", "response_received"].includes(String(attempt.payload.state))) continue;
      try {
        const call = kernelRecord(attempt.payload.input, ["name", "arguments"]);
        if (call.name !== "read_source") continue;
        const args = kernelRecord(call.arguments, ["artifactId", "revisionId", "fragmentId", "offset", "limit"]), key = `${String(args.artifactId)}:${String(args.revisionId)}:${String(args.fragmentId)}`, ref = selectedByKey.get(key);
        if (!ref || !Array.isArray(attempt.payload.sources) || attempt.payload.sources.length !== 1 || kernelHash(attempt.payload.sources[0]) !== kernelHash(ref)) continue;
        const offset = Number(args.offset), limit = Number(args.limit), result = kernelRecord(attempt.payload.result, ["text", "sources", "sourceKey", "progressKey"]), page = kernelRecord(JSON.parse(String(result.text)), ["text", "sourceRef", "offset", "nextOffset", "totalCharacters", "outbound", "sourceKey"]), actual = exactSource(this.materials, this.projectId, ref), end = Math.min(actual.text.length, offset + limit);
        if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 6000 || result.sourceKey !== key || page.sourceKey !== key || page.offset !== offset || page.totalCharacters !== actual.text.length || String(page.text) !== actual.text.slice(offset, end) || page.nextOffset !== (end < actual.text.length ? end : null) || page.outbound !== true || kernelHash(page.sourceRef) !== kernelHash(ref) || !Array.isArray(result.sources) || result.sources.length !== 1 || kernelHash(result.sources[0]) !== kernelHash(ref)) continue;
        pages.push({ sourceKey: key, offset, text: String(page.text) });
      } catch { /* malformed or unrelated records do not establish a read */ }
    }
    return pages;
  }
  async recordAdoption(input: unknown) {
    const v = kernelRecord(input, ["candidateId", "draftId", "receiptId"]);
    agentId(v.candidateId); agentId(v.draftId); agentId(v.receiptId);
    const draft = this.readSnapshotById(v.draftId);
    if ((draft.value.candidateId ?? draft.candidate.id) !== v.candidateId) agentFail("relation_mismatch");
    const row = this.db.get<{ data: string }>("SELECT data FROM research_transition_receipts WHERE project_id=? AND receipt_id=?", this.projectId, v.receiptId);
    if (!row) agentFail("receipt_missing");
    const receipt = parseKernelReceipt(JSON.parse(row.data));
    const proposal = this.proposals().find((item) => item.candidateId === v.candidateId && item.draftId === v.draftId && item.reviewId === receipt.reviewId);
    if (!proposal) agentFail("receipt_mismatch");
    const review = storedReview(this.db, this.projectId, proposal.reviewId), suggestion = review ? JSON.parse(review.suggestion) as Record<string, unknown> : null;
    if (review?.status !== "committed" || review.terminalOutcome?.receiptId !== receipt.id || !proposalMatchesReview(proposal,review) || suggestion?.kind !== "research_design_adoption" || suggestion.candidateId !== proposal.candidateId || suggestion.draftId !== proposal.draftId || suggestion.designDigest !== proposal.designDigest || suggestion.payloadHash !== proposal.payloadHash || suggestion.action !== proposal.action || receipt.projectId !== this.projectId || receipt.id !== v.receiptId || receipt.reviewId !== proposal.reviewId || receipt.previewHash !== proposal.effectPreviewHash || !["patch_brief", "formal_direction_change"].includes(receipt.effectKind) || !receipt.resultingObjects.some((object) => object.kind === "brief")) agentFail("receipt_mismatch");
    const version = proposal.preparedBriefVersion, action = proposal.action;
    if (!receipt.resultingObjects.some((object) => object.kind === "brief" && object.id === proposal.preparedBriefId && object.version === proposal.preparedBriefObjectVersion)) agentFail("receipt_mismatch");
    const adoption: AdoptionReceipt = { format: ADOPTION_FORMAT, schemaVersion: "1.0.0", projectId: this.projectId, candidateId: v.candidateId, draftId: v.draftId, designDigest: designDigest(draft.value), reviewId: proposal.reviewId, receiptId: v.receiptId, action, briefId: proposal.preparedBriefId, briefObjectVersion: proposal.preparedBriefObjectVersion, briefObject: proposal.preparedBriefObject, briefVersionId: version.id, briefDigest: kernelHash(version), briefVersion: version, createdAt: receipt.createdAt };
    const requestId = `designs:adoption:${v.receiptId}`;
    const old = this.materials.byRequest(requestId);
    if (old) {
      const previous = parseAdoption(JSON.parse(this.materials.blob(old.material.parsed.digest, old.material.parsed.bytes).toString("utf8")), this.projectId);
      if (kernelHash(previous) !== kernelHash(adoption)) agentFail("idempotency_conflict");
      return this.read({ candidateId: v.candidateId, draftId: v.draftId });
    }
    await this.materials.intake({ requestId, name: "research-design-adoption.json", mode: "text", text: JSON.stringify(adoption), derivedFromCandidateIds: [draft.candidate.id] });
    return this.read({ candidateId: v.candidateId, draftId: v.draftId });
  }
  async recordProposal(input: unknown) {
    const proposal = parseProposal(input, this.projectId), draft = this.readSnapshotById(proposal.draftId);
    if ((draft.value.candidateId ?? draft.candidate.id) !== proposal.candidateId || designDigest(draft.value) !== proposal.designDigest) agentFail("relation_mismatch");
    const requestId = `designs:adoption-proposal:${proposal.requestId}`;
    const old = this.materials.byRequest(requestId);
    if (old) {
      const previous = parseProposal(JSON.parse(this.materials.blob(old.material.parsed.digest, old.material.parsed.bytes).toString("utf8")), this.projectId);
      if (kernelHash(previous) !== kernelHash(proposal)) agentFail("idempotency_conflict");
      return proposal;
    }
    await this.materials.intake({ requestId, name: "research-design-review-link.json", mode: "text", text: JSON.stringify(proposal), derivedFromCandidateIds: [draft.candidate.id] });
    return proposal;
  }
  draft(input: unknown) { return this.readSnapshotById(String(input)); }
  adoptionPayload(input: unknown) {
    const request = kernelRecord(input, ["candidateId", "draftId", "reason"]);
    const reason = request.reason === undefined ? "Adopt this research design through user Review." : request.reason;
    kernelText(reason, 8192);
    if (!reason.trim()) agentFail("invalid_record");
    const draft = this.read({ candidateId: request.candidateId, draftId: request.draftId }), design = draft.design, current = currentBrief(this.db, this.projectId), brief = current.version;
    if (draft.briefBasis.versionId !== current.versionId) agentFail("direction_stale");
    const summary = [
      `研究对象：${design.researchObject}`,
      `分析单位：${design.analysisUnit}`,
      `拟检验主张：${design.proposedClaim}`,
      `方法：${design.method.name}。${design.method.rationale}`,
      `成立条件：${design.method.conditions.join("；") || "未补充"}`,
      `预期产物：${design.expectedProducts.join("；")}`,
    ].join("\n");
    const nonGoals = sortedUnique([...(brief?.explicitNonGoals ?? []), ...design.nonGoals], (x) => x.trim());
    const unknowns = sortedUnique([...(brief?.progressive?.knownUnknowns ?? []).map((item) => item.statement), ...design.unknowns, ...design.materials.missing.map((item) => `待补材料：${item}`)], (x) => x.trim());
    const newFixed = [`研究对象和分析单位：${design.researchObject}；${design.analysisUnit}`, `研究方法：${design.method.name}。${design.method.rationale}`];
    const fixedDecisions = [...(brief?.fixedDecisions ?? []), ...newFixed.filter((statement) => !(brief?.fixedDecisions ?? []).some((row) => row.statement === statement)).map((statement) => ({ id: "", statement, scope: { target: { kind: "project_path", relativePath: "." }, operations: ["add", "rewrite"] } }))];
    const expectedDeltas = [...(brief?.expectedDeltas ?? []), ...design.expectedProducts.filter((statement) => !(brief?.expectedDeltas ?? []).some((row) => row.statement === statement)).map((statement) => ({ id: "", statement, scope: { target: { kind: "project_path", relativePath: "." }, operations: ["add"] } }))];
    const evidenceText = [`支持条件：${design.evidenceTests.supports.join("；")}`, `反驳条件：${design.evidenceTests.contradicts.join("；")}`, `限制条件：${design.evidenceTests.limits.join("；")}`, ...(design.risks.length ? [`风险：${design.risks.join("；")}`] : [])].join("\n");
    const alreadyCovered = (brief?.evidenceBoundaries ?? []).some((row) => row.statement === evidenceText);
    const evidenceBoundaries = [...(brief?.evidenceBoundaries ?? []), ...(alreadyCovered ? [] : [{ id: "", statement: evidenceText, scope: { target: { kind: "project_path", relativePath: "." }, operations: ["add", "rewrite"] }, forbiddenInferenceKinds: [] }])];
    const currentTask = `${summary}\n\n当前任务：${draft.goal}`;
    if (currentTask.length > 8192) agentFail("output_limit_exceeded");
    const progressiveBase = brief?.progressive;
    const fields = { projectQuestion: design.researchQuestion, currentStage: brief?.currentStage ?? "", currentTask, targetArtifacts: brief?.targetArtifacts ?? [], fixedDecisions, allowedChanges: brief?.allowedChanges ?? [], forbiddenChanges: brief?.forbiddenChanges ?? [], expectedDeltas, evidenceBoundaries, explicitNonGoals: nonGoals };
    const status = (value: unknown) => Array.isArray(value) ? value.length ? { status: "provided" as const } : { status: "not_provided" as const } : typeof value === "string" && value.trim() ? { status: "provided" as const } : { status: "not_provided" as const };
    const retained = (key: keyof NonNullable<ResearchBriefVersion["progressive"]>["sections"], value: unknown, changed: boolean) => changed ? status(value) : progressiveBase?.sections[key] ?? status(value);
    const progressive = {
      schemaVersion: "2.0.0" as const,
      sections: { ...(progressiveBase?.sections ?? {}), projectQuestion: { status: "provided" as const }, currentTask: { status: "provided" as const }, currentStage: retained("currentStage", fields.currentStage, false), targetArtifacts: retained("targetArtifacts", fields.targetArtifacts, false), fixedDecisions: retained("fixedDecisions", fields.fixedDecisions, fixedDecisions.length !== (brief?.fixedDecisions.length ?? 0)), allowedChanges: retained("allowedChanges", fields.allowedChanges, false), forbiddenChanges: retained("forbiddenChanges", fields.forbiddenChanges, false), expectedDeltas: retained("expectedDeltas", fields.expectedDeltas, expectedDeltas.length !== (brief?.expectedDeltas.length ?? 0)), evidenceBoundaries: retained("evidenceBoundaries", fields.evidenceBoundaries, !alreadyCovered), explicitNonGoals: retained("explicitNonGoals", fields.explicitNonGoals, design.nonGoals.some((item) => !(brief?.explicitNonGoals ?? []).includes(item))), acceptedDecisions: progressiveBase?.sections.acceptedDecisions ?? { status: "not_provided" as const }, knownUnknowns: unknowns.length ? { status: "provided" as const } : progressiveBase?.sections.knownUnknowns ?? { status: "not_provided" as const }, evidenceThresholds: progressiveBase?.sections.evidenceThresholds ?? { status: "not_provided" as const } },
      acceptedDecisions: progressiveBase?.acceptedDecisions ?? [],
      knownUnknowns: [...(progressiveBase?.knownUnknowns ?? []), ...unknowns.filter((statement) => !(progressiveBase?.knownUnknowns ?? []).some((item) => item.statement === statement)).map((statement) => ({ statement, importance: "material" as const, relatedObjectRefs: [] }))],
      evidenceThresholds: progressiveBase?.evidenceThresholds ?? [],
      ...(progressiveBase?.objectReferences ? { objectReferences: progressiveBase.objectReferences } : {}),
    };
    if (fixedDecisions.length > 32 || expectedDeltas.length > 32 || evidenceBoundaries.length > 32 || nonGoals.length > 64 || unknowns.length > 64) agentFail("output_limit_exceeded");
    if (!brief) return parseCanonicalEffect({ kind: "patch_brief", mode: "initialize", fields: { ...fields, progressive }, reason }) as Extract<ReturnType<typeof parseCanonicalEffect>, { kind: "patch_brief" }>;
    const changes = { currentTask, fixedDecisions, expectedDeltas, evidenceBoundaries, explicitNonGoals: nonGoals, ...(progressiveBase ? { progressive } : {}) };
    const briefEntity = projectBrief(readKernelSnapshot(this.db, this.projectId)).brief;
    if (!briefEntity) agentFail("relation_mismatch");
    const payload = brief.projectQuestion.trim() !== design.researchQuestion.trim()
      ? { kind: "formal_direction_change", targetId: briefEntity.id, expectedVersion: Number(briefEntity.version), baseVersionId: brief.id, newQuestion: design.researchQuestion, impactSummary: `Adopt design ${draft.candidateId} / ${draft.draftId}; update the formal research question and linked design fields in the same Review.`, changes, reason }
      : { kind: "patch_brief", mode: "patch", targetId: briefEntity.id, expectedVersion: Number(briefEntity.version), baseVersionId: brief.id, changes, reason };
    try { return parseCanonicalEffect(payload); } catch (error) { if (error instanceof KernelFault) throw error; agentFail("invalid_record"); }
  }
  adoptionPreview(input: unknown) {
    const request = kernelRecord(input, ["candidateId", "draftId", "reason"]), draft = this.read({ candidateId: request.candidateId, draftId: request.draftId }), payload = this.adoptionPayload(input), current = currentBrief(this.db, this.projectId).version;
    const action = payload.kind === "formal_direction_change" ? "formal_direction_change" : payload.kind === "patch_brief" && payload.mode === "initialize" ? "initialize_brief" : "patch_brief";
    const fields = payload.kind === "patch_brief" ? payload.mode === "initialize" ? payload.fields : { ...current, ...payload.changes } : payload.kind === "formal_direction_change" ? { ...current, ...payload.changes, projectQuestion: payload.newQuestion } : agentFail("invalid_record");
    return { action, payload, payloadHash: kernelHash(payload), baseBriefVersionId: current?.id ?? null, before: current, after: fields, candidateId: draft.candidateId, draftId: draft.draftId };
  }
  proposalFor(input: unknown) {
    const draft = this.read(input), digest = designDigest(this.readSnapshotById(draft.draftId).value);
    const pending = this.proposals().find((proposal) => proposal.candidateId === draft.candidateId && proposal.draftId === draft.draftId && proposal.reviewId === (input as { reviewId?: string }).reviewId);
    return { draft, digest, pending: pending ?? null };
  }
  readiness(input: unknown) { return this.read(input); }
  stepPrefill(input: unknown) {
    const v = kernelRecord(input, ["candidateId", "draftId", "stepId", "generation"]); agentId(v.candidateId); agentId(v.draftId); agentId(v.stepId);
    const generation = v.generation === undefined ? 1 : v.generation; agentInt(generation, 1_000_000); if (generation < 1) agentFail("invalid_record");
    const view = this.read({ candidateId: v.candidateId, draftId: v.draftId }), adoption = view.adoption;
    if (!adoption) agentFail("authority_required");
    const stepView = view.steps.find((item) => item.step.id === v.stepId) ?? agentFail("relation_mismatch");
    if (stepView.status !== "ready") agentFail(stepView.status === "stale" ? "direction_stale" : "permission_denied");
    const refs = view.design.sourceRefs.filter((ref) => stepView.step.sourceKeys.includes(researchDesignSourceKey(ref)));
    if (!refs.length && stepView.step.workflowKind !== "screening") agentFail("source_missing");
    const requestId = `design-step:${view.candidateId}:${view.draftId}:${stepView.step.id}:${generation}`;
    const origin: AgentDesignOrigin = parseAgentDesignOrigin({ schemaVersion: "1.0.0", candidateId: view.candidateId, draftId: view.draftId, candidateDigest: designDigest(this.readSnapshotById(view.draftId).value), adoptionReceiptId: adoption.receiptId, briefVersionId: adoption.briefVersionId, briefDigest: adoption.briefDigest, stepId: stepView.step.id, stepDigest: kernelHash(stepView.step), requestId });
    let config: Record<string, unknown>;
    const step = stepView.step;
    if (step.workflowKind === "evidence_matrix") config = { question: view.design.researchQuestion, extractionGoal: `${step.purpose}\n\n${view.design.proposedClaim}`, materials: sortedUnique(refs.map((ref) => ({ artifactId: ref.artifactId, revisionId: ref.revisionId, providedScope: "unknown" })), (item) => `${item.artifactId}:${item.revisionId}`), screeningRunId: null, confirmed: false };
    else if (step.workflowKind === "screening" && step.workflowConfig) config = structuredClone(step.workflowConfig);
    else if (step.workflowKind === "analysis" && step.workflowConfig) config = structuredClone(step.workflowConfig);
    else if (step.workflowKind === "claim_check" && step.workflowConfig) config = structuredClone(step.workflowConfig);
    else if (step.workflowKind && step.workflowConfig) config = structuredClone(step.workflowConfig);
    else agentFail("source_missing");
    const workflowConfig = structuredClone(config), validationConfig = structuredClone(config);
    if (step.workflowKind === "screening" && validationConfig.rules && typeof validationConfig.rules === "object") (validationConfig.rules as Record<string, unknown>).confirmed = true;
    if ("confirmed" in validationConfig) validationConfig.confirmed = true;
    const validatedWorkflow = parseWorkflowInput({ schemaVersion: "1.0.0", kind: step.workflowKind, revision: 1, config: validationConfig });
    const workflow = { ...validatedWorkflow, config: workflowConfig } as WorkflowInput;
    // Results writing reads the verified statistical projection, not the raw source material.
    const materials = step.workflowKind === "results_draft" ? [] : this.materialScopes(refs, false), goal = `${step.purpose}\n\nResearch question: ${view.design.researchQuestion}\nProposed claim: ${view.design.proposedClaim}\nExpected products: ${step.outputs.join("; ")}`;
    const context = { schemaVersion: "1.0.0" as const, memories: [], constraints: [{ kind: "brief" as const, id: adoption.briefId, version: adoption.briefObjectVersion, contentHash: kernelHash(adoption.briefObject), outbound: false }], retention: "candidates_only" as const, compression: "deterministic" as const, maxBytes: 65536 };
    return { requestId, origin, prefill: { goal, workflow, materials, context, sources: refs, expectedProducts: step.outputs, outboundContext: { purpose: "research_design_step", candidateId: view.candidateId, draftId: view.draftId, adoptionReceiptId: adoption.receiptId, briefVersionId: adoption.briefVersionId, briefDigest: adoption.briefDigest, stepId: step.id, stepDigest: kernelHash(step), sourceRefs: refs, constraints: [adoption.briefVersion] } } };
  }
  linkRun(input: unknown) {
    const v = kernelRecord(input, ["candidateId", "draftId", "stepId", "requestId", "runId"]); agentId(v.candidateId); agentId(v.draftId); agentId(v.stepId); agentId(v.requestId); agentId(v.runId);
    const view = this.read({ candidateId: v.candidateId, draftId: v.draftId }), run = this.runs.read(v.runId), origin = parseAgentDesignOrigin(run.scope.designOrigin);
    if (origin.candidateId !== v.candidateId || origin.draftId !== v.draftId || origin.stepId !== v.stepId || origin.requestId !== v.requestId || run.requestId !== v.requestId) agentFail("relation_mismatch");
    return { design: view, runId: run.id, status: runStatus(run.status) };
  }
}

/** Synchronous create-boundary check; the approved run cannot silently switch designs. */
export function verifyDesignOrigin(db: StorageDatabase, projectId: string, requestId: string, goal: string, scopeInput: unknown) {
  const scope = parseAgentScope(scopeInput);
  if (!scope.designOrigin) return;
  const origin = parseAgentDesignOrigin(scope.designOrigin);
  if (requestId !== origin.requestId) agentFail("relation_mismatch");
  const designs = new KernelDesigns(db, projectId), view = designs.read({ candidateId: origin.candidateId, draftId: origin.draftId });
  if (view.adoption?.receiptId !== origin.adoptionReceiptId || view.adoption.briefVersionId !== origin.briefVersionId || view.adoption.briefDigest !== origin.briefDigest || designDigest(designs.draft(view.draftId).value) !== origin.candidateDigest) agentFail("direction_stale");
  const stepView = view.steps.find((item) => item.step.id === origin.stepId) ?? agentFail("relation_mismatch");
  if (kernelHash(stepView.step) !== origin.stepDigest || stepView.status !== "ready") agentFail(stepView.status === "stale" ? "direction_stale" : "permission_denied");
  const prepared = designs.stepPrefill({ candidateId: origin.candidateId, draftId: origin.draftId, stepId: origin.stepId, generation: Number(requestId.split(":").at(-1)) });
  const actualWorkflow = structuredClone(scope.workflow ?? agentFail("invalid_record"));
  if (actualWorkflow.kind === "screening" && actualWorkflow.config.rules && typeof actualWorkflow.config.rules === "object") (actualWorkflow.config.rules as Record<string, unknown>).confirmed = false;
  if ("confirmed" in actualWorkflow.config) actualWorkflow.config.confirmed = false;
  const actualMaterials = scope.materials.map((item) => ({ ...item, outbound: false }));
  const actualContext = scope.context ? { ...scope.context, constraints: scope.context.constraints.map((item) => ({ ...item, outbound: false })) } : null;
  if (kernelHash(prepared.origin) !== kernelHash(origin) || kernelHash(prepared.prefill.workflow) !== kernelHash(actualWorkflow) || kernelHash(prepared.prefill.materials) !== kernelHash(actualMaterials) || kernelHash(prepared.prefill.context) !== kernelHash(actualContext) || goal !== prepared.prefill.goal) agentFail("direction_stale");
}
