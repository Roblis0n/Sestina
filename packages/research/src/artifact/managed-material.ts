import {
  KernelFault,
  kernelRecord,
  kernelText,
  kernelSha,
  kernelHash,
  kernelInteger,
  kernelId,
  freezeKernel,
} from "../kernel/records.js";
import { parseResultsSourceRef, type ResultsSourceRef } from "../kernel/results.js";
import { parseAnalysisTableJoinProvenance, type AnalysisTableJoinProvenance } from "../analysis-table-join-provenance.js";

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
export interface ManagedOpinionRevisionBinding {
  readonly id: string;
  readonly itemIds: readonly string[];
  readonly artifactId: string;
  readonly baseRevisionId: string;
  readonly newRevisionId: string;
  readonly receiptId: string;
  readonly editIds: readonly string[];
  readonly afterRefs: readonly MaterialSourceRef[];
  readonly structuredTargets?: readonly ManagedOpinionStructuredTarget[];
}
export interface ManagedOpinionStructuredTarget {
  readonly editId: string;
  readonly itemIds: readonly string[];
  readonly manuscriptId: string;
  readonly sectionId: string;
  readonly blockId: string;
  readonly field: "text" | "figureCaption" | "figureAuthorExplanation" | "tableCell";
  readonly cell?: { readonly row: number; readonly column: number };
  readonly start: number;
  readonly end: number;
  readonly afterStart: number;
  readonly afterEnd: number;
  readonly before: string;
  readonly after: string;
  readonly baseBlockDigest: string;
  readonly afterBlockDigest: string;
}
export interface ManagedOpinionProvenance {
  readonly kind: "matrix" | "replies" | "revision";
  readonly roundCandidateId: string;
  readonly draftCandidateId: string;
  readonly roundId: string;
  readonly itemIds: readonly string[];
  readonly sourceRefs: readonly MaterialSourceRef[];
  readonly resultRefs: readonly ResultsSourceRef[];
  readonly contentDigest: string;
  readonly target?: { readonly artifactId: string; readonly revisionId: string };
  readonly matrix?: { readonly artifactId: string; readonly revisionId: string; readonly receiptId: string };
  readonly revisionBindings?: readonly ManagedOpinionRevisionBinding[];
  /** Exact structured manuscript draft submitted through its own Review path. */
  readonly structuredDraft?: { readonly manuscriptId: string; readonly draftId: string; readonly revisionDraftCandidateId: string; readonly baseDraftId: string; readonly baseReceiptId: string; readonly documentDigest: string };
  readonly structuredTargets?: readonly ManagedOpinionStructuredTarget[];
}
export interface ManagedMaterial {
  readonly schemaVersion: "1.0.0";
  readonly candidateId: string;
  readonly name: string;
  readonly mode: "copy" | "text" | "url";
  readonly sourceUrl?: string;
  /** Candidate ancestry for derived exchanges; absent on historical standalone materials. */
  readonly derivedFromCandidateIds?: readonly string[];
  /** Exact managed CSV versions, rule and record correspondence for a local left join. */
  readonly tableJoin?: AnalysisTableJoinProvenance;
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
  /** An author-created matrix has its own provenance; it is never a model Run. */
  readonly authorMatrix?: {
    readonly kind: "evidence_matrix";
    readonly sourceType: "local_author";
    readonly draftCandidateId: string;
    readonly matrixId: string;
    readonly preparationId: string;
    readonly preparationRevision: number;
    readonly preparationDigest: string;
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
  /** Opinion matrix/reply/revision lineage kept with the adopted material. */
  readonly opinions?: ManagedOpinionProvenance;
  /** Exact generated assets and verified Results provenance; only the figure Kernel writes this marker. */
  readonly figure?: {
    readonly kind: "descriptive_summary_point" | "welch_mean_difference_ci" | "ols_coefficient_ci" | "group_mean_comparison";
    readonly figureId: string;
    readonly draftId: string;
    readonly documentDigest: string;
    readonly specDigest: string;
    readonly plotDataDigest: string;
    readonly sourceRefs: readonly ResultsSourceRef[];
    readonly target?: { readonly artifactId: string; readonly revisionId: string };
  };
  /** Frozen manuscript draft identity attached only by the manuscript Kernel. */
  readonly manuscript?: {
    readonly kind: "manuscript_draft";
    readonly manuscriptId: string;
    readonly draftId: string;
    readonly draftVersion: number;
    readonly documentDigest: string;
    readonly markdownDigest: string;
    readonly sourceRefs: readonly MaterialSourceRef[];
    readonly resultRefs: readonly ResultsSourceRef[];
    /** W06 reply/revision provenance selected for this manuscript; never body content. */
    readonly revisionEvidence?: readonly { readonly artifactId: string; readonly revisionId: string }[];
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
function parseManagedOpinionStructuredTargets(input: unknown): ManagedOpinionStructuredTarget[] | undefined {
  if (input === undefined) return undefined;
  if (!Array.isArray(input) || !input.length || input.length > 128) throw new KernelFault("invalid_record");
  return input.map((raw) => {
    const row = kernelRecord(raw, ["editId", "itemIds", "manuscriptId", "sectionId", "blockId", "field", "cell", "start", "end", "afterStart", "afterEnd", "before", "after", "baseBlockDigest", "afterBlockDigest"]);
    kernelText(row.editId, 128); kernelId(row.manuscriptId, "rman_"); kernelText(row.sectionId, 160); kernelText(row.blockId, 160);
    if (!["text", "figureCaption", "figureAuthorExplanation", "tableCell"].includes(String(row.field))) throw new KernelFault("invalid_record");
    if (!Array.isArray(row.itemIds) || !row.itemIds.length || row.itemIds.length > 128 || new Set(row.itemIds).size !== row.itemIds.length) throw new KernelFault("invalid_record");
    row.itemIds.forEach((id) => { kernelText(id, 128); });
    let cell: ManagedOpinionStructuredTarget["cell"];
    if (row.cell !== undefined) {
      const position = kernelRecord(row.cell, ["row", "column"]); kernelInteger(position.row); kernelInteger(position.column);
      cell = { row: position.row, column: position.column };
    }
    if ((row.field === "tableCell") !== Boolean(cell)) throw new KernelFault("invalid_record");
    for (const key of ["start", "end", "afterStart", "afterEnd"]) kernelInteger(row[key], 0);
    if ((row.end as number) <= (row.start as number) || (row.afterEnd as number) < (row.afterStart as number)) throw new KernelFault("invalid_record");
    kernelText(row.before, 2_097_152, true); kernelText(row.after, 2_097_152, true); kernelSha(row.baseBlockDigest); kernelSha(row.afterBlockDigest);
    return { editId: row.editId, itemIds: row.itemIds as string[], manuscriptId: row.manuscriptId,
      sectionId: row.sectionId, blockId: row.blockId, field: row.field as ManagedOpinionStructuredTarget["field"],
      ...(cell ? { cell } : {}), start: row.start as number, end: row.end as number, afterStart: row.afterStart as number, afterEnd: row.afterEnd as number,
      before: row.before, after: row.after,
      baseBlockDigest: row.baseBlockDigest, afterBlockDigest: row.afterBlockDigest };
  });
}
export function parseManagedMaterial(input: unknown): ManagedMaterial {
  const v = kernelRecord(input, [
    "schemaVersion",
    "candidateId",
    "name",
    "mode",
    "sourceUrl",
    "derivedFromCandidateIds",
    "tableJoin",
    "textRevision",
    "literature",
    "authorMatrix",
    "results",
    "opinions",
    "manuscript",
    "figure",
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
  const tableJoin = v.tableJoin === undefined ? undefined : parseAnalysisTableJoinProvenance(
    v.tableJoin, v.derivedFromCandidateIds as string[] | undefined,
  );
  if (tableJoin && (v.mode !== "text" || v.parser !== "csv-parse/6.1.0+sestina/1" ||
      (v.availability !== "parsed" && v.availability !== "partial") || !/\.csv$/iu.test(v.name) ||
      ["textRevision", "literature", "authorMatrix", "results", "opinions", "manuscript", "figure"].some(key => v[key] !== undefined)))
    throw new KernelFault("invalid_record");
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
  if (v.authorMatrix !== undefined) {
    const p = kernelRecord(v.authorMatrix, ["kind", "sourceType", "draftCandidateId", "matrixId", "preparationId", "preparationRevision", "preparationDigest", "target"]);
    if (p.kind !== "evidence_matrix" || p.sourceType !== "local_author" || v.literature !== undefined ||
      !/^mat_[a-f0-9]{32}$/.test(String(p.draftCandidateId)) ||
      !(v.derivedFromCandidateIds as string[] | undefined)?.includes(String(p.draftCandidateId))) throw new KernelFault("invalid_record");
    for (const field of ["matrixId", "preparationId"]) {
      kernelText(p[field], 160);
      if (!/^[a-zA-Z0-9_.:-]+$/.test(p[field])) throw new KernelFault("invalid_record");
    }
    kernelInteger(p.preparationRevision, 1); kernelSha(p.preparationDigest);
    if (p.target !== undefined) { const target = kernelRecord(p.target, ["artifactId", "revisionId"]); kernelId(target.artifactId, "rart_"); kernelId(target.revisionId, "rrev_"); }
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
  let normalizedOpinions: ManagedMaterial["opinions"];
  if (v.opinions !== undefined) {
    const p = kernelRecord(v.opinions, ["kind", "roundCandidateId", "draftCandidateId", "roundId", "itemIds", "sourceRefs", "resultRefs", "contentDigest", "target", "matrix", "revisionBindings", "structuredDraft", "structuredTargets"]);
    if (!["matrix", "replies", "revision"].includes(String(p.kind))) throw new KernelFault("invalid_record");
    for (const key of ["roundCandidateId", "draftCandidateId"]) {
      kernelText(p[key], 80);
      if (!/^mat_[a-f0-9]{32}$/.test(p[key]) || !(v.derivedFromCandidateIds as string[] | undefined)?.includes(p[key])) throw new KernelFault("invalid_record");
    }
    kernelText(p.roundId, 160);
    kernelSha(p.contentDigest);
    const itemIds = p.itemIds;
    if (!Array.isArray(itemIds) || itemIds.length > 128 || new Set(itemIds).size !== itemIds.length) throw new KernelFault("invalid_record");
    itemIds.forEach((id) => { kernelText(id, 128); });
    if (!Array.isArray(p.sourceRefs) || p.sourceRefs.length > 128 || !Array.isArray(p.resultRefs) || p.resultRefs.length > 16) throw new KernelFault("invalid_record");
    const sourceRefs = p.sourceRefs.map(parseMaterialSourceRef), resultRefs = p.resultRefs.map(parseResultsSourceRef);
    if (p.target !== undefined) { const target = kernelRecord(p.target, ["artifactId", "revisionId"]); kernelId(target.artifactId, "rart_"); kernelId(target.revisionId, "rrev_"); }
    let matrix: ManagedOpinionProvenance["matrix"];
    if (p.matrix !== undefined) { const ref = kernelRecord(p.matrix, ["artifactId", "revisionId", "receiptId"]); kernelId(ref.artifactId, "rart_"); kernelId(ref.revisionId, "rrev_"); kernelId(ref.receiptId, "rrcp_"); matrix = ref as unknown as ManagedOpinionProvenance["matrix"]; }
    let revisionBindings: ManagedOpinionRevisionBinding[] | undefined;
    if (p.revisionBindings !== undefined) {
      if (!Array.isArray(p.revisionBindings) || p.revisionBindings.length > 128) throw new KernelFault("invalid_record");
      revisionBindings = p.revisionBindings.map((raw) => {
        const binding = kernelRecord(raw, ["id", "itemIds", "artifactId", "baseRevisionId", "newRevisionId", "receiptId", "editIds", "afterRefs", "structuredTargets"]);
        kernelText(binding.id, 128); kernelId(binding.artifactId, "rart_"); kernelId(binding.baseRevisionId, "rrev_"); kernelId(binding.newRevisionId, "rrev_"); kernelId(binding.receiptId, "rrcp_");
        if (!Array.isArray(binding.itemIds) || !binding.itemIds.length || binding.itemIds.length > 128 || new Set(binding.itemIds).size !== binding.itemIds.length || !Array.isArray(binding.editIds) || binding.editIds.length > 128 || new Set(binding.editIds).size !== binding.editIds.length) throw new KernelFault("invalid_record");
        binding.itemIds.forEach((id) => { kernelText(id, 128); }); binding.editIds.forEach((id) => { kernelText(id, 128); });
        const afterRefs = binding.afterRefs === undefined ? [] : Array.isArray(binding.afterRefs) ? binding.afterRefs.map(parseMaterialSourceRef) : (() => { throw new KernelFault("invalid_record"); })();
        if (afterRefs.length > 128) throw new KernelFault("invalid_record");
        if (afterRefs.some((ref) => ref.artifactId !== binding.artifactId || ref.revisionId !== binding.newRevisionId)) throw new KernelFault("invalid_record");
        const structuredTargets = parseManagedOpinionStructuredTargets(binding.structuredTargets);
        return { ...binding, afterRefs, ...(structuredTargets ? { structuredTargets } : {}) } as unknown as ManagedOpinionRevisionBinding;
      });
    }
    const structuredDraft = p.structuredDraft === undefined ? undefined : (() => {
      const draft = kernelRecord(p.structuredDraft, ["manuscriptId", "draftId", "revisionDraftCandidateId", "baseDraftId", "baseReceiptId", "documentDigest"]);
      kernelId(draft.manuscriptId, "rman_"); kernelText(draft.draftId, 80); kernelText(draft.revisionDraftCandidateId, 80); kernelText(draft.baseDraftId, 80); kernelId(draft.baseReceiptId, "rrcp_");
      if (!/^md_[a-f0-9]{32}$/.test(draft.draftId) || !/^mat_[a-f0-9]{32}$/.test(draft.revisionDraftCandidateId) || !/^md_[a-f0-9]{32}$/.test(draft.baseDraftId)) throw new KernelFault("invalid_record");
      kernelSha(draft.documentDigest);
      return draft as unknown as NonNullable<ManagedOpinionProvenance["structuredDraft"]>;
    })();
    const structuredTargets = parseManagedOpinionStructuredTargets(p.structuredTargets);
    if ((p.kind === "replies") !== (matrix !== undefined) || (p.kind === "revision") !== (p.target !== undefined) || (p.kind === "replies" && revisionBindings === undefined)) throw new KernelFault("invalid_record");
    if ((structuredDraft !== undefined) !== (structuredTargets !== undefined) || (structuredDraft && p.kind !== "revision")) throw new KernelFault("invalid_record");
    normalizedOpinions = { ...p, itemIds: itemIds as string[], sourceRefs, resultRefs, ...(matrix ? { matrix } : {}), ...(revisionBindings ? { revisionBindings } : {}),
      ...(structuredDraft ? { structuredDraft } : {}), ...(structuredTargets ? { structuredTargets } : {}) } as unknown as ManagedMaterial["opinions"];
  }
  let normalizedManuscript: ManagedMaterial["manuscript"];
  let normalizedFigure: ManagedMaterial["figure"];
  if (v.figure !== undefined) {
    const p = kernelRecord(v.figure, ["kind", "figureId", "draftId", "documentDigest", "specDigest", "plotDataDigest", "sourceRefs", "target"]);
    if (p.kind !== "descriptive_summary_point" && p.kind !== "welch_mean_difference_ci" && p.kind !== "ols_coefficient_ci" && p.kind !== "group_mean_comparison") throw new KernelFault("invalid_record");
    kernelText(p.figureId, 160); kernelText(p.draftId, 160);
    for (const key of ["documentDigest", "specDigest", "plotDataDigest"]) kernelSha(p[key]);
    if (!Array.isArray(p.sourceRefs) || p.sourceRefs.length !== (p.kind === "group_mean_comparison" ? 2 : 1)) throw new KernelFault("invalid_record");
    const sourceRefs = p.sourceRefs.map(parseResultsSourceRef);
    if (new Set(sourceRefs.map(ref => kernelHash(ref))).size !== sourceRefs.length) throw new KernelFault("invalid_record");
    if (p.target !== undefined) { const target = kernelRecord(p.target, ["artifactId", "revisionId"]); kernelId(target.artifactId, "rart_"); kernelId(target.revisionId, "rrev_"); }
    normalizedFigure = { ...p, sourceRefs } as unknown as ManagedMaterial["figure"];
  }
  if (v.manuscript !== undefined) {
    const p = kernelRecord(v.manuscript, ["kind", "manuscriptId", "draftId", "draftVersion", "documentDigest", "markdownDigest", "sourceRefs", "resultRefs", "revisionEvidence", "target"]);
    if (p.kind !== "manuscript_draft") throw new KernelFault("invalid_record");
    kernelId(p.manuscriptId, "rman_"); kernelText(p.draftId, 160); kernelInteger(p.draftVersion, 1); kernelSha(p.documentDigest); kernelSha(p.markdownDigest);
    if (!Array.isArray(p.sourceRefs) || p.sourceRefs.length > 4096 || !Array.isArray(p.resultRefs) || p.resultRefs.length > 4096) throw new KernelFault("invalid_record");
    const sourceRefs = p.sourceRefs.map(parseMaterialSourceRef), resultRefs = p.resultRefs.map(parseResultsSourceRef);
    if (new Set(sourceRefs.map((ref) => `${ref.artifactId}:${ref.revisionId}:${ref.fragmentId}:${ref.locator.start}:${ref.locator.end}`)).size !== sourceRefs.length || new Set(resultRefs.map((ref) => kernelHash(ref))).size !== resultRefs.length) throw new KernelFault("invalid_record");
    const revisionEvidence = p.revisionEvidence === undefined ? undefined : (() => { if (!Array.isArray(p.revisionEvidence) || p.revisionEvidence.length > 128) throw new KernelFault("invalid_record"); const refs = p.revisionEvidence.map((raw) => { const ref = kernelRecord(raw, ["artifactId", "revisionId"]); kernelId(ref.artifactId, "rart_"); kernelId(ref.revisionId, "rrev_"); return { artifactId: ref.artifactId, revisionId: ref.revisionId }; }); if (new Set(refs.map((ref) => `${ref.artifactId}:${ref.revisionId}`)).size !== refs.length) throw new KernelFault("invalid_record"); return refs; })();
    let target: { artifactId: string; revisionId: string } | undefined;
    if (p.target !== undefined) { const t = kernelRecord(p.target, ["artifactId", "revisionId"]); kernelId(t.artifactId, "rart_"); kernelId(t.revisionId, "rrev_"); target = { artifactId: t.artifactId, revisionId: t.revisionId }; }
    normalizedManuscript = { kind: "manuscript_draft", manuscriptId: p.manuscriptId, draftId: p.draftId, draftVersion: p.draftVersion, documentDigest: p.documentDigest, markdownDigest: p.markdownDigest, sourceRefs, resultRefs, ...(revisionEvidence ? { revisionEvidence } : {}), ...(target ? { target } : {}) };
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
  return freezeKernel({ ...v, ...(tableJoin ? { tableJoin } : {}), ...(normalizedResults ? { results: normalizedResults } : {}), ...(normalizedOpinions ? { opinions: normalizedOpinions } : {}), ...(normalizedManuscript ? { manuscript: normalizedManuscript } : {}), ...(normalizedFigure ? { figure: normalizedFigure } : {}) } as unknown as ManagedMaterial);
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
