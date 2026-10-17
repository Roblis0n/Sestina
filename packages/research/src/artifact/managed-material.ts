import {
  KernelFault,
  kernelRecord,
  kernelText,
  kernelSha,
  kernelInteger,
  kernelId,
  freezeKernel,
} from "../kernel/records.js";
import { parseResultsSourceRef, type ResultsSourceRef } from "../kernel/results.js";

export interface MaterialBlob {
  readonly digest: string;
  readonly bytes: number;
}
export interface MaterialLocator {
  readonly kind: "text" | "pdf" | "docx" | "csv" | "jsonl";
  /** UTF-16 code units in the immutable parsed text; end is exclusive. */
  readonly start: number;
  readonly end: number;
  readonly filePage?: number;
  readonly printedPage?: string;
  readonly paragraph?: number;
  readonly table?: number;
  readonly row?: number;
  readonly record?: number;
  readonly field?: string;
}
export interface MaterialFragment {
  readonly id: string;
  readonly locator: MaterialLocator;
}
export interface ManagedMaterial {
  readonly schemaVersion: "1.0.0";
  readonly candidateId: string;
  readonly name: string;
  readonly mode: "copy" | "text" | "url";
  readonly sourceUrl?: string;
  /** Candidate ancestry for derived exchanges; absent on historical standalone materials. */
  readonly derivedFromCandidateIds?: readonly string[];
  /** Exact local edit provenance; text lives in a forgettable managed blob. */
  readonly textRevision?: {
    readonly artifactId: string;
    readonly baseRevisionId: string;
    readonly draftCandidateId: string;
    readonly previewHash: string;
  };
  readonly literature?: {
    readonly kind: "evidence_matrix" | "literature_draft";
    readonly draftCandidateId: string;
    readonly runId: string;
    readonly candidateId: string;
    readonly target?: { readonly artifactId: string; readonly revisionId: string };
  };
  /** Structured numerical provenance for an adopted Results Markdown artifact. */
  readonly results?: {
    readonly kind: "results_draft";
    readonly draftCandidateId: string;
    readonly runId: string;
    readonly candidateId: string;
    readonly sourceRefs: readonly ResultsSourceRef[];
    readonly comparisonId?: string;
    readonly updateBlockIds?: readonly string[];
    readonly target?: { readonly artifactId: string; readonly revisionId: string };
  };
  readonly original: MaterialBlob;
  readonly parsed: MaterialBlob;
  readonly index: MaterialBlob;
  readonly parser: string;
  readonly encoding: "utf-8" | "utf-16le" | "utf-16be" | "document";
  readonly offsetConvention: "utf-16-code-units-end-exclusive";
  readonly availability: "parsed" | "partial" | "unparsed" | "metadata_only";
  readonly gaps: readonly string[];
  readonly privacyVersion: number;
}
export interface MaterialSourceRef {
  readonly schemaVersion: "1.0.0";
  readonly projectId: string;
  readonly artifactId: string;
  readonly revisionId: string;
  readonly digest: string;
  readonly originalDigest: string;
  readonly fragmentId: string;
  readonly locator: MaterialLocator;
  readonly availability: "parsed" | "partial";
  readonly permissionVersion: number;
}
export function parseMaterialLocator(input: unknown): MaterialLocator {
  const v = kernelRecord(input, [
    "kind",
    "start",
    "end",
    "filePage",
    "printedPage",
    "paragraph",
    "table",
    "row",
    "record",
    "field",
  ]);
  if (!["text", "pdf", "docx", "csv", "jsonl"].includes(String(v.kind)))
    throw new KernelFault("invalid_record");
  kernelInteger(v.start, 0);
  kernelInteger(v.end, 0);
  if (v.end < v.start) throw new KernelFault("invalid_record");
  const fields: Record<string, string[]> = {
    text: [],
    pdf: ["filePage", "printedPage"],
    docx: ["paragraph", "table", "row"],
    csv: ["record", "field"],
    jsonl: ["record", "field"],
  };
  kernelRecord(v, ["kind", "start", "end", ...(fields[String(v.kind)] ?? [])]);
  for (const key of ["filePage", "paragraph", "table", "row", "record"])
    if (v[key] !== undefined) kernelInteger(v[key]);
  for (const key of ["printedPage", "field"])
    if (v[key] !== undefined) kernelText(v[key], 256);
  return freezeKernel(v as unknown as MaterialLocator);
}
export function parseManagedMaterial(input: unknown): ManagedMaterial {
  const v = kernelRecord(input, [
    "schemaVersion",
    "candidateId",
    "name",
    "mode",
    "sourceUrl",
    "derivedFromCandidateIds",
    "textRevision",
    "literature",
    "results",
    "original",
    "parsed",
    "index",
    "parser",
    "encoding",
    "offsetConvention",
    "availability",
    "gaps",
    "privacyVersion",
  ]);
  let normalizedResults: ManagedMaterial["results"];
  if (
    v.schemaVersion !== "1.0.0" ||
    !["copy", "text", "url"].includes(String(v.mode)) ||
    !["utf-8", "utf-16le", "utf-16be", "document"].includes(
      String(v.encoding),
    ) ||
    v.offsetConvention !== "utf-16-code-units-end-exclusive" ||
    !["parsed", "partial", "unparsed", "metadata_only"].includes(
      String(v.availability),
    )
  )
    throw new KernelFault("invalid_record");
  kernelText(v.candidateId, 80);
  if (!/^mat_[a-f0-9]{32}$/.test(v.candidateId))
    throw new KernelFault("invalid_record");
  kernelText(v.name, 200);
  kernelText(v.parser, 160);
  kernelInteger(v.privacyVersion);
  if (
    /[\\/]/.test(v.name) ||
    Array.from(v.name).some((c) => c.charCodeAt(0) < 32)
  )
    throw new KernelFault("invalid_record");
  if (v.sourceUrl !== undefined) {
    kernelText(v.sourceUrl, 2048);
    const url = new URL(v.sourceUrl);
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password
    )
      throw new KernelFault("invalid_record");
  }
  if (v.derivedFromCandidateIds !== undefined) {
    if (!Array.isArray(v.derivedFromCandidateIds) || v.derivedFromCandidateIds.length > 128 ||
      new Set(v.derivedFromCandidateIds).size !== v.derivedFromCandidateIds.length ||
      v.derivedFromCandidateIds.some((id: unknown) => typeof id !== "string" || !/^mat_[a-f0-9]{32}$/.test(id) || id === v.candidateId))
      throw new KernelFault("invalid_record");
  }
  if (v.textRevision !== undefined) {
    const r = kernelRecord(v.textRevision, ["artifactId", "baseRevisionId", "draftCandidateId", "previewHash"]);
    kernelId(r.artifactId, "rart_"); kernelId(r.baseRevisionId, "rrev_"); kernelSha(r.previewHash);
    kernelText(r.draftCandidateId, 80);
    if (!/^mat_[a-f0-9]{32}$/.test(r.draftCandidateId) ||
      !(v.derivedFromCandidateIds as string[] | undefined)?.includes(r.draftCandidateId))
      throw new KernelFault("invalid_record");
  }
  if (v.literature !== undefined) {
    const p = kernelRecord(v.literature, ["kind", "draftCandidateId", "runId", "candidateId", "target"]);
    if (!["evidence_matrix", "literature_draft"].includes(String(p.kind))) throw new KernelFault("invalid_record");
    for (const field of ["draftCandidateId", "runId", "candidateId"]) kernelText(p[field], 160);
    if (!(v.derivedFromCandidateIds as string[] | undefined)?.includes(String(p.draftCandidateId))) throw new KernelFault("invalid_record");
    if (p.target !== undefined) { const t=kernelRecord(p.target,["artifactId","revisionId"]);kernelId(t.artifactId,"rart_");kernelId(t.revisionId,"rrev_"); }
  }
  if (v.results !== undefined) {
    const p = kernelRecord(v.results, ["kind", "draftCandidateId", "runId", "candidateId", "sourceRefs", "comparisonId", "updateBlockIds", "target"]);
    if (p.kind !== "results_draft" || !(v.derivedFromCandidateIds as string[] | undefined)?.includes(String(p.draftCandidateId))) throw new KernelFault("invalid_record");
    for (const field of ["draftCandidateId", "runId", "candidateId"]) kernelText(p[field], 160);
    if (!/^mat_[a-f0-9]{32}$/.test(String(p.draftCandidateId))) throw new KernelFault("invalid_record");
    if (!Array.isArray(p.sourceRefs) || p.sourceRefs.length < 1 || p.sourceRefs.length > 16) throw new KernelFault("invalid_record");
    const sourceRefs = p.sourceRefs.map(parseResultsSourceRef);
    if (new Set(sourceRefs.map((ref) => `${ref.runId}\0${ref.jobAttemptId}\0${ref.output.candidateId}`)).size !== sourceRefs.length) throw new KernelFault("invalid_record");
    if (p.comparisonId !== undefined) kernelSha(p.comparisonId);
    if (p.updateBlockIds !== undefined) {
      if (!Array.isArray(p.updateBlockIds) || p.updateBlockIds.length > 64 || new Set(p.updateBlockIds).size !== p.updateBlockIds.length) throw new KernelFault("invalid_record");
      p.updateBlockIds.forEach((id) => { kernelText(id, 160); });
    }
    if (p.target !== undefined) { const t=kernelRecord(p.target,["artifactId","revisionId"]);kernelId(t.artifactId,"rart_");kernelId(t.revisionId,"rrev_"); }
    normalizedResults = { ...p, sourceRefs } as unknown as ManagedMaterial["results"];
  }
  for (const key of ["original", "parsed", "index"]) {
    const b = kernelRecord(v[key], ["digest", "bytes"]);
    kernelSha(b.digest);
    kernelInteger(b.bytes, 0);
    if (b.bytes > 33554432) throw new KernelFault("invalid_record");
  }
  if (!Array.isArray(v.gaps) || v.gaps.length > 512)
    throw new KernelFault("invalid_record");
  v.gaps.forEach((g) => {
    kernelText(g, 512);
  });
  if (v.mode === "url" && (v.availability !== "metadata_only" || !v.sourceUrl))
    throw new KernelFault("invalid_record");
  return freezeKernel({ ...v, ...(normalizedResults ? { results: normalizedResults } : {}) } as unknown as ManagedMaterial);
}
export function parseMaterialSourceRef(input: unknown): MaterialSourceRef {
  const v = kernelRecord(input, [
    "schemaVersion",
    "projectId",
    "artifactId",
    "revisionId",
    "digest",
    "originalDigest",
    "fragmentId",
    "locator",
    "availability",
    "permissionVersion",
  ]);
  if (
    v.schemaVersion !== "1.0.0" ||
    !["parsed", "partial"].includes(String(v.availability))
  )
    throw new KernelFault("invalid_record");
  kernelId(v.projectId, "rprj_");
  kernelId(v.artifactId, "rart_");
  kernelId(v.revisionId, "rrev_");
  kernelSha(v.digest);
  kernelSha(v.originalDigest);
  kernelText(v.fragmentId, 80);
  parseMaterialLocator(v.locator);
  kernelInteger(v.permissionVersion);
  return freezeKernel(v as unknown as MaterialSourceRef);
}
