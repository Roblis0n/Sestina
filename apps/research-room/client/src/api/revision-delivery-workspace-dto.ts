import { decodeLocalJson } from "./kernel-dto.js";
import type { ManuscriptHandoffAttachmentDto } from "./manuscript-dto.js";
import { decodeRevisionDeliveryChoices, decodeRevisionDeliverySelection,
  type DeliveryReplyDto, type DeliveryVersionDto, type RevisionDeliverySelectionDto } from "./revision-delivery-dto.js";

export interface RevisionManuscriptVersionDto extends DeliveryVersionDto {
  manuscriptId: string; draftId: string; title: string; version: number; active: boolean; revisionDigest: string;
}
interface DeliveryDispositionDto { kind: string; reason: string }
interface DeliveryDraftResponseDto { responseId: string; text: string; status: string }
export interface RevisionWorkspaceReplyDto extends DeliveryReplyDto {
  adoptedAt: string; replyText: string; original: string; disposition: DeliveryDispositionDto;
  responses: { responseId: string; text: string; calibrationStatus: string; evidence: string[] }[];
}
export interface RevisionWorkspaceItemDto {
  roundCandidateId: string; roundId: string; draftId: string; roundTitle: string; source: string; manuscriptRevisionId: string;
  itemId: string; original: string; summary: string; disposition: DeliveryDispositionDto; workStatus: string;
  followUpStatus: "open" | "closed"; word: boolean; parentItemId: string | null; pendingReviewIds: string[];
  draftResponses: DeliveryDraftResponseDto[]; replies: RevisionWorkspaceReplyDto[]; unavailable: { revisionId: string; reason: string }[];
}
export interface RevisionHandoffSelectionDto {
  manuscriptId: string; draftId: string; artifactId: string; revisionId: string;
  attachments: ManuscriptHandoffAttachmentDto[]; revisionDelivery: RevisionDeliverySelectionDto;
}
export interface RevisionDeliveryDraftDto { draftId: string; version: number; updatedAt: string; selection: RevisionHandoffSelectionDto; issues: string[] }
export interface RevisionDeliveryHistoryDto {
  historyId: string; createdAt: string; selection: RevisionHandoffSelectionDto; files: { path: string; digest: string; bytes: number }[];
  archivePath: string; archiveDigest: string; archiveBytes: number; source: "export" | "import"; issues: string[];
  wordReadyItemIds?: string[];
}
export interface RevisionDeliveryWorkspaceDto {
  manuscriptId: string; versions: RevisionManuscriptVersionDto[]; items: RevisionWorkspaceItemDto[];
  drafts: RevisionDeliveryDraftDto[]; history: RevisionDeliveryHistoryDto[]; issues: string[];
}

function fail(): never { throw Error("invalid_revision_delivery_workspace"); }
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail();
  return value as Record<string, unknown>;
}
function list(value: unknown): unknown[] { return Array.isArray(value) && value.length <= 10000 ? value : fail(); }
function string(value: unknown): string { return typeof value === "string" ? value : fail(); }
function id(value: unknown): string { return typeof value === "string" && /^[A-Za-z0-9_.:-]{1,256}$/u.test(value) ? value : fail(); }
function digest(value: unknown): string { return typeof value === "string" && /^[a-f0-9]{64}$/u.test(value) ? value : fail(); }
function integer(value: unknown, minimum = 0): number { return typeof value === "number" && Number.isSafeInteger(value) && value >= minimum ? value : fail(); }
function bool(value: unknown): boolean { return typeof value === "boolean" ? value : fail(); }
function unique<T>(values: T[], key: (value: T) => string): T[] {
  return new Set(values.map(key)).size === values.length ? values : fail();
}

function decodeDisposition(value: unknown): DeliveryDispositionDto {
  const v = record(value);
  return { kind: string(v.kind), reason: string(v.reason) };
}

function decodeItem(value: unknown): RevisionWorkspaceItemDto {
  const v = record(value), roundCandidateId = id(v.roundCandidateId), roundId = id(v.roundId), itemId = id(v.itemId);
  const replies = list(v.replies).map(raw => {
    const reply = record(raw);
    const exact = decodeRevisionDeliveryChoices({ replies: [reply], matrices: [] }).replies[0];
    if (exact?.roundCandidateId !== roundCandidateId || exact.roundId !== roundId || !exact.itemIds.includes(itemId)) fail();
    return { ...exact, adoptedAt: string(reply.adoptedAt), replyText: string(reply.replyText), original: string(reply.original),
      disposition: decodeDisposition(reply.disposition), responses: unique(list(reply.responses).map(rawResponse => {
        const response = record(rawResponse);
        return { responseId: id(response.responseId), text: string(response.text), calibrationStatus: string(response.calibrationStatus), evidence: list(response.evidence).map(string) };
      }), response => response.responseId) };
  });
  if (v.followUpStatus !== "open" && v.followUpStatus !== "closed") fail();
  return { roundCandidateId, roundId, itemId, draftId: id(v.draftId), roundTitle: string(v.roundTitle), source: string(v.source),
    manuscriptRevisionId: id(v.manuscriptRevisionId), original: string(v.original), summary: string(v.summary), disposition: decodeDisposition(v.disposition),
    workStatus: string(v.workStatus), followUpStatus: v.followUpStatus, word: bool(v.word), parentItemId: v.parentItemId === null ? null : id(v.parentItemId),
    pendingReviewIds: unique(list(v.pendingReviewIds).map(id), value => value),
    draftResponses: unique(list(v.draftResponses).map(raw => {
      const response = record(raw);
      return { responseId: id(response.responseId), text: string(response.text), status: string(response.status) };
    }), response => response.responseId), replies: unique(replies, reply => reply.revisionId), unavailable: list(v.unavailable).map(raw => {
      const unavailable = record(raw);
      return { revisionId: id(unavailable.revisionId), reason: string(unavailable.reason) };
    }) };
}

function decodeAttachment(value: unknown): ManuscriptHandoffAttachmentDto {
  const v = record(value);
  if (v.kind === "run_candidate") return { kind: v.kind, runId: id(v.runId), candidateId: id(v.candidateId) };
  const artifactId = id(v.artifactId), revisionId = id(v.revisionId);
  if (v.kind === "material") return { kind: v.kind, artifactId, revisionId };
  if (v.kind !== "bibliography" || v.format !== "bibtex" && v.format !== "ris" && v.format !== "csl-json") fail();
  return { kind: v.kind, artifactId, revisionId, format: v.format, entryIds: unique(list(v.entryIds).map(id), value => value) };
}

function decodeSelection(value: unknown, manuscriptId: string): RevisionHandoffSelectionDto {
  const v = record(value);
  if (v.manuscriptId !== manuscriptId) fail();
  return { manuscriptId, draftId: id(v.draftId), artifactId: id(v.artifactId), revisionId: id(v.revisionId),
    attachments: list(v.attachments).map(decodeAttachment), revisionDelivery: decodeRevisionDeliverySelection(v.revisionDelivery) };
}

export function decodeRevisionDeliveryDraft(value: unknown, manuscriptId: string): RevisionDeliveryDraftDto {
  const v = record(value);
  return { draftId: id(v.draftId), version: integer(v.version, 1), updatedAt: string(v.updatedAt),
    selection: decodeSelection(v.selection, manuscriptId), issues: list(v.issues).map(string) };
}

export function decodeRevisionDeliveryHistory(value: unknown, manuscriptId: string): RevisionDeliveryHistoryDto {
  const v = record(value);
  if (v.source !== "export" && v.source !== "import") fail();
  const wordReadyItemIds = v.wordReadyItemIds === undefined ? undefined : unique(list(v.wordReadyItemIds).map(id), value => value);
  return { historyId: id(v.historyId), createdAt: string(v.createdAt), source: v.source, selection: decodeSelection(v.selection, manuscriptId),
    files: unique(list(v.files).map(raw => {
      const file = record(raw), path = string(file.path);
      if (path.includes("\\") || path.includes(":") || path.split("/").some(part => !part || part === "." || part === "..")) fail();
      return { path, digest: digest(file.digest), bytes: integer(file.bytes) };
    }), file => file.path), archivePath: string(v.archivePath), archiveDigest: digest(v.archiveDigest), archiveBytes: integer(v.archiveBytes), issues: list(v.issues).map(string),
    ...(wordReadyItemIds ? { wordReadyItemIds } : {}) };
}

export function decodeRevisionDeliveryWorkspace(value: unknown, expectedManuscriptId?: string): RevisionDeliveryWorkspaceDto {
  const v = record(decodeLocalJson(value)), manuscriptId = id(v.manuscriptId);
  if (expectedManuscriptId !== undefined && expectedManuscriptId !== manuscriptId) fail();
  return { manuscriptId, versions: unique(list(v.versions).map(raw => {
    const v = record(raw);
    if (v.manuscriptId !== manuscriptId) fail();
    return { manuscriptId, title: string(v.title), draftId: id(v.draftId), artifactId: id(v.artifactId), revisionId: id(v.revisionId),
      receiptId: id(v.receiptId), revisionDigest: digest(v.revisionDigest), version: integer(v.version, 1), active: bool(v.active) };
  }), version => version.revisionId), items: unique(list(v.items).map(decodeItem), item => `${item.roundCandidateId}:${item.itemId}`),
  drafts: unique(list(v.drafts).map(raw => decodeRevisionDeliveryDraft(raw, manuscriptId)), draft => draft.draftId),
  history: unique(list(v.history).map(raw => decodeRevisionDeliveryHistory(raw, manuscriptId)), history => history.historyId), issues: list(v.issues).map(string) };
}
