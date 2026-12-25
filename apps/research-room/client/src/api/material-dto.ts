import { decodeLocalJson } from "./kernel-dto.js";

export interface MaterialDto {
  candidateId: string;
  name: string;
  mode: "copy" | "text" | "url";
  sourceUrl?: string;
  literature?: {kind:"evidence_matrix"|"literature_draft";draftCandidateId:string;runId:string;candidateId:string};
  authorMatrix?: {kind:"evidence_matrix";sourceType:"local_author";draftCandidateId:string;matrixId:string;preparationId:string;preparationRevision:number;preparationDigest:string};
  results?: {draftCandidateId:string;runId:string;candidateId:string};
  opinions?: {kind:"matrix"|"replies"|"revision";draftCandidateId:string;roundCandidateId:string;roundId:string;itemIds:string[]};
  manuscript?: {kind:"manuscript_draft";manuscriptId:string;draftId:string};
  tableJoin?: {schemaVersion:"1.0.0";kind:"exact_text_many_to_one_left"};
  original: { digest: string; bytes: number };
  parsed: { digest: string; bytes: number };
  index: { digest: string; bytes: number };
  parser: string;
  availability: string;
  gaps: string[];
  encoding: string;
  offsetConvention: string;
  privacyVersion: number;
}
export interface CandidateDto {
  id: string;
  projectId: string;
  material: MaterialDto;
  createdAt: string;
}
export interface MaterialArtifactDto {
  id: string;
  title: string;
  version: number;
  activeRevisionId?: string;
  tombstone?: unknown;
  revisions: {
    id: string;
    parentRevisionId?: string;
    content: { contentHash: string };
    managedMaterial?: MaterialDto;
  }[];
}
export interface MaterialListDto {
  artifacts: MaterialArtifactDto[];
  candidates: CandidateDto[];
  unavailableCandidates?: { id: string; kind: "candidate" | "metadata_support"; reason: string }[];
}
export interface MaterialSourceDto {
  material: MaterialDto;
  text: string;
  fragments: { id: string; locator: Record<string, string | number> }[];
  sourceRef?: MaterialSourceRefDto;
  newerRevisionId: string | null;
}
export interface MaterialSourceRefDto {
  schemaVersion: "1.0.0";
  projectId: string;
  artifactId: string;
  revisionId: string;
  digest: string;
  originalDigest: string;
  fragmentId: string;
  locator: Record<string, string | number>;
  availability: "parsed" | "partial";
  permissionVersion: number;
}
function record(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw Error("invalid_material_projection");
  return input as Record<string, unknown>;
}
function material(input: unknown) {
  const m = record(input);
  if (m.authorMatrix !== undefined) {
    const author = record(m.authorMatrix);
    if (m.literature !== undefined || author.kind !== "evidence_matrix" || author.sourceType !== "local_author" || typeof author.matrixId !== "string" || typeof author.draftCandidateId !== "string" || typeof author.preparationId !== "string" || !Number.isSafeInteger(author.preparationRevision) || typeof author.preparationDigest !== "string") throw Error("invalid_material_projection");
  }
  if (
    typeof m.name !== "string" ||
    typeof m.parser !== "string" ||
    !Array.isArray(m.gaps) ||
    m.gaps.some((g) => typeof g !== "string")
  )
    throw Error("invalid_material_projection");
  if (m.opinions !== undefined) {
    const opinions = record(m.opinions);
    if (!["matrix", "replies", "revision"].includes(String(opinions.kind)) || typeof opinions.draftCandidateId !== "string" || typeof opinions.roundCandidateId !== "string" || typeof opinions.roundId !== "string" || !Array.isArray(opinions.itemIds) || opinions.itemIds.some((id) => typeof id !== "string")) throw Error("invalid_material_projection");
  }
  if (m.manuscript !== undefined) {
    const manuscript = record(m.manuscript);
    if (manuscript.kind !== "manuscript_draft" || typeof manuscript.manuscriptId !== "string" || typeof manuscript.draftId !== "string") throw Error("invalid_material_projection");
  }
  if (m.tableJoin !== undefined) {
    const tableJoin = record(m.tableJoin);
    if (tableJoin.schemaVersion !== "1.0.0" || tableJoin.kind !== "exact_text_many_to_one_left")
      throw Error("invalid_material_projection");
  }
  for (const key of ["original", "parsed", "index"]) {
    const blob = record(m[key]);
    if (typeof blob.digest !== "string" || typeof blob.bytes !== "number")
      throw Error("invalid_material_projection");
  }
  return m;
}
export function decodeMaterials(input: unknown): MaterialListDto {
  decodeLocalJson(input);
  const value = record(input);
  if (!Array.isArray(value.artifacts) || !Array.isArray(value.candidates))
    throw Error("invalid_material_projection");
  for (const raw of value.artifacts) {
    const a = record(raw);
    if (
      typeof a.id !== "string" ||
      typeof a.title !== "string" ||
      !Array.isArray(a.revisions)
    )
      throw Error("invalid_material_projection");
    for (const rawRevision of a.revisions) {
      const r = record(rawRevision);
      if (
        typeof r.id !== "string" ||
        typeof record(r.content).contentHash !== "string"
      )
        throw Error("invalid_material_projection");
      if (r.managedMaterial !== undefined) material(r.managedMaterial);
    }
  }
  for (const raw of value.candidates) {
    const c = record(raw);
    if (typeof c.id !== "string") throw Error("invalid_material_projection");
    material(c.material);
  }
  if (value.unavailableCandidates !== undefined) {
    if (!Array.isArray(value.unavailableCandidates)) throw Error("invalid_material_projection");
    for (const raw of value.unavailableCandidates) {
      const candidate = record(raw);
      if (typeof candidate.id !== "string" || !["candidate", "metadata_support"].includes(String(candidate.kind)) || typeof candidate.reason !== "string")
        throw Error("invalid_material_projection");
    }
  }
  return value as unknown as MaterialListDto;
}
export function decodeMaterialSource(input: unknown): MaterialSourceDto {
  decodeLocalJson(input);
  const value = record(input);
  material(value.material);
  if (typeof value.text !== "string" || !Array.isArray(value.fragments))
    throw Error("invalid_material_projection");
  for (const raw of value.fragments) {
    const f = record(raw);
    if (typeof f.id !== "string") throw Error("invalid_material_projection");
    record(f.locator);
  }
  return value as unknown as MaterialSourceDto;
}
