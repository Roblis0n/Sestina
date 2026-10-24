import { expect, it } from "vitest";
import { createHash } from "node:crypto";
import { AnalysisJobService, LOCAL_ANALYSIS_PROVIDER } from "@sestina/application";
import { createManuscriptExportProjection, KernelManuscripts, WORKFLOW_TOOL_LIMITS } from "@sestina/core";
import { buildResultsBindings, kernelBytesHash, kernelHash, renderManuscriptMarkdown, type ResultsSourceProjection } from "@sestina/research";
import { KernelManuscriptHandoff } from "../../packages/core/src/kernel-manuscript-handoff.js";
import { KernelResults } from "../../packages/core/src/kernel-results.js";
import { createManuscriptArchive, verifyManuscriptArchive } from "../../packages/core/src/manuscript-archive.js";
import { agentFixture } from "./agent-fixture.js";

function required<T>(value: T | undefined | null, label: string): T {
  if (value === undefined || value === null) throw Error(`fixture_value_missing:${label}`);
  return value;
}

async function syntheticFigureResultSource(f: Awaited<ReturnType<typeof agentFixture>>): Promise<ResultsSourceProjection> {
  const candidate = await f.k.intakeMaterial({ requestId: "handoff-figure-input", name: "figure-data.json", mode: "text",
    text: JSON.stringify([{ id: "p1", condition: "A", score: 2 }, { id: "p2", condition: "A", score: 4 }]) }, f.cap),
    review = f.k.createReview("Register synthetic figure input", f.cap), ready = await f.k.skipAssessment(review.id, review.version, f.cap),
    prepared = f.k.prepareEffect(ready.id, ready.version, { kind: "register_material", candidateId: candidate.id, reason: "Synthetic figure input" }, f.cap),
    effect = required(prepared.effectDraft, "figure-input-effect");
  f.k.commitEffect(prepared.id, prepared.version, effect.previewHash, required(effect.authorityCommandId, "figure-input-command"), f.cap);
  const artifact = f.k.materials(f.cap).artifacts.find(item => item.revisions.some(revision => revision.managedMaterial?.candidateId === candidate.id));
  if (!artifact?.activeRevisionId) throw Error("figure-input-artifact_missing");
  const input = f.k.readMaterialSource({ artifactId: artifact.id, revisionId: artifact.activeRevisionId }, f.cap),
    method = { schemaVersion: "1.0.0", id: "descriptive-statistics", version: "1.0.0", variables: { subject: "id", group: "condition", value: "score" },
      missing: "exclude_value_keep_record", duplicates: "keep_all", seed: 0 } as const,
    run = f.runs.create({ requestId: "handoff-figure-analysis", projectSessionId: "figure-session", goal: "Compute synthetic figure values", scope: {
      ...f.scope,
      materials: [{ artifactId: artifact.id, revisionId: artifact.activeRevisionId, fragmentIds: input.fragments.map(fragment => fragment.id),
        contentHash: input.material.parsed.digest, permissionVersion: input.material.privacyVersion, outbound: false }],
      tools: ["read_source", "source_statistics", "save_candidate", "submit_opinion"], provider: LOCAL_ANALYSIS_PROVIDER, toolLimits: WORKFLOW_TOOL_LIMITS,
      workflow: { schemaVersion: "1.0.0", kind: "analysis", revision: 1, config: { sourceKey: `${artifact.id}:${artifact.activeRevisionId}:fragment-1`, format: "json",
        method, backend: "trusted_statistics", dataDictionary: { subject: "Identifier", group: "Condition", value: "Synthetic score" } } },
    } });
  f.runs.approve(run.id, run.revision, "synthetic-user");
  const service = new AnalysisJobService(f.runs);
  try { service.start(run.id); await service.wait(run.id); } finally { service.close(); }
  return required(new KernelResults(f.k.database, f.k.projectId, f.runs).sources().sources[0], "figure-result-source");
}

it("freezes an actually adopted manuscript revision, refuses forged versions and exports only selected files", async () => {
  const f = await agentFixture();
  try {
    const manuscripts = new KernelManuscripts(f.k.database, f.k.projectId),
      handoff = new KernelManuscriptHandoff(f.k.database, f.k.projectId);
    await expect(f.k.intakeMaterial({ requestId: "manuscript:forged", name: "forged.json", mode: "text", text: "{}" }, f.cap)).rejects.toThrow();
    const created = await manuscripts.create({ requestId: "handoff-theory", title: "中文理论稿件", language: "zh",
      selected: { briefVersionId: null, design: null, literature: null, results: null, reproductionReportId: null } });
    const identity = { manuscriptId: created.manuscript.manuscriptId, draftId: created.manuscript.draftId };
    expect(() => handoff.preview({ ...identity, artifactId: "forged", revisionId: "forged", attachments: [] })).toThrow();
    const { review } = await f.k.manuscriptPrepareAdoption({ ...identity, previewHash: created.previewHash, requestId: "handoff-adopt", reason: "Adopt the exact local draft including explicit missing sections", target: null }, f.cap);
    const effect = required(review.effectDraft, "initial-adoption-effect");
    const receipt = f.k.commitEffect(review.id, review.version, effect.previewHash, required(effect.authorityCommandId, "initial-adoption-command"), f.cap);
    const adopted = await f.k.manuscriptRecordAdoption({ ...identity, receiptId: receipt.id }, f.cap);
    const adoption = required(adopted.adoption, "initial-adoption");
    const input = { ...identity, artifactId: adoption.artifactId, revisionId: adoption.revisionId, attachments: [] };
    const preview = handoff.preview(input);
    expect(preview.files.map(file => file.name)).toEqual(["研究稿件.md", "来源与运行索引.json", "交接说明.md"]);
    const markedMarkdown = required(preview.files[0]?.text, "marked-handoff-markdown");
    expect(markedMarkdown).toMatch(/^<!-- sestina:manuscript-reflow\/1:/);
    expect(markedMarkdown.replace(/^<!-- sestina:manuscript-reflow\/1:[^\n]+ -->\n\n/, "")
      .replace(/<!-- sestina:block:start:[^\n]+ -->\n/g, "").replace(/\n<!-- sestina:block:end:[^\n]+ -->/g, "")).toBe(adopted.markdown);
    expect(preview.canRerun).toBe(false);
    expect(preview.files[2]?.text).toContain("不能独立重跑");
    const index = JSON.parse(required(preview.files[1]?.text, "handoff-index")) as { manuscript: { revisionId: string } };
    expect(index.manuscript.revisionId).toBe(adoption.revisionId);
    const repeated = await f.k.manuscriptPrepareAdoption({ ...identity, previewHash: created.previewHash, requestId: "repeat-adopt", reason: "Repeat after lost receipt", target: null }, f.cap);
    expect(repeated.review.id).toBe(review.id);
    const editableBlock = created.manuscript.sections.flatMap(section => section.blocks).find(block => block.basis === "missing");
    if (!editableBlock) throw Error("synthetic_editable_block_missing");
    const revised = await manuscripts.save({ ...identity, requestId: "author-after-adoption", edits: [{ blockId: editableBlock.id, text: "新作者文字未采纳" }] });
    expect(handoff.preview(input).previewHash).toBe(preview.previewHash);
    const next = await f.k.manuscriptPrepareAdoption({ manuscriptId: identity.manuscriptId, draftId: revised.manuscript.draftId, previewHash: revised.previewHash,
      requestId: "adopt-next-version", reason: "Append the author's new version to the same manuscript", target: null }, f.cap);
    expect(next.review.effectDraft?.payload).toMatchObject({ kind: "append_revision", artifactId: adoption.artifactId });
    const nextEffect = required(next.review.effectDraft, "next-adoption-effect");
    f.k.commitEffect(next.review.id, next.review.version, nextEffect.previewHash, required(nextEffect.authorityCommandId, "next-adoption-command"), f.cap);
    expect(handoff.preview(input).previewHash).toBe(preview.previewHash);
    expect(() => handoff.preview({ ...input, revisionId: "forged" })).toThrow();
    expect(() => handoff.preview({ ...input, attachments: [{ kind: "run_candidate", runId: f.run.id, candidateId: "not-selected" }] })).toThrow();
    expect(JSON.stringify(preview)).not.toContain(f.root);
  } finally { await f.close(); }
});

it("packages the exact adopted figure SVG, PNG, specification and plotting data at relative paths", async () => {
  const f = await agentFixture();
  try {
  const manuscriptId = "rman_00000000000000000000000000", draftId = "draft-figure", artifactId = "rart_00000000000000000000000000", revisionId = "rrev_00000000000000000000000000",
    manuscriptRevisionId = "rrev_11111111111111111111111111", figureRef = { artifactId, revisionId }, paths = {
      svg: `figures/${artifactId}/${revisionId}/figure.svg`, png: `figures/${artifactId}/${revisionId}/figure.png`,
      spec: `figures/${artifactId}/${revisionId}/spec.json`, plotData: `figures/${artifactId}/${revisionId}/plot-data.json`,
    }, svg = `<svg xmlns="http://www.w3.org/2000/svg"><text>冻结值 2</text></svg>`,
    pngBytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/bZcAAAAASUVORK5CYII=", "base64"),
    pngBase64 = Buffer.from(pngBytes).toString("base64"), resultSource = await syntheticFigureResultSource(f),
    resultRef = resultSource.ref, method = resultSource.method, binding = required(buildResultsBindings(resultSource, ["mean"], [])[0], "figure-binding");
  const figureDocument = { projectId: f.k.projectId, figureId: "rfig_00000000000000000000000000000000", draftId: "figure-draft", spec: {
      title: "Observed mean", metric: "mean", groups: [{ identity: { kind: "overall" }, label: "Overall" }], source: { sourceId: resultSource.sourceId, ref: resultRef,
        projection: { method, preparationCommitment: null }, projectionDigest: kernelHash(resultSource) },
    }, plotData: { plotDataDigest: "b".repeat(64), points: [] }, assets: {
      svg: { mediaType: "image/svg+xml", encoding: "utf-8", text: svg, bytes: Buffer.byteLength(svg), digest: kernelBytesHash(svg) },
      png: { mediaType: "image/png", encoding: "base64", data: pngBase64, bytes: pngBytes.byteLength, width: 1, height: 1, digest: createHash("sha256").update(pngBytes).digest("hex") },
    } },
    adoption = { artifactKind: "manuscript" as const, manuscriptId, draftId, artifactId: "rart_22222222222222222222222222", revisionId: manuscriptRevisionId,
      receiptId: "receipt-manuscript", reviewId: "review-manuscript", revisionDigest: "c".repeat(64) },
    block = { id: "figure-block", kind: "figure" as const, basis: "executed_fact" as const, bindingStatus: "verified" as const, text: "", figureRef, figureCaption: "Observed mean", figureAltText: "One overall mean", figureAuthorExplanation: "Author interpretation.",
      sourceRefs: [], citations: [], resultRefs: [resultRef], resultSources: [resultSource], bindings: [binding], updateStatus: "current" as const },
    manuscript = { format: "sestina-manuscript-draft" as const, schemaVersion: "1.0.0" as const, projectId: f.k.projectId, manuscriptId, draftId,
      parentDraftId: null, previousDraftId: null, version: 1, title: "Figure handoff", language: "en",
      selection: { briefVersionId: null, design: null, literature: null, results: null, reproductionReportId: null, revisionEvidence: [] }, terminology: [], references: [],
      sections: [{ id: "results-section", kind: "results" as const, title: "Results", blocks: [block] }] },
    markdown = renderManuscriptMarkdown(manuscript), handoff = new KernelManuscriptHandoff(f.k.database, f.k.projectId);
  const exportProjection = createManuscriptExportProjection(manuscript, {
    projectId: f.k.projectId, manuscriptId, draftId, artifactId: adoption.artifactId, revisionId: manuscriptRevisionId,
    receiptId: adoption.receiptId, revisionDigest: adoption.revisionDigest, title: manuscript.title, language: manuscript.language, version: 1,
  }, new Map([["figure-block", { figureId: figureDocument.figureId, figureRef, caption: block.figureCaption, altText: block.figureAltText,
    authorExplanation: block.figureAuthorExplanation, png: { base64: pngBase64, digest: figureDocument.assets.png.digest, bytes: figureDocument.assets.png.bytes,
      width: figureDocument.assets.png.width, height: figureDocument.assets.png.height }, specDigest: kernelHash(figureDocument.spec), plotDataDigest: figureDocument.plotData.plotDataDigest }]]));
  const manuscriptPort = handoff.manuscripts as unknown as { read(input: unknown): unknown; validateMaterial(input: unknown): void; exportProjection(input: unknown): unknown };
  manuscriptPort.read = () => ({ manuscript, markdown, previewHash: kernelHash(manuscript), adoption, pendingReview: null, sourceStates: [] });
  manuscriptPort.validateMaterial = () => undefined;
  manuscriptPort.exportProjection = () => exportProjection;
  (handoff.materials as unknown as { read(input: unknown): unknown }).read = () => ({ text: markdown, material: {} });
  (handoff.manuscripts.figures as unknown as { readAdopted(input: unknown): unknown }).readAdopted = () => ({
    document: figureDocument, adoption: { artifactKind: "figure", figureId: figureDocument.figureId, draftId: figureDocument.draftId, artifactId, revisionId,
      receiptId: "receipt-figure", reviewId: "review-figure", revisionDigest: "d".repeat(64) }, sourceState: { sourceId: "results-source", status: "current", newerSourceIds: [], reason: null },
  });

  const preview = handoff.preview({ manuscriptId, draftId, artifactId: adoption.artifactId, revisionId: manuscriptRevisionId, attachments: [] }),
    figureFiles = preview.files.filter(file => file.name.startsWith("figures/")), index = JSON.parse(required(preview.files.find(file => file.name === "来源与运行索引.json")?.text, "handoff-index")) as {
      figures: { figureRef: { artifactId: string; revisionId: string }; assets: { svg: { path: string; digest: string }; png: { path: string; digest: string }; spec: { path: string }; plotData: { path: string } } }[];
    };
  expect(preview.files.find(file => file.name === "研究稿件.md")?.text).toContain(`](${paths.svg})`);
  expect(figureFiles.map(file => [file.name, file.encoding, file.mimeType])).toEqual([
    [paths.svg, "utf8", "image/svg+xml"], [paths.png, "base64", "image/png"], [paths.spec, "utf8", "application/json"], [paths.plotData, "utf8", "application/json"],
  ]);
  expect(preview.figureAssets[0]).toMatchObject({ figureRef, blockIds: ["figure-block"], files: [{ path: paths.svg }, { path: paths.png }, { path: paths.spec }, { path: paths.plotData }] });
  expect(figureFiles.find(file => file.name === paths.png)).toMatchObject({ base64: pngBase64, bytes: pngBytes.byteLength });
  expect(index.figures[0]).toMatchObject({ figureRef, assets: { svg: { path: paths.svg }, png: { path: paths.png }, spec: { path: paths.spec }, plotData: { path: paths.plotData } } });
  const archive = createManuscriptArchive(preview.files);
  expect(verifyManuscriptArchive(archive, preview.files).files).toBe(preview.files.length);
  } finally { await f.close(); }
});
