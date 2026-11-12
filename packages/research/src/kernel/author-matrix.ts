import { agentFail, agentId } from "./agent.js";
import { kernelHash, kernelInteger, kernelRecord, kernelSha, kernelText } from "./records.js";
import type { AgentMaterialScope } from "./agent.js";
import type { EvidenceFields, LiteratureCitation } from "./literature.js";
import type { RegisterDecisionRecord, RegisterPreparation, RegisterRules, RegisterSource } from "./literature-register.js";

export interface AuthorPreparationRef { id: string; revision: number; digest: string }
export type AuthorFieldState = "reported" | "not_reported" | "not_applicable" | "pending";
export type AuthorCitationField = keyof EvidenceFields | "note" | "interpretation" | "excerpt";
export interface AuthorMatrixCitation extends LiteratureCitation { linkId: string; field: AuthorCitationField }
export interface AuthorMatrixRow {
  id: string;
  entryId: string;
  linkId: string;
  materialId: string;
  sourcePreparation: AuthorPreparationRef;
  selected: boolean;
  fields: EvidenceFields;
  fieldStates: Record<keyof EvidenceFields, AuthorFieldState>;
  note: string;
  interpretation: string;
  citations: AuthorMatrixCitation[];
  unverified: string[];
}
export interface AuthorPreparationSnapshot {
  reference: AuthorPreparationRef;
  preparation: RegisterPreparation;
  rules: RegisterRules;
  decisions: RegisterDecisionRecord[];
  entries: { entryId: string; binding: RegisterSource; projection: unknown }[];
}
export interface AuthorMatrixCoverage {
  entryCount: number;
  evidenceCount: number;
  missing: RegisterPreparation["missing"];
  relations: RegisterPreparation["relations"];
  materials: {
    artifactId: string; revisionId: string; name: string; providedScope: string;
    availability: "parsed" | "partial"; gaps: readonly string[];
    suppliedCharacters: number; suppliedFragments: number;
    authorConfirmedRanges: { sourceKey: string; start: number; end: number }[];
    modelReadRanges: { sourceKey: string; start: number; end: number }[];
  }[];
}
export interface AuthorMatrixDocument {
  format: "sestina-author-evidence-matrix";
  schemaVersion: "1.0.0";
  sourceType: "local_author";
  projectId: string;
  matrixId: string;
  draftId: string | null;
  preparation: AuthorPreparationRef;
  preparations: AuthorPreparationSnapshot[];
  question: string;
  extractionGoal: string;
  rows: AuthorMatrixRow[];
  coverage: AuthorMatrixCoverage;
  dependencies: AgentMaterialScope[];
  version: number;
  previousDraftId: string | null;
  requestHash: string | null;
}
export interface AuthorMatrixEvent {
  schemaVersion: "1.0.0"; projectId: string; matrixId: string; sequence: number;
  requestId: string; inputHash: string; draftId: string; draftRequestId: string;
  draftDigest: string; previousDraftId: string | null; actorId: string; createdAt: string;
}
export interface AuthorMatrixEventRow {
  project_id: string; matrix_id: string; sequence: number; request_id: string; input_hash: string; data: string;
}
export function parseAuthorPreparationRef(input: unknown): AuthorPreparationRef {
  const value = kernelRecord(input, ["id", "revision", "digest"]);
  agentId(value.id); kernelInteger(value.revision, 1); kernelSha(value.digest);
  return value as unknown as AuthorPreparationRef;
}
export function validateAuthorMatrixEvents(rows: readonly AuthorMatrixEventRow[], projectId: string): AuthorMatrixEvent[] {
  const latest = new Map<string, AuthorMatrixEvent>(), requests = new Set<string>();
  return rows.map((row) => {
    if (row.project_id !== projectId || typeof row.data !== "string" || Buffer.byteLength(row.data) > 2_097_152) agentFail("corrupt_state");
    let raw: unknown;
    try { raw = JSON.parse(row.data); } catch { return agentFail("corrupt_state"); }
    const v = kernelRecord(raw, ["schemaVersion", "projectId", "matrixId", "sequence", "requestId", "inputHash", "draftId", "draftRequestId", "draftDigest", "previousDraftId", "actorId", "createdAt"]);
    if (v.schemaVersion !== "1.0.0" || v.projectId !== projectId || v.matrixId !== row.matrix_id || v.sequence !== row.sequence || v.requestId !== row.request_id || v.inputHash !== row.input_hash) agentFail("corrupt_state");
    agentId(v.matrixId); agentId(v.requestId); agentId(v.actorId); agentId(v.draftId); kernelInteger(v.sequence, 1); kernelSha(v.inputHash); kernelSha(v.draftDigest);
    if (v.previousDraftId !== null) agentId(v.previousDraftId);
    kernelText(v.draftRequestId, 160);
    const previous = latest.get(v.matrixId), requestKey = `${v.matrixId}:${v.requestId}`;
    if (requests.has(requestKey) || v.sequence !== (previous?.sequence ?? 0) + 1 || v.previousDraftId !== (previous?.draftId ?? null) || v.draftId !== `amd_${kernelHash({ matrixId: v.matrixId, requestId: v.requestId }).slice(0, 32)}` || v.draftRequestId !== `author-matrix:draft:${v.matrixId}:${v.draftId}` || typeof v.createdAt !== "string" || !Number.isFinite(Date.parse(v.createdAt)) || new Date(v.createdAt).toISOString() !== v.createdAt) agentFail("corrupt_state");
    requests.add(requestKey); const event = v as unknown as AuthorMatrixEvent; latest.set(event.matrixId, event); return event;
  });
}
