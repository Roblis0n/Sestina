import { agentFail, agentId, agentInt } from "./agent.js";
import { kernelRecord, kernelText, kernelSha } from "./records.js";
import type { AgentMaterialScope } from "./agent.js";
import type {
  MaterialSourceRef,
  MaterialLocator,
} from "../artifact/managed-material.js";

export const LITERATURE_KINDS = [
  "evidence_matrix",
  "literature_draft",
] as const;
export type LiteratureKind = (typeof LITERATURE_KINDS)[number];
export const EVIDENCE_FIELDS = [
  "concept",
  "context",
  "method",
  "finding",
  "limitations",
] as const;
export type EvidenceFields = Record<(typeof EVIDENCE_FIELDS)[number], string>;
export interface LiteratureCitation {
  sourceKey: string;
  start: number;
  end: number;
  quote: string;
  sourceRef: MaterialSourceRef;
  locator: MaterialLocator;
}
export interface LiteratureEntry {
  id: string;
  materialId: string;
  selected: boolean;
  fields: EvidenceFields;
  modelFields: EvidenceFields;
  note: string;
  text: string;
  modelText: string;
  basis: "evidence" | "synthesis" | "hypothesis" | "gap";
  entryIds: string[];
  citations: LiteratureCitation[];
  unverified: string[];
}
export interface LiteratureCoverage {
  materialCount: number;
  evidenceCount: number;
  unread: number;
  partial: number;
  materials: {
    artifactId: string;
    revisionId: string;
    name: string;
    providedScope: string;
    readState: "unread" | "partial" | "complete";
    readCharacters: number;
    suppliedCharacters: number;
    approvedFragments: number;
    suppliedFragments: number;
    ranges: { sourceKey: string; start: number; end: number }[];
    gaps: readonly string[];
  }[];
}
export interface LiteratureDocument {
  format: "sestina-literature-draft";
  schemaVersion: "1.0.0";
  kind: LiteratureKind;
  projectId: string;
  runId: string;
  candidateId: string;
  resultDigest: string;
  question: string;
  section: string;
  rows: LiteratureEntry[];
  coverage: LiteratureCoverage;
  dependencies: AgentMaterialScope[];
  matrix: { artifactId: string; revisionId: string; digest: string } | null;
  version: number;
  previousDraftId: string | null;
}
export function parseEvidenceFields(input: unknown): EvidenceFields {
  const v = kernelRecord(input, [...EVIDENCE_FIELDS]);
  for (const key of EVIDENCE_FIELDS) kernelText(v[key], 8192);
  return v as EvidenceFields;
}
export function literatureStrings(input: unknown, max = 128): string[] {
  if (!Array.isArray(input) || input.length > max) agentFail("invalid_record");
  input.forEach((s) => {
    kernelText(s, 2048);
  });
  return input as string[];
}
export function parseLiteratureConfig(kind: LiteratureKind, input: unknown) {
  if (kind === "evidence_matrix") {
    const c = kernelRecord(input, [
      "question",
      "extractionGoal",
      "materials",
      "screeningRunId",
      "confirmed",
    ]);
    kernelText(c.question, 8192);
    kernelText(c.extractionGoal, 8192);
    if (c.confirmed !== true) agentFail("authority_required");
    if (c.screeningRunId !== null) agentId(c.screeningRunId);
    if (
      !Array.isArray(c.materials) ||
      !c.materials.length ||
      c.materials.length > 100
    )
      agentFail("invalid_record");
    for (const raw of c.materials) {
      const m = kernelRecord(raw, [
        "artifactId",
        "revisionId",
        "providedScope",
      ]);
      agentId(m.artifactId);
      agentId(m.revisionId);
      if (
        !["abstract", "excerpt", "full_text", "unknown"].includes(
          String(m.providedScope),
        )
      )
        agentFail("invalid_record");
    }
    if (
      new Set(c.materials.map((m) => (m as { artifactId: string }).artifactId))
        .size !== c.materials.length
    )
      agentFail("invalid_record");
  } else {
    const c = kernelRecord(input, [
      "question",
      "section",
      "matrix",
      "entryIds",
      "entries",
      "coverage",
    ]);
    kernelText(c.question, 8192);
    kernelText(c.section, 8192);
    const m = kernelRecord(c.matrix, ["artifactId", "revisionId", "digest"]);
    agentId(m.artifactId);
    agentId(m.revisionId);
    kernelSha(m.digest);
    const ids = literatureStrings(c.entryIds, 128);
    ids.forEach(agentId);
    if (
      !ids.length ||
      new Set(ids).size !== ids.length ||
      !Array.isArray(c.entries) ||
      c.entries.length !== ids.length
    )
      agentFail("invalid_record");
    // Exact entries and coverage are reconstructed and compared with the
    // adopted, immutable matrix by Kernel before creation and dispatch.
    for (const entry of c.entries) {
      const e = kernelRecord(entry, [
        "id",
        "materialId",
        "fields",
        "note",
        "citations",
        "unverified",
      ]);
      agentId(e.id);
      agentId(e.materialId);
      parseEvidenceFields(e.fields);
      if (typeof e.note !== "string" || e.note.length > 8192)
        agentFail("invalid_record");
      literatureStrings(e.unverified);
    }
  }
}
export function parseLiteratureOutput(input: unknown, kind: LiteratureKind) {
  const v = kernelRecord(input, [
    "schemaVersion",
    "kind",
    "workflowRevision",
    kind === "evidence_matrix" ? "rows" : "blocks",
  ]);
  if (v.schemaVersion !== "1.0.0" || v.kind !== kind)
    agentFail("invalid_record");
  agentInt(v.workflowRevision);
  if (!v.workflowRevision) agentFail("invalid_record");
  const rows = v[kind === "evidence_matrix" ? "rows" : "blocks"];
  if (!Array.isArray(rows) || !rows.length || rows.length > 128)
    agentFail("invalid_record");
  for (const raw of rows) {
    const r = kernelRecord(
      raw,
      kind === "evidence_matrix"
        ? ["id", "materialId", ...EVIDENCE_FIELDS, "citations", "unverified"]
        : ["id", "text", "basis", "entryIds", "citations", "limitations"],
    );
    agentId(r.id);
    if (kind === "evidence_matrix") {
      agentId(r.materialId);
      for (const field of EVIDENCE_FIELDS) kernelText(r[field], 8192);
      literatureStrings(r.unverified);
    } else {
      kernelText(r.text, 16384);
      if (
        !r.text.isWellFormed() ||
        !["evidence", "synthesis", "hypothesis", "gap"].includes(
          String(r.basis),
        )
      )
        agentFail("invalid_record");
      literatureStrings(r.entryIds).forEach(agentId);
      literatureStrings(r.limitations);
    }
    if (!Array.isArray(r.citations) || r.citations.length > 64)
      agentFail("invalid_record");
    if (
      !r.citations.length &&
      (kind === "evidence_matrix" ||
        ["evidence", "synthesis"].includes(String(r.basis)))
    )
      agentFail("source_missing");
    for (const raw of r.citations) {
      const c = kernelRecord(raw, ["sourceKey", "start", "end", "quote"]);
      kernelText(c.sourceKey, 512);
      agentInt(c.start);
      agentInt(c.end);
      kernelText(c.quote, 2048);
      if (
        c.end <= c.start ||
        c.end - c.start !== c.quote.length ||
        !c.quote.isWellFormed()
      )
        agentFail("quote_mismatch");
    }
  }
  if (new Set(rows.map((r) => (r as { id: string }).id)).size !== rows.length)
    agentFail("invalid_record");
  return {
    revision: v.workflowRevision,
    rows: rows as Record<string, unknown>[],
  };
}
