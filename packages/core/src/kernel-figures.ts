import { createHash } from "node:crypto";
import {
  FIGURE_FONT_FAMILIES,
  FIGURE_FORMAT,
  FIGURE_LIMITS,
  FIGURE_RENDER_VERSION,
  agentFail,
  agentId,
  figurePreviewDigest,
  kernelBytesHash,
  kernelHash,
  kernelId,
  kernelRecord,
  kernelSha,
  kernelText,
  parseResearchArtifact,
  buildFigurePlotData,
  createFigureSpec,
  parseFigureDocument,
  parseFigureSettings,
  parseResultsSourceRef,
  renderFigureSvg,
  resultsSourceId,
  type FigureAssets,
  type FigureDocument,
  type FigurePlotData,
  type FigurePreviewResult,
  type FigureSettings,
  type ResultsSourceProjection,
  type ManagedMaterial,
  type ResearchArtifact,
} from "@sestina/research";
import type { StorageDatabase } from "@sestina/storage";
import {
  AgentFault,
  KernelFault,
  parseKernelReceipt,
  parseKernelReview,
  type KernelReceipt,
} from "@sestina/research";
import { KernelMaterials, type MaterialCandidate } from "./kernel-materials.js";
import { KernelResults, resolveResultsSource } from "./kernel-results.js";

const requestPrefix = "figure:draft:";
const figureIdPattern = /^rfig_[a-f0-9]{32}$/;
const id = (prefix: string, seed: unknown) => `${prefix}${kernelHash(seed).slice(0, 32)}`;

export interface FigureAdoption {
  readonly artifactKind: "figure";
  readonly figureId: string;
  readonly draftId: string;
  readonly artifactId: string;
  readonly revisionId: string;
  readonly receiptId: string;
  readonly reviewId: string;
  readonly revisionDigest: string;
}
export interface FigureSourceState {
  readonly sourceId: string;
  readonly status: "current" | "newer_available" | "unavailable";
  readonly newerSourceIds: readonly string[];
  readonly reason: string | null;
}
export interface FigureReadResult {
  readonly document: FigureDocument;
  readonly adoption: FigureAdoption | null;
  readonly sourceState: FigureSourceState;
}
export interface FigureSummary {
  readonly figureId: string;
  readonly title: string;
  readonly sourceId: string;
  readonly draftId: string;
  readonly version: number;
  readonly draftIds: readonly string[];
  readonly adoption: FigureAdoption | null;
  readonly pendingReview: { readonly reviewId: string; readonly draftId: string } | null;
  readonly available: boolean;
  readonly reason: string | null;
  readonly sourceState: FigureSourceState;
  readonly updatedAt: string;
}
export interface FigureAdoptedVersion {
  readonly figureId: string;
  readonly draftId: string;
  readonly artifactId: string;
  readonly revisionId: string;
  readonly currentRevisionId: string;
  readonly isCurrent: boolean;
  readonly title: string;
  readonly caption: string;
  readonly altText: string;
  readonly svgDigest: string;
  readonly svgBytes: number;
  readonly pngDigest: string;
  readonly pngBytes: number;
  readonly pngWidth: number;
  readonly pngHeight: number;
  readonly available: boolean;
  readonly status: "current" | "newer_available" | "unavailable";
  readonly reason: string | null;
}
interface FigureDraftRecord {
  readonly candidate: MaterialCandidate;
  readonly document: FigureDocument;
  readonly status: string;
}
interface FigureTarget { readonly artifactId: string; readonly revisionId: string }

function errorCode(error: unknown): string {
  if (error && typeof error === "object" && "code" in error && typeof error.code === "string") return error.code;
  return error instanceof Error ? error.name : "figure_unavailable";
}
function unique(items: readonly string[]) { return [...new Set(items)]; }

export async function renderFigureAssets(plotData: FigurePlotData): Promise<FigureAssets> {
  let renderer: typeof import("@napi-rs/canvas");
  try { renderer = await import("@napi-rs/canvas"); }
  catch { throw new AgentFault("figure_renderer_unavailable"); }
  const { createCanvas, GlobalFonts, loadImage } = renderer;
  const fontFamily = FIGURE_FONT_FAMILIES.find((family) => GlobalFonts.has(family));
  if (!fontFamily) throw new AgentFault("figure_font_unavailable");
  const svgText = renderFigureSvg(plotData, FIGURE_RENDER_VERSION, fontFamily), svgBytes = Buffer.from(svgText, "utf8");
  if (svgBytes.byteLength > FIGURE_LIMITS.svgBytes) agentFail("figure_asset_invalid");
  const layout = plotData.layout;
  const canvas = createCanvas(layout.width, layout.height);
  const image = await loadImage(svgBytes);
  const context = canvas.getContext("2d");
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, layout.width, layout.height);
  context.drawImage(image, 0, 0, layout.width, layout.height);
  const pngBytes = canvas.toBuffer("image/png");
  if (pngBytes.byteLength < 24 || pngBytes.byteLength > FIGURE_LIMITS.pngBytes || pngBytes.readUInt32BE(16) !== layout.width || pngBytes.readUInt32BE(20) !== layout.height) agentFail("figure_asset_invalid");
  return {
    renderVersion: FIGURE_RENDER_VERSION,
    fontFamily,
    svg: { mediaType: "image/svg+xml", encoding: "utf-8", text: svgText, bytes: svgBytes.byteLength, digest: kernelBytesHash(svgText) },
    png: { mediaType: "image/png", encoding: "base64", data: pngBytes.toString("base64"), bytes: pngBytes.byteLength, width: layout.width, height: layout.height, digest: createHash("sha256").update(pngBytes).digest("hex") },
  };
}

/** Immutable versioned descriptive figures with exact source and frozen SVG/PNG assets. */
export class KernelFigures {
  readonly materials: KernelMaterials;
  readonly results: KernelResults;
  constructor(readonly db: StorageDatabase, readonly projectId: string) {
    this.materials = new KernelMaterials(db, projectId);
    this.results = new KernelResults(db, projectId);
  }

  private rows(figureId?: string) {
    if (!this.db.get("SELECT name FROM sqlite_schema WHERE name='research_material_candidates'")) return [] as { candidate_id: string; request_id: string; status: string }[];
    const prefix = figureId ? `${requestPrefix}${figureId}:` : requestPrefix;
    return this.db.all<{ candidate_id: string; request_id: string; status: string }>(
      "SELECT candidate_id,request_id,status FROM research_material_candidates WHERE project_id=? AND request_id LIKE ? ORDER BY rowid",
      this.projectId, `${prefix}%`,
    );
  }

  private artifact(artifactId: string): ResearchArtifact | null {
    const row = this.db.get<{ data: string }>("SELECT data FROM research_artifacts WHERE project_id=? AND artifact_id=?", this.projectId, artifactId);
    if (!row) return null;
    let raw: unknown;
    try { raw = JSON.parse(row.data) as unknown; } catch { return agentFail("corrupt_state"); }
    const parsed = parseResearchArtifact(raw);
    if (!parsed.ok || parsed.value.id !== artifactId) return agentFail("corrupt_state");
    return parsed.value;
  }

  private figureArtifacts(): ResearchArtifact[] {
    const artifacts: ResearchArtifact[] = [];
    for (const row of this.db.all<{ data: string }>("SELECT data FROM research_artifacts WHERE project_id=? ORDER BY created_at,artifact_id", this.projectId)) {
      try {
        const parsed = parseResearchArtifact(JSON.parse(row.data) as unknown);
        if (parsed.ok && parsed.value.kind === "analysis" && parsed.value.revisions.some((revision) => revision.managedMaterial?.figure)) artifacts.push(parsed.value);
      } catch { /* one malformed artifact cannot hide other figures or Results sources */ }
    }
    return artifacts;
  }

  private parseCandidateDocument(candidate: MaterialCandidate): FigureDocument {
    const rawText = this.materials.blob(candidate.material.parsed.digest, candidate.material.parsed.bytes).toString("utf8");
    let raw: unknown;
    try { raw = JSON.parse(rawText) as unknown; } catch { return agentFail("corrupt_state"); }
    return parseFigureDocument(raw, this.projectId);
  }

  private draftRow(row: { candidate_id: string; request_id: string; status: string }): FigureDraftRecord {
    const candidate = this.materials.candidate(row.candidate_id), document = this.parseCandidateDocument(candidate), marker = candidate.material.figure,
      prefix = `${requestPrefix}${document.figureId}:`;
    if (!row.request_id.startsWith(prefix) || !/^[a-f0-9]{24}$/.test(row.request_id.slice(prefix.length)) || candidate.projectId !== this.projectId || marker?.figureId !== document.figureId || marker.draftId !== document.draftId) agentFail("figure_binding_changed");
    return { candidate, document, status: row.status };
  }

  private drafts(figureId?: string): FigureDraftRecord[] {
    const found: FigureDraftRecord[] = [];
    for (const row of this.rows(figureId)) {
      try {
        const record = this.draftRow(row);
        if (figureId && record.document.figureId !== figureId) continue;
        found.push(record);
      } catch (error) {
        // A corrupt record must not take the whole Results workspace down.
        // Exact reads remain fail-closed for the figure identified by its
        // reserved request key; unrelated figures are isolated here.
        const match = /^figure:draft:(rfig_[a-f0-9]{32}):[a-f0-9]{24}$/.exec(row.request_id);
        if (figureId && match?.[1] === figureId) throw error;
      }
    }
    return found;
  }

  private draft(input: { figureId: string; draftId?: string }) {
    if (!figureIdPattern.test(input.figureId)) agentFail("invalid_record");
    if (input.draftId !== undefined) agentId(input.draftId);
    const drafts = this.drafts(input.figureId), record = input.draftId
      ? drafts.find((item) => item.document.draftId === input.draftId)
      : drafts.at(-1);
    if (!record) agentFail("relation_mismatch");
    return { record, drafts };
  }

  private adoptionForRevision(artifact: ReturnType<KernelMaterials["list"]>["artifacts"][number], revision: (typeof artifact.revisions)[number]): FigureAdoption | null {
    const marker = revision.managedMaterial?.figure;
    if (artifact.kind !== "analysis" || !marker) return null;
    const receiptRows = this.db.all<{ data: string }>("SELECT data FROM research_transition_receipts WHERE project_id=?", this.projectId);
    for (const row of receiptRows) {
      let receipt: KernelReceipt;
      try { receipt = parseKernelReceipt(JSON.parse(row.data)); } catch { continue; }
      if (receipt.projectId !== this.projectId || !receipt.reviewId || !["register_material", "append_revision"].includes(receipt.effectKind) ||
        !receipt.resultingObjects.some((object) => object.kind === "artifact" && object.id === artifact.id) ||
        !receipt.resultingObjects.some((object) => object.kind === "revision" && object.id === revision.id)) continue;
      const reviewRow = this.db.get<{ data: string }>("SELECT data FROM research_reviews WHERE project_id=? AND review_id=?", this.projectId, receipt.reviewId);
      if (!reviewRow) continue;
      let review;
      try { review = parseKernelReview(JSON.parse(reviewRow.data)); } catch { continue; }
      if (review.status !== "committed" || review.terminalOutcome?.receiptId !== receipt.id) continue;
      if ((receipt.effectKind === "register_material" && marker.target) ||
        (receipt.effectKind === "append_revision" && (marker.target?.artifactId !== artifact.id || marker.target.revisionId !== revision.parentRevisionId))) continue;
      return { artifactKind: "figure", figureId: marker.figureId, draftId: marker.draftId, artifactId: artifact.id, revisionId: revision.id, receiptId: receipt.id, reviewId: receipt.reviewId, revisionDigest: revision.managedMaterial.parsed.digest };
    }
    return null;
  }

  private adoptionForDraft(figureId: string, draftId: string): FigureAdoption | null {
    for (const artifact of this.figureArtifacts()) for (const revision of artifact.revisions) {
      const marker = revision.managedMaterial?.figure;
      if (marker?.figureId !== figureId || marker.draftId !== draftId) continue;
      const adoption = this.adoptionForRevision(artifact, revision);
      if (adoption) return adoption;
    }
    return null;
  }

  private sourceProjection(sourceId: string): ResultsSourceProjection | null {
    return this.results.sources({}).sources.find((source) => source.sourceId === sourceId) ?? null;
  }

  private verifySource(projection: ResultsSourceProjection, ref = projection.ref): ResultsSourceProjection {
    const actual = resolveResultsSource(this.results.runs, ref);
    if (actual.sourceId !== projection.sourceId || resultsSourceId(ref) !== projection.sourceId || kernelHash(actual) !== kernelHash(projection)) agentFail("source_changed");
    return actual;
  }

  private sourceState(projection: ResultsSourceProjection): FigureSourceState {
    this.verifySource(projection, projection.ref);
    const currentSources = this.results.sources({}).sources, selectedInput = projection.ref.input,
      inputArtifact = this.artifact(selectedInput.artifactId),
      revisionOrder = new Map((inputArtifact?.revisions ?? []).map((revision, index) => [revision.id, index])),
      selectedRevisionOrder = revisionOrder.get(selectedInput.revisionId) ?? -1,
      selectedRun = this.results.runs.read(projection.ref.runId),
      selectedRunRow = this.db.get<{ rowid: number }>("SELECT rowid FROM research_agent_runs WHERE project_id=? AND run_id=?", this.projectId, projection.ref.runId),
      selectedAttempts = this.results.runs.repository.records(projection.ref.runId, "attempt").map((attempt) => attempt.id),
      selectedAttemptOrder = selectedAttempts.indexOf(projection.ref.jobAttemptId),
      newerSourceIds = currentSources.filter((source) => {
        if (source.sourceId === projection.sourceId || source.ref.input.artifactId !== selectedInput.artifactId) return false;
        const candidateRevisionOrder = revisionOrder.get(source.ref.input.revisionId) ?? -1;
        if (candidateRevisionOrder > selectedRevisionOrder) return true;
        if (candidateRevisionOrder !== selectedRevisionOrder || source.ref.input.revisionId !== selectedInput.revisionId) return false;
        if (source.ref.runId !== projection.ref.runId) {
          const candidateRun = this.results.runs.read(source.ref.runId), candidateRunRow = this.db.get<{ rowid: number }>("SELECT rowid FROM research_agent_runs WHERE project_id=? AND run_id=?", this.projectId, source.ref.runId);
          return candidateRunRow && selectedRunRow && candidateRunRow.rowid !== selectedRunRow.rowid
            ? candidateRunRow.rowid > selectedRunRow.rowid
            : Date.parse(candidateRun.createdAt) > Date.parse(selectedRun.createdAt);
        }
        const candidateAttemptOrder = selectedAttempts.indexOf(source.ref.jobAttemptId);
        return candidateAttemptOrder > selectedAttemptOrder;
      }).map((source) => source.sourceId);
    return { sourceId: projection.sourceId, status: newerSourceIds.length ? "newer_available" : "current", newerSourceIds, reason: null };
  }

  preview(input: unknown): Promise<FigurePreviewResult> {
    return this.previewInternal(input);
  }
  private async previewInternal(input: unknown): Promise<FigurePreviewResult> {
    const v = kernelRecord(input, ["sourceId", "settings"]), settings = parseFigureSettings(v.settings);
    kernelSha(v.sourceId);
    if (settings.sourceId !== v.sourceId) agentFail("relation_mismatch");
    const source = this.sourceProjection(v.sourceId);
    if (!source) {
      const issue = { code: "source_unavailable", message: "The verified Results projection is unavailable or has been forgotten." };
      return { status: "unsupported", previewHash: kernelHash({ sourceId: v.sourceId, settings, issue }), spec: null, plotData: null, assets: null, issues: [issue] };
    }
    let spec;
    let plotData;
    try {
      this.verifySource(source);
      spec = createFigureSpec(source, settings);
    } catch (error) {
      const code = errorCode(error);
      if (code !== "unsupported_schema") throw error;
      const issue = { code, message: "This verified Results source does not provide the selected descriptive metric." };
      return { status: "unsupported", previewHash: kernelHash({ sourceId: source.sourceId, settings, issue }), spec: null, plotData: null, assets: null, issues: [issue] };
    }
    try {
      plotData = buildFigurePlotData(source, settings);
    } catch (error) {
      const code = errorCode(error);
      if (code !== "invalid_record") throw error;
      const issue = { code: "figure_geometry_unrepresentable", message: "The selected values or labels cannot be represented within the documented figure layout limits." };
      return { status: "unsupported", previewHash: kernelHash({ sourceId: source.sourceId, settings, issue }), spec, plotData: null, assets: null, issues: [issue] };
    }
    try {
      const assets = await renderFigureAssets(plotData), previewHash = figurePreviewDigest(spec, plotData, assets.renderVersion, { svg: assets.svg.digest, png: assets.png.digest });
      return { status: "ready", previewHash, spec, plotData, assets, issues: [] };
    } catch (error) {
      const code = errorCode(error), issueCode = code === "figure_font_unavailable" || code === "figure_renderer_unavailable" ? code : "figure_render_failed",
        message = code === "figure_font_unavailable"
          ? "No supported local CJK font is available for a readable frozen PNG."
          : code === "figure_renderer_unavailable"
            ? "The local figure renderer could not be loaded."
            : "The figure renderer could not produce a complete SVG and PNG asset.",
        issue = { code: issueCode, message };
      return { status: "render_failed", previewHash: kernelHash({ spec, plotDataDigest: plotData.plotDataDigest, renderer: FIGURE_RENDER_VERSION, issue }), spec, plotData, assets: null, issues: [issue] };
    }
  }

  async save(input: unknown) {
    const v = kernelRecord(input, ["requestId", "figureId", "baseDraftId", "previewHash", "settings"]);
    agentId(v.requestId); kernelSha(v.previewHash);
    if (v.figureId !== undefined && (typeof v.figureId !== "string" || !figureIdPattern.test(v.figureId))) agentFail("invalid_record");
    if (v.baseDraftId !== undefined) agentId(v.baseDraftId);
    const settings: FigureSettings = parseFigureSettings(v.settings);
    if (v.figureId === undefined && v.baseDraftId !== undefined) agentFail("invalid_record");
    const figureId = v.figureId ?? id("rfig_", { projectId: this.projectId, requestId: v.requestId });
    const materialRequestId = `${requestPrefix}${figureId}:${kernelHash(v.requestId).slice(0, 24)}`,
      prior = this.materials.byRequest(materialRequestId);
    if (prior) {
      const existing = this.parseCandidateDocument(prior);
      const expectedSpec = createFigureSpec(existing.spec.source.projection, settings);
      if (existing.figureId !== figureId || existing.parentDraftId !== (v.baseDraftId ?? null) || existing.previewHash !== v.previewHash || kernelHash(expectedSpec) !== kernelHash(existing.spec)) agentFail("idempotency_conflict");
      this.validateMaterial(prior.material, { allowSuperseded: true });
      return { ...this.read({ figureId, draftId: existing.draftId }), candidate: prior };
    }
    let base: FigureDraftRecord | null = null, target: FigureTarget | null = null;
    if (v.baseDraftId !== undefined) {
      const resolved = this.draft({ figureId, draftId: v.baseDraftId });
      base = resolved.record;
      if (resolved.drafts.at(-1)?.document.draftId !== base.document.draftId) agentFail("stale_object");
      target = this.targetFor(base.document);
      if (target) {
        const active = this.artifact(target.artifactId);
        if (active?.activeRevisionId !== target.revisionId) agentFail("stale_object");
      }
    } else if (this.drafts(figureId).length) agentFail("stale_object");
    const preview = await this.preview({ sourceId: settings.sourceId, settings });
    if (preview.status !== "ready" || !preview.spec || !preview.plotData || !preview.assets) agentFail(preview.status === "unsupported" ? "unsupported_schema" : "figure_render_failed");
    if (preview.previewHash !== v.previewHash) agentFail("source_changed");
    const document: FigureDocument = parseFigureDocument({
      format: FIGURE_FORMAT, schemaVersion: "1.0.0", projectId: this.projectId, figureId,
      draftId: id("fd_", { projectId: this.projectId, figureId, baseDraftId: base?.document.draftId ?? null, requestId: v.requestId, previewHash: preview.previewHash }),
      parentDraftId: base?.document.draftId ?? null, version: (base?.document.version ?? 0) + 1,
      spec: preview.spec, plotData: preview.plotData, assets: preview.assets, previewHash: preview.previewHash,
    }, this.projectId);
    const text = JSON.stringify(document), bytes = Buffer.from(text, "utf8");
    if (bytes.byteLength > FIGURE_LIMITS.documentBytes || bytes.byteLength > 2_097_152) agentFail("figure_asset_invalid");
    const sourceMaterial = this.materials.read({ artifactId: document.spec.source.ref.input.artifactId, revisionId: document.spec.source.ref.input.revisionId });
    const ancestors = unique([...(base ? [base.candidate.id] : []), sourceMaterial.material.candidateId]);
    const marker: NonNullable<ManagedMaterial["figure"]> = {
      kind: document.spec.kind === "welch-mean-difference-ci" ? "welch_mean_difference_ci" : document.spec.kind === "ols-coefficient-ci" ? "ols_coefficient_ci" : "descriptive_summary_point", figureId, draftId: document.draftId,
      documentDigest: kernelHash(document), specDigest: kernelHash(document.spec), plotDataDigest: document.plotData.plotDataDigest,
      sourceRefs: [document.spec.source.ref], ...(target ? { target } : {}),
    };
    const candidate = await this.materials.intake({ requestId: materialRequestId, name: "Figure draft.json", mode: "text", text, derivedFromCandidateIds: ancestors }, undefined, undefined, undefined, undefined, undefined, undefined, marker);
    return { ...this.read({ figureId, draftId: document.draftId }), candidate };
  }

  private targetFor(document: FigureDocument): FigureTarget | null {
    const history = this.drafts(document.figureId), byDraft = new Map(history.map((item) => [item.document.draftId, item.document]));
    let cursor: FigureDocument | undefined = document;
    const visited = new Set<string>();
    while (cursor) {
      if (visited.has(cursor.draftId) || visited.size > 128) agentFail("corrupt_state");
      visited.add(cursor.draftId);
      const adoption = this.adoptionForDraft(cursor.figureId, cursor.draftId);
      if (adoption) return { artifactId: adoption.artifactId, revisionId: adoption.revisionId };
      cursor = cursor.parentDraftId ? byDraft.get(cursor.parentDraftId) : undefined;
    }
    return null;
  }

  read(input: unknown): FigureReadResult {
    const v = kernelRecord(input, ["figureId", "draftId", "artifactId", "revisionId"]);
    if (v.artifactId !== undefined || v.revisionId !== undefined) {
      if (v.figureId !== undefined || v.draftId !== undefined) agentFail("invalid_record");
      return this.readAdopted({ artifactId: v.artifactId, revisionId: v.revisionId });
    }
    if (typeof v.figureId !== "string") agentFail("invalid_record");
    const { record } = this.draft({ figureId: v.figureId, ...(v.draftId === undefined ? {} : { draftId: v.draftId as string }) });
    this.validateMaterial(record.candidate.material, { allowSuperseded: true });
    return { document: record.document, adoption: this.adoptionForDraft(record.document.figureId, record.document.draftId), sourceState: this.sourceState(record.document.spec.source.projection) };
  }

  private adoptionForExact(artifactId: string, revisionId: string) {
    kernelId(artifactId, "rart_"); kernelId(revisionId, "rrev_");
    const artifact = this.artifact(artifactId), revision = artifact?.revisions.find((item) => item.id === revisionId);
    if (!artifact || !revision) agentFail("relation_mismatch");
    const adoption = this.adoptionForRevision(artifact, revision);
    if (!adoption) agentFail("authority_required");
    return { artifact, revision, adoption };
  }

  readAdopted(input: unknown): FigureReadResult {
    const v = kernelRecord(input, ["artifactId", "revisionId"]), { artifact, revision, adoption } = this.adoptionForExact(String(v.artifactId), String(v.revisionId));
    if (artifact.kind !== "analysis" || !revision.managedMaterial?.figure) agentFail("relation_mismatch");
    const candidate = this.materials.candidate(revision.managedMaterial.candidateId), document = this.parseCandidateDocument(candidate);
    this.validateMaterial(revision.managedMaterial);
    if (document.figureId !== adoption.figureId || document.draftId !== adoption.draftId || kernelHash(document) !== revision.managedMaterial.figure.documentDigest) agentFail("figure_binding_changed");
    return { document, adoption, sourceState: this.sourceState(document.spec.source.projection) };
  }

  private pendingFor(figureId: string, draftId: string) {
    for (const row of this.db.all<{ data: string }>("SELECT data FROM research_reviews WHERE project_id=?", this.projectId)) try {
      const review = parseKernelReview(JSON.parse(row.data)), suggestion = JSON.parse(review.suggestion) as Record<string, unknown>;
      if (suggestion.kind === "figure_adoption" && suggestion.figureId === figureId && suggestion.draftId === draftId && review.status !== "committed" && review.status !== "disposed") return { reviewId: review.id, draftId };
    } catch { /* unrelated reviews are not figure drafts */ }
    return null;
  }

  listAdopted() {
    const versions: FigureAdoptedVersion[] = [];
    for (const artifact of this.figureArtifacts()) for (const revision of artifact.revisions) {
      const marker = revision.managedMaterial?.figure, adoption = this.adoptionForRevision(artifact, revision);
      if (!marker || !adoption || artifact.kind !== "analysis") continue;
      const currentRevisionId = artifact.activeRevisionId ?? revision.id;
      let document: FigureDocument | null = null, state: FigureSourceState | null = null, reason: string | null = null;
      try { const read = this.readAdopted({ artifactId: artifact.id, revisionId: revision.id }); document = read.document; state = read.sourceState; }
      catch (error) { reason = errorCode(error); }
      const available = document !== null && state !== null;
      versions.push({
        figureId: marker.figureId, draftId: marker.draftId, artifactId: artifact.id, revisionId: revision.id,
        currentRevisionId, isCurrent: currentRevisionId === revision.id,
        title: document?.spec.title ?? "Unavailable figure", caption: document?.spec.caption ?? "", altText: document?.spec.altText ?? "",
        svgDigest: document?.assets.svg.digest ?? "", svgBytes: document?.assets.svg.bytes ?? 0,
        pngDigest: document?.assets.png.digest ?? "", pngBytes: document?.assets.png.bytes ?? 0,
        pngWidth: document?.assets.png.width ?? 0, pngHeight: document?.assets.png.height ?? 0,
        available, status: state?.status ?? "unavailable", reason,
      });
    }
    return { versions };
  }

  list() {
    const byFigure = new Map<string, FigureDraftRecord[]>(), unavailable = new Map<string, { reason: string; candidateId: string }>();
    for (const row of this.rows()) {
      let record: FigureDraftRecord;
      try { record = this.draftRow(row); }
      catch (error) {
        const figureId = row.request_id.split(":")[2];
        if (figureId && figureIdPattern.test(figureId)) unavailable.set(figureId, { reason: errorCode(error), candidateId: row.candidate_id });
        continue;
      }
      const records = byFigure.get(record.document.figureId) ?? [];
      records.push(record); byFigure.set(record.document.figureId, records);
    }
    const ids = new Set([...byFigure.keys(), ...unavailable.keys()]);
    const figures: FigureSummary[] = [...ids].map((figureId) => {
      const records = byFigure.get(figureId) ?? [], current = records.at(-1), broken = unavailable.get(figureId);
      if (!current) {
        const reason = broken?.reason ?? "figure_unavailable";
        return { figureId, title: "Unavailable figure", sourceId: "", draftId: "", version: 0, draftIds: [], adoption: null, pendingReview: null, available: false, reason, sourceState: { sourceId: "", status: "unavailable", newerSourceIds: [], reason }, updatedAt: "" };
      }
      const adoption = this.adoptionForDraft(figureId, current.document.draftId);
      let sourceState: FigureSourceState;
      try { sourceState = this.sourceState(current.document.spec.source.projection); }
      catch (error) { sourceState = { sourceId: current.document.spec.sourceId, status: "unavailable", newerSourceIds: [], reason: errorCode(error) }; }
      const available = !broken && sourceState.status !== "unavailable", reason = broken?.reason ?? sourceState.reason;
      if (broken) sourceState = { sourceId: current.document.spec.sourceId, status: "unavailable", newerSourceIds: [], reason: broken.reason };
      return { figureId, title: current.document.spec.title, sourceId: current.document.spec.sourceId, draftId: current.document.draftId, version: current.document.version, draftIds: [...records.map((item) => item.document.draftId), ...(broken ? [`unavailable:${broken.candidateId}`] : [])], adoption, pendingReview: this.pendingFor(figureId, current.document.draftId), available, reason, sourceState, updatedAt: current.candidate.createdAt };
    });
    return { figures, adopted: this.listAdopted().versions };
  }

  prepare(input: unknown) {
    const v = kernelRecord(input, ["figureId", "draftId", "reason"]);
    if (typeof v.figureId !== "string") agentFail("invalid_record");
    agentId(v.draftId); kernelText(v.reason, 4096);
    const { record, drafts } = this.draft({ figureId: v.figureId, draftId: v.draftId });
    if (drafts.at(-1)?.document.draftId !== record.document.draftId) agentFail("stale_object");
    this.validateMaterial(record.candidate.material);
    const target = this.targetFor(record.document);
    if (target) {
      const artifact = this.artifact(target.artifactId);
      if (artifact?.kind !== "analysis" || artifact.activeRevisionId !== target.revisionId || artifact.tombstone) agentFail("stale_object");
    }
    const marker = record.candidate.material.figure ?? agentFail("figure_binding_changed");
    if (kernelHash(marker.target ?? null) !== kernelHash(target)) agentFail("figure_binding_changed");
    const derivedFromCandidateIds = record.candidate.material.derivedFromCandidateIds ?? [];
    return { document: record.document, candidate: record.candidate, target, marker, derivedFromCandidateIds };
  }

  validateMaterial(material: ManagedMaterial, options: { readonly allowSuperseded?: boolean } = {}) {
    try {
      this.validateMaterialRecord(material, options);
    } catch (error) {
      // Canonical Review commits retain KernelFault codes in the transaction
      // boundary. Translate domain validation failures here so stale or
      // corrupted figure material cannot be flattened into storage_unavailable.
      if (!(error instanceof AgentFault)) throw error;
      if (["stale_object", "stale_revision", "source_changed", "result_unproven"].includes(error.code)) throw new KernelFault("stale_object");
      if (["corrupt_state", "figure_asset_invalid"].includes(error.code)) throw new KernelFault("corrupt_state");
      if (error.code === "invalid_record") throw new KernelFault("invalid_record");
      if (error.code === "authority_required") throw new KernelFault("authority_required");
      throw new KernelFault("relation_mismatch");
    }
  }

  private validateMaterialRecord(material: ManagedMaterial, options: { readonly allowSuperseded?: boolean }) {
    const marker = material.figure;
    if (!marker) return;
    if (material.name !== "Figure draft.json" || material.mode !== "text" || !figureIdPattern.test(marker.figureId)) agentFail("figure_binding_changed");
    const row = this.db.get<{ status: string }>("SELECT status FROM research_material_candidates WHERE project_id=? AND candidate_id=?", this.projectId, material.candidateId);
    if (!row) agentFail("figure_binding_changed");
    const resolved = this.draft({ figureId: marker.figureId, draftId: marker.draftId }), record = resolved.record;
    if (row.status === "pending" && !options.allowSuperseded && resolved.drafts.at(-1)?.document.draftId !== marker.draftId) agentFail("stale_object");
    const document = this.parseCandidateDocument({ id: material.candidateId, projectId: this.projectId, material, createdAt: record.candidate.createdAt });
    if (marker.kind !== (document.spec.kind === "welch-mean-difference-ci" ? "welch_mean_difference_ci" : document.spec.kind === "ols-coefficient-ci" ? "ols_coefficient_ci" : "descriptive_summary_point") || document.draftId !== marker.draftId || kernelHash(document) !== marker.documentDigest || kernelHash(document.spec) !== marker.specDigest || document.plotData.plotDataDigest !== marker.plotDataDigest || kernelHash(marker.sourceRefs) !== kernelHash([document.spec.source.ref])) agentFail("figure_binding_changed");
    const actual = resolveResultsSource(this.results.runs, parseResultsSourceRef(marker.sourceRefs[0]));
    if (actual.sourceId !== document.spec.sourceId || kernelHash(actual) !== kernelHash(document.spec.source.projection) || kernelHash(actual) !== document.spec.source.projectionDigest) agentFail("source_changed");
    const input = this.materials.read({ artifactId: actual.ref.input.artifactId, revisionId: actual.ref.input.revisionId });
    if (!(material.derivedFromCandidateIds ?? []).includes(input.material.candidateId)) agentFail("figure_binding_changed");
    if (document.parentDraftId && !(material.derivedFromCandidateIds ?? []).some((candidateId) => {
      try { return this.parseCandidateDocument(this.materials.candidate(candidateId)).draftId === document.parentDraftId; } catch { return false; }
    })) agentFail("figure_binding_changed");
    if (marker.target) {
      const target = this.artifact(marker.target.artifactId), revision = target?.revisions.find((item) => item.id === marker.target?.revisionId);
      if (target?.kind !== "analysis" || !revision || revision.managedMaterial?.figure?.figureId !== marker.figureId) agentFail("relation_mismatch");
      if (row.status === "pending" && !options.allowSuperseded && (target.activeRevisionId !== marker.target.revisionId || target.tombstone)) agentFail("stale_object");
    }
  }
}
