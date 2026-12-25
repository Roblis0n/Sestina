import {
  agentFail, agentId, kernelHash, kernelRecord, kernelText, parseResultsSourceRef, type ResultsSourceRef,
} from "@sestina/research";
import type { ResearchDeliberationKernel } from "./kernel-application.js";
import { KernelRevisionDeliveries } from "./kernel-revision-deliveries.js";
import { KernelOpinions } from "./kernel-opinions.js";
import { adoptionReceipt } from "./kernel-observation-source.js";
import { snapshot, verifyObservationCorrectionPairs } from "./kernel-observation-reanalysis.js";
import { analysisTableJoinOverallObservationDetails } from "./kernel-analysis-table-join-comparison.js";
import { analysisUnitSummaries } from "./kernel-analysis-units.js";

export function correctionInclusion(status: "missing_value" | "duplicate" | "included") {
  switch (status) {
    case "missing_value": return "数值缺失，未计入均值 / Missing value, excluded";
    case "duplicate": return "重复记录，未计入均值 / Duplicate, excluded";
    case "included": return "已计入均值 / Included in the mean";
    default: agentFail("result_unproven");
  }
}

function answersOf(input: unknown) {
  if (!Array.isArray(input) || !input.length || input.length > 128) agentFail("invalid_record");
  return input.map(raw => {
    const { itemId, blockId, text, reason } = kernelRecord(raw, ["itemId", "blockId", "text", "reason"]);
    agentId(itemId); agentId(blockId); kernelText(text, 16384); kernelText(reason, 4096);
    if (!reason.trim() || !text.trim()) agentFail("invalid_record");
    return { itemId, blockId, text, reason };
  });
}

function workspace(k: ResearchDeliberationKernel, deliveries: KernelRevisionDeliveries, opinions: KernelOpinions,
  manuscriptId: string, historyId: string, afterRefs: ResultsSourceRef[]) {
  const { materials, manuscripts } = deliveries;
  const { history, candidateId: historyCandidate } = deliveries.historySource(manuscriptId, historyId);
  const base = history.selection;
  const artifact = materials.registeredArtifact(base.artifactId);
  const marker = artifact.revisions.find(r => r.id === artifact.activeRevisionId)?.managedMaterial?.manuscript;
  if (artifact.tombstone || marker?.manuscriptId !== manuscriptId || marker.draftId === base.draftId) agentFail("revision_baseline_changed");
  const current = manuscripts.read({ manuscriptId, draftId: marker.draftId });
  const adoption = current.adoption ?? agentFail("authority_required");
  const previous = manuscripts.read({ manuscriptId, draftId: base.draftId });
  if (previous.adoption?.revisionId !== base.revisionId || adoption.revisionId !== artifact.activeRevisionId) agentFail("receipt_mismatch");
  const figures = previous.manuscript.sections.flatMap(s => s.blocks.filter(b => b.kind === "figure" && b.resultRefs.length === 2));
  const original = figures[0] ?? agentFail("relation_mismatch");
  const beforeRefs = original.resultRefs;
  if (figures.length !== 1 || !current.manuscript.sections.some(s => s.blocks.some(b =>
    b.kind === "figure" && b.id === original.id && kernelHash(b.resultRefs) === kernelHash(afterRefs)))) agentFail("relation_mismatch");
  const { correction, after } = verifyObservationCorrectionPairs(materials, beforeRefs, afterRefs);
  if (!correction.current) agentFail("stale_revision");
  const blocks = current.manuscript.sections.flatMap(s => s.blocks.flatMap(b =>
    ["prose","methods"].includes(b.kind) && b.text.trim() && b.resultRefs.some(ref => afterRefs.some(a => kernelHash(a) === kernelHash(ref)))
      ? [{ section:s.title, blockId:b.id, text:b.text }] : []));
  const detail = analysisTableJoinOverallObservationDetails(materials, { resultRef:after.old.sourceRef, newSourceRef:after.next.sourceRef });
  const changed = detail.rows.find(r => r.observationRecord === correction.record) ?? agentFail("result_unproven");
  const facts = [correction.column + " · #" + String(correction.record) + " · " + correction.original + " → " + correction.replacement,
    ...[changed.before, changed.after].map((v,i) => "v" + String(i ? after.next.reference.version : after.old.reference.version) +
      " · " + changed.key + " · " + (v.referenceRecord === null ? "未匹配 / unmatched" : v.group ?? "缺失分组 / Missing group") +
      " · " + correctionInclusion(v.status)),
    ...afterRefs.flatMap(ref => analysisUnitSummaries(materials, ref).map(s => "v" + String(s.reference?.version) + " · " +
      (s.group.kind === "overall" ? "总体 / Overall" : s.group.group ?? "缺失 / Missing") +
      " · n=" + String(s.effectiveRows) + " · " + String(s.recordMean ?? "—")))];
  const old = base.revisionDelivery.entries.flatMap(e => {
    const selection = opinions.deliverySelection({ manuscriptId, draftId:base.draftId, artifactId:base.artifactId,
      revisionId:base.revisionId, replies:e.replies, matrix:e.matrix, reportIds:e.reportIds });
    return selection.frozenScope.items.map(item => {
      const response = item.responses[0] ?? agentFail("opinion_response_incomplete");
      if (item.responses.length !== 1) agentFail("opinion_response_scope");
      const group = e.groupObservations;
      if (group && kernelHash([group.resultRef,group.newSourceRef]) !== kernelHash(beforeRefs)) agentFail("relation_mismatch");
      return { itemId:item.itemId, question:item.original, previous:response.text,
        evidence:[...response.evidence, ...(group?.itemId === item.itemId ? ["分组观测附件 / Group observations CSV · " + historyId] : [])],
        roundCandidateId:selection.roundCandidateId, revisionId:e.replies.revisionId, matrixRevisionId:e.matrix.revisionId };
    });
  });
  const roundCandidateId = old[0]?.roundCandidateId ?? agentFail("selection_empty");
  const view = opinions.read({ candidateId:roundCandidateId });
  if (old.length !== view.round.items.length || new Set(old.map(i => i.itemId)).size !== old.length ||
      old.some(i => i.roundCandidateId !== roundCandidateId || !view.round.items.some(t => t.id === i.itemId && t.sourceSpan.text === i.question)))
    agentFail("opinion_response_scope");
  const digest = kernelHash({ historyId, beforeRefs, afterRefs, adoption, roundCandidateId });
  const requestKey = "correction:" + digest;
  const saved = materials.byRequest("opinions:" + requestKey);
  if (saved && saved.id !== view.draftId) agentFail("stale_revision");
  const answers = saved ? old.map(({ itemId }) => {
    const item = view.round.items.find(i => i.id === itemId) ?? agentFail("relation_mismatch");
    if (item.target.status !== "confirmed" || !item.target.structured) agentFail("relation_mismatch");
    const response = view.round.responses.find(r => r.selected && r.itemIds.includes(item.id)) ?? agentFail("opinion_response_incomplete");
    return { itemId, blockId:item.target.structured.blockId, reason:item.disposition.reason, text:response.text };
  }) : [];
  const adopted = (kind: "matrix"|"replies") => {
    if (!saved) return null;
    for (const a of materials.registeredArtifacts()) for (const revision of a.revisions) {
      const p = revision.managedMaterial?.opinions;
      if (!a.tombstone && p?.kind === kind && p.draftCandidateId === saved.id && p.roundCandidateId === roundCandidateId &&
          kernelHash([...p.itemIds].sort()) === kernelHash(old.map(i => i.itemId).sort())) {
        const target = { artifactId:a.id, revisionId:revision.id };
        const {receiptId} = adoptionReceipt(materials,target,"register_material");
        opinions.receiptForAdoptedRevision({...target,receiptId});
        return {...target,receiptId};
      }
    }
    return null;
  };
  const matrix = adopted("matrix"), replies = adopted("replies");
  const stage = replies ? "done" : matrix ? "replies" : saved ? "matrix" : "write";
  const pendingReviewId = stage === "matrix" || stage === "replies" ? k.hostDraftStatus("opinions",stage + ":" + requestKey)?.reviewId ?? null : null;
  const items = old.map(item => ({ ...item, correctedRevisionId: replies?.revisionId ?? null, pendingReviewId }));
  const confirmationDigest = kernelHash({ digest, draftId:view.draftId, matrix, replies, facts, blocks, items, answers });
  const related = deliveries.linkedHistory(manuscriptId);
  const matches = (v: typeof related.drafts[number] | typeof related.history[number]) =>
    v.selection.revisionId === adoption.revisionId && v.selection.revisionDelivery.correction?.historyId === historyId &&
    v.selection.revisionDelivery.entries[0]?.replies.revisionId === replies?.revisionId;
  const draft = related.drafts.find(matches);
  const deliveryDraft = draft ? { draftId:draft.draftId, manuscriptId, manuscriptDraftId:adoption.draftId } : null;
  const deliveryHistoryId = related.history.find(matches)?.historyId ?? null;
  return { projection:{version:marker.draftVersion, blocks, facts, items, confirmationDigest, answers, stage, pendingReviewId, deliveryDraft, deliveryHistoryId},
    requestKey, historyCandidate, roundCandidateId, draftId:view.draftId, beforeRefs, matrix, replies, base, adoption,
    correctionId:correction.candidateId };
}

export async function correctionReplies(k:ResearchDeliberationKernel, action:string, input:unknown, cap:unknown) {
  const v = kernelRecord(input, ["manuscriptId","historyId","afterRefs", ...(action === "reply_workspace" ? [] :
    ["confirmed","confirmationDigest", ...(action === "reply_review" ? ["answers"] : ["includeRecords","note"])])]);
  const { manuscriptId, historyId } = v;
  agentId(manuscriptId); agentId(historyId);
  if (!Array.isArray(v.afterRefs) || v.afterRefs.length !== 2) agentFail("invalid_record");
  const afterRefs = v.afterRefs.map(ref => parseResultsSourceRef(ref));
  const deliveries = new KernelRevisionDeliveries(k.database,k.projectId), opinions = new KernelOpinions(k.database,k.projectId);
  const read = () => snapshot(deliveries.materials, () => workspace(k,deliveries,opinions,manuscriptId,historyId,afterRefs));
  const context = read();
  const { projection, matrix, replies, roundCandidateId, requestKey, adoption } = context;
  if (action === "reply_workspace") return projection;
  if (v.confirmed !== true) agentFail("authority_required");
  if (projection.confirmationDigest !== v.confirmationDigest) agentFail("stale_revision");
  if (action === "delivery_draft") {
    const { note, includeRecords } = v;
    kernelText(note,16384);
    if (!note.trim() || typeof includeRecords !== "boolean" || !matrix || !replies) agentFail("invalid_record");
    return deliveries.saveDraft({ selection:{manuscriptId, draftId:adoption.draftId,artifactId:adoption.artifactId,revisionId:adoption.revisionId,
      attachments:[], revisionDelivery:{ entries:[{replies,matrix,reportIds:[]}],baseHistoryId:historyId,
        correction:{historyId,includeRecords,numberedReferences:true,beforeRefs:context.beforeRefs,afterRefs},
        tracked:{baseRevisionId:context.base.revisionId,author:"研究作者",includeChanges:true,includeEvidence:false},
        document:{name:"观测数据更正与返修",title:"原始观测更正与逐条回复",description:"数据核对、成对复算与稿件续修",
          preface:note,groupBy:"none",includeLocation:true,includeEvidence:true,includeAttachments:true,includeHistory:false,docx:true,pdf:true} } } });
  }
  const scope = projection.items.map(i=>i.itemId);
  let draftId = context.draftId;
  if (projection.stage === "write") {
    const answers = answersOf(v.answers);
    if (answers.some(a => !projection.blocks.some(b => b.blockId === a.blockId))) agentFail("relation_mismatch");
    draftId = await opinions.saveCorrectionAnswers({ roundCandidateId,draftId,manuscriptId,afterDraftId:adoption.draftId,
      refs:afterRefs,requestKey,parents:[context.historyCandidate,context.correctionId],answers }, () => {
      if (read().projection.confirmationDigest !== v.confirmationDigest) agentFail("stale_revision");
    });
  }
  const base = { requestId:requestKey,candidateId:roundCandidateId,draftId };
  if (!matrix) return k.prepareOpinionMatrix({...base,reason:"逐项确认更正稿位置和复算依据，另存本轮处置矩阵。"},cap);
  return k.prepareOpinionReplies({...base,matrix,scope,reason:"依据已采纳矩阵和两侧复算结果逐项更正历史答复。"},cap);
}
