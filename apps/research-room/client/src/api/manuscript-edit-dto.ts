import type { AnalysisTableJoinObservationTargetDto } from "./analysis-table-join-dto.js";
import { decodeFigureAnalysisRef } from "./manuscript-dto.js";
import type { ResultsSourceRefDto } from "./results-dto.js";
import { decodeOpinionAnalysisUnitsFact, type OpinionAuthorFactDto } from "./opinions-dto.js";

export interface ManuscriptEditEntryDto { manuscriptId?: string; replyRevisionId?: string; itemId?: string }
export interface ManuscriptEditVersionDto {
  draftId: string; version: number; title: string; artifactId: string | null;
  revisionId: string | null; receiptId: string | null; adoptedAt: string | null;
}
export interface ManuscriptEditSentenceDto { id: string; responseId: string; start: number; end: number; text: string; evidenceIds: string[] }
export interface ManuscriptEditReplyDto {
  roundCandidateId: string; draftCandidateId: string; roundId: string; itemId: string; replyRevisionId: string;
  replyArtifactId: string; replyReceiptId: string; question: string; originalQuestion: string; wordSelection: string;
  disposition: string; dispositionReason: string; author: string | null; version: ManuscriptEditVersionDto; sentences: ManuscriptEditSentenceDto[];
}
interface Statistics { mean: number | null; effectiveRows: number }
export interface ManuscriptEditEvidenceDto {
  id: string; kind: "group" | "overall" | "missing" | "figure" | "table" | "reply" | "method"; scope: "direct" | "background";
  group: string | null; reason: string; label: string; oldVersion?: number; newVersion?: number; before?: Statistics; after?: Statistics;
  observations?: { resultRef: ResultsSourceRefDto; newSourceRef: ResultsSourceRefDto; group: AnalysisTableJoinObservationTargetDto };
  sourceRef?: ResultsSourceRefDto; targetBlockId?: string; targetRevisionId?: string;
  units?: Extract<OpinionAuthorFactDto, { kind: "analysis_units" }>;
}
export interface ManuscriptEditBlockDto {
  blockId: string; sectionId: string; sectionTitle: string; kind: string; text: string; editable: boolean; requiresReview: boolean;
  located: boolean; originalText: string | null; reviewReason: string | null; references: { token: string; label: string }[];
  evidence: ManuscriptEditEvidenceDto[];
  caption?: string; altText?: string; explanation?: string; objectLabel?: string; figureRevisionId?: string; resultRevisionId?: string; runIds?: string[];
  localText?: string;
}
export interface ManuscriptWordingReviewDto { start: number; end: number; text: string; evidenceIds: string[]; reason: string; confirmed: boolean }
export interface ManuscriptEditHistoryDto {
  version: ManuscriptEditVersionDto; baseDraftId: string; blockId: string; sectionId: string; sectionTitle: string; before: string;
  after: string; reason: string; reply: ManuscriptEditReplyDto | null; replySentenceIds: string[]; reviews: ManuscriptWordingReviewDto[];
  evidence: ManuscriptEditEvidenceDto[]; collation?: { historyId: string; candidateId: string; returnIds: string[] };
}
export interface ManuscriptEditWorkspaceDto {
  manuscriptId: string; baseDraftId: string; title: string; current: ManuscriptEditVersionDto | null; versions: ManuscriptEditVersionDto[];
  pendingReview: { draftId: string; reviewId: string } | null; reply: ManuscriptEditReplyDto | null; blocks: ManuscriptEditBlockDto[]; history: ManuscriptEditHistoryDto[];
  retainedDraft?: ManuscriptEditVersionDto;
}
export interface ManuscriptEditInputDto extends ManuscriptEditEntryDto {
  manuscriptId: string; baseDraftId: string; edits: { blockId: string; text: string; reason: string; replySentenceIds?: string[]; reviews?: ManuscriptWordingReviewDto[] }[];
  collation?: { historyId: string; version: number };
}
export interface ManuscriptTextChangeDto { start: number; end: number; afterStart: number; afterEnd: number; before: string; after: string }
export interface ManuscriptEditPreviewDto {
  previewHash: string; ready: boolean;
  edits: { blockId: string; before: string; after: string; sentences: { start: number; end: number; text: string; required: boolean; reviewed: boolean }[]; changes: ManuscriptTextChangeDto[] }[];
}
export interface ManuscriptEditCompareDto {
  before: ManuscriptEditVersionDto; after: ManuscriptEditVersionDto;
  blocks: { blockId: string; before: ManuscriptEditBlockDto | null; after: ManuscriptEditBlockDto | null; fields: string[];
    changes: ManuscriptTextChangeDto[]; history: ManuscriptEditHistoryDto[] }[];
  fields: string[];
}

function invalid(): never { throw Error("invalid_manuscript_edit_projection"); }
function row(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid();
  return value as Record<string, unknown>;
}
function list<T>(value: unknown, decode: (item: unknown) => T): T[] {
  if (!Array.isArray(value)) invalid();
  return value.map(decode);
}
function string(value: unknown): string { return typeof value === "string" ? value : invalid(); }
function identity(value: unknown): string { return typeof value === "string" && /^[A-Za-z0-9_.:-]{1,256}$/u.test(value) ? value : invalid(); }
function integer(value: unknown): number { return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : invalid(); }
function bool(value: unknown): boolean { return typeof value === "boolean" ? value : invalid(); }
function oneOf<const T extends string>(value: unknown, allowed: readonly T[]): T {
  return allowed.find(item => item === value) ?? invalid();
}
function nullable<T>(value: unknown, read: (value: unknown) => T): T | null { return value === null ? null : read(value); }
function version(value: unknown): ManuscriptEditVersionDto {
  const v = row(value);
  return { draftId: identity(v.draftId), version: integer(v.version), title: string(v.title), artifactId: nullable(v.artifactId, identity),
    revisionId: nullable(v.revisionId, identity), receiptId: nullable(v.receiptId, identity), adoptedAt: nullable(v.adoptedAt, string) };
}
function rangedText(value: Record<string, unknown>) {
  const start = integer(value.start), end = integer(value.end), text = string(value.text);
  if (start >= end || end - start !== text.length) invalid();
  return { start, end, text };
}
function reply(value: unknown): ManuscriptEditReplyDto {
  const v = row(value);
  return { roundCandidateId: identity(v.roundCandidateId), draftCandidateId: identity(v.draftCandidateId), roundId: identity(v.roundId), itemId: identity(v.itemId),
    replyRevisionId: identity(v.replyRevisionId), replyArtifactId: identity(v.replyArtifactId), replyReceiptId: identity(v.replyReceiptId),
    question: string(v.question), originalQuestion: string(v.originalQuestion), wordSelection: string(v.wordSelection),
    disposition: string(v.disposition), dispositionReason: string(v.dispositionReason), author: nullable(v.author, string), version: version(v.version),
    sentences: list(v.sentences, raw => { const s = row(raw); return { id: identity(s.id), responseId: identity(s.responseId), ...rangedText(s), evidenceIds: list(s.evidenceIds, identity) }; }) };
}
function statistics(value: unknown): Statistics {
  const v = row(value);
  const mean = v.mean === null ? null : typeof v.mean === "number" && Number.isFinite(v.mean) ? v.mean : invalid();
  return { mean, effectiveRows: integer(v.effectiveRows) };
}
function evidence(value: unknown): ManuscriptEditEvidenceDto {
  const v = row(value);
  const result: ManuscriptEditEvidenceDto = { id: identity(v.id), kind: oneOf(v.kind, ["group", "overall", "missing", "figure", "table", "reply", "method"]),
    scope: oneOf(v.scope, ["direct", "background"]), group: nullable(v.group, string), label: string(v.label), reason: string(v.reason) };
  if (v.oldVersion !== undefined) result.oldVersion = integer(v.oldVersion);
  if (v.newVersion !== undefined) result.newVersion = integer(v.newVersion);
  if (v.before !== undefined) result.before = statistics(v.before);
  if (v.after !== undefined) result.after = statistics(v.after);
  if (v.sourceRef !== undefined) result.sourceRef = decodeFigureAnalysisRef(v.sourceRef);
  if (v.units !== undefined) result.units = decodeOpinionAnalysisUnitsFact(v.units);
  if (v.targetBlockId !== undefined) result.targetBlockId = identity(v.targetBlockId);
  if (v.targetRevisionId !== undefined) result.targetRevisionId = identity(v.targetRevisionId);
  if (v.observations !== undefined) {
    const o = row(v.observations), g = row(o.group), kind = oneOf(g.kind, ["group", "overall", "missing"]);
    const group = kind === "group" ? { kind, group: string(g.group) } : { kind, group: g.group === null ? null : invalid() };
    result.observations = { resultRef: decodeFigureAnalysisRef(o.resultRef), newSourceRef: decodeFigureAnalysisRef(o.newSourceRef), group };
  }
  return result;
}
function block(value: unknown): ManuscriptEditBlockDto {
  const v = row(value);
  const extra = Object.fromEntries(["caption", "altText", "explanation", "objectLabel", "figureRevisionId", "resultRevisionId", "localText"]
    .filter(key => v[key] !== undefined).map(key => [key, string(v[key])]));
  return { blockId: identity(v.blockId), sectionId: identity(v.sectionId), sectionTitle: string(v.sectionTitle), kind: string(v.kind), text: string(v.text),
    editable: bool(v.editable), requiresReview: bool(v.requiresReview), located: bool(v.located), originalText: nullable(v.originalText, string),
    reviewReason: nullable(v.reviewReason, string), references: list(v.references, raw => { const r = row(raw); return { token: string(r.token), label: string(r.label) }; }),
    evidence: list(v.evidence, evidence), ...(v.runIds === undefined ? {} : { runIds: list(v.runIds, identity) }), ...extra };
}
function history(value: unknown): ManuscriptEditHistoryDto {
  const v = row(value), c = v.collation === undefined ? undefined : row(v.collation);
  return { version: version(v.version), baseDraftId: identity(v.baseDraftId), blockId: identity(v.blockId), sectionId: identity(v.sectionId), sectionTitle: string(v.sectionTitle),
    before: string(v.before), after: string(v.after), reason: string(v.reason), reply: nullable(v.reply, reply), replySentenceIds: list(v.replySentenceIds, identity),
    reviews: list(v.reviews, raw => { const r = row(raw); return { ...rangedText(r), evidenceIds: list(r.evidenceIds, identity), reason: string(r.reason), confirmed: bool(r.confirmed) }; }),
    evidence: list(v.evidence, evidence), ...(c ? { collation: { historyId: identity(c.historyId), candidateId: identity(c.candidateId), returnIds: list(c.returnIds, identity) } } : {}) };
}
function change(value: unknown): ManuscriptTextChangeDto {
  const c = row(value), start = integer(c.start), end = integer(c.end), afterStart = integer(c.afterStart), afterEnd = integer(c.afterEnd);
  const before = string(c.before), after = string(c.after);
  if (end - start !== before.length || afterEnd - afterStart !== after.length) invalid();
  return { start, end, afterStart, afterEnd, before, after };
}
function changes(value: unknown, before: string, after: string): ManuscriptTextChangeDto[] {
  let lastBefore = 0, lastAfter = 0;
  return list(value, raw => {
    const part = change(raw);
    if (part.start < lastBefore || part.afterStart < lastAfter || part.end > before.length || part.afterEnd > after.length ||
      before.slice(part.start, part.end) !== part.before || after.slice(part.afterStart, part.afterEnd) !== part.after) invalid();
    lastBefore = part.end; lastAfter = part.afterEnd;
    return part;
  });
}
export function decodeManuscriptEditWorkspace(value: unknown, entry: ManuscriptEditEntryDto): ManuscriptEditWorkspaceDto {
  const v = row(value), manuscriptId = identity(v.manuscriptId), replyScope = nullable(v.reply, reply);
  if ((entry.manuscriptId && entry.manuscriptId !== manuscriptId) || (entry.replyRevisionId && replyScope?.replyRevisionId !== entry.replyRevisionId) ||
      (entry.itemId && replyScope?.itemId !== entry.itemId)) invalid();
  const p = nullable(v.pendingReview, row);
  return { manuscriptId, baseDraftId: identity(v.baseDraftId), title: string(v.title), current: nullable(v.current, version), versions: list(v.versions, version),
    ...(v.retainedDraft === undefined ? {} : { retainedDraft: version(v.retainedDraft) }),
    pendingReview: p && { draftId: identity(p.draftId), reviewId: identity(p.reviewId) }, reply: replyScope, blocks: list(v.blocks, block), history: list(v.history, history) };
}
export function decodeManuscriptEditPreview(value: unknown): ManuscriptEditPreviewDto {
  const v = row(value), previewHash = string(v.previewHash);
  if (!/^[a-f0-9]{64}$/u.test(previewHash)) invalid();
  return { previewHash, ready: bool(v.ready), edits: list(v.edits, raw => {
    const e = row(raw), before = string(e.before), after = string(e.after);
    return { blockId: identity(e.blockId), before, after, changes: changes(e.changes, before, after),
      sentences: list(e.sentences, rawSentence => { const s = row(rawSentence), range = rangedText(s); if (after.slice(range.start, range.end) !== range.text) invalid();
        return { ...range, required: bool(s.required), reviewed: bool(s.reviewed) }; }) };
  }) };
}
export function decodeManuscriptEditCompare(value: unknown, beforeDraftId: string, afterDraftId: string): ManuscriptEditCompareDto {
  const v = row(value), before = version(v.before), after = version(v.after);
  if (before.draftId !== beforeDraftId || after.draftId !== afterDraftId) invalid();
  return { before, after, fields: list(v.fields, string), blocks: list(v.blocks, raw => {
    const p = row(raw), blockId = identity(p.blockId), old = nullable(p.before, block), next = nullable(p.after, block);
    if ((old && old.blockId !== blockId) || (next && next.blockId !== blockId) || (!old && !next)) invalid();
    return { blockId, before: old, after: next, fields: list(p.fields, string), changes: changes(p.changes, old?.text ?? "", next?.text ?? ""), history: list(p.history, history) };
  }) };
}
