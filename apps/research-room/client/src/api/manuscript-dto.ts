import { decodeLocalJson, decodeReview } from "./kernel-dto.js";
import { decodeRevisionDeliveryPreview, type RevisionDeliveryPreviewDto } from "./revision-delivery-dto.js";
import { decodeManuscriptBibliographyBinding, decodeManuscriptBibliographyProjection, type ManuscriptBibliographyBindingDto, type ManuscriptBibliographyProjectionDto } from "./manuscript-bibliography-dto.js";
import type { KernelReviewDto } from "./kernel-dto.js";
import type { MaterialSourceRefDto } from "./material-dto.js";
import type { ResultsSourceRefDto } from "./results-dto.js";
import { decodeAnalysisTableJoinAuthorDecision, type AnalysisTableJoinAuthorDecisionDto, type AnalysisTableJoinObservationGroupDto } from "./analysis-table-join-dto.js";
import { manuscriptStatementReviewTextMatches } from "./manuscript-reference-display.js";
import { decodeWorkflowInput, type WorkflowInputDto } from "./workflow-dto.js";
import type { AgentScopeDto } from "./agent-dto.js";

export type ManuscriptSourceKind =
  | "brief"
  | "design"
  | "literature"
  | "results"
  | "figure"
  | "reproduction"
  | "revision_evidence"
  | "source";

export type ManuscriptUpdateSourceKind = Exclude<ManuscriptSourceKind, "revision_evidence">;
export type ManuscriptSelectedSourceKind = Exclude<ManuscriptSourceKind, "revision_evidence" | "source">;

export interface ManuscriptSourceChoiceDto {
  id: string;
  kind: ManuscriptSourceKind;
  title: string;
  artifactId: string | null;
  revisionId: string | null;
  candidateId: string | null;
  draftId: string | null;
  sourceRef: MaterialSourceRefDto | ResultsSourceRefDto | null;
  current: boolean;
  adopted: boolean;
  available: boolean;
  receiptId: string | null;
  runId: string | null;
  figureSources?: { role: "old" | "new"; sourceId: string; ref: ResultsSourceRefDto; projectionDigest: string }[];
}

export interface ManuscriptSourceSelectionDto {
  briefVersionId: string | null;
  design: { candidateId: string; draftId: string } | null;
  literature: { artifactId: string; revisionId: string } | null;
  results: { artifactId: string; revisionId: string } | null;
  reproductionReportId: string | null;
  revisionEvidence: { artifactId: string; revisionId: string }[];
}

export interface ManuscriptCitationDto {
  sourceKey: string;
  start: number;
  end: number;
  quote: string;
  locator: Record<string, unknown>;
  sourceRef: MaterialSourceRefDto;
  manuscriptLocation: { sectionId: string; blockId: string; offset: number };
  /** Explicit bibliographic identity. Omitted in historical manuscripts. */
  referenceId?: string;
  authorEvidence?: {
    schemaVersion: "1.0.0";
    sourceType: "local_author";
    matrixRef: { artifactId: string; revisionId: string };
    adoptionReceiptId: string;
    rowId: string;
    rowDigest: string;
    excerptKey: string;
    linkId: string;
    providedScope: string;
    materialPart: string;
    providedCoverage: string;
    relationReason: string;
    confirmationReason: string;
    gaps: string[];
  };
}

export interface ManuscriptAuthorEvidenceDto {
  schemaVersion: "1.0.0";
  textKind: "paraphrase" | "synthesis" | "hypothesis" | "evidence_gap";
  relationReason: string;
  boundTextDigest: string;
  boundDraftId: string;
  supportStatus: "unverified" | "needs_review";
}

export interface ManuscriptBlockDto {
  id: string;
  kind: string;
  text: string;
  basis: string;
  sourceRefs: MaterialSourceRefDto[];
  citations: ManuscriptCitationDto[];
  resultRefs: ResultsSourceRefDto[];
  resultSources: Record<string, unknown>[];
  bindings: Record<string, unknown>[];
  bindingStatus: string;
  updateStatus: string;
  sourceBlockId?: string;
  resultMaterialRef?: { artifactId: string; revisionId: string };
  statementReview?: ManuscriptStatementReviewDto;
  planRef?: { kind: "brief"; versionId: string } | { kind: "design"; candidateId: string; draftId: string };
  reproductionReportId?: string;
  editKind?: "expression" | "restructure" | "interpretation" | "analysis_suggestion";
  editOrigin?: { kind: "author" | "model_candidate"; runId: string | null; candidateId: string | null; baseDraftId: string; baseBlockDigest: string };
  figureRef?: { artifactId: string; revisionId: string };
  figureCaption?: string;
  figureAltText?: string;
  figureAuthorExplanation?: string;
  tableTitle?: string;
  authorEvidence?: ManuscriptAuthorEvidenceDto;
}

export interface ManuscriptSectionDto {
  id: string;
  kind: string;
  title: string;
  blocks: ManuscriptBlockDto[];
}

export interface ManuscriptDocumentDto {
  format: "sestina-manuscript-draft";
  schemaVersion: "1.0.0";
  projectId: string;
  manuscriptId: string;
  draftId: string;
  parentDraftId: string | null;
  title: string;
  language: string;
  selection: ManuscriptSourceSelectionDto;
  sections: ManuscriptSectionDto[];
  references: ManuscriptReferenceDto[];
  terminology: { term: string; preferred: string; notes: string }[];
  version: number;
  previousDraftId: string | null;
}

export interface ManuscriptReferenceDto {
  id: string;
  sourceRef: MaterialSourceRefDto;
  sourceName: string;
  title: string | null;
  authors: string[];
  year: number | null;
  doi: string | null;
  missingFields: ("author" | "year" | "doi" | "title")[];
  bibliographyBinding?: import("./manuscript-bibliography-dto.js").ManuscriptBibliographyBindingDto;
  bibliographyProjection?: import("./manuscript-bibliography-dto.js").ManuscriptBibliographyProjectionDto;
  reviewMaterialRef?: { artifactId: string; revisionId: string };
  accessScope?: {
    providedScope: string | null;
    readState: "unread" | "partial" | "complete" | "unknown";
    readCharacters: number | null;
    suppliedCharacters: number | null;
    gaps: string[];
  };
}

export interface ManuscriptAdoptionDto {
  artifactId: string;
  revisionId: string;
  receiptId: string;
  reviewId: string;
  revisionDigest: string;
  artifactKind: "manuscript";
}

export interface ManuscriptSummaryDto {
  manuscriptId: string;
  title: string;
  language: string;
  draftId: string;
  version: number;
  draftIds: string[];
  adoption: ManuscriptAdoptionDto | null;
  pendingReview: { reviewId: string; draftId: string } | null;
  updatedAt: string;
}

export interface ManuscriptReadDto {
  manuscript: ManuscriptDocumentDto;
  markdown: string;
  previewHash: string;
  adoption: ManuscriptAdoptionDto | null;
  pendingReview: { reviewId: string; draftId: string } | null;
  sourceStates: ManuscriptSourceStateDto[];
  authorStatements: ManuscriptAuthorStatementDto[];
  citationReferenceIds?: ManuscriptCitationReferenceIdDto[];
}

export interface ManuscriptAuthorStatementDto {
  blockId: string;
  resultMaterialRef: { artifactId: string; revisionId: string; version: number | null };
  status: "current" | "review_required" | "needs_calibration" | "missing";
  review?: {
    target: { artifactId: string; revisionId: string; version: number | null };
    decision: AnalysisTableJoinAuthorDecisionDto;
    reason: string;
  };
  source?: { text: string; reason: string | null };
  manuscriptReview?: ManuscriptStatementReviewDto;
  historicalReview?:
    | { status: "matched"; text: string; review: { target: { artifactId: string; revisionId: string; version: number | null }; decision: AnalysisTableJoinAuthorDecisionDto; reason: string } }
    | { status: "unmatched"; reason: "text_changed_or_ambiguous" | "output_mismatch" | "source_unavailable" };
  wordingChange?: { before: string; after: string };
  judgmentStatus?: "review_required";
  outputs: { role: "old" | "new" | null; ref: ResultsSourceRefDto }[];
}
export interface ManuscriptStatementReviewDto {
  scope: "manuscript_wording";
  target: { artifactId: string; revisionId: string; draftId: string; blockId: string };
  text: string;
  reason: string;
  group: AnalysisTableJoinObservationGroupDto;
  sources: { old: ResultsSourceRefDto; new: ResultsSourceRefDto };
}
export interface ManuscriptStatementPreviewDto {
  previewHash: string;
  review: ManuscriptStatementReviewDto;
}

/** Kernel projection for both historical and explicitly identified citations. */
export interface ManuscriptCitationReferenceIdDto { blockId: string; citationIndex: number; referenceId: string }

export interface ManuscriptUpdatePreviewDto {
  manuscriptId: string;
  draftId: string;
  previewHash: string;
  sourceChanges: {
    sourceKey: string;
    kind: ManuscriptSourceKind;
    blockIds: string[];
    oldRevisionId: string;
    newRevisionId: string;
    state: string;
    reason: string;
    candidates?: ManuscriptReproductionCandidateDto[];
    candidateIssues?: { reportId: string; status: "not_adopted" | "unverifiable"; reason: string }[];
    unresolvedReportCount?: number;
    reproductionComparison?: ManuscriptReproductionComparisonDto;
    blocks: { blockId: string; oldBlock: ManuscriptBlockDto; newBlock: ManuscriptBlockDto; changedFields: string[]; figureChangedFields?: string[]; oldFigure?: ManuscriptFigureUpdateDto | null; newFigure?: ManuscriptFigureUpdateDto | null; oldAuthorStatement?: ManuscriptAuthorStatementDto; newAuthorStatement?: ManuscriptAuthorStatementDto; reproductionConflict?: { authorEdited: boolean; originalText: string; currentText: string; proposedText: string }; resultConflict?: { authorEdited: boolean; originalText: string; currentText: string; proposedText: string } }[];
  }[];
  affectedBlockIds: string[];
  summaryAffected: boolean;
  proposedDocument: ManuscriptDocumentDto;
}

export interface ManuscriptReproductionCandidateDto { reportId: string; contractId: string; groupId: string; relation: "related" | "uncertain"; targetIds: string[]; reason: string }
export interface ManuscriptReproductionComparisonDto {
  relation: "related" | "uncertain"; reason: string;
  old: { reportId: string; contractId: string; groupId: string; contractDigest: string; receiptId: string; runId: string | null; timing: string; sourceRef: unknown; executionStatus: string; markdown: string };
  new: ManuscriptReproductionComparisonDto["old"];
  targets: { targetId: string; relation: "matched" | "added" | "removed"; old: {target: unknown; comparison: unknown} | null; new: {target: unknown; comparison: unknown} | null; changedFields: string[] }[];
}

export interface ManuscriptFigureUpdateDto {
  figureRef: { artifactId: string; revisionId: string };
  title: string;
  caption?: string;
  altText?: string;
  authorExplanation?: string;
  metric: "mean" | "median" | "meanDifference" | "coefficient";
  groups: { identity: { kind: "overall" } | { kind: "value"; value: string } | { kind: "missing" }; label: string }[];
  sourceRef: ResultsSourceRefDto;
  source: {
    sourceId: string;
    method: Record<string, unknown>;
    preparation: Record<string, unknown> | null;
    preparationCommitment: Record<string, unknown> | null;
    projectionDigest: string;
  };
  sources?: { role: "old" | "new"; sourceRef: ResultsSourceRefDto; source: ManuscriptFigureUpdateDto["source"] }[];
  values: { label: string; identity?: ManuscriptFigureUpdateDto["groups"][number]["identity"]; role?: "old" | "new"; rawValue: number | null; valueDisplay: string | null; effectiveN: number; unit: string | null; undefinedReason: string | null; confidenceLevel?: 0.95; lower?: number | null; upper?: number | null }[];
  plotDataDigest: string;
  specDigest: string;
  svgDigest: string;
  svgBytes: number;
  pngDigest: string;
  pngBytes: number;
  pngWidth: number;
  pngHeight: number;
}

export interface ManuscriptSourceStateDto {
  key: string;
  kind: ManuscriptSourceKind;
  blockIds: string[];
  selectedRevisionId: string;
  currentRevisionId: string | null;
  state: "current" | "newer_available" | "changed" | "unavailable";
  reason: string;
}

export interface ManuscriptsDto {
  manuscripts: ManuscriptSummaryDto[];
  sources: ManuscriptSourceChoiceDto[];
}

export interface ManuscriptDraftInputDto {
  requestId: string;
  goal: string;
  workflow: WorkflowInputDto;
  blocks: ManuscriptFrozenBlockDto[];
  materials: AgentScopeDto["materials"];
  sources: MaterialSourceRefDto[];
  selectedResults: { sourceId: string; ref: ResultsSourceRefDto; projection: Record<string, unknown>; projectionDigest: string }[];
  contextBlocks: ManuscriptFrozenBlockDto[];
  outboundContext?: unknown;
}

export interface ManuscriptFrozenBlockDto {
  id: string;
  sectionId: string;
  heading: string;
  kind: string;
  basis: string;
  text: string;
  blockDigest: string;
  sourceRefs: MaterialSourceRefDto[];
  resultRefs: ResultsSourceRefDto[];
}

export interface ManuscriptHandoffPreviewDto {
  manuscriptId: string;
  draftId: string;
  artifactId: string;
  revisionId: string;
  previewHash: string;
  files: ManuscriptHandoffFileDto[];
  choices: { key: string; selection: ManuscriptHandoffAttachmentDto; name: string; bytes: number; digest: string; relation: string }[];
  bibliographyRecords: ManuscriptHandoffBibliographyRecordDto[];
  issues: string[];
  excluded: string[];
  canRerun: false;
  revisionDelivery?: RevisionDeliveryPreviewDto;
}

export type ManuscriptHandoffFileDto =
  | { name: string; encoding: "utf8"; mimeType?: string; text: string; digest: string; bytes: number }
  | { name: string; encoding: "base64"; mimeType: string; base64: string; digest: string; bytes: number };

export type ManuscriptHandoffAttachmentDto =
  | { kind: "run_candidate"; runId: string; candidateId: string }
  | { kind: "material"; artifactId: string; revisionId: string }
  | { kind: "bibliography"; artifactId: string; revisionId: string; entryIds: string[]; format: "bibtex" | "ris" | "csl-json" };

export interface ManuscriptHandoffBibliographyRecordDto {
  referenceId: string;
  citationNumber: number;
  sourceRef: MaterialSourceRefDto;
  sourceName: string;
  binding: ManuscriptBibliographyBindingDto | null;
  projection: ManuscriptBibliographyProjectionDto | null;
  missingFields: ("author" | "year" | "doi" | "title")[];
  identityStatus: "researcher_confirmed" | "unbound";
  contentSupport: "not_established";
}

type Obj = Record<string, unknown>;
const object = (value: unknown): Obj => {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("invalid_manuscript_projection");
  return value as Obj;
};
const str = (v: unknown) => typeof v === "string";
export function decodeMaterialRef(value: unknown): MaterialSourceRefDto {
  const ref = object(value);
  if (ref.schemaVersion !== "1.0.0" || !str(ref.projectId) || !str(ref.artifactId) || !str(ref.revisionId) || !str(ref.digest) || !str(ref.originalDigest) || !str(ref.fragmentId) || !Number.isSafeInteger(ref.permissionVersion) || !["parsed", "partial"].includes(String(ref.availability))) throw Error("invalid_manuscript_projection");
  object(ref.locator);
  return ref as unknown as MaterialSourceRefDto;
}
export function decodeFigureAnalysisRef(value: unknown): ResultsSourceRefDto {
  const ref = object(value), output = object(ref.output), input = ref.input === undefined ? null : object(ref.input);
  const digest = (candidate: unknown) => str(candidate) && /^[a-f0-9]{64}$/.test(candidate);
  if (ref.schemaVersion !== "1.0.0" || !(ref.sourceKind === "analysis-job" || ref.sourceKind === "pi-analysis-job") || !str(ref.projectId) ||
      !str(ref.runId) || !str(ref.jobAttemptId) || !str(ref.ownerTaskId) || !str(ref.ownerAgentId) ||
      !Number.isSafeInteger(ref.goalRevision) || !Number.isSafeInteger(ref.grantRevision) || !str(ref.executionIdentity) ||
      !digest(ref.manifestDigest) || !digest(ref.inputSnapshotDigest) || !digest(ref.methodDigest) ||
      (input !== null && (!str(input.artifactId) || !str(input.revisionId) || !digest(input.digest) || !digest(input.originalDigest) || !str(input.parser))) ||
      !str(output.candidateId) || !str(output.name) || !digest(output.digest) || !Number.isSafeInteger(output.bytes) || Number(output.bytes) < 0) {
    throw Error("invalid_manuscript_projection");
  }
  return ref as unknown as ResultsSourceRefDto;
}
export function decodeManuscriptStatementReview(input: unknown): ManuscriptStatementReviewDto {
  const review = object(input), target = object(review.target), sources = object(review.sources);
  if (review.scope !== "manuscript_wording" || !str(review.text) || !review.text.trim() || !str(review.reason) || !review.reason.trim() ||
      ![target.artifactId, target.revisionId, target.draftId, target.blockId].every(value => str(value) && value.length > 0))
    throw Error("invalid_manuscript_projection");
  decodeAnalysisTableJoinAuthorDecision({ kind: "comparison", group: review.group });
  decodeFigureAnalysisRef(sources.old);
  decodeFigureAnalysisRef(sources.new);
  return review as unknown as ManuscriptStatementReviewDto;
}
export function decodeManuscriptStatementPreview(input: unknown): ManuscriptStatementPreviewDto {
  const value = object(decodeLocalJson(input));
  if (!str(value.previewHash) || !/^[a-f0-9]{64}$/u.test(value.previewHash)) throw Error("invalid_manuscript_projection");
  return { previewHash: value.previewHash, review: decodeManuscriptStatementReview(value.review) };
}
export function decodeAuthorStatement(value: unknown): ManuscriptAuthorStatementDto {
  const statement = object(value), material = object(statement.resultMaterialRef);
  const outputs = statement.outputs;
  const validVersion = (version: unknown) => version === null || Number.isSafeInteger(version) && Number(version) > 0;
  if (!str(statement.blockId) || !statement.blockId || !str(material.artifactId) || !material.artifactId ||
      !str(material.revisionId) || !material.revisionId || !validVersion(material.version) ||
      !["current", "review_required", "needs_calibration", "missing"].includes(String(statement.status)) || !Array.isArray(outputs)) {
    throw Error("invalid_manuscript_projection");
  }
  if (statement.review !== undefined) {
    const review = object(statement.review), target = object(review.target);
    if (!str(target.artifactId) || !target.artifactId || !str(target.revisionId) || !target.revisionId || !validVersion(target.version) || !str(review.reason)) throw Error("invalid_manuscript_projection");
    decodeAnalysisTableJoinAuthorDecision(review.decision);
  }
  for (const raw of outputs) {
    const output = object(raw);
    if (!(output.role === null || output.role === "old" || output.role === "new")) throw Error("invalid_manuscript_projection");
    decodeFigureAnalysisRef(output.ref);
  }
  if (statement.source !== undefined) {
    const source = object(statement.source);
    if (!str(source.text) || !(source.reason === null || str(source.reason))) throw Error("invalid_manuscript_projection");
  }
  if (statement.wordingChange !== undefined) {
    const change = object(statement.wordingChange);
    if (!str(change.before) || !change.before || !str(change.after) || !change.after || change.before === change.after) throw Error("invalid_manuscript_projection");
  }
  if (statement.judgmentStatus !== undefined && (statement.judgmentStatus !== "review_required" || statement.status !== "needs_calibration" ||
      statement.wordingChange === undefined || object(statement.historicalReview).status !== "matched")) throw Error("invalid_manuscript_projection");
  if (statement.historicalReview !== undefined) {
    const history = object(statement.historicalReview);
    if (history.status === "unmatched") {
      if (!["text_changed_or_ambiguous", "output_mismatch", "source_unavailable"].includes(String(history.reason))) throw Error("invalid_manuscript_projection");
    } else if (history.status === "matched") {
      const review = object(history.review), target = object(review.target), decision = decodeAnalysisTableJoinAuthorDecision(review.decision);
      const source = statement.source === undefined ? undefined : object(statement.source);
      if (!str(history.text) || !history.text || source && history.text !== source.text || !str(review.reason) || source && review.reason !== source.reason ||
          !str(target.artifactId) || !target.artifactId || !str(target.revisionId) || !target.revisionId || !validVersion(target.version) ||
          decision.kind !== "comparison" || outputs.length !== 2 ||
          outputs.filter(raw => object(raw).role === "old").length !== 1 || outputs.filter(raw => object(raw).role === "new").length !== 1)
        throw Error("invalid_manuscript_projection");
    } else throw Error("invalid_manuscript_projection");
  }
  if (statement.manuscriptReview !== undefined) {
    const review = decodeManuscriptStatementReview(statement.manuscriptReview);
    const matches = (role: "old" | "new") => outputs.some(raw => {
      const output = object(raw);
      return output.role === role && JSON.stringify(output.ref) === JSON.stringify(review.sources[role]);
    });
    if (review.target.blockId !== statement.blockId || statement.status !== "current" || statement.review !== undefined ||
        outputs.length !== 2 || !matches("old") || !matches("new")) throw Error("invalid_manuscript_projection");
  }
  return statement as unknown as ManuscriptAuthorStatementDto;
}
function decodeCitation(value: unknown): ManuscriptCitationDto {
  const v = object(value), sourceRef = object(v.sourceRef), manuscriptLocation = object(v.manuscriptLocation);
  if (!str(v.sourceKey) || !Number.isSafeInteger(v.start) || !Number.isSafeInteger(v.end) || !str(v.quote)) throw Error("invalid_manuscript_projection");
  decodeMaterialRef(sourceRef);
  if (!str(manuscriptLocation.sectionId) || !str(manuscriptLocation.blockId) || !Number.isSafeInteger(manuscriptLocation.offset) || Number(manuscriptLocation.offset) < 0) throw Error("invalid_manuscript_projection");
  object(v.locator);
  if (v.referenceId !== undefined && (!str(v.referenceId) || !v.referenceId)) throw Error("invalid_manuscript_projection");
  if (v.authorEvidence !== undefined) {
    const evidence = object(v.authorEvidence), matrix = object(evidence.matrixRef);
    if (!v.referenceId || evidence.schemaVersion !== "1.0.0" || evidence.sourceType !== "local_author" || !str(matrix.artifactId) || !matrix.artifactId || !str(matrix.revisionId) || !matrix.revisionId || !str(evidence.adoptionReceiptId) || !evidence.adoptionReceiptId || !str(evidence.rowId) || !evidence.rowId || !str(evidence.rowDigest) || !/^[a-f0-9]{64}$/u.test(evidence.rowDigest) || !str(evidence.excerptKey) || !/^[a-f0-9]{64}$/u.test(evidence.excerptKey) || !str(evidence.linkId) || !evidence.linkId || !str(evidence.providedScope) || !str(evidence.materialPart) || !str(evidence.providedCoverage) || !str(evidence.relationReason) || !str(evidence.confirmationReason) || !Array.isArray(evidence.gaps) || evidence.gaps.some((gap) => !str(gap)) || Number(v.start) < 0 || Number(v.end) <= Number(v.start) || v.quote.length !== Number(v.end) - Number(v.start)) throw Error("invalid_manuscript_projection");
  }
  return v as unknown as ManuscriptCitationDto;
}
function decodeBlock(value: unknown): ManuscriptBlockDto {
  const v = object(value);
  if (!str(v.id) || !str(v.kind) || !str(v.text) || !str(v.basis) || !Array.isArray(v.sourceRefs) || !Array.isArray(v.citations) || !Array.isArray(v.resultRefs) || !Array.isArray(v.resultSources) || !Array.isArray(v.bindings) || !str(v.bindingStatus) || !str(v.updateStatus)) throw Error("invalid_manuscript_projection");
  if (v.editKind !== undefined && (typeof v.editKind !== "string" || !["expression", "restructure", "interpretation", "analysis_suggestion"].includes(v.editKind))) throw Error("invalid_manuscript_projection");
  if (v.authorEvidence !== undefined) {
    const evidence = object(v.authorEvidence);
    if (evidence.schemaVersion !== "1.0.0" || !["paraphrase", "synthesis", "hypothesis", "evidence_gap"].includes(String(evidence.textKind)) || !str(evidence.relationReason) || !str(evidence.boundTextDigest) || !/^[a-f0-9]{64}$/u.test(evidence.boundTextDigest) || !str(evidence.boundDraftId) || !evidence.boundDraftId || !["unverified", "needs_review"].includes(String(evidence.supportStatus))) throw Error("invalid_manuscript_projection");
  }
  if (v.planRef !== undefined) {
    const plan = object(v.planRef);
    if (plan.kind === "brief") {
      if (!str(plan.versionId) || plan.candidateId !== undefined || plan.draftId !== undefined) throw Error("invalid_manuscript_projection");
    } else if (plan.kind === "design") {
      if (!str(plan.candidateId) || !str(plan.draftId) || plan.versionId !== undefined) throw Error("invalid_manuscript_projection");
    } else throw Error("invalid_manuscript_projection");
  }
  if (v.reproductionReportId !== undefined && !str(v.reproductionReportId)) throw Error("invalid_manuscript_projection");
  if (v.sourceBlockId !== undefined && !str(v.sourceBlockId)) throw Error("invalid_manuscript_projection");
  if (v.resultMaterialRef !== undefined) {
    const ref = object(v.resultMaterialRef);
    if (!str(ref.artifactId) || !str(ref.revisionId)) throw Error("invalid_manuscript_projection");
  }
  if (v.statementReview !== undefined) {
    const review = decodeManuscriptStatementReview(v.statementReview);
    if (review.target.blockId !== v.id || !manuscriptStatementReviewTextMatches(v.text, review.text) || v.basis !== "author_claim" || v.updateStatus !== "current")
      throw Error("invalid_manuscript_projection");
  }
  if (v.editOrigin !== undefined) {
    const origin = object(v.editOrigin);
    if (!(origin.kind === "author" || origin.kind === "model_candidate") || !(origin.runId === null || str(origin.runId)) || !(origin.candidateId === null || str(origin.candidateId)) || !str(origin.baseDraftId) || !str(origin.baseBlockDigest)) throw Error("invalid_manuscript_projection");
  }
  if (v.kind === "figure") {
    const figureRef = object(v.figureRef);
    if (!str(figureRef.artifactId) || !str(figureRef.revisionId) || !str(v.figureCaption) || !str(v.figureAltText) || !str(v.figureAuthorExplanation)) throw Error("invalid_manuscript_projection");
  } else if (v.figureRef !== undefined || v.figureCaption !== undefined || v.figureAltText !== undefined || v.figureAuthorExplanation !== undefined) {
    throw Error("invalid_manuscript_projection");
  }
  if (v.tableTitle !== undefined && (v.kind !== "table" || !str(v.tableTitle) || v.tableTitle.length > 4096)) throw Error("invalid_manuscript_projection");
  for (const ref of v.sourceRefs) decodeMaterialRef(ref);
  for (const citation of v.citations) decodeCitation(citation);
  for (const ref of v.resultRefs) object(ref);
  for (const source of v.resultSources) object(source);
  for (const binding of v.bindings) object(binding);
  return v as unknown as ManuscriptBlockDto;
}
export function decodeManuscriptBlock(value: unknown): ManuscriptBlockDto { return decodeBlock(value); }

export function decodeFigureUpdate(value: unknown): ManuscriptFigureUpdateDto | null {
  if (value === null) return null;
  const v = object(value), ref = object(v.figureRef), sourceRef = object(v.sourceRef), source = object(v.source);
  if (!str(ref.artifactId) || !str(ref.revisionId) || !str(v.title) || !["mean", "median", "meanDifference", "coefficient"].includes(String(v.metric)) || !Array.isArray(v.groups) ||
      !str(source.sourceId) || !str(source.projectionDigest) || !/^[a-f0-9]{64}$/.test(source.projectionDigest) || !Array.isArray(v.values) ||
      !str(v.plotDataDigest) || !/^[a-f0-9]{64}$/.test(v.plotDataDigest) || !str(v.specDigest) || !/^[a-f0-9]{64}$/.test(v.specDigest) ||
      !str(v.svgDigest) || !/^[a-f0-9]{64}$/.test(v.svgDigest) || !Number.isSafeInteger(v.svgBytes) || Number(v.svgBytes) < 0 ||
      !str(v.pngDigest) || !/^[a-f0-9]{64}$/.test(v.pngDigest) || !Number.isSafeInteger(v.pngBytes) || Number(v.pngBytes) < 1 ||
      !Number.isSafeInteger(v.pngWidth) || Number(v.pngWidth) < 1 || !Number.isSafeInteger(v.pngHeight) || Number(v.pngHeight) < 1 ||
      !(source.preparation === null || source.preparation && typeof source.preparation === "object") ||
      !(source.preparationCommitment === null || source.preparationCommitment && typeof source.preparationCommitment === "object")) throw Error("invalid_manuscript_update_preview");
  if (!str(sourceRef.runId) || !str(sourceRef.jobAttemptId) || !sourceRef.output || typeof sourceRef.output !== "object") throw Error("invalid_manuscript_update_preview");
  if ([v.caption, v.altText, v.authorExplanation].some(value => value !== undefined && typeof value !== "string")) throw Error("invalid_manuscript_update_preview");
  if (v.sources !== undefined) {
    if (!Array.isArray(v.sources) || v.sources.length !== 2) throw Error("invalid_manuscript_update_preview");
    for (const [index, item] of v.sources.entries()) {
      const entry = object(item), detail = object(entry.source);
      if (entry.role !== (index === 0 ? "old" : "new") || !str(detail.sourceId) || !str(detail.projectionDigest) || !/^[a-f0-9]{64}$/.test(detail.projectionDigest)) throw Error("invalid_manuscript_update_preview");
      decodeFigureAnalysisRef(entry.sourceRef);
    }
  }
  const output = object(sourceRef.output);
  if (!str(output.candidateId) || !str(output.name) || !str(output.digest) || !/^[a-f0-9]{64}$/.test(output.digest)) throw Error("invalid_manuscript_update_preview");
  for (const rawGroup of v.groups) {
    const group = object(rawGroup), identity = object(group.identity);
    if (!str(group.label) || !(identity.kind === "overall" || identity.kind === "missing" || identity.kind === "value" && str(identity.value))) throw Error("invalid_manuscript_update_preview");
  }
  for (const rawValue of v.values) {
    const item = object(rawValue);
    if (item.role !== undefined || item.identity !== undefined) {
      const identity = object(item.identity);
      if (!(item.role === "old" || item.role === "new") || !(identity.kind === "overall" || identity.kind === "missing" || identity.kind === "value" && str(identity.value))) throw Error("invalid_manuscript_update_preview");
    }
    if (!str(item.label) || !(item.rawValue === null || typeof item.rawValue === "number" && Number.isFinite(item.rawValue)) || !(item.valueDisplay === null || str(item.valueDisplay)) ||
        !Number.isSafeInteger(item.effectiveN) || Number(item.effectiveN) < 0 || !(item.unit === null || str(item.unit)) || !(item.undefinedReason === null || str(item.undefinedReason))) throw Error("invalid_manuscript_update_preview");
    if (v.metric === "meanDifference") {
      const method = object(source.method), comparison = object(method.comparison);
      const finiteOrNull = (value: unknown) => value === null || typeof value === "number" && Number.isFinite(value);
      if (method.id !== "welch-two-sample" || method.version !== "1.0.0" || method.algorithm !== "sestina-welch/1.0.0" ||
        !str(comparison.referenceGroup) || !str(comparison.comparisonGroup) || comparison.referenceGroup === comparison.comparisonGroup ||
        item.label !== `${comparison.comparisonGroup} − ${comparison.referenceGroup}` || item.confidenceLevel !== 0.95 ||
        !finiteOrNull(item.lower) || !finiteOrNull(item.upper) ||
        (item.rawValue === null ? item.lower !== null || item.upper !== null : item.lower === null || item.upper === null || Number(item.lower) > item.rawValue || Number(item.upper) < item.rawValue)) throw Error("invalid_manuscript_update_preview");
    } else if (v.metric === "coefficient") {
      const method = object(source.method), finiteOrNull = (value: unknown): value is number | null => value === null || typeof value === "number" && Number.isFinite(value);
      if (method.id !== "ols-hc3" || method.algorithm !== "sestina-ols-hc3/1.0.0" || item.confidenceLevel !== 0.95 || !finiteOrNull(item.lower) || !finiteOrNull(item.upper) ||
        (item.lower !== null && item.upper !== null && item.rawValue !== null && (item.lower > item.rawValue || item.upper < item.rawValue))) throw Error("invalid_manuscript_update_preview");
    } else if (item.confidenceLevel !== undefined || item.lower !== undefined || item.upper !== undefined) throw Error("invalid_manuscript_update_preview");
  }
  if ((v.metric === "meanDifference" || v.metric === "coefficient") && (v.values.length !== 1 || v.groups.length !== 1 || object(object(v.groups[0]).identity).kind !== "overall")) throw Error("invalid_manuscript_update_preview");
  return v as unknown as ManuscriptFigureUpdateDto;
}
export function decodeManuscriptDocument(value: unknown): ManuscriptDocumentDto {
  decodeLocalJson(value);
  const v = object(value), selection = object(v.selection);
  if (v.format !== "sestina-manuscript-draft" || v.schemaVersion !== "1.0.0" || !str(v.projectId) || !str(v.manuscriptId) || !str(v.draftId) || !str(v.title) || !str(v.language) || !Array.isArray(v.sections) || !Array.isArray(v.references) || !Array.isArray(v.terminology) || !Number.isSafeInteger(v.version) || !(v.parentDraftId === null || str(v.parentDraftId)) || !(v.previousDraftId === null || str(v.previousDraftId))) throw Error("invalid_manuscript_projection");
  if (!(selection.briefVersionId === null || str(selection.briefVersionId)) || !(selection.reproductionReportId === null || str(selection.reproductionReportId))) throw Error("invalid_manuscript_projection");
  if (!(selection.design === null || (selection.design && typeof selection.design === "object")) || !(selection.literature === null || (selection.literature && typeof selection.literature === "object")) || !(selection.results === null || (selection.results && typeof selection.results === "object"))) throw Error("invalid_manuscript_projection");
  if (!Array.isArray(selection.revisionEvidence)) throw Error("invalid_manuscript_projection");
  for (const item of selection.revisionEvidence) {
    const evidence = object(item);
    if (!str(evidence.artifactId) || !str(evidence.revisionId)) throw Error("invalid_manuscript_projection");
  }
  if (selection.design !== null) {
    const design = object(selection.design);
    if (!str(design.candidateId) || !str(design.draftId)) throw Error("invalid_manuscript_projection");
  }
  for (const key of ["literature", "results"] as const) {
    if (selection[key] !== null) {
      const ref = object(selection[key]);
      if (!str(ref.artifactId) || !str(ref.revisionId)) throw Error("invalid_manuscript_projection");
    }
  }
  const sectionIds = new Set<string>(), blockIds = new Set<string>();
  for (const raw of v.sections) {
    const section = object(raw);
    if (!str(section.id) || !str(section.kind) || !str(section.title) || !Array.isArray(section.blocks) || sectionIds.has(section.id)) throw Error("invalid_manuscript_projection");
    sectionIds.add(section.id);
    for (const rawBlock of section.blocks) {
      const block = decodeBlock(rawBlock);
      if (blockIds.has(block.id)) throw Error("invalid_manuscript_projection");
      blockIds.add(block.id);
    }
  }
  for (const raw of v.references) {
    const reference = object(raw);
    if (!str(reference.id) || !str(reference.sourceName) || !(reference.title === null || str(reference.title)) || !Array.isArray(reference.authors) || reference.authors.some((author) => !str(author)) || !(reference.year === null || Number.isSafeInteger(reference.year)) || !(reference.doi === null || str(reference.doi)) || !Array.isArray(reference.missingFields) || reference.missingFields.some((field) => !["author", "year", "doi", "title"].includes(String(field)))) throw Error("invalid_manuscript_projection");
    decodeMaterialRef(reference.sourceRef);
    if (reference.reviewMaterialRef !== undefined) {
      const reviewRef = object(reference.reviewMaterialRef);
      if (!str(reviewRef.artifactId) || !str(reviewRef.revisionId)) throw Error("invalid_manuscript_projection");
    }
    if (reference.bibliographyBinding !== undefined) decodeManuscriptBibliographyBinding(reference.bibliographyBinding);
    if (reference.bibliographyProjection !== undefined) decodeManuscriptBibliographyProjection(reference.bibliographyProjection);
    if (reference.accessScope !== undefined) {
      const access = object(reference.accessScope);
      if (!(access.providedScope === null || str(access.providedScope)) || !["unread", "partial", "complete", "unknown"].includes(String(access.readState)) || !(access.readCharacters === null || Number.isSafeInteger(access.readCharacters) && Number(access.readCharacters) >= 0) || !(access.suppliedCharacters === null || Number.isSafeInteger(access.suppliedCharacters) && Number(access.suppliedCharacters) >= 0) || !Array.isArray(access.gaps) || access.gaps.some((gap) => !str(gap))) throw Error("invalid_manuscript_projection");
    }
  }
  const referenceIds = new Set(v.references.map((raw) => object(raw).id));
  if (referenceIds.size !== v.references.length) throw Error("invalid_manuscript_projection");
  for (const rawSection of v.sections) for (const rawBlock of object(rawSection).blocks as unknown[]) for (const rawCitation of object(rawBlock).citations as unknown[]) {
    const citation = object(rawCitation);
    if (citation.referenceId !== undefined && !referenceIds.has(citation.referenceId)) throw Error("invalid_manuscript_projection");
  }
  for (const raw of v.terminology) {
    const term = object(raw);
    if (!str(term.term) || !str(term.preferred) || !str(term.notes)) throw Error("invalid_manuscript_projection");
  }
  return v as unknown as ManuscriptDocumentDto;
}
function decodeAdoption(value: unknown): ManuscriptAdoptionDto | null {
  if (value === null) return null;
  const v = object(value);
  if (!str(v.artifactId) || !str(v.revisionId) || !str(v.receiptId) || !str(v.reviewId) || !str(v.revisionDigest) || v.artifactKind !== "manuscript") throw Error("invalid_manuscript_projection");
  return v as unknown as ManuscriptAdoptionDto;
}
function decodeSourceChoice(value: unknown): ManuscriptSourceChoiceDto {
  const v = object(value);
  if (!(["brief", "design", "literature", "results", "figure", "reproduction", "revision_evidence", "source"] as unknown[]).includes(v.kind) || !str(v.id) || !str(v.title) || !(v.artifactId === null || str(v.artifactId)) || !(v.revisionId === null || str(v.revisionId)) || !(v.candidateId === null || str(v.candidateId)) || !(v.draftId === null || str(v.draftId)) || !(v.sourceRef === null || typeof v.sourceRef === "object") || typeof v.current !== "boolean" || typeof v.adopted !== "boolean" || typeof v.available !== "boolean" || !(v.receiptId === null || str(v.receiptId)) || !(v.runId === null || str(v.runId))) throw Error("invalid_manuscript_projection");
  if (v.figureSources !== undefined) {
    if (v.kind !== "figure" || v.sourceRef !== null || v.runId !== null || !Array.isArray(v.figureSources) || v.figureSources.length !== 2) throw Error("invalid_manuscript_projection");
    for (const [index, item] of v.figureSources.entries()) {
      const source = object(item);
      if (source.role !== (index === 0 ? "old" : "new") || !str(source.sourceId) || !str(source.projectionDigest) || !/^[a-f0-9]{64}$/.test(source.projectionDigest)) throw Error("invalid_manuscript_projection");
      decodeFigureAnalysisRef(source.ref);
    }
  }
  if (v.kind === "figure" && (!v.artifactId || !v.revisionId || !v.draftId || !v.adopted || !v.receiptId || !v.available || v.sourceRef === null && !v.figureSources)) throw Error("invalid_manuscript_projection");
  if (v.sourceRef !== null) {
    if (v.kind === "figure") decodeFigureAnalysisRef(v.sourceRef);
    else decodeMaterialRef(v.sourceRef);
  }
  return v as unknown as ManuscriptSourceChoiceDto;
}
export function decodeManuscripts(value: unknown): ManuscriptsDto {
  decodeLocalJson(value);
  const v = object(value);
  if (!Array.isArray(v.manuscripts) || !Array.isArray(v.sources)) throw Error("invalid_manuscript_projection");
  for (const item of v.manuscripts) {
    const summary = object(item);
    if (!str(summary.manuscriptId) || !str(summary.title) || !str(summary.language) || !str(summary.draftId) || !Number.isSafeInteger(summary.version) || !Array.isArray(summary.draftIds) || !str(summary.updatedAt) || !(summary.adoption === null || typeof summary.adoption === "object")) throw Error("invalid_manuscript_projection");
    if (summary.adoption !== null) decodeAdoption(summary.adoption);
    if (summary.pendingReview !== null) {
      const pending = object(summary.pendingReview);
      if (!str(pending.reviewId) || !str(pending.draftId)) throw Error("invalid_manuscript_projection");
    }
  }
  for (const source of v.sources) decodeSourceChoice(source);
  return v as unknown as ManuscriptsDto;
}
export function decodeManuscriptRead(value: unknown): ManuscriptReadDto {
  decodeLocalJson(value);
  const v = object(value);
  const manuscript = decodeManuscriptDocument(v.manuscript);
  if (!str(v.markdown) || !str(v.previewHash) || !Array.isArray(v.sourceStates)) throw Error("invalid_manuscript_projection");
  for (const raw of v.sourceStates) {
    const state = object(raw);
    if (!str(state.key) || !["brief", "design", "literature", "results", "figure", "reproduction", "revision_evidence", "source"].includes(String(state.kind)) || !Array.isArray(state.blockIds) || state.blockIds.some((id) => !str(id)) || !str(state.selectedRevisionId) || !(state.currentRevisionId === null || str(state.currentRevisionId)) || !["current", "newer_available", "changed", "unavailable"].includes(String(state.state)) || !str(state.reason)) throw Error("invalid_manuscript_projection");
  }
  if (!(v.pendingReview === null || (v.pendingReview && typeof v.pendingReview === "object"))) throw Error("invalid_manuscript_projection");
  decodeAdoption(v.adoption);
  if (v.authorStatements !== undefined) {
    if (!Array.isArray(v.authorStatements)) throw Error("invalid_manuscript_projection");
    const blocks = new Map(manuscript.sections.flatMap((section) => section.blocks.map((block) => [block.id, block] as const)));
    const seen = new Set<string>();
    for (const raw of v.authorStatements) {
      const statement = decodeAuthorStatement(raw), block = blocks.get(statement.blockId);
      if (seen.has(statement.blockId) || block?.resultMaterialRef?.artifactId !== statement.resultMaterialRef.artifactId || block.resultMaterialRef.revisionId !== statement.resultMaterialRef.revisionId ||
        statement.status !== block.updateStatus || JSON.stringify(statement.manuscriptReview) !== JSON.stringify(block.statementReview)) throw Error("invalid_manuscript_projection");
      if (statement.historicalReview?.status === "matched" && !manuscriptStatementReviewTextMatches(block.text, statement.historicalReview.text) ||
          statement.wordingChange && !block.text.includes(statement.wordingChange.after)) throw Error("invalid_manuscript_projection");
      seen.add(statement.blockId);
    }
  }
  if (v.pendingReview !== null) {
    const pending = object(v.pendingReview);
    if (!str(pending.reviewId) || !str(pending.draftId)) throw Error("invalid_manuscript_projection");
  }
  if (v.citationReferenceIds !== undefined) {
    if (!Array.isArray(v.citationReferenceIds)) throw Error("invalid_manuscript_projection");
    const blocks = new Map(manuscript.sections.flatMap((section) => section.blocks.map((block) => [block.id, block] as const)));
    const references = new Set(manuscript.references.map((reference) => reference.id));
    const seen = new Set<string>();
    for (const raw of v.citationReferenceIds) {
      const item = object(raw);
      if (!str(item.blockId) || !Number.isSafeInteger(item.citationIndex) || Number(item.citationIndex) < 0 || !str(item.referenceId) || !references.has(item.referenceId)) throw Error("invalid_manuscript_projection");
      const block = blocks.get(item.blockId), citation = block?.citations[Number(item.citationIndex)], key = `${item.blockId}\u001f${Number(item.citationIndex)}`;
      if (!citation || seen.has(key) || citation.referenceId !== undefined && citation.referenceId !== item.referenceId) throw Error("invalid_manuscript_projection");
      seen.add(key);
    }
    if (seen.size !== manuscript.sections.reduce((count, section) => count + section.blocks.reduce((sum, block) => sum + block.citations.length, 0), 0)) throw Error("invalid_manuscript_projection");
  }
  return { ...v, authorStatements: v.authorStatements ?? [], citationReferenceIds: v.citationReferenceIds ?? [] } as unknown as ManuscriptReadDto;
}
export function decodeManuscriptUpdatePreview(value: unknown): ManuscriptUpdatePreviewDto {
  decodeLocalJson(value);
  const v = object(value);
  if (!str(v.manuscriptId) || !str(v.draftId) || !str(v.previewHash) || !Array.isArray(v.sourceChanges) || !Array.isArray(v.affectedBlockIds) || typeof v.summaryAffected !== "boolean") throw Error("invalid_manuscript_update_preview");
  for (const id of v.affectedBlockIds) if (!str(id)) throw Error("invalid_manuscript_update_preview");
  for (const raw of v.sourceChanges) {
    const change = object(raw);
    if (!str(change.sourceKey) || !("kind" in change) || !["brief", "design", "literature", "results", "figure", "reproduction", "revision_evidence", "source"].includes(String(change.kind)) || !Array.isArray(change.blockIds) || !str(change.oldRevisionId) || !str(change.newRevisionId) || !str(change.state) || !str(change.reason) || !Array.isArray(change.blocks)) throw Error("invalid_manuscript_update_preview");
    for (const id of change.blockIds) if (!str(id)) throw Error("invalid_manuscript_update_preview");
    if (change.candidates !== undefined) {
      if (!Array.isArray(change.candidates)) throw Error("invalid_manuscript_update_preview");
      for (const raw of change.candidates) { const c = object(raw); if (!str(c.reportId) || !str(c.contractId) || !str(c.groupId) || !["related", "uncertain"].includes(String(c.relation)) || !str(c.reason) || !Array.isArray(c.targetIds) || c.targetIds.some(id => !str(id))) throw Error("invalid_manuscript_update_preview"); }
    }
    if (change.reproductionComparison !== undefined) {
      const c = object(change.reproductionComparison);
      if (!["related", "uncertain"].includes(String(c.relation)) || !str(c.reason) || !Array.isArray(c.targets)) throw Error("invalid_manuscript_update_preview");
      for (const side of [c.old, c.new]) { const s = object(side); for (const key of ["reportId", "contractId", "groupId", "contractDigest", "receiptId", "timing", "executionStatus", "markdown"]) if (!str(s[key])) throw Error("invalid_manuscript_update_preview"); if (s.runId !== null && !str(s.runId)) throw Error("invalid_manuscript_update_preview"); }
      for (const raw of c.targets) { const t = object(raw); if (!str(t.targetId) || !["matched", "added", "removed"].includes(String(t.relation)) || !Array.isArray(t.changedFields) || t.changedFields.some(field => !str(field))) throw Error("invalid_manuscript_update_preview"); }
    }
    for (const rawBlock of change.blocks) {
      const row = object(rawBlock);
      if (row.reproductionConflict !== undefined) { const c = object(row.reproductionConflict); if (typeof c.authorEdited !== "boolean" || !str(c.originalText) || !str(c.currentText) || !str(c.proposedText)) throw Error("invalid_manuscript_update_preview"); }
      if (row.resultConflict !== undefined) { const c = object(row.resultConflict); if (typeof c.authorEdited !== "boolean" || !str(c.originalText) || !str(c.currentText) || !str(c.proposedText)) throw Error("invalid_manuscript_update_preview"); }
      if (row.oldAuthorStatement !== undefined && decodeAuthorStatement(row.oldAuthorStatement).blockId !== row.blockId) throw Error("invalid_manuscript_update_preview");
      if (row.newAuthorStatement !== undefined && decodeAuthorStatement(row.newAuthorStatement).blockId !== row.blockId) throw Error("invalid_manuscript_update_preview");
      if (!str(row.blockId) || !Array.isArray(row.changedFields) || row.changedFields.some((field) => !str(field))) throw Error("invalid_manuscript_update_preview");
      decodeBlock(row.oldBlock); decodeBlock(row.newBlock);
      if (row.figureChangedFields !== undefined && (!Array.isArray(row.figureChangedFields) || row.figureChangedFields.some((field) => !str(field)))) throw Error("invalid_manuscript_update_preview");
      if (row.oldFigure !== undefined) decodeFigureUpdate(row.oldFigure);
      if (row.newFigure !== undefined) decodeFigureUpdate(row.newFigure);
      const oldBlock = row.oldBlock as ManuscriptBlockDto, newBlock = row.newBlock as ManuscriptBlockDto;
      if ((oldBlock.kind === "figure" || newBlock.kind === "figure") && (row.oldFigure === undefined || row.newFigure === undefined)) throw Error("invalid_manuscript_update_preview");
    }
  }
  const proposedDocument = decodeManuscriptDocument(v.proposedDocument);
  return { ...v, proposedDocument } as unknown as ManuscriptUpdatePreviewDto;
}
export function decodeManuscriptDraftInput(value: unknown): ManuscriptDraftInputDto {
  decodeLocalJson(value);
  const v = object(value);
  if (!str(v.requestId) || !str(v.goal) || !v.workflow || !Array.isArray(v.blocks) || !Array.isArray(v.materials) || !Array.isArray(v.sources) || !Array.isArray(v.selectedResults) || !Array.isArray(v.contextBlocks)) throw Error("invalid_manuscript_draft_input");
  decodeWorkflowInput(v.workflow);
  const blocks = v.blocks as unknown[];
  const contextBlocks = v.contextBlocks as unknown[];
  for (const raw of blocks.concat(contextBlocks)) {
    const block = object(raw);
    if (!str(block.id) || !str(block.sectionId) || !str(block.heading) || !str(block.kind) || !str(block.basis) || !str(block.text) || !str(block.blockDigest) || !Array.isArray(block.sourceRefs) || !Array.isArray(block.resultRefs)) throw Error("invalid_manuscript_draft_input");
    for (const ref of block.sourceRefs) object(ref);
    for (const ref of block.resultRefs) object(ref);
  }
  for (const material of v.materials) object(material);
  for (const source of v.sources) object(source);
  for (const source of v.selectedResults) object(source);
  for (const raw of v.contextBlocks) object(raw);
  return v as unknown as ManuscriptDraftInputDto;
}
export function decodeManuscriptHandoffPreview(value: unknown): ManuscriptHandoffPreviewDto {
  decodeLocalJson(value, 0, 32 * 1024 * 1024);
  const v = object(value);
  const revisionDelivery = v.revisionDelivery === undefined ? undefined : decodeRevisionDeliveryPreview(v.revisionDelivery);
  if (!str(v.manuscriptId) || !str(v.draftId) || !str(v.artifactId) || !str(v.revisionId) || !str(v.previewHash) || !Array.isArray(v.files) || !Array.isArray(v.choices) || !Array.isArray(v.issues) || !Array.isArray(v.excluded) || v.canRerun !== false) throw Error("invalid_manuscript_handoff_preview");
  for (const raw of v.files) {
    const file = object(raw);
    const pathParts = str(file.name) ? file.name.split("/") : [];
    if (!str(file.name) || !pathParts.length || pathParts.some((part) => !part || part === "." || part === "..") || file.name.includes("\\") || file.name.startsWith("/") || file.name.includes(":" ) ||
        !str(file.digest) || !/^[a-f0-9]{64}$/.test(file.digest) || !Number.isSafeInteger(file.bytes) || Number(file.bytes) < 0) throw Error("invalid_manuscript_handoff_preview");
    const encoding = file.encoding ?? (str(file.text) ? "utf8" : undefined);
    if (encoding === "utf8") {
      if (!str(file.text) || new TextEncoder().encode(file.text).byteLength !== file.bytes || file.base64 !== undefined) throw Error("invalid_manuscript_handoff_preview");
      if (file.mimeType !== undefined && !str(file.mimeType)) throw Error("invalid_manuscript_handoff_preview");
      Object.assign(file, { encoding: "utf8" });
    } else if (encoding === "base64") {
      if (!str(file.base64) || !str(file.mimeType) || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(file.base64) ||
          Math.floor(file.base64.length * 3 / 4) - (file.base64.endsWith("==") ? 2 : file.base64.endsWith("=") ? 1 : 0) !== file.bytes || file.text !== undefined) throw Error("invalid_manuscript_handoff_preview");
    } else throw Error("invalid_manuscript_handoff_preview");
  }
  if (revisionDelivery?.entries) {
    const files = new Map(v.files.map(raw => { const file = object(raw); return [file.name, file]; }));
    if (files.size !== v.files.length) throw Error("invalid_manuscript_handoff_preview");
    const check = (entry: { path: string; digest: string; bytes?: number }) => {
      const file = files.get(entry.path);
      if (entry.digest !== file?.digest || (entry.bytes !== undefined && entry.bytes !== file.bytes))
        throw Error("invalid_manuscript_handoff_preview");
    };
    for (const entry of revisionDelivery.entries) entry.files.forEach(check);
    if (revisionDelivery.figureGroupObservations) check(revisionDelivery.figureGroupObservations);
  }
  for (const raw of v.choices) {
    const item = object(raw);
    if (!str(item.key) || !str(item.name) || !Number.isSafeInteger(item.bytes) || !str(item.digest) || !str(item.relation)) throw Error("invalid_manuscript_handoff_preview");
    const selection = object(item.selection);
    if (selection.kind === "run_candidate") {
      if (!str(selection.runId) || !str(selection.candidateId)) throw Error("invalid_manuscript_handoff_preview");
    } else if (selection.kind === "material") {
      if (!str(selection.artifactId) || !str(selection.revisionId)) throw Error("invalid_manuscript_handoff_preview");
    } else if (selection.kind === "bibliography") {
      if (!str(selection.artifactId) || !str(selection.revisionId) || !Array.isArray(selection.entryIds) || !selection.entryIds.length || selection.entryIds.length > 5000 || selection.entryIds.some((id) => !str(id) || !id) || new Set(selection.entryIds).size !== selection.entryIds.length || !["bibtex", "ris", "csl-json"].includes(String(selection.format))) throw Error("invalid_manuscript_handoff_preview");
    } else throw Error("invalid_manuscript_handoff_preview");
  }
  const bibliographyRecords: ManuscriptHandoffBibliographyRecordDto[] = [];
  if (v.bibliographyRecords !== undefined) {
    if (!Array.isArray(v.bibliographyRecords) || v.bibliographyRecords.length > 4096) throw Error("invalid_manuscript_handoff_preview");
    for (const raw of v.bibliographyRecords) {
      const item = object(raw);
      if (!str(item.referenceId) || !item.referenceId || !Number.isSafeInteger(item.citationNumber) || Number(item.citationNumber) < 1 || !str(item.sourceName) || !Array.isArray(item.missingFields) || item.missingFields.some((field) => !["author", "year", "doi", "title"].includes(String(field))) || !["researcher_confirmed", "unbound"].includes(String(item.identityStatus)) || item.contentSupport !== "not_established" || !(item.binding === null || typeof item.binding === "object") || !(item.projection === null || typeof item.projection === "object") || (item.binding === null) !== (item.projection === null)) throw Error("invalid_manuscript_handoff_preview");
      if (item.binding !== null) decodeManuscriptBibliographyBinding(item.binding);
      if (item.projection !== null) decodeManuscriptBibliographyProjection(item.projection);
      if (item.identityStatus !== (item.binding === null ? "unbound" : "researcher_confirmed")) throw Error("invalid_manuscript_handoff_preview");
      bibliographyRecords.push({ referenceId: item.referenceId, citationNumber: Number(item.citationNumber), sourceRef: decodeMaterialRef(item.sourceRef), sourceName: item.sourceName, binding: item.binding === null ? null : decodeManuscriptBibliographyBinding(item.binding), projection: item.projection === null ? null : decodeManuscriptBibliographyProjection(item.projection), missingFields: item.missingFields as ManuscriptHandoffBibliographyRecordDto["missingFields"], identityStatus: item.identityStatus as ManuscriptHandoffBibliographyRecordDto["identityStatus"], contentSupport: "not_established" });
    }
    if (new Set(bibliographyRecords.map((item) => item.referenceId)).size !== bibliographyRecords.length || new Set(bibliographyRecords.map((item) => item.citationNumber)).size !== bibliographyRecords.length) throw Error("invalid_manuscript_handoff_preview");
  }
  return { ...v, bibliographyRecords, ...(revisionDelivery ? { revisionDelivery } : {}) } as unknown as ManuscriptHandoffPreviewDto;
}
export function decodeManuscriptReview(value: unknown): { review: KernelReviewDto } {
  const v = object(value);
  return { review: decodeReview(v.review) };
}
export function decodeManuscriptPrepareAdoption(value: unknown): ManuscriptReadDto & { review: KernelReviewDto } {
  const projection = decodeManuscriptRead(value), v = object(value);
  return { ...projection, review: decodeReview(v.review) };
}
