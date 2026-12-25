import {
  agentFail, agentId, kernelHash, kernelId, kernelRecord, kernelSha, kernelText, parseKernelReview,
  parseComparisonFigureSettings, parseResultsSourceRef, type ManuscriptEditRecord, type ResultsSourceRef,
} from "@sestina/research";
import { withReadSnapshot, type StorageDatabase } from "@sestina/storage";
import { comparisonSettings } from "./kernel-figures.js";
import { KernelManuscripts } from "./kernel-manuscripts.js";
import { withMaterialVerificationScope } from "./kernel-materials.js";
import { paperEvidence, paperFigureChanges } from "./kernel-paper-evidence.js";
import { correctionFigure, historicalMethodText, paperBlocks, paperDecisions, type PaperVersion } from "./kernel-paper-revision.js";
import { KernelResults } from "./kernel-results.js";

interface Base {
  manuscriptId: string;
  baseDraftId: string;
  afterRefs: ResultsSourceRef[];
}
interface Draft {
  stage: "results" | "figure" | "manuscript";
  target: PaperVersion;
  draftId: string;
  previewHash: string;
  reviewId?: string | null;
  runId?: string;
  candidateId?: string;
  comparisonId?: string;
  updateBlockIds?: string[];
  manuscriptId?: string;
  figureId?: string;
}
type Service = KernelManuscripts;
type Version = PaperVersion;
const version = ({ artifactId, revisionId }: Version) => ({ artifactId, revisionId });

function baseline(service: Service, base: Base) {
  const { manuscriptId, baseDraftId, afterRefs } = base;
  const original = service.read({ manuscriptId, draftId: baseDraftId });
  const manuscriptTarget = version(original.adoption ?? agentFail("authority_required"));
  const doc = original.manuscript;
  const target = doc.selection.results ?? agentFail("results_not_adopted");
  const results = new KernelResults(service.db, service.projectId);
  const provenance = service.materials.read(target).material.results ?? agentFail("results_not_adopted");
  const { runId, candidateId, draftCandidateId } = provenance;
  const prior = results.readDraft({ runId, candidateId, draftId: draftCandidateId }).document;
  const old = prior.comparison ?? agentFail("relation_mismatch");
  const before = [old.oldSource.ref, old.newSource.ref];
  const matches = doc.sections.flatMap(section => section.blocks).filter(block =>
    block.kind === "figure" && block.figureRef && kernelHash(block.resultRefs) === kernelHash(before));
  if (matches.length !== 1) agentFail("relation_mismatch");
  const figureBlock = matches[0] ?? agentFail("relation_mismatch");
  const figureTarget = figureBlock.figureRef ?? agentFail("relation_mismatch");
  const originalFigure = service.figures.readAdopted(figureTarget).document;
  const spec = originalFigure.spec;
  if (spec.kind !== "group-mean-comparison" || kernelHash([spec.sources.old.ref, spec.sources.new.ref]) !== kernelHash(before))
    agentFail("figure_binding_changed");
  const plan = results.correctionPreview(target, before, afterRefs);
  const hash = kernelHash({ base, manuscriptTarget, doc, target, figureTarget, before,
    originalFigure: originalFigure.previewHash, correction: plan.verified.correction.confirmationDigest, table: plan.preview.afterTable });
  return { service, base, original, manuscriptTarget, target, results, before, figureBlock, figureTarget, originalFigure, spec, plan, hash };
}
type Baseline = ReturnType<typeof baseline>;

function current(service: Service, target: Version) {
  const artifact = service.materials.registeredArtifact(target.artifactId);
  if (artifact.tombstone || !artifact.activeRevisionId) agentFail("source_missing");
  return artifact.activeRevisionId === target.revisionId ? null :
    { artifactId: target.artifactId, revisionId: artifact.activeRevisionId };
}

function adopted(ctx: Baseline) {
  const { service, base, target, figureTarget, results, originalFigure, plan } = ctx;
  const result = current(service, target);
  const figure = current(service, figureTarget);
  const { afterRefs } = base;
  let afterText = "";
  if (result) {
    const marker = service.materials.read(result).material.results ?? agentFail("relation_mismatch");
    const { document } = results.readDraft({ runId: marker.runId, candidateId: marker.candidateId, draftId: marker.draftCandidateId });
    if (marker.candidateId !== plan.marker.candidateId || marker.runId !== plan.marker.runId ||
        kernelHash(marker.target ?? null) !== kernelHash(target) || document.previousDraftId !== plan.marker.draftCandidateId ||
        !document.comparison?.tableJoin || kernelHash([document.comparison.oldSource.ref, document.comparison.newSource.ref]) !== kernelHash(afterRefs))
      agentFail("revision_baseline_changed");
    afterText = document.blocks.find(block => block.kind === "interpretation")?.text ?? agentFail("results_binding_changed");
  }
  const after = figure ? service.figures.readAdopted(figure).document : null;
  if (after && (after.figureId !== originalFigure.figureId || after.parentDraftId !== originalFigure.draftId ||
      after.spec.kind !== "group-mean-comparison" || kernelHash([after.spec.sources.old.ref, after.spec.sources.new.ref]) !== kernelHash(afterRefs)))
    agentFail("revision_baseline_changed");
  const caption = after ? [after.spec.caption, after.spec.altText].join("\n") : "";
  const blocks = paperBlocks(ctx.original.manuscript, ctx.figureBlock.id, ctx.before, plan.marker.sourceRefs, plan.preview.afterTable, caption);
  return { result, figure, after, afterText, blocks };
}

function resultsDraft(view: ReturnType<KernelResults["read"]>, target: Version): Draft {
  return { stage: "results", target, runId: view.runId, candidateId: view.candidateId,
    draftId: view.draftId ?? agentFail("stale_revision"), previewHash: view.previewHash,
    comparisonId: view.comparison?.comparisonId ?? agentFail("relation_mismatch"), updateBlockIds: view.updateBlockIds ?? [] };
}

function pending(service: Service, draft: Draft) {
  for (const row of service.db.all<{data: string}>(
    "SELECT data FROM research_reviews WHERE project_id=? AND status NOT IN ('committed','disposed')", service.projectId)) {
    const review = parseKernelReview(JSON.parse(row.data));
    let payload: unknown;
    try { payload = JSON.parse(review.suggestion); } catch { continue; }
    if (!payload || typeof payload !== "object" || !("kind" in payload)) continue;
    if ((draft.stage === "results" && payload.kind === "results_draft" && "draftCandidateId" in payload && payload.draftCandidateId === draft.draftId) ||
        (draft.stage === "figure" && payload.kind === "figure_adoption" && "draftId" in payload && payload.draftId === draft.draftId))
      return review.id;
  }
  return null;
}

function workspace(ctx: Baseline) {
  const { service, spec, originalFigure, manuscriptTarget, target, figureTarget, base, plan, results } = ctx;
  const { result, figure, after, afterText, blocks } = adopted(ctx);
  const drafts: Draft[] = [];
  if (!result) {
    const view = results.read({ runId: plan.doc.runId, candidateId: plan.doc.candidateId });
    if (view.draftId !== plan.marker.draftCandidateId && view.comparison && kernelHash(view.comparisonTarget ?? null) === kernelHash(target) &&
        kernelHash([view.comparison.oldSource.ref, view.comparison.newSource.ref]) === kernelHash(base.afterRefs)) {
      const draft = resultsDraft(view, target);
      drafts.push({ ...draft, reviewId: pending(service, draft) });
    }
  }
  if (!figure) {
    const { document } = service.figures.read({ figureId: originalFigure.figureId });
    if (document.parentDraftId === originalFigure.draftId && document.spec.kind === "group-mean-comparison" &&
        kernelHash([document.spec.sources.old.ref, document.spec.sources.new.ref]) === kernelHash(base.afterRefs)) {
      const draft: Draft = { stage: "figure", target: figureTarget, figureId: document.figureId, draftId: document.draftId, previewHash: document.previewHash };
      drafts.push({ ...draft, reviewId: pending(service, draft) });
    }
  }
  const latest = service.read({ manuscriptId: base.manuscriptId });
  let manuscript: (Version & { draftId: string }) | null = null;
  if (latest.manuscript.authorEdit?.correction && latest.manuscript.parentDraftId === base.baseDraftId &&
      kernelHash(correctionFigure(latest.manuscript).resultRefs) === kernelHash(base.afterRefs)) {
    const { draftId, manuscriptId } = latest.manuscript;
    if (latest.adoption) manuscript = { ...version(latest.adoption), draftId };
    else drafts.push({ stage: "manuscript", target: manuscriptTarget, manuscriptId, draftId, previewHash: latest.previewHash,
      reviewId: latest.pendingReview?.reviewId ?? null });
  }
  const { before, after: revised } = plan.verified;
  return { results: { ...plan.preview, adopted: result, afterText },
    figure: { target: figureTarget, adopted: figure, before: { title: spec.title, caption: spec.caption, altText: spec.altText },
      after: after ? { title: after.spec.title, caption: after.spec.caption, altText: after.spec.altText } : null,
      rows: paperFigureChanges(spec.groups, before.rows, revised.rows) },
    blocks, drafts, manuscript, evidence: paperEvidence(service.materials, base.afterRefs)
      .map(({ id, label, reason }) => ({ id, label, detail: reason })) };
}

function manuscriptPlan(ctx: Baseline, value: Record<string,unknown>) {
  const { service, base } = ctx;
  const { result: results, figure, blocks } = adopted(ctx);
  if (!results || !figure) agentFail("authority_required");
  const tableTitle = value.tableTitle;
  kernelText(tableTitle, 1024, true);
  const evidence = paperEvidence(service.materials, base.afterRefs);
  const decisions = paperDecisions(blocks, value.choices, evidence);
  const input = { results, figure, tableTitle, edits: decisions.edits.map(({ blockId, text }) => ({ blockId, text })) };
  const inputHash = kernelHash({ input, records: decisions.records, choices: decisions.choices });
  const sourceDigest = kernelHash({ results, figure, tableTitle, refs: base.afterRefs });
  const previewHash = kernelHash({ hash: ctx.hash, inputHash, sourceDigest });
  const operation: ManuscriptEditRecord = { schemaVersion: "1.0.0", baseDraftId: base.baseDraftId,
    baseRevisionId: ctx.manuscriptTarget.revisionId, inputHash, previewHash,
    correction: { choices: decisions.choices, sourceDigest }, edits: decisions.records };
  const summary = blocks.map(block => {
    const decision = decisions.choices.find(item => item.blockId === block.blockId);
    if (!decision) return "待作者复核 / Awaiting review · " + block.before;
    if (decision.action === "historical") return historicalMethodText(ctx.original.manuscript.language, block.before);
    const edit = input.edits.find(item => item.blockId === block.blockId);
    return block.action === "remove" ? "移除 / Remove · " + block.before :
      [block.kind === "table" ? tableTitle : block.title, edit?.text ?? block.proposed].join("\n");
  }).join("\n\n");
  return { input, operation, preview: { previewHash, ready: Boolean(tableTitle.trim()) && decisions.ready,
    summary, sentences: decisions.sentences } };
}

const keys = ["action", "manuscriptId", "baseDraftId", "afterRefs"];
const fields = { results: ["text"], figure: ["title", "caption", "altText"], manuscript: ["tableTitle", "choices"] };

export async function paperCorrection(db: StorageDatabase, projectId: string, input: unknown) {
  const value = kernelRecord(structuredClone(input), [...keys, "stage", ...Object.values(fields).flat(), "confirmed", "requestId", "previewHash"]);
  const { manuscriptId, baseDraftId, afterRefs, action, stage } = value;
  kernelId(manuscriptId, "rman_");
  agentId(baseDraftId);
  if (!Array.isArray(afterRefs) || afterRefs.length !== 2) agentFail("invalid_record");
  const base = { manuscriptId, baseDraftId, afterRefs: afterRefs.map(parseResultsSourceRef) };
  const service = new KernelManuscripts(db, projectId);
  const snapshot = <T>(read: () => T) => withReadSnapshot(db, () => withMaterialVerificationScope(db, projectId, read));
  if (action === "paper_workspace") {
    kernelRecord(value, keys);
    return snapshot(() => workspace(baseline(service, base)));
  }
  if ((action !== "paper_preview" && action !== "paper_save") ||
      (stage !== "results" && stage !== "figure" && stage !== "manuscript")) agentFail("invalid_record");
  kernelRecord(value, [...keys, "stage", ...fields[stage], ...(action === "paper_save" ? ["confirmed", "requestId", "previewHash"] : [])]);
  const ctx = snapshot(() => baseline(service, base));
  const guard = () => {
    if (current(service, ctx.plan.verified.correction.corrected)) agentFail("stale_revision");
    if (current(service, ctx.manuscriptTarget) || service.read({ manuscriptId }).manuscript.draftId !== baseDraftId)
      agentFail("stale_revision");
    if (stage !== "manuscript" && current(service, stage === "results" ? ctx.target : ctx.figureTarget))
      agentFail("revision_baseline_changed");
  };
  const authorize = (preview: { previewHash: string; ready: boolean }) => {
    const { requestId, previewHash } = value;
    agentId(requestId);
    kernelSha(previewHash);
    if (previewHash !== preview.previewHash) agentFail("review_preview_changed");
    if (!preview.ready || value.confirmed !== true) agentFail("authority_required");
    return requestId;
  };

  if (stage === "results") {
    const text = value.text;
    kernelText(text, 32768, true);
    const preview = { previewHash: kernelHash({ hash: ctx.hash, stage, text }), ready: Boolean(text.trim()) && text !== ctx.plan.preview.beforeText,
      summary: ctx.plan.preview.afterTable + "\n\n" + text, sentences: [] };
    if (action === "paper_preview") return preview;
    const requestId = authorize(preview);
    const view = await ctx.results.saveCorrection(ctx.target, ctx.before, base.afterRefs, text, requestId, preview.previewHash, guard);
    return resultsDraft(view, ctx.target);
  }

  if (stage === "figure") {
    const { title, caption, altText } = value;
    const { plan, spec, originalFigure } = ctx;
    const label = (n: number) => spec.language === "en" ? "Recomputed · mapping v" + String(n) : "对照表 v" + String(n) + " · 复算";
    const settings = parseComparisonFigureSettings({ ...comparisonSettings(spec), title, caption, altText,
      oldSourceId: plan.oldSource.sourceId, newSourceId: plan.newSource.sourceId,
      oldLabel: label(plan.verified.after.old.reference.version), newLabel: label(plan.verified.after.next.reference.version) });
    const figure = await service.figures.preview({ settings });
    const preview = { previewHash: kernelHash({ hash: ctx.hash, stage, figure: figure.previewHash }),
      ready: figure.status === "ready" && Boolean(settings.caption.trim()),
      summary: [title, caption, altText].join("\n"), sentences: [], figure };
    if (action === "paper_preview") return preview;
    const requestId = authorize(preview);
    const { document } = await service.figures.saveCorrection({ figureId: originalFigure.figureId,
      baseDraftId: originalFigure.draftId, settings, requestId, previewHash: figure.previewHash }, guard);
    return { stage, target: ctx.figureTarget, figureId: document.figureId, draftId: document.draftId,
      previewHash: document.previewHash } satisfies Draft;
  }

  const plan = snapshot(() => manuscriptPlan(ctx, value));
  if (action === "paper_preview") return plan.preview;
  const requestId = authorize(plan.preview);
  const draftId = "md_" + kernelHash({ kind: "observation-correction", manuscriptId, requestId }).slice(0, 32);
  const key = "manuscript:draft:" + manuscriptId + ":" + draftId;
  const check = () => {
    guard();
    if (current(service, plan.input.figure) || current(service, plan.input.results)) agentFail("revision_baseline_changed");
  };
  if (!service.materials.byRequest(key)) {
    const candidate = snapshot(() => {
      check();
      return service.preparePaperCorrection(manuscriptId, draftId, plan.operation, plan.input);
    });
    await service.materials.intake({ requestId: key, name: "研究稿件.json", mode: "text", text: JSON.stringify(candidate.document),
      derivedFromCandidateIds: candidate.derivedFromCandidateIds }, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      () => { if (!service.materials.byRequest(key)) check(); });
  }
  const saved = service.read({ manuscriptId, draftId });
  if (kernelHash(saved.manuscript.authorEdit ?? null) !== kernelHash(plan.operation)) agentFail("idempotency_conflict");
  return { stage, target: ctx.manuscriptTarget, manuscriptId, draftId, previewHash: saved.previewHash } satisfies Draft;
}
