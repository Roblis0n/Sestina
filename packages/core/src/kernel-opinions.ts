import {
  KernelFault,
  AgentFault,
  agentFail,
  agentId,
  agentInt,
  kernelHash,
  kernelRecord,
  kernelText,
  kernelBytesHash,
  parseKernelReceipt,
  parseKernelReview,
  parseManagedMaterial,
  parseResearchArtifact,
  parseMaterialSourceRef,
  parseOpinionRound,
  parseOpinionAdoptedMatrix,
  parseOpinionDecompositionOutput,
  parseOpinionReplyOutput,
  parseStoredOpinionReplyOutput,
  parseOpinionDocxCommentOrigin,
  parseResultsSourceRef,
  resultsSourceId,
  renderOpinionMatrix,
  renderOpinionReplies,
  renderManuscriptMarkdown,
  opinionCommentId,
  type AgentFence,
  type OpinionAdoptedMatrixRef,
  type OpinionComment,
  type OpinionDecompositionOutput,
  type OpinionItem,
  type OpinionFollowUpReplyRef,
  type OpinionReplyOutput,
  type OpinionResponse,
  type OpinionRevisionBinding,
  type OpinionReproductionRef,
  type OpinionRound,
  type OpinionWordThreadState,
  type OpinionStructuredLocation,
  type OpinionStructuredField,
  type OpinionStructuredManuscriptBinding,
  type OpinionDocxCommentOrigin,
  type OpinionTargetReview,
  type OpinionSourceRefreshGroup,
  type OpinionSourceRefreshMapping,
  type OpinionSourceRefreshPreview,
  type OpinionUnprocessedRange,
  type MaterialSourceRef,
  type ResultsSourceRef,
  type ResultsSelectedSource,
  type WorkflowInput,
  type ManagedOpinionProvenance,
  type ManagedOpinionStructuredTarget,
  type KernelReceipt,
  type KernelReview,
  authorAssociationId,
  authorFactId,
  parseOpinionAuthorFact,
  parseOpinionAuthorVersion,
  opinionTaskAuthorContext,
  parseOpinionAuthorBasisSuggestion,
  type AgentMaterialScope,
  type OpinionAuthorAssociation,
  type OpinionAuthorBasisSuggestion,
  type OpinionAuthorChoice,
  type OpinionAuthorFact,
  type OpinionAuthorVersionRef,
  type OpinionClaimBinding,
  type OpinionTaskAuthorBasis,
  type OpinionTaskAuthorContext,
} from "@sestina/research";
import type { StorageDatabase } from "@sestina/storage";
import { createKernelRepositories } from "@sestina/research-store";
import { KernelMaterials, MaterialFault, withMaterialVerificationScope, withMaterialVerificationMemo, type MaterialCandidate } from "./kernel-materials.js";
import { KernelRuns } from "./kernel-runs.js";
import { KernelResults, resolveResultsSource } from "./kernel-results.js";
import { applyExactUtf8Patches, assertExpressionOnly, exactUtf8Material, isExactUtf16Boundary } from "./kernel-material-revisions.js";
import { getOpinionDraftInvalidations, getOpinionInvalidations, opinionResponseBasisDigest, OPINION_RESPONSE_BASIS_STALE_REASON, rangeUnchanged } from "./opinion-version-impact.js";
import { KernelManuscripts } from "./kernel-manuscripts.js";
import { KernelReproduction } from "./kernel-reproduction.js";
import { compareAuthorManuscripts, currentAuthorExcerpts, authorFactCurrent } from "./kernel-opinion-author-links.js";
import { analysisTableJoinResultChoices, compareAnalysisTableJoinResults } from "./kernel-analysis-table-join-comparison.js";
import { KernelAuthorMatrix } from "./kernel-author-matrix.js";
import { frozenUnits, opinionUnitChoices, unitCaption } from "./kernel-opinion-units.js";
import { covers } from "./kernel-workflows.js";
import type { WordReplyDeliverySelection } from "./kernel-word-reply-selection.js";

interface OpinionSnapshot {
  format: "sestina-opinion-round-snapshot";
  schemaVersion: "1.0.0";
  projectId: string;
  roundCandidateId: string | null;
  round: OpinionRound;
  authorOperation?: { kind: "link" | "claim" | "follow_up"; inputDigest: string };
}
export interface OpinionInvalidation {
  responseId: string;
  itemIds: string[];
  reason: string;
}
export interface OpinionView {
  candidateId: string;
  roundCandidateId: string;
  draftId: string;
  previewHash: string;
  round: OpinionRound;
  invalidations: OpinionInvalidation[];
  availableMatrices: OpinionAdoptedMatrixRef[];
  availableReproductions: OpinionReproductionRef[];
  reproductionStatuses: OpinionReproductionStatus[];
  authorBasisStatuses: OpinionAuthorBasisStatus[];
  claimStatuses: { responseId: string; bindingId: string; status: OpinionAuthorBasisStatus["status"]; reasons: string[] }[];
  replySuggestions: Record<string, { runId: string; candidateId: string; suggestions: OpinionAuthorBasisSuggestion[] }>;
}
export interface OpinionAuthorBasisStatus {
  associationId: string;
  status: "current" | "historical" | "needs_review" | "unavailable";
  reasons: string[];
  sourceNewer: boolean;
}
export interface OpinionReproductionStatus {
  itemId: string;
  reportId: string;
  targetId: string;
  status: "current" | "historical" | "needs_review" | "unverifiable";
  reasons: string[];
}
export interface OpinionDeliveryIdentity { artifactId: string; revisionId: string; receiptId: string }
export interface OpinionFollowUpReply extends OpinionFollowUpReplyRef {
  draftCandidateId: string;
  adoptedAt: string;
  text: string;
  authorClaimBindings: OpinionClaimBinding[];
  authorAssociations: OpinionAuthorAssociation[];
  authorBasisIssues: { associationId: string; reason: string }[];
}
function opinionSourceFailure(error: unknown): string {
  if (error instanceof MaterialFault) return error.reasons[0] ?? error.code;
  if (error instanceof KernelFault || error instanceof AgentFault) return error.code;
  throw error;
}
export interface OpinionDeliveryReplyChoice extends OpinionDeliveryIdentity {
  roundCandidateId: string; draftCandidateId: string; roundId: string; itemIds: string[];
  matrix: OpinionDeliveryIdentity; contentDigest: string; active: boolean;
  overallObservationClaims?: { responseId: string; bindingId: string; text: string }[];
  unitsObservationClaims?: { responseId: string; bindingId: string; text: string; subjectMean: number | null;
    recordMean: number | null; referenceVersion?: number; groupKind: "overall" | "missing" | "group"; group: string | null }[];
}
/** Only the selected spans and their frozen answers are part of a delivery.
 * A later draft can reuse a response ID with entirely different wording. */
function deliveryItem(round: OpinionRound, item: OpinionItem, responses: OpinionResponse[], legacyResponse = false) {
  const comment = round.comments.find(entry => entry.id === item.commentId) ?? agentFail("opinion_binding_changed");
  const origin = comment.docxOrigin;
  const source = [comment.author, comment.followUp ? "Word 追问" : origin ? "Word 批注" : "意见材料"].filter(Boolean).join(" · ");
  const reviewed = item.target.status === "confirmed" && round.targetReviews.some(review =>
    review.itemId === item.id && sameRef(review.newTarget,item.target));
  const reviewedRevision = item.target.status === "confirmed" ? item.target.revisionId : null;
  const location = reviewed && item.target.status === "confirmed" && !legacyResponse &&
    (round.authorAssociations ?? []).some(a => a.itemId === item.id && a.fact.kind === "analysis_units" &&
      a.fact.version.revisionId === reviewedRevision)
    ? item.target.quote : origin?.externalQuote ?? (item.target.status === "unlocated" ? "" : item.target.quote ?? "");
  return { itemId: item.id, original: item.sourceSpan.text, summary: item.summary, disposition: item.disposition, source,
    location, sourceSpan: item.sourceSpan, commentId: comment.id, author: comment.author, date: comment.date, sourceRef: comment.sourceRef, target: item.target,
    ...(origin ? { wordSource: { snapshotCandidateId: origin.snapshotCandidateId, snapshotId: origin.snapshotId,
      commentId: origin.commentId, fileDigest: origin.fileDigest, locator: origin.locator, sourceRange: origin.sourceRange } } : {}),
    ...(comment.followUp ? { followUp: comment.followUp } : {}),
    changes: item.changes, evidenceRefs: item.evidenceRefs, resultRefs: item.resultRefs, reproductionRefs: item.reproductionRefs ?? [],
    responses: responses.filter(response => response.itemIds.includes(item.id)).map(response => {
      const evidence = response.claimBindings.flatMap(binding => {
        if (binding.kind !== "author_basis") return [];
        const association = round.authorAssociations?.find(row => row.id === binding.referenceId && row.itemId === item.id);
        return association && binding.author?.reason ? [binding.author.reason] : [];
      });
      const associations = (round.authorAssociations ?? []).filter(row => row.itemId === item.id).flatMap(({ fact, reason }) => {
        if (fact.kind === "manuscript_mapping_observation") {
          const { mapping, observation } = fact.basis;
          if (legacyResponse) return [`对照键 ${mapping.key}，分组由${mapping.before ?? "缺失"}改为${mapping.after ?? "缺失"}。第 ${observation.record} 条观测的数值为 ${observation.value ?? "缺失"}。`, reason];
          const before = mapping.oldReference.record === null ? "原对照表未匹配" : mapping.before === null ? "原分组值缺失" : `原分组为${mapping.before}`;
          return [`对照键 ${mapping.key}，${before}，更新后分组为${mapping.after ?? "缺失"}。第 ${observation.record} 条观测的数值为 ${observation.value ?? "缺失"}。`, reason];
        }
        if (fact.kind === "manuscript_statement_review") return [fact.review.reason, reason];
        if (fact.kind === "text_change") return [`原文「${fact.before?.text ?? ""}」，修订后「${fact.afterText?.text ?? ""}」。`, reason];
        if (fact.kind === "analysis_units") return [unitCaption(fact), reason];
        if (fact.kind !== "supplementary_group_comparison") return [reason];
        const group = fact.group.group ?? "缺失分组";
        return [reason, `${group.endsWith("组") ? group : group + "组"}，前次有效 n = ${fact.before.effectiveRows}，均值 ${fact.before.mean ?? "无有效值"}。后次有效 n = ${fact.after.effectiveRows}，均值 ${fact.after.mean ?? "无有效值"}。`];
      });
      return { responseId: response.id, itemIds: response.itemIds, text: response.text, calibrationStatus: response.status,
        evidence: [...new Set([...evidence, ...associations,
          ...(item.reproductionRefs ?? []).map(ref => [ref.reportedText, ref.judgment].join(" · "))])],
        claimBindings: response.claimBindings, staleReasons: response.staleReasons, unverifiedClaims: response.unverifiedClaims,
        ...(response.basisReview ? { basisReview: response.basisReview } : {}) };
    }) };
}
export type OpinionResultsReadProof = readonly ResultsSelectedSource[];
interface OpinionCommentRecord {
  id: string;
  text: string;
  sourceRef: MaterialSourceRef | null;
  sourceStatus: "current" | "superseded";
  docxOrigin?: OpinionDocxCommentOrigin;
}
interface OpinionSourceUpdateRecord {
  id: string;
  artifactId: string;
  fromRevisionId: string;
  toRevisionId: string;
  previousDraftId: string;
  entries: { id: string; status: "exact_preserved" | "exact_unconfirmed_pending" | "changed_pending" | "added_pending" | "removed_pending" | "ambiguous_pending"; oldCommentIds: string[]; newCommentIds: string[]; reason: string }[];
}
export interface OpinionRevisionEdit {
  id: string;
  itemIds: string[];
  start: number;
  end: number;
  original: string;
  replacement: string;
  selected: boolean;
  reason: string;
  structured?: OpinionStructuredLocation;
}
interface OpinionRevisionDraft {
  format: "sestina-opinion-revision-draft";
  schemaVersion: "1.0.0";
  projectId: string;
  candidateId: string;
  roundCandidateId: string;
  /** The opinion snapshot this revision draft was based on. */
  draftId: string;
  artifactId: string;
  revisionId: string;
  originalDigest: string;
  parsedDigest: string;
  itemIds: string[];
  edits: (OpinionRevisionEdit & { byteStart: number; byteEnd: number })[];
  structured?: {
    binding: OpinionStructuredManuscriptBinding;
    baseDocumentDigest: string;
    baseDraftId: string;
    baseArtifactId: string;
    baseRevisionId: string;
    baseReceiptId: string;
    savedManuscriptDraft?: { manuscriptId: string; draftId: string; previewHash: string; editBindings: ManagedOpinionStructuredTarget[] };
  };
}

function requireValue<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) agentFail("invalid_record");
  return value;
}
function requiredId(value: unknown): string { agentId(value); return value; }
function requiredInt(value: unknown): number { agentInt(value); return value; }
function requiredText(value: unknown, max: number, allowEmpty = false): string { kernelText(value, max, allowEmpty); return value; }
function sourceKey(ref: Pick<MaterialSourceRef, "artifactId" | "revisionId" | "fragmentId">) {
  return `${ref.artifactId}:${ref.revisionId}:${ref.fragmentId}`;
}
function authorReplyMaterialScopes(authorBasis: OpinionTaskAuthorBasis[]): AgentMaterialScope[] {
  const grouped = new Map<string, AgentMaterialScope & { selectedRanges: NonNullable<AgentMaterialScope["selectedRanges"]> }>();
  for (const basis of authorBasis) {
    if (basis.kind !== "current_excerpt") continue;
    const { sourceRef: ref, start, end } = basis.excerpt;
    const key = `${ref.artifactId}:${ref.revisionId}`;
    const material = grouped.get(key) ?? { artifactId: ref.artifactId, revisionId: ref.revisionId, contentHash: ref.digest,
      permissionVersion: ref.permissionVersion, fragmentIds: [], selectedRanges: [], outbound: true };
    if (material.contentHash !== ref.digest || material.permissionVersion !== ref.permissionVersion) agentFail("source_changed");
    material.selectedRanges.push({ fragmentId: ref.fragmentId, start, end });
    grouped.set(key, material);
  }
  for (const material of grouped.values()) {
    const merged: typeof material.selectedRanges = [];
    const ordered = material.selectedRanges.sort((a, b) => a.fragmentId < b.fragmentId ? -1 : a.fragmentId > b.fragmentId ? 1 : a.start - b.start);
    for (const range of ordered) {
      const last = merged.at(-1);
      if (last?.fragmentId === range.fragmentId && last.end >= range.start) last.end = Math.max(last.end, range.end);
      else merged.push(range);
    }
    material.selectedRanges = merged;
    material.fragmentIds = [...new Set(merged.map(range => range.fragmentId))];
  }
  return [...grouped.values()];
}
type OpinionReadCoverage = Map<string, { start: number; end: number }[]>;
const piReplyIdPrefix = "opn_pi_response:";
function piReplyResponseId(runId: string, candidateId: string, responseId: string) {
  return `${piReplyIdPrefix}${runId}:${kernelHash({ candidateId, responseId }).slice(0, 24)}`;
}
function suggestionDecisionKey(decision: "confirm" | "dismiss", roundCandidateId: string, responseId: string, suggestion: OpinionAuthorBasisSuggestion) {
  return `reply-suggestion-${decision}:${kernelHash({ roundCandidateId, responseId, suggestion })}`;
}
function authorReplySuggestionRead(response: OpinionReplyOutput["responses"][number],
  suggestion: NonNullable<OpinionReplyOutput["responses"][number]["authorBasisSuggestions"]>[number],
  context: OpinionTaskAuthorContext, reads: OpinionReadCoverage) {
  const basis = context.authorBasis.find(row => row.id === suggestion.associationId);
  const { start, end, text } = suggestion;
  if (!basis || !response.itemIds.includes(basis.itemId) || !isExactUtf16Boundary(response.text, start) ||
    !isExactUtf16Boundary(response.text, end) || start >= end || response.text.slice(start, end) !== text) agentFail("result_unproven");
  return basis.kind !== "current_excerpt" || covers(reads.get(sourceKey(basis.excerpt.sourceRef)) ?? [], basis.excerpt.start, basis.excerpt.end);
}
function snapshotValue(input: unknown, projectId: string): OpinionSnapshot {
  const v = kernelRecord(input, ["format", "schemaVersion", "projectId", "roundCandidateId", "round", "authorOperation"]);
  if (v.format !== "sestina-opinion-round-snapshot" || v.schemaVersion !== "1.0.0" || v.projectId !== projectId)
    throw new KernelFault("relation_mismatch");
  if (v.roundCandidateId !== null) agentId(v.roundCandidateId);
  if (v.authorOperation !== undefined) {
    const operation = kernelRecord(v.authorOperation, ["kind", "inputDigest"]);
    if (operation.kind !== "link" && operation.kind !== "claim" && operation.kind !== "follow_up" || typeof operation.inputDigest !== "string" || !/^[a-f0-9]{64}$/.test(operation.inputDigest)) agentFail("invalid_record");
  }
  return { ...v, round: parseOpinionRound(v.round) } as unknown as OpinionSnapshot;
}
function parseOpinionSourceRef(input: unknown) { return parseMaterialSourceRef(input); }
function sameRef(a: unknown, b: unknown) { return kernelHash(a) === kernelHash(b); }
export function assertOpinionReceiptReview(receipt: KernelReceipt, review: KernelReview) {
  if (review.id !== receipt.reviewId || review.projectId !== receipt.projectId || review.status !== "committed" ||
    review.terminalOutcome?.receiptId !== receipt.id || review.terminalOutcome.kind !== receipt.effectKind ||
    !sameRef(review.terminalOutcome.resultingObjects, receipt.resultingObjects)) agentFail("receipt_mismatch");
  const effect = review.effectDraft;
  if (!effect) {
    if (!review.bodyRedaction) agentFail("receipt_mismatch");
    return;
  }
  if (effect.effectId !== receipt.effectId || effect.effectKind !== receipt.effectKind || effect.previewHash !== receipt.previewHash ||
    effect.authorityCommandId !== receipt.authorityCommandId || effect.actorId !== undefined && effect.actorId !== receipt.actorId)
    agentFail("receipt_mismatch");
}
function sourceCandidateId(materials: KernelMaterials, ref: MaterialSourceRef) {
  return materials.read({ artifactId: ref.artifactId, revisionId: ref.revisionId, fragmentId: ref.fragmentId }).material.candidateId;
}
function stableUnique<T>(values: readonly T[], key: (v: T) => string): T[] {
  const map = new Map<string, T>();
  for (const value of values) map.set(key(value), value);
  return [...map.values()];
}

/** Opinion state is stored in immutable managed candidates; formal outputs stay in the existing Review path. */
export class KernelOpinions {
  readonly materials: KernelMaterials;
  readonly runs: KernelRuns;
  readonly results: KernelResults;
  constructor(readonly db: StorageDatabase, readonly projectId: string) {
    this.materials = new KernelMaterials(db, projectId);
    this.runs = new KernelRuns(db, projectId);
    this.results = new KernelResults(db, projectId, this.runs);
  }

  private manuscripts() { return new KernelManuscripts(this.db, this.projectId); }

  /** Inspect only formal artifacts. Unrelated pending candidates are not evidence. */
  private artifacts() {
    return withMaterialVerificationMemo(this.db, this.projectId, "opinion-artifacts", () =>
      this.db.all<{ data: string }>("SELECT data FROM research_artifacts WHERE project_id=? ORDER BY created_at,artifact_id", this.projectId)
      .map((row) => {
        const parsed = parseResearchArtifact(JSON.parse(row.data));
        if (!parsed.ok) throw new KernelFault("corrupt_state");
        return parsed.value;
      }));
  }

  private readCurrentStructuredField(input: { manuscriptId: string; sectionId: string; blockId: string; field: OpinionStructuredField; cell?: { row: number; column: number } }) {
    const artifacts = this.artifacts().filter((artifact) => artifact.kind === "manuscript" && !artifact.tombstone && artifact.activeRevisionId),
      heads = artifacts.flatMap((artifact) => {
        const revision = artifact.revisions.find((row) => row.id === artifact.activeRevisionId), marker = revision?.managedMaterial?.manuscript;
        return marker?.manuscriptId === input.manuscriptId ? [{ artifact, revision: requireValue(revision), marker }] : [];
      });
    if (heads.length !== 1) return null;
    const head = heads[0] ?? agentFail("relation_mismatch"), read = this.manuscripts().read({ manuscriptId: input.manuscriptId, draftId: head.marker.draftId });
    if (read.adoption?.artifactId !== head.artifact.id || read.adoption.revisionId !== head.revision.id || !read.adoption.receiptId ||
      read.adoption.draftId !== head.marker.draftId || head.artifact.activeRevisionId !== head.revision.id) return null;
    const field = this.manuscripts().readOpinionField({ manuscriptId: input.manuscriptId, draftId: head.marker.draftId, sectionId: input.sectionId,
      blockId: input.blockId, field: input.field, ...(input.cell ? { cell: input.cell } : {}) });
    return { artifactId: head.artifact.id, revisionId: head.revision.id, receiptId: read.adoption.receiptId, value: field.value };
  }

  private reproductionReport(reportId: string) {
    return withMaterialVerificationMemo(this.db, this.projectId, `opinion-reproduction-report:${reportId}`,
      () => new KernelReproduction(this.db, this.projectId).reportView({ reportId }));
  }
  private reproductionEvidence(reportId: string, targetId: string): OpinionReproductionRef {
    return withMaterialVerificationMemo(this.db, this.projectId, `opinion-reproduction-evidence:${reportId}:${targetId}`, () => {
    const report = this.reproductionReport(reportId);
    if (!report.verified || !report.adoption) agentFail("result_unproven");
    const target = report.contract.contract.targets.find((row) => row.id === targetId),
      comparison = report.value.comparison.rows.find((row) => row.targetId === targetId);
    if (!target || !comparison) agentFail("relation_mismatch");
    const ols = report.contract.contract.schemaVersion === "ols-reproduction/1.0.0" ? {
      termId: target.olsMapping?.termId ?? null,
      metric: target.olsMapping?.metric ?? null,
      modelId: report.value.comparison.modelId ?? null,
      numericJudgment: comparison.numericJudgment ?? agentFail("result_unproven"),
      conditions: comparison.conditions ?? agentFail("result_unproven"),
      valueStatus: comparison.valueStatus ?? agentFail("result_unproven"),
      log10Probability: comparison.log10Probability ?? null,
    } : null;
    const adoption = report.adoption, adopted = this.materials.read({ artifactId: adoption.artifactId, revisionId: adoption.revisionId });
    if (adopted.material.candidateId !== adoption.candidateId || adopted.material.parsed.digest !== adoption.digest || adopted.text !== report.markdown)
      agentFail("result_unproven");
    const receipts = this.db.all<{ receipt_id: string; data: string }>("SELECT receipt_id,data FROM research_transition_receipts WHERE project_id=?", this.projectId)
      .filter((row) => { try {
        const receipt = parseKernelReceipt(JSON.parse(row.data));
        return receipt.reviewId && ["register_material", "append_revision"].includes(receipt.effectKind) &&
          receipt.resultingObjects.some((entry) => entry.kind === "artifact" && entry.id === adoption.artifactId) &&
          receipt.resultingObjects.some((entry) => entry.kind === "revision" && entry.id === adoption.revisionId);
      } catch { return false; } });
    if (receipts.length !== 1) agentFail("receipt_mismatch");
    const receiptId = requireValue(receipts[0]).receipt_id;
    this.matrixReceipt(adoption.artifactId, adoption.revisionId, receiptId);
    return {
      schemaVersion: "1.0.0", reportId, contractId: report.contract.id, contractDigest: report.contract.digest,
      targetId, targetDigest: kernelHash(target), comparisonDigest: kernelHash(comparison),
      artifactId: adoption.artifactId, revisionId: adoption.revisionId, receiptId, candidateId: adoption.candidateId, reportDigest: adoption.digest,
      runId: report.value.runId, timing: report.value.timing, sourceRef: report.value.sourceRef,
      executionStatus: report.value.comparison.executionStatus, metric: target.metric, reportedText: target.reportedText,
      value: target.value, actual: comparison.actual, rawActual: comparison.rawActual,
      absoluteDifference: comparison.absoluteDifference, relativeDifference: comparison.relativeDifference,
      unit: target.unit, precision: target.precision, judgment: comparison.judgment, rule: target.rule,
      comparisonReason: comparison.comparisonReason ?? null,
      undefinedReason: comparison.undefinedReason ?? null,
      missing: target.missing,
      mappingSummary: JSON.stringify(ols ? target.olsMapping : target.mapping), scope: target.sample,
      ...(ols ? { ols } : {}),
    };
    });
  }

  private availableReproductions() {
    const rows = this.db.all<{ candidate_id: string }>("SELECT candidate_id FROM research_material_candidates WHERE project_id=? AND status<>'forgotten' AND request_id LIKE 'reproduction:report:%' ORDER BY rowid", this.projectId);
    return rows.flatMap(({ candidate_id }) => { try {
      const report = this.reproductionReport(candidate_id);
      if (!report.verified || !report.adoption) return [];
      return report.contract.contract.targets.map((target) => this.reproductionEvidence(candidate_id, target.id));
    } catch { return []; } });
  }

  private reproductionStatus(itemId: string, ref: OpinionReproductionRef): OpinionReproductionStatus {
    const result = { itemId, reportId: ref.reportId, targetId: ref.targetId, status: "current" as OpinionReproductionStatus["status"], reasons: [] as string[] };
    try {
      if (!sameRef(this.reproductionEvidence(ref.reportId, ref.targetId), ref)) agentFail("result_unproven");
      const reproduction = new KernelReproduction(this.db, this.projectId), old = this.reproductionReport(ref.reportId);
      const versions = reproduction.read({ contractId: ref.contractId }), latest = reproduction.contract(versions.latestId);
      if (latest.id !== ref.contractId) {
        result.status = "historical";
        const newestTarget = latest.contract.targets.find((target) => target.id === ref.targetId);
        const shared = (contract: typeof latest.contract) => ({ workflow: contract.workflow, patch: contract.patch,
          conditions: contract.conditions, dataOrigin: contract.dataOrigin, dataOriginNote: contract.dataOriginNote,
          ...(contract.schemaVersion === "ols-reproduction/1.0.0" ? { ols: contract.ols } : {}) });
        if (!newestTarget || kernelHash(newestTarget) !== ref.targetDigest || !sameRef(shared(old.contract.contract), shared(latest.contract)))
          result.reasons.push("reproduction_target_or_conditions_changed");
      }
      // A new report only affects the selected target if its comparison or
      // actual execution source differs. An unrelated target never stales it.
      const latestReports = reproduction.read({ contractId: latest.id }).reports;
      const oldReportPosition = latest.id === ref.contractId ? latestReports.findIndex((candidate) => candidate.id === ref.reportId) : -1;
      if (latest.id === ref.contractId && oldReportPosition < 0) agentFail("result_unproven");
      for (const [index, candidate] of latestReports.entries()) {
        if (candidate.id === ref.reportId || (latest.id === ref.contractId && index <= oldReportPosition)) continue;
        const next = this.reproductionReport(candidate.id);
        if (!next.verified || !next.adoption || !next.contract.contract.targets.some((target) => target.id === ref.targetId)) continue;
        const nextRow = next.value.comparison.rows.find((row) => row.targetId === ref.targetId);
        if (!nextRow || kernelHash(nextRow) !== ref.comparisonDigest || next.value.runId !== ref.runId ||
          !sameRef(next.value.sourceRef, ref.sourceRef) || next.value.comparison.executionStatus !== ref.executionStatus)
          result.reasons.push("reproduction_comparison_or_execution_changed");
        else result.status = "historical";
      }
      const targetSource = old.contract.contract.targets.find((target) => target.id === ref.targetId)?.source;
      if (targetSource) {
        const previous = this.materials.read({ artifactId: targetSource.ref.artifactId, revisionId: targetSource.ref.revisionId });
        const start = targetSource.ref.locator.start + targetSource.start, end = targetSource.ref.locator.start + targetSource.end;
        if (previous.text.slice(start, end) !== targetSource.quote) agentFail("result_unproven");
        if (previous.newerRevisionId) {
          const next = this.materials.read({ artifactId: targetSource.ref.artifactId, revisionId: previous.newerRevisionId });
          if (!rangeUnchanged(previous.text, next.text, start, end)) result.reasons.push("reproduction_target_source_changed");
          else result.status = "historical";
        }
      }
      const modelSource = old.contract.contract.schemaVersion === "ols-reproduction/1.0.0" ? old.contract.contract.ols.paper.source : null;
      if (modelSource) {
        const previous = this.materials.read({ artifactId: modelSource.ref.artifactId, revisionId: modelSource.ref.revisionId });
        const start = modelSource.ref.locator.start + modelSource.start, end = modelSource.ref.locator.start + modelSource.end;
        if (previous.text.slice(start, end) !== modelSource.quote) agentFail("result_unproven");
        if (previous.newerRevisionId) {
          const next = this.materials.read({ artifactId: modelSource.ref.artifactId, revisionId: previous.newerRevisionId });
          if (!rangeUnchanged(previous.text, next.text, start, end)) result.reasons.push("reproduction_model_source_changed");
          else result.status = "historical";
        }
      }
      const workflowSourceKey = old.contract.contract.workflow?.config.sourceKey;
      const workflowSource = typeof workflowSourceKey === "string" ? workflowSourceKey.split(":") : [];
      const inputSources = [ref.sourceRef?.input, workflowSource.length === 3 ? { artifactId: workflowSource[0], revisionId: workflowSource[1] } : undefined]
        .filter((source): source is { artifactId: string; revisionId: string } => Boolean(source?.artifactId && source.revisionId));
      for (const source of stableUnique(inputSources, (entry) => `${entry.artifactId}:${entry.revisionId}`)) {
        const previous = this.materials.read({ artifactId: source.artifactId, revisionId: source.revisionId });
        if (previous.newerRevisionId) {
          if (previous.text !== this.materials.read({ artifactId: source.artifactId, revisionId: previous.newerRevisionId }).text)
            result.reasons.push("reproduction_analysis_input_changed");
          else result.status = "historical";
        }
      }
      if (result.reasons.length) result.status = "needs_review";
    } catch {
      result.status = "unverifiable";
      result.reasons = ["reproduction_source_unverifiable"];
    }
    return result;
  }
  private reproductionStatuses(round: OpinionRound) {
    const cache = new Map<string, OpinionReproductionStatus>();
    return round.items.flatMap((item) => (item.reproductionRefs ?? []).map((ref) => {
      const key = kernelHash(ref), prior = cache.get(key);
      if (prior) return { ...prior, itemId: item.id };
      const status = this.reproductionStatus(item.id, ref); cache.set(key, status); return status;
    }));
  }
  /** A review of an explicitly selected historical/current pair is bound to
   * the actual comparison states, not just to the author's free-text reason. */
  private historicalComparisonDigest(round: OpinionRound, response: OpinionResponse, statuses: OpinionReproductionStatus[]) {
    const selected = statuses.filter(status => response.itemIds.includes(status.itemId)), stale = selected.filter(status => status.status === "needs_review");
    if (!stale.length || selected.some(status => status.status === "unverifiable")) return undefined;
    const reproduction = new KernelReproduction(this.db, this.projectId);
    const pairs: { itemId: string; targetId: string; oldReportId: string; newReportId: string }[] = [];
    for (const status of stale) {
      const item = round.items.find(row => row.id === status.itemId), oldRef = item?.reproductionRefs?.find(ref => ref.reportId === status.reportId && ref.targetId === status.targetId);
      if (!item || !oldRef) return undefined;
      const old = this.reproductionReport(oldRef.reportId), oldTarget = old.contract.contract.targets.find(target => target.id === status.targetId);
      if (!oldTarget) return undefined;
      const candidates = (item.reproductionRefs ?? []).filter(ref => ref.targetId === status.targetId && ref.reportId !== oldRef.reportId &&
        selected.some(next => next.itemId === item.id && next.reportId === ref.reportId && next.targetId === ref.targetId &&
          (next.status === "current" || next.status === "historical") && next.reasons.length === 0));
      const matching = candidates.filter(ref => {
        const next = this.reproductionReport(ref.reportId), target = next.contract.contract.targets.find(row => row.id === status.targetId);
        if (!target || !oldTarget.source || !target.source || old.contract.groupId !== next.contract.groupId || oldTarget.kind !== target.kind || oldTarget.metric !== target.metric ||
          !sameRef(oldTarget.source, target.source)) return false;
        const belongsToGroup = (startId: string, groupId: string) => {
          let id: string | null = startId;
          const visited = new Set<string>();
          while (id && !visited.has(id)) {
            if (id === groupId) return true;
            visited.add(id);
            const record = reproduction.contract(id);
            if (record.groupId !== groupId) return false;
            id = record.parentId;
          }
          return false;
        };
        return belongsToGroup(old.contract.id, old.contract.groupId) && belongsToGroup(next.contract.id, old.contract.groupId);
      });
      if (matching.length !== 1) return undefined;
      pairs.push({ itemId: item.id, targetId: status.targetId, oldReportId: oldRef.reportId, newReportId: requireValue(matching[0]).reportId });
    }
    return kernelHash({ kind: "explicit_historical_reproduction_comparison/1", basis: opinionResponseBasisDigest(round, response),
      text: response.text, statuses: selected, pairs });
  }
  private opinionInvalidations(round: OpinionRound, statuses = this.reproductionStatuses(round)) {
    const existing = getOpinionInvalidations(round, this.materials, { read: (input) => this.readCurrentStructuredField(input) });
    const bad = statuses.filter((entry) => entry.status === "needs_review" || entry.status === "unverifiable");
    for (const response of round.responses) {
      const digest = this.historicalComparisonDigest(round, response, statuses);
      const reviewed = digest && response.basisReview && sameRef(response.basisReview.itemIds, response.itemIds) && response.basisReview.basisDigest === digest;
      const affected = bad.filter((entry) => response.itemIds.includes(entry.itemId) && !(reviewed && entry.status === "needs_review"));
      if (!affected.length) continue;
      const itemIds = [...new Set(affected.map((entry) => entry.itemId))];
      const reason = [...new Set(affected.flatMap((entry) => entry.reasons))].join("; ");
      const prior = existing.find((entry) => entry.responseId === response.id);
      if (prior) { prior.itemIds = [...new Set([...prior.itemIds, ...itemIds])]; prior.reason = `${prior.reason}; ${reason}`; }
      else existing.push({ responseId: response.id, itemIds, reason });
    }
    return existing;
  }

  private authorVersion(manuscriptId: string, draftId: string) {
    const read = this.manuscripts().read({ manuscriptId, draftId }), adoption = read.adoption;
    if (!adoption) agentFail("authority_required");
    const version = parseOpinionAuthorVersion({ manuscriptId, draftId, artifactId: adoption.artifactId,
      revisionId: adoption.revisionId, receiptId: adoption.receiptId });
    this.structuredBaseline(version);
    return { version, document: read.manuscript };
  }
  private assertAuthorAncestry(base: OpinionAuthorVersionRef, after: OpinionAuthorVersionRef) {
    if (base.manuscriptId !== after.manuscriptId || base.artifactId !== after.artifactId || base.revisionId === after.revisionId) agentFail("relation_mismatch");
    const artifact = this.artifacts().find(row => row.id === after.artifactId && !row.tombstone) ?? agentFail("material_unavailable");
    const visited = new Set<string>();
    let cursor: string | null = after.revisionId;
    while (cursor) {
      if (visited.has(cursor)) agentFail("corrupt_state");
      visited.add(cursor);
      if (cursor === base.revisionId) return;
      cursor = artifact.revisions.find(row => row.id === cursor)?.parentRevisionId ?? null;
    }
    agentFail("relation_mismatch");
  }
  private authorFactDependencies(fact: OpinionAuthorFact) {
    const versions = "version" in fact ? [fact.version] : [fact.base, fact.after];
    const dependencies = versions.map(version => this.structuredBaseline(version).material.material.candidateId);
    if (fact.kind === "analysis_units") {
      const { artifactId, revisionId } = fact.sourceRef.input;
      dependencies.push(this.materials.read({ artifactId, revisionId }).material.candidateId);
      if (fact.supplement) dependencies.push(fact.supplement.candidateId);
    } else if (fact.kind === "manuscript_mapping_observation") {
      const { basis } = fact;
      for (const ref of [basis.mapping.oldReference, basis.mapping.newReference, basis.observation,
        basis.oldSourceRef.input, basis.newSourceRef.input])
        dependencies.push(this.materials.read({ artifactId: ref.artifactId, revisionId: ref.revisionId }).material.candidateId);
    } else if (fact.kind === "manuscript_statement_review") {
      for (const ref of [fact.review.sources.old.input, fact.review.sources.new.input])
        dependencies.push(this.materials.read({ artifactId: ref.artifactId, revisionId: ref.revisionId }).material.candidateId);
    } else if (fact.kind === "supplementary_group_comparison" || fact.kind === "word_follow_up_overall_statistics") {
      for (const ref of [fact.oldSourceRef, fact.newSourceRef]) {
        dependencies.push(this.materials.read({ artifactId: ref.input.artifactId, revisionId: ref.input.revisionId }).material.candidateId);
      }
    } else if ("citation" in fact) {
      const ref = fact.citation.sourceRef;
      dependencies.push(sourceCandidateId(this.materials, ref));
    }
    return dependencies;
  }
  private statementReviewChoices(after: ReturnType<KernelOpinions["authorVersion"]>, blockId?: string): OpinionAuthorChoice[] {
    return after.document.sections.flatMap(section => section.blocks.flatMap(block => {
      const review = block.statementReview;
      if ((blockId !== undefined && block.id !== blockId) || !review ||
          block.updateStatus !== "current" || block.text !== review.text) return [];
      const base = this.authorVersion(after.version.manuscriptId, review.target.draftId);
      const fact = parseOpinionAuthorFact({ kind: "manuscript_statement_review", base: base.version, after: after.version,
        sectionId: section.id, blockId: block.id, review });
      this.assertAuthorAncestry(base.version, after.version);
      const target = base.document.sections.find(entry => entry.id === section.id)?.blocks.find(entry => entry.id === block.id);
      if (target?.text !== review.text || !block.resultMaterialRef ||
          !sameRef(target.resultMaterialRef, block.resultMaterialRef) || target.sourceBlockId !== block.sourceBlockId ||
          block.resultRefs.length !== 2 || ![review.sources.old, review.sources.new].every(source => block.resultRefs.some(ref => sameRef(ref, source))))
        agentFail("opinion_binding_changed");
      const { old, new: next } = review.sources;
      const comparison = withMaterialVerificationMemo(this.db, this.projectId, `opinion-statement-outputs:${kernelHash(review.sources)}`,
        () => compareAnalysisTableJoinResults(this.materials, { resultRef: old, newSourceRef: next }));
      if (comparison.differences.length || !comparison.rows.some(row => row.kind === review.group.kind && row.group === review.group.group))
        agentFail("result_unproven");
      return [{ id: authorFactId(fact), fact }];
    }));
  }
  private mappingObservationChoices(after: ReturnType<KernelOpinions["authorVersion"]>, blockId: string,
    key?: string, observationRecord?: number): OpinionAuthorChoice[] {
    const memoKey = `opinion-mapping:${kernelBytesHash(JSON.stringify({ version: after.version, blockId, key, observationRecord }))}`;
    return withMaterialVerificationMemo(this.db, this.projectId, memoKey, () => after.document.sections.flatMap(section => section.blocks.flatMap(block => {
      if (block.id !== blockId || block.kind !== "methods" ||
          block.resultRefs.length !== 1 || block.sourceRefs.length < 2) return [];
      const found = this.manuscripts().mappingBasis({ manuscriptId: after.version.manuscriptId,
        revisionId: after.version.revisionId, blockId: block.id,
        ...(key === undefined ? {} : { key }), ...(observationRecord === undefined ? {} : { observationRecord }) });
      return found.changes.flatMap(change => change.observations.flatMap(basis => {
        if (basis.observation.status !== "included" || basis.observation.value === null || basis.mapping.after === null ||
            basis.observation.group !== basis.mapping.after) return [];
        const fact = parseOpinionAuthorFact({ kind: "manuscript_mapping_observation", version: after.version,
          sectionId: section.id, blockId: block.id, basis });
        return [{ id: authorFactId(fact), fact }];
      }));
    })));
  }
  private assertMappingOpinionAnchor(round: OpinionRound, item: OpinionItem, version: OpinionAuthorVersionRef,
    sectionId?: string, blockId?: string) {
    const target = item.target, comment = round.comments.find(row => row.id === item.commentId);
    if (!comment || target.status !== "confirmed" || target.structured?.field !== "text")
      agentFail("revision_location_ambiguous");
    const location = target.structured;
    if (location.manuscriptId !== version.manuscriptId || location.draftId !== version.draftId ||
        location.artifactId !== version.artifactId || location.revisionId !== version.revisionId || location.receiptId !== version.receiptId ||
        target.artifactId !== version.artifactId || target.revisionId !== version.revisionId ||
        (sectionId !== undefined && sectionId !== location.sectionId) || (blockId !== undefined && blockId !== location.blockId) ||
        (comment.docxOrigin && comment.docxOrigin.externalQuote !== target.quote)) agentFail("relation_mismatch");
    this.assertMappedCommentSource(comment);
    this.manuscripts().inspectOpinionTarget({ ...location, start: target.start, end: target.end, quote: target.quote });
    return location;
  }
  // An unconfirmed location is never authority to edit a manuscript. A follow-up may
  // compare a separately verified wording review of the exact quoted passage.
  private wordingFollowUpSource(round: OpinionRound, itemId: string) {
    const item = round.items.find(row => row.id === itemId);
    const link = round.comments.find(row => row.id === item?.commentId)?.followUp;
    const original = round.items.find(row => row.id === link?.originalItemId && row.commentId === link.originalCommentId);
    const comment = round.comments.find(row => row.id === original?.commentId);
    const target = original?.target;
    if (!original || !comment?.docxOrigin || !target || target.status === "unlocated" ||
        target.structured?.field !== "text" || target.start === undefined || target.end === undefined ||
        !target.quote || comment.docxOrigin.externalQuote !== target.quote) agentFail("relation_mismatch");
    const location = target.structured;
    const review = round.authorAssociations?.find(row => row.itemId === original.id &&
      row.fact.kind === "manuscript_statement_review" && row.fact.blockId === location.blockId &&
      row.fact.sectionId === location.sectionId && row.fact.after.draftId === location.draftId)?.fact;
    if (review?.kind !== "manuscript_statement_review" ||
        target.artifactId !== review.after.artifactId || target.revisionId !== review.after.revisionId ||
        !review.review.text.includes(target.quote)) agentFail("relation_mismatch");
    const version = review.after;
    for (const key of ["manuscriptId", "artifactId", "revisionId", "receiptId"] as const)
      if (location[key] !== version[key]) agentFail("relation_mismatch");
    this.verifyAuthorFact(review);
    this.assertMappedCommentSource(comment);
    this.manuscripts().inspectOpinionTarget({ ...location, start: target.start, end: target.end, quote: target.quote });
    return { original, location, version };
  }
  private wordFollowUpOriginal(round: OpinionRound, itemId: string) {
    const item = round.items.find(row => row.id === itemId);
    const link = round.comments.find(row => row.id === item?.commentId)?.followUp;
    const original = round.items.find(row => row.id === link?.originalItemId && row.commentId === link.originalCommentId);
    if (original?.target.status !== "confirmed" || original.target.structured?.field !== "text")
      agentFail("relation_mismatch");
    return { original, location: original.target.structured };
  }
  private overallStatisticsBasis(version: OpinionAuthorVersionRef, blockId: string) {
    return withMaterialVerificationMemo(this.db, this.projectId, `opinion-overall-statistics:${kernelHash({ version, blockId })}`,
      () => this.manuscripts().mappingBasis({ manuscriptId: version.manuscriptId, revisionId: version.revisionId, blockId }));
  }
  private supplementaryComparisonChoices(version: OpinionAuthorVersionRef, sectionId: string, blockId: string,
    originalItemId: string, frozen?: Extract<OpinionAuthorFact, { kind: "supplementary_group_comparison" }>): OpinionAuthorChoice[] {
    const after = this.authorVersion(version.manuscriptId, version.draftId);
    if (!sameRef(after.version, version)) agentFail("opinion_binding_changed");
    const wording = this.statementReviewChoices(after, blockId).find(choice => choice.fact.sectionId === sectionId)?.fact;
    if (wording?.kind !== "manuscript_statement_review") return [];
    const { group, sources } = wording.review;
    const oldSourceRef = sources.new;
    const targets = frozen ? [frozen.newSourceRef] : analysisTableJoinResultChoices(this.materials, { resultRef: oldSourceRef })
      .candidates.flatMap(row => row.status === "ready" && row.sourceRef ? [row.sourceRef] : []);
    return targets.flatMap(newSourceRef => {
      const result = withMaterialVerificationMemo(this.db, this.projectId, `opinion-supplement:${kernelHash([oldSourceRef, newSourceRef])}`,
        () => compareAnalysisTableJoinResults(this.materials, { resultRef: oldSourceRef, newSourceRef }));
      const row = result.rows.find(entry => entry.kind === group.kind && entry.group === group.group);
      if (result.differences.length || !row) return [];
      const fact = parseOpinionAuthorFact({ kind: "supplementary_group_comparison", version, sectionId, blockId, originalItemId,
        oldSourceRef, newSourceRef, group,
        before: { effectiveRows: row.before.effectiveRows, mean: row.before.mean },
        after: { effectiveRows: row.after.effectiveRows, mean: row.after.mean } });
      return [{ id: authorFactId(fact), fact }];
    });
  }
  private verifyAuthorFact(fact: OpinionAuthorFact) {
    return withMaterialVerificationMemo(this.db, this.projectId, "opinion-fact:" + kernelHash(fact), () => this.readAuthorFact(fact));
  }
  private readAuthorFact(fact: OpinionAuthorFact) {
    if (fact.kind === "analysis_units") {
      const saved = this.authorVersion(fact.version.manuscriptId, fact.version.draftId);
      if (!sameRef(saved.version, fact.version) || !authorFactCurrent(fact, saved.document, saved.document))
        agentFail("opinion_binding_changed");
      frozenUnits(this.materials, fact);
      return saved.document;
    }
    if (fact.kind === "supplementary_group_comparison") {
      const choices = this.supplementaryComparisonChoices(fact.version, fact.sectionId, fact.blockId, fact.originalItemId, fact);
      if (!choices.some(choice => sameRef(choice.fact, fact))) agentFail("opinion_binding_changed");
      return this.authorVersion(fact.version.manuscriptId, fact.version.draftId).document;
    }
    if (fact.kind === "current_excerpt") {
      const read = this.authorVersion(fact.version.manuscriptId, fact.version.draftId);
      if (!sameRef(read.version, fact.version) || !currentAuthorExcerpts(read).some(choice => sameRef(choice.fact, fact))) agentFail("opinion_binding_changed");
      return read.document;
    }
    if (fact.kind === "manuscript_statement_review") {
      const after = this.authorVersion(fact.after.manuscriptId, fact.after.draftId);
      if (!sameRef(after.version, fact.after) || !this.statementReviewChoices(after, fact.blockId).some(choice => sameRef(choice.fact, fact)))
        agentFail("opinion_binding_changed");
      return after.document;
    }
    if (fact.kind === "manuscript_mapping_observation") {
      const version = this.authorVersion(fact.version.manuscriptId, fact.version.draftId);
      if (!sameRef(version.version, fact.version) ||
          !this.mappingObservationChoices(version, fact.blockId, fact.basis.mapping.key, fact.basis.observation.record)
            .some(choice => sameRef(choice.fact, fact)))
        agentFail("opinion_binding_changed");
      return version.document;
    }
    if (fact.kind === "word_follow_up_overall_statistics") {
      const version = this.authorVersion(fact.version.manuscriptId, fact.version.draftId);
      const basis = this.overallStatisticsBasis(fact.version, fact.blockId);
      if (!sameRef(version.version, fact.version) || basis.sectionId !== fact.sectionId ||
          !sameRef(basis.oldSourceRef, fact.oldSourceRef) || !sameRef(basis.newSourceRef, fact.newSourceRef)) agentFail("opinion_binding_changed");
      return version.document;
    }
    const base = this.authorVersion(fact.base.manuscriptId, fact.base.draftId), after = this.authorVersion(fact.after.manuscriptId, fact.after.draftId);
    if (!sameRef(base.version, fact.base) || !sameRef(after.version, fact.after)) agentFail("opinion_binding_changed");
    this.assertAuthorAncestry(base.version, after.version);
    if (!compareAuthorManuscripts({ base: base.version, after: after.version, baseDocument: base.document, afterDocument: after.document })
      .some(choice => sameRef(choice.fact, fact))) agentFail("opinion_binding_changed");
    return after.document;
  }
  private authorStatus(association: OpinionAuthorAssociation, round: OpinionRound): OpinionAuthorBasisStatus {
    try {
      const fact = association.fact, historical = this.verifyAuthorFact(fact), version = "version" in fact ? fact.version : fact.after,
        current = this.structuredFormalHead(version);
      let sourceNewer = current.adoption?.revisionId !== version.revisionId;
      const reasons: string[] = [];
      if (fact.kind === "manuscript_mapping_observation") {
        const item = round.items.find(row => row.id === association.itemId);
        if (!item) reasons.push("author_relation_changed");
        else try { this.assertMappingOpinionAnchor(round, item, fact.version, fact.sectionId, fact.blockId); }
        catch (error) {
          if (!(error instanceof KernelFault) && !(error instanceof AgentFault)) throw error;
          reasons.push("author_relation_changed");
        }
      }
      if (fact.kind === "supplementary_group_comparison" || fact.kind === "word_follow_up_overall_statistics") {
        try {
          if (fact.kind === "supplementary_group_comparison") {
            const { original, location, version } = this.wordingFollowUpSource(round, association.itemId);
            if (original.id !== fact.originalItemId || !sameRef(version, fact.version) ||
                location.blockId !== fact.blockId || location.sectionId !== fact.sectionId) agentFail("relation_mismatch");
          } else {
            const { original } = this.wordFollowUpOriginal(round, association.itemId);
            if (original.id !== fact.originalItemId) agentFail("relation_mismatch");
            this.assertMappingOpinionAnchor(round, original, fact.version, fact.sectionId, fact.blockId);
          }
        } catch (error) {
          if (!(error instanceof KernelFault) && !(error instanceof AgentFault)) throw error;
          reasons.push("author_relation_changed");
        }
      }
      if (!authorFactCurrent(fact, historical, current.manuscript)) reasons.push("author_relation_changed");
      if ("citation" in fact) {
        const ref = fact.citation.sourceRef, source = this.actualSource(ref), evidence = fact.citation.authorEvidence;
        if (source.newerRevisionId) {
          sourceNewer = true;
          const oldText = this.materials.read({ artifactId: ref.artifactId, revisionId: ref.revisionId }).text,
            newText = this.materials.read({ artifactId: ref.artifactId, revisionId: source.newerRevisionId }).text;
          if (!rangeUnchanged(oldText, newText, fact.citation.locator.start, fact.citation.locator.end,)) reasons.push("author_source_newer_available");
        }
        if (evidence) {
          const matrix = this.materials.read(evidence.matrixRef), matrices = new KernelAuthorMatrix(this.db, this.projectId),
            old = matrices.matrix(evidence.matrixRef);
          if (old.dependencyStates.some(state => state.rowId === evidence.rowId && state.state !== "current"))
            reasons.push("author_matrix_relationship_requires_review");
          if (matrix.newerRevisionId) {
            sourceNewer = true;
            const latest = matrices.matrix({ artifactId: evidence.matrixRef.artifactId, revisionId: matrix.newerRevisionId }),
              row = latest.doc.rows.find(row => row.id === evidence.rowId);
            if (!row || kernelHash(row) !== evidence.rowDigest)
              reasons.push("author_matrix_relationship_requires_review");
          }
        }
      }
      return { associationId: association.id, status: reasons.length ? "needs_review" : "current", reasons, sourceNewer };
    } catch (error) {
      if (!(error instanceof KernelFault) && !(error instanceof AgentFault)) throw error;
      return { associationId: association.id, status: "unavailable", reasons: [error.code === "corrupt_state" ? "author_source_corrupt" : "author_source_unavailable"], sourceNewer: false };
    }
  }
  authorChoices(input: unknown) {
    const v = kernelRecord(input, ["candidateId", "draftId", "manuscriptId", "baseDraftId", "afterDraftId", "mode", "itemId"]);
    const candidateId = requiredId(v.candidateId), draftId = requiredId(v.draftId);
    if (v.mode !== undefined && v.mode !== "analysis_units" && v.mode !== "changes" && v.mode !== "current_excerpt" && v.mode !== "statement_review" &&
        v.mode !== "supplementary_group_comparison" && v.mode !== "mapping_observation" && v.mode !== "word_follow_up_overall_statistics") agentFail("invalid_record");
    const view = this.read({ candidateId, draftId });
    if (this.latestDraftId(view.roundCandidateId) !== draftId) agentFail("stale_revision");
    if (v.mode === "supplementary_group_comparison") {
      const itemId = requiredId(v.itemId), { original, location, version } = this.wordingFollowUpSource(view.round, itemId);
      const choices = this.supplementaryComparisonChoices(version, location.sectionId, location.blockId, original.id);
      return { choices, previewHash: kernelHash({ opinionPreviewHash: view.previewHash, itemId, choices }) };
    }
    if (v.mode === "word_follow_up_overall_statistics") {
      const itemId = requiredId(v.itemId), { original, location } = this.wordFollowUpOriginal(view.round, itemId);
      const { version } = this.authorVersion(location.manuscriptId, location.draftId);
      this.assertMappingOpinionAnchor(view.round, original, version, location.sectionId, location.blockId);
      const { oldSourceRef, newSourceRef } = this.overallStatisticsBasis(version, location.blockId);
      const fact = parseOpinionAuthorFact({ kind: v.mode, version, sectionId: location.sectionId, blockId: location.blockId,
        originalItemId: original.id, oldSourceRef, newSourceRef });
      const choices = [{ id: authorFactId(fact), fact }];
      return { choices, previewHash: kernelHash({ opinionPreviewHash: view.previewHash, itemId, choices }) };
    }
    const manuscriptId = requiredId(v.manuscriptId), afterDraftId = requiredId(v.afterDraftId);
    if (view.round.manuscript.structured?.manuscriptId !== manuscriptId) agentFail("relation_mismatch");
    const after = this.authorVersion(manuscriptId, afterDraftId);
    if (after.version.artifactId !== view.round.manuscript.artifactId) agentFail("relation_mismatch");
    if (v.mode === "analysis_units") {
      const itemId = requiredId(v.itemId);
      if (!view.round.items.some(item => item.id === itemId)) agentFail("relation_mismatch");
      const choices = opinionUnitChoices(this.materials, after.version, after.document);
      return { choices, previewHash: kernelHash({ opinionPreviewHash: view.previewHash, itemId, after: after.version, choices }) };
    }
    if (v.mode === "statement_review" || v.mode === "mapping_observation") {
      const choices = v.mode === "statement_review" ? this.statementReviewChoices(after) : (() => {
        const item = view.round.items.find(row => row.id === requiredId(v.itemId)) ?? agentFail("relation_mismatch");
        const location = this.assertMappingOpinionAnchor(view.round, item, after.version);
        return this.mappingObservationChoices(after, location.blockId);
      })();
      return { choices, previewHash: kernelHash({ opinionPreviewHash: view.previewHash, after: after.version, mode: v.mode, choices }) };
    }
    const base = this.authorVersion(manuscriptId, requiredId(v.baseDraftId));
    if (base.version.artifactId !== view.round.manuscript.artifactId) agentFail("relation_mismatch");
    let choices;
    if (v.mode === "current_excerpt") {
      const head = this.structuredFormalHead(after.version);
      if (head.adoption?.revisionId !== after.version.revisionId) agentFail("revision_baseline_changed");
      choices = currentAuthorExcerpts(after);
    } else {
      this.assertAuthorAncestry(base.version, after.version);
      choices = compareAuthorManuscripts({ base: base.version, after: after.version, baseDocument: base.document, afterDocument: after.document });
    }
    return { choices, previewHash: kernelHash({ opinionPreviewHash: view.previewHash, base: base.version, after: after.version, mode: v.mode ?? "changes", choices }) };
  }
  authorLinkPreview(input: unknown) {
    return withMaterialVerificationScope(this.db, this.projectId, () => this.authorLinkPreviewInScope(input));
  }
  private authorLinkPreviewInScope(input: unknown) {
    const v = kernelRecord(input, ["candidateId", "draftId", "manuscriptId", "baseDraftId", "afterDraftId", "mode", "itemId", "itemIds", "choiceIds", "reason"]);
    const choices = this.authorChoices({ candidateId: v.candidateId, draftId: v.draftId, manuscriptId: v.manuscriptId,
      baseDraftId: v.baseDraftId, afterDraftId: v.afterDraftId, ...(v.mode === undefined ? {} : { mode: v.mode }),
      ...(v.itemId === undefined ? {} : { itemId: v.itemId }) });
    const itemIds = this.authorIds(v.itemIds), choiceIds = this.authorIds(v.choiceIds), reason = requiredText(v.reason, 4096);
    if (!reason.trim()) agentFail("invalid_record");
    const view = this.read({ candidateId: v.candidateId, draftId: v.draftId });
    if (itemIds.some(id => !view.round.items.some(item => item.id === id))) agentFail("relation_mismatch");
    const selected = choiceIds.map(id => choices.choices.find(choice => choice.id === id) ?? agentFail("opinion_binding_changed"));
    if ((v.mode === "analysis_units" || v.mode === "word_follow_up_overall_statistics" || v.mode === "supplementary_group_comparison") &&
        (itemIds.length !== 1 || itemIds[0] !== v.itemId)) agentFail("relation_mismatch");
    for (const choice of selected) if (choice.fact.kind === "manuscript_mapping_observation") {
      const fact = choice.fact;
      for (const itemId of itemIds) {
        const item = view.round.items.find(row => row.id === itemId) ?? agentFail("relation_mismatch");
        this.assertMappingOpinionAnchor(view.round, item, fact.version, fact.sectionId, fact.blockId);
      }
    }
    const associations = itemIds.flatMap(itemId => selected.map(choice => ({ id: authorAssociationId(itemId, choice.fact), itemId, reason, fact: choice.fact })));
    return { choices: selected, associations, reason, previewHash: kernelHash({ comparison: choices.previewHash, itemIds, choiceIds, reason }) };
  }
  private authorIds(input: unknown, allowEmpty = false): string[] {
    if (!Array.isArray(input) || (!allowEmpty && !input.length) || input.length > 128) agentFail("invalid_record");
    const result = input.map(requiredId);
    if (new Set(result).size !== result.length) agentFail("invalid_record");
    return result;
  }
  async authorLinkSave(input: unknown) {
    const v = kernelRecord(input, ["candidateId", "draftId", "manuscriptId", "baseDraftId", "afterDraftId", "mode", "itemId", "itemIds", "choiceIds", "reason", "previewHash", "requestId"]),
      requestId = requiredId(v.requestId), { requestId: _request, previewHash: hash, ...previewInput } = v;
    void _request;
    const requestKey = `author-link:${requestId}`, prior = this.materials.byRequest(`opinions:${requestKey}`);
    if (prior) {
      const previous = this.readSnapshot(prior.id).snapshot;
      if (previous.authorOperation?.kind !== "link" || previous.authorOperation.inputDigest !== kernelHash(v) || previous.round.previousDraftId !== v.draftId) agentFail("idempotency_conflict");
      return this.view(previous.roundCandidateId ?? prior.id, prior.id);
    }
    const preview = this.authorLinkPreview(previewInput);
    if (hash !== preview.previewHash) agentFail("stale_revision");
    const view = this.read({ candidateId: v.candidateId, draftId: v.draftId }), current = view.round.authorAssociations ?? [];
    const added = preview.associations.filter(a => !current.some(existing => existing.id === a.id));
    const replaced = current.filter(existing => preview.associations.some(a => a.id === existing.id && a.reason !== existing.reason));
    const next = parseOpinionRound({ ...view.round, version: view.round.version + 1, previousDraftId: view.draftId,
      authorAssociations: [...current.map(existing => preview.associations.find(a => a.id === existing.id) ?? existing), ...added],
      ...((replaced.length || view.round.authorAssociationHistory?.length) ? { authorAssociationHistory: [...(view.round.authorAssociationHistory ?? []), ...replaced] } : {}) });
    const saved = await this.writeSnapshot(next, requestKey, view.roundCandidateId, [view.draftId], () => {
      if (this.materials.byRequest(`opinions:${requestKey}`)) return;
      if (this.authorLinkPreview(previewInput).previewHash !== hash) agentFail("stale_revision");
    }, { kind: "link", inputDigest: kernelHash(v) });
    return this.view(view.roundCandidateId, saved.id);
  }
  private authorClaimDigest(round: OpinionRound, association: OpinionAuthorAssociation, response: OpinionResponse) {
    const item = round.items.find(row => row.id === association.itemId) ?? agentFail("relation_mismatch");
    return kernelHash({ association, item: { id: item.id, commentId: item.commentId, sourceSpan: item.sourceSpan, summary: item.summary,
      category: item.category, disposition: item.disposition, target: item.target }, itemIds: response.itemIds });
  }
  private authorAssociationProjection(association: OpinionAuthorAssociation) {
    const fact = association.fact;
    const identity = { id: association.id, itemId: association.itemId, reason: association.reason };
    if (!("citation" in fact)) return { ...identity, fact };
    const projection = fact.reference.bibliographyProjection;
    return { ...identity, fact: { kind: fact.kind, sectionId: fact.sectionId, blockId: fact.blockId,
      ...(fact.kind === "current_excerpt" ? { version: fact.version } : { base: fact.base, after: fact.after }),
      citation: fact.citation, occurrence: fact.occurrence,
      reference: { id: fact.reference.id, bibliographyBinding: fact.reference.bibliographyBinding,
        bibliography: projection ? { title: projection.title, authors: projection.authors, year: projection.year,
          date: projection.date, doi: projection.doi, citekey: projection.citekey, containerTitle: projection.containerTitle } : null } } };
  }
  private authorClaimStatus(round: OpinionRound, response: OpinionResponse, binding: OpinionClaimBinding) {
    const association = round.authorAssociations?.find(a => a.id === binding.referenceId);
    if (!association || !binding.author || response.text.slice(binding.start, binding.end) !== binding.text ||
      !response.itemIds.includes(association.itemId) || binding.author.basisDigest !== this.authorClaimDigest(round, association, response))
      return { status: "needs_review" as const, reasons: ["author_reply_binding_changed"] };
    const status = this.authorStatus(association, round);
    if (status.status === "unavailable") return status;
    if (binding.author.historical) return { ...status, status: "historical" as const, reasons: [...status.reasons, "author_explicitly_retained_historical_basis"] };
    return status;
  }
  authorClaimPreview(input: unknown) {
    return withMaterialVerificationScope(this.db, this.projectId, () => this.authorClaimPreviewInScope(input));
  }
  private authorClaimPreviewInScope(input: unknown) {
    const v = kernelRecord(input, ["candidateId", "draftId", "responseId", "start", "end", "text", "associationIds", "reason", "reviewBindingIds", "historical", "suggestion"]),
      view = this.read({ candidateId: requiredId(v.candidateId), draftId: requiredId(v.draftId) });
    if (view.draftId !== this.latestDraftId(view.roundCandidateId)) agentFail("stale_revision");
    return this.authorClaimPreviewFor(view, v);
  }
  private authorClaimPreviewFor({ round, roundCandidateId, previewHash: opinionPreviewHash, replySuggestions }: OpinionView, v: Record<string, unknown>) {
    const responseId = requiredId(v.responseId), response = round.responses.find(row => row.id === responseId) ?? agentFail("relation_mismatch"),
      start = requiredInt(v.start), end = requiredInt(v.end), text = requiredText(v.text, 4096), reason = requiredText(v.reason, 4096),
      associationIds = this.authorIds(v.associationIds), reviewBindingIds = v.reviewBindingIds === undefined ? [] : this.authorIds(v.reviewBindingIds, true);
    if (!reason.trim() || end <= start || end > response.text.length || !isExactUtf16Boundary(response.text, start) || !isExactUtf16Boundary(response.text, end) || response.text.slice(start, end) !== text) agentFail("revision_original_mismatch");
    if (v.historical !== undefined && typeof v.historical !== "boolean") agentFail("invalid_record");
    const suggestion = v.suggestion === undefined ? undefined : parseOpinionAuthorBasisSuggestion(v.suggestion);
    if (suggestion) {
      const candidate = replySuggestions[responseId];
      if (!candidate || !candidate.suggestions.some(row => sameRef(row, suggestion)) ||
        !sameRef(associationIds, [suggestion.associationId]) || reviewBindingIds.length || v.historical === true) agentFail("result_unproven");
      const run = this.runs.read(candidate.runId);
      if (run.forgotten || run.status !== "completed" || run.scope.workflow?.kind !== "opinion_reply" ||
        run.scope.workflow.config.roundCandidateId !== roundCandidateId || !opinionTaskAuthorContext(run.scope.workflow.config)) agentFail("result_unproven");
      this.runs.verifyOpinionAuthorScope(run.scope);
    }
    if (reviewBindingIds.some(id => !response.claimBindings.some(binding => binding.id === id && binding.kind === "author_basis") &&
      !response.bindingHistory?.some(binding => binding.id === id && binding.kind === "author_basis"))) agentFail("relation_mismatch");
    const associations = associationIds.map(id => round.authorAssociations?.find(a => a.id === id) ?? agentFail("relation_mismatch"));
    if (associations.some(a => !response.itemIds.includes(a.itemId))) agentFail("relation_mismatch");
    const sourceStatus = associations.map(a => this.authorStatus(a, round));
    if (sourceStatus.some(status => status.status === "unavailable")) agentFail("material_unavailable");
    if (v.historical !== true && sourceStatus.some(status => status.status !== "current")) agentFail("revision_baseline_changed");
    const result = { responseId, start, end, text, associations, reason, reviewBindingIds, historical: v.historical === true, sourceStatus,
      scientificValidity: "not_established" as const, ...(suggestion ? { suggestion } : {}) };
    return { ...result, previewHash: kernelHash({ opinionPreviewHash, ...result }) };
  }
  async authorClaimSave(input: unknown) {
    const v = kernelRecord(input, ["candidateId", "draftId", "responseId", "start", "end", "text", "associationIds", "reason", "reviewBindingIds", "historical", "suggestion", "previewHash", "requestId"]),
      requestId = requiredId(v.requestId), { requestId: _request, previewHash: hash, ...previewInput } = v;
    void _request;
    const root = this.readSnapshot(requiredId(v.candidateId)), roundCandidateId = root.snapshot.roundCandidateId ?? root.candidate.id,
      requestKey = v.suggestion === undefined ? `author-claim:${requestId}` :
        suggestionDecisionKey("confirm", roundCandidateId, requiredId(v.responseId), parseOpinionAuthorBasisSuggestion(v.suggestion)),
      prior = this.materials.byRequest(`opinions:${requestKey}`);
    if (prior) {
      const saved = this.readSnapshot(prior.id).snapshot;
      if (saved.roundCandidateId !== roundCandidateId || saved.authorOperation?.kind !== "claim" || saved.authorOperation.inputDigest !== kernelHash(v)) agentFail("idempotency_conflict");
      return this.view(roundCandidateId, prior.id);
    }
    const base = this.read({ candidateId: roundCandidateId, draftId: requiredId(v.draftId) }), preview = this.authorClaimPreview(previewInput);
    if (preview.previewHash !== hash) agentFail("stale_revision");
    const response = base.round.responses.find(row => row.id === preview.responseId) ?? agentFail("relation_mismatch");
    const bindings = preview.associations.map(association => {
      const author = { reason: preview.reason, historical: preview.historical, basisDigest: this.authorClaimDigest(base.round, association, response), itemIds: [...response.itemIds] };
      return { id: `opn_author_claim_${kernelHash({ responseId: response.id, start: preview.start, end: preview.end, text: preview.text, referenceId: association.id, author }).slice(0, 32)}`,
        kind: "author_basis" as const, referenceId: association.id, start: preview.start, end: preview.end, text: preview.text, author };
    });
    const replaced = response.claimBindings.filter(binding => preview.reviewBindingIds.includes(binding.id)),
      retained = response.claimBindings.filter(binding => !preview.reviewBindingIds.includes(binding.id));
    const nextResponse = { ...response, claimBindings: stableUnique([...retained, ...bindings], b => b.id),
      ...(replaced.length || response.bindingHistory ? { bindingHistory: stableUnique([...(response.bindingHistory ?? []), ...replaced], b => b.id) } : {}),
      status: "needs_calibration" as const };
    const next = parseOpinionRound({ ...base.round, version: base.round.version + 1, previousDraftId: base.draftId,
      responses: base.round.responses.map(row => row.id === response.id ? nextResponse : row) });
    const saved = await this.writeSnapshot(next, requestKey, roundCandidateId, [base.draftId], () => {
      if (this.materials.byRequest(`opinions:${requestKey}`)) return;
      if (this.authorClaimPreview(previewInput).previewHash !== hash) agentFail("stale_revision");
    }, { kind: "claim", inputDigest: kernelHash(v) });
    return this.view(roundCandidateId, saved.id);
  }

  async dismissAuthorReplySuggestion(input: unknown) {
    const v = kernelRecord(input, ["candidateId", "draftId", "responseId", "suggestion"]);
    const candidateId = requiredId(v.candidateId), draftId = requiredId(v.draftId), responseId = requiredId(v.responseId),
      suggestion = parseOpinionAuthorBasisSuggestion(v.suggestion);
    const view = this.read({ candidateId, draftId });
    const requestId = suggestionDecisionKey("dismiss", view.roundCandidateId, responseId, suggestion);
    if (this.materials.byRequest(`opinions:${requestId}`)) return this.view(view.roundCandidateId);
    const assertCurrent = () => { if (this.latestDraftId(view.roundCandidateId) !== draftId) agentFail("stale_revision"); };
    assertCurrent();
    if (!view.replySuggestions[responseId]?.suggestions.some(row => sameRef(row, suggestion))) agentFail("relation_mismatch");
    const round = { ...view.round, version: view.round.version + 1, previousDraftId: draftId };
    const saved = await this.writeSnapshot(round, requestId, view.roundCandidateId, [draftId], () => {
      if (!this.materials.byRequest(`opinions:${requestId}`)) assertCurrent();
    });
    return this.view(view.roundCandidateId, saved.id);
  }

  private structuredBaseline(input: { manuscriptId: string; draftId: string; artifactId: string; revisionId: string; receiptId: string; documentDigest?: string }) {
    const read = this.manuscripts().read({ manuscriptId: input.manuscriptId, draftId: input.draftId });
    const adoption = read.adoption;
    if (adoption?.artifactId !== input.artifactId || adoption.revisionId !== input.revisionId || adoption.receiptId !== input.receiptId ||
      read.manuscript.projectId !== this.projectId || read.manuscript.manuscriptId !== input.manuscriptId ||
      (input.documentDigest !== undefined && kernelHash(read.manuscript) !== input.documentDigest)) agentFail("receipt_mismatch");
    const { receipt, read: material } = this.matrixReceipt(input.artifactId, input.revisionId, input.receiptId);
    const marker = material.material.manuscript;
    if (receipt.effectKind !== "append_revision" && receipt.effectKind !== "register_material" || marker?.manuscriptId !== input.manuscriptId ||
      marker.draftId !== input.draftId || marker.documentDigest !== kernelHash(read.manuscript) || material.material.original.digest !== material.material.parsed.digest ||
      material.material.original.digest !== kernelBytesHash(read.markdown) || material.material.parsed.digest !== kernelBytesHash(read.markdown)) agentFail("receipt_mismatch");
    return { read, material };
  }

  private structuredFormalHead(input: { manuscriptId: string; artifactId: string }) {
    const artifact = this.materials.list().artifacts.find((row) => row.id === input.artifactId && row.kind === "manuscript" && !row.tombstone);
    if (!artifact?.activeRevisionId) agentFail("revision_baseline_changed");
    const revision = artifact.revisions.find((row) => row.id === artifact.activeRevisionId), marker = revision?.managedMaterial?.manuscript;
    if (!revision || marker?.manuscriptId !== input.manuscriptId) agentFail("revision_baseline_changed");
    const read = this.manuscripts().read({ manuscriptId: input.manuscriptId, draftId: marker.draftId }), adoption = read.adoption;
    if (adoption?.artifactId !== artifact.id || adoption.revisionId !== revision.id || adoption.draftId !== marker.draftId ||
      !adoption.receiptId || marker.documentDigest !== kernelHash(read.manuscript)) agentFail("revision_baseline_changed");
    return read;
  }

  private verifyDocxCommentOrigin(originInput: unknown, text: string) {
    const origin = originInput as OpinionDocxCommentOrigin;
    const snapshot = this.manuscripts().externalRead({ candidateId: origin.snapshotCandidateId });
    if (snapshot.format !== "docx" || snapshot.candidateId !== origin.snapshotCandidateId || snapshot.snapshotId !== origin.snapshotId ||
      snapshot.rawDigest !== origin.fileDigest || snapshot.parserVersion !== origin.parserVersion) agentFail("source_changed");
    const comment = snapshot.comments.find((row) => row.commentId === origin.commentId);
    if (comment?.text !== text) agentFail("source_changed");
    const expected: OpinionDocxCommentOrigin = {
      kind: "docx_comment", snapshotCandidateId: origin.snapshotCandidateId, snapshotId: origin.snapshotId,
      commentId: comment.commentId, fileDigest: snapshot.rawDigest, parserVersion: snapshot.parserVersion,
      externalQuote: comment.externalQuote, locator: comment.locator, sourceRange: comment.sourceRange,
      mapping: comment.mapping,
      ...(comment.reportedAuthor !== undefined ? { reportedAuthor: comment.reportedAuthor } : {}),
      ...(comment.reportedDate !== undefined ? { reportedDate: comment.reportedDate } : {}),
      externalState: comment.externalState,
    };
    if (!sameRef(expected, origin)) agentFail("source_changed");
    return origin;
  }

  private assertCommentSource(comment: OpinionComment) {
    if (comment.sourceRef) this.actualSource(comment.sourceRef);
    else if (comment.docxOrigin) this.verifyDocxCommentOrigin(comment.docxOrigin, comment.text);
    else agentFail("source_missing");
  }

  private assertMappedCommentSource(comment: OpinionCommentRecord) {
    if (comment.sourceRef) this.actualSource(comment.sourceRef);
    else if (comment.docxOrigin) this.verifyDocxCommentOrigin(comment.docxOrigin, comment.text);
    else agentFail("source_missing");
  }

  private assertCurrentStructuredOpinionTarget(item: OpinionItem) {
    const target = item.target;
    if (target.status !== "confirmed" || !target.structured) return null;
    const location = target.structured;
    this.structuredBaseline({ manuscriptId: location.manuscriptId, draftId: location.draftId, artifactId: target.artifactId,
      revisionId: target.revisionId, receiptId: location.receiptId });
    const current = this.readCurrentStructuredField({ manuscriptId: location.manuscriptId, sectionId: location.sectionId,
      blockId: location.blockId, field: location.field, ...(location.cell ? { cell: location.cell } : {}) });
    if (current?.artifactId !== target.artifactId || current.value.slice(target.start, target.end) !== target.quote)
      agentFail("revision_baseline_changed");
    return current;
  }

  private assertStructuredRevisionTarget(change: OpinionRevisionBinding, target: ManagedOpinionStructuredTarget) {
    if (!change.newRevisionId || !change.receiptId || !change.structuredTargets?.some((row) => sameRef(row, target)) ||
      !change.itemIds.some((id) => target.itemIds.includes(id))) agentFail("result_unproven");
    const checked = this.matrixReceipt(change.artifactId, change.newRevisionId, change.receiptId), provenance = checked.read.material.opinions,
      draft = provenance?.structuredDraft, persistedTargets = provenance?.structuredTargets;
    if (provenance?.kind !== "revision" || !draft || !persistedTargets?.some((row) => sameRef(row, target)) ||
      provenance.target?.artifactId !== change.artifactId || provenance.target.revisionId !== change.baseRevisionId) agentFail("result_unproven");
    const accepted = this.manuscripts().read({ manuscriptId: draft.manuscriptId, draftId: draft.draftId });
    if (accepted.adoption?.artifactId !== change.artifactId || accepted.adoption.revisionId !== change.newRevisionId ||
      accepted.adoption.receiptId !== change.receiptId || accepted.adoption.draftId !== draft.draftId ||
      kernelHash(accepted.manuscript) !== draft.documentDigest) agentFail("result_unproven");
    const field = this.manuscripts().readOpinionField({ manuscriptId: draft.manuscriptId, draftId: draft.draftId,
      sectionId: target.sectionId, blockId: target.blockId, field: target.field, ...(target.cell ? { cell: target.cell } : {}) });
    if (field.blockDigest !== target.afterBlockDigest || field.value.slice(target.afterStart, target.afterEnd) !== target.after)
      agentFail("result_unproven");
    return { accepted, source: checked.read };
  }

  private structuredTargetSourceRefs(change: OpinionRevisionBinding, target: ManagedOpinionStructuredTarget): MaterialSourceRef[] {
    const verified = this.assertStructuredRevisionTarget(change, target), source = verified.source,
      marker = kernelHash({ artifactId: change.artifactId, revisionId: change.newRevisionId, receiptId: change.receiptId, target }).slice(0, 24),
      startMarker = `\uE000SestinaOpinionBlockStart${marker}\uE001`, endMarker = `\uE000SestinaOpinionBlockEnd${marker}\uE001`;
    let wrapped = 0;
    const marked = renderManuscriptMarkdown(verified.accepted.manuscript, { wrapStructuredBlock: (block) => {
      if (block.sectionId !== target.sectionId || block.blockId !== target.blockId) return block.body;
      wrapped += 1;
      return `${startMarker}${block.body}${endMarker}`;
    } });
    const start = marked.indexOf(startMarker), end = marked.indexOf(endMarker);
    if (wrapped !== 1 || start < 0 || marked.lastIndexOf(startMarker) !== start || end < start + startMarker.length ||
      marked.lastIndexOf(endMarker) !== end) agentFail("source_changed");
    const sourceStart = start, sourceEnd = end - startMarker.length,
      unmarked = marked.slice(0, start) + marked.slice(start + startMarker.length, end) + marked.slice(end + endMarker.length);
    if (sourceEnd <= sourceStart || unmarked !== source.text || source.material.original.digest !== source.material.parsed.digest ||
      source.material.parsed.digest !== kernelBytesHash(unmarked)) agentFail("source_changed");
    const fragments = source.fragments.filter((fragment) => fragment.locator.end > sourceStart && fragment.locator.start < sourceEnd)
      .sort((a, b) => a.locator.start - b.locator.start);
    let covered = sourceStart;
    for (const fragment of fragments) {
      if (fragment.locator.start > covered) agentFail("source_changed");
      covered = Math.max(covered, fragment.locator.end);
    }
    if (covered < sourceEnd) agentFail("source_changed");
    const refs = fragments.flatMap((fragment) => {
      const ref = this.materials.read({ artifactId: change.artifactId, revisionId: change.newRevisionId, fragmentId: fragment.id }).sourceRef;
      return ref ? [parseMaterialSourceRef(ref)] : [];
    });
    if (!refs.length) agentFail("source_missing");
    return stableUnique(refs, (ref) => kernelHash(ref));
  }

  private commentCandidateIds(comments: readonly OpinionComment[]) {
    return stableUnique(comments.flatMap((comment) => [
      ...(comment.sourceRef ? [sourceCandidateId(this.materials, comment.sourceRef)] : comment.docxOrigin ? [comment.docxOrigin.snapshotCandidateId] : []),
      ...(comment.followUp ? [comment.followUp.sentCandidateId] : []),
      ...(comment.followUp?.transferIndexCandidateId ? [comment.followUp.transferIndexCandidateId] : []),
    ]), (id) => id);
  }

  private actualSource(refInput: unknown) {
    const ref = parseOpinionSourceRef(refInput);
    if (ref.projectId !== this.projectId) agentFail("relation_mismatch");
    const actual = this.materials.read({ artifactId: ref.artifactId, revisionId: ref.revisionId, fragmentId: ref.fragmentId });
    if (!sameRef(actual.sourceRef, ref)) agentFail("source_changed");
    return actual;
  }
  private readSnapshot(candidateId: string): { candidate: MaterialCandidate; snapshot: OpinionSnapshot } {
    agentId(candidateId);
    const candidate = this.materials.candidate(candidateId);
    const storedRequest = this.db.get<{ request_id: string }>("SELECT request_id FROM research_material_candidates WHERE project_id=? AND candidate_id=?", this.projectId, candidateId);
    // Snapshot-shaped JSON is still ordinary source material unless it was
    // created through the reserved Kernel opinion intake namespace.
    if (!storedRequest?.request_id.startsWith("opinions:")) agentFail("invalid_record");
    const snapshot = snapshotValue(JSON.parse(this.materials.blob(candidate.material.parsed.digest, candidate.material.parsed.bytes).toString("utf8")), this.projectId);
    return { candidate, snapshot };
  }
  private writeSnapshot(round: OpinionRound, requestId: string, roundCandidateId: string | null, parentIds: string[], commitGuard?: () => void, authorOperation?: OpinionSnapshot["authorOperation"], createdAt?: string) {
    const dynamicReasons = new Set(["A linked opinion or manuscript source changed.", "author_relation_changed", "author_source_newer_available", "author_matrix_relationship_requires_review", "author_source_unavailable", "author_source_corrupt", "author_reply_binding_changed"]);
    round = parseOpinionRound({ ...round, responses: round.responses.map(response => ({ ...response,
      staleReasons: response.staleReasons.filter(reason => !dynamicReasons.has(reason)) })) });
    const sourceIds = [
      sourceCandidateId(this.materials, this.manuscriptSource(round.manuscript)),
      ...this.commentCandidateIds(round.comments),
      ...(round.wordThreadStates ?? []).flatMap(state => [state.sent.candidateId, state.returned.candidateId, state.indexCandidateId]),
      ...round.items.flatMap((item) => item.evidenceRefs.map((ref) => sourceCandidateId(this.materials, ref))),
      ...round.items.flatMap((item) => (item.reproductionRefs ?? []).flatMap((ref) => [ref.reportId, ref.contractId, ref.candidateId])),
      ...(round.authorAssociations ?? []).flatMap(association => this.authorFactDependencies(association.fact)),
    ];
    const derivedFromCandidateIds = stableUnique([...parentIds, ...sourceIds], (id) => id).filter((id) => id !== "");
    const body: OpinionSnapshot = { format: "sestina-opinion-round-snapshot", schemaVersion: "1.0.0", projectId: this.projectId, roundCandidateId, round,
      ...(authorOperation ? { authorOperation } : {}) };
    const expectedHistory = authorOperation?.kind === "follow_up" ? (round.followUpHistory ?? []).slice(0, -1) : round.followUpHistory ?? [];
    return this.materials.intake({
      requestId: `opinions:${requestId}`,
      name: "意见轮次草稿.json",
      mode: "text",
      text: JSON.stringify(body),
      derivedFromCandidateIds: stableUnique(derivedFromCandidateIds, (id) => id),
    }, undefined, undefined, undefined, undefined, undefined, undefined, undefined, () => {
      if (roundCandidateId) {
        const latest = this.readSnapshot(this.latestDraftId(roundCandidateId)).snapshot.round;
        if (!sameRef(latest.followUpHistory ?? [], expectedHistory)) agentFail("stale_revision");
      }
      commitGuard?.();
    }, undefined, undefined, createdAt);
  }
  private manuscriptSource(ref: OpinionRound["manuscript"]): MaterialSourceRef {
    const read = this.materials.read({ artifactId: ref.artifactId, revisionId: ref.revisionId });
    if (read.material.original.digest !== ref.originalDigest || read.material.parsed.digest !== ref.parsedDigest)
      agentFail("source_changed");
    const fragment = read.fragments[0];
    if (!fragment) agentFail("source_missing");
    return parseMaterialSourceRef(this.materials.read({ artifactId: ref.artifactId, revisionId: ref.revisionId, fragmentId: fragment.id }).sourceRef);
  }
  private docxTargetSourceRefs(round: OpinionRound, comment: OpinionComment): MaterialSourceRef[] {
    const origin = comment.docxOrigin, structured = round.manuscript.structured;
    if (!origin || !structured) return [];
    const mapping = origin.mapping;
    if (!mapping.sectionId || !mapping.blockId || !mapping.field) return [];
    const baseline = this.structuredBaseline({ ...structured, artifactId: round.manuscript.artifactId, revisionId: round.manuscript.revisionId }),
      token = kernelHash({ commentId: comment.id, sectionId: mapping.sectionId, blockId: mapping.blockId, field: mapping.field, cell: mapping.cell ?? null }).slice(0, 24),
      startMarker = `\uE000SestinaDocxStart${token}\uE001`, endMarker = `\uE000SestinaDocxEnd${token}\uE001`;
    let wrapped = 0;
    const marked = renderManuscriptMarkdown(baseline.read.manuscript, { wrapBlock: (block) => {
      const partMatches = mapping.field === "text" || mapping.field === "tableCell" ? block.part === "text"
        : mapping.field === "figureCaption" ? block.part === "figure_caption" : block.part === "figure_author_explanation";
      if (block.sectionId !== mapping.sectionId || block.blockId !== mapping.blockId || !partMatches) return block.body;
      wrapped += 1;
      return `${startMarker}${block.body}${endMarker}`;
    } });
    if (wrapped !== 1) return [];
    const start = marked.indexOf(startMarker), end = marked.indexOf(endMarker);
    if (start < 0 || end < start + startMarker.length) return [];
    const sourceStart = start, sourceEnd = end - startMarker.length,
      unmarked = marked.slice(0, start) + marked.slice(start + startMarker.length, end) + marked.slice(end + endMarker.length),
      source = this.materials.read({ artifactId: round.manuscript.artifactId, revisionId: round.manuscript.revisionId });
    if (unmarked !== source.text || source.material.parsed.digest !== round.manuscript.parsedDigest) agentFail("source_changed");
    if (sourceEnd <= sourceStart) return [];
    const fragments = source.fragments.filter((fragment) => fragment.locator.end > sourceStart && fragment.locator.start < sourceEnd)
      .sort((a, b) => a.locator.start - b.locator.start);
    let covered = sourceStart;
    for (const fragment of fragments) {
      if (fragment.locator.start > covered) return [];
      covered = Math.max(covered, fragment.locator.end);
    }
    if (covered < sourceEnd) return [];
    return fragments.flatMap((fragment) => {
      const ref = this.materials.read({ artifactId: round.manuscript.artifactId, revisionId: round.manuscript.revisionId, fragmentId: fragment.id }).sourceRef;
      return ref ? [parseMaterialSourceRef(ref)] : [];
    });
  }
  private matrixReceipt(artifactId: string, revisionId: string, receiptId: string) {
    agentId(artifactId); agentId(revisionId); agentId(receiptId);
    return withMaterialVerificationMemo(this.db, this.projectId, "opinion-receipt:" + JSON.stringify([artifactId, revisionId, receiptId]),
      () => this.verifyMatrixReceipt(artifactId, revisionId, receiptId));
  }
  private verifyMatrixReceipt(artifactId: string, revisionId: string, receiptId: string) {
    const repositories = createKernelRepositories(this.db), receipt = repositories.receipts.getById(this.projectId, receiptId);
    if (!receipt) agentFail("receipt_missing");
    if (receipt.id !== receiptId || receipt.projectId !== this.projectId || !receipt.reviewId || !["register_material", "append_revision"].includes(receipt.effectKind) ||
      !receipt.resultingObjects.some((object) => object.kind === "artifact" && object.id === artifactId) ||
      !receipt.resultingObjects.some((object) => object.kind === "revision" && object.id === revisionId)) agentFail("receipt_mismatch");
    const review = repositories.reviews.getById(this.projectId, receipt.reviewId);
    if (!review) agentFail("receipt_mismatch");
    assertOpinionReceiptReview(receipt, review);
    const read = this.materials.read({ artifactId, revisionId });
    return { receipt, read };
  }
  private adoptedMatrices(): OpinionAdoptedMatrixRef[] {
    return withMaterialVerificationMemo(this.db, this.projectId, "opinion-adopted-matrices", () =>
      this.artifacts().flatMap((artifact) => artifact.revisions.flatMap((revision) => {
      const provenance = revision.managedMaterial?.opinions;
      if (provenance?.kind !== "matrix") return [];
      const receipts = this.db.all<{ receipt_id: string; data: string }>("SELECT receipt_id,data FROM research_transition_receipts WHERE project_id=?", this.projectId);
      const match = receipts.find((row) => {
        try { const receipt = parseKernelReceipt(JSON.parse(row.data)); return receipt.id === row.receipt_id && receipt.projectId === this.projectId && receipt.reviewId &&
          ["register_material", "append_revision"].includes(receipt.effectKind) &&
          receipt.resultingObjects.some((o) => o.kind === "artifact" && o.id === artifact.id) &&
          receipt.resultingObjects.some((o) => o.kind === "revision" && o.id === revision.id); }
        catch { return false; }
      });
      if (!match) return [];
      let available = true;
      try { this.matrixReceipt(artifact.id, revision.id, match.receipt_id); } catch { available = false; }
      return [parseOpinionAdoptedMatrix({ artifactId: artifact.id, revisionId: revision.id, receiptId: match.receipt_id,
        roundCandidateId: provenance.roundCandidateId, draftCandidateId: provenance.draftCandidateId,
        roundId: provenance.roundId, itemIds: provenance.itemIds, active: artifact.activeRevisionId === revision.id,
        invalidationReasons: !available ? ["source_unverifiable"] : artifact.activeRevisionId === revision.id ? [] : ["A newer manuscript revision exists."],
      })];
    })));
  }

  /** Explicit historical choices; the receipt belongs to this project and the exact revision. */
  deliveryChoices(input: unknown) {
    const v = kernelRecord(input, ["candidateId"]); agentId(v.candidateId);
    // Resolve the root first so an arbitrary candidate cannot be used to enumerate unrelated outputs.
    this.read({ candidateId: v.candidateId });
    return { replies: this.deliveryReplyChoices(v.candidateId),
      matrices: this.adoptedMatrices().filter(matrix => matrix.roundCandidateId === v.candidateId) };
  }

  private deliveryReplyChoices(roundCandidateId: string, itemId?: string, onUnavailable?: (revisionId: string, error: unknown) => void) {
    const receipts = this.db.all<{ receipt_id: string; data: string }>("SELECT receipt_id,data FROM research_transition_receipts WHERE project_id=?", this.projectId);
    const replies: OpinionDeliveryReplyChoice[] = [];
    for (const artifact of this.artifacts()) {
      if (artifact.tombstone) continue;
      for (const revision of artifact.revisions) {
        const p = revision.managedMaterial?.opinions;
        if (p?.kind !== "replies" || p.roundCandidateId !== roundCandidateId || !p.matrix ||
          (itemId !== undefined && !p.itemIds.includes(itemId))) continue;
        const matches = receipts.filter(row => {
          try {
            const receipt = parseKernelReceipt(JSON.parse(row.data));
            return receipt.id === row.receipt_id && receipt.projectId === this.projectId && Boolean(receipt.reviewId) &&
              ["register_material", "append_revision"].includes(receipt.effectKind) &&
              receipt.resultingObjects.some(object => object.kind === "artifact" && object.id === artifact.id) &&
              receipt.resultingObjects.some(object => object.kind === "revision" && object.id === revision.id);
          } catch { return false; }
        });
        if (matches.length !== 1) {
          onUnavailable?.(revision.id, new AgentFault("receipt_mismatch"));
          continue;
        }
        try {
          const receiptId = requireValue(matches[0]).receipt_id;
          const accepted = this.matrixReceipt(artifact.id, revision.id, receiptId);
          this.validateMaterial(accepted.read.material);
          const snapshot = this.readSnapshot(p.draftCandidateId).snapshot;
          if ((snapshot.roundCandidateId ?? p.draftCandidateId) !== p.roundCandidateId || snapshot.round.roundId !== p.roundId)
            agentFail("opinion_binding_changed");
          const unitsObservationClaims = snapshot.round.responses.flatMap(response => {
            if (!response.selected || !response.itemIds.length || response.itemIds.some(id => !p.itemIds.includes(id))) return [];
            return response.claimBindings.flatMap(binding => {
              if (binding.kind !== "author_basis" || response.text.slice(binding.start, binding.end) !== binding.text) return [];
              const fact = snapshot.round.authorAssociations?.find(entry => entry.id === binding.referenceId &&
                response.itemIds.includes(entry.itemId))?.fact;
              return fact?.kind === "analysis_units" ? [{ responseId: response.id, bindingId: binding.id, text: binding.text,
                referenceVersion: fact.referenceVersion, groupKind: fact.group.kind, group: fact.group.group, recordMean: fact.recordMean,
                subjectMean: fact.supplement?.subjectMean ?? null }] : [];
            });
          });
          const overallObservationClaims = snapshot.round.responses.flatMap(response => {
            if (!response.selected || !response.itemIds.length || response.itemIds.some(itemId => !p.itemIds.includes(itemId))) return [];
            return response.claimBindings.flatMap(binding => {
              if (binding.kind !== "author_basis" || response.text.slice(binding.start, binding.end) !== binding.text)
                return [];
              const association = snapshot.round.authorAssociations?.find(entry => entry.id === binding.referenceId &&
                response.itemIds.includes(entry.itemId) && entry.fact.kind === "word_follow_up_overall_statistics");
              return association ? [{ responseId: response.id, bindingId: binding.id, text: binding.text }] : [];
            });
          });
          replies.push({ artifactId: artifact.id, revisionId: revision.id, receiptId, roundCandidateId: p.roundCandidateId,
            draftCandidateId: p.draftCandidateId, roundId: p.roundId, itemIds: [...p.itemIds], matrix: { ...p.matrix },
            contentDigest: p.contentDigest, active: artifact.activeRevisionId === revision.id,
            ...(unitsObservationClaims.length ? { unitsObservationClaims } : {}),
            ...(overallObservationClaims.length ? { overallObservationClaims } : {}) });
        } catch (error) {
          // Keep unverified revisions out of delivery while explaining gaps in the issue view.
          onUnavailable?.(revision.id, error);
        }
      }
    }
    return replies;
  }

  /** Enumerate each adopted scope once, independently of the latest draft's
   * selected response. Failed revisions stay visible against their own items. */
  deliveryDirectory(view: OpinionView, roundTitle: string) {
    const { round, roundCandidateId, draftId } = view;
    const unavailable = new Map<string, string>();
    const failed = (revisionId: string, error: unknown) => unavailable.set(revisionId, opinionSourceFailure(error));
    const choices = this.deliveryReplyChoices(roundCandidateId, undefined, failed).flatMap(choice => {
      try {
        const { receipt, read } = this.matrixReceipt(choice.artifactId, choice.revisionId, choice.receiptId);
        const matrix = this.matrixReceipt(choice.matrix.artifactId, choice.matrix.revisionId, choice.matrix.receiptId).read;
        const frozen = this.readSnapshot(choice.draftCandidateId).snapshot.round;
        if (kernelBytesHash(read.text) !== choice.contentDigest || matrix.material.opinions?.kind !== "matrix" ||
          matrix.material.opinions.roundCandidateId !== roundCandidateId || matrix.material.opinions.roundId !== choice.roundId ||
          kernelBytesHash(matrix.text) !== matrix.material.opinions.contentDigest) agentFail("opinion_binding_changed");
        this.validateMaterial(matrix.material);
        this.assertMatrixScope(matrix.material.opinions, frozen, choice.itemIds);
        const selected = frozen.responses.filter(row => row.selected && row.itemIds.some(id => choice.itemIds.includes(id)));
        if (selected.some(row => row.itemIds.some(id => !choice.itemIds.includes(id))) ||
          choice.itemIds.some(id => !selected.some(row => row.itemIds.includes(id)))) agentFail("opinion_response_scope");
        return choice.itemIds.map(itemId => {
          const item = frozen.items.find(row => row.id === itemId) ?? agentFail("opinion_binding_changed");
          const { original, disposition, responses } = deliveryItem(frozen, item, selected);
          return { itemId, choice: { ...choice, adoptedAt: receipt.createdAt, replyText: read.text, original, disposition, responses } };
        });
      } catch (error) { failed(choice.revisionId, error); return []; }
    });
    const failedScopes = this.artifacts().flatMap(artifact => artifact.revisions.flatMap(revision => {
      const reason = unavailable.get(revision.id), p = revision.managedMaterial?.opinions;
      return reason && p?.roundCandidateId === roundCandidateId ? [{ revisionId: revision.id, reason, itemIds: p.itemIds }] : [];
    }));
    const pending = [...this.pendingReplyReviews(view), ...this.pendingReplyReviewConflicts(view)];
    return round.items.map(item => {
      const comment = round.comments.find(row => row.id === item.commentId) ?? agentFail("opinion_binding_changed");
      const { source, original } = deliveryItem(round, item, []);
      const last = round.followUpHistory?.findLast(decision => decision.itemId === item.id);
      return { roundCandidateId, roundId: round.roundId, draftId, roundTitle, source, manuscriptRevisionId: round.manuscript.revisionId,
        itemId: item.id, original, summary: item.summary, disposition: item.disposition, workStatus: item.workStatus,
        followUpStatus: last?.action === "end" ? "closed" as const : "open" as const, word: Boolean(comment.docxOrigin ?? comment.followUp),
        parentItemId: comment.followUp?.originalItemId ?? item.parentItemId,
        pendingReviewIds: pending.filter(row => row.itemIds.includes(item.id)).map(row => row.reviewId),
        draftResponses: round.responses.filter(row => row.itemIds.includes(item.id)).map(row => ({ responseId: row.id, text: row.text, status: row.status })),
        replies: choices.filter(row => row.itemId === item.id).map(row => row.choice).sort((a, b) => b.adoptedAt.localeCompare(a.adoptedAt)),
        unavailable: failedScopes.filter(row => row.itemIds.includes(item.id)).map(({ revisionId, reason }) => ({ revisionId, reason })) };
    });
  }

  followUpReplies(input: unknown) {
    const v = kernelRecord(input, ["candidateId", "itemId"]);
    const candidateId = requiredId(v.candidateId), itemId = requiredId(v.itemId);
    const root = this.readSnapshot(candidateId), roundCandidateId = root.snapshot.roundCandidateId ?? root.candidate.id;
    const current = this.readSnapshot(this.latestDraftId(roundCandidateId));
    if (!current.snapshot.round.items.some(item => item.id === itemId)) agentFail("relation_mismatch");
    const historicalRefs = (current.snapshot.round.followUpHistory ?? []).filter(decision => decision.itemId === itemId)
      .flatMap(decision => decision.availableReplies ?? []);
    return this.followUpRepliesFor(roundCandidateId, itemId, historicalRefs);
  }

  private projectFollowUpReply(ref: OpinionFollowUpReplyRef, draftCandidateId: string, round: OpinionRound, response: OpinionResponse, itemId: string,
    verifyBasis: boolean): OpinionFollowUpReply {
    const authorClaimBindings = response.claimBindings.filter(binding => binding.kind === "author_basis" &&
      round.authorAssociations?.some(association => association.id === binding.referenceId && association.itemId === itemId));
    const authorAssociations = (round.authorAssociations ?? []).filter(association => association.itemId === itemId &&
      authorClaimBindings.some(binding => binding.referenceId === association.id));
    const authorBasisIssues: { associationId: string; reason: string }[] = [];
    for (const binding of authorClaimBindings) {
      const association = authorAssociations.find(row => row.id === binding.referenceId);
      if (!association || !binding.author || !response.itemIds.includes(association.itemId) ||
          response.text.slice(binding.start, binding.end) !== binding.text ||
          binding.author.basisDigest !== this.authorClaimDigest(round, association, response))
        authorBasisIssues.push({ associationId: binding.referenceId, reason: "opinion_binding_changed" });
    }
    if (verifyBasis) for (const association of authorAssociations) {
      try { this.verifyAuthorFact(association.fact); }
      catch (error) {
        authorBasisIssues.push({ associationId: association.id, reason: opinionSourceFailure(error) });
      }
    }
    const adoptedAt = this.matrixReceipt(ref.artifactId, ref.revisionId, ref.receiptId).receipt.createdAt;
    return { ...ref, draftCandidateId, adoptedAt, text: response.text, authorClaimBindings, authorAssociations, authorBasisIssues };
  }

  /** Recover a decision's exact adopted response even when an underlying author fact has become unavailable. */
  private historicalFollowUpReply(ref: OpinionFollowUpReplyRef, roundCandidateId: string, itemId: string): OpinionFollowUpReply {
    const { read } = this.matrixReceipt(ref.artifactId, ref.revisionId, ref.receiptId), provenance = read.material.opinions;
    if (provenance?.kind !== "replies" || provenance.roundCandidateId !== roundCandidateId || !provenance.itemIds.includes(itemId) ||
        !provenance.matrix || read.material.original.digest !== provenance.contentDigest ||
        kernelBytesHash(read.text) !== provenance.contentDigest) agentFail("opinion_binding_changed");
    const { candidate, snapshot } = this.readSnapshot(provenance.draftCandidateId);
    if ((snapshot.roundCandidateId ?? candidate.id) !== roundCandidateId || snapshot.round.roundId !== provenance.roundId ||
        !snapshot.round.items.some(item => item.id === itemId)) agentFail("opinion_binding_changed");
    const response = snapshot.round.responses.find(row => row.id === ref.responseId && row.selected && row.itemIds.includes(itemId) &&
      row.itemIds.every(id => provenance.itemIds.includes(id))) ?? agentFail("opinion_binding_changed");
    return this.projectFollowUpReply(ref, provenance.draftCandidateId, snapshot.round, response, itemId, true);
  }

  private followUpRepliesFor(roundCandidateId: string, itemId: string, historicalRefs: OpinionFollowUpReplyRef[] = []) {
    const failures = new Map<string, string>();
    const replies: OpinionFollowUpReply[] = this.deliveryReplyChoices(roundCandidateId, itemId, (revisionId, error) => {
      failures.set(revisionId, opinionSourceFailure(error));
    }).flatMap(choice => {
      const snapshot = this.readSnapshot(choice.draftCandidateId).snapshot;
      return snapshot.round.responses.filter(response => response.selected && response.itemIds.includes(itemId) &&
        response.itemIds.every(id => choice.itemIds.includes(id))).map(response => this.projectFollowUpReply({
        artifactId: choice.artifactId, revisionId: choice.revisionId, receiptId: choice.receiptId,
        responseId: response.id }, choice.draftCandidateId, snapshot.round, response, itemId, false));
    });
    const key = (ref: OpinionFollowUpReplyRef) => JSON.stringify([ref.artifactId, ref.revisionId, ref.receiptId, ref.responseId]);
    const seen = new Set(replies.map(key));
    const unavailableReplies: (OpinionFollowUpReplyRef & { reason: string })[] = [];
    for (const ref of historicalRefs) {
      failures.delete(ref.revisionId);
      const identity = key(ref);
      if (seen.has(identity)) continue;
      seen.add(identity);
      try { replies.push(this.historicalFollowUpReply(ref, roundCandidateId, itemId)); }
      catch (error) {
        unavailableReplies.push({ ...ref, reason: opinionSourceFailure(error) });
      }
    }
    return { replies, unavailableReplies, ...(failures.size ? { unavailableReasons: [...new Set(failures.values())] } : {}) };
  }

  /** Resolve a frozen reply/matrix pair and verify applicability to the selected manuscript. */
  deliverySelection(input: unknown, legacyResponse = false) {
    const v = kernelRecord(input, ["manuscriptId", "draftId", "artifactId", "revisionId", "replies", "matrix", "reportIds"]);
    for (const key of ["manuscriptId", "draftId", "artifactId", "revisionId"]) agentId(v[key]);
    const identity = (raw: unknown): OpinionDeliveryIdentity => {
      const row = kernelRecord(raw, ["artifactId", "revisionId", "receiptId"]);
      agentId(row.artifactId); agentId(row.revisionId); agentId(row.receiptId);
      return { artifactId: row.artifactId, revisionId: row.revisionId, receiptId: row.receiptId };
    };
    const replies = identity(v.replies), matrix = identity(v.matrix);
    if (!Array.isArray(v.reportIds) || v.reportIds.length > 128) agentFail("invalid_record");
    const reportIds = v.reportIds.map(id => { agentId(id); return id; });
    if (new Set(reportIds).size !== reportIds.length) agentFail("invalid_record");
    const manuscript = this.manuscripts().read({ manuscriptId: v.manuscriptId, draftId: v.draftId });
    if (!manuscript.adoption || manuscript.adoption.artifactId !== v.artifactId || manuscript.adoption.revisionId !== v.revisionId)
      agentFail("authority_required");
    const replyRead = this.matrixReceipt(replies.artifactId, replies.revisionId, replies.receiptId).read;
    const matrixRead = this.matrixReceipt(matrix.artifactId, matrix.revisionId, matrix.receiptId).read;
    const replyP = replyRead.material.opinions, matrixP = matrixRead.material.opinions;
    if (replyP?.kind !== "replies" || matrixP?.kind !== "matrix" || !replyP.matrix || !sameRef(replyP.matrix, matrix))
      agentFail("revision_delivery_matrix_mismatch");
    if (replyP.roundCandidateId !== matrixP.roundCandidateId || replyP.roundId !== matrixP.roundId || !replyP.itemIds.length)
      agentFail("revision_delivery_matrix_mismatch");
    this.validateMaterial(replyRead.material); this.validateMaterial(matrixRead.material);
    if (kernelBytesHash(replyRead.text) !== replyP.contentDigest || kernelBytesHash(matrixRead.text) !== matrixP.contentDigest)
      agentFail("opinion_binding_changed");
    const replySnapshot = this.readSnapshot(replyP.draftCandidateId).snapshot, replyRound = replySnapshot.round;
    if ((replySnapshot.roundCandidateId ?? replyP.draftCandidateId) !== replyP.roundCandidateId || replyRound.roundId !== replyP.roundId)
      agentFail("opinion_binding_changed");
    const matrixRound = this.assertMatrixScope(matrixP, replyRound, replyP.itemIds);
    const items = replyP.itemIds.map(id => replyRound.items.find(item => item.id === id) ?? agentFail("opinion_binding_changed"));
    const selectedResponses = replyRound.responses.filter(response => response.selected && response.itemIds.some(id => replyP.itemIds.includes(id)));
    if (selectedResponses.some(response => response.itemIds.some(id => !replyP.itemIds.includes(id))) ||
      replyP.itemIds.some(id => !selectedResponses.some(response => response.itemIds.includes(id)))) agentFail("opinion_response_scope");
    const base = replyRound.manuscript;
    if (base.artifactId !== v.artifactId || base.structured && base.structured.manuscriptId !== v.manuscriptId)
      agentFail("revision_delivery_manuscript_mismatch");
    const artifacts = this.artifacts();
    const artifact = artifacts.find(row => row.id === v.artifactId && !row.tombstone) ?? agentFail("revision_delivery_manuscript_mismatch");
    const replyArtifact = artifacts.find(row => row.id === replies.artifactId && !row.tombstone) ?? agentFail("receipt_mismatch");
    const matrixArtifact = artifacts.find(row => row.id === matrix.artifactId && !row.tombstone) ?? agentFail("receipt_mismatch");
    const manuscriptActive = artifact.activeRevisionId === v.revisionId, replyActive = replyArtifact.activeRevisionId === replies.revisionId,
      matrixActive = matrixArtifact.activeRevisionId === matrix.revisionId;
    // A selected manuscript must contain each adopted structured change in its own ancestry.
    const ancestors = new Set<string>();
    let cursor: string | null = v.revisionId;
    while (cursor) {
      if (ancestors.has(cursor)) agentFail("corrupt_state");
      ancestors.add(cursor);
      const revision = artifact.revisions.find(row => row.id === cursor) ?? agentFail("revision_delivery_manuscript_mismatch");
      cursor = revision.parentRevisionId ?? null;
    }
    if (!ancestors.has(base.revisionId)) agentFail("revision_delivery_manuscript_mismatch");
    const selectedAuthorAssociations = (replyRound.authorAssociations ?? []).filter(association => replyP.itemIds.includes(association.itemId));
    const authorAssociationStatuses = selectedAuthorAssociations.map(association => {
      const fact = association.fact, version = "version" in fact ? fact.version : fact.after;
      if (version.manuscriptId !== v.manuscriptId || version.artifactId !== v.artifactId || !ancestors.has(version.revisionId))
        agentFail("revision_delivery_manuscript_mismatch");
      const historical = this.verifyAuthorFact(fact), inSelectedManuscript = authorFactCurrent(fact, historical, manuscript.manuscript);
      return { ...this.authorStatus(association, replyRound), itemId: association.itemId, inSelectedManuscript,
        selectedRevisionId: v.revisionId as string };
    });
    const authorClaimBindings = selectedResponses.flatMap(response => response.claimBindings.filter(binding => binding.kind === "author_basis").map(binding => {
      const fact = selectedAuthorAssociations.find(a => a.id === binding.referenceId)?.fact ?? agentFail("opinion_binding_changed"),
        status = this.authorClaimStatus(replyRound, response, binding);
      return { responseId: response.id, itemIds: [...response.itemIds], binding, ...status,
        sourceLocationVerified: "citation" in fact && status.status !== "unavailable",
        changeFactVerified: (fact.kind === "text_change" || fact.kind === "citation_added" || fact.kind === "citation_removed") && status.status !== "unavailable",
        authorRelationshipConfirmed: true, scientificValidity: "not_established" as const };
    }));
    const changeStatuses: { itemId: string; changeId: string; revisionId: string; status: string }[] = [];
    const issues: string[] = [];
    for (const state of authorAssociationStatuses) if (!state.inSelectedManuscript)
      issues.push(`作者工作保留为历史事实，不能表示所选稿件仍包含该内容 / Historical author work is not current manuscript content: ${state.associationId}`);
    for (const binding of authorClaimBindings) if (binding.status === "needs_review" || binding.status === "unavailable")
      issues.push(`作者句级依据需复核 / Author sentence basis requires review: ${binding.responseId}/${binding.binding.id}`);
    for (const item of items) {
      for (const change of item.changes) {
        if (!change.newRevisionId || !change.receiptId) continue;
        this.matrixReceipt(change.artifactId, change.newRevisionId, change.receiptId);
        if (change.artifactId !== v.artifactId || !ancestors.has(change.newRevisionId)) agentFail("revision_delivery_manuscript_mismatch");
        const targets = (change.structuredTargets ?? []).filter(target => target.itemIds.includes(item.id));
        if (!targets.length) {
          changeStatuses.push({ itemId: item.id, changeId: change.id, revisionId: change.newRevisionId, status: "author_judgment_required" });
          issues.push(`修改依据需作者判断 / Change applicability requires author judgment: ${item.id} / ${change.id}`);
          continue;
        }
        for (const target of targets) {
          if (target.manuscriptId !== v.manuscriptId) agentFail("revision_delivery_manuscript_mismatch");
          const accepted = this.assertStructuredRevisionTarget(change, target);
          const before = this.manuscripts().readOpinionField({ manuscriptId: target.manuscriptId, draftId: accepted.accepted.manuscript.draftId,
            sectionId: target.sectionId, blockId: target.blockId, field: target.field, ...(target.cell ? { cell: target.cell } : {}) });
          let selected: ReturnType<KernelManuscripts["readOpinionField"]>;
          try { selected = this.manuscripts().readOpinionField({ manuscriptId: v.manuscriptId, draftId: v.draftId,
            sectionId: target.sectionId, blockId: target.blockId, field: target.field, ...(target.cell ? { cell: target.cell } : {}) }); }
          catch { return agentFail("revision_delivery_manuscript_mismatch"); }
          // Empty replacements need context on both sides; an empty substring alone is no proof.
          const start = target.afterStart === target.afterEnd ? Math.max(0, target.afterStart - 16) : target.afterStart;
          const end = target.afterStart === target.afterEnd ? Math.min(before.value.length, target.afterEnd + 16) : target.afterEnd;
          if (!rangeUnchanged(before.value, selected.value, start, end)) agentFail("revision_delivery_manuscript_mismatch");
        }
        changeStatuses.push({ itemId: item.id, changeId: change.id, revisionId: change.newRevisionId, status: "applicable" });
      }
    }
    const statuses = this.reproductionStatuses(replyRound).filter(status => replyP.itemIds.includes(status.itemId));
    if (statuses.some(status => status.status === "unverifiable")) agentFail("result_unproven");
    const comparisonReviews = selectedResponses.flatMap(response => {
      const digest = this.historicalComparisonDigest(replyRound, response, statuses), review = response.basisReview;
      return digest && review?.basisDigest === digest && sameRef(review.itemIds, response.itemIds)
        ? [{ responseId: response.id, itemIds: [...response.itemIds], reviewId: review.id, reason: review.reason, basisDigest: review.basisDigest }] : [];
    });
    for (const status of statuses.filter(status => status.status === "needs_review" && !comparisonReviews.some(review => review.itemIds.includes(status.itemId))))
      issues.push(`复现比较与当前依据存在变化，作者需复核 / Reproduction comparison needs author review: ${status.itemId} / ${status.reportId} / ${status.targetId}`);
    if (!manuscriptActive) issues.push("所选稿件是历史版本 / The selected manuscript is a historical revision.");
    if (!replyActive) issues.push("所选回复是历史版本 / The selected reply is a historical revision.");
    if (!matrixActive) issues.push("所选矩阵是历史版本 / The selected matrix is a historical revision.");
    const currentRound = this.read({ candidateId: replyP.roundCandidateId }).round;
    const currentOpinionStatuses = items.map(item => {
      const current = currentRound.items.find(row => row.id === item.id);
      // A subsequent submission normally unchecks the previous answer. Compare
      // the same frozen responses, regardless of the next submission's scope.
      const responsesFor = (round: OpinionRound) => selectedResponses.filter(row => row.itemIds.includes(item.id)).map(frozen => {
        const response = round.responses.find(row => row.id === frozen.id && row.itemIds.includes(item.id));
        return response ? { id: response.id, itemIds: response.itemIds, text: response.text, claimBindings: response.claimBindings } : null;
      });
      const associationsFor = (round: OpinionRound) => (round.authorAssociations ?? []).filter(association => association.itemId === item.id);
      const changed = !current || !sameRef(current, item) || !sameRef(responsesFor(currentRound), responsesFor(replyRound)) ||
        !sameRef(associationsFor(currentRound), associationsFor(replyRound));
      if (changed) issues.push(`正式回复所依据的意见或文字已有变化 / The opinion or reply text has changed since this adoption: ${item.id}`);
      return { itemId: item.id, status: changed ? "needs_review" as const : "unchanged" as const };
    });
    for (const invalidation of this.opinionInvalidations(replyRound, statuses)) {
      const affected = invalidation.itemIds.filter(itemId => replyP.itemIds.includes(itemId));
      if (affected.length) issues.push(`回复关联需复核 / Reply relationship requires review: ${affected.join(", ")} — ${invalidation.reason}`);
    }
    issues.push("自由文本中的科学解释及完成声明需要作者判断 / Scientific interpretations and free-text completion statements require author judgment.");
    const refs = items.flatMap(item => (item.reproductionRefs ?? []).map(ref => ({ itemId: item.id, ref })));
    const manuscriptReports = manuscript.manuscript.sections.flatMap(section => section.blocks.flatMap(block => block.reproductionReportId ? [block.reproductionReportId] : []));
    const referencedIds = [...new Set([...refs.map(row => row.ref.reportId), ...manuscriptReports])];
    if (reportIds.some(id => !referencedIds.includes(id))) agentFail("revision_delivery_report_mismatch");
    const reproduction = new KernelReproduction(this.db, this.projectId);
    const reportFiles: { name: string; text: string }[] = [];
    const reports = referencedIds.map(reportId => {
      const report = reproduction.reportView({ reportId });
      if (!report.verified || !report.adoption) agentFail("result_unproven");
      const referenceRows = refs.filter(row => row.ref.reportId === reportId);
      const targetIds = [...new Set([...referenceRows.map(row => row.ref.targetId),
        ...(manuscriptReports.includes(reportId) ? report.contract.contract.targets.map(target => target.id) : [])])];
      // A manuscript-only report still needs a real receipt and an independently verified target.
      const firstTarget = report.contract.contract.targets[0]?.id ?? agentFail("result_unproven");
      const proof = this.reproductionEvidence(reportId, targetIds[0] ?? firstTarget);
      for (const row of referenceRows) if (!sameRef(row.ref, this.reproductionEvidence(reportId, row.ref.targetId))) agentFail("result_unproven");
      const included = reportIds.includes(reportId);
      if (included) for (const output of reproduction.export({ reportId, includeReproduction: false }).files)
        reportFiles.push({ name: `复现依据/${kernelHash(reportId).slice(0, 16)}/${output.name}`, text: output.text });
      return { reportId, contractId: report.contract.id, artifactId: proof.artifactId, revisionId: proof.revisionId,
        receiptId: proof.receiptId, targetIds, included, purposes: [
          ...(manuscriptReports.includes(reportId) ? ["manuscript"] : []), ...(referenceRows.length ? ["opinion_comparison"] : []),
        ], items: referenceRows.map(({ itemId, ref }) => ({ itemId, targetId: ref.targetId, judgment: ref.judgment,
          executionStatus: ref.executionStatus, rule: ref.rule, reportedText: ref.reportedText, actual: ref.actual,
          unit: ref.unit, runId: ref.runId, timing: ref.timing })),
        statuses: statuses.filter(status => status.reportId === reportId) };
    });
    // This is a scoped representation of the adopted matrix, not an assertion that its other rows were selected.
    const matrixItems = replyP.itemIds.map(id => matrixRound.items.find(item => item.id === id) ?? agentFail("opinion_binding_changed"));
    const scopedRows = matrixItems.map(item => ({ item, originalCommentSpan: item.sourceSpan.text }));
    const escapeCell = (value: string) => value.replaceAll("|", "\\|").replace(/\r?\n/g, "<br>");
    const matrixMarkdown = ["# 意见处置矩阵（所选范围） / Opinion matrix (selected scope)", "",
      `正式矩阵 / Adopted matrix: ${matrix.artifactId}@${matrix.revisionId} · ${matrix.receiptId}`,
      "", "| 意见项 / Item | 所选原文 / Selected source span | 摘要 / Summary | 处置 / Disposition | 工作状态 / Work state | 依据 / Evidence |",
      "| --- | --- | --- | --- | --- | --- |",
      ...scopedRows.map(({ item }) => `| ${[item.id, item.sourceSpan.text, item.summary, `${item.disposition.kind}: ${item.disposition.reason}`,
        item.workStatus, [...item.changes.map(change => `${change.artifactId}@${change.newRevisionId ?? change.baseRevisionId}`),
          ...selectedAuthorAssociations.filter(association => association.itemId === item.id).map(association => association.fact.kind === "analysis_units" ? unitCaption(association.fact) : association.fact.kind === "text_change" ? "作者文字修改 / Author text change" : association.fact.kind === "manuscript_statement_review" ? "已采纳稿件措辞复核，解释既有分析 / Adopted wording review explaining existing analysis" : association.fact.kind === "manuscript_mapping_observation" ? "Methods 映射与实际观测 / Methods mapping and included observation" : association.fact.kind === "supplementary_group_comparison" ? "补充分组对照 / Supplementary group comparison" : association.fact.kind === "word_follow_up_overall_statistics" ? "两次运行的总体统计 / Overall statistics from both runs" : association.fact.kind === "current_excerpt" ? "既有摘录，解释依据 / Existing excerpt for explanation" : "作者引用关系变化 / Author citation relation change"),
          ...(item.reproductionRefs ?? []).map(ref => `${ref.reportId}/${ref.targetId}`)].join("; ") || "—"].map(escapeCell).join(" | ")} |`),
      "", "此文件为上述已采纳矩阵的所选范围；未选意见不包含在内。 / This is the selected scope of the adopted matrix.", ""].join("\n");
    const matrixJson = JSON.stringify({ format: "sestina-opinion-matrix-scope", schemaVersion: "1.0.0", projectId: this.projectId,
      matrix, contentDigest: matrixP.contentDigest, roundId: matrixP.roundId, draftCandidateId: matrixP.draftCandidateId,
      manuscript: matrixRound.manuscript, itemIds: [...replyP.itemIds], rows: scopedRows,
      authorAssociations: (matrixRound.authorAssociations ?? []).filter(a => replyP.itemIds.includes(a.itemId)).map(a => this.authorAssociationProjection(a)) }, null, 2);
    const statementReviewItemIds = new Set(selectedAuthorAssociations.filter(association =>
      association.fact.kind === "manuscript_statement_review" || association.fact.kind === "manuscript_mapping_observation" ||
      association.fact.kind === "analysis_units" || association.fact.kind === "supplementary_group_comparison" || association.fact.kind === "word_follow_up_overall_statistics").map(association => association.itemId));
    const selectedItems = items.map(item => {
      const summary = { itemId: item.id, summary: item.summary, disposition: item.disposition,
        workStatus: item.workStatus, matrixWorkStatus: matrixItems.find(row => row.id === item.id)?.workStatus ?? agentFail("opinion_binding_changed") };
      if (!statementReviewItemIds.has(item.id)) return summary;
      const comment = replyRound.comments.find(row => row.id === item.commentId) ?? agentFail("opinion_binding_changed");
      const word = comment.docxOrigin;
      return { ...summary, comment: { id: comment.id, text: item.sourceSpan.text,
        ...(word ? { docx: { commentId: word.commentId, snapshotId: word.snapshotId, fileDigest: word.fileDigest,
          locator: word.locator, externalQuote: word.externalQuote } } : {}) } };
    });
    const wordReplySelection: WordReplyDeliverySelection = {
      manuscriptId: String(v.manuscriptId), replyRevisionId: replies.revisionId,
      items: items.map(item => {
        const matchingResponses = selectedResponses.filter(response => response.itemIds.includes(item.id));
        const response = matchingResponses.length === 1 ? matchingResponses[0] : undefined;
        return { itemId: item.id, summary: item.summary,
          comment: replyRound.comments.find(comment => comment.id === item.commentId), response, responses: matchingResponses,
          responseCount: matchingResponses.length,
          calibrationStatus: response?.status ?? "unavailable",
          opinionStatus: currentOpinionStatuses.find(status => status.itemId === item.id)?.status ?? "needs_review" };
      }),
    };
    return { replies, matrix, manuscriptActive, replyActive, matrixActive, itemIds: [...replyP.itemIds], selectedItems, currentOpinionStatuses, comparisonReviews, roundCandidateId: replyP.roundCandidateId,
      replyDraftCandidateId: replyP.draftCandidateId, matrixDraftCandidateId: matrixP.draftCandidateId,
      replyDigest: replyP.contentDigest, matrixDigest: matrixP.contentDigest, reports, changeStatuses, issues,
      ...(selectedAuthorAssociations.length ? { authorAssociations: selectedAuthorAssociations.map(a => this.authorAssociationProjection(a)),
        authorAssociationStatuses, authorClaimBindings,
        authorAssociationHistory: (replyRound.authorAssociationHistory ?? []).filter(a => replyP.itemIds.includes(a.itemId)).map(a => this.authorAssociationProjection(a)),
        responseBindingHistory: selectedResponses.flatMap(response => (response.bindingHistory ?? []).map(binding => ({ responseId: response.id, binding }))) } : {}),
      frozenScope: { roundId: replyRound.roundId, opinionManuscript: replyRound.manuscript,
        items: items.map(item => deliveryItem(replyRound, item, selectedResponses, legacyResponse)) },
      replyText: replyRead.text, matrixMarkdown, matrixJson, reportFiles, wordReplySelection };
  }
  private projectRound(round: OpinionRound) {
    const reproductionStatuses = this.reproductionStatuses(round), availableReproductions = this.availableReproductions();
    const authorBasisStatuses = (round.authorAssociations ?? []).map(a => this.authorStatus(a, round));
    const claimStatuses = round.responses.flatMap(response => response.claimBindings.filter(b => b.kind === "author_basis").map(binding => {
      const status = this.authorClaimStatus(round, response, binding);
      return { responseId: response.id, bindingId: binding.id, status: status.status, reasons: status.reasons };
    }));
    const invalidations = this.opinionInvalidations(round, reproductionStatuses), invalidIds = new Set(invalidations.flatMap((i) => i.itemIds));
    const responses = round.responses.map((response) => {
      const affected = response.itemIds.some((id) => invalidIds.has(id));
      const historicalDigest = this.historicalComparisonDigest(round, response, reproductionStatuses);
      const basisReviewCurrent = response.basisReview !== undefined && sameRef(response.basisReview.itemIds, response.itemIds) &&
        (response.basisReview.basisDigest === opinionResponseBasisDigest(round, response) || response.basisReview.basisDigest === historicalDigest);
      const persistedReasons = response.staleReasons.filter(reason => reason !== "A linked opinion or manuscript source changed.");
      const reviewedStaleReasons = basisReviewCurrent && !affected
        ? persistedReasons.filter((reason) => reason !== OPINION_RESPONSE_BASIS_STALE_REASON)
        : persistedReasons;
      const reproReasons = reproductionStatuses.filter((entry) => response.itemIds.includes(entry.itemId) &&
        (entry.status === "needs_review" || entry.status === "unverifiable")).flatMap((entry) => entry.reasons);
      const otherAffected = invalidations.some((entry) => entry.responseId === response.id && entry.reason.split("; ").some((reason) => !reason.startsWith("reproduction_")));
      const staleReasons = affected
        ? [...new Set([...reviewedStaleReasons, ...(otherAffected ? ["A linked opinion or manuscript source changed."] : []), ...reproReasons]) ]
        : reviewedStaleReasons;
      const authorBindings = response.claimBindings.filter(binding => binding.kind === "author_basis");
      const authorReasons = claimStatuses.filter(state => state.responseId === response.id && (state.status === "needs_review" || state.status === "unavailable"));
      const projectedReasons = [...new Set([...staleReasons, ...authorReasons.flatMap(state => state.reasons)])];
      const unverifiedClaims = authorBindings.length ? [...new Set([...response.unverifiedClaims,
        "句级关联仅核对所选来源、修改事实及作者对应确认；其余回复与科学解释仍未核验。 / Selected provenance and change facts do not establish the remaining reply or its scientific interpretation."])] : response.unverifiedClaims;
      const verified = authorBindings.length === 0 && response.claimBindings.length > 0 && !affected && projectedReasons.length === 0 && unverifiedClaims.length === 0 && response.claimBindings.every((binding) => {
        if (response.text.slice(binding.start, binding.end) !== binding.text) return false;
        return response.itemIds.some((id) => {
          const item = round.items.find((row) => row.id === id);
          if (!item) return false;
          if (binding.kind === "revision") return item.changes.some((change) => change.id === binding.referenceId && change.newRevisionId && change.receiptId &&
            !change.structuredTargets?.length && this.isCurrentRevisionBinding(change));
          if (binding.kind === "result") return item.resultRefs.some((ref) => resultsSourceId(ref) === binding.referenceId) && this.isCurrentResult(binding.referenceId, round);
          return item.evidenceRefs.some((ref) => kernelHash(ref) === binding.referenceId) && this.isCurrentEvidence(binding.referenceId, round);
        });
      });
      return { ...response, status: verified ? "verified" as const : (response.claimBindings.length || response.unverifiedClaims.length || affected ? "needs_calibration" as const : "draft" as const),
        staleReasons: projectedReasons, unverifiedClaims };
    });
    return { round: parseOpinionRound({ ...round, responses }), invalidations, availableMatrices: this.adoptedMatrices(), availableReproductions, reproductionStatuses,
      authorBasisStatuses, claimStatuses };
  }
  private isCurrentRevisionBinding(change: OpinionRevisionBinding) {
    try {
      this.matrixReceipt(change.artifactId, requireValue(change.newRevisionId), requireValue(change.receiptId));
      return true;
    } catch { return false; }
  }
  private isCurrentResult(sourceId: string, round: OpinionRound) {
    const ref = round.items.flatMap((item) => item.resultRefs).find((value) => resultsSourceId(value) === sourceId);
    if (!ref) return false;
    try { resolveResultsSource(this.runs, ref); return true; } catch { return false; }
  }
  private isCurrentEvidence(sourceId: string, round: OpinionRound) {
    const ref = round.items.flatMap((item) => item.evidenceRefs).find((value) => kernelHash(value) === sourceId);
    if (!ref) return false;
    try { this.actualSource(ref); return true; } catch { return false; }
  }
  private matrixBaseRound(provenance: ManagedOpinionProvenance) {
    if (provenance.kind !== "matrix") agentFail("matrix_not_adopted");
    const { snapshot } = this.readSnapshot(provenance.draftCandidateId);
    if ((snapshot.roundCandidateId ?? provenance.draftCandidateId) !== provenance.roundCandidateId ||
      snapshot.round.roundId !== provenance.roundId) agentFail("matrix_not_adopted");
    return snapshot.round;
  }
  private assertMatrixScope(provenance: ManagedOpinionProvenance, current: OpinionRound, scopeInput: readonly string[]) {
    if (provenance.kind !== "matrix" || !scopeInput.length || new Set(scopeInput).size !== scopeInput.length ||
      scopeInput.some((id) => !provenance.itemIds.includes(id))) agentFail("matrix_not_adopted");
    const matrixRound = this.matrixBaseRound(provenance);
    const currentComments = new Map(current.comments.map((comment) => [comment.id, comment]));
    const matrixComments = new Map(matrixRound.comments.map((comment) => [comment.id, comment]));
    const matrixItems = new Map(matrixRound.items.map((item) => [item.id, item]));
    const currentItems = new Map(current.items.map((item) => [item.id, item]));
    for (const id of scopeInput) {
      const before = matrixItems.get(id), now = currentItems.get(id);
      if (!before || !now) agentFail("matrix_not_adopted");
      const basis = (item: OpinionItem) => ({ id: item.id, commentId: item.commentId, parentItemId: item.parentItemId,
        sourceSpan: item.sourceSpan, summary: item.summary, category: item.category, target: item.target, disposition: item.disposition });
      if (!sameRef(basis(before), basis(now))) agentFail("matrix_not_adopted");
      // A matrix that names comparison evidence must describe exactly the
      // evidence used by each selected reply. Unselected items are unaffected.
      if (!sameRef(before.reproductionRefs ?? [], now.reproductionRefs ?? [])) agentFail("matrix_not_adopted");
      if (!sameRef((matrixRound.authorAssociations ?? []).filter(a => a.itemId === id), (current.authorAssociations ?? []).filter(a => a.itemId === id))) agentFail("matrix_not_adopted");
      const oldComment = matrixComments.get(before.commentId), comment = currentComments.get(now.commentId);
      if (!oldComment || !comment || !sameRef({ id: oldComment.id, text: oldComment.text, author: oldComment.author, date: oldComment.date, start: oldComment.start, end: oldComment.end },
        { id: comment.id, text: comment.text, author: comment.author, date: comment.date, start: comment.start, end: comment.end })) agentFail("matrix_not_adopted");
      if (now.disposition.kind === "pending") agentFail("relation_mismatch");
    }
    return matrixRound;
  }
  replySubmissions(view: OpinionView) {
    const sourceRound = this.readSnapshot(view.draftId).snapshot.round;
    return view.round.responses.map(response => {
      const selectedResponseIds = view.round.responses.filter(other => other.selected && other.itemIds.some(id => response.itemIds.includes(id))).map(other => other.id);
      const staleReasons = [...new Set([...response.staleReasons, ...view.invalidations.filter(entry =>
        entry.itemIds.some(id => response.itemIds.includes(id))).map(entry => entry.reason)])];
      let canReviewBasis = false;
      if (response.selected && staleReasons.length && view.draftId === this.latestDraftId(view.roundCandidateId)) {
        const sourceResponse = sourceRound.responses.find(row => row.id === response.id);
        if (sourceResponse) try {
          this.responseBasisEligibility(sourceRound, sourceResponse, view.reproductionStatuses);
          canReviewBasis = true;
        } catch (error) {
          if (!(error instanceof AgentFault) && !(error instanceof KernelFault) && !(error instanceof MaterialFault)) throw error;
        }
      }
      const applicableMatrices = view.availableMatrices.filter(matrix => {
        if (matrix.roundCandidateId !== view.roundCandidateId || matrix.roundId !== view.round.roundId) return false;
        try {
          const provenance = this.matrixReceipt(matrix.artifactId, matrix.revisionId, matrix.receiptId).read.material.opinions;
          if (provenance?.roundCandidateId !== view.roundCandidateId) return false;
          this.assertMatrixScope(provenance, view.round, response.itemIds);
          return true;
        } catch (error) {
          if (error instanceof AgentFault || error instanceof KernelFault || error instanceof MaterialFault) return false;
          throw error;
        }
      }).map(matrix => this.matrixChoice(matrix));
      return { responseId: response.id, itemIds: [...response.itemIds], selectedResponseIds,
        conflictingResponseIds: selectedResponseIds.filter(id => id !== response.id), staleReasons, canReviewBasis, applicableMatrices };
    });
  }

  private matrixChoice(matrix: OpinionAdoptedMatrixRef) {
    const { receipt } = this.matrixReceipt(matrix.artifactId, matrix.revisionId, matrix.receiptId);
    const draftVersion = this.readSnapshot(matrix.draftCandidateId).snapshot.round.version;
    return { ...matrix, adoptedAt: receipt.createdAt, draftVersion };
  }

  scopedReplyReviewResponseId(review: KernelReview, material: MaterialCandidate["material"]) {
    const intake = review.intake;
    if (intake?.connectionId !== "opinions" || intake.envelope.source.kind !== "host" ||
      intake.envelope.source.hostId !== "sestina-opinions" || !intake.envelope.source.invocationId.startsWith("replies:scoped:")) return null;
    if (review.projectId !== this.projectId || review.suggestion !== intake.envelope.suggestion.normalize("NFC")) agentFail("opinion_binding_changed");
    const suggestion = kernelRecord(JSON.parse(review.suggestion), ["kind", "roundCandidateId", "draftCandidateId", "preparedMaterialId", "itemIds", "reason", "scientificValidity", "responseId"]);
    agentId(suggestion.responseId);
    const p = material.opinions;
    if (suggestion.kind !== "opinion_replies" || p?.kind !== "replies" || suggestion.preparedMaterialId !== material.candidateId ||
      suggestion.roundCandidateId !== p.roundCandidateId || suggestion.draftCandidateId !== p.draftCandidateId || !sameRef(suggestion.itemIds, p.itemIds))
      agentFail("opinion_binding_changed");
    const snapshot = this.readSnapshot(p.draftCandidateId);
    if ((snapshot.snapshot.roundCandidateId ?? snapshot.candidate.id) !== p.roundCandidateId || snapshot.snapshot.round.roundId !== p.roundId)
      agentFail("opinion_binding_changed");
    const selected = snapshot.snapshot.round.responses.filter(response => response.selected && response.itemIds.some(id => p.itemIds.includes(id)));
    if (selected.length !== 1 || selected[0]?.id !== suggestion.responseId || selected[0].itemIds.length !== p.itemIds.length ||
      selected[0].itemIds.some(id => !p.itemIds.includes(id))) agentFail("opinion_response_scope");
    return suggestion.responseId;
  }

  pendingReplyReviews(view: OpinionView) {
    return this.replyReviewProjection(view).reviews;
  }

  pendingReplyReviewConflicts(view: OpinionView) {
    return this.replyReviewProjection(view).conflicts;
  }

  private replyReviewProjection(view: OpinionView) {
    return withMaterialVerificationMemo(this.db, this.projectId, `opinion-reply-reviews:${view.roundCandidateId}:${view.draftId}`, () => {
    const repositories = createKernelRepositories(this.db), headRevision = repositories.heads.get(this.projectId).revision;
    const conflicts: { reviewId: string; itemIds: string[]; reason: string }[] = [];
    const reviews = this.db.all<{ data: string }>("SELECT data FROM research_reviews WHERE project_id=? AND status NOT IN ('committed','disposed','cancelled') ORDER BY created_at,review_id", this.projectId).flatMap(row => {
      let review: KernelReview;
      try { review = parseKernelReview(JSON.parse(row.data)); } catch { return []; }
      if (review.projectId !== this.projectId || ["committed", "disposed", "cancelled"].includes(review.status) ||
        review.intake?.connectionId !== "opinions" || review.intake.envelope.source.kind !== "host" ||
        review.intake.envelope.source.hostId !== "sestina-opinions" ||
        !review.intake.envelope.source.invocationId.startsWith("replies:") ||
        review.suggestion !== review.intake.envelope.suggestion.normalize("NFC")) return [];
      let suggestion: Record<string, unknown>;
      try { suggestion = kernelRecord(JSON.parse(review.suggestion), ["kind", "roundCandidateId", "draftCandidateId", "preparedMaterialId", "itemIds", "reason", "scientificValidity", "responseId"]); }
      catch { return []; }
      if (suggestion.kind !== "opinion_replies" || suggestion.roundCandidateId !== view.roundCandidateId ||
        typeof suggestion.preparedMaterialId !== "string" || typeof suggestion.draftCandidateId !== "string") return [];
      let verifiedItemIds: string[] | undefined;
      try {
        const candidate = this.materials.candidate(suggestion.preparedMaterialId, true), p = candidate.material.opinions;
        if (p?.kind !== "replies" || !p.matrix || p.roundCandidateId !== view.roundCandidateId || p.roundId !== view.round.roundId ||
          p.draftCandidateId !== suggestion.draftCandidateId || !sameRef(p.itemIds, suggestion.itemIds) ||
          !p.itemIds.length || new Set(p.itemIds).size !== p.itemIds.length) agentFail("opinion_binding_changed");
        const snapshot = this.readSnapshot(p.draftCandidateId);
        if ((snapshot.snapshot.roundCandidateId ?? snapshot.candidate.id) !== p.roundCandidateId || snapshot.snapshot.round.roundId !== p.roundId)
          agentFail("opinion_binding_changed");
        if (p.itemIds.some(id => !snapshot.snapshot.round.items.some(item => item.id === id))) agentFail("opinion_binding_changed");
        verifiedItemIds = [...p.itemIds];
        const frozenResponses = snapshot.snapshot.round.responses.filter(response => response.selected && response.itemIds.some(id => p.itemIds.includes(id)));
        if (!frozenResponses.length || frozenResponses.some(response => response.itemIds.some(id => !p.itemIds.includes(id))) ||
          p.itemIds.some(id => !frozenResponses.some(response => response.itemIds.includes(id)))) agentFail("opinion_response_scope");
        const matrix = view.availableMatrices.find(row => row.artifactId === p.matrix?.artifactId && row.revisionId === p.matrix.revisionId && row.receiptId === p.matrix.receiptId);
        if (!matrix) agentFail("matrix_not_adopted");
        const matrixProvenance = this.matrixReceipt(matrix.artifactId, matrix.revisionId, matrix.receiptId).read.material.opinions;
        if (matrixProvenance?.roundCandidateId !== p.roundCandidateId) agentFail("matrix_not_adopted");
        this.assertMatrixScope(matrixProvenance, snapshot.snapshot.round, p.itemIds);
        if (review.effectDraft) {
          const payload = kernelRecord(review.effectDraft.payload, ["kind", "candidateId", "reason"]);
          if (review.effectDraft.effectKind !== "register_material" || payload.kind !== "register_material" || payload.candidateId !== candidate.id)
            agentFail("opinion_binding_changed");
        }
        this.validateMaterial(candidate.material);
        const scopedResponseId = this.scopedReplyReviewResponseId(review, candidate.material);
        const conflictReasons: string[] = [];
        try { this.validatePreparedMaterial(candidate.material, scopedResponseId); }
        catch (error) { conflictReasons.push(opinionSourceFailure(error)); }
        if (review.baseProjectStateRevision !== headRevision) conflictReasons.push("project_revision_changed");
        if (review.status === "stale" || review.effectDraft?.invalidated) conflictReasons.push(review.staleReason ?? "review_stale");
        return [{ reviewId: review.id, candidateId: candidate.id, draftId: p.draftCandidateId, draftVersion: snapshot.snapshot.round.version,
          roundId: p.roundId, responseIds: frozenResponses.map(response => response.id), scopedResponseId, itemIds: [...p.itemIds], matrix: this.matrixChoice(matrix),
          frozenResponses, frozenAuthorAssociations: (snapshot.snapshot.round.authorAssociations ?? []).filter(association => p.itemIds.includes(association.itemId)),
          matchesCurrentDraft: view.draftId === p.draftCandidateId, canContinue: conflictReasons.length === 0, conflictReasons: [...new Set(conflictReasons)] }];
      } catch (error) {
        if (error instanceof AgentFault || error instanceof KernelFault || error instanceof MaterialFault) {
          if (verifiedItemIds) conflicts.push({ reviewId: review.id, itemIds: verifiedItemIds, reason: opinionSourceFailure(error) });
          return [];
        }
        throw error;
      }
    });
    return { reviews, conflicts };
    });
  }
  private currentMappedComment(round: OpinionRound, item: OpinionItem) {
    const comments = round.comments as unknown as OpinionCommentRecord[];
    const byId = new Map<string, OpinionCommentRecord>(comments.map((comment) => [comment.id, comment] as const));
    let comment: OpinionCommentRecord | undefined = byId.get(item.commentId);
    if (!comment) return undefined;
    const sourceUpdates = round.sourceUpdates as unknown as OpinionSourceUpdateRecord[];
    for (const update of sourceUpdates) {
      const current: OpinionCommentRecord = requireValue(comment);
      if (!current.sourceRef) continue;
      if (update.artifactId !== current.sourceRef.artifactId || update.fromRevisionId !== current.sourceRef.revisionId) continue;
      const entry: OpinionSourceUpdateRecord["entries"][number] | undefined = update.entries.find((row) => row.oldCommentIds.includes(current.id));
      if (!entry) continue;
      if (entry.status !== "exact_preserved" || entry.oldCommentIds.length !== 1 || entry.newCommentIds.length !== 1) return undefined;
      const nextId: string | undefined = entry.newCommentIds[0];
      const next: OpinionCommentRecord | undefined = nextId === undefined ? undefined : byId.get(nextId);
      if (!next) return undefined;
      if (next.text !== current.text || next.sourceRef?.artifactId !== update.artifactId || next.sourceRef.revisionId !== update.toRevisionId)
        return undefined;
      comment = next;
    }
    const current: OpinionCommentRecord = requireValue(comment);
    return current.sourceStatus === "current" ? current : undefined;
  }
  private latestDraftId(roundCandidateId: string) {
    return this.latestDrafts().get(roundCandidateId)?.id ?? roundCandidateId;
  }
  private latestDrafts() {
    return withMaterialVerificationMemo(this.db, this.projectId, "opinion-latest-drafts", () => this.readLatestDrafts());
  }
  private readLatestDrafts() {
    // Select the newest snapshot from its own verified bytes first. Candidate
    // dependency validation happens when the selected snapshot is loaded.
    // Otherwise an unavailable bound source could silently make an older
    // snapshot look like the current draft.
    const rows = this.db.all<{ candidate_id: string; data: string }>("SELECT candidate_id,data FROM research_material_candidates WHERE project_id=? AND status<>'forgotten' AND request_id LIKE 'opinions:%' ORDER BY rowid", this.projectId);
    const latest = new Map<string, { id: string; version: number; createdAt: string; manuscript: OpinionRound["manuscript"] }>();
    for (const row of rows) {
      const candidate = kernelRecord(JSON.parse(row.data), ["id", "projectId", "material", "createdAt"]);
      if (candidate.id !== row.candidate_id || candidate.projectId !== this.projectId) throw new KernelFault("corrupt_state");
      kernelText(candidate.createdAt, 64);
      const material = parseManagedMaterial(candidate.material);
      if (material.candidateId !== candidate.id) throw new KernelFault("corrupt_state");
      const snapshot = snapshotValue(JSON.parse(this.materials.blob(material.parsed.digest, material.parsed.bytes).toString("utf8")), this.projectId);
      const root = snapshot.roundCandidateId ?? row.candidate_id;
      const prior = latest.get(root);
      if (!prior || snapshot.round.version > prior.version ||
          (snapshot.round.version === prior.version && candidate.createdAt.localeCompare(prior.createdAt) >= 0))
        latest.set(root, { id: row.candidate_id, version: snapshot.round.version, createdAt: candidate.createdAt, manuscript: snapshot.round.manuscript });
    }
    return latest;
  }
  private pendingAuthorReplySuggestions(roundCandidateId: string, responses: OpinionResponse[]): OpinionView["replySuggestions"] {
    const pending: OpinionView["replySuggestions"] = {};
    const modelResponses = responses.filter(response => response.id.startsWith(piReplyIdPrefix));
    const runIds = new Set(modelResponses.map(response => response.id.split(":")[1]).filter((id): id is string => Boolean(id)));
    const responseIds = new Set(modelResponses.map(response => response.id));
    for (const runId of runIds) {
      const run = this.runs.read(runId), workflow = run.scope.workflow;
      if (run.forgotten || run.status !== "completed" || workflow?.kind !== "opinion_reply" || workflow.config.roundCandidateId !== roundCandidateId) continue;
      const context = opinionTaskAuthorContext(workflow.config);
      if (!context) continue;
      for (const candidate of this.runs.repository.records(runId, "candidate")) {
        if (candidate.payload.name !== "opinion-reply.json" || candidate.payload.status !== "indexed" || candidate.goalRevision !== run.goalRevision) continue;
        const applied = kernelHash({ roundCandidateId, runId, agentCandidateId: candidate.id });
        if (!this.materials.byRequest(`opinions:reply-candidate:${applied}`)) continue;
        const output = parseStoredOpinionReplyOutput(JSON.parse(this.runs.candidateText(runId, candidate.id)));
        for (const response of output.responses) {
          const id = piReplyResponseId(runId, candidate.id, response.id);
          if (!responseIds.has(id) || !response.authorBasisSuggestions?.length) continue;
          const undecided = response.authorBasisSuggestions.filter(suggestion =>
            !this.materials.byRequest(`opinions:${suggestionDecisionKey("confirm", roundCandidateId, id, suggestion)}`) &&
            !this.materials.byRequest(`opinions:${suggestionDecisionKey("dismiss", roundCandidateId, id, suggestion)}`));
          if (!undecided.length) continue;
          // A historical draft remains readable after a different grant or source
          // invalidates its pending proposals. Verification is repeated on apply.
          try {
            const reads = this.runs.opinionAuthorCandidateCoverage(run, candidate);
            const suggestions = undecided.filter(suggestion => authorReplySuggestionRead(response, suggestion, context, reads));
            if (suggestions.length) pending[id] = { runId, candidateId: candidate.id, suggestions };
          } catch (error) {
            if (!(error instanceof AgentFault) && !(error instanceof KernelFault)) throw error;
          }
        }
      }
    }
    return pending;
  }
  private view(roundCandidateId: string, requestedDraftId?: string) {
    return withMaterialVerificationScope(this.db, this.projectId, () =>
      withMaterialVerificationMemo(this.db, this.projectId, "opinion-view:" + JSON.stringify([roundCandidateId, requestedDraftId]), () =>
        this.projectView(roundCandidateId, requestedDraftId)));
  }
  private projectView(roundCandidateId: string, requestedDraftId?: string) {
    const candidateId = requestedDraftId ?? this.latestDraftId(roundCandidateId);
    const { candidate, snapshot } = this.readSnapshot(candidateId);
    const manuscriptTitle = snapshot.round.manuscript.structured ? this.structuredBaseline({ ...snapshot.round.manuscript.structured,
      artifactId: snapshot.round.manuscript.artifactId, revisionId: snapshot.round.manuscript.revisionId }).read.manuscript.title : undefined;
    if (snapshot.round.comments.some((comment) => comment.docxOrigin)) {
      this.manuscriptSource(snapshot.round.manuscript);
      snapshot.round.comments.filter((comment) => comment.docxOrigin).forEach((comment) => { this.assertCommentSource(comment); });
    }
    const projected = this.projectRound(snapshot.round);
    const actualRoot = snapshot.roundCandidateId ?? candidate.id;
    if (actualRoot !== roundCandidateId) agentFail("relation_mismatch");
    const previewHash = kernelHash({ round: projected.round, invalidations: projected.invalidations, availableMatrices: projected.availableMatrices,
      availableReproductions: projected.availableReproductions, reproductionStatuses: projected.reproductionStatuses,
      ...(snapshot.round.authorAssociations?.length ? { authorBasisStatuses: projected.authorBasisStatuses, claimStatuses: projected.claimStatuses } : {}) });
    const replySuggestions = this.pendingAuthorReplySuggestions(roundCandidateId, projected.round.responses);
    return { candidateId: roundCandidateId, roundCandidateId, draftId: candidate.id, previewHash, ...projected, replySuggestions,
      ...(manuscriptTitle ? { manuscriptTitle } : {}) };
  }

  async open(input: unknown) {
    const v = kernelRecord(input, ["requestId", "manuscript", "comments"]);
    agentId(v.requestId);
    const manuscript = kernelRecord(v.manuscript, ["artifactId", "revisionId", "manuscriptId", "draftId", "receiptId"]);
    agentId(manuscript.artifactId); agentId(manuscript.revisionId);
    const source = this.materials.read({ artifactId: manuscript.artifactId, revisionId: manuscript.revisionId });
    const structured = manuscript.manuscriptId === undefined && manuscript.draftId === undefined && manuscript.receiptId === undefined ? undefined : (() => {
      agentId(manuscript.manuscriptId); agentId(manuscript.draftId); agentId(manuscript.receiptId);
      const baseline = this.structuredBaseline({ manuscriptId: manuscript.manuscriptId, draftId: manuscript.draftId,
        artifactId: manuscript.artifactId, revisionId: manuscript.revisionId, receiptId: manuscript.receiptId });
      return { manuscriptId: manuscript.manuscriptId, draftId: manuscript.draftId, receiptId: manuscript.receiptId,
        documentDigest: kernelHash(baseline.read.manuscript) };
    })();
    if (source.newerRevisionId && !structured) agentFail("revision_baseline_changed");
    if (!Array.isArray(v.comments) || !v.comments.length || v.comments.length > 128) agentFail("invalid_record");
    const comments: OpinionComment[] = v.comments.map((raw) => {
      const row = kernelRecord(raw, ["sourceRef", "start", "end", "author", "date", "text", "docxOrigin"]);
      if (row.sourceRef === null && row.docxOrigin !== undefined) {
        kernelText(row.text, 2_097_152); agentInt(row.start); agentInt(row.end);
        if (row.start !== 0 || row.end !== row.text.length) agentFail("invalid_record");
        if (row.author !== undefined && row.author !== null) kernelText(row.author, 512);
        if (row.date !== undefined && row.date !== null) kernelText(row.date, 256);
        const origin = row.docxOrigin as OpinionDocxCommentOrigin;
        const id = `opn_comment_${kernelHash({ snapshotCandidateId: origin.snapshotCandidateId, snapshotId: origin.snapshotId, commentId: origin.commentId, fileDigest: origin.fileDigest }).slice(0, 24)}`;
        return { id, text: row.text, author: row.author ?? null, date: row.date ?? null, sourceRef: null, start: 0, end: row.text.length,
          sourceStatus: "current", supersededBy: null, docxOrigin: origin };
      }
      const ref = parseOpinionSourceRef(row.sourceRef), actual = this.actualSource(ref);
      agentInt(row.start); agentInt(row.end);
      if (row.end <= row.start || row.end > ref.locator.end - ref.locator.start) agentFail("revision_out_of_bounds");
      const text = actual.text.slice(row.start, row.end);
      if (text.length === 0 || text.length !== row.end - row.start) agentFail("invalid_record");
      if (row.author !== undefined && row.author !== null) kernelText(row.author, 512);
      if (row.date !== undefined && row.date !== null) kernelText(row.date, 256);
      return { id: opinionCommentId(ref, row.start, row.end, text), text, author: (row.author) ?? null,
        date: (row.date) ?? null, sourceRef: ref, start: row.start, end: row.end, sourceStatus: "current", supersededBy: null };
    });
    const requestKey = structured || comments.some((comment) => comment.docxOrigin)
      ? `opinions:index:${manuscript.artifactId.slice(5)}:${manuscript.revisionId.slice(5)}:${kernelHash({ requestId: v.requestId, comments: comments.map((comment) => comment.id) }).slice(0, 20)}`
      : `opinions:${v.requestId}`;
    const prior = this.materials.byRequest(requestKey);
    if (prior) return this.read({ candidateId: prior.id });
    const round: OpinionRound = parseOpinionRound({ format: "sestina-opinion-round", schemaVersion: "1.0.0", projectId: this.projectId,
      roundId: `opn_round_${kernelHash({ projectId: this.projectId, requestId: v.requestId }).slice(0, 24)}`, version: 1, previousDraftId: null,
      manuscript: { artifactId: manuscript.artifactId, revisionId: manuscript.revisionId,
        originalDigest: source.material.original.digest, parsedDigest: source.material.parsed.digest, ...(structured ? { structured } : {}) }, comments, items: [],
      unprocessed: comments.map((comment) => ({ id: `opn_unprocessed_${kernelHash({ commentId: comment.id, text: comment.text }).slice(0, 20)}`,
        commentId: comment.id, start: 0, end: comment.text.length, text: comment.text, reason: "Not yet decomposed; model proposals do not establish that all requirements were found." })), responses: [] });
    const docxTextBytes = round.comments.reduce((total, comment) => {
      const origin = comment.docxOrigin;
      return origin ? total + Buffer.byteLength(comment.text, "utf8") + Buffer.byteLength(origin.externalQuote, "utf8") +
        origin.externalState.replies.reduce((sum, reply) => sum + Buffer.byteLength(reply.text, "utf8"), 0) : total;
    }, 0);
    if (docxTextBytes > 8 * 1024 * 1024) agentFail("invalid_record");
    // An open request is immutable and idempotent; subsequent snapshots retain this candidate as roundCandidateId.
    const candidate = this.materials.intake({ requestId: requestKey, name: "意见轮次草稿.json", mode: "text",
      text: JSON.stringify({ format: "sestina-opinion-round-snapshot", schemaVersion: "1.0.0", projectId: this.projectId, roundCandidateId: null, round }),
      derivedFromCandidateIds: stableUnique([source.material.candidateId, ...this.commentCandidateIds(comments)], (id) => id) });
    const saved = await candidate;
    const view = this.view(saved.id, saved.id);
    view.round.comments.forEach((comment) => { this.assertCommentSource(comment); });
    return view;
  }

  read(input: unknown) {
    return withMaterialVerificationScope(this.db, this.projectId, () => {
      const v = kernelRecord(input, ["candidateId", "draftId"]);
      agentId(v.candidateId);
      if (v.draftId !== undefined) agentId(v.draftId);
      const rootSnapshot = this.readSnapshot(v.candidateId);
      const root = rootSnapshot.snapshot.roundCandidateId ?? rootSnapshot.candidate.id;
      return this.view(root, v.draftId);
    });
  }

  async saveFollowUp(input: unknown, actorId: string): Promise<OpinionView> {
    const v = kernelRecord(input, ["candidateId", "expectedDraftId", "itemId", "action", "reason", "requestId"]);
    const candidateId = requiredId(v.candidateId), expectedDraftId = requiredId(v.expectedDraftId),
      itemId = requiredId(v.itemId), requestId = requiredId(v.requestId);
    agentId(actorId);
    if (v.action !== "end" && v.action !== "resume") agentFail("invalid_record");
    const reason = v.reason === undefined ? "" : requiredText(v.reason, 4096, true);
    const requestKey = `follow-up-decision:${requestId}`;
    const prepared = withMaterialVerificationScope(this.db, this.projectId, () => {
      const root = this.readSnapshot(candidateId), roundCandidateId = root.snapshot.roundCandidateId ?? root.candidate.id;
      const inputDigest = kernelHash({ roundCandidateId, expectedDraftId, itemId, action: v.action, reason, actorId });
      const prior = this.materials.byRequest(`opinions:${requestKey}`);
      if (prior) {
        const snapshot = this.readSnapshot(prior.id).snapshot;
        if (snapshot.roundCandidateId !== roundCandidateId || snapshot.round.previousDraftId !== expectedDraftId ||
          snapshot.authorOperation?.kind !== "follow_up" || snapshot.authorOperation.inputDigest !== inputDigest)
          agentFail("idempotency_conflict");
        return { kind: "previous", view: this.view(roundCandidateId) } as const;
      }
      if (this.latestDraftId(roundCandidateId) !== expectedDraftId) agentFail("stale_revision");
      const base = this.readSnapshot(expectedDraftId);
      if ((base.snapshot.roundCandidateId ?? base.candidate.id) !== roundCandidateId ||
        !base.snapshot.round.items.some(item => item.id === itemId)) agentFail("relation_mismatch");
      const history = base.snapshot.round.followUpHistory ?? [];
      const last = history.filter(entry => entry.itemId === itemId).at(-1);
      if ((last?.action === "end") === (v.action === "end")) agentFail("illegal_transition");
      const availableReplies = this.followUpRepliesFor(roundCandidateId, itemId).replies.map(reply => ({
        artifactId: reply.artifactId, revisionId: reply.revisionId, receiptId: reply.receiptId, responseId: reply.responseId,
      }));
      return { kind: "new", roundCandidateId, inputDigest, base, history, availableReplies } as const;
    });
    if (prepared.kind === "previous") return prepared.view;
    const { roundCandidateId, inputDigest, base, history, availableReplies } = prepared;
    const write = async (decidedAt: string) => {
      const decision = { itemId, action: v.action, decidedAt, actorId, ...(reason ? { reason } : {}), availableReplies };
      const next = parseOpinionRound({ ...base.snapshot.round, version: base.snapshot.round.version + 1,
        previousDraftId: expectedDraftId, followUpHistory: [...history, decision] });
      const saved = await this.writeSnapshot(next, requestKey, roundCandidateId, [expectedDraftId], () => {
        if (this.latestDraftId(roundCandidateId) !== expectedDraftId) agentFail("stale_revision");
      }, { kind: "follow_up", inputDigest }, decidedAt);
      return this.view(roundCandidateId, saved.id);
    };
    const decidedAt = this.materials.intakeIntentCreatedAt(`opinions:${requestKey}`) ?? new Date().toISOString();
    try {
      return await write(decidedAt);
    } catch (error) {
      if (!(error instanceof KernelFault) || error.code !== "idempotency_conflict") throw error;
      const committed = this.materials.byRequest(`opinions:${requestKey}`);
      if (committed) {
        const snapshot = this.readSnapshot(committed.id).snapshot;
        if (snapshot.roundCandidateId !== roundCandidateId || snapshot.authorOperation?.kind !== "follow_up" ||
          snapshot.authorOperation.inputDigest !== inputDigest) throw error;
        return this.view(roundCandidateId);
      }
      const intentTime = this.materials.intakeIntentCreatedAt(`opinions:${requestKey}`);
      if (!intentTime || intentTime === decidedAt) throw error;
      return write(intentTime);
    }
  }
  /** Append only previously verified Word follow-ups and thread state observations. */
  async appendWordFollowUps(input: { candidateId: string; draftId: string; comments: OpinionComment[]; state?: OpinionWordThreadState }) {
    const current = this.read({ candidateId: input.candidateId });
    if (current.roundCandidateId !== input.candidateId) agentFail("relation_mismatch");
    const additions = input.comments.filter(comment => {
      const existing = current.round.comments.find(row => row.id === comment.id);
      if (!existing) return true;
      if (!existing.followUp || !comment.followUp || existing.text !== comment.text ||
          existing.followUp.originalItemId !== comment.followUp.originalItemId ||
          existing.followUp.rootDurableId !== comment.followUp.rootDurableId ||
          existing.followUp.followUpDurableId !== comment.followUp.followUpDurableId) agentFail("idempotency_conflict");
      return false;
    });
    const existingState = input.state && current.round.wordThreadStates?.find(state => state.id === input.state?.id);
    if (existingState && input.state && (existingState.sent.digest !== input.state.sent.digest || existingState.returned.digest !== input.state.returned.digest ||
        existingState.itemId !== input.state.itemId || kernelHash(existingState.reply) !== kernelHash(input.state.reply))) agentFail("idempotency_conflict");
    const state = existingState ? undefined : input.state;
    if (!additions.length && !state) return current;
    if (current.draftId !== input.draftId) agentFail("stale_revision");
    if (new Set(additions.map(comment => comment.id)).size !== additions.length) agentFail("invalid_record");
    additions.forEach(comment => { this.assertCommentSource(comment); });
    const next = parseOpinionRound({ ...current.round, version: current.round.version + 1, previousDraftId: current.draftId,
      ...(state ? { wordThreadStates: [...(current.round.wordThreadStates ?? []), state] } : {}),
      comments: [...current.round.comments, ...additions],
      items: [...current.round.items, ...additions.map(comment => ({
        id: `opn_item_${kernelHash({ commentId: comment.id, reason: "word_follow_up" }).slice(0, 32)}`,
        commentId: comment.id, parentItemId: null, sourceSpan: { start: 0, end: comment.text.length, text: comment.text },
        summary: "", category: null, target: { status: "needs_confirmation" },
        disposition: { kind: "pending", reason: "" }, workStatus: "not_started",
        taskLinks: [], changes: [], evidenceRefs: [], resultRefs: [],
      }))],
      responses: [...current.round.responses, ...additions.map(comment => ({
        id: `opn_response_${kernelHash({ commentId: comment.id, reason: "word_follow_up" }).slice(0, 32)}`,
        itemIds: [`opn_item_${kernelHash({ commentId: comment.id, reason: "word_follow_up" }).slice(0, 32)}`],
        selected: false, text: "", status: "draft", staleReasons: [], claimBindings: [], unverifiedClaims: [],
      }))],
    });
    const requestKey = `word-follow-up:${kernelHash({ candidateId: current.roundCandidateId, ids: additions.map(row => row.id).sort(), ...(state ? { stateId: state.id } : {}) })}`;
    const saved = await this.writeSnapshot(next, requestKey, current.roundCandidateId, [current.draftId], () => {
      if (this.latestDraftId(current.roundCandidateId) !== current.draftId) agentFail("stale_revision");
    });
    return this.view(current.roundCandidateId, saved.id);
  }
  listRounds(manuscriptArtifacts?: ReadonlySet<string>) {
    return withMaterialVerificationScope(this.db, this.projectId, () => {
      const views = [...this.latestDrafts()].filter(([, latest]) => !manuscriptArtifacts || manuscriptArtifacts.has(latest.manuscript.artifactId)).map(([root, latest]) => {
        try { return this.view(root, latest.id); }
        catch (error) {
          const code = opinionSourceFailure(error);
          if (code !== "material_unavailable" && code !== "receipt_missing" && code !== "source_missing" &&
            code !== "receipt_mismatch" && code !== "source_changed" && code !== "material_blob_missing" && code !== "material_blob_changed") throw error;
          const { artifactId, revisionId } = latest.manuscript;
          return { candidateId: root, roundCandidateId: root, draftId: null, previewHash: null,
            round: { manuscript: { artifactId, revisionId }, version: latest.version } as unknown as OpinionRound,
            invalidations: [], availableMatrices: [], status: "unavailable" as const, unavailableReason: code };
        }
      });
      const known = new Set(views.map((view) => view.candidateId)), forgotten = this.db.all<{ candidate_id: string; request_id: string }>(
        "SELECT candidate_id,request_id FROM research_material_candidates WHERE project_id=? AND status='forgotten' AND request_id LIKE 'opinions:index:%' ORDER BY rowid", this.projectId);
      for (const row of forgotten) {
        const match = /^opinions:index:([a-zA-Z0-9_-]{1,64}):([a-zA-Z0-9_-]{1,64}):[a-f0-9]{20}$/.exec(row.request_id);
        if (!match || known.has(row.candidate_id)) continue;
        const artifactId = `rart_${match[1]}`, revisionId = `rrev_${match[2]}`;
        if (manuscriptArtifacts && !manuscriptArtifacts.has(artifactId)) continue;
        try { agentId(artifactId); agentId(revisionId); } catch { continue; }
        views.push({ candidateId: row.candidate_id, roundCandidateId: row.candidate_id, draftId: null, previewHash: null,
          round: { manuscript: { artifactId, revisionId }, version: 0 } as unknown as OpinionRound,
          invalidations: [], availableMatrices: [], status: "unavailable", unavailableReason: "bound_source_forgotten" });
      }
      return views;
    });
  }
  private sourceRefreshState(input: unknown, withCommit: boolean) {
    const keys = ["candidateId", "draftId", "source", "comments", ...(withCommit ? ["requestId", "previewHash", "mappings"] : [])];
    const v = kernelRecord(input, keys);
    agentId(v.candidateId); agentId(v.draftId);
    const roundCandidateId = requiredId(v.candidateId), draftId = requiredId(v.draftId);
    if (draftId !== this.latestDraftId(roundCandidateId)) agentFail("stale_revision");
    const loaded = this.readSnapshot(draftId);
    if ((loaded.snapshot.roundCandidateId ?? loaded.candidate.id) !== roundCandidateId) agentFail("relation_mismatch");
    const source = kernelRecord(v.source, ["artifactId", "revisionId"]);
    agentId(source.artifactId); agentId(source.revisionId);
    const artifactId = requiredId(source.artifactId), revisionId = requiredId(source.revisionId);
    const sourceRead = this.materials.read({ artifactId, revisionId });
    if (sourceRead.newerRevisionId) agentFail("revision_baseline_changed");
    const artifact = this.materials.list().artifacts.find((row) => row.id === artifactId);
    const newRevision = artifact?.revisions.find((row) => row.id === revisionId);
    if (!artifact || artifact.tombstone || !newRevision) agentFail("source_missing");
    const round = loaded.snapshot.round;
    const priorUpdate = round.sourceUpdates.filter((entry) => entry.artifactId === artifactId).at(-1);
    const currentComments = round.comments.filter((comment) => comment.sourceStatus === "current" && comment.sourceRef?.artifactId === artifactId);
    const oldRevisions = [...new Set(currentComments.flatMap((comment) => comment.sourceRef ? [comment.sourceRef.revisionId] : []))];
    const fromRevisionId = priorUpdate?.toRevisionId ?? (oldRevisions.length === 1 ? oldRevisions[0] : null);
    if (!fromRevisionId || (oldRevisions.length && (oldRevisions.length !== 1 || oldRevisions[0] !== fromRevisionId))) agentFail("relation_mismatch");
    if (fromRevisionId === revisionId) agentFail("revision_baseline_changed");
    const revisionIds = new Set<string>();
    let cursor: (typeof newRevision) | undefined = newRevision;
    while (cursor !== undefined) {
      revisionIds.add(cursor.id);
      if (!cursor.parentRevisionId) break;
      const parentId: string = cursor.parentRevisionId;
      cursor = artifact.revisions.find((row) => row.id === parentId);
    }
    if (!revisionIds.has(fromRevisionId)) agentFail("relation_mismatch");
    const old = currentComments.filter((comment) => comment.sourceRef?.revisionId === fromRevisionId);
    if (!Array.isArray(v.comments) || v.comments.length > 128) agentFail("invalid_record");
    const incoming = (v.comments as unknown[]).map((raw): OpinionComment => {
      const row = kernelRecord(raw, ["sourceRef", "start", "end", "author", "date"]);
      const ref = parseOpinionSourceRef(row.sourceRef);
      if (ref.artifactId !== artifactId || ref.revisionId !== revisionId) agentFail("relation_mismatch");
      const actual = this.actualSource(ref);
      agentInt(row.start); agentInt(row.end);
      if (row.end <= row.start || row.end > actual.text.length || !isExactUtf16Boundary(actual.text, row.start) ||
        !isExactUtf16Boundary(actual.text, row.end)) agentFail("revision_out_of_bounds");
      const text = actual.text.slice(row.start, row.end);
      if (!text) agentFail("invalid_record");
      const author = row.author ?? null, date = row.date ?? null;
      if (author !== null) kernelText(author, 512);
      if (date !== null) kernelText(date, 256);
      return { id: opinionCommentId(ref, row.start, row.end, text), text, author, date, sourceRef: ref,
        start: row.start, end: row.end, sourceStatus: "current", supersededBy: null };
    });
    if (new Set(incoming.map((comment) => comment.id)).size !== incoming.length) agentFail("invalid_record");
    const groups = this.sourceRefreshGroups(old, incoming);
    const exactMappings = groups.filter((group) => group.status === "exact_unique").map((group) => ({
      oldCommentId: requireValue(group.oldCommentIds[0]), newCommentId: requireValue(group.newCommentIds[0]),
    }));
    const previewHash = kernelHash({ roundCandidateId, draftId, source: { artifactId, revisionId }, comments: incoming, groups, exactMappings });
    return { v, roundCandidateId, draftId, loaded, round, artifactId, revisionId, fromRevisionId, old, incoming, groups, exactMappings, previewHash };
  }
  private sourceRefreshGroups(oldComments: readonly OpinionComment[], newComments: readonly OpinionComment[]): OpinionSourceRefreshGroup[] {
    const oldByText = new Map<string, OpinionComment[]>(), newByText = new Map<string, OpinionComment[]>();
    for (const comment of oldComments) oldByText.set(comment.text, [...(oldByText.get(comment.text) ?? []), comment]);
    for (const comment of newComments) newByText.set(comment.text, [...(newByText.get(comment.text) ?? []), comment]);
    const projections = (comments: readonly OpinionComment[]) => comments.map(({ id, text, author, date, sourceRef, start, end }) => ({ id, text, author, date, sourceRef, start, end }));
    const groups: OpinionSourceRefreshGroup[] = [];
    const allTexts = new Set([...oldByText.keys(), ...newByText.keys()]);
    for (const text of allTexts) {
      const old = oldByText.get(text) ?? [], next = newByText.get(text) ?? [];
      if (old.length === 1 && next.length === 1) groups.push({ status: "exact_unique", oldCommentIds: [requireValue(old[0]).id], newCommentIds: [requireValue(next[0]).id],
        oldComments: projections(old), newComments: projections(next) });
      else if (old.length && next.length) groups.push({ status: "ambiguous", oldCommentIds: old.map((comment) => comment.id), newCommentIds: next.map((comment) => comment.id),
        oldComments: projections(old), newComments: projections(next) });
      else if (old.length) groups.push({ status: "removed", oldCommentIds: old.map((comment) => comment.id), newCommentIds: [], oldComments: projections(old), newComments: [] });
      else groups.push({ status: "added", oldCommentIds: [], newCommentIds: next.map((comment) => comment.id), oldComments: [], newComments: projections(next) });
    }
    return groups;
  }
  previewSourceRefresh(input: unknown): OpinionSourceRefreshPreview {
    const state = this.sourceRefreshState(input, false);
    return { candidateId: state.roundCandidateId, roundCandidateId: state.roundCandidateId, draftId: state.draftId,
      previewHash: state.previewHash, source: { artifactId: state.artifactId, revisionId: state.revisionId }, groups: state.groups, exactMappings: state.exactMappings };
  }
  async refreshSource(input: unknown) {
    const inputValue = kernelRecord(input, ["candidateId", "draftId", "source", "comments", "requestId", "previewHash", "mappings"]);
    agentId(inputValue.candidateId); agentId(inputValue.draftId); agentId(inputValue.requestId); kernelText(inputValue.previewHash, 128);
    const mappings = (Array.isArray(inputValue.mappings) ? inputValue.mappings : agentFail("invalid_record")).map((raw): OpinionSourceRefreshMapping => {
      const row = kernelRecord(raw, ["oldCommentId", "newCommentId", "mode"]);
      kernelText(row.oldCommentId, 128); kernelText(row.newCommentId, 128);
      if (row.mode !== "preserve_exact" && row.mode !== "relate_changed") agentFail("invalid_record");
      return row as unknown as OpinionSourceRefreshMapping;
    });
    if (mappings.length > 128 || new Set(mappings.map((mapping) => mapping.oldCommentId)).size !== mappings.length ||
      new Set(mappings.map((mapping) => mapping.newCommentId)).size !== mappings.length) agentFail("invalid_record");
    const requestId = requiredId(inputValue.requestId);
    const requestKey = `opinions:source-refresh:${requestId}`;
    const updateId = `opn_source_update_${kernelHash({ requestId: inputValue.requestId, candidateId: inputValue.candidateId,
      draftId: inputValue.draftId, source: inputValue.source, comments: inputValue.comments, previewHash: inputValue.previewHash, mappings }).slice(0, 24)}`;
    const prior = this.materials.byRequest(requestKey);
    if (prior) {
      const snapshot = snapshotValue(JSON.parse(this.materials.blob(prior.material.parsed.digest, prior.material.parsed.bytes).toString("utf8")), this.projectId);
      if (snapshot.roundCandidateId !== inputValue.candidateId || !snapshot.round.sourceUpdates.some((update) => update.id === updateId)) agentFail("idempotency_conflict");
      return this.view(inputValue.candidateId);
    }
    const state = this.sourceRefreshState(inputValue, true), v = state.v;
    if (v.previewHash !== state.previewHash) agentFail("preview_changed");
    const oldById = new Map(state.old.map((comment) => [comment.id, comment])), newById = new Map(state.incoming.map((comment) => [comment.id, comment]));
    const exactPairs = new Set(state.exactMappings.map((pair) => `${pair.oldCommentId}\0${pair.newCommentId}`));
    for (const mapping of mappings) {
      const old = oldById.get(mapping.oldCommentId), next = newById.get(mapping.newCommentId);
      if (!old || !next) agentFail("relation_mismatch");
      const exact = exactPairs.has(`${mapping.oldCommentId}\0${mapping.newCommentId}`);
      if ((mapping.mode === "preserve_exact" && (!exact || old.text !== next.text)) ||
        (mapping.mode === "relate_changed" && old.text === next.text)) agentFail("relation_mismatch");
    }
    const entries: OpinionSourceUpdateRecord["entries"] = [];
    const consumedOld = new Set<string>(), consumedNew = new Set<string>();
    for (const mapping of mappings) {
      consumedOld.add(mapping.oldCommentId); consumedNew.add(mapping.newCommentId);
      entries.push({ id: `opn_source_entry_${kernelHash(mapping).slice(0, 20)}`,
        status: mapping.mode === "preserve_exact" ? "exact_preserved" : "changed_pending",
        oldCommentIds: [mapping.oldCommentId], newCommentIds: [mapping.newCommentId],
        reason: mapping.mode === "preserve_exact" ? "Author confirmed the unique literal match; prior item disposition is retained." : "Author linked changed source text; disposition must be confirmed again." });
    }
    for (const group of state.groups) {
      if (group.status === "exact_unique") {
        const oldId = requireValue(group.oldCommentIds[0]), newId = requireValue(group.newCommentIds[0]);
        if (!consumedOld.has(oldId) && !consumedNew.has(newId)) {
          consumedOld.add(oldId); consumedNew.add(newId);
          entries.push({ id: `opn_source_entry_${kernelHash({ oldId, newId }).slice(0, 20)}`, status: "exact_unconfirmed_pending",
            oldCommentIds: [oldId], newCommentIds: [newId], reason: "An exact unique match was available but the author did not confirm disposition carryover." });
        }
      } else if (group.status === "ambiguous") {
        const oldIds = group.oldCommentIds.filter((id) => !consumedOld.has(id)), newIds = group.newCommentIds.filter((id) => !consumedNew.has(id));
        if (oldIds.length && newIds.length) {
          oldIds.forEach((id) => consumedOld.add(id)); newIds.forEach((id) => consumedNew.add(id));
          entries.push({ id: `opn_source_entry_${kernelHash({ oldIds, newIds }).slice(0, 20)}`, status: "ambiguous_pending",
            oldCommentIds: oldIds, newCommentIds: newIds, reason: "Repeated literal text does not establish correspondence." });
        }
      }
    }
    const remainingOld = state.old.filter((comment) => !consumedOld.has(comment.id)), remainingNew = state.incoming.filter((comment) => !consumedNew.has(comment.id));
    for (const comment of remainingOld) entries.push({ id: `opn_source_entry_${kernelHash({ removed: comment.id }).slice(0, 20)}`, status: "removed_pending",
      oldCommentIds: [comment.id], newCommentIds: [], reason: "The prior comment is absent from the selected source version." });
    for (const comment of remainingNew) entries.push({ id: `opn_source_entry_${kernelHash({ added: comment.id }).slice(0, 20)}`, status: "added_pending",
      oldCommentIds: [], newCommentIds: [comment.id], reason: "New source text has no proven prior correspondence." });
    const pendingOld = new Set(entries.filter((entry) => entry.status !== "exact_preserved").flatMap((entry) => entry.oldCommentIds));
    const supersededBy = new Map<string, string>();
    for (const entry of entries) if (entry.newCommentIds.length === 1 && entry.oldCommentIds.length === 1)
      supersededBy.set(requireValue(entry.oldCommentIds[0]), requireValue(entry.newCommentIds[0]));
    const comments = state.round.comments.map((comment) => state.old.some((old) => old.id === comment.id)
      ? { ...comment, sourceStatus: "superseded" as const, supersededBy: supersededBy.get(comment.id) ?? null } : comment).concat(state.incoming);
    const items = state.round.items.map((item) => pendingOld.has(item.commentId)
      ? { ...item, disposition: { kind: "pending" as const, reason: "Opinion source version changed; reconfirm author disposition." } } : item);
    const newlyUnprocessed: OpinionUnprocessedRange[] = state.incoming.filter((comment) => !mappings.some((mapping) => mapping.mode === "preserve_exact" && mapping.newCommentId === comment.id))
      .map((comment) => ({ id: `opn_unprocessed_${kernelHash({ commentId: comment.id, reason: "source_refresh" }).slice(0, 20)}`,
        commentId: comment.id, start: 0, end: comment.text.length, text: comment.text, reason: "New, changed, ambiguous, or unconfirmed source text requires author review." }));
    const baseRound = parseOpinionRound({ ...state.round, version: state.round.version + 1, previousDraftId: state.draftId, comments,
      sourceUpdates: [...state.round.sourceUpdates, { id: updateId, artifactId: state.artifactId, fromRevisionId: state.fromRevisionId,
        toRevisionId: state.revisionId, previousDraftId: state.draftId, entries }], items, unprocessed: [...state.round.unprocessed, ...newlyUnprocessed] });
    let round = baseRound;
    const invalidations = getOpinionDraftInvalidations(state.round, round);
    if (invalidations.length) {
      const byId = new Map(invalidations.map((entry) => [entry.responseId, entry.reason]));
      round = parseOpinionRound({ ...round, responses: round.responses.map((response) => byId.has(response.id)
        ? { ...response, staleReasons: [...new Set([...response.staleReasons, requireValue(byId.get(response.id))])] } : response) });
    }
    const saved = await this.writeSnapshot(round, `source-refresh:${requestId}`, state.roundCandidateId, [state.draftId,
      ...state.incoming.flatMap((comment) => comment.sourceRef ? [sourceCandidateId(this.materials, comment.sourceRef)] : [])]);
    return this.view(state.roundCandidateId, saved.id);
  }
  async reanchorTarget(input: unknown): Promise<OpinionView> {
    const v = kernelRecord(input, ["candidateId", "draftId", "requestId", "itemId", "target", "reason"]);
    const candidateId = requiredId(v.candidateId), draftId = requiredId(v.draftId), requestId = requiredId(v.requestId), itemId = requiredId(v.itemId);
    const reason = requiredText(v.reason, 4096, true);
    const targetInput = kernelRecord(v.target, ["artifactId", "revisionId", "fragmentId", "start", "end", "quote", "structured"]);
    const artifactId = requiredId(targetInput.artifactId), revisionId = requiredId(targetInput.revisionId);
    const start = requiredInt(targetInput.start), end = requiredInt(targetInput.end), quote = requiredText(targetInput.quote, 8192, true);
    if (end <= start || quote.length !== end - start) agentFail("invalid_record");
    let target: Extract<OpinionItem["target"], { status: "confirmed" }>;
    if (targetInput.structured !== undefined) {
      const structured = kernelRecord(targetInput.structured, ["manuscriptId", "draftId", "artifactId", "revisionId", "receiptId", "sectionId", "blockId", "field", "cell", "blockDigest"]);
      if (structured.artifactId !== artifactId || structured.revisionId !== revisionId) agentFail("relation_mismatch");
      const inspected = this.manuscripts().inspectOpinionTarget({ ...structured, start, end, quote });
      target = { status: "confirmed", artifactId, revisionId, start, end, quote, structured: inspected.target };
    } else {
      const fragmentId = requiredId(targetInput.fragmentId);
      target = { status: "confirmed", artifactId, revisionId, fragmentId, start, end, quote };
    }
    const reviewId = `opn_target_review_${kernelHash({ candidateId, draftId, requestId, itemId, target, reason }).slice(0, 24)}`;
    const requestKey = `opinions:target-reanchor:${requestId}`;
    const prior = this.materials.byRequest(requestKey);
    if (prior) {
      const snapshot = snapshotValue(JSON.parse(this.materials.blob(prior.material.parsed.digest, prior.material.parsed.bytes).toString("utf8")), this.projectId);
      if (snapshot.roundCandidateId !== candidateId || !snapshot.round.targetReviews.some((review) => review.id === reviewId)) agentFail("idempotency_conflict");
      return this.view(candidateId);
    }
    const roundCandidateId = candidateId;
    if (draftId !== this.latestDraftId(roundCandidateId)) agentFail("stale_revision");
    const base = this.readSnapshot(draftId);
    if ((base.snapshot.roundCandidateId ?? base.candidate.id) !== roundCandidateId) agentFail("relation_mismatch");
    const round = base.snapshot.round, item = round.items.find((row) => row.id === itemId);
    if (!item || target.artifactId !== round.manuscript.artifactId) agentFail("relation_mismatch");
    const artifact = this.materials.list().artifacts.find((row) => row.id === target.artifactId);
    const revision = artifact?.revisions.find((row) => row.id === target.revisionId);
    if (!artifact || artifact.tombstone || !revision || artifact.activeRevisionId !== target.revisionId) agentFail("revision_baseline_changed");
    let cursorId = revision.id, descendsFromBaseline = false;
    const visitedRevisions = new Set<string>();
    while (!visitedRevisions.has(cursorId)) {
      visitedRevisions.add(cursorId);
      const cursor = artifact.revisions.find((row) => row.id === cursorId);
      if (!cursor) break;
      if (cursor.id === round.manuscript.revisionId) { descendsFromBaseline = true; break; }
      if (!cursor.parentRevisionId) break;
      cursorId = cursor.parentRevisionId;
    }
    if (!descendsFromBaseline) agentFail("relation_mismatch");
    let targetSourceCandidateId: string;
    if (target.structured) {
      const structured = target.structured;
      if (round.manuscript.structured?.manuscriptId !== structured.manuscriptId) agentFail("relation_mismatch");
      const checked = this.manuscripts().inspectOpinionTarget({ ...structured, start: target.start, end: target.end, quote: target.quote });
      if (checked.target.blockDigest !== structured.blockDigest) agentFail("revision_baseline_changed");
      targetSourceCandidateId = this.materials.read({ artifactId: target.artifactId, revisionId: target.revisionId }).material.candidateId;
    } else {
      const source = this.materials.read({ artifactId: target.artifactId, revisionId: target.revisionId, fragmentId: target.fragmentId });
      if (!source.sourceRef || source.newerRevisionId || target.end > source.text.length || !isExactUtf16Boundary(source.text, target.start) ||
        !isExactUtf16Boundary(source.text, target.end) || source.text.slice(target.start, target.end) !== target.quote) agentFail("revision_original_mismatch");
      targetSourceCandidateId = source.material.candidateId;
    }
    const isRevisionAncestor = (ancestorId: string, descendantId: string) => {
      let current = artifact.revisions.find((row) => row.id === descendantId);
      while (current) {
        if (current.id === ancestorId) return true;
        const parentId = current.parentRevisionId;
        current = parentId ? artifact.revisions.find((row) => row.id === parentId) : undefined;
      }
      return false;
    };
    const reviewedChangeIds = item.changes.flatMap((change) => {
      if (change.artifactId !== target.artifactId || !change.newRevisionId || !change.receiptId || !isRevisionAncestor(change.newRevisionId, target.revisionId)) return [];
      const { receipt, read } = this.matrixReceipt(change.artifactId, change.newRevisionId, change.receiptId);
      const adopted = artifact.revisions.find((row) => row.id === change.newRevisionId);
      if (receipt.effectKind !== "append_revision" || adopted?.parentRevisionId !== change.baseRevisionId) agentFail("receipt_mismatch");
      if (change.structuredTargets?.length) {
        const marker = read.material.manuscript;
        if (!marker || marker.target?.artifactId !== change.artifactId || marker.target.revisionId !== change.baseRevisionId ||
          !receipt.resultingObjects.some((object) => object.kind === "revision" && object.id === change.newRevisionId)) agentFail("receipt_mismatch");
      } else if (read.material.textRevision?.baseRevisionId !== change.baseRevisionId) agentFail("receipt_mismatch");
      return [change.id];
    });
    const targetReview: OpinionTargetReview = { id: reviewId, itemId: item.id, previousTarget: item.target, newTarget: target,
      reviewedChangeIds, reason };
    let next = parseOpinionRound({ ...round, version: round.version + 1, previousDraftId: draftId,
      items: round.items.map((row) => row.id === item.id ? { ...row, target } : row), targetReviews: [...round.targetReviews, targetReview] });
    const invalidations = getOpinionDraftInvalidations(round, next);
    if (invalidations.length) {
      const byId = new Map(invalidations.map((entry) => [entry.responseId, entry.reason]));
      next = parseOpinionRound({ ...next, responses: next.responses.map((response) => byId.has(response.id)
         ? { ...response, staleReasons: [...new Set([...response.staleReasons, requireValue(byId.get(response.id))])] } : response) });
    }
    const saved = await this.writeSnapshot(next, `target-reanchor:${requestId}`, roundCandidateId, [draftId, targetSourceCandidateId]);
    return this.view(roundCandidateId, saved.id);
  }
  private responseBasisEligibility(round: OpinionRound, response: OpinionResponse, statuses: OpinionReproductionStatus[]) {
    if (!response.selected) agentFail("opinion_response_not_selected");
    const historicalDigest = this.historicalComparisonDigest(round, response, statuses);
    if (!response.staleReasons.includes(OPINION_RESPONSE_BASIS_STALE_REASON) && !historicalDigest) agentFail("opinion_response_basis_not_stale");
    const invalidItemIds = new Set(getOpinionInvalidations(round, this.materials, { read: (input) => this.readCurrentStructuredField(input) }).flatMap((entry) => entry.itemIds));
    if (response.itemIds.some((itemId) => invalidItemIds.has(itemId)) || statuses.some(status => response.itemIds.includes(status.itemId) && status.status === "unverifiable") ||
      statuses.some(status => response.itemIds.includes(status.itemId) && status.status === "needs_review") && !historicalDigest)
      agentFail("revision_baseline_changed");
    return historicalDigest;
  }
  async reviewResponseBasis(input: unknown): Promise<OpinionView> {
    const v = kernelRecord(input, ["candidateId", "draftId", "requestId", "responseId", "reason"]);
    const candidateId = requiredId(v.candidateId), draftId = requiredId(v.draftId), requestId = requiredId(v.requestId),
      responseId = requiredId(v.responseId), reason = requiredText(v.reason, 4096, true);
    const root = this.readSnapshot(candidateId), roundCandidateId = root.snapshot.roundCandidateId ?? root.candidate.id,
      requestKey = `response-basis-review:${requestId}`, prior = this.materials.byRequest(`opinions:${requestKey}`);
    if (prior) {
      const priorSnapshot = this.readSnapshot(prior.id).snapshot, priorRound = priorSnapshot.round,
        priorResponse = priorRound.responses.find((response) => response.id === responseId), review = priorResponse?.basisReview;
      const priorRoot = priorSnapshot.roundCandidateId ?? prior.id;
      if (!review || priorRoot !== roundCandidateId || priorRound.previousDraftId !== draftId || review.reason !== reason ||
        review.id !== `opn_response_basis_${kernelHash({ roundCandidateId, draftId, responseId, itemIds: review.itemIds, basisDigest: review.basisDigest, reason }).slice(0, 24)}`)
        agentFail("idempotency_conflict");
      return this.view(roundCandidateId);
    }
    if (draftId !== this.latestDraftId(roundCandidateId)) agentFail("stale_revision");
    const base = this.readSnapshot(draftId), round = base.snapshot.round, response = round.responses.find((row) => row.id === responseId);
    if ((base.snapshot.roundCandidateId ?? base.candidate.id) !== roundCandidateId || !response) agentFail("relation_mismatch");
    const statuses = this.reproductionStatuses(round), historicalDigest = this.responseBasisEligibility(round, response, statuses);
    const basisDigest = historicalDigest ?? opinionResponseBasisDigest(round, response), review = {
      id: `opn_response_basis_${kernelHash({ roundCandidateId, draftId, responseId, itemIds: response.itemIds, basisDigest, reason }).slice(0, 24)}`,
      itemIds: [...response.itemIds], basisDigest, reason,
    };
    const next = parseOpinionRound({ ...round, version: round.version + 1, previousDraftId: draftId,
      responses: round.responses.map((row) => row.id === responseId ? { ...row, basisReview: review } : row) });
    const saved = await this.writeSnapshot(next, requestKey, roundCandidateId, [draftId]);
    return this.view(roundCandidateId, saved.id);
  }
  saveDraft(input: unknown, actorId: string) {
    const v = kernelRecord(input, ["candidateId", "expectedDraftId", "requestId", "items", "unprocessed", "responses"]);
    for (const key of ["candidateId", "requestId"]) agentId(v[key]); agentId(actorId);
    const candidateId = requiredId(v.candidateId), root = this.readSnapshot(candidateId), roundCandidateId = root.snapshot.roundCandidateId ?? root.candidate.id;
    const expected = typeof v.expectedDraftId === "string" ? requiredId(v.expectedDraftId) : roundCandidateId, base = this.readSnapshot(expected);
    if ((base.snapshot.roundCandidateId ?? base.candidate.id) !== roundCandidateId) agentFail("relation_mismatch");
    if (!Array.isArray(v.items) || !Array.isArray(v.unprocessed) || !Array.isArray(v.responses)) agentFail("invalid_record");
    const items = (v.items as unknown[]).map((raw) => {
      const row = kernelRecord(raw, ["id", "commentId", "parentItemId", "sourceSpan", "summary", "category", "target", "disposition", "workStatus", "taskLinks", "changes", "evidenceRefs", "resultRefs", "reproductionRefs"]);
      const target = kernelRecord(row.target, ["status", "artifactId", "revisionId", "fragmentId", "start", "end", "quote", "structured"]);
      if (target.status !== "confirmed" || target.structured === undefined) return raw as OpinionItem;
      const structured = kernelRecord(target.structured, ["manuscriptId", "draftId", "artifactId", "revisionId", "receiptId", "sectionId", "blockId", "field", "cell", "blockDigest"]);
      const inspected = this.manuscripts().inspectOpinionTarget({ ...structured, start: target.start, end: target.end, quote: target.quote });
      return { ...row, target: { ...target, structured: inspected.target } } as OpinionItem;
    });
    const unprocessed = v.unprocessed as OpinionUnprocessedRange[];
    const oldResponses = new Map(base.snapshot.round.responses.map((response) => [response.id, response]));
    const oldItems = new Map(base.snapshot.round.items.map((item) => [item.id, item]));
    const responses = (v.responses as OpinionResponse[]).map((response) => {
       const old = oldResponses.get(response.id), changed = old && old.text !== response.text;
       if (!old && response.id.startsWith(piReplyIdPrefix)) agentFail("result_unproven");
      if (response.basisReview !== undefined && (!old?.basisReview || !sameRef(response.basisReview, old.basisReview))) agentFail("opinion_binding_changed");
      // A renderer may round-trip the binding list when editing a response.
      // Accept only the exact server-persisted identities, then discard those
      // bindings if their anchored text changed. Client-created bindings never
      // become completion evidence through this editable-draft path.
       if (response.claimBindings.length && (!old || !sameRef(old.claimBindings, response.claimBindings))) agentFail("result_unproven");
       if (response.bindingHistory !== undefined && !sameRef(response.bindingHistory, old?.bindingHistory ?? [])) agentFail("result_unproven");
       const occurrenceCount = (text: string, quote: string) => { let count = 0, cursor = 0; while (quote && (cursor = text.indexOf(quote, cursor)) !== -1) { count++; cursor++; } return count; };
       const repeatedPrefixRetained = (binding: OpinionClaimBinding) => {
         if (!old || occurrenceCount(old.text, binding.text) <= occurrenceCount(response.text, binding.text)) return false;
         let prefix = 0, suffix = 0;
         while (prefix < Math.min(old.text.length, response.text.length) && old.text[prefix] === response.text[prefix]) prefix++;
         while (suffix < old.text.length - prefix && suffix < response.text.length - prefix && old.text[old.text.length - suffix - 1] === response.text[response.text.length - suffix - 1]) suffix++;
         // A changed later occurrence can leave an exact prefix intact. A
         // deletion of an identical occurrence remains ambiguous and is never
         // resolved by choosing whichever identical sentence lands here.
         return binding.end < prefix && response.text.length - suffix > prefix;
       };
       const retainedBindings = (old?.claimBindings ?? []).filter(binding => response.text.slice(binding.start, binding.end) === binding.text &&
         (binding.kind !== "author_basis" || base.snapshot.round.authorAssociations?.some(a => a.id === binding.referenceId && response.itemIds.includes(a.itemId))) &&
         (!changed || (rangeUnchanged(old.text, response.text, binding.start, binding.end) &&
           (occurrenceCount(old.text, binding.text) === occurrenceCount(response.text, binding.text) || repeatedPrefixRetained(binding)))) &&
         isExactUtf16Boundary(response.text, binding.start) && isExactUtf16Boundary(response.text, binding.end));
       const retiredBindings = (old?.claimBindings ?? []).filter(binding => !retainedBindings.some(retained => retained.id === binding.id));
       const unverifiedClaims = [...new Set([...(old?.unverifiedClaims ?? []), ...response.unverifiedClaims, ...(changed ? ["Author-edited text requires claim calibration; completion statements must be checked again."] : [])])];
      return { ...response,
      // Client-authored "verified" is never accepted as proof. Free edits remain calibration work.
      status: "needs_calibration" as const,
       staleReasons: [...new Set([...(old?.staleReasons ?? []), ...response.staleReasons.filter((reason) => !reason.startsWith("reproduction_"))])],
      ...(old?.basisReview ? { basisReview: old.basisReview } : {}),
      claimBindings: retainedBindings,
      ...((old?.bindingHistory?.length || retiredBindings.length) ? { bindingHistory: stableUnique([...(old?.bindingHistory ?? []), ...retiredBindings], binding => binding.id) } : {}), unverifiedClaims,
    };
    });
    let round = parseOpinionRound({ ...base.snapshot.round, version: base.snapshot.round.version + 1, previousDraftId: expected, items, unprocessed, responses });
    const affected = getOpinionDraftInvalidations(base.snapshot.round, round);
    if (affected.length) {
      const byId = new Map(affected.map((entry) => [entry.responseId, entry.reason]));
      round = parseOpinionRound({ ...round, responses: round.responses.map((response) => byId.has(response.id)
         ? { ...response, staleReasons: [...new Set([...response.staleReasons, requireValue(byId.get(response.id))])] }
        : response) });
    }
    for (const item of round.items) {
      const prior = oldItems.get(item.id);
      if ((!prior && item.changes.length) || (prior && !sameRef(prior.changes, item.changes))) agentFail("opinion_binding_changed");
      const targetInput = item.target;
      if (targetInput.status === "confirmed") {
        const isStructured = targetInput.structured !== undefined;
        const targetStructured = targetInput.structured, roundStructured = round.manuscript.structured;
        const isBaseline = isStructured ? Boolean(roundStructured && targetStructured?.manuscriptId === roundStructured.manuscriptId &&
          targetStructured.draftId === roundStructured.draftId && targetStructured.receiptId === roundStructured.receiptId &&
          targetInput.revisionId === round.manuscript.revisionId) : sameRef(targetInput, { status: "confirmed", artifactId: round.manuscript.artifactId,
            revisionId: round.manuscript.revisionId, fragmentId: targetInput.fragmentId, start: targetInput.start, end: targetInput.end, quote: targetInput.quote });
        const isServerReviewed = base.snapshot.round.targetReviews.some((review) => review.itemId === item.id && sameRef(review.newTarget, targetInput));
        if (targetInput.artifactId !== round.manuscript.artifactId || (!isBaseline && !isServerReviewed)) agentFail("opinion_binding_changed");
        if (isStructured) {
          const structured = targetStructured ?? agentFail("relation_mismatch");
          const checked = this.manuscripts().inspectOpinionTarget({ ...structured, start: targetInput.start, end: targetInput.end, quote: targetInput.quote });
          if (checked.target.blockDigest !== structured.blockDigest) agentFail("revision_baseline_changed");
        } else {
          const manuscript = this.materials.read({ artifactId: targetInput.artifactId, revisionId: targetInput.revisionId, fragmentId: targetInput.fragmentId });
          const target = manuscript.fragments.find((fragment) => fragment.id === targetInput.fragmentId);
          if (!target || targetInput.end > target.locator.end - target.locator.start || !isExactUtf16Boundary(manuscript.text, targetInput.start) ||
            !isExactUtf16Boundary(manuscript.text, targetInput.end) || manuscript.text.slice(targetInput.start, targetInput.end) !== targetInput.quote) agentFail("revision_original_mismatch");
        }
      }
      item.evidenceRefs.forEach((ref) => this.actualSource(ref));
      item.resultRefs.forEach((ref) => resolveResultsSource(this.runs, parseResultsSourceRef(ref)));
      (item.reproductionRefs ?? []).forEach((ref) => {
        if (!sameRef(ref, this.reproductionEvidence(ref.reportId, ref.targetId))) agentFail("result_unproven");
      });
    }
    const requestId = requiredId(v.requestId), requestKey = `opinions:draft:${requestId}`, prior = this.materials.byRequest(requestKey);
    if (prior) {
      const saved = snapshotValue(JSON.parse(this.materials.blob(prior.material.parsed.digest, prior.material.parsed.bytes).toString("utf8")), this.projectId);
      if (saved.roundCandidateId !== roundCandidateId || !sameRef(saved.round, round)) agentFail("idempotency_conflict");
      return this.view(roundCandidateId, prior.id);
    }
    if (expected !== this.latestDraftId(roundCandidateId)) agentFail("stale_revision");
    const parentIds = stableUnique([roundCandidateId, expected], (id) => id);
    return this.writeSnapshot(round, `draft:${requestId}`, roundCandidateId, parentIds).then((candidate) => this.view(roundCandidateId, candidate.id));
  }
  preview(input: unknown) {
    return withMaterialVerificationScope(this.db, this.projectId, () => {
      const v = kernelRecord(input, ["candidateId", "draftId"]); agentId(v.candidateId); if (v.draftId !== undefined) agentId(v.draftId);
      const view = this.read({ candidateId: v.candidateId, draftId: v.draftId });
      const matrixMarkdown = renderOpinionMatrix(view.round) + this.reproductionStatusText(view.reproductionStatuses);
      return { ...view, matrixMarkdown, repliesMarkdown: renderOpinionReplies(view.round), diff: { before: "", after: matrixMarkdown } };
    });
  }

  private reproductionStatusText(statuses: OpinionReproductionStatus[]) {
    if (!statuses.length) return "";
    return `\n\n## 复现依据状态 / Reproduction evidence status\n\n${statuses.map((status) =>
      `- ${status.itemId}: ${status.reportId}/${status.targetId} — ${status.status}${status.reasons.length ? ` (${status.reasons.join("; ")})` : ""}`).join("\n")}\n`;
  }

  private revisionBase(candidateId: string, opinionDraftId: string, itemIds: string[]) {
    const view = this.read({ candidateId, draftId: opinionDraftId });
    if (!itemIds.length || new Set(itemIds).size !== itemIds.length) agentFail("invalid_record");
    if (view.round.manuscript.structured) return this.structuredRevisionBase(view, itemIds);
    const source = exactUtf8Material(this.materials, view.round.manuscript.artifactId, view.round.manuscript.revisionId);
    const groups = new Map<string, OpinionRevisionEdit & { byteStart: number; byteEnd: number }>();
    for (const itemId of itemIds) {
      const item = view.round.items.find((row) => row.id === itemId) ?? agentFail("relation_mismatch");
      const target = item.target;
      if (target.status !== "confirmed" || target.artifactId !== view.round.manuscript.artifactId || target.revisionId !== view.round.manuscript.revisionId)
        agentFail("revision_location_ambiguous");
      const fragment = source.fragments.find((row) => row.id === target.fragmentId) ?? agentFail("revision_location_ambiguous");
      const start = fragment.locator.start + target.start + source.bom, end = fragment.locator.start + target.end + source.bom;
      if (!isExactUtf16Boundary(source.originalText, start) || !isExactUtf16Boundary(source.originalText, end) || source.originalText.slice(start, end) !== target.quote)
        agentFail("revision_original_mismatch");
      const key = `${start}:${end}:${target.quote}`;
      const old = groups.get(key);
      if (old) old.itemIds.push(itemId);
      else groups.set(key, { id: `opn_edit_${kernelHash({ start, end, quote: target.quote }).slice(0, 24)}`, itemIds: [itemId], start, end,
        byteStart: Buffer.byteLength(source.originalText.slice(0, start)), byteEnd: Buffer.byteLength(source.originalText.slice(0, end)),
        original: target.quote, replacement: target.quote, selected: false, reason: "" });
    }
    const edits = [...groups.values()];
    if (!edits.length) agentFail("revision_suggestions_missing");
    return { view, source, value: { format: "sestina-opinion-revision-draft" as const, schemaVersion: "1.0.0" as const,
      projectId: this.projectId, candidateId: view.roundCandidateId, roundCandidateId: view.roundCandidateId, draftId: view.draftId,
      artifactId: view.round.manuscript.artifactId, revisionId: view.round.manuscript.revisionId,
      originalDigest: source.material.original.digest, parsedDigest: source.material.parsed.digest, itemIds, edits } as OpinionRevisionDraft };
  }
  private structuredRevisionBase(view: OpinionView, itemIds: string[]) {
    const roundBinding = view.round.manuscript.structured ?? agentFail("relation_mismatch"), manuscripts = this.manuscripts(), groups = new Map<string, OpinionRevisionEdit & { byteStart: number; byteEnd: number }>();
    let commonBinding: OpinionStructuredManuscriptBinding | undefined, baseArtifactId = "", baseRevisionId = "";
    for (const itemId of itemIds) {
      const item = view.round.items.find((row) => row.id === itemId) ?? agentFail("relation_mismatch"), target = item.target;
      if (target.status !== "confirmed" || !target.structured) agentFail("revision_location_ambiguous");
      const location = target.structured;
      if (location.manuscriptId !== roundBinding.manuscriptId || location.artifactId !== target.artifactId || location.revisionId !== target.revisionId) agentFail("relation_mismatch");
      const baseline = this.structuredBaseline({ manuscriptId: location.manuscriptId, draftId: location.draftId, artifactId: location.artifactId,
        revisionId: location.revisionId, receiptId: location.receiptId }), binding: OpinionStructuredManuscriptBinding = { manuscriptId: location.manuscriptId,
          draftId: location.draftId, receiptId: location.receiptId, documentDigest: kernelHash(baseline.read.manuscript) };
      if (commonBinding && !sameRef(commonBinding, binding)) agentFail("revision_location_ambiguous");
      commonBinding = binding; baseArtifactId = location.artifactId; baseRevisionId = location.revisionId;
      manuscripts.inspectOpinionTarget({ ...location, start: target.start, end: target.end, quote: target.quote });
      const key = kernelHash({ itemId, manuscriptId: location.manuscriptId, draftId: location.draftId, artifactId: location.artifactId, revisionId: location.revisionId,
        receiptId: location.receiptId, sectionId: location.sectionId, blockId: location.blockId, field: location.field, cell: location.cell ?? null,
        blockDigest: location.blockDigest, start: target.start, end: target.end, quote: target.quote });
      groups.set(key, { id: `opn_edit_${key.slice(0, 24)}`, itemIds: [itemId], start: target.start, end: target.end,
        byteStart: target.start, byteEnd: target.end, original: target.quote, replacement: target.quote, selected: false, reason: "", structured: location });
    }
    const edits = [...groups.values()];
    if (!commonBinding || !edits.length) agentFail("revision_suggestions_missing");
    const source = this.materials.read({ artifactId: baseArtifactId, revisionId: baseRevisionId });
    if (source.material.original.digest !== source.material.parsed.digest) agentFail("source_changed");
    const structured = { binding: commonBinding, baseDocumentDigest: commonBinding.documentDigest, baseDraftId: commonBinding.draftId,
      baseArtifactId, baseRevisionId, baseReceiptId: commonBinding.receiptId };
    return { view, source, value: { format: "sestina-opinion-revision-draft" as const, schemaVersion: "1.0.0" as const,
      projectId: this.projectId, candidateId: view.roundCandidateId, roundCandidateId: view.roundCandidateId, draftId: view.draftId,
      artifactId: baseArtifactId, revisionId: baseRevisionId, originalDigest: source.material.original.digest, parsedDigest: source.material.parsed.digest,
      itemIds, edits, structured } as OpinionRevisionDraft };
  }
  private parseRevisionEdits(input: unknown, base: OpinionRevisionDraft) {
    if (!Array.isArray(input) || input.length < base.edits.length || input.length > 256 || (!base.structured && input.length !== base.edits.length))
      agentFail("invalid_record");
    const parsed = input.map((raw) => {
      const row = kernelRecord(raw, ["id", "itemIds", "start", "end", "original", "replacement", "selected", "reason", "byteStart", "byteEnd", "structured"]),
        requestedId = row.id === undefined ? undefined : requiredId(row.id), baseEdit = requestedId ? base.edits.find((edit) => edit.id === requestedId) : undefined;
      if (row.id !== undefined && !requestedId) agentFail("invalid_record");
      if (!Array.isArray(row.itemIds) || !row.itemIds.length || row.itemIds.length > 128) agentFail("invalid_record");
      const itemIds = row.itemIds.map((id) => requiredId(id));
      if (new Set(itemIds).size !== itemIds.length || itemIds.some((id) => !base.itemIds.includes(id))) agentFail("relation_mismatch");
      if (typeof row.selected !== "boolean" || typeof row.replacement !== "string" || row.replacement.length > 16384 || !row.replacement.isWellFormed())
        agentFail("revision_binding_mismatch");
      kernelText(row.reason, 4096, true);
      const original = requiredText(row.original, 16384, true), start = requiredInt(row.start), end = requiredInt(row.end);
      let idValue: string, structured: OpinionStructuredLocation | undefined;
      if (baseEdit) {
        if (start !== baseEdit.start || end !== baseEdit.end || original !== baseEdit.original ||
          (!base.structured && !sameRef(itemIds, baseEdit.itemIds)) ||
          (row.structured !== undefined && !sameRef(row.structured, baseEdit.structured)) ||
          (row.byteStart !== undefined && row.byteStart !== baseEdit.byteStart) || (row.byteEnd !== undefined && row.byteEnd !== baseEdit.byteEnd))
          agentFail("revision_binding_mismatch");
        idValue = baseEdit.id;
        structured = baseEdit.structured;
      } else {
        if (!base.structured || row.structured === undefined) agentFail("revision_binding_mismatch");
        const location = kernelRecord(row.structured, ["manuscriptId", "draftId", "artifactId", "revisionId", "receiptId", "sectionId", "blockId", "field", "cell", "blockDigest"]),
          inspected = this.manuscripts().inspectOpinionTarget({ ...location, start, end, quote: original });
        if (inspected.target.manuscriptId !== base.structured.binding.manuscriptId || inspected.target.draftId !== base.structured.binding.draftId ||
          inspected.target.artifactId !== base.structured.baseArtifactId || inspected.target.revisionId !== base.structured.baseRevisionId ||
          inspected.target.receiptId !== base.structured.baseReceiptId) agentFail("relation_mismatch");
        structured = inspected.target;
        idValue = requestedId ?? `opn_edit_${kernelHash({ structured, start, end, original, itemIds }).slice(0, 24)}`;
        if (!idValue.startsWith("opn_edit_")) agentFail("revision_binding_mismatch");
      }
      if (row.selected && original === row.replacement) agentFail("selection_empty");
      if (row.selected && !(row.reason).trim()) agentFail("invalid_record");
      return { id: idValue, itemIds, start, end, original, replacement: row.replacement, selected: row.selected, reason: row.reason,
        byteStart: baseEdit?.byteStart ?? start, byteEnd: baseEdit?.byteEnd ?? end, ...(structured ? { structured } : {}) };
    });
    if (new Set(parsed.map((edit) => edit.id)).size !== parsed.length || base.edits.some((edit) => !parsed.some((row) => row.id === edit.id)))
      agentFail("revision_binding_mismatch");
    return parsed;
  }
  private readRevisionValue(revisionDraftId: string, base: OpinionRevisionDraft) {
    const candidate = this.materials.candidate(revisionDraftId), raw = JSON.parse(this.materials.blob(candidate.material.parsed.digest, candidate.material.parsed.bytes).toString("utf8")) as unknown;
    const record = kernelRecord(raw, ["format", "schemaVersion", "projectId", "candidateId", "roundCandidateId", "draftId", "artifactId", "revisionId", "originalDigest", "parsedDigest", "itemIds", "edits", "structured"]);
    const edits = this.parseRevisionEdits(record.edits, base);
    let structured = undefined as OpinionRevisionDraft["structured"];
    if (record.structured !== undefined) {
      const value = kernelRecord(record.structured, ["binding", "baseDocumentDigest", "baseDraftId", "baseArtifactId", "baseRevisionId", "baseReceiptId", "savedManuscriptDraft"]);
      const binding = kernelRecord(value.binding, ["manuscriptId", "draftId", "receiptId", "documentDigest"]);
      agentId(binding.manuscriptId); agentId(binding.draftId); agentId(binding.receiptId); kernelText(binding.documentDigest, 64);
      const baseFields = { binding, baseDocumentDigest: value.baseDocumentDigest, baseDraftId: value.baseDraftId, baseArtifactId: value.baseArtifactId,
        baseRevisionId: value.baseRevisionId, baseReceiptId: value.baseReceiptId };
      if (!base.structured || !sameRef(baseFields, base.structured)) agentFail("revision_binding_mismatch");
      let savedManuscriptDraft: NonNullable<NonNullable<OpinionRevisionDraft["structured"]>["savedManuscriptDraft"]> | undefined;
      if (value.savedManuscriptDraft !== undefined) {
        const saved = kernelRecord(value.savedManuscriptDraft, ["manuscriptId", "draftId", "previewHash", "editBindings"]);
        agentId(saved.manuscriptId); agentId(saved.draftId); kernelText(saved.previewHash, 64);
        if (!Array.isArray(saved.editBindings) || saved.editBindings.length > 256) agentFail("invalid_record");
        const editBindings = (saved.editBindings as unknown[]).map((rawBinding) => {
          const row = kernelRecord(rawBinding, ["editId", "itemIds", "manuscriptId", "sectionId", "blockId", "field", "cell", "start", "end", "afterStart", "afterEnd", "before", "after", "baseBlockDigest", "afterBlockDigest"]);
          agentId(row.editId); agentId(row.manuscriptId); agentId(row.sectionId); agentId(row.blockId);
          if (!Array.isArray(row.itemIds) || !row.itemIds.length) agentFail("invalid_record");
          row.itemIds.forEach((id) => { agentId(id); }); kernelText(row.before, 2_097_152, true); kernelText(row.after, 2_097_152, true);
          kernelText(row.baseBlockDigest, 64); kernelText(row.afterBlockDigest, 64);
          for (const key of ["start", "end", "afterStart", "afterEnd"]) agentInt(row[key]);
          return row;
        });
        if (!sameRef(editBindings.map((row) => row.editId), edits.filter((edit) => edit.selected).map((edit) => edit.id)) ||
          editBindings.some((row) => !sameRef(row.itemIds, edits.find((edit) => edit.id === row.editId)?.itemIds) || row.before !== edits.find((edit) => edit.id === row.editId)?.original ||
            row.after !== edits.find((edit) => edit.id === row.editId)?.replacement)) agentFail("revision_binding_mismatch");
        savedManuscriptDraft = { manuscriptId: saved.manuscriptId, draftId: saved.draftId, previewHash: saved.previewHash,
          editBindings: editBindings as unknown as ManagedOpinionStructuredTarget[] };
      }
      structured = { ...base.structured, ...(savedManuscriptDraft ? { savedManuscriptDraft } : {}) };
    }
    if (Boolean(record.structured) !== Boolean(base.structured) || requiredText(record.format, 64) !== "sestina-opinion-revision-draft" || requiredText(record.schemaVersion, 16) !== "1.0.0" || record.projectId !== this.projectId ||
      record.candidateId !== base.candidateId || record.roundCandidateId !== base.roundCandidateId || record.draftId !== base.draftId || record.artifactId !== base.artifactId || record.revisionId !== base.revisionId ||
      record.originalDigest !== base.originalDigest || record.parsedDigest !== base.parsedDigest || !sameRef(record.itemIds, base.itemIds) ||
      (base.structured && !structured))
      agentFail("revision_binding_mismatch");
    return { ...record, edits, structured } as unknown as OpinionRevisionDraft;
  }
  private adoptedRevisionAfterRefs(input: { artifactId: string; baseRevisionId: string; newRevisionId: string; receiptId: string; opinionDraftId: string; roundCandidateId: string; itemIds: string[]; editIds: string[] }) {
    const { read: adopted } = this.matrixReceipt(input.artifactId, input.newRevisionId, input.receiptId), textRevision = adopted.material.textRevision, provenance = adopted.material.opinions;
    if (textRevision?.artifactId !== input.artifactId || textRevision.baseRevisionId !== input.baseRevisionId ||
      provenance?.kind !== "revision" || provenance.roundCandidateId !== input.roundCandidateId || provenance.draftCandidateId !== input.opinionDraftId ||
      !sameRef(provenance.itemIds, input.itemIds)) agentFail("opinion_binding_changed");
    const base = this.revisionBase(input.roundCandidateId, input.opinionDraftId, input.itemIds).value;
    if (base.artifactId !== input.artifactId || base.revisionId !== input.baseRevisionId) agentFail("opinion_binding_changed");
    const revisionDraft = this.readRevisionValue(textRevision.draftCandidateId, base);
    const selected = revisionDraft.edits.filter((edit) => edit.selected && input.editIds.includes(edit.id)).sort((a, b) => a.start - b.start);
    if (!selected.length || selected.length !== input.editIds.length || selected.some((edit) => edit.itemIds.every((id) => !input.itemIds.includes(id)))) agentFail("opinion_binding_changed");
    const before = exactUtf8Material(this.materials, input.artifactId, input.baseRevisionId), applied = applyExactUtf8Patches(before.originalText, before.bytes, selected), after = exactUtf8Material(this.materials, input.artifactId, input.newRevisionId);
    if (after.originalText !== applied.after) agentFail("receipt_mismatch");
    let delta = 0;
    const afterRefs: MaterialSourceRef[] = [];
    for (const edit of selected) {
      const start = edit.start - before.bom + delta, end = start + edit.replacement.length;
      if (start < 0 || end > after.text.length || after.text.slice(start, end) !== edit.replacement) agentFail("receipt_mismatch");
      const containing = after.fragments.filter((fragment) => fragment.locator.start <= start && end <= fragment.locator.end &&
        (end > start || start < fragment.locator.end || (start === after.text.length && start === fragment.locator.end)));
      if (containing.length !== 1) return [];
      const source = this.materials.read({ artifactId: input.artifactId, revisionId: input.newRevisionId, fragmentId: requireValue(containing[0]).id }).sourceRef;
      if (!source) agentFail("source_missing");
      afterRefs.push(parseMaterialSourceRef(source));
      delta += edit.replacement.length - (edit.end - edit.start);
    }
    return stableUnique(afterRefs, (ref) => kernelHash(ref));
  }
  private previewRevisionValue(draft: OpinionRevisionDraft, revisionDraftId: string | null) {
    if (draft.structured) {
      const manuscripts = this.manuscripts(), selected = draft.edits.filter((edit) => edit.selected), savedId = draft.structured.savedManuscriptDraft?.draftId,
        current = this.structuredFormalHead({ manuscriptId: draft.structured.binding.manuscriptId, artifactId: draft.structured.baseArtifactId });
      if (savedId) {
        const saved = manuscripts.read({ manuscriptId: draft.structured.binding.manuscriptId, draftId: savedId }),
          parentDraftId = saved.manuscript.parentDraftId ?? saved.manuscript.previousDraftId ?? draft.structured.baseDraftId,
          before = manuscripts.read({ manuscriptId: draft.structured.binding.manuscriptId, draftId: parentDraftId });
        const compare = selected.length ? manuscripts.compareOpinionDraftTargets({ manuscriptId: draft.structured.binding.manuscriptId,
          baselineDraftId: parentDraftId, currentDraftId: current.manuscript.draftId, edits: selected.map((edit) => ({ editId: edit.id,
            itemIds: edit.itemIds, sectionId: edit.structured?.sectionId, blockId: edit.structured?.blockId, field: edit.structured?.field,
            ...(edit.structured?.cell ? { cell: edit.structured.cell } : {}), start: edit.start, end: edit.end, original: edit.original, replacement: edit.replacement })) })
          : { current, conflicts: [] };
        const conflicts = compare.conflicts.map((conflict) => ({ ...conflict, status: conflict.field === "tableCell" ? "ambiguous" as const : "conflict" as const })),
          needsRebase = parentDraftId !== current.manuscript.draftId;
        const previewHash = kernelHash({ draftDigest: kernelBytesHash(JSON.stringify(draft)), savedDraftId: savedId, currentDraftId: current.manuscript.draftId,
          conflicts, needsRebase, before: before.previewHash, after: saved.previewHash });
        return { ...draft, draftId: revisionDraftId, previewHash, before: before.markdown, after: saved.markdown,
          manuscriptDraft: { manuscriptId: saved.manuscript.manuscriptId, draftId: saved.manuscript.draftId, previewHash: saved.previewHash },
          structuredPreview: { manuscriptId: draft.structured.binding.manuscriptId, baseDraftId: draft.structured.baseDraftId,
            currentDraftId: current.manuscript.draftId, baseReceiptId: draft.structured.baseReceiptId,
            currentReceiptId: current.adoption?.receiptId ?? agentFail("receipt_mismatch"), document: current.manuscript,
            baseline: before.manuscript, current: current.manuscript, proposed: saved.manuscript, manuscriptDraft: savedId,
            needsRebase, conflicts }, conflict: conflicts.length > 0 || needsRebase,
          currentRevisionId: current.adoption?.revisionId ?? current.manuscript.draftId, selectedCount: selected.length };
      }
      const requestId = `opinion-revision-preview-${kernelHash({ draft: draft.candidateId, current: current.manuscript.draftId }).slice(0, 24)}`;
      const proposed = selected.length ? manuscripts.previewOpinionEdits({ manuscriptId: draft.structured.binding.manuscriptId,
        baseDraftId: draft.structured.baseDraftId, expectedDraftId: current.manuscript.draftId, requestId,
        edits: selected.map((edit) => {
          const location = edit.structured ?? agentFail("revision_binding_mismatch");
          return { editId: edit.id, itemIds: edit.itemIds, ...location, start: edit.start, end: edit.end, quote: edit.original,
            original: edit.original, replacement: edit.replacement };
        }) }) : { current, document: current.manuscript, markdown: current.markdown, conflicts: [] };
      const conflicts = proposed.conflicts.map((conflict) => ({ ...conflict, status: conflict.field === "tableCell" ? "ambiguous" as const : "conflict" as const })),
        previewHash = kernelHash({ draftDigest: kernelBytesHash(JSON.stringify(draft)), currentDraftId: current.manuscript.draftId,
          conflict: conflicts, before: current.previewHash, after: kernelHash(proposed.document) });
      return { ...draft, draftId: revisionDraftId, previewHash, before: current.markdown, after: proposed.markdown,
        structuredPreview: { manuscriptId: draft.structured.binding.manuscriptId, baseDraftId: draft.structured.baseDraftId,
          currentDraftId: current.manuscript.draftId, baseReceiptId: draft.structured.baseReceiptId,
          currentReceiptId: current.adoption?.receiptId ?? agentFail("receipt_mismatch"), document: current.manuscript,
          baselineDocumentDigest: draft.structured.baseDocumentDigest, before: current.manuscript, after: proposed.document, conflicts },
        conflict: conflicts.length > 0, currentRevisionId: current.adoption?.revisionId ?? current.manuscript.draftId, selectedCount: selected.length };
    }
    const source = exactUtf8Material(this.materials, draft.artifactId, draft.revisionId);
    const selected = draft.edits.filter((edit) => edit.selected).sort((a, b) => a.start - b.start);
    const applied = applyExactUtf8Patches(source.originalText, source.bytes, selected);
    assertExpressionOnly(source.originalText, applied.after);
    const previewHash = kernelHash({ draftDigest: kernelBytesHash(JSON.stringify(draft)), outputDigest: applied.outputDigest });
    return { ...draft, draftId: revisionDraftId, previewHash, before: source.originalText, after: applied.after,
      conflict: source.newerRevisionId !== null, currentRevisionId: source.newerRevisionId ?? draft.revisionId, selectedCount: selected.length };
  }
  readRevision(input: unknown) {
    const v = kernelRecord(input, ["candidateId", "opinionDraftId", "revisionDraftId", "itemIds"]);
    for (const key of ["candidateId", "opinionDraftId"]) agentId(v[key]);
    if (v.revisionDraftId !== undefined && v.revisionDraftId !== null) agentId(v.revisionDraftId);
    if (!Array.isArray(v.itemIds) || !v.itemIds.length || v.itemIds.length > 128) agentFail("invalid_record");
    const candidateId = requiredId(v.candidateId), opinionDraftId = requiredId(v.opinionDraftId);
    const revisionDraftId = v.revisionDraftId === undefined || v.revisionDraftId === null ? null : requiredId(v.revisionDraftId);
    const base = this.revisionBase(candidateId, opinionDraftId, v.itemIds as string[]).value;
    const draft = revisionDraftId ? this.readRevisionValue(revisionDraftId, base) : base;
    return this.previewRevisionValue(draft, revisionDraftId);
  }
  async saveRevision(input: unknown, actorId: string) {
    const v = kernelRecord(input, ["candidateId", "opinionDraftId", "expectedRevisionDraftId", "requestId", "itemIds", "edits"]);
    for (const key of ["candidateId", "opinionDraftId", "requestId"]) agentId(v[key]); agentId(actorId);
    if (!Array.isArray(v.itemIds) || !Array.isArray(v.edits)) agentFail("invalid_record");
    const candidateId = requiredId(v.candidateId), opinionDraftId = requiredId(v.opinionDraftId), requestId = requiredId(v.requestId);
    const expectedRevisionDraftId = typeof v.expectedRevisionDraftId === "string" ? requiredId(v.expectedRevisionDraftId) : null;
    const base = this.revisionBase(candidateId, opinionDraftId, v.itemIds as string[]).value;
    const sourceCandidate = expectedRevisionDraftId ? this.readRevisionValue(expectedRevisionDraftId, base) : base;
    const edits = this.parseRevisionEdits(v.edits, sourceCandidate);
    const draft: OpinionRevisionDraft = { ...sourceCandidate, edits };
    const preview = this.previewRevisionValue(draft, null);
    const structuredPreview = draft.structured ? (preview as { structuredPreview?: { currentDraftId: string; needsRebase?: boolean; conflicts?: readonly unknown[] } }).structuredPreview : undefined,
      maySaveStructured = !preview.conflict || Boolean(structuredPreview?.needsRebase && !structuredPreview.conflicts?.length);
    if (draft.structured && maySaveStructured && preview.selectedCount > 0) {
      const selected = draft.edits.filter((edit) => edit.selected), manuscript = this.manuscripts(), currentDraftId = structuredPreview?.currentDraftId ?? agentFail("revision_binding_mismatch"),
        operationId = `opinion-edit-${kernelHash({ requestId, draftId: opinionDraftId, currentDraftId, edits: selected }).slice(0, 40)}`,
        saved = await manuscript.saveOpinionEdits({ manuscriptId: draft.structured.binding.manuscriptId, baseDraftId: draft.structured.baseDraftId,
          expectedDraftId: currentDraftId, requestId: operationId, edits: selected.map((edit) => {
            const location = edit.structured ?? agentFail("revision_binding_mismatch");
            return { editId: edit.id, itemIds: edit.itemIds, ...location, start: edit.start, end: edit.end, quote: edit.original,
              original: edit.original, replacement: edit.replacement };
          }) });
      draft.structured = { ...draft.structured, savedManuscriptDraft: { manuscriptId: saved.read.manuscript.manuscriptId,
        draftId: saved.read.manuscript.draftId, previewHash: saved.read.previewHash,
        editBindings: saved.editBindings.map((binding) => ({ editId: binding.editId, itemIds: binding.itemIds, manuscriptId: binding.manuscriptId,
          sectionId: binding.sectionId, blockId: binding.blockId, field: binding.field, ...(binding.cell ? { cell: binding.cell } : {}), start: binding.start, end: binding.end,
          afterStart: binding.afterStart, afterEnd: binding.afterEnd,
          before: binding.before, after: binding.after, baseBlockDigest: binding.baseBlockDigest, afterBlockDigest: binding.afterBlockDigest })) } };
    }
    const comments = this.readSnapshot(opinionDraftId).snapshot.round.comments;
    const parents = stableUnique([base.roundCandidateId, base.draftId, ...this.commentCandidateIds(comments),
      sourceCandidateId(this.materials, this.manuscriptSource(this.readSnapshot(base.draftId).snapshot.round.manuscript))], (id) => id);
    const candidate = await this.materials.intake({ requestId: `opinion-revision-draft:${requestId}`, name: "意见修订草稿.json", mode: "text",
      text: JSON.stringify(draft), derivedFromCandidateIds: parents });
    return this.previewRevisionValue(draft, candidate.id);
  }
  prepareRevision(input: unknown) {
    const v = kernelRecord(input, ["candidateId", "opinionDraftId", "revisionDraftId", "itemIds", "reason"]);
    for (const key of ["candidateId", "opinionDraftId", "revisionDraftId"]) agentId(v[key]); kernelText(v.reason, 4096);
    const preview = this.readRevision({ candidateId: v.candidateId, opinionDraftId: v.opinionDraftId, revisionDraftId: v.revisionDraftId, itemIds: v.itemIds });
    if (preview.conflict) agentFail("revision_baseline_changed");
    if (!preview.selectedCount) agentFail("selection_empty");
    if (preview.structured) {
      const saved = preview.structured.savedManuscriptDraft ?? agentFail("selection_empty"), linkedItemIds = stableUnique(
        preview.edits.filter((edit) => edit.selected).flatMap((edit) => edit.itemIds), (id) => id);
      if (!linkedItemIds.length) agentFail("selection_empty");
      return { kind: "structured_manuscript_revision" as const, roundCandidateId: preview.roundCandidateId, opinionDraftId: preview.draftId,
        revisionDraftId: String(v.revisionDraftId), itemIds: linkedItemIds, editIds: preview.edits.filter((edit) => edit.selected).map((edit) => edit.id),
        manuscriptDraft: saved, previewHash: preview.previewHash };
    }
    const snapshot = this.readSnapshot(String(v.opinionDraftId)).snapshot;
    const opinions: ManagedOpinionProvenance = { kind: "revision", roundCandidateId: this.readSnapshot(String(v.candidateId)).snapshot.roundCandidateId ?? String(v.candidateId),
      draftCandidateId: String(v.opinionDraftId), roundId: snapshot.round.roundId, itemIds: v.itemIds as string[],
      sourceRefs: snapshot.round.items.filter((item) => (v.itemIds as string[]).includes(item.id)).flatMap((item) => item.evidenceRefs), resultRefs: [], contentDigest: kernelBytesHash(preview.after),
      target: { artifactId: preview.artifactId, revisionId: preview.revisionId } };
    const parents = stableUnique([String(v.revisionDraftId), String(v.opinionDraftId), opinions.roundCandidateId], (id) => id);
    return this.materials.intake({ requestId: `opinion-revision:${kernelHash({ revisionDraftId: v.revisionDraftId, previewHash: preview.previewHash, reason: v.reason })}`,
      name: this.materials.read({ artifactId: preview.artifactId, revisionId: preview.revisionId }).material.name, mode: "text", text: preview.after, derivedFromCandidateIds: parents }, undefined,
      { artifactId: preview.artifactId, baseRevisionId: preview.revisionId, draftCandidateId: String(v.revisionDraftId), previewHash: preview.previewHash }, undefined, undefined, opinions);
  }

  manuscriptRevisionProvenance(input: unknown): ManagedOpinionProvenance | null {
    const v = kernelRecord(input, ["manuscriptId", "draftId"]); agentId(v.manuscriptId); agentId(v.draftId);
    const rows = this.db.all<{ candidate_id: string; request_id: string; status: string }>(
      "SELECT candidate_id,request_id,status FROM research_material_candidates WHERE project_id=? AND request_id LIKE 'opinion-revision-draft:%' AND status<>'forgotten' ORDER BY rowid DESC", this.projectId);
    const found: ManagedOpinionProvenance[] = [];
    for (const row of rows) {
      let matching: { candidate: MaterialCandidate; record: Record<string, unknown>; structured: Record<string, unknown> } | undefined;
      try {
        const candidate = this.materials.candidate(row.candidate_id), raw: unknown = JSON.parse(this.materials.blob(candidate.material.parsed.digest, candidate.material.parsed.bytes).toString("utf8")),
          record = kernelRecord(raw, ["format", "schemaVersion", "projectId", "candidateId", "roundCandidateId", "draftId", "artifactId", "revisionId", "originalDigest", "parsedDigest", "itemIds", "edits", "structured"]);
        if (record.format !== "sestina-opinion-revision-draft" || record.projectId !== this.projectId || !Array.isArray(record.itemIds) || !record.structured) continue;
        const structuredRaw = kernelRecord(record.structured, ["binding", "baseDocumentDigest", "baseDraftId", "baseArtifactId", "baseRevisionId", "baseReceiptId", "savedManuscriptDraft"]),
          savedRaw = kernelRecord(structuredRaw.savedManuscriptDraft, ["manuscriptId", "draftId", "previewHash", "editBindings"]);
        if (savedRaw.manuscriptId !== v.manuscriptId || savedRaw.draftId !== v.draftId || !Array.isArray(savedRaw.editBindings)) continue;
        matching = { candidate, record, structured: structuredRaw };
      } catch { /* unrelated or stale opinion revision candidate */ }
      if (!matching) continue;
      const { candidate, record } = matching, roundCandidateId = record.roundCandidateId as string, opinionDraftId = record.draftId as string,
        scopeItemIds = record.itemIds as string[], base = this.structuredRevisionBase(this.read({ candidateId: roundCandidateId, draftId: opinionDraftId }), scopeItemIds).value,
        revisionDraft = this.readRevisionValue(candidate.id, base), resolved = revisionDraft.structured ?? agentFail("revision_binding_mismatch"),
        saved = resolved.savedManuscriptDraft ?? agentFail("revision_binding_mismatch"), manuscript = this.manuscripts(), savedRead = manuscript.read({ manuscriptId: saved.manuscriptId, draftId: saved.draftId });
      if (savedRead.manuscript.draftId !== v.draftId || savedRead.adoption) agentFail("revision_binding_mismatch");
      const latest = this.read({ candidateId: roundCandidateId }), initialRound = this.readSnapshot(opinionDraftId).snapshot.round,
        initialItems = new Map(initialRound.items.map((item) => [item.id, item])), currentItems = new Map(latest.round.items.map((item) => [item.id, item])),
        sameDecision = (item: OpinionItem) => ({ id: item.id, commentId: item.commentId, parentItemId: item.parentItemId, sourceSpan: item.sourceSpan,
          summary: item.summary, category: item.category, target: item.target, disposition: item.disposition }), selectedEdits = revisionDraft.edits.filter((edit) => edit.selected),
        itemIds = stableUnique(selectedEdits.flatMap((edit) => edit.itemIds), (id) => id);
      if (!itemIds.length || itemIds.some((id) => !scopeItemIds.includes(id) || !initialItems.has(id) || !currentItems.has(id) ||
        !sameRef(sameDecision(requireValue(initialItems.get(id))), sameDecision(requireValue(currentItems.get(id)))))) agentFail("stale_revision");
      const structuredTargets = saved.editBindings;
      if (!structuredTargets.length || !sameRef(structuredTargets.map((target) => target.editId), revisionDraft.edits.filter((edit) => edit.selected).map((edit) => edit.id))) agentFail("revision_binding_mismatch");
      for (const target of structuredTargets) {
        if (target.manuscriptId !== v.manuscriptId || target.itemIds.some((id) => !itemIds.includes(id))) agentFail("revision_binding_mismatch");
        const before = manuscript.readOpinionField({ manuscriptId: v.manuscriptId, draftId: resolved.baseDraftId, sectionId: target.sectionId,
          blockId: target.blockId, field: target.field, ...(target.cell ? { cell: target.cell } : {}) }),
          after = manuscript.readOpinionField({ manuscriptId: v.manuscriptId, draftId: v.draftId, sectionId: target.sectionId, blockId: target.blockId,
            field: target.field, ...(target.cell ? { cell: target.cell } : {}) });
        if (before.blockDigest !== target.baseBlockDigest || after.blockDigest !== target.afterBlockDigest ||
          before.value.slice(target.start, target.end) !== target.before || after.value.slice(target.afterStart, target.afterEnd) !== target.after) agentFail("revision_binding_mismatch");
      }
      const sourceRefs = stableUnique([...initialRound.comments.flatMap((comment) => comment.sourceRef ? [comment.sourceRef] : []),
        ...initialRound.items.filter((item) => itemIds.includes(item.id)).flatMap((item) => item.evidenceRefs)], (ref) => kernelHash(ref)),
        resultRefs = stableUnique(initialRound.items.filter((item) => itemIds.includes(item.id)).flatMap((item) => item.resultRefs), resultsSourceId);
      found.push({ kind: "revision", roundCandidateId, draftCandidateId: opinionDraftId, roundId: initialRound.roundId, itemIds,
        sourceRefs, resultRefs, contentDigest: kernelBytesHash(savedRead.markdown), target: { artifactId: resolved.baseArtifactId, revisionId: resolved.baseRevisionId },
        structuredDraft: { manuscriptId: v.manuscriptId, draftId: v.draftId, revisionDraftCandidateId: candidate.id, baseDraftId: resolved.baseDraftId,
          baseReceiptId: resolved.baseReceiptId, documentDigest: kernelHash(savedRead.manuscript) }, structuredTargets });
    }
    if (found.length > 1) agentFail("relation_mismatch");
    return found[0] ?? null;
  }

  async recordRevisionAdoption(input: unknown) {
    const v = kernelRecord(input, ["candidateId", "itemIds", "artifactId", "baseRevisionId", "newRevisionId", "receiptId", "editIds"]);
    for (const key of ["candidateId", "artifactId", "baseRevisionId", "newRevisionId", "receiptId"]) agentId(v[key]);
    if (!Array.isArray(v.itemIds) || !v.itemIds.length || !Array.isArray(v.editIds)) agentFail("invalid_record");
    const requestId = `adopted-revision:${kernelHash({ receiptId: v.receiptId, itemIds: v.itemIds })}`;
    const prior = this.materials.byRequest(`opinions:${requestId}`);
    if (prior) return this.view(this.readSnapshot(String(v.candidateId)).snapshot.roundCandidateId ?? String(v.candidateId));
    const { receipt, read } = this.matrixReceipt(String(v.artifactId), String(v.newRevisionId), String(v.receiptId));
    const artifact = this.materials.list().artifacts.find((row) => row.id === v.artifactId), revision = artifact?.revisions.find((row) => row.id === v.newRevisionId);
    if (!receipt.resultingObjects.some((object) => object.kind === "revision" && object.id === v.newRevisionId) ||
      read.material.textRevision?.baseRevisionId !== v.baseRevisionId || revision?.parentRevisionId !== v.baseRevisionId) agentFail("receipt_mismatch");
    const base = this.readSnapshot(String(v.candidateId)), roundCandidateId = base.snapshot.roundCandidateId ?? base.candidate.id;
    const latestDraftId = this.latestDraftId(roundCandidateId), latest = this.readSnapshot(latestDraftId);
    const initialRound = base.snapshot.round, round = latest.snapshot.round;
    const itemIds = v.itemIds as string[], editIds = v.editIds as string[];
    if (itemIds.some((id) => !initialRound.items.some((item) => item.id === id) || !round.items.some((item) => item.id === id))) agentFail("relation_mismatch");
    const initialItems = new Map(initialRound.items.map((item) => [item.id, item])), currentItems = new Map(round.items.map((item) => [item.id, item]));
    const initialComments = new Map(initialRound.comments.map((comment) => [comment.id, comment])), currentComments = new Map(round.comments.map((comment) => [comment.id, comment]));
    const decisionBasis = (item: OpinionItem) => ({ id: item.id, commentId: item.commentId, parentItemId: item.parentItemId, sourceSpan: item.sourceSpan,
      summary: item.summary, category: item.category, target: item.target, disposition: item.disposition });
    if (itemIds.some((id) => {
      const before = requireValue(initialItems.get(id)), current = requireValue(currentItems.get(id));
      return !sameRef(decisionBasis(before), decisionBasis(current)) ||
        !sameRef(initialComments.get(before.commentId), currentComments.get(current.commentId));
    })) agentFail("stale_revision");
    const afterRefs = this.adoptedRevisionAfterRefs({ artifactId: String(v.artifactId), baseRevisionId: String(v.baseRevisionId), newRevisionId: String(v.newRevisionId), receiptId: String(v.receiptId),
      opinionDraftId: base.candidate.id, roundCandidateId, itemIds, editIds });
    const binding: OpinionRevisionBinding = { id: `opn_change_${kernelHash({ receiptId: v.receiptId, itemIds: v.itemIds }).slice(0, 24)}`,
      itemIds, artifactId: v.artifactId as string, baseRevisionId: v.baseRevisionId as string, newRevisionId: v.newRevisionId as string,
      receiptId: v.receiptId as string, editIds, afterRefs };
    const updated = parseOpinionRound({ ...round, version: round.version + 1, previousDraftId: latest.candidate.id, items: round.items.map((item) =>
      binding.itemIds.includes(item.id) ? { ...item, workStatus: "candidate_ready", changes: [...item.changes.filter((change) => change.id !== binding.id), binding] } : item) });
    const candidate = await this.writeSnapshot(updated, requestId, roundCandidateId, [latest.candidate.id]);
    return this.view(roundCandidateId, candidate.id);
  }
  private async recordStructuredRevisionAdoption(input: { artifactId: string; revisionId: string; receiptId: string }, receipt: ReturnType<typeof parseKernelReceipt>, checked: ReturnType<KernelOpinions["matrixReceipt"]>, provenance: ManagedOpinionProvenance) {
    const structuredDraft = provenance.structuredDraft ?? agentFail("opinion_binding_changed"), structuredTargets = provenance.structuredTargets ?? agentFail("opinion_binding_changed"),
      marker = checked.read.material.manuscript ?? agentFail("opinion_binding_changed"), baseArtifactId = provenance.target?.artifactId ?? agentFail("opinion_binding_changed"),
      baseRevisionId = provenance.target?.revisionId ?? agentFail("opinion_binding_changed");
    if (receipt.effectKind !== "append_revision" || marker.manuscriptId !== structuredDraft.manuscriptId || marker.draftId !== structuredDraft.draftId ||
      marker.documentDigest !== structuredDraft.documentDigest || marker.target?.artifactId !== baseArtifactId || marker.target.revisionId !== baseRevisionId ||
      input.artifactId !== baseArtifactId || !receipt.resultingObjects.some((object) => object.kind === "revision" && object.id === input.revisionId)) agentFail("receipt_mismatch");
    const artifact = this.materials.list().artifacts.find((row) => row.id === input.artifactId), revision = artifact?.revisions.find((row) => row.id === input.revisionId);
    if (revision?.parentRevisionId !== baseRevisionId) agentFail("receipt_mismatch");
    const manuscripts = this.manuscripts(), adopted = manuscripts.read({ manuscriptId: structuredDraft.manuscriptId, draftId: structuredDraft.draftId });
    if (adopted.adoption?.artifactId !== input.artifactId || adopted.adoption.revisionId !== input.revisionId || adopted.adoption.receiptId !== input.receiptId ||
      adopted.adoption.draftId !== structuredDraft.draftId || kernelHash(adopted.manuscript) !== structuredDraft.documentDigest) agentFail("receipt_mismatch");
    const baseSnapshot = this.readSnapshot(provenance.draftCandidateId), roundCandidateId = baseSnapshot.snapshot.roundCandidateId ?? baseSnapshot.candidate.id,
      revisionCandidate = this.materials.candidate(structuredDraft.revisionDraftCandidateId), revisionRecord = kernelRecord(
        JSON.parse(this.materials.blob(revisionCandidate.material.parsed.digest, revisionCandidate.material.parsed.bytes).toString("utf8")),
        ["format", "schemaVersion", "projectId", "candidateId", "roundCandidateId", "draftId", "artifactId", "revisionId", "originalDigest", "parsedDigest", "itemIds", "edits", "structured"]),
      scopeItemIds = Array.isArray(revisionRecord.itemIds) ? revisionRecord.itemIds.map((id) => requiredId(id)) : agentFail("opinion_binding_changed"),
      initialRound = baseSnapshot.snapshot.round, revisionBase = this.structuredRevisionBase(this.read({ candidateId: roundCandidateId, draftId: baseSnapshot.candidate.id }), scopeItemIds).value,
      revisionDraft = this.readRevisionValue(structuredDraft.revisionDraftCandidateId, revisionBase), saved = revisionDraft.structured?.savedManuscriptDraft;
    if (revisionDraft.roundCandidateId !== provenance.roundCandidateId || saved?.draftId !== structuredDraft.draftId || saved.manuscriptId !== structuredDraft.manuscriptId ||
      !sameRef(revisionDraft.edits.filter((edit) => edit.selected).map((edit) => edit.id), structuredTargets.map((target) => target.editId)) ||
      !sameRef(saved.editBindings, structuredTargets)) agentFail("opinion_binding_changed");
    const associatedItems = stableUnique(structuredTargets.flatMap((target) => target.itemIds), (id) => id), itemIds = [...provenance.itemIds];
    if (!sameRef(associatedItems.sort(), [...itemIds].sort()) || itemIds.some((id) => !scopeItemIds.includes(id))) agentFail("opinion_binding_changed");
    for (const target of structuredTargets) {
      const after = manuscripts.readOpinionField({ manuscriptId: structuredDraft.manuscriptId, draftId: structuredDraft.draftId, sectionId: target.sectionId,
        blockId: target.blockId, field: target.field, ...(target.cell ? { cell: target.cell } : {}) });
      if (after.blockDigest !== target.afterBlockDigest || after.value.slice(target.afterStart, target.afterEnd) !== target.after) agentFail("receipt_mismatch");
    }
    const requestId = `adopted-revision:${kernelHash({ receiptId: input.receiptId, itemIds })}`, prior = this.materials.byRequest(`opinions:${requestId}`);
    if (prior) return this.view(roundCandidateId);
    const latestDraftId = this.latestDraftId(roundCandidateId), latest = this.readSnapshot(latestDraftId), round = latest.snapshot.round;
    const currentItems = new Map(round.items.map((item) => [item.id, item])), initialItems = new Map(initialRound.items.map((item) => [item.id, item])),
      initialComments = new Map(initialRound.comments.map((comment) => [comment.id, comment])), currentComments = new Map(round.comments.map((comment) => [comment.id, comment])),
      decisionBasis = (item: OpinionItem) => ({ id: item.id, commentId: item.commentId, parentItemId: item.parentItemId, sourceSpan: item.sourceSpan,
        summary: item.summary, category: item.category, target: item.target, disposition: item.disposition });
    if (itemIds.some((id) => {
      const before = initialItems.get(id), current = currentItems.get(id);
      return !before || !current || !sameRef(decisionBasis(before), decisionBasis(current)) || !sameRef(initialComments.get(before.commentId), currentComments.get(current.commentId));
    })) agentFail("stale_revision");
    const binding: OpinionRevisionBinding = { id: `opn_change_${kernelHash({ receiptId: input.receiptId, itemIds }).slice(0, 24)}`, itemIds,
      artifactId: input.artifactId, baseRevisionId, newRevisionId: input.revisionId, receiptId: input.receiptId,
      editIds: revisionDraft.edits.filter((edit) => edit.selected).map((edit) => edit.id), afterRefs: [], structuredTargets: structuredTargets.map((target) => ({ ...target })) };
    const targetReviews = [...round.targetReviews], revisionEdits = new Map(revisionDraft.edits.filter((edit) => edit.selected).map((edit) => [edit.id, edit]));
    const updatedItems = round.items.map((item) => {
      if (!itemIds.includes(item.id)) return item;
      const previousTarget = item.target;
      let target = previousTarget;
      if (previousTarget.status === "confirmed" && previousTarget.structured) {
        const previousLocation = previousTarget.structured, linkedTarget = structuredTargets.find((candidate) => candidate.itemIds.includes(item.id) &&
          previousTarget.artifactId === baseArtifactId && previousTarget.revisionId === baseRevisionId && previousLocation.manuscriptId === candidate.manuscriptId &&
          previousLocation.sectionId === candidate.sectionId && previousLocation.blockId === candidate.blockId && previousLocation.field === candidate.field &&
          sameRef(previousLocation.cell ?? null, candidate.cell ?? null) && previousLocation.blockDigest === candidate.baseBlockDigest &&
          previousTarget.start === candidate.start && previousTarget.end === candidate.end && previousTarget.quote === candidate.before);
        if (linkedTarget) {
          const newTarget: Extract<OpinionItem["target"], { status: "confirmed" }> = { ...previousTarget, artifactId: input.artifactId, revisionId: input.revisionId,
            start: linkedTarget.afterStart, end: linkedTarget.afterEnd, quote: linkedTarget.after,
            structured: { ...previousLocation, draftId: structuredDraft.draftId, artifactId: input.artifactId,
              revisionId: input.revisionId, receiptId: input.receiptId, blockDigest: linkedTarget.afterBlockDigest } };
          const edit = revisionEdits.get(linkedTarget.editId) ?? agentFail("revision_binding_mismatch");
          targetReviews.push({ id: `opn_target_review_${kernelHash({ receiptId: input.receiptId, itemId: item.id, editId: linkedTarget.editId }).slice(0, 24)}`,
            itemId: item.id, previousTarget, newTarget, reviewedChangeIds: [binding.id], reason: edit.reason });
          target = newTarget;
        }
      }
      return { ...item, target, workStatus: "candidate_ready" as const, changes: [...item.changes.filter((change) => change.id !== binding.id), binding] };
    });
    const updated = parseOpinionRound({ ...round, version: round.version + 1, previousDraftId: latest.candidate.id, items: updatedItems, targetReviews });
    const candidate = await this.writeSnapshot(updated, requestId, roundCandidateId, [latest.candidate.id, baseSnapshot.candidate.id, checked.read.material.candidateId,
      structuredDraft.revisionDraftCandidateId]);
    return this.view(roundCandidateId, candidate.id);
  }
  async recordAdoptedRevisionFromReceipt(input: { artifactId: string; revisionId: string; receiptId: string }) {
    const { receipt, read } = this.matrixReceipt(input.artifactId, input.revisionId, input.receiptId);
    const provenance = read.material.opinions, textRevision = read.material.textRevision;
    if (receipt.effectKind !== "append_revision" || provenance?.kind !== "revision") return null;
    if (provenance.structuredDraft) return this.recordStructuredRevisionAdoption(input, receipt, { receipt, read }, provenance);
    if (!textRevision) return null;
    if (textRevision.artifactId !== input.artifactId || textRevision.baseRevisionId !== provenance.target?.revisionId) agentFail("opinion_binding_changed");
    const candidate = this.materials.candidate(textRevision.draftCandidateId);
    const draft = kernelRecord(JSON.parse(this.materials.blob(candidate.material.parsed.digest, candidate.material.parsed.bytes).toString("utf8")),
      ["format", "schemaVersion", "projectId", "candidateId", "roundCandidateId", "draftId", "artifactId", "revisionId", "originalDigest", "parsedDigest", "itemIds", "edits"]);
    if (draft.format !== "sestina-opinion-revision-draft" || draft.schemaVersion !== "1.0.0" || draft.projectId !== this.projectId ||
      draft.roundCandidateId !== provenance.roundCandidateId || draft.draftId !== provenance.draftCandidateId || draft.artifactId !== input.artifactId ||
      draft.revisionId !== textRevision.baseRevisionId || !Array.isArray(draft.edits)) agentFail("opinion_binding_changed");
    const editIds = (draft.edits as unknown[]).flatMap((raw) => {
      const edit = kernelRecord(raw, ["id", "itemIds", "start", "end", "original", "replacement", "selected", "reason", "byteStart", "byteEnd"]);
      return edit.selected === true && Array.isArray(edit.itemIds) && edit.itemIds.some((id) => provenance.itemIds.includes(String(id))) ? [String(edit.id)] : [];
    });
    if (!editIds.length) agentFail("opinion_binding_changed");
    return this.recordRevisionAdoption({ candidateId: provenance.draftCandidateId, itemIds: provenance.itemIds, artifactId: input.artifactId,
      baseRevisionId: textRevision.baseRevisionId, newRevisionId: input.revisionId, receiptId: input.receiptId, editIds });
  }
  listAdoptableRevisions(input: unknown) {
    const v = kernelRecord(input, ["candidateId", "draftId", "itemIds"]);
    agentId(v.candidateId); agentId(v.draftId);
    if (!Array.isArray(v.itemIds) || v.itemIds.length > 128) agentFail("invalid_record");
    const view = this.read({ candidateId: v.candidateId, draftId: v.draftId }), items = view.round.items.filter((item) => (v.itemIds as string[]).includes(item.id));
    if (!(v.itemIds as string[]).length) return [];
    if (items.length !== v.itemIds.length) agentFail("relation_mismatch");
    const receipts = this.db.all<{ receipt_id: string; data: string }>("SELECT receipt_id,data FROM research_transition_receipts WHERE project_id=?", this.projectId);
    return this.artifacts().flatMap((artifact) => artifact.revisions.flatMap((revision) => {
      const material = revision.managedMaterial;
      if (!material || (!material.results && !material.literature)) return [];
      const receiptRow = receipts.find((row) => {
        try {
          const receipt = parseKernelReceipt(JSON.parse(row.data));
          return receipt.effectKind === "append_revision" && receipt.resultingObjects.some((object) => object.kind === "artifact" && object.id === artifact.id) &&
            receipt.resultingObjects.some((object) => object.kind === "revision" && object.id === revision.id);
        } catch { return false; }
      });
      if (!receiptRow || !revision.parentRevisionId) return [];
      try {
        const checked = this.matrixReceipt(artifact.id, revision.id, receiptRow.receipt_id), fragments = checked.read.fragments.slice(0, 256).flatMap((fragment) => {
          const source = this.materials.read({ artifactId: artifact.id, revisionId: revision.id, fragmentId: fragment.id });
          if (!source.sourceRef) return [];
          return [{ sourceRef: parseMaterialSourceRef(source.sourceRef), excerpt: source.text.slice(0, 1200), truncated: source.text.length > 1200 }];
        });
        return [{ artifactId: artifact.id, revisionId: revision.id, baseRevisionId: revision.parentRevisionId, receiptId: checked.receipt.id,
          kind: material.results ? "results" as const : requireValue(material.literature).kind, active: artifact.activeRevisionId === revision.id,
          fragments, afterRefs: fragments.map((fragment) => fragment.sourceRef) }];
      } catch { return []; }
    }));
  }
  async linkAdoptedRevision(input: unknown) {
    const v = kernelRecord(input, ["candidateId", "draftId", "itemIds", "artifactId", "revisionId", "receiptId", "afterRefs"]);
    for (const key of ["candidateId", "artifactId", "revisionId", "receiptId"]) agentId(v[key]);
    if (!Array.isArray(v.itemIds) || !v.itemIds.length) agentFail("invalid_record");
    const adopted = this.matrixReceipt(String(v.artifactId), String(v.revisionId), String(v.receiptId)), material = adopted.read.material;
    if ((!material.results && !material.literature) || adopted.receipt.effectKind !== "append_revision") agentFail("relation_mismatch");
    const artifact = this.materials.list().artifacts.find((row) => row.id === v.artifactId), revision = artifact?.revisions.find((row) => row.id === v.revisionId);
    const baseRevisionId = revision?.parentRevisionId ?? material.results?.target?.revisionId ?? material.literature?.target?.revisionId;
    if (!baseRevisionId || revision?.parentRevisionId !== baseRevisionId) agentFail("relation_mismatch");
    const candidateId = requiredId(v.candidateId), root = this.readSnapshot(candidateId), roundCandidateId = root.snapshot.roundCandidateId ?? root.candidate.id;
    const draftId = v.draftId === undefined ? undefined : requiredId(v.draftId);
    const base = draftId === undefined ? root : this.readSnapshot(draftId);
    if ((base.snapshot.roundCandidateId ?? base.candidate.id) !== roundCandidateId || this.latestDraftId(roundCandidateId) !== base.candidate.id) agentFail("stale_revision");
    const round = base.snapshot.round;
    const itemIds = v.itemIds as string[];
    if (itemIds.some((id) => !round.items.some((item) => item.id === id))) agentFail("relation_mismatch");
    if (!Array.isArray(v.afterRefs) || !v.afterRefs.length || v.afterRefs.length > 128) agentFail("invalid_record");
    const afterRefs = (v.afterRefs as unknown[]).map((raw) => {
      const ref = this.actualSource(raw).sourceRef;
      if (!ref || ref.artifactId !== v.artifactId || ref.revisionId !== v.revisionId) agentFail("relation_mismatch");
      return parseMaterialSourceRef(ref);
    });
    const binding: OpinionRevisionBinding = { id: `opn_change_${kernelHash({ receiptId: v.receiptId, itemIds: v.itemIds }).slice(0, 24)}`,
      itemIds, artifactId: v.artifactId as string, baseRevisionId, newRevisionId: v.revisionId as string,
      receiptId: v.receiptId as string, editIds: [], afterRefs: stableUnique(afterRefs, (ref) => kernelHash(ref)) };
    const resultRefs = material.results?.sourceRefs ?? [];
    const updated = parseOpinionRound({ ...round, version: round.version + 1, previousDraftId: String(v.candidateId), items: round.items.map((item) =>
      binding.itemIds.includes(item.id) ? { ...item, changes: [...item.changes, binding], resultRefs: stableUnique([...item.resultRefs, ...resultRefs], resultsSourceId) } : item) });
    const requestId = `linked-revision:${kernelHash({ receiptId: v.receiptId, itemIds })}`;
    const prior = this.materials.byRequest(`opinions:${requestId}`);
    if (prior) return this.view(roundCandidateId, prior.id);
    const candidate = await this.writeSnapshot(updated, requestId, roundCandidateId, [base.candidate.id]);
    return this.view(candidate.id);
  }

  decomposeInput(input: unknown) {
    const v = kernelRecord(input, ["roundCandidateId", "draftCandidateId", "commentIds"]); agentId(v.roundCandidateId); agentId(v.draftCandidateId);
    if (!Array.isArray(v.commentIds) || !v.commentIds.length || v.commentIds.length > 128) agentFail("invalid_record");
    const draft = this.readSnapshot(v.draftCandidateId), actualRoot = draft.snapshot.roundCandidateId ?? draft.candidate.id;
    if (actualRoot !== v.roundCandidateId || this.latestDraftId(v.roundCandidateId) !== v.draftCandidateId) agentFail("stale_revision");
    const round = draft.snapshot.round;
    const comments = round.comments.filter((comment) => (v.commentIds as unknown[]).includes(comment.id));
    if (comments.length !== v.commentIds.length) agentFail("relation_mismatch");
    const m = this.materials.read({ artifactId: round.manuscript.artifactId, revisionId: round.manuscript.revisionId });
    if (m.newerRevisionId) agentFail("revision_baseline_changed");
    const hasDocx = comments.some((comment) => comment.docxOrigin), manuscriptRefs = hasDocx
      ? comments.flatMap((comment) => this.docxTargetSourceRefs(round, comment))
      : m.fragments.map((fragment) => this.materials.read({ artifactId: round.manuscript.artifactId, revisionId: round.manuscript.revisionId, fragmentId: fragment.id }).sourceRef);
    const refs = stableUnique([...comments.flatMap((comment) => comment.sourceRef ? [comment.sourceRef] : []), ...manuscriptRefs], (ref) => kernelHash(ref));
    const workflow: WorkflowInput = { schemaVersion: "1.0.0", kind: "opinion_decompose", revision: 1,
      config: { roundCandidateId: v.roundCandidateId, draftCandidateId: v.draftCandidateId, commentIds: comments.map((comment) => comment.id),
        manuscript: { artifactId: round.manuscript.artifactId, revisionId: round.manuscript.revisionId, digest: round.manuscript.parsedDigest },
        comments: comments.map((comment) => ({ id: comment.id, text: comment.text, ...(comment.sourceRef ? { sourceKey: sourceKey(comment.sourceRef) } :
           comment.docxOrigin ? { docxOrigin: { kind: "docx_comment", snapshotCandidateId: comment.docxOrigin.snapshotCandidateId, snapshotId: comment.docxOrigin.snapshotId,
             fileDigest: comment.docxOrigin.fileDigest, parserVersion: comment.docxOrigin.parserVersion, commentId: comment.docxOrigin.commentId,
             externalQuote: comment.docxOrigin.externalQuote, locator: comment.docxOrigin.locator, sourceRange: comment.docxOrigin.sourceRange,
             mapping: comment.docxOrigin.mapping, reportedAuthor: comment.docxOrigin.reportedAuthor, reportedDate: comment.docxOrigin.reportedDate,
             externalState: comment.docxOrigin.externalState } } : {}), start: comment.start, end: comment.end })), confirmed: true } };
    return { workflow, materials: refs, sources: refs, outboundContext: { purpose: "opinion_decompose", commentIds: comments.map((comment) => comment.id), manuscript: { artifactId: round.manuscript.artifactId, revisionId: round.manuscript.revisionId } } };
  }
  private prepareAuthorReply(roundCandidateId: string, draftId: string, round: OpinionRound, rawMatrix: unknown,
    scope: string[], associationIds: string[]) {
    const matrix = kernelRecord(rawMatrix, ["artifactId", "revisionId", "receiptId"]);
    const artifactId = requiredId(matrix.artifactId), revisionId = requiredId(matrix.revisionId), receiptId = requiredId(matrix.receiptId);
    const provenance = this.matrixReceipt(artifactId, revisionId, receiptId).read.material.opinions;
    if (provenance?.kind !== "matrix" || provenance.roundCandidateId !== roundCandidateId) agentFail("matrix_not_adopted");
    this.assertMatrixScope(provenance, round, scope);
    const dependencyIds = new Set([artifactId, round.manuscript.artifactId]);
    const commentIdentities: OpinionCommentRecord[] = [];
    const items = round.items.filter(item => scope.includes(item.id)).map(item => {
      const comment = this.currentMappedComment(round, item) ?? agentFail("source_changed");
      this.assertMappedCommentSource(comment);
      if (comment.sourceRef) dependencyIds.add(comment.sourceRef.artifactId);
      if (comment.text.slice(item.sourceSpan.start, item.sourceSpan.end) !== item.sourceSpan.text) agentFail("source_changed");
      commentIdentities.push(comment);
      return { id: item.id, text: item.sourceSpan.text, disposition: item.disposition.kind, reason: item.disposition.reason };
    });
    const excerpts: Record<string, string> = {};
    const associations = associationIds.map(id => {
      const association = round.authorAssociations?.find(row => row.id === id && scope.includes(row.itemId));
      if (!association || this.authorStatus(association, round).status !== "current") agentFail("opinion_author_basis_local_only");
      return association;
    });
    const authorBasis = associations.map(({ id, itemId, reason, fact }): OpinionTaskAuthorBasis => {
      const identity = { id, itemId, reason };
      if (fact.kind === "text_change") return { ...identity, kind: fact.kind, before: fact.before, afterText: fact.afterText };
      if (fact.kind === "manuscript_statement_review" || fact.kind === "manuscript_mapping_observation" ||
          fact.kind === "analysis_units" || fact.kind === "supplementary_group_comparison" || fact.kind === "word_follow_up_overall_statistics") agentFail("opinion_author_basis_local_only");
      const { citation, reference } = fact;
      const { title, authors, year, doi } = reference;
      const bibliography = { title, authors, year, doi };
      dependencyIds.add(citation.sourceRef.artifactId);
      if (citation.authorEvidence) dependencyIds.add(citation.authorEvidence.matrixRef.artifactId);
      if (reference.bibliographyBinding) dependencyIds.add(reference.bibliographyBinding.artifactId);
      if (fact.kind !== "current_excerpt") return { ...identity, kind: fact.kind, reference: bibliography };
      const { sourceRef, start, end, quote } = citation, actual = this.actualSource(sourceRef);
      if (sourceKey(sourceRef) !== citation.sourceKey || end <= start ||
        !isExactUtf16Boundary(actual.text, start) || !isExactUtf16Boundary(actual.text, end) || actual.text.slice(start, end) !== quote)
        agentFail("opinion_author_basis_local_only");
      excerpts[id] = quote;
      return { ...identity, kind: fact.kind, reference: bibliography, excerpt: { sourceRef, start, end } };
    });
    const dependencyArtifactIds = [...dependencyIds].sort();
    const dependencies = dependencyArtifactIds.map(id => {
      const active = this.artifacts().find(row => row.id === id && !row.tombstone)?.activeRevisionId;
      if (!active) agentFail("opinion_author_basis_local_only");
      const { material } = this.materials.read({ artifactId: id, revisionId: active });
      return { id, active, digest: material.parsed.digest, permissionVersion: material.privacyVersion };
    });
    const materials = authorReplyMaterialScopes(authorBasis);
    const materialRefs = stableUnique(authorBasis.flatMap(basis => basis.kind === "current_excerpt" ? [basis.excerpt.sourceRef] : []), sourceKey);
    const authorContext: OpinionTaskAuthorContext = {
      selectionDigest: kernelHash({ associations, commentIdentities, dependencies }),
      dependencyArtifactIds, items, authorBasis,
    };
    const workflow: WorkflowInput = { schemaVersion: "1.0.0", kind: "opinion_reply", revision: 1,
      config: { roundCandidateId, draftCandidateId: draftId, matrix: { artifactId, revisionId, receiptId }, scope,
        authorReasons: [], evidenceRefs: [], materialRefs, selectedResults: [], confirmed: true,
        items: [{ kind: "author_reply_selection", ...authorContext }] } };
    const context = { items, authorBasis, excerpts };
    return { workflow, materials, context, previewHash: kernelHash({ workflow, materials, context }) };
  }

  private authorReplyInput(input: unknown) {
    const v = kernelRecord(input, ["candidateId", "draftId", "matrix", "scope", "authorAssociationIds", "evidenceRefs", "selectedResults"]);
    if ([v.evidenceRefs, v.selectedResults].some(value => value !== undefined && (!Array.isArray(value) || value.length))) agentFail("opinion_author_basis_local_only");
    const draftId = requiredId(v.draftId), candidateId = requiredId(v.candidateId);
    const root = this.readSnapshot(candidateId), roundCandidateId = root.snapshot.roundCandidateId ?? root.candidate.id;
    if (this.latestDraftId(roundCandidateId) !== draftId) agentFail("stale_revision");
    const { snapshot } = this.readSnapshot(draftId);
    if ((snapshot.roundCandidateId ?? draftId) !== roundCandidateId) agentFail("relation_mismatch");
    return this.prepareAuthorReply(roundCandidateId, draftId, snapshot.round, v.matrix, this.authorIds(v.scope), this.authorIds(v.authorAssociationIds));
  }

  replyContextPreview(input: unknown) {
    return withMaterialVerificationScope(this.db, this.projectId, () => {
      const { context, previewHash } = this.authorReplyInput(input);
      return { context, previewHash };
    });
  }

  confirmedAuthorReplyInput(input: unknown) {
    const { outbound, previewHash, ...selection } = kernelRecord(input, ["candidateId", "draftId", "matrix", "scope", "authorAssociationIds", "evidenceRefs", "selectedResults", "outbound", "previewHash"]);
    if (outbound !== true || typeof previewHash !== "string") agentFail("opinion_author_basis_local_only");
    return withMaterialVerificationScope(this.db, this.projectId, () => {
      const prepared = this.authorReplyInput(selection);
      if (prepared.previewHash !== previewHash) agentFail("opinion_author_basis_local_only");
      return { workflow: prepared.workflow, materials: prepared.materials, sources: [],
        outboundContext: { purpose: "opinion_reply", scope: prepared.workflow.config.scope, matrix: prepared.workflow.config.matrix } };
    });
  }

  verifyAuthorReplyScope(workflow: WorkflowInput, materials: AgentMaterialScope[]) {
    return withMaterialVerificationScope(this.db, this.projectId, () => {
      const config = workflow.config, context = opinionTaskAuthorContext(config) ?? agentFail("opinion_author_basis_local_only");
      const roundCandidateId = requiredId(config.roundCandidateId), draftId = requiredId(config.draftCandidateId);
      const { snapshot } = this.readSnapshot(draftId);
      if ((snapshot.roundCandidateId ?? draftId) !== roundCandidateId) agentFail("opinion_author_basis_local_only");
      const current = this.readSnapshot(this.latestDraftId(roundCandidateId)).snapshot.round;
      const expected = this.prepareAuthorReply(roundCandidateId, draftId, current, config.matrix,
        this.authorIds(config.scope), context.authorBasis.map(row => row.id));
      if (!sameRef(expected.workflow, workflow) || !sameRef(expected.materials, materials)) agentFail("opinion_author_basis_local_only");
      return context;
    });
  }

  replyInput(input: unknown) {
    const v = kernelRecord(input, ["candidateId", "draftId", "matrix", "scope", "evidenceRefs", "selectedResults", "confirmed"]);
    agentId(v.candidateId); agentId(v.draftId); if (v.confirmed !== true) agentFail("outbound_permission_denied");
    if (!Array.isArray(v.scope) || !v.scope.length || !Array.isArray(v.evidenceRefs) || !Array.isArray(v.selectedResults)) agentFail("invalid_record");
    const view = this.read({ candidateId: v.candidateId, draftId: v.draftId }), matrix = kernelRecord(v.matrix, ["artifactId", "revisionId", "receiptId"]);
    const adopted = this.matrixReceipt(String(matrix.artifactId), String(matrix.revisionId), String(matrix.receiptId));
    const provenance = adopted.read.material.opinions;
    if (provenance?.kind !== "matrix" || provenance.roundCandidateId !== view.roundCandidateId) agentFail("matrix_not_adopted");
    this.assertMatrixScope(provenance, view.round, v.scope as string[]);
    const staleItemIds = new Set(this.opinionInvalidations(view.round).flatMap((entry) => entry.itemIds));
    if ((v.scope as string[]).some((id) => staleItemIds.has(id))) agentFail("revision_baseline_changed");
    const evidenceRefs = (v.evidenceRefs as unknown[]).map((ref) => { this.actualSource(ref); return parseMaterialSourceRef(ref); });
    const selectedResults = (v.selectedResults as ResultsSelectedSource[]).map((selected) => {
      const actual = resolveResultsSource(this.runs, selected.ref);
      if (selected.sourceId !== resultsSourceId(actual.ref) || selected.projectionDigest !== kernelHash(actual) || !sameRef(selected.projection, actual)) agentFail("result_unproven");
      return { ...selected, projection: actual, projectionDigest: kernelHash(actual) };
    });
    const items = view.round.items.filter((item) => (v.scope as string[]).includes(item.id));
    if (view.round.authorAssociations?.some(association => association.fact.kind !== "manuscript_statement_review" && association.fact.kind !== "manuscript_mapping_observation" &&
        association.fact.kind !== "supplementary_group_comparison" && association.fact.kind !== "word_follow_up_overall_statistics" && (v.scope as string[]).includes(association.itemId)))
      agentFail("opinion_author_basis_local_only");
    if (selectedResults.some((selected) => !items.some((item) => item.resultRefs.some((ref) => resultsSourceId(ref) === selected.sourceId)))) agentFail("result_unproven");
    const commentMap = new Map(items.map((item) => {
      const comment = this.currentMappedComment(view.round, item);
      if (!comment) agentFail("source_changed");
      this.assertMappedCommentSource(comment);
      return [item.commentId, comment] as const;
    }));
    const targetRefs = items.flatMap((item) => {
      if (item.target.status !== "confirmed") return [];
      if (item.target.structured) { this.assertCurrentStructuredOpinionTarget(item); return []; }
      const source = this.materials.read({ artifactId: item.target.artifactId, revisionId: item.target.revisionId,
        fragmentId: item.target.fragmentId ?? agentFail("invalid_record") });
      if (!source.sourceRef || source.text.slice(item.target.start, item.target.end) !== item.target.quote) agentFail("revision_baseline_changed");
      return [parseMaterialSourceRef(source.sourceRef)];
    });
    const adoptedAfterRefs = items.flatMap((item) => item.changes.flatMap((change) => {
      if (!change.newRevisionId || !change.receiptId) return [];
      this.matrixReceipt(change.artifactId, change.newRevisionId, change.receiptId);
      for (const ref of change.afterRefs) {
        if (ref.artifactId !== change.artifactId || ref.revisionId !== change.newRevisionId) agentFail("relation_mismatch");
        this.actualSource(ref);
      }
      const structuredRefs = (change.structuredTargets ?? []).filter((target) => target.itemIds.includes(item.id))
        .flatMap((target) => this.structuredTargetSourceRefs(change, target));
      return [...change.afterRefs, ...structuredRefs];
    }));
    const materialRefs = stableUnique([...items.flatMap((item) => [commentMap.get(item.commentId)?.sourceRef, ...item.evidenceRefs].filter((ref): ref is MaterialSourceRef => Boolean(ref))), ...evidenceRefs, ...targetRefs, ...adoptedAfterRefs], (ref) => kernelHash(ref));
    const workflow: WorkflowInput = { schemaVersion: "1.0.0", kind: "opinion_reply", revision: 1,
      config: { roundCandidateId: view.roundCandidateId, draftCandidateId: v.draftId, matrix: { artifactId: matrix.artifactId, revisionId: matrix.revisionId, receiptId: matrix.receiptId },
        scope: v.scope, authorReasons: items.map((item) => ({ itemId: item.id, disposition: item.disposition.kind, reason: item.disposition.reason })),
        evidenceRefs, materialRefs, items: items.map((item) => ({ id: item.id, commentId: item.commentId, comment: commentMap.get(item.commentId),
          summary: item.summary, category: item.category, sourceSpan: item.sourceSpan, target: item.target, disposition: item.disposition,
        workStatus: item.workStatus, taskLinks: item.taskLinks, changes: item.changes, evidenceRefs: [...item.evidenceRefs, ...evidenceRefs], resultRefs: item.resultRefs })), selectedResults, confirmed: true } };
    return { workflow, materials: materialRefs, sources: selectedResults.map((source) => source.projection), outboundContext: { purpose: "opinion_reply", scope: v.scope, matrix: { artifactId: matrix.artifactId, revisionId: matrix.revisionId, receiptId: matrix.receiptId } } };
  }

  /** One immutable author edit. Keep the original comments, target reviews,
   * decisions and the previous draft. No Word thread is sent or reopened. */
  async saveCorrectionAnswers(input: {
    roundCandidateId: string; draftId: string; manuscriptId: string; afterDraftId: string;
    refs: ResultsSourceRef[]; requestKey: string; parents: string[];
    answers: { itemId: string; blockId: string; text: string; reason: string }[];
  }, guard: () => void) {
    const { roundCandidateId, draftId, manuscriptId, afterDraftId, answers, refs } = input;
    const round = this.readSnapshot(draftId).snapshot.round;
    if (round.manuscript.structured?.manuscriptId !== manuscriptId ||
        this.latestDraftId(roundCandidateId) !== draftId || round.items.length !== answers.length ||
        new Set(answers.map(a => a.itemId)).size !== answers.length) agentFail("relation_mismatch");
    const after = this.authorVersion(manuscriptId, afterDraftId);
    const { version, document } = after;
    this.assertAuthorAncestry(this.authorVersion(manuscriptId, round.manuscript.structured.draftId).version, version);
    const choices = opinionUnitChoices(this.materials, version, document);
    const targetReviews = [...round.targetReviews];
    const associations: OpinionAuthorAssociation[] = [];
    const items = round.items.map(item => {
      const answer = answers.find(a => a.itemId === item.id) ?? agentFail("relation_mismatch");
      const section = document.sections.find(s => s.blocks.some(b => b.id === answer.blockId)) ?? agentFail("relation_mismatch");
      const block = section.blocks.find(b => b.id === answer.blockId) ?? agentFail("relation_mismatch");
      if (!["methods", "prose"].includes(block.kind) || !block.text.trim() || item.changes.length ||
          item.reproductionRefs?.length || item.evidenceRefs.length || item.disposition.kind !== "explain") agentFail("relation_mismatch");
      const span = { start: 0, end: block.text.length, quote: block.text };
      const { target: structured } = this.manuscripts().inspectOpinionTarget({ ...version, ...span,
        field: "text", sectionId: section.id, blockId: block.id });
      const target = { status: "confirmed" as const, artifactId: version.artifactId, revisionId: version.revisionId, ...span, structured };
      targetReviews.push({ id: "opn_target_review_" + kernelHash({ draftId, target, answer }).slice(0,24),
        previousTarget: item.target, newTarget: target, itemId: item.id, reviewedChangeIds: [], reason: answer.reason });
      for (const ref of refs) {
        const fact = choices.find(({ fact: f }) => f.kind === "analysis_units" && !f.via && !f.supplement &&
          f.group.kind === "overall" && sameRef(f.sourceRef, ref))?.fact ?? agentFail("result_unproven");
        associations.push({ id: authorAssociationId(item.id, fact), itemId: item.id, fact, reason: answer.reason });
      }
      return { ...item, target, resultRefs: refs, disposition: { kind: "explain" as const, reason: answer.reason } };
    });
    const revised = { ...round, items, version: round.version + 1, previousDraftId: draftId, targetReviews,
      authorAssociationHistory: [...(round.authorAssociationHistory ?? []), ...(round.authorAssociations ?? [])],
      authorAssociations: associations };
    const responses = answers.map(({ itemId, text, reason }) => {
      const previous = round.responses.filter(r => r.itemIds.includes(itemId));
      if (previous.length !== 1 || previous[0]?.itemIds.length !== 1) agentFail("opinion_response_scope");
      const old = previous[0];
      const response: OpinionResponse = { id: old.id, itemIds: [itemId], text, selected: true, status: "needs_calibration",
        staleReasons: [], claimBindings: [], bindingHistory: [...(old.bindingHistory ?? []), ...old.claimBindings], unverifiedClaims: [] };
      for (const match of text.matchAll(/[^。！？!?\n]+[。！？!?]?/gu)) {
        const quote = match[0], start = match.index, end = start + quote.length;
        if (!quote.trim()) continue;
        for (const a of associations.filter(a => a.itemId === itemId)) {
          const author = { reason, historical: false, basisDigest: this.authorClaimDigest(revised, a, response), itemIds: [itemId] };
          const id = "opn_author_claim_" + kernelHash({ responseId: old.id, start, end, text: quote, referenceId: a.id, author }).slice(0,32);
          response.claimBindings.push({ id, start, end, text: quote, referenceId: a.id, author, kind: "author_basis" });
        }
      }
      if (!response.claimBindings.length) agentFail("opinion_response_incomplete");
      return response;
    });
    const next = parseOpinionRound({ ...revised, responses });
    const saved = await this.writeSnapshot(next, input.requestKey, roundCandidateId, [draftId, ...input.parents], () => {
      if (this.latestDraftId(roundCandidateId) !== draftId) agentFail("stale_revision");
      guard();
    });
    return saved.id;
  }
  async prepareMatrix(input: unknown): Promise<MaterialCandidate> {
    const v = kernelRecord(input, ["candidateId", "draftId", "reason"]); agentId(v.candidateId); agentId(v.draftId); kernelText(v.reason, 4096);
    const view = this.read({ candidateId: v.candidateId, draftId: v.draftId }), selected = view.round.items.filter((item) => item.disposition.kind !== "pending");
    if (!selected.length) agentFail("selection_empty");
    const sourceRefs = stableUnique([...view.round.comments.flatMap((comment) => comment.sourceRef ? [comment.sourceRef] : []), ...selected.flatMap((item) => item.evidenceRefs)], (ref) => kernelHash(ref));
    const resultRefs = stableUnique(selected.flatMap((item) => item.resultRefs), (ref) => resultsSourceId(ref));
    for (const item of view.round.items) for (const ref of item.reproductionRefs ?? [])
      if (!sameRef(ref, this.reproductionEvidence(ref.reportId, ref.targetId))) agentFail("result_unproven");
    const markdown = renderOpinionMatrix(view.round) + this.reproductionStatusText(view.reproductionStatuses);
    const opinions: ManagedOpinionProvenance = { kind: "matrix", roundCandidateId: view.roundCandidateId, draftCandidateId: view.draftId, roundId: view.round.roundId,
      itemIds: selected.map((item) => item.id), sourceRefs, resultRefs, contentDigest: kernelBytesHash(markdown) };
    const parentIds = stableUnique([view.roundCandidateId, view.draftId, ...this.commentCandidateIds(view.round.comments), ...sourceRefs.map((ref) => sourceCandidateId(this.materials, ref)),
      ...view.round.items.flatMap((item) => (item.reproductionRefs ?? []).flatMap((ref) => [ref.reportId, ref.contractId, ref.candidateId]))], (id) => id);
    return this.materials.intake({ requestId: `opinion-matrix:${kernelHash({ draftId: view.draftId, itemIds: opinions.itemIds, reason: v.reason,
      ...(view.reproductionStatuses.length ? { markdown } : {}) })}`,
      name: "意见处置矩阵.md", mode: "text", text: markdown, derivedFromCandidateIds: parentIds }, undefined, undefined, undefined, undefined, opinions);
  }

  async prepareReplies(input: unknown, allowHistoricalDraft = false): Promise<MaterialCandidate> {
    const v = kernelRecord(input, ["candidateId", "draftId", "matrix", "scope", "reason", "responseId"]);
    agentId(v.candidateId); agentId(v.draftId); kernelText(v.reason, 4096);
    if (v.responseId !== undefined) agentId(v.responseId);
    if (!Array.isArray(v.scope) || !v.scope.length || v.scope.length > 128) agentFail("invalid_record");
    const view = this.read({ candidateId: v.candidateId, draftId: v.draftId }), matrix = kernelRecord(v.matrix, ["artifactId", "revisionId", "receiptId"]);
    if (v.responseId !== undefined && !allowHistoricalDraft && this.latestDraftId(view.roundCandidateId) !== view.draftId) agentFail("stale_revision");
    const adopted = this.matrixReceipt(String(matrix.artifactId), String(matrix.revisionId), String(matrix.receiptId)), matrixProvenance = adopted.read.material.opinions;
    if (matrixProvenance?.kind !== "matrix" || matrixProvenance.roundCandidateId !== view.roundCandidateId) agentFail("matrix_not_adopted");
    this.assertMatrixScope(matrixProvenance, view.round, v.scope as string[]);
    const items = view.round.items.filter((item) => (v.scope as string[]).includes(item.id));
    if (items.length !== v.scope.length || items.some((item) => item.disposition.kind === "pending")) agentFail("relation_mismatch");
    const intersectingResponses = view.round.responses.filter((response) => response.selected && response.itemIds.some((id) => (v.scope as string[]).includes(id)));
    if (intersectingResponses.some((response) => response.itemIds.some((id) => !(v.scope as string[]).includes(id)))) agentFail("opinion_response_scope");
    if (v.responseId !== undefined) {
      const response = view.round.responses.find(row => row.id === v.responseId && row.selected);
      if (response?.itemIds.length !== v.scope.length || response.itemIds.some(id => !(v.scope as string[]).includes(id)) ||
        intersectingResponses.length !== 1 || intersectingResponses[0]?.id !== response.id) agentFail("opinion_response_scope");
    }
    const responses = intersectingResponses;
    const staleItemIds = new Set(view.invalidations.flatMap((entry) => entry.itemIds));
    if (responses.some((response) => response.staleReasons.length || response.itemIds.some((id) => staleItemIds.has(id)))) agentFail("revision_baseline_changed");
    const covered = new Set(responses.flatMap((response) => response.itemIds.filter((id) => (v.scope as string[]).includes(id))));
    if (responses.length === 0 || (v.scope as string[]).some((id) => !covered.has(id)) || responses.some((response) => !response.text.trim())) agentFail("opinion_response_incomplete");
    const round = parseOpinionRound({ ...view.round, responses });
    const markdown = renderOpinionReplies(round) + this.reproductionStatusText(view.reproductionStatuses.filter((status) => (v.scope as string[]).includes(status.itemId))),
      commentMap = new Map(round.comments.map((comment) => [comment.id, comment]));
    const mappedCommentRefs = items.flatMap((item) => {
      const current = this.currentMappedComment(round, item);
      if (!current) agentFail("source_changed");
      this.assertMappedCommentSource(current);
      return [commentMap.get(item.commentId)?.sourceRef, current.sourceRef].filter((ref): ref is MaterialSourceRef => Boolean(ref));
    });
    const targetRefs = items.flatMap((item) => {
      if (item.target.status !== "confirmed") return [];
      if (item.target.structured) { this.assertCurrentStructuredOpinionTarget(item); return []; }
      const source = this.materials.read({ artifactId: item.target.artifactId, revisionId: item.target.revisionId,
        fragmentId: item.target.fragmentId ?? agentFail("invalid_record") });
      if (!source.sourceRef || source.text.slice(item.target.start, item.target.end) !== item.target.quote) agentFail("revision_baseline_changed");
      return [parseMaterialSourceRef(source.sourceRef)];
    });
    const sourceRefs = stableUnique([...mappedCommentRefs, ...items.flatMap((item) => item.evidenceRefs), ...targetRefs,
      ...items.flatMap((item) => item.changes.flatMap((change) => change.afterRefs))], (ref) => kernelHash(ref));
    const resultRefs = stableUnique(items.flatMap((item) => item.resultRefs), resultsSourceId);
    const revisionBindings = stableUnique(items.flatMap((item) => item.changes).filter((change) => change.newRevisionId !== null && change.receiptId !== null).map((change) => {
      const newRevisionId = requireValue(change.newRevisionId), receiptId = requireValue(change.receiptId);
      this.matrixReceipt(change.artifactId, newRevisionId, receiptId);
      change.afterRefs.forEach((ref) => this.actualSource(ref));
      change.structuredTargets?.forEach((target) => { this.assertStructuredRevisionTarget(change, target); });
      return { id: change.id, itemIds: change.itemIds, artifactId: change.artifactId, baseRevisionId: change.baseRevisionId,
        newRevisionId, receiptId, editIds: change.editIds, afterRefs: change.afterRefs,
        ...(change.structuredTargets?.length ? { structuredTargets: change.structuredTargets.map((target) => ({ ...target })) } : {}) };
    }), (binding) => binding.id);
    const opinions: ManagedOpinionProvenance = { kind: "replies", roundCandidateId: view.roundCandidateId, draftCandidateId: view.draftId,
      roundId: view.round.roundId, itemIds: v.scope as string[], sourceRefs, resultRefs, contentDigest: kernelBytesHash(markdown),
      matrix: { artifactId: matrix.artifactId as string, revisionId: matrix.revisionId as string, receiptId: matrix.receiptId as string }, revisionBindings };
    const parents = stableUnique([view.roundCandidateId, view.draftId, adopted.read.material.candidateId, ...sourceRefs.map((ref) => sourceCandidateId(this.materials, ref)),
      ...items.flatMap((item) => (item.reproductionRefs ?? []).flatMap((ref) => [ref.reportId, ref.contractId, ref.candidateId]))], (id) => id);
    return this.materials.intake({ requestId: `opinion-replies:${kernelHash({ draftId: view.draftId, matrix: opinions.matrix, scope: opinions.itemIds, markdown, reason: v.reason })}`,
      name: "逐条回复.md", mode: "text", text: markdown, derivedFromCandidateIds: parents }, undefined, undefined, undefined, undefined, opinions,
      undefined, undefined, () => {
        if (v.responseId !== undefined && !allowHistoricalDraft && this.latestDraftId(view.roundCandidateId) !== view.draftId) agentFail("stale_revision");
      });
  }

  async applyReplyCandidate(input: unknown): Promise<OpinionView> {
    const v = kernelRecord(input, ["candidateId", "draftId", "runId", "agentCandidateId"]);
    for (const key of ["candidateId", "draftId", "runId", "agentCandidateId"]) agentId(v[key]);
    const roundCandidateId = String(v.candidateId), draftId = String(v.draftId), runId = String(v.runId), agentCandidateId = String(v.agentCandidateId);
    const requestId = `reply-candidate:${kernelHash({ roundCandidateId, runId, agentCandidateId })}`;
    const prior = this.materials.byRequest(`opinions:${requestId}`);
    const view = this.read(prior ? { candidateId: roundCandidateId } : { candidateId: roundCandidateId, draftId });
    if (!prior && view.draftId !== this.latestDraftId(roundCandidateId)) agentFail("stale_revision");
    const run = this.runs.read(runId), workflow = run.scope.workflow;
    if (run.status !== "completed" || run.forgotten || workflow?.kind !== "opinion_reply") agentFail("relation_mismatch");
    const config = kernelRecord(workflow.config, ["roundCandidateId", "draftCandidateId", "matrix", "scope", "authorReasons", "evidenceRefs", "materialRefs", "items", "selectedResults", "confirmed"]);
    const authorContext = opinionTaskAuthorContext(config);
    const scope = config.scope;
    if (config.confirmed !== true || config.roundCandidateId !== roundCandidateId || typeof config.draftCandidateId !== "string" ||
      !Array.isArray(scope) || !scope.length || !sameRef(scope, [...new Set(scope as string[])]) || (!authorContext && !Array.isArray(config.items)) || !Array.isArray(config.evidenceRefs) || !Array.isArray(config.selectedResults))
      agentFail("opinion_binding_changed");
    // The workflow was authorized against an earlier server snapshot. Allow
    // reply-only drafts created afterward, but require the configured snapshot
    // to be an authenticated ancestor in this same round's immutable chain.
    const configuredDraftId = config.draftCandidateId;
    const configured = this.readSnapshot(configuredDraftId);
    if ((configured.snapshot.roundCandidateId ?? configured.candidate.id) !== roundCandidateId) agentFail("opinion_binding_changed");
    let ancestorId = view.draftId;
    const visitedDrafts = new Set<string>(), ancestorIds = new Set<string>([view.draftId]);
    while (ancestorId !== configuredDraftId) {
      if (visitedDrafts.has(ancestorId)) agentFail("opinion_binding_changed");
      visitedDrafts.add(ancestorId);
      const ancestor = this.readSnapshot(ancestorId);
      if ((ancestor.snapshot.roundCandidateId ?? ancestor.candidate.id) !== roundCandidateId || !ancestor.snapshot.round.previousDraftId)
        agentFail("opinion_binding_changed");
      ancestorId = ancestor.snapshot.round.previousDraftId;
      ancestorIds.add(ancestorId);
    }
    if (!ancestorIds.has(draftId)) agentFail("opinion_binding_changed");
    const scopeIds = scope as string[];
    const matrix = kernelRecord(config.matrix, ["artifactId", "revisionId", "receiptId"]);
    const matrixAdoption = this.matrixReceipt(String(matrix.artifactId), String(matrix.revisionId), String(matrix.receiptId));
    const matrixProvenance = matrixAdoption.read.material.opinions;
    if (matrixProvenance?.kind !== "matrix" || matrixProvenance.roundCandidateId !== roundCandidateId) agentFail("matrix_not_adopted");
    this.assertMatrixScope(matrixProvenance, view.round, scopeIds);
    const selectedItems = view.round.items.filter((item) => scopeIds.includes(item.id));
    if (selectedItems.length !== scopeIds.length) agentFail("relation_mismatch");
    const configItems = (Array.isArray(config.items) && !authorContext ? config.items : []).map(raw => kernelRecord(raw, ["id", "commentId", "comment", "summary", "category", "sourceSpan", "target", "disposition", "workStatus", "taskLinks", "changes", "evidenceRefs", "resultRefs"]));
    if (authorContext) this.runs.verifyOpinionAuthorScope(run.scope);
    else {
      const expectedConfigItems = selectedItems.map(item => {
        const comment = this.currentMappedComment(view.round, item) ?? agentFail("source_changed");
        this.assertMappedCommentSource(comment);
        return {
          id: item.id, commentId: item.commentId, comment, summary: item.summary, category: item.category, sourceSpan: item.sourceSpan,
          target: item.target, disposition: item.disposition, workStatus: item.workStatus, taskLinks: item.taskLinks,
          changes: item.changes, evidenceRefs: [...item.evidenceRefs, ...(config.evidenceRefs as MaterialSourceRef[])], resultRefs: item.resultRefs,
        };
      });
      if (!sameRef(configItems, expectedConfigItems)) agentFail("opinion_binding_changed");
    }
    // Reapplying a candidate after reply-only edits returns the latest tip and
    // never replaces author text. The item/config comparison above still
    // rejects changed disposition, target, evidence, results or task links.
    if (prior && !authorContext) {
      const priorSnapshot = this.readSnapshot(prior.id);
      if ((priorSnapshot.snapshot.roundCandidateId ?? priorSnapshot.candidate.id) !== roundCandidateId)
        agentFail("opinion_binding_changed");
      return this.view(roundCandidateId);
    }
    const records = this.runs.details(runId).records;
    const candidate = records.find((record) => record.kind === "candidate" && record.id === agentCandidateId && record.payload.status === "indexed");
    if (!candidate) agentFail("source_missing");
    const reads = authorContext ? this.runs.opinionAuthorCandidateCoverage(run, candidate) : undefined;
    const output = parseStoredOpinionReplyOutput(JSON.parse(this.runs.candidateText(runId, agentCandidateId)));
    const covered = new Set<string>();
    for (const response of output.responses) {
      if (response.itemIds.some((id) => !scopeIds.includes(id)) || response.itemIds.some((id) => covered.has(id))) agentFail("opinion_response_scope");
      response.itemIds.forEach((id) => covered.add(id));
      if (response.authorBasisSuggestions?.some(suggestion => !authorContext || !reads || !authorReplySuggestionRead(response, suggestion, authorContext, reads))) agentFail("result_unproven");
      const linkedItems = selectedItems.filter((item) => response.itemIds.includes(item.id));
      for (const binding of response.claimBindings) {
        if (response.text.slice(binding.start, binding.end) !== binding.text) agentFail("result_unproven");
        const valid = binding.kind === "evidence" ? linkedItems.some((item) => item.evidenceRefs.some((ref) => kernelHash(ref) === binding.referenceId)) &&
          (config.evidenceRefs as MaterialSourceRef[]).some((ref) => kernelHash(ref) === binding.referenceId) &&
          linkedItems.some((item) => item.evidenceRefs.some((ref) => kernelHash(ref) === binding.referenceId && Boolean(this.actualSource(ref))))
          : binding.kind === "result" ? linkedItems.some((item) => item.resultRefs.some((ref) => resultsSourceId(ref) === binding.referenceId)) &&
          (config.selectedResults as ResultsSelectedSource[]).some((selected) => resultsSourceId(selected.ref) === binding.referenceId && Boolean(resolveResultsSource(this.runs, selected.ref)))
          : linkedItems.some((item) => item.changes.some((change) => {
            if (change.id !== binding.referenceId || !change.newRevisionId || !change.receiptId || !change.itemIds.some((id) => response.itemIds.includes(id))) return false;
            this.matrixReceipt(change.artifactId, change.newRevisionId, change.receiptId);
            if (change.afterRefs.length) {
              change.afterRefs.forEach((ref) => this.actualSource(ref));
              return true;
            }
            const targets = (change.structuredTargets ?? []).filter((target) => target.itemIds.some((id) => response.itemIds.includes(id)));
            if (!targets.length) return false;
            targets.forEach((target) => { this.assertStructuredRevisionTarget(change, target); });
            return true;
          })) &&
          (configItems as { changes?: OpinionRevisionBinding[] }[]).some((item) => item.changes?.some((change) => change.id === binding.referenceId && change.newRevisionId && change.receiptId &&
            Boolean(this.matrixReceipt(change.artifactId, change.newRevisionId, change.receiptId))));
        if (!valid) agentFail("result_unproven");
      }
    }
    if (scopeIds.some((id) => !covered.has(id))) agentFail("opinion_response_incomplete");
    if (prior) return this.view(roundCandidateId);
    // Candidate normalization already added unbound completion claims as unverified; retain that exact status.
    const responses: OpinionResponse[] = output.responses.map(({ id, itemIds, text, claimBindings, unverifiedClaims }) => ({
      id: authorContext ? piReplyResponseId(runId, agentCandidateId, id) : `opn_response_${kernelHash({ runId, agentCandidateId, id }).slice(0, 24)}`,
      itemIds, text, claimBindings, unverifiedClaims, selected: true, status: "needs_calibration", staleReasons: [],
    }));
    const round = parseOpinionRound({ ...view.round, version: view.round.version + 1, previousDraftId: draftId,
      responses: [...view.round.responses.map((response) => response.itemIds.some((id) => scopeIds.includes(id)) ? { ...response, selected: false } : response), ...responses] });
    const saved = await this.writeSnapshot(round, requestId, roundCandidateId, [draftId, matrixAdoption.read.material.candidateId], authorContext ? () => {
      if (this.materials.byRequest(`opinions:${requestId}`)) return;
      if (this.latestDraftId(roundCandidateId) !== draftId) agentFail("stale_revision");
      this.runs.verifyOpinionAuthorScope(run.scope);
    } : undefined);
    return this.view(roundCandidateId, saved.id);
  }

  receiptForAdoptedRevision(input: { artifactId: string; revisionId: string; receiptId: string }) {
    return this.matrixReceipt(input.artifactId, input.revisionId, input.receiptId);
  }
  validateMaterial(material: MaterialCandidate["material"]) {
    const p = material.opinions;
    if (!p) return;
    const { candidate, snapshot } = this.readSnapshot(p.draftCandidateId);
    if (p.roundCandidateId !== (snapshot.roundCandidateId ?? candidate.id) || p.roundId !== snapshot.round.roundId || material.original.digest !== p.contentDigest) agentFail("opinion_binding_changed");
    if (p.itemIds.some((id) => !snapshot.round.items.some((item) => item.id === id))) agentFail("opinion_binding_changed");
    const evidenceItems = p.kind === "matrix" ? snapshot.round.items : snapshot.round.items.filter((row) => p.itemIds.includes(row.id));
    for (const association of snapshot.round.authorAssociations ?? []) if (evidenceItems.some(item => item.id === association.itemId)) this.verifyAuthorFact(association.fact);
    for (const item of evidenceItems) for (const ref of item.reproductionRefs ?? [])
      if (!sameRef(ref, this.reproductionEvidence(ref.reportId, ref.targetId))) agentFail("result_unproven");
    if (p.kind === "replies") {
      const matrix = p.matrix ?? agentFail("matrix_not_adopted"); this.matrixReceipt(matrix.artifactId, matrix.revisionId, matrix.receiptId);
      for (const binding of p.revisionBindings ?? []) {
        this.matrixReceipt(binding.artifactId, binding.newRevisionId, binding.receiptId);
        for (const ref of binding.afterRefs) this.actualSource(ref);
        binding.structuredTargets?.forEach((target) => { this.assertStructuredRevisionTarget(binding as OpinionRevisionBinding, target); });
      }
    } else if (p.kind === "revision") {
      const target = requireValue(p.target);
      if (p.structuredDraft) {
        const manuscript = material.manuscript, structured = p.structuredDraft;
        if (manuscript?.manuscriptId !== structured.manuscriptId || manuscript.draftId !== structured.draftId || manuscript.documentDigest !== structured.documentDigest ||
          manuscript.target?.artifactId !== target.artifactId || manuscript.target.revisionId !== target.revisionId ||
          !p.structuredTargets?.length || p.structuredTargets.some((row) => row.itemIds.some((id) => !p.itemIds.includes(id))))
          agentFail("opinion_binding_changed");
      } else {
        const textRevision = material.textRevision;
        if (textRevision?.artifactId !== target.artifactId || textRevision.baseRevisionId !== target.revisionId) agentFail("opinion_binding_changed");
      }
    }
    for (const ref of p.sourceRefs) this.actualSource(ref);
    for (const ref of p.resultRefs) resolveResultsSource(this.runs, ref);
  }
  validatePreparedMaterial(material: MaterialCandidate["material"], scopedResponseId: string | null = null) {
    this.validateMaterial(material);
    const p = material.opinions;
    if (!p) return;
    const latest = this.read({ candidateId: p.roundCandidateId });
    if (p.kind === "revision") {
      const target = requireValue(p.target);
      const source = this.materials.read({ artifactId: target.artifactId, revisionId: target.revisionId });
      if (source.newerRevisionId) agentFail("revision_baseline_changed");
      return;
    }
    const sourceRound = this.readSnapshot(p.draftCandidateId).snapshot.round;
    const selected = p.itemIds;
    const selectedLinks = (round: OpinionRound) => (round.authorAssociations ?? []).filter(a => selected.includes(a.itemId));
    if (!sameRef(selectedLinks(sourceRound), selectedLinks(latest.round))) agentFail("opinion_binding_changed");
    if (p.kind === "replies" && latest.claimStatuses.some(state => (state.status === "needs_review" || state.status === "unavailable") &&
      latest.round.responses.some(response => response.id === state.responseId && response.itemIds.some(id => selected.includes(id))))) agentFail("opinion_binding_changed");
    if (p.kind === "matrix") this.assertMatrixScope(p, latest.round, selected);
    else {
      const matrix = requireValue(p.matrix);
      const adoptedMatrix = this.matrixReceipt(matrix.artifactId, matrix.revisionId, matrix.receiptId).read.material.opinions;
      if (adoptedMatrix?.kind !== "matrix") agentFail("matrix_not_adopted");
      this.assertMatrixScope(adoptedMatrix, latest.round, selected);
    }
    const selectedStatuses = this.reproductionStatuses(latest.round).filter((entry) => selected.includes(entry.itemId));
    if (selectedStatuses.some((entry) => entry.status === "unverifiable")) agentFail("opinion_binding_changed");
    if (p.kind === "matrix") {
      if (this.reproductionStatuses(sourceRound).some((entry) => entry.status === "unverifiable")) agentFail("opinion_binding_changed");
      const beforeItems = sourceRound.items.filter((item) => selected.includes(item.id));
      if (beforeItems.some((item) => !sameRef(item.reproductionRefs ?? [], latest.round.items.find((row) => row.id === item.id)?.reproductionRefs ?? [])))
        agentFail("opinion_binding_changed");
      if (sourceRound.items.some((item) => item.reproductionRefs?.length)) {
        const refreshed = this.projectRound(sourceRound);
        const markdown = renderOpinionMatrix(refreshed.round) + this.reproductionStatusText(refreshed.reproductionStatuses);
        if (kernelBytesHash(markdown) !== p.contentDigest) agentFail("opinion_binding_changed");
      }
      return;
    }
    const before = new Map(sourceRound.items.filter((item) => selected.includes(item.id)).map((item) => [item.id, item]));
    const current = new Map(latest.round.items.filter((item) => selected.includes(item.id)).map((item) => [item.id, item]));
    const comparableItems = selected.map((id) => [requireValue(before.get(id)), requireValue(current.get(id))] as const);
    if (comparableItems.some(([previous, next]) => !sameRef(
      { changes: previous.changes, evidenceRefs: previous.evidenceRefs, resultRefs: previous.resultRefs, reproductionRefs: previous.reproductionRefs ?? [], workStatus: previous.workStatus },
      { changes: next.changes, evidenceRefs: next.evidenceRefs, resultRefs: next.resultRefs, reproductionRefs: next.reproductionRefs ?? [], workStatus: next.workStatus },
    ))) agentFail("opinion_binding_changed");
    const frozenProjection = this.projectRound(sourceRound);
    const beforeResponses = frozenProjection.round.responses.filter((response) => response.selected && response.itemIds.every((id) => selected.includes(id)) && response.itemIds.some((id) => selected.includes(id)));
    if (latest.round.responses.some(response => response.selected && response.itemIds.some(id => selected.includes(id)) &&
      response.itemIds.some(id => !selected.includes(id)))) agentFail("opinion_response_scope");
    const currentResponses = latest.round.responses.filter((response) => response.selected && response.itemIds.every((id) => selected.includes(id)) && response.itemIds.some((id) => selected.includes(id)));
    const responseKey = (response: OpinionResponse) => ({ id: response.id, itemIds: response.itemIds, text: response.text, claimBindings: response.claimBindings, unverifiedClaims: response.unverifiedClaims });
    if (scopedResponseId !== null) {
      const identity = (response: OpinionResponse) => ({ id: response.id, itemIds: response.itemIds });
      if (beforeResponses.length !== 1 || beforeResponses[0]?.id !== scopedResponseId ||
        !sameRef(beforeResponses.map(identity), currentResponses.map(identity)) ||
        beforeResponses.some(response => response.staleReasons.length) ||
        frozenProjection.invalidations.some(entry => entry.itemIds.some(id => selected.includes(id))) ||
        frozenProjection.claimStatuses.some(state => state.responseId === scopedResponseId && (state.status === "needs_review" || state.status === "unavailable")))
        agentFail("opinion_binding_changed");
    } else if (!sameRef(beforeResponses.map(responseKey), currentResponses.map(responseKey))) agentFail("opinion_binding_changed");
    if (this.opinionInvalidations(latest.round).some((entry) => entry.itemIds.some((id) => selected.includes(id)))) agentFail("opinion_binding_changed");
  }
}

/** Server-only reply result normalization hook; runtime supplies already verified source-read proofs. */
export function normalizeOpinionWorkflowResult(
  runs: KernelRuns,
  fence: AgentFence,
  workflowKind: "opinion_decompose" | "opinion_reply",
  text: string,
  approvedSourceRefs: readonly MaterialSourceRef[],
  resultReadProof: OpinionResultsReadProof = [],
  reads: OpinionReadCoverage = new Map(),
): string {
  const run = runs.assertFence(fence), workflow = run.scope.workflow;
  if (workflow?.kind !== workflowKind) agentFail("relation_mismatch");
  const parsed = JSON.parse(text) as unknown;
  if (workflowKind === "opinion_decompose") {
    const output = (awaitlessParseDecomposition(parsed));
    const c = kernelRecord(workflow.config, ["roundCandidateId", "draftCandidateId", "commentIds", "manuscript", "comments", "confirmed"]);
    agentId(c.roundCandidateId); agentId(c.draftCandidateId);
    if (!Array.isArray(c.comments) || !Array.isArray(c.commentIds)) agentFail("invalid_record");
    const comments = (c.comments as unknown[]).map((raw) => {
      const row = kernelRecord(raw, ["id", "text", "sourceKey", "docxOrigin", "start", "end"]);
      agentId(row.id); kernelText(row.text, row.docxOrigin === undefined ? 16384 : 2_097_152);
      agentInt(row.start); agentInt(row.end);
      const origin = row.docxOrigin === undefined ? undefined : parseOpinionDocxCommentOrigin(row.docxOrigin);
      if (origin && (row.sourceKey !== undefined || row.start !== 0 || row.end !== row.text.length)) agentFail("invalid_record");
      if (!origin) kernelText(row.sourceKey, 512);
      return { id: row.id, text: row.text, ...(row.sourceKey !== undefined ? { sourceKey: row.sourceKey as string } : {}),
        ...(origin ? { docxOrigin: origin } : {}), start: row.start, end: row.end };
    }), commentIds = c.commentIds as string[];
    const commentMap = new Map(comments.map((comment) => [comment.id, comment]));
    for (const item of output.items) {
      const comment = commentMap.get(item.commentId); if (!comment || !commentIds.includes(item.commentId) || item.end > comment.text.length || comment.text.slice(item.start, item.end) !== item.quote) agentFail("source_quote_mismatch");
      if (!comment.docxOrigin) {
        const source = approvedSourceRefs.find((ref) => sourceKey(ref) === comment.sourceKey); if (!source) agentFail("permission_denied");
      }
      const validTarget = approvedSourceRefs.some((ref) => sourceKey(ref) === item.target.sourceKey);
      if (!validTarget) agentFail("permission_denied");
    }
    for (const range of output.unprocessed) {
      const comment = commentMap.get(range.commentId); if (!comment || range.end > comment.text.length || comment.text.slice(range.start, range.end) !== range.quote) agentFail("source_quote_mismatch");
    }
    return JSON.stringify({ revision: 1, items: output.items.map((item) => ({ ...item, target: { ...item.target, status: "needs_confirmation" } })), unprocessed: output.unprocessed });
  }
  const output = awaitlessParseReply(parsed);
  const config = kernelRecord(workflow.config, ["roundCandidateId", "draftCandidateId", "matrix", "scope", "authorReasons", "evidenceRefs", "materialRefs", "items", "selectedResults", "confirmed"]);
  const authorContext = opinionTaskAuthorContext(config);
  if (!Array.isArray(config.evidenceRefs) || !Array.isArray(config.selectedResults) || (!authorContext && !Array.isArray(config.items))) agentFail("invalid_record");
  const evidenceAllowed = new Set((config.evidenceRefs as MaterialSourceRef[]).map((ref) => kernelHash(ref)));
  const evidenceRead = new Set(approvedSourceRefs.map((ref) => kernelHash(ref)));
  const knownSources = new Set([...evidenceAllowed].filter((id) => evidenceRead.has(id)));
  const resultAllowed = new Set((config.selectedResults as ResultsSelectedSource[]).map((ref) => resultsSourceId(ref.ref)));
  const knownResults = new Set(resultReadProof.map((ref) => resultsSourceId(ref.ref)).filter((id) => resultAllowed.has(id)));
  const scope = config.scope as string[];
  const items = (authorContext ? [] : config.items) as { id: string; changes?: OpinionRevisionBinding[]; evidenceRefs?: MaterialSourceRef[]; resultRefs?: ResultsSourceRef[] }[];
  const covered = new Set<string>();
  for (const response of output.responses) {
    if (response.itemIds.some((id) => !scope.includes(id))) agentFail("relation_mismatch");
    if (authorContext) for (const id of response.itemIds) {
      if (covered.has(id)) agentFail("opinion_response_scope");
      covered.add(id);
    }
    if (!authorContext && response.authorBasisSuggestions !== undefined) agentFail("opinion_author_basis_local_only");
    for (const binding of response.claimBindings) {
      if (response.text.slice(binding.start, binding.end) !== binding.text) agentFail("result_unproven");
      const linkedItems = items.filter((item) => response.itemIds.includes(item.id));
      const valid = binding.kind === "evidence" ? knownSources.has(binding.referenceId) && linkedItems.some((item) => item.evidenceRefs?.some((ref) => kernelHash(ref) === binding.referenceId))
        : binding.kind === "result" ? knownResults.has(binding.referenceId) && linkedItems.some((item) => item.resultRefs?.some((ref) => resultsSourceId(ref) === binding.referenceId))
        : linkedItems.some((item) => item.changes?.some((change) => change.id === binding.referenceId && change.newRevisionId && change.receiptId &&
          change.itemIds.some((id) => response.itemIds.includes(id)) && (
            change.afterRefs.some((after) => approvedSourceRefs.some((ref) => kernelHash(after) === kernelHash(ref))) ||
            Boolean(change.structuredTargets?.some((target) => target.itemIds.some((id) => response.itemIds.includes(id)) &&
              typeof target.after === "string" && target.afterBlockDigest && target.sectionId && target.blockId)))));
      if (!valid) agentFail("result_unproven");
    }
  }
  if (authorContext && covered.size !== scope.length) agentFail("opinion_response_incomplete");
  const actionClaim = /\b(?:adopted|revised|updated|added|included|conducted|performed|reran|reanalyzed|completed|calculated|changed|incorporated|demonstrated|found|increased|decreased|improved|worsened|showed|reported)\b|已(?:经)?(?:采纳|修订|修改|更新|补充|新增|完成|进行|重做|重分析|重新分析|重跑|分析|计算|加入|纳入|发现|报告|提高|降低|增加|减少)/iu;
  const unboundActionClaims = (response: OpinionReplyOutput["responses"][number]) => {
    const ranges: { start: number; end: number; text: string }[] = [];
    const pattern = /[^.!?。！？]+[.!?。！？]?/gu;
    for (const match of response.text.matchAll(pattern)) {
      const raw = match[0], trimStart = raw.search(/\S/u), trimmed = raw.trim();
      if (!trimmed || !actionClaim.test(trimmed)) continue;
      const start = match.index + trimStart, end = start + trimmed.length;
      if (!response.claimBindings.some((binding) => binding.start <= start && binding.end >= end)) ranges.push({ start, end, text: trimmed });
    }
    return ranges.map((range) => `Unverified completion statement: ${range.text}`);
  };
  return JSON.stringify({ revision: 1, responses: output.responses.map(response => {
    const suggestions = [], unread = [];
    if (authorContext) for (const suggestion of response.authorBasisSuggestions ?? []) {
      if (authorReplySuggestionRead(response, suggestion, authorContext, reads)) suggestions.push(suggestion);
      else unread.push(`Source excerpt was not fully read for: ${suggestion.text.slice(0, 990).toWellFormed()}`);
    }
    return { ...response, ...(authorContext ? { authorBasisSuggestions: suggestions } : {}),
      unverifiedClaims: [...new Set([...response.unverifiedClaims, ...unboundActionClaims(response), ...unread])], status: "needs_calibration" };
  }) });
}
function awaitlessParseDecomposition(input: unknown): OpinionDecompositionOutput {
  // Imported lazily at the module boundary would obscure the parser contract; keep it explicit.
  return parseOpinionDecompositionOutput(input);
}
function awaitlessParseReply(input: unknown): OpinionReplyOutput { return parseOpinionReplyOutput(input); }
