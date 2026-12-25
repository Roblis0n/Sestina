import {
  agentFail, kernelHash, kernelId, manuscriptObjectNumbering, manuscriptObjectReferencePattern, parseKernelReceipt,
  type ManuscriptBlock, type ManuscriptDocument, type OpinionAuthorAssociation, type ResultsSourceRef,
} from "@sestina/research";
import { compareAnalysisTableJoinResults } from "./kernel-analysis-table-join-comparison.js";
import { KernelOpinions } from "./kernel-opinions.js";
import { frozenUnits, unitCaption } from "./kernel-opinion-units.js";
import type { KernelManuscripts, ManuscriptAdoption, ManuscriptReadResult } from "./kernel-manuscripts.js";
import { withMaterialVerificationMemo } from "./kernel-materials.js";
import { manuscriptSentenceRanges } from "./kernel-manuscript-results-review.js";
import { manuscriptEditAllowed } from "./manuscript-collation.js";
import { KernelResults } from "./kernel-results.js";

export interface ManuscriptEditVersion {
  draftId: string;
  version: number;
  title: string;
  artifactId: string | null;
  revisionId: string | null;
  receiptId: string | null;
  adoptedAt: string | null;
}
export interface ManuscriptEditReply {
  roundCandidateId: string;
  draftCandidateId: string;
  roundId: string;
  itemId: string;
  replyRevisionId: string;
  replyArtifactId: string;
  replyReceiptId: string;
  question: string;
  originalQuestion: string;
  wordSelection: string;
  disposition: string;
  dispositionReason: string;
  author: string | null;
  version: ManuscriptEditVersion;
  sentences: { id: string; responseId: string; start: number; end: number; text: string; evidenceIds: string[] }[];
}
export interface EditReplySource {
  manuscriptId: string;
  reply: ManuscriptEditReply;
  originals: Map<string, string>;
  associations: OpinionAuthorAssociation[];
}
export interface ManuscriptEditEvidence {
  id: string;
  kind: "group" | "overall" | "missing" | "figure" | "table" | "method" | "reply";
  scope: "direct" | "background";
  group: string | null;
  label: string;
  reason: string;
  oldVersion?: number;
  newVersion?: number;
  before?: { effectiveRows: number; mean: number | null };
  after?: { effectiveRows: number; mean: number | null };
  observations?: { resultRef: ResultsSourceRef; newSourceRef: ResultsSourceRef; group: { kind: "group" | "overall" | "missing"; group: string | null } };
  sourceRef?: ResultsSourceRef;
  units?: Extract<OpinionAuthorAssociation["fact"], { kind: "analysis_units" }>;
  targetBlockId?: string;
  targetRevisionId?: string;
}
export interface ManuscriptEditBlock {
  blockId: string;
  sectionId: string;
  sectionTitle: string;
  kind: string;
  text: string;
  editable: boolean;
  requiresReview: boolean;
  located: boolean;
  originalText: string | null;
  localText?: string;
  reviewReason: string | null;
  references: { token: string; label: string }[];
  evidence: ManuscriptEditEvidence[];
  caption?: string;
  altText?: string;
  explanation?: string;
  objectLabel?: string;
  figureRevisionId?: string;
  resultRevisionId?: string;
  runIds: string[];
}

export function editVersion(service: KernelManuscripts, document: ManuscriptDocument, adoption: ManuscriptAdoption | null): ManuscriptEditVersion {
  let adoptedAt: string | null = null;
  if (adoption) {
    const row = service.db.get<{ data: string }>("SELECT data FROM research_transition_receipts WHERE project_id=? AND receipt_id=?",
      service.projectId, adoption.receiptId) ?? agentFail("receipt_mismatch");
    const receipt = parseKernelReceipt(JSON.parse(row.data));
    if (receipt.reviewId !== adoption.reviewId || receipt.id !== adoption.receiptId || receipt.projectId !== service.projectId) agentFail("receipt_mismatch");
    adoptedAt = receipt.createdAt;
  }
  return { draftId: document.draftId, version: document.version, title: document.title, adoptedAt,
    artifactId: adoption?.artifactId ?? null, revisionId: adoption?.revisionId ?? null, receiptId: adoption?.receiptId ?? null };
}

export function editReplySource(service: KernelManuscripts, replyRevisionId: string, itemId: string): EditReplySource {
  return withMaterialVerificationMemo(service.db, service.projectId, "manuscript-reply:" + kernelHash([replyRevisionId, itemId]), () => {
    const artifacts = service.materials.registeredArtifacts();
    const provenance = artifacts.flatMap(artifact => artifact.revisions).find(row => row.id === replyRevisionId)?.managedMaterial?.opinions;
    if (provenance?.kind !== "replies" || !provenance.itemIds.includes(itemId)) agentFail("relation_mismatch");
    const opinions = new KernelOpinions(service.db, service.projectId);
    const candidateId = provenance.roundCandidateId;
    const choice = opinions.deliveryChoices({ candidateId }).replies.find(row => row.revisionId === replyRevisionId &&
      row.draftCandidateId === provenance.draftCandidateId && row.itemIds.includes(itemId)) ?? agentFail("authority_required");
    // Resolve the immutable response-specific draft, not today's disposition.
    const { round } = opinions.read({ candidateId, draftId: choice.draftCandidateId });
    const item = round.items.find(row => row.id === itemId) ?? agentFail("relation_mismatch");
    const comment = round.comments.find(row => row.id === item.commentId) ?? agentFail("relation_mismatch");
    const { manuscript } = round;
    const anchor = artifacts.find(artifact => artifact.id === manuscript.artifactId)?.revisions
      .find(row => row.id === manuscript.revisionId)?.managedMaterial?.manuscript ?? agentFail("relation_mismatch");
    const { manuscriptId, draftId } = anchor;
    kernelId(manuscriptId, "rman_");
    const original = service.read({ manuscriptId, draftId });
    if (original.adoption?.revisionId !== manuscript.revisionId || original.adoption.artifactId !== manuscript.artifactId ||
        (manuscript.structured && (manuscript.structured.manuscriptId !== manuscriptId || manuscript.structured.draftId !== draftId ||
          manuscript.structured.receiptId !== original.adoption.receiptId || manuscript.structured.documentDigest !== kernelHash(original.manuscript))))
      agentFail("manuscript_binding_changed");
    const originals = new Map<string, string>();
    function locate(sectionId: string | undefined, blockId: string | undefined) {
      if (!sectionId || !blockId) return;
      const block = original.manuscript.sections.find(section => section.id === sectionId)?.blocks.find(row => row.id === blockId);
      if (block) originals.set(block.id, block.text);
    }
    let question = item, message = comment;
    const seen = new Set<string>();
    for (;;) {
      if (seen.has(question.id)) agentFail("opinion_binding_changed");
      seen.add(question.id);
      const { target } = question;
      if (target.status !== "unlocated" && target.structured?.field === "text" &&
          target.structured.manuscriptId === manuscriptId && target.structured.artifactId === manuscript.artifactId)
        locate(target.structured.sectionId, target.structured.blockId);
      const mapping = message.docxOrigin?.mapping;
      if (mapping?.field === "text" && (mapping.status === "confirmed_candidate" || mapping.status === "requires_confirmation"))
        locate(mapping.sectionId, mapping.blockId);
      const follow = message.followUp;
      if (!follow) break;
      question = round.items.find(row => row.id === follow.originalItemId) ?? agentFail("opinion_binding_changed");
      message = round.comments.find(row => row.id === question.commentId) ?? agentFail("opinion_binding_changed");
    }
    const responses = round.responses.filter(row => row.selected && row.itemIds.includes(itemId) && row.itemIds.every(id => choice.itemIds.includes(id)));
    const bound = new Set(responses.flatMap(response => response.claimBindings.filter(link => link.kind === "author_basis").map(link => link.referenceId)));
    const associations = (round.authorAssociations ?? []).filter(row => row.itemId === itemId && bound.has(row.id));
    for (const { fact } of associations) {
      const version = "version" in fact ? fact.version : fact.after;
      if (version.manuscriptId !== manuscriptId || version.artifactId !== manuscript.artifactId) agentFail("opinion_binding_changed");
      locate(fact.sectionId, fact.blockId);
    }
    const sentences = responses.flatMap(response => manuscriptSentenceRanges(response.text).map(range => ({
      id: "msen_" + kernelHash([replyRevisionId, itemId, response.id, range]).slice(0, 32), responseId: response.id, ...range,
      evidenceIds: [...new Set(response.claimBindings.filter(link => link.start < range.end && link.end > range.start &&
        associations.some(row => row.id === link.referenceId)).map(link => link.referenceId))],
    })));
    if (!sentences.length) agentFail("opinion_binding_changed");
    const reply: ManuscriptEditReply = {
      roundCandidateId: candidateId, draftCandidateId: choice.draftCandidateId, roundId: choice.roundId, itemId,
      replyRevisionId, replyArtifactId: choice.artifactId, replyReceiptId: choice.receiptId,
      question: item.sourceSpan.text, originalQuestion: question.sourceSpan.text, author: comment.author,
      wordSelection: message.docxOrigin?.externalQuote ?? comment.docxOrigin?.externalQuote ??
        (question.target.status === "unlocated" ? "" : question.target.quote ?? ""),
      disposition: item.disposition.kind, dispositionReason: item.disposition.reason,
      version: editVersion(service, original.manuscript, original.adoption), sentences,
    };
    return { manuscriptId, reply, originals, associations };
  });
}

function comparisonRows(service: KernelManuscripts, resultRef: ResultsSourceRef, newSourceRef: ResultsSourceRef, reason: string,
  scope: "direct" | "background"): ManuscriptEditEvidence[] {
  const pair = { resultRef, newSourceRef };
  const comparison = withMaterialVerificationMemo(service.db, service.projectId, "edit-comparison:" + kernelHash(pair),
    () => compareAnalysisTableJoinResults(service.materials, pair));
  if (comparison.differences.length) agentFail("result_unproven");
  const oldVersion = comparison.old.reference.version, newVersion = comparison.next.reference.version;
  return comparison.rows.map(({ kind, group, before, after }) => {
    const observations = { ...pair, group: { kind, group } };
    const label = kind === "overall" ? "总体 / Overall" : group ?? "缺失分组 / Missing group";
    return { id: "mev_" + kernelHash(observations).slice(0, 32), kind, scope, label, reason,
      oldVersion, newVersion, before, after, group, observations };
  });
}

function replyEvidence(service: KernelManuscripts, source: EditReplySource, block: ManuscriptBlock,
  evidence: ManuscriptEditEvidence[]) {
  for (const { id, fact, reason } of source.associations) {
    if (fact.kind === "analysis_units") {
      frozenUnits(service.materials, fact);
      const direct = !fact.via && block.resultRefs.some(ref => kernelHash(ref) === kernelHash(fact.sourceRef));
      evidence.push({ id, kind: "reply", scope: direct ? "direct" : "background", group: fact.group.group,
        label: unitCaption(fact), sourceRef: fact.sourceRef, units: fact, reason });
      continue;
    }
    if (fact.kind === "manuscript_statement_review" || fact.kind === "supplementary_group_comparison" || fact.kind === "word_follow_up_overall_statistics") {
      const prior = fact.kind === "manuscript_statement_review" ? fact.review.sources.old : fact.oldSourceRef;
      const next = fact.kind === "manuscript_statement_review" ? fact.review.sources.new : fact.newSourceRef;
      const group = fact.kind === "manuscript_statement_review" ? fact.review.group :
        fact.kind === "supplementary_group_comparison" ? fact.group : { kind: "overall", group: null };
      const matching = comparisonRows(service, prior, next, reason, "background").find(row => row.kind === group.kind && row.group === group.group)
        ?? agentFail("result_unproven");
      const direct = evidence.findIndex(row => row.id === matching.id && row.scope === "direct" && block.id === fact.blockId);
      if (direct >= 0 && fact.kind === "manuscript_statement_review") {
        evidence[direct] = { ...matching, id, scope: "direct", reason: [fact.review.reason, reason].join("\n") };
      } else evidence.push({ ...matching, id });
    } else evidence.push({ id, kind: "reply", scope: "background", group: null, reason, label: "答复依据 / Reply evidence" });
  }
}

export function projectEditBlocks(service: KernelManuscripts, read: ManuscriptReadResult, reply?: EditReplySource,
  includeEvidence = true): ManuscriptEditBlock[] {
  const doc = read.manuscript;
  const numbering = manuscriptObjectNumbering(doc);
  const objects = new Map(doc.sections.flatMap(section => section.blocks.map(block => [block.id, block] as const)));
  const results = new KernelResults(service.db, service.projectId);
  return doc.sections.flatMap(section => section.blocks.map((block): ManuscriptEditBlock => {
    const statement = read.authorStatements.find(row => row.blockId === block.id);
    const reason = statement?.manuscriptReview?.reason ?? statement?.review?.reason ??
      (statement?.historicalReview?.status === "matched" ? statement.historicalReview.review.reason : statement?.source?.reason) ?? null;
    const evidence: ManuscriptEditEvidence[] = [];
    const fields = [...block.text.matchAll(manuscriptObjectReferencePattern())];
    const references = fields.map(match => ({ token: match[0], label: numbering.get(match[2] ?? "")?.label ?? "〔?〕" }));
    const located = reply?.originals.has(block.id) ?? false;
    let editable = manuscriptEditAllowed(block);
    const requiresReview = block.resultRefs.length > 0 || block.sourceRefs.length > 0 || fields.length > 0;
    if (editable && includeEvidence) {
      if (statement) {
        const prior = statement.outputs.find(output => output.role === "old")?.ref;
        const next = statement.outputs.find(output => output.role === "new")?.ref;
        if (prior && next && statement.source && statement.outputs.length === 2)
          evidence.push(...comparisonRows(service, prior, next, reason ?? "", "direct"));
        else editable = false;
      } else if (block.kind === "methods") {
        for (const saved of block.resultSources) {
          const verified = results.verifiedSource(saved.ref);
          if (kernelHash(saved) !== kernelHash(verified)) agentFail("result_unproven");
          const { method } = verified;
          if (method.id !== "descriptive-statistics" || method.version !== "2.0.0") continue;
          const dict = method.preparation.dictionary;
          evidence.push({ id: "mev_" + kernelHash(saved.ref).slice(0, 32), kind: "method", group: null,
            label: method.id + " / " + method.version, scope: "direct", sourceRef: saved.ref,
            reason: "观察单位 / Observation unit · " + (dict.observationUnit ?? "?") +
              "\n样本单位 / Sample unit · " + (dict.sampleUnit ?? "?") +
              "\n观测记录 / Records · " + String(verified.coverage.inputRows) + "\n分组 / Group · " + (method.variables.group ?? "—") });
        }
      } else if (block.resultRefs.length) editable = false;
      for (const match of fields) {
        const target = objects.get(match[2] ?? "");
        if (!target || target.kind !== match[1] || (target.kind !== "figure" && target.kind !== "table")) { editable = false; continue; }
        const id = "mev_" + kernelHash({ target: target.id, figure: target.figureRef ?? null, results: target.resultMaterialRef ?? null,
          outputs: target.resultRefs, caption: target.figureCaption ?? target.tableTitle ?? null, text: target.text }).slice(0, 32);
        if (!evidence.some(row => row.id === id)) evidence.push({ id, kind: target.kind, scope: "direct", group: null,
          label: numbering.get(target.id)?.label ?? agentFail("relation_mismatch"), reason: target.figureCaption ?? target.tableTitle ?? target.text,
          targetBlockId: target.id, ...(target.figureRef ? { targetRevisionId: target.figureRef.revisionId } :
            target.resultMaterialRef ? { targetRevisionId: target.resultMaterialRef.revisionId } : {}) });
      }
      if (located && reply) replyEvidence(service, reply, block, evidence);
      if (requiresReview && !evidence.some(row => row.scope === "direct")) editable = false;
    }
    const label = numbering.get(block.id)?.label;
    return { blockId: block.id, sectionId: section.id, sectionTitle: section.title, kind: block.kind, text: block.text, editable,
      requiresReview, located, originalText: reply?.originals.get(block.id) ?? null,
      reviewReason: reason, references, evidence, runIds: block.resultRefs.map(row => row.runId),
      ...(block.resultMaterialRef ? { resultRevisionId: block.resultMaterialRef.revisionId } : {}),
      ...(label ? { objectLabel: label } : {}),
      ...(block.tableTitle !== undefined ? { caption: block.tableTitle } : {}),
      ...(block.figureRef ? { caption: block.figureCaption, altText: block.figureAltText, explanation: block.figureAuthorExplanation,
        figureRevisionId: block.figureRef.revisionId } : {}) };
  }));
}
