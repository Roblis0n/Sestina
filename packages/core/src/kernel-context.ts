import {
  agentFail,
  kernelHash,
  kernelRecord,
  parseMaterialSourceRef,
  parseKernelReceipt,
  parseKernelReview,
  parseResearchBrief,
  parseResearchBriefVersion,
  parseAgentDesignOrigin,
  type AgentFence,
  type AgentRun,
  type AgentMemoryOrigin,
} from "@sestina/research";
import { readKernelSnapshot, RunRepository } from "@sestina/research-store";
import type { StorageDatabase } from "@sestina/storage";
import { projectMemory, projectMemorySource } from "./kernel-memory.js";
import { KernelMaterials } from "./kernel-materials.js";

function adoptedDesignBrief(db:StorageDatabase,projectId:string,run:AgentRun){
  if(!run.scope.designOrigin)return null;
  try{
    const origin=parseAgentDesignOrigin(run.scope.designOrigin),materials=new KernelMaterials(db,projectId),stored=materials.byRequest(`designs:adoption:${origin.adoptionReceiptId}`);
    if(stored){
      const value=kernelRecord(JSON.parse(materials.blob(stored.material.parsed.digest,stored.material.parsed.bytes).toString("utf8")),["format","schemaVersion","projectId","candidateId","draftId","designDigest","reviewId","receiptId","action","briefId","briefObjectVersion","briefObject","briefVersionId","briefDigest","briefVersion","createdAt"]);
      const exact=designBrief(value,projectId,origin);
      if(exact)return exact;
    }

    // A Review commit is canonical even if the renderer closed before it could
    // write the convenience adoption snapshot. Recover only from the immutable
    // proposal plus the exact committed Review and receipt; never from the live
    // Brief, which may already have advanced.
    const receiptRow=db.get<{data:string}>("SELECT data FROM research_transition_receipts WHERE project_id=? AND receipt_id=?",projectId,origin.adoptionReceiptId);
    if(!receiptRow)return null;
    const receipt=parseKernelReceipt(JSON.parse(receiptRow.data));
    if(receipt.projectId!==projectId||receipt.id!==origin.adoptionReceiptId||!receipt.reviewId||!receipt.previewHash||!(["patch_brief","formal_direction_change"] as readonly string[]).includes(receipt.effectKind))return null;
    const rows=db.all<{candidate_id:string}>("SELECT candidate_id FROM research_material_candidates WHERE project_id=? AND status='pending' AND request_id LIKE 'designs:adoption-proposal:%' ORDER BY rowid",projectId);
    for(const row of rows){
      try{
        const candidate=materials.candidate(row.candidate_id),proposal=kernelRecord(JSON.parse(materials.blob(candidate.material.parsed.digest,candidate.material.parsed.bytes).toString("utf8")),["format","schemaVersion","projectId","candidateId","draftId","designDigest","reviewId","action","payloadHash","effectPreviewHash","preparedBriefId","preparedBriefVersionId","preparedBriefObjectVersion","preparedBriefObject","preparedBriefVersion","requestId"]);
        if(proposal.format!=="sestina-research-design-adoption"||proposal.schemaVersion!=="1.0.0"||proposal.projectId!==projectId||proposal.candidateId!==origin.candidateId||proposal.draftId!==origin.draftId||proposal.designDigest!==origin.candidateDigest||proposal.reviewId!==receipt.reviewId||proposal.effectPreviewHash!==receipt.previewHash)continue;
        const reviewRow=db.get<{data:string}>("SELECT data FROM research_reviews WHERE project_id=? AND review_id=?",projectId,proposal.reviewId);
        if(!reviewRow)continue;
        const review=parseKernelReview(JSON.parse(reviewRow.data));
        if(review.projectId!==projectId||review.id!==proposal.reviewId||review.status!=="committed"||review.terminalOutcome?.receiptId!==receipt.id||review.effectDraft?.previewHash!==proposal.effectPreviewHash||review.effectDraft.effectKind!==receipt.effectKind||!review.effectDraft.payload||kernelHash(review.effectDraft.payload)!==proposal.payloadHash)continue;
        const suggestion=kernelRecord(JSON.parse(review.suggestion),["kind","candidateId","draftId","designDigest","payloadHash","action"]);
        if(suggestion.kind!=="research_design_adoption"||suggestion.candidateId!==proposal.candidateId||suggestion.draftId!==proposal.draftId||suggestion.designDigest!==proposal.designDigest||suggestion.payloadHash!==proposal.payloadHash||suggestion.action!==proposal.action)continue;
        const preview=review.effectDraft.preview as {objects?:unknown[]}|undefined;
        if(!preview||!Array.isArray(preview.objects))continue;
        const briefRef=receipt.resultingObjects.find((object)=>object.kind==="brief"&&object.id===proposal.preparedBriefId&&object.version===proposal.preparedBriefObjectVersion);
        if(!briefRef)continue;
        const previewBrief=preview.objects.map((item)=>kernelRecord(item,["kind","id","version","before","after"])).find((object)=>object.kind==="brief");
        if(previewBrief?.id!==briefRef.id||previewBrief.version!==briefRef.version)continue;
        const parsed=parseResearchBrief(proposal.preparedBriefObject),version=parseResearchBriefVersion(proposal.preparedBriefVersion);
        if(!parsed.ok||!version.ok||parsed.value.id!==proposal.preparedBriefId||parsed.value.version!==proposal.preparedBriefObjectVersion||parsed.value.currentVersionId!==proposal.preparedBriefVersionId||version.value.id!==proposal.preparedBriefVersionId||kernelHash(parsed.value)!==kernelHash(previewBrief.after)||kernelHash(parsed.value.versions.find((item)=>item.id===version.value.id))!==kernelHash(version.value)||kernelHash(version.value)!==origin.briefDigest||version.value.id!==origin.briefVersionId)return null;
        return {id:parsed.value.id,version:parsed.value.version,contentHash:kernelHash(parsed.value),content:parsed.value};
      }catch{/* Corrupt or unrelated proposals cannot establish a context binding. */}
    }
    return null;
  }catch{return null;}
}

function designBrief(value:Record<string,unknown>,projectId:string,origin:ReturnType<typeof parseAgentDesignOrigin>){
  if(value.format!=="sestina-research-design-adoption"||value.schemaVersion!=="1.0.0"||value.projectId!==projectId||value.candidateId!==origin.candidateId||value.draftId!==origin.draftId||value.designDigest!==origin.candidateDigest||value.receiptId!==origin.adoptionReceiptId||value.briefVersionId!==origin.briefVersionId||value.briefDigest!==origin.briefDigest)return null;
  const parsed=parseResearchBrief(value.briefObject),version=parseResearchBriefVersion(value.briefVersion);
  if(!parsed.ok||!version.ok||parsed.value.id!==value.briefId||parsed.value.version!==value.briefObjectVersion||parsed.value.currentVersionId!==origin.briefVersionId||version.value.id!==origin.briefVersionId||kernelHash(version.value)!==origin.briefDigest||kernelHash(parsed.value.versions.find((item)=>item.id===version.value.id))!==kernelHash(version.value))return null;
  return {id:parsed.value.id,version:parsed.value.version,contentHash:kernelHash(parsed.value),content:parsed.value};
}

/** A projection, never a research decision or an implicit authority grant. */
export function researchContext(
  db: StorageDatabase,
  projectId: string,
  run: AgentRun,
  at: string,
  fence?: AgentFence,
) {
  const snapshot = readKernelSnapshot(db, projectId),
    repo = new RunRepository(db, projectId),
    materials = new KernelMaterials(db, projectId);
  const included: {
    kind: "memory" | "constraint";
    id: string;
    version: number;
    content: unknown;
    authority: string;
    sources: ReturnType<typeof parseMaterialSourceRef>[];
  }[] = [];
  const excluded: { kind: string; id: string; reason: string }[] = [];
  const scope = fence?.taskId
    ? (repo.record(run.id, "task", fence.taskId)?.payload.scope as
        AgentRun["scope"] | undefined)
    : run.scope;
  if (!scope) agentFail("permission_denied");
  const independent =
    run.scope.collaboration?.mode === "independent" &&
    (!fence?.taskId ||
      Number(repo.record(run.id, "task", fence.taskId)?.payload.round ?? 1) ===
        1);
  const selected = scope.context;
  const designBrief=adoptedDesignBrief(db,projectId,run);
  for (const p of projectMemory(snapshot, at)) {
    const item = p.item,
      ref = selected?.memories.find((r) => r.id === item.id);
    if (!ref) continue;
    let reason = !p.recallEligible ? p.reason : null;
    if (item.state !== "forgotten") {
      if (ref.version !== item.version || ref.contentHash !== item.contentHash)
        reason = "memory_changed";
      if (
        !ref.outbound ||
        !p.sendEligible ||
        (scope.provider.locality === "external" &&
          item.sensitivity !== "public")
      )
        reason ??= "outbound_not_authorized";
      if (item.origin) {
        if (independent) reason ??= "independent_first_round";
        if (item.origin.goalHash !== kernelHash(run.goal))
          reason ??= "goal_changed";
        try {
          const originRun = repo.get(item.origin.runId);
          if (
            originRun.forgotten ||
            originRun.goalRevision !== item.origin.goalRevision
          )
            reason ??= "origin_direction_changed";
          for (const source of item.origin.sources) {
            const permitted = scope.materials.find(
              (m) =>
                m.artifactId === source.artifactId &&
                m.revisionId === source.revisionId &&
                m.fragmentIds.includes(source.fragmentId),
            );
            if (!permitted?.outbound) {
              reason ??= "source_not_authorized";
              continue;
            }
            // Memory origins record an entire fragment, not the exact range
            // that informed its text. A narrower excerpt grant cannot prove
            // that this memory excludes the rest of that fragment.
            if (permitted.selectedRanges && !permitted.selectedRanges.some((range) =>
              range.fragmentId === source.fragmentId && range.start === 0 && range.end === source.locator.end - source.locator.start)) {
              reason ??= "source_range_not_proven";
              continue;
            }
            const actual = materials.read({
              artifactId: source.artifactId,
              revisionId: source.revisionId,
              fragmentId: source.fragmentId,
            });
            if (kernelHash(actual.sourceRef) !== kernelHash(source))
              reason ??= "source_changed";
          }
        } catch {
          reason ??= "source_unavailable";
        }
      }
      if (!reason)
        included.push({
          kind: "memory",
          id: item.id,
          version: item.version,
          content: item.content,
          authority: "working_memory_non_authoritative",
          sources: item.origin?.sources ?? [],
        });
    }
    if (reason) excluded.push({ kind: "memory", id: item.id, reason });
  }
  for (const ref of selected?.memories ?? [])
    if (
      !snapshot.state.objects.some(
        (o) => o.kind === "memory" && o.id === ref.id,
      )
    )
      excluded.push({
        kind: "memory",
        id: ref.id,
        reason: "source_unavailable",
      });
  for (const ref of selected?.constraints ?? []) {
    if(ref.kind==="brief"&&run.scope.designOrigin){
      const exact=designBrief?.id===ref.id&&designBrief.version===ref.version&&designBrief.contentHash===ref.contentHash?designBrief:null;
      if(exact){
        if(!ref.outbound)excluded.push({kind:"constraint",id:ref.id,reason:"outbound_not_authorized"});
        else included.push({kind:"constraint",id:exact.id,version:exact.version,content:exact.content,authority:"canonical",sources:[]});
        continue;
      }
      excluded.push({kind:"constraint",id:ref.id,reason:"constraint_changed"});
      continue;
    }
    const object = snapshot.state.objects.find(
      (o) => o.kind === ref.kind && o.id === ref.id,
    );
    const reason = !object
      ? "source_unavailable"
      : !ref.outbound
        ? "outbound_not_authorized"
        : object.version !== ref.version ||
            kernelHash(object.data) !== ref.contentHash
          ? "constraint_changed"
          : null;
    if (reason) excluded.push({ kind: "constraint", id: ref.id, reason });
    else if (object)
      included.push({
        kind: "constraint",
        id: ref.id,
        version: object.version,
        content: object.data,
        authority: "canonical",
        sources: [],
      });
  }
  return {
    schemaVersion: "1.0.0" as const,
    runId: run.id,
    goalRevision: run.goalRevision,
    projectRevision: snapshot.head.revision,
    goal: run.goal,
    included,
    excluded,
    sources: included.flatMap((i) => i.sources),
    unknowns: [
      "Memory and summaries are non-authoritative; semantic agreement with sources is unverified.",
    ],
  };
}

export function memoryProposal(
  db: StorageDatabase,
  projectId: string,
  runId: string,
  candidateId: string,
  text: string,
) {
  const repo = new RunRepository(db, projectId),
    run = repo.get(runId),
    candidate =
      repo.record(runId, "candidate", candidateId) ??
      agentFail("source_missing");
  const grant = repo.grant(runId, candidate.grantRevision);
  if (grant.scope.context?.retention !== "memory_proposals")
    agentFail("memory_retention_not_authorized");
  if (
    run.forgotten ||
    candidate.goalRevision !== run.goalRevision ||
    candidate.payload.status !== "indexed"
  )
    agentFail("direction_stale");
  if (Buffer.byteLength(text) > 16384) agentFail("memory_content_too_large");
  const sources = (candidate.payload.sources as unknown[]).map(
      parseMaterialSourceRef,
    ),
    snapshot = readKernelSnapshot(db, projectId);
  if (!sources.length) agentFail("source_missing");
  const materials = new KernelMaterials(db, projectId);
  for (const s of sources) {
    const a = materials.list().artifacts.find((a) => a.id === s.artifactId);
    if (a?.activeRevisionId !== s.revisionId) agentFail("source_changed");
    if (
      kernelHash(
        materials.read({
          artifactId: s.artifactId,
          revisionId: s.revisionId,
          fragmentId: s.fragmentId,
        }).sourceRef,
      ) !== kernelHash(s)
    )
      agentFail("source_changed");
  }
  const started = repo
    .records(runId, "event")
    .find(
      (e) =>
        e.runEpoch === candidate.runEpoch && e.payload.type === "run_started",
    );
  const producerId =
    candidate.agentId ??
    (typeof started?.payload.operationId === "string"
      ? started.payload.operationId
      : null);
  if (!producerId) agentFail("memory_producer_unproven");
  const origin: AgentMemoryOrigin = {
    schemaVersion: "1.0.0",
    producer: "agent",
    producerId,
    runId,
    candidateId,
    candidateDigest: String(candidate.payload.digest),
    goalRevision: candidate.goalRevision,
    goalHash: kernelHash(run.goal),
    projectRevision: snapshot.head.revision,
    method: "model_candidate",
    sources,
  };
  const first = sources[0] ?? agentFail("source_missing");
  const object =
    snapshot.state.objects.find(
      (o) => o.kind === "revision" && o.id === first.revisionId,
    ) ?? agentFail("source_missing");
  return {
    projectStateRevision: snapshot.head.revision,
    input: {
      action: "create",
      kind: "resume_note",
      content: { text },
      source: projectMemorySource(snapshot, {
        kind: "revision",
        id: object.id,
        version: object.version,
      }),
      origin,
      retention: { policy: "until_unpinned" },
      sensitivity: "project_private",
      outboundPolicy: "never_send",
      publicReason:
        "User selected a source-linked agent candidate for governed memory; it remains non-authoritative.",
    },
  };
}
