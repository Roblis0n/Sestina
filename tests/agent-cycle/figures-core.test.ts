import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import { AnalysisJobService, LOCAL_ANALYSIS_PROVIDER } from "@sestina/application";
import { WORKFLOW_TOOL_LIMITS } from "@sestina/core";
import type { FigureDocument, FigurePreviewResult, FigureSettings } from "@sestina/research";
import { agentFixture } from "./agent-fixture.js";

interface FigureSaveResult {
  readonly document: FigureDocument;
  readonly candidate: { readonly material: { readonly parsed: { readonly digest: string } } };
}
interface FigurePreparedReviewResult {
  readonly review: {
    readonly id: string;
    readonly version: number;
    readonly effectDraft: { readonly previewHash: string; readonly authorityCommandId: string; readonly payload: unknown };
  };
}
interface FigureReadResult {
  readonly document: FigureDocument;
  readonly sourceState: { readonly status: "current" | "newer_available" | "unavailable"; readonly newerSourceIds: readonly string[] };
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function assertFigureSaveResult(value: unknown): asserts value is FigureSaveResult {
  if (!isRecord(value) || !isRecord(value.document) || !isRecord(value.candidate) || !isRecord(value.candidate.material) || !isRecord(value.candidate.material.parsed) || typeof value.candidate.material.parsed.digest !== "string") {
    throw Error("figure_save_result_invalid");
  }
}
function assertFigurePreparedReviewResult(value: unknown): asserts value is FigurePreparedReviewResult {
  if (!isRecord(value) || !isRecord(value.review) || typeof value.review.id !== "string" || typeof value.review.version !== "number" || !isRecord(value.review.effectDraft) || typeof value.review.effectDraft.previewHash !== "string" || typeof value.review.effectDraft.authorityCommandId !== "string" || !("payload" in value.review.effectDraft)) {
    throw Error("figure_review_result_invalid");
  }
}
function assertFigureReadResult(value: unknown): asserts value is FigureReadResult {
  if (!isRecord(value) || !isRecord(value.document) || !isRecord(value.sourceState) || !["current", "newer_available", "unavailable"].includes(String(value.sourceState.status)) || !Array.isArray(value.sourceState.newerSourceIds)) {
    throw Error("figure_read_result_invalid");
  }
}

const method = {
  schemaVersion: "1.0.0",
  id: "descriptive-statistics",
  version: "1.0.0",
  variables: { subject: "subject", group: "group", value: "value" },
  missing: "exclude_value_keep_record",
  duplicates: "subject_group_value_keep_first",
  seed: 0,
} as const;

it("binds immutable figure saves and Reviews to a verified Results source, rejects stale/corrupt use, and honors source forgetting", async () => {
  const rows = [
    { subject: "a1", group: "A", value: 2 },
    { subject: "a2", group: "A", value: 4 },
    { subject: "b1", group: "B", value: -3 },
  ];
  const f = await agentFixture(false, JSON.stringify(rows), "dataset.json"), analysis = new AnalysisJobService(f.runs);
  let blobPath: string | null = null, originalBlob: Buffer | null = null;
  let otherProject: Awaited<ReturnType<typeof agentFixture>> | null = null;
  try {
    const input = f.scope.materials[0];
    if (!input) throw Error("figure_input_missing");
    const material = f.k.readMaterialSource({ artifactId: input.artifactId, revisionId: input.revisionId }, f.cap), fragment = material.fragments[0];
    if (!fragment) throw Error("figure_input_fragment_missing");
    const run = f.runs.create({
      requestId: "figure-verified-results-run", projectSessionId: "figure-session",
      goal: "Compute synthetic descriptive statistics for a verified figure-source test.",
      scope: {
        ...f.scope,
        materials: [{ artifactId: input.artifactId, revisionId: input.revisionId,
          fragmentIds: material.fragments.map((item) => item.id), contentHash: material.material.parsed.digest,
          permissionVersion: material.material.privacyVersion, outbound: false }],
        provider: LOCAL_ANALYSIS_PROVIDER,
        toolLimits: WORKFLOW_TOOL_LIMITS,
        workflow: { schemaVersion: "1.0.0", kind: "analysis", revision: 1, config: {
          sourceKey: `${input.artifactId}:${input.revisionId}:${fragment.id}`, format: "json", method,
          backend: "trusted_statistics", dataDictionary: { subject: "Synthetic record", group: "Synthetic group", value: "Observed score; unit not specified" },
        } },
      },
    });
    f.runs.approve(run.id, run.revision, "synthetic-user");
    analysis.start(run.id);
    expect((await analysis.wait(run.id)).run.status).toBe("completed");
    const source = f.k.resultsSources({}, f.cap).sources.find((item) => item.ref.runId === run.id);
    if (!source) throw Error("figure_verified_source_missing");

    const settings: FigureSettings = {
      sourceId: source.sourceId, metric: "mean",
      groups: [{ identity: { kind: "value", value: "A" }, label: "A" }, { identity: { kind: "value", value: "B" }, label: "B" }],
      showSampleStandardDeviation: false, precision: 2, title: "Synthetic means", caption: "Descriptive results from one execution.",
      altText: "The observed means for groups A and B.", authorExplanation: "The user-authored explanation remains unverified.",
    };
    const preview = await f.k.figures("preview", { sourceId: source.sourceId, settings }, f.cap) as FigurePreviewResult;
    expect(preview.status).toBe("ready");
    if (preview.plotData?.kind !== "descriptive-summary-point" || preview.spec?.kind !== "descriptive-summary-point")
      throw Error("expected_descriptive_figure");
    expect(preview.plotData.points.map((point) => point.rawValue)).toEqual([3, -3]);
    expect(preview.spec.source.ref).toEqual(source.ref);

    const saveInput = { requestId: "figure-save-first", previewHash: preview.previewHash, settings };
    const firstResult = await f.k.figures("save", saveInput, f.cap);
    assertFigureSaveResult(firstResult);
    const first = firstResult;
    expect(first.document.version).toBe(1);
    const replay = await f.k.figures("save", saveInput, f.cap) as { document: FigureDocument };
    expect(replay.document.draftId).toBe(first.document.draftId);
    expect(replay.document.assets).toEqual(first.document.assets);

    const firstReviewResult = await f.k.figures("prepare", {
      figureId: first.document.figureId, draftId: first.document.draftId, previewHash: first.document.previewHash,
      requestId: "figure-review-first", reason: "Review the first synthetic descriptive figure version.",
    }, f.cap);
    assertFigurePreparedReviewResult(firstReviewResult);
    const firstReview = firstReviewResult;

    const revisedSettings = { ...settings, title: "Revised synthetic means" };
    const revisedPreview = await f.k.figures("preview", { sourceId: source.sourceId, settings: revisedSettings }, f.cap) as FigurePreviewResult;
    if (revisedPreview.status !== "ready") throw Error("figure_revision_preview_not_ready");
    const secondResult = await f.k.figures("save", {
      requestId: "figure-save-second", figureId: first.document.figureId, baseDraftId: first.document.draftId,
      previewHash: revisedPreview.previewHash, settings: revisedSettings,
    }, f.cap);
    assertFigureSaveResult(secondResult);
    const second = secondResult;
    expect(second.document).toMatchObject({ parentDraftId: first.document.draftId, version: 2 });
    expect((await f.k.figures("save", saveInput, f.cap) as { document: FigureDocument }).document.draftId).toBe(first.document.draftId);
    expect(() => f.k.commitEffect(firstReview.review.id, firstReview.review.version,
      firstReview.review.effectDraft.previewHash, firstReview.review.effectDraft.authorityCommandId, f.cap)).toThrowError(/stale_object/);

    blobPath = join(f.root, ".sestina", "materials", "blobs", second.candidate.material.parsed.digest);
    originalBlob = await readFile(blobPath);
    await writeFile(blobPath, Buffer.from("corrupt frozen figure document"));
    await expect(f.k.figures("read", { figureId: second.document.figureId, draftId: second.document.draftId }, f.cap)).rejects.toThrow();
    await expect(f.k.figures("prepare", {
      figureId: second.document.figureId, draftId: second.document.draftId, previewHash: second.document.previewHash,
      requestId: "figure-review-corrupt", reason: "This must fail before Review creation.",
    }, f.cap)).rejects.toThrow();
    await writeFile(blobPath, originalBlob);
    blobPath = null; originalBlob = null;

    const secondReviewResult = await f.k.figures("prepare", {
      figureId: second.document.figureId, draftId: second.document.draftId, previewHash: second.document.previewHash,
      requestId: "figure-review-second", reason: "Review the revised synthetic descriptive figure version.",
    }, f.cap);
    assertFigurePreparedReviewResult(secondReviewResult);
    const secondReview = secondReviewResult, effect = secondReview.review.effectDraft;
    expect(effect.payload).toMatchObject({ kind: "register_material" });
    const receipt = f.k.commitEffect(secondReview.review.id, secondReview.review.version,
      effect.previewHash, effect.authorityCommandId, f.cap);
    const artifactId = receipt.resultingObjects.find((item) => item.kind === "artifact")?.id;
    const revisionId = receipt.resultingObjects.find((item) => item.kind === "revision")?.id;
    if (!artifactId || !revisionId) throw Error("figure_adoption_receipt_missing_refs");
    const adopted = await f.k.figures("read", { artifactId, revisionId }, f.cap) as { document: FigureDocument; adoption: { artifactId: string; revisionId: string } };
    expect(adopted.adoption).toMatchObject({ artifactId, revisionId });
    expect(adopted.document.assets).toEqual(second.document.assets);

    otherProject = await agentFixture(false, "unrelated project material", "Other.md");
    await expect(otherProject.k.figures("read", { artifactId, revisionId }, otherProject.cap)).rejects.toThrow();

    const newerRun = f.runs.create({
      requestId: "figure-verified-results-run-newer", projectSessionId: "figure-session-newer",
      goal: "Create a later verified result from the same synthetic input for source-state ordering.",
      scope: {
        ...f.scope,
        materials: [{ artifactId: input.artifactId, revisionId: input.revisionId,
          fragmentIds: material.fragments.map((item) => item.id), contentHash: material.material.parsed.digest,
          permissionVersion: material.material.privacyVersion, outbound: false }],
        provider: LOCAL_ANALYSIS_PROVIDER, toolLimits: WORKFLOW_TOOL_LIMITS,
        workflow: { schemaVersion: "1.0.0", kind: "analysis", revision: 1, config: {
          sourceKey: `${input.artifactId}:${input.revisionId}:${fragment.id}`, format: "json", method,
          backend: "trusted_statistics", dataDictionary: { subject: "Synthetic record", group: "Synthetic group", value: "Observed score; unit not specified" },
        } },
      },
    });
    f.runs.approve(newerRun.id, newerRun.revision, "synthetic-user");
    analysis.start(newerRun.id);
    expect((await analysis.wait(newerRun.id)).run.status).toBe("completed");
    const newerSource = f.k.resultsSources({}, f.cap).sources.find((item) => item.ref.runId === newerRun.id);
    if (!newerSource) throw Error("figure_newer_verified_source_missing");
    const oldReadValue = await f.k.figures("read", { artifactId, revisionId }, f.cap);
    assertFigureReadResult(oldReadValue);
    expect(oldReadValue.sourceState).toMatchObject({ status: "newer_available", newerSourceIds: [newerSource.sourceId] });
    const latestSettings = { ...settings, sourceId: newerSource.sourceId }, latestPreview = await f.k.figures("preview", { sourceId: newerSource.sourceId, settings: latestSettings }, f.cap) as FigurePreviewResult;
    if (latestPreview.status !== "ready") throw Error("figure_latest_source_preview_not_ready");
    const latestSaveValue = await f.k.figures("save", { requestId: "figure-save-latest-source", previewHash: latestPreview.previewHash, settings: latestSettings }, f.cap);
    assertFigureSaveResult(latestSaveValue);
    const latestReadValue = await f.k.figures("read", { figureId: latestSaveValue.document.figureId, draftId: latestSaveValue.document.draftId }, f.cap);
    assertFigureReadResult(latestReadValue);
    expect(latestReadValue.sourceState).toMatchObject({ status: "current", newerSourceIds: [] });

    const sourceArtifact = f.k.materials(f.cap).artifacts.find((item) => item.id === input.artifactId);
    if (!sourceArtifact) throw Error("figure_source_artifact_missing");
    const forgetPreview = f.k.previewForgetMaterial(sourceArtifact.id, f.cap);
    f.k.forgetMaterial("forget-figure-source", forgetPreview.projectRevision, {
      artifactId: sourceArtifact.id, expectedVersion: sourceArtifact.version, reason: "Forget the synthetic source used by this figure.",
    }, f.cap);
    await expect(f.k.figures("read", { artifactId, revisionId }, f.cap)).rejects.toThrow();
    const list = await f.k.figures("list", {}, f.cap) as { adopted: { artifactId: string; revisionId: string; available: boolean }[] };
    expect(list.adopted.find((item) => item.artifactId === artifactId && item.revisionId === revisionId)?.available).toBe(false);
  } finally {
    if (blobPath && originalBlob) await writeFile(blobPath, originalBlob);
    await analysis.quiesce();
    await otherProject?.close();
    await f.close();
  }
});
