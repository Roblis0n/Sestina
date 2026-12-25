import { expect, it } from "vitest";
import { KernelManuscripts, manuscriptReferenceId, parseManuscriptDraftPayload } from "@sestina/core";
import { WORKFLOW_TOOL_LIMITS, type AgentScope, type WorkflowInput } from "@sestina/core";
import { ToolBroker } from "@sestina/application";
import {
  buildFigurePlotData,
  buildComparisonFigurePlotData,
  createComparisonFigureSpec,
  createFigureSpec,
  figureBindings,
  kernelBytesHash,
  kernelHash,
  parseMaterialSourceRef,
  importBibliography,
  parseResultsSourceProjection,
  manuscriptFigureAssetPaths,
  parseManuscriptDocument,
  resultsSourceId,
  renderManuscriptMarkdown,
  type FigureDocument,
  type MaterialSourceRef,
  type ManuscriptBlock,
  type ManuscriptDocument,
  type ManuscriptSection,
  type ResultsNumericBinding,
  type ResultsSourceProjection,
  type ResultsSourceRef,
} from "@sestina/research";
import { agentFixture } from "./agent-fixture.js";
import { decodeManuscriptUpdatePreview } from "../../apps/research-room/client/src/api/manuscript-dto.js";

const theorySelection = {
  briefVersionId: null,
  design: null,
  literature: null,
  results: null,
  reproductionReportId: null,
};

const fixtureHash = (letter: string) => letter.repeat(64);
const fixtureFigureMethod = {
  schemaVersion: "1.0.0", id: "descriptive-statistics", version: "2.0.0",
  variables: { subject: "id", group: null, value: "score" }, missing: "exclude_value_keep_record", duplicates: "keep_all", seed: 0,
  preparation: { version: "1.0.0", numericConversion: "strict_decimal", missingMarkers: {}, dictionary: { valueMeaning: "score", unit: null, observationUnit: "participant", sampleUnit: "participant" } },
} as const;
function figureProjection(value: number, suffix: string): ResultsSourceProjection {
  const ref: ResultsSourceRef = {
    schemaVersion: "1.0.0", sourceKind: "analysis-job", projectId: "rprj_00000000000000000000000000",
    runId: `run_${suffix.padStart(32, "0")}`, jobAttemptId: `attempt_${suffix.padStart(32, "0")}`,
    ownerTaskId: "task-figure", ownerAgentId: "agent-figure", goalRevision: 1, grantRevision: 1,
    executionIdentity: fixtureHash("a"), manifestDigest: fixtureHash("b"), inputSnapshotDigest: fixtureHash(suffix.slice(-1)), methodDigest: kernelHash(fixtureFigureMethod),
    input: { artifactId: "rart_00000000000000000000000000", revisionId: "rrev_00000000000000000000000000", digest: fixtureHash("c"), originalDigest: fixtureHash("d"), parser: "sestina-json/1" },
    output: { candidateId: `mat_${suffix.padStart(32, "0")}`, name: "statistics.json", digest: fixtureHash(suffix.slice(-1)), bytes: 128 },
  };
  return parseResultsSourceProjection({
    sourceId: resultsSourceId(ref), ref, status: "completed", method: fixtureFigureMethod, dataDictionary: { score: "Observed score" },
    statistics: { schemaVersion: "1.0.0", methodVersion: "2.0.0", inputRows: 2, uniqueRows: 2, duplicateRows: 0, missingValueRows: 0, nonmissingRows: 2,
      sum: value * 2, mean: value, minimum: value - 1, maximum: value + 1, median: value, sampleStandardDeviation: 1, undefinedMetrics: {}, groups: [], processedRows: 2, unprocessedRows: 0 },
    preparationCommitment: { version: "1.0.0", confirmationDigest: fixtureHash("e"), sourceDigest: fixtureHash("c"), snapshotDigest: fixtureHash("1") },
    coverage: { inputRows: 2, processedRows: 2, unprocessedRows: 0 }, notes: [],
  });
}
function adoptedFigureDocument(figureRef: { artifactId: string; revisionId: string }, projection: ResultsSourceProjection) {
  const settings = { sourceId: projection.sourceId, metric: "mean" as const, groups: [{ identity: { kind: "overall" as const }, label: "Overall" }],
    showSampleStandardDeviation: false, precision: 1, title: "Observed mean", caption: "Descriptive values.", altText: "One overall mean.", authorExplanation: "Author interpretation." },
    spec = createFigureSpec(projection, settings), plotData = buildFigurePlotData(projection, settings), svgText = `<svg>${figureRef.revisionId}</svg>`;
  return {
    format: "sestina-figure-draft", schemaVersion: "1.0.0", projectId: projection.ref.projectId,
    figureId: "rfig_00000000000000000000000000000000", draftId: `figure-${figureRef.revisionId.slice(-4)}`, parentDraftId: null, version: 1,
    spec, plotData, previewHash: kernelHash({ spec, plotDataDigest: plotData.plotDataDigest }),
    assets: { renderVersion: "sestina-svg-layout/1.0.0+napi-rs-canvas/0.1.100", svg: { mediaType: "image/svg+xml", encoding: "utf-8", text: svgText, bytes: Buffer.byteLength(svgText), digest: kernelBytesHash(svgText) },
      png: { mediaType: "image/png", encoding: "base64", data: "", bytes: 0, width: 1, height: 1, digest: fixtureHash(figureRef.revisionId.endsWith("1") ? "2" : "3") } },
  } satisfies FigureDocument;
}

it("uses stable package-relative paths for an exact figure revision and rejects figure blocks without verified result bindings", () => {
  const figureRef = { artifactId: "rart_00000000000000000000000000", revisionId: "rrev_00000000000000000000000000" };
  expect(manuscriptFigureAssetPaths(figureRef)).toEqual({
    svg: `figures/${figureRef.artifactId}/${figureRef.revisionId}/figure.svg`,
    png: `figures/${figureRef.artifactId}/${figureRef.revisionId}/figure.png`,
    spec: `figures/${figureRef.artifactId}/${figureRef.revisionId}/spec.json`,
    plotData: `figures/${figureRef.artifactId}/${figureRef.revisionId}/plot-data.json`,
  });
  const document = {
    format: "sestina-manuscript-draft", schemaVersion: "1.0.0", projectId: "rprj_00000000000000000000000000",
    manuscriptId: "rman_00000000000000000000000000", draftId: "draft-figure", parentDraftId: null, previousDraftId: null,
    version: 1, title: "Figure test", language: "en", selection: { ...theorySelection, revisionEvidence: [] }, references: [], terminology: [],
    sections: [{ id: "section-figure", kind: "results", title: "Results", blocks: [{ id: "figure-block", kind: "figure", text: "",
      basis: "executed_fact", sourceRefs: [], citations: [], resultRefs: [], resultSources: [], bindings: [], bindingStatus: "verified", updateStatus: "current",
      figureRef, figureCaption: "Mean by group", figureAltText: "A point for each group", figureAuthorExplanation: "The groups appear similar." }] }],
  };
  expect(() => parseManuscriptDocument(document)).toThrow();
});

it("selectively refreshes only chosen figure blocks and preserves each figure's author explanation", async () => {
  const f = await agentFixture();
  try {
    const manuscripts = new KernelManuscripts(f.k.database, f.k.projectId),
      created = await manuscripts.create({ requestId: "manuscript-figure-refresh", title: "Selective figure refresh", language: "en", selected: theorySelection }),
      artifactId = "rart_00000000000000000000000000", oldRef = { artifactId, revisionId: "rrev_00000000000000000000000000" }, newRef = { artifactId, revisionId: "rrev_11111111111111111111111111" },
      oldProjection = figureProjection(2, "1"), newProjection = figureProjection(3, "2"), oldFigure = adoptedFigureDocument(oldRef, oldProjection), newFigure = adoptedFigureDocument(newRef, newProjection),
      byRevision = new Map([[oldRef.revisionId, oldFigure], [newRef.revisionId, newFigure]]), internals = manuscripts as unknown as {
        adoptedFigure(ref: { artifactId: string; revisionId: string }): { read: { document: FigureDocument; adoption: unknown; sourceState: { status: string } }; figure: FigureDocument; resultRefs: ResultsSourceRef[]; resultSources: ResultsSourceProjection[]; bindings: ResultsNumericBinding[] };
        validateDocumentEvidence(document: ManuscriptDocument): void;
      };
    internals.adoptedFigure = (ref) => {
      const figure = ref.artifactId === artifactId ? byRevision.get(ref.revisionId) : undefined;
      if (!figure) throw Error("figure_unavailable");
      const adoption = { artifactKind: "figure", figureId: figure.figureId, draftId: figure.draftId, artifactId, revisionId: ref.revisionId, receiptId: `receipt-${ref.revisionId}`, reviewId: `review-${ref.revisionId}`, revisionDigest: kernelHash(figure) };
      return { read: { document: figure, adoption, sourceState: { status: "current" } }, figure,
        resultRefs: [figure.spec.source.ref], resultSources: [figure.spec.source.projection],
        bindings: figure.plotData.points.flatMap((point) => [point.binding, point.standardDeviationBinding].filter((binding): binding is ResultsNumericBinding => binding !== null)) };
    };
    internals.validateDocumentEvidence = () => undefined;
    const versions = [oldFigure, newFigure].map((figure, index) => ({ figureId: figure.figureId, draftId: figure.draftId, artifactId, revisionId: index === 0 ? oldRef.revisionId : newRef.revisionId,
      currentRevisionId: newRef.revisionId, isCurrent: index === 1, title: figure.spec.title, caption: figure.spec.caption, altText: figure.spec.altText,
      svgDigest: figure.assets.svg.digest, svgBytes: figure.assets.svg.bytes, pngDigest: figure.assets.png.digest, pngBytes: figure.assets.png.bytes,
      pngWidth: figure.assets.png.width, pngHeight: figure.assets.png.height, available: true, status: index === 1 ? "current" : "newer_available", reason: null }));
    (manuscripts.figures as unknown as { listAdopted(): { versions: typeof versions } }).listAdopted = () => ({ versions });

    const results = requiredSection(created.manuscript, "results"), placeholder = requiredBlock(results), figureBlock = (id: string, caption: string, explanation: string, figureRef = oldRef) => ({
      ...placeholder, id, kind: "figure" as const, text: "", basis: "executed_fact" as const, sourceRefs: [], citations: [], resultRefs: [], resultSources: [], bindings: [],
      bindingStatus: "verified" as const, updateStatus: "current" as const, figureRef, figureCaption: caption, figureAltText: `${caption} alt text`, figureAuthorExplanation: explanation,
    }),
      document = { ...created.manuscript, sections: created.manuscript.sections.map((section) => section.id === results.id ? { ...section, blocks: [figureBlock("figure-first", "First caption", "First author interpretation."), figureBlock("figure-second", "Second caption", "Second author interpretation.")] } : section) },
      saved = await manuscripts.save({ manuscriptId: created.manuscript.manuscriptId, draftId: created.manuscript.draftId, requestId: "insert-two-figures", document }),
      savedFigures = requiredSection(saved.manuscript, "results").blocks;
    expect(savedFigures.map((block) => block.figureRef)).toEqual([oldRef, oldRef]);

    const preview = manuscripts.checkUpdates({ manuscriptId: saved.manuscript.manuscriptId, draftId: saved.manuscript.draftId }),
      change = preview.sourceChanges.find((item) => item.kind === "figure");
    expect(change?.state).toBe("newer_available");
    expect(change?.blocks.map((item) => item.blockId)).toEqual(["figure-first", "figure-second"]);
    expect(change?.blocks[0]).toMatchObject({
      oldFigure: { figureRef: oldRef, values: [{ rawValue: 2 }], svgDigest: oldFigure.assets.svg.digest },
      newFigure: { figureRef: newRef, values: [{ rawValue: 3 }], svgDigest: newFigure.assets.svg.digest },
    });
    expect(change?.blocks[0]?.figureChangedFields).toContain("source");
    expect(change?.blocks[0]?.figureChangedFields).toContain("values");
    expect(change?.blocks[0]?.figureChangedFields).toContain("image");

    const updated = await manuscripts.update({ manuscriptId: saved.manuscript.manuscriptId, draftId: saved.manuscript.draftId,
      requestId: "refresh-only-first-figure", previewHash: preview.previewHash, blockIds: ["figure-first"],
      sourceChoices: [{ kind: "figure", artifactId, revisionId: newRef.revisionId }] }),
      updatedFigures = requiredSection(updated.manuscript, "results").blocks;
    expect(updatedFigures.map((block) => block.figureRef)).toEqual([newRef, oldRef]);
    expect(updatedFigures.map((block) => [block.figureCaption, block.figureAltText, block.figureAuthorExplanation])).toEqual([
      ["First caption", "First caption alt text", "First author interpretation."],
      ["Second caption", "Second caption alt text", "Second author interpretation."],
    ]);
    expect(updated.sourceStates.find((state) => state.kind === "figure" && state.selectedRevisionId === oldRef.revisionId)?.blockIds).toEqual(["figure-second"]);
  } finally { await f.close(); }
});

it("compares selected comparison-figure rows by identity and requires each updated caption decision", async () => {
  const f = await agentFixture();
  try {
    const manuscripts = new KernelManuscripts(f.k.database, f.k.projectId),
      created = await manuscripts.create({ requestId: "comparison-figure-refresh", title: "Comparison refresh", language: "en", selected: theorySelection }),
      artifactId = "rart_00000000000000000000000000", oldRef = { artifactId, revisionId: "rrev_00000000000000000000000000" },
      captionRef = { artifactId, revisionId: "rrev_11111111111111111111111111" }, newRef = { artifactId, revisionId: "rrev_22222222222222222222222222" };
    const groupedSource = (value: number, suffix: string) => {
      const original = figureProjection(value, suffix), method = { ...fixtureFigureMethod, variables: { ...fixtureFigureMethod.variables, group: "group" } },
        ref = { ...original.ref, methodDigest: kernelHash(method) };
      return parseResultsSourceProjection({ ...original, ref, sourceId: resultsSourceId(ref), method, statistics: { ...original.statistics,
        groups: ["A", "B"].map(group => ({ group, uniqueRows: 1, nonmissingRows: 1, missingValueRows: 0, sum: value, mean: value,
          minimum: value, maximum: value, median: value, sampleStandardDeviation: null, undefinedMetrics: { sampleStandardDeviation: "requires_at_least_two_values" } })) } });
    };
    const old = groupedSource(2, "1"), next = groupedSource(3, "2"),
      groups = [{ identity: { kind: "overall" as const }, label: "Overall" }, { identity: { kind: "value" as const, value: "A" }, label: "A" }, { identity: { kind: "value" as const, value: "B" }, label: "B" }],
      rows = [{ kind: "overall", group: null, before: { effectiveRows: 2, mean: 2, reason: null }, after: { effectiveRows: 2, mean: 3, reason: null } },
        ...["A", "B"].map(group => ({ kind: "group", group, before: { effectiveRows: 1, mean: 2, reason: null }, after: { effectiveRows: 1, mean: 3, reason: null } }))];
    const figure = (ref: typeof oldRef, visible: typeof groups, caption: string, altText: string): FigureDocument => {
      const spec = createComparisonFigureSpec({ old, new: next }, { kind: "group-mean-comparison", language: "en", oldSourceId: old.sourceId,
        newSourceId: next.sourceId, oldLabel: "Previous", newLabel: "Current", groups: visible, precision: 1, title: "Mean comparison", caption, altText,
        authorExplanation: "Figure interpretation" }, rows), plotData = buildComparisonFigurePlotData(spec), svg = `<svg>${ref.revisionId}</svg>`;
      return { format: "sestina-figure-draft", schemaVersion: "1.0.0", projectId: f.k.projectId, figureId: "rfig_00000000000000000000000000000000",
        draftId: `figure-${ref.revisionId.slice(-4)}`, parentDraftId: null, version: 1, spec, plotData, previewHash: kernelHash({ spec, plotData }),
        assets: { renderVersion: "sestina-svg-layout/1.0.0+napi-rs-canvas/0.1.100", svg: { mediaType: "image/svg+xml", encoding: "utf-8", text: svg, bytes: Buffer.byteLength(svg), digest: kernelBytesHash(svg) },
          png: { mediaType: "image/png", encoding: "base64", data: "", bytes: 1, width: 1, height: 1, digest: fixtureHash(ref === oldRef ? "2" : "3") } } } as unknown as FigureDocument;
    };
    const oldFigure = figure(oldRef, groups, "All groups", "All three groups"),
      captionFigure = figure(captionRef, groups, "Selected groups", "All three groups"),
      newFigure = figure(newRef, groups.slice(0, 2), "Selected groups", "Overall and A"),
      figures = new Map([[oldRef.revisionId, oldFigure], [captionRef.revisionId, captionFigure], [newRef.revisionId, newFigure]]);
    const internals = manuscripts as unknown as { adoptedFigure(ref: typeof oldRef): unknown; validateDocumentEvidence(document: ManuscriptDocument): void };
    internals.adoptedFigure = (ref) => {
      const exact = figures.get(ref.revisionId);
      if (exact?.spec.kind !== "group-mean-comparison" || exact.plotData.kind !== "group-mean-comparison") throw Error("figure_unavailable");
      return { figure: exact, read: { document: exact, adoption: { artifactKind: "figure", figureId: exact.figureId, draftId: exact.draftId,
        artifactId, revisionId: ref.revisionId, receiptId: "receipt", reviewId: "review", revisionDigest: kernelHash(exact) }, sourceState: { status: "current" } },
        resultRefs: [old.ref, next.ref], resultSources: [old, next], bindings: [...figureBindings(exact.plotData)] };
    };
    internals.validateDocumentEvidence = () => undefined;
    let currentRef = captionRef;
    (manuscripts.figures as unknown as { listAdopted(): unknown }).listAdopted = () => ({ versions: [...figures].map(([revisionId, exact]) => ({
      figureId: exact.figureId, draftId: exact.draftId, artifactId, revisionId, currentRevisionId: currentRef.revisionId, isCurrent: revisionId === currentRef.revisionId,
      title: exact.spec.title, caption: exact.spec.caption, altText: exact.spec.altText, svgDigest: exact.assets.svg.digest, svgBytes: exact.assets.svg.bytes,
      pngDigest: exact.assets.png.digest, pngBytes: exact.assets.png.bytes, pngWidth: 1, pngHeight: 1, available: true, status: "current", reason: null })) });
    const results = requiredSection(created.manuscript, "results"), placeholder = requiredBlock(results), block = (id: string) => ({ ...placeholder, id,
      kind: "figure" as const, text: "", basis: "executed_fact" as const, sourceRefs: [], citations: [], resultRefs: [], resultSources: [], bindings: [],
      bindingStatus: "verified" as const, updateStatus: "current" as const, figureRef: oldRef, figureCaption: `${id} caption`, figureAltText: "Original alt", figureAuthorExplanation: id === "confirmed" ? "" : `${id} explanation` });
    const saved = await manuscripts.save({ manuscriptId: created.manuscript.manuscriptId, draftId: created.manuscript.draftId, requestId: "insert-comparisons",
      document: { ...created.manuscript, sections: created.manuscript.sections.map(section => section.id === results.id ? { ...section, blocks: [block("keep"), block("replace"), block("untouched"), block("confirmed")] } : section) } });
    const preview = () => manuscripts.checkUpdates({ manuscriptId: saved.manuscript.manuscriptId, draftId: saved.manuscript.draftId });
    const captionChange = preview().sourceChanges.find(change => change.kind === "figure")?.blocks[0];
    expect(captionChange?.figureChangedFields).toContain("caption");
    expect(captionChange?.figureChangedFields).not.toContain("values");
    currentRef = newRef;
    const filteredPreview = preview(), change = filteredPreview.sourceChanges.find(item => item.kind === "figure")?.blocks[0];
    expect(() => decodeManuscriptUpdatePreview(filteredPreview)).not.toThrow();
    expect(change?.figureChangedFields).toContain("groups");
    expect(change?.figureChangedFields).not.toContain("values");
    expect(change?.newFigure).toMatchObject({ caption: "Selected groups", altText: "Overall and A", groups: groups.slice(0, 2) });
    const command = { manuscriptId: saved.manuscript.manuscriptId, draftId: saved.manuscript.draftId, requestId: "refresh-comparisons", previewHash: filteredPreview.previewHash,
      blockIds: ["keep", "replace", "confirmed"], sourceChoices: [{ kind: "figure", artifactId, revisionId: newRef.revisionId }] };
    await expect(manuscripts.update(command)).rejects.toThrow();
    const textConfirmation = { blockId: "confirmed", resolution: "replace", altText: "Overall and A for the selected revision" };
    await expect(manuscripts.update({ ...command, figureCaptionChoices: [{ blockId: "keep", resolution: "keep", altText: "" }, { blockId: "replace", resolution: "replace" }, textConfirmation] })).rejects.toThrow();
    const choices = [{ blockId: "keep", resolution: "keep", altText: "Author revised the alternative text" }, { blockId: "replace", resolution: "replace" }, textConfirmation],
      updated = await manuscripts.update({ ...command, figureCaptionChoices: choices }), blocks = requiredSection(updated.manuscript, "results").blocks;
    expect(blocks.map(item => [item.figureRef, item.figureCaption, item.figureAltText, item.figureAuthorExplanation, item.updateStatus])).toEqual([
      [newRef, "keep caption", "Author revised the alternative text", "keep explanation", "review_required"], [newRef, "Selected groups", "Overall and A", "replace explanation", "review_required"],
      [oldRef, "untouched caption", "Original alt", "untouched explanation", "current"], [newRef, "Selected groups", textConfirmation.altText, "", "current"],
    ]);
    expect((await manuscripts.update({ ...command, figureCaptionChoices: choices })).manuscript.draftId).toBe(updated.manuscript.draftId);
    await expect(manuscripts.update({ ...command, figureCaptionChoices: [{ ...choices[0], altText: "Different alternative text" }, choices[1], textConfirmation] })).rejects.toThrow();
    await expect(manuscripts.update({ ...command, figureCaptionChoices: [{ blockId: "keep", resolution: "replace" }, choices[1], textConfirmation] })).rejects.toThrow();
  } finally { await f.close(); }
});

it("keeps adopted figure JSON out of generic manuscript sources and outbound source scopes", async () => {
  const f = await agentFixture();
  try {
    const manuscripts = new KernelManuscripts(f.k.database, f.k.projectId),
      created = await manuscripts.create({ requestId: "manuscript-figure-source-boundary", title: "Figure source boundary", language: "en", selected: theorySelection }),
      artifactId = "rart_22222222222222222222222222", revisionId = "rrev_22222222222222222222222222",
      figureRef = { artifactId, revisionId }, projection = figureProjection(2, "3"), figure = adoptedFigureDocument(figureRef, projection),
      marker = { kind: "descriptive_summary_point" as const, figureId: figure.figureId, draftId: figure.draftId, documentDigest: kernelHash(figure),
        specDigest: kernelHash(figure.spec), plotDataDigest: figure.plotData.plotDataDigest, sourceRefs: [figure.spec.source.ref], target: figureRef },
      version = { figureId: figure.figureId, draftId: figure.draftId, artifactId, revisionId, currentRevisionId: revisionId, isCurrent: true,
        title: figure.spec.title, caption: figure.spec.caption, altText: figure.spec.altText, svgDigest: figure.assets.svg.digest, svgBytes: figure.assets.svg.bytes,
        pngDigest: figure.assets.png.digest, pngBytes: figure.assets.png.bytes, pngWidth: figure.assets.png.width, pngHeight: figure.assets.png.height,
        available: true, status: "current" as const, reason: null },
      internal = manuscripts as unknown as {
        adoptedFigure(ref: typeof figureRef): { read: { document: FigureDocument; adoption: { receiptId: string } }; figure: FigureDocument; resultRefs: ResultsSourceRef[]; resultSources: ResultsSourceProjection[]; bindings: ResultsNumericBinding[] };
        readSourceRef(ref: MaterialSourceRef): ReturnType<typeof manuscripts.materials.read>;
      }, sourceRef = parseMaterialSourceRef(f.source.sourceRef), originalRead = internal.readSourceRef.bind(manuscripts), sourceArtifact = {
        id: artifactId, kind: "analysis", title: "Figure draft.json", activeRevisionId: revisionId,
        revisions: [{ id: revisionId, managedMaterial: { availability: "parsed", figure: marker } }],
      };
    internal.adoptedFigure = () => ({
      read: { document: figure, adoption: { receiptId: "figure-receipt" } }, figure,
      resultRefs: [figure.spec.source.ref], resultSources: [figure.spec.source.projection],
      bindings: figure.plotData.points.flatMap((point) => [point.binding, point.standardDeviationBinding].filter((binding): binding is ResultsNumericBinding => binding !== null)),
    });
    (manuscripts.figures as unknown as { listAdopted(): { versions: typeof version[] } }).listAdopted = () => ({ versions: [version] });
    const materialList = manuscripts.materials as unknown as { list(): ReturnType<typeof manuscripts.materials.list> }, baseList = materialList.list.bind(manuscripts.materials);
    materialList.list = () => {
      const current = baseList();
      return { ...current, artifacts: [...current.artifacts, sourceArtifact as unknown as (typeof current.artifacts)[number]] };
    };
    expect(manuscripts.list().sources.filter((choice) => choice.artifactId === artifactId && choice.revisionId === revisionId).map((choice) => choice.kind)).toEqual(["figure"]);

    internal.readSourceRef = (ref) => {
      const exact = originalRead(ref);
      return { ...exact, material: { ...exact.material, figure: marker } };
    };
    const methodsBlock = requiredBlock(requiredSection(created.manuscript, "methods"));
    expect(() => manuscripts.draftInput({
      manuscriptId: created.manuscript.manuscriptId, draftId: created.manuscript.draftId, blockIds: [methodsBlock.id], contextBlockIds: [],
      editKind: "expression", instruction: "Revise the selected methods block", selectedSources: [sourceRef], selectedResults: [], confirmed: true,
    })).toThrow();
  } finally { await f.close(); }
});

function requiredSection(document: ManuscriptDocument, kind: ManuscriptSection["kind"]): ManuscriptSection {
  const section = document.sections.find((item) => item.kind === kind);
  if (!section) throw Error(`manuscript_${kind}_section_missing`);
  return section;
}

function requiredBlock(section: ManuscriptSection, index = 0): ManuscriptBlock {
  const block = section.blocks[index];
  if (!block) throw Error(`manuscript_${section.kind}_block_missing`);
  return block;
}

it("rejects model edits outside the explicitly frozen manuscript block scope", () => {
  const payload = {
    schemaVersion: "1.0.0",
    kind: "manuscript_draft",
    workflowRevision: 1,
    blocks: [{ id: "abstract-block", text: "A bounded theoretical comparison.", editKind: "expression" }],
  };
  expect(() => parseManuscriptDraftPayload(payload, {
    workflowRevision: 1,
    blockIds: ["introduction-block"],
    editKind: "expression",
  })).toThrow();
});

it("keeps stable block identities and author text across reorder, reopen and adoption", async () => {
  const f = await agentFixture();
  try {
    const manuscripts = new KernelManuscripts(f.k.database, f.k.projectId);
    const created = await manuscripts.create({
      requestId: "manuscript-theory-only",
      title: "Comparing bounded theoretical arguments",
      language: "en",
      selected: theorySelection,
    });
    const methodsBlocks = requiredSection(created.manuscript, "methods").blocks, resultsBlocks = requiredSection(created.manuscript, "results").blocks;
    expect(methodsBlocks.some((block) => block.basis === "missing" && block.text.includes("plan"))).toBe(true);
    expect(resultsBlocks.some((block) => block.basis === "missing")).toBe(true);

    const abstract = created.manuscript.sections.find((section) => section.kind === "abstract");
    if (!abstract?.blocks[0]) throw Error("manuscript_abstract_placeholder_missing");
    const abstractBlockId = abstract.blocks[0].id;
    expect(() => manuscripts.draftInput({ manuscriptId: created.manuscript.manuscriptId, draftId: created.manuscript.draftId,
      blockIds: [abstractBlockId], contextBlockIds: [], editKind: "expression", instruction: "Write an abstract from the current body",
      selectedSources: [], selectedResults: [], confirmed: true })).toThrow("abstract_body_context_required");
    const discussion = created.manuscript.sections.find((section) => section.kind === "discussion")?.blocks[0];
    if (!discussion) throw Error("manuscript_discussion_placeholder_missing");
    const authored = await manuscripts.save({
      manuscriptId: created.manuscript.manuscriptId,
      draftId: created.manuscript.draftId,
      requestId: "manuscript-author-edit",
      edits: [{ blockId: abstract.blocks[0].id, text: "This paper compares a bounded set of arguments without claiming empirical effects." },
        { blockId: discussion.id, text: "The comparison distinguishes conceptual premises from empirical observations; its claims remain bounded by the selected arguments." }],
      sectionOrder: [...created.manuscript.sections.map((section) => section.id)].reverse(),
    });
    expect(authored.manuscript.sections.map((section) => section.id)).toEqual(
      [...created.manuscript.sections.map((section) => section.id)].reverse(),
    );
    const abstractInput = manuscripts.draftInput({ manuscriptId: authored.manuscript.manuscriptId, draftId: authored.manuscript.draftId,
      blockIds: [abstract.blocks[0].id], contextBlockIds: [discussion.id], editKind: "expression", instruction: "Summarize the selected current body only",
      selectedSources: [], selectedResults: [], confirmed: true });
    expect(abstractInput.workflow.config.draftId).toBe(authored.manuscript.draftId);
    expect(abstractInput.workflow.config.contextBlocks[0]?.id).toBe(discussion.id);
    const reopened = new KernelManuscripts(f.k.database, f.k.projectId).read({
      manuscriptId: created.manuscript.manuscriptId,
      draftId: authored.manuscript.draftId,
    });
    expect(reopened.manuscript.sections.flatMap((section) => section.blocks).find((block) => block.id === abstract.blocks[0]?.id)?.text)
      .toContain("without claiming empirical effects");
    expect(reopened.markdown).toContain("## Abstract");

    const prepared = await f.k.manuscriptPrepareAdoption({
      manuscriptId: created.manuscript.manuscriptId,
      draftId: authored.manuscript.draftId,
      previewHash: authored.previewHash,
      requestId: "manuscript-adopt-theory",
      reason: "Register this locally authored theoretical manuscript.",
      target: null,
    }, f.cap);
    const review = prepared.review;
    const effect = review.effectDraft;
    if (!effect?.authorityCommandId) throw Error("manuscript_review_effect_missing");
    expect(effect.payload).toMatchObject({ kind: "register_material", artifactKind: "manuscript" });
    const receipt = f.k.commitEffect(review.id, review.version, effect.previewHash, effect.authorityCommandId, f.cap);
    const adopted = await f.k.manuscriptRecordAdoption({
      manuscriptId: created.manuscript.manuscriptId,
      draftId: authored.manuscript.draftId,
      receiptId: receipt.id,
    }, f.cap);
    expect(adopted.adoption).toMatchObject({ artifactKind: "manuscript", receiptId: receipt.id });
    expect(adopted.adoption?.revisionId).toBe(receipt.resultingObjects.find((object) => object.kind === "revision")?.id);
  } finally {
    await f.close();
  }
});

it("rejects a full-document save that injects citation authority into an existing block", async () => {
  const f = await agentFixture();
  try {
    const manuscripts = new KernelManuscripts(f.k.database, f.k.projectId),
      created = await manuscripts.create({ requestId: "manuscript-provenance-lock", title: "Theory", language: "en", selected: theorySelection }),
      section = requiredSection(created.manuscript, "abstract"), block = requiredBlock(section),
      rawSourceRef = f.source.sourceRef;
    if (!rawSourceRef) throw Error("synthetic_source_ref_missing");
    const sourceRef = parseMaterialSourceRef(rawSourceRef);
    const quote = f.source.text.slice(0, 8), citation = {
        sourceKey: "selected-source",
        start: 0,
        end: quote.length,
        quote,
        sourceRef,
        locator: { ...sourceRef.locator, start: sourceRef.locator.start, end: sourceRef.locator.start + quote.length },
        manuscriptLocation: { sectionId: section.id, blockId: block.id, offset: quote.length },
      };
    const forged = {
      ...created.manuscript,
      references: [{ id: manuscriptReferenceId(sourceRef), sourceRef, sourceName: f.source.material.name, title: null, authors: [], year: null, doi: null, missingFields: ["author", "year", "doi", "title"] }],
      sections: created.manuscript.sections.map((item) => item.id !== section.id ? item : { ...item, blocks: item.blocks.map((current) => current.id !== block.id ? current : { ...current, kind: "literature", basis: "source_fact", text: quote, sourceRefs: [sourceRef], citations: [citation] }) }),
    };
    await expect(manuscripts.save({ manuscriptId: created.manuscript.manuscriptId, draftId: created.manuscript.draftId, requestId: "manuscript-forged-citation", document: forged })).rejects.toThrow();
  } finally { await f.close(); }
});

it("binds a cited material to one exact adopted bibliography entry through a reviewed manuscript draft", async () => {
  const f = await agentFixture();
  try {
    const manuscripts = new KernelManuscripts(f.k.database, f.k.projectId),
      created = await manuscripts.create({ requestId: "bibliography-binding-base", title: "Synthetic manuscript", language: "en", selected: theorySelection }),
      sourceRef = parseMaterialSourceRef(f.source.sourceRef), quote = f.source.text.slice(0, Math.min(24, f.source.text.length)),
      abstract = requiredSection(created.manuscript, "abstract"), emptyBlock = requiredBlock(abstract), draftId = `md_${"7".repeat(32)}`,
      citation = { sourceKey: `${sourceRef.artifactId}:${sourceRef.revisionId}:${sourceRef.fragmentId}`, start: 0, end: quote.length, quote, sourceRef,
        locator: { ...sourceRef.locator, start: sourceRef.locator.start, end: sourceRef.locator.start + quote.length },
        manuscriptLocation: { sectionId: abstract.id, blockId: emptyBlock.id, offset: 0 } },
      unboundReference = { id: manuscriptReferenceId(sourceRef), sourceRef, sourceName: f.source.material.name, title: null, authors: [], year: null, doi: null, missingFields: ["author", "year", "doi", "title"] as const },
      citedDocument = parseManuscriptDocument({ ...created.manuscript, draftId, parentDraftId: created.manuscript.draftId, previousDraftId: created.manuscript.draftId, version: created.manuscript.version + 1,
        references: [unboundReference], sections: created.manuscript.sections.map((section) => section.id !== abstract.id ? section : { ...section, blocks: section.blocks.map((block) => block.id !== emptyBlock.id ? block :
          { ...block, kind: "literature" as const, text: quote, basis: "source_fact" as const, sourceRefs: [sourceRef], citations: [citation] }) }) }, f.k.projectId),
      citedRequest = `manuscript:draft:${citedDocument.manuscriptId}:${citedDocument.draftId}`;
    await (manuscripts as unknown as { materials: { intake(input: unknown): Promise<unknown> } }).materials.intake({ requestId: citedRequest, name: "Synthetic cited draft.json", mode: "text", text: JSON.stringify(citedDocument), derivedFromCandidateIds: [f.source.material.candidateId] });

    const imported = importBibliography("bibtex", "@article{synthetic, title={中文合成研究}, author={{世界卫生组织} and 王, 小明}, year={2024}, journal={合成期刊}, volume={2}}\n@book{synthetic, title={相同 key 的冲突条目}, author={Research Group}}");
    const bibCandidate = await f.k.intakeMaterial({ requestId: "bibliography-binding-library", name: "书目记录.json", mode: "text", text: JSON.stringify(imported) }, f.cap),
      review = f.k.createReview("Adopt synthetic bibliography", f.cap), ready = await f.k.skipAssessment(review.id, review.version, f.cap),
      prepared = f.k.prepareEffect(ready.id, ready.version, { kind: "register_material", candidateId: bibCandidate.id, reason: "Synthetic bibliography fixture" }, f.cap),
      effect = prepared.effectDraft;
    if (!effect?.authorityCommandId) throw Error("adopted_bibliography_effect_missing");
    f.k.commitEffect(prepared.id, prepared.version, effect.previewHash, effect.authorityCommandId, f.cap);
    const artifact = f.k.materials(f.cap).artifacts.find((item) => item.revisions.some((revision) => revision.managedMaterial?.candidateId === bibCandidate.id)),
      bibRevision = artifact?.revisions.find((revision) => revision.managedMaterial?.candidateId === bibCandidate.id);
    if (!artifact || !bibRevision) throw Error("adopted_bibliography_fixture_missing");

    const choices = manuscripts.bibliographyChoices({ manuscriptId: citedDocument.manuscriptId, draftId: citedDocument.draftId }),
      entry = imported.entries[0];
    if (!entry) throw Error("bibliography_entry_fixture_missing");
    expect(choices.references[0]?.current).toBeNull();
    expect(choices.bibliographies).toHaveLength(1);
    expect(choices.bibliographies[0]?.entries.find((item) => item.entry.id === entry.id)?.conflicts.map((item) => item.kind)).toContain("citekey_conflict");
    const selection = [{ referenceId: unboundReference.id, bibliographyArtifactId: artifact.id, bibliographyRevisionId: bibRevision.id, entryId: entry.id, reason: "The adopted bibliography entry represents the cited source file." }],
      preview = manuscripts.bibliographyPreview({ manuscriptId: citedDocument.manuscriptId, draftId: citedDocument.draftId, selections: selection });
    expect(preview.diff[0]).toMatchObject({ sourceRef, before: null, after: { projection: { authors: ["世界卫生组织", "王, 小明"], year: 2024, title: "中文合成研究", doi: null } } });
    const binding = preview.diff[0]?.after.binding;
    expect(binding).toMatchObject({ artifactId: artifact.id, revisionId: bibRevision.id, entryId: entry.id, entryDigest: entry.contentDigest });
    expect(binding?.adoptionReceiptId).toMatch(/^rrcp_/u);
    await expect(manuscripts.bibliographySave({ manuscriptId: citedDocument.manuscriptId, draftId: citedDocument.draftId, requestId: "bibliography-binding-stale", previewHash: "0".repeat(64), selections: selection })).rejects.toThrow();
    const saveInput = { manuscriptId: citedDocument.manuscriptId, draftId: citedDocument.draftId, requestId: "bibliography-binding-save", previewHash: preview.previewHash, selections: selection },
      saved = await manuscripts.bibliographySave(saveInput), repeated = await manuscripts.bibliographySave(saveInput), reopened = new KernelManuscripts(f.k.database, f.k.projectId).read({ manuscriptId: citedDocument.manuscriptId, draftId: saved.manuscript.draftId }),
      reference = reopened.manuscript.references[0], block = requiredBlock(requiredSection(reopened.manuscript, "abstract"));
    expect(repeated.manuscript.draftId).toBe(saved.manuscript.draftId);
    expect(reference).toMatchObject({ title: "中文合成研究", authors: ["世界卫生组织", "王, 小明"], year: 2024, doi: null, bibliographyBinding: preview.diff[0]?.after.binding });
    expect(reference?.missingFields).toEqual(["doi"]);
    expect(block.citations).toEqual(citedDocument.sections.find((section) => section.id === abstract.id)?.blocks.find((item) => item.id === emptyBlock.id)?.citations);
    expect(reopened.markdown).toContain("书目对应 / Bibliography binding");
    expect(reopened.markdown).toContain("中文合成研究");
    const manuscriptReview = await f.k.manuscriptPrepareAdoption({ manuscriptId: saved.manuscript.manuscriptId, draftId: saved.manuscript.draftId,
      previewHash: saved.previewHash, requestId: "bibliography-binding-review", reason: "Adopt the exact synthetic bibliography binding.", target: null }, f.cap), manuscriptEffect = manuscriptReview.review.effectDraft;
    if (!manuscriptEffect?.authorityCommandId) throw Error("bibliography_binding_review_effect_missing");
    const manuscriptReceipt = f.k.commitEffect(manuscriptReview.review.id, manuscriptReview.review.version, manuscriptEffect.previewHash, manuscriptEffect.authorityCommandId, f.cap);
    await f.k.manuscriptRecordAdoption({ manuscriptId: saved.manuscript.manuscriptId, draftId: saved.manuscript.draftId, receiptId: manuscriptReceipt.id }, f.cap);
    expect((await manuscripts.bibliographySave(saveInput)).manuscript.draftId).toBe(saved.manuscript.draftId);
    await expect(manuscripts.save({ manuscriptId: saved.manuscript.manuscriptId, draftId: saved.manuscript.draftId, requestId: "bibliography-forge-generic-save",
      document: { ...saved.manuscript, references: [{ ...reference, title: "Renderer supplied lie" }] } })).rejects.toThrow();
    const projection = reference?.bibliographyProjection;
    if (!reference || !projection) throw Error("verified_bibliography_projection_missing");
    await expect(manuscripts.save({ manuscriptId: saved.manuscript.manuscriptId, draftId: saved.manuscript.draftId, requestId: "bibliography-forge-valid-shape",
      document: { ...saved.manuscript, references: [{ ...reference, title: "Renderer supplied lie", bibliographyProjection: { ...projection, title: "Renderer supplied lie" } }] } }))
      .rejects.toMatchObject({ code: "manuscript_binding_changed" });
    const pending = await f.k.intakeMaterial({ requestId: "bibliography-binding-pending", name: "Pending bibliography.json", mode: "text", text: JSON.stringify(imported) }, f.cap);
    expect(pending.id).not.toBe(bibCandidate.id);
    expect(manuscripts.bibliographyChoices({ manuscriptId: citedDocument.manuscriptId, draftId: saved.manuscript.draftId }).bibliographies).toHaveLength(1);
  } finally { await f.close(); }
});

it("selectively updates one bibliography binding and retains the unselected reference, source snippets, and author blocks", async () => {
  const f = await agentFixture();
  try {
    const manuscripts = new KernelManuscripts(f.k.database, f.k.projectId), created = await manuscripts.create({ requestId: "bibliography-selective-base", title: "Selective bibliography update", language: "en", selected: theorySelection });
    const secondSourceCandidate = await f.k.intakeMaterial({ requestId: "bibliography-selective-source-b", name: "Source-B.md", mode: "text", text: "A second synthetic source describes an independent observation in a separate group." }, f.cap),
      sourceReview = f.k.createReview("Adopt second synthetic source", f.cap), sourceReady = await f.k.skipAssessment(sourceReview.id, sourceReview.version, f.cap),
      sourcePrepared = f.k.prepareEffect(sourceReady.id, sourceReady.version, { kind: "register_material", candidateId: secondSourceCandidate.id, reason: "Register the second synthetic citation source." }, f.cap), sourceEffect = sourcePrepared.effectDraft;
    if (!sourceEffect?.authorityCommandId) throw Error("second_source_effect_missing");
    f.k.commitEffect(sourcePrepared.id, sourcePrepared.version, sourceEffect.previewHash, sourceEffect.authorityCommandId, f.cap);
    const secondArtifact = f.k.materials(f.cap).artifacts.find((item) => item.revisions.some((revision) => revision.managedMaterial?.candidateId === secondSourceCandidate.id)),
      secondRevision = secondArtifact?.revisions.find((revision) => revision.managedMaterial?.candidateId === secondSourceCandidate.id);
    if (!secondArtifact || !secondRevision) throw Error("second_source_artifact_missing");
    const secondFull = f.k.readMaterialSource({ artifactId: secondArtifact.id, revisionId: secondRevision.id }, f.cap), secondFragment = secondFull.fragments[0];
    if (!secondFragment) throw Error("second_source_fragment_missing");
    const sourceA = parseMaterialSourceRef(f.source.sourceRef), sourceBRead = f.k.readMaterialSource({ artifactId: secondArtifact.id, revisionId: secondRevision.id, fragmentId: secondFragment.id }, f.cap),
      sourceB = parseMaterialSourceRef(sourceBRead.sourceRef), quoteA = f.source.text.slice(0, 28), quoteA2 = f.source.text.slice(32, 48), quoteB = sourceBRead.text.slice(0, 31),
      abstract = requiredSection(created.manuscript, "abstract"), baseBlock = requiredBlock(abstract), text = `${quoteA}\n${quoteA2}\n${quoteB}`;
    const citation = (sourceRef: MaterialSourceRef, quote: string, start: number, manuscriptOffset: number) => ({
      sourceKey: `${sourceRef.artifactId}:${sourceRef.revisionId}:${sourceRef.fragmentId}`, start, end: start + quote.length, quote, sourceRef,
      locator: { ...sourceRef.locator, start: sourceRef.locator.start + start, end: sourceRef.locator.start + start + quote.length },
      manuscriptLocation: { sectionId: abstract.id, blockId: baseBlock.id, offset: manuscriptOffset },
    });
    const referenceA = { id: manuscriptReferenceId(sourceA), sourceRef: sourceA, sourceName: f.source.material.name, title: null, authors: [], year: null, doi: null, missingFields: ["author", "year", "doi", "title"] as const },
      referenceB = { id: manuscriptReferenceId(sourceB), sourceRef: sourceB, sourceName: secondArtifact.title, title: null, authors: [], year: null, doi: null, missingFields: ["author", "year", "doi", "title"] as const },
      citedDocument = parseManuscriptDocument({ ...created.manuscript, draftId: `md_${"8".repeat(32)}`, parentDraftId: created.manuscript.draftId, previousDraftId: created.manuscript.draftId, version: created.manuscript.version + 1,
        references: [referenceA, referenceB], sections: created.manuscript.sections.map((section) => section.id !== abstract.id ? section : { ...section, blocks: section.blocks.map((block) => block.id !== baseBlock.id ? block :
          { ...block, kind: "literature" as const, basis: "source_fact" as const, text, sourceRefs: [sourceA, sourceB], citations: [citation(sourceA, quoteA, 0, 0), citation(sourceA, quoteA2, 32, quoteA.length + 1), citation(sourceB, quoteB, 0, quoteA.length + quoteA2.length + 2)] }) }) }, f.k.projectId);
    await (manuscripts as unknown as { materials: { intake(input: unknown): Promise<unknown> } }).materials.intake({ requestId: `manuscript:draft:${citedDocument.manuscriptId}:${citedDocument.draftId}`, name: "Synthetic multi-source cited draft.json", mode: "text", text: JSON.stringify(citedDocument), derivedFromCandidateIds: [f.source.material.candidateId, secondSourceCandidate.id] });

    const initialBundle = importBibliography("bibtex", "@article{alpha, title={Alpha synthetic study}, author={Smith, Jane}, year={2022}, doi={10.1234/alpha}, journal={Journal A}}\n@article{beta, title={Beta synthetic study}, author={Research Group}, year={2020}, doi={10.1234/beta}, journal={Journal B}}"),
      bibliographyCandidate = await f.k.intakeMaterial({ requestId: "bibliography-selective-v1", name: "Synthetic bibliography.json", mode: "text", text: JSON.stringify(initialBundle) }, f.cap),
      bibliographyReview = f.k.createReview("Adopt first synthetic bibliography", f.cap), bibliographyReady = await f.k.skipAssessment(bibliographyReview.id, bibliographyReview.version, f.cap),
      bibliographyPrepared = f.k.prepareEffect(bibliographyReady.id, bibliographyReady.version, { kind: "register_material", candidateId: bibliographyCandidate.id, reason: "Register the first synthetic bibliography version." }, f.cap), bibliographyEffect = bibliographyPrepared.effectDraft;
    if (!bibliographyEffect?.authorityCommandId) throw Error("bibliography_v1_effect_missing");
    f.k.commitEffect(bibliographyPrepared.id, bibliographyPrepared.version, bibliographyEffect.previewHash, bibliographyEffect.authorityCommandId, f.cap);
    const bibliographyArtifact = f.k.materials(f.cap).artifacts.find((item) => item.revisions.some((revision) => revision.managedMaterial?.candidateId === bibliographyCandidate.id)),
      bibliographyRevision = bibliographyArtifact?.revisions.find((revision) => revision.managedMaterial?.candidateId === bibliographyCandidate.id), alpha = initialBundle.entries.find((entry) => entry.citekey === "alpha"), beta = initialBundle.entries.find((entry) => entry.citekey === "beta");
    if (!bibliographyArtifact || !bibliographyRevision || !alpha || !beta) throw Error("bibliography_v1_records_missing");
    const originalSelections = [
      { referenceId: referenceA.id, bibliographyArtifactId: bibliographyArtifact.id, bibliographyRevisionId: bibliographyRevision.id, entryId: alpha.id, reason: "The selected source file is the Alpha work." },
      { referenceId: referenceB.id, bibliographyArtifactId: bibliographyArtifact.id, bibliographyRevisionId: bibliographyRevision.id, entryId: beta.id, reason: "The selected source file is the Beta work." },
    ], originalPreview = manuscripts.bibliographyPreview({ manuscriptId: citedDocument.manuscriptId, draftId: citedDocument.draftId, selections: originalSelections }),
      originalSaved = await manuscripts.bibliographySave({ manuscriptId: citedDocument.manuscriptId, draftId: citedDocument.draftId, requestId: "bibliography-selective-v1-draft", previewHash: originalPreview.previewHash, selections: originalSelections });
    expect(originalSaved.manuscript.references).toHaveLength(2);
    expect(originalSaved.manuscript.sections).toEqual(citedDocument.sections);
    const selectedBlock = requiredBlock(requiredSection(originalSaved.manuscript, "abstract"));
    expect(selectedBlock.text).toBe(text);
    expect(selectedBlock.citations.map((item) => item.sourceRef)).toEqual([sourceA, sourceA, sourceB]);
    const manuscriptReview = await f.k.manuscriptPrepareAdoption({ manuscriptId: originalSaved.manuscript.manuscriptId, draftId: originalSaved.manuscript.draftId,
      previewHash: originalSaved.previewHash, requestId: "bibliography-selective-v1-review", reason: "Adopt the synthetic manuscript with its chosen bibliography entries.", target: null }, f.cap),
      manuscriptEffect = manuscriptReview.review.effectDraft;
    if (!manuscriptEffect?.authorityCommandId) throw Error("bibliography_v1_manuscript_effect_missing");
    const manuscriptReceipt = f.k.commitEffect(manuscriptReview.review.id, manuscriptReview.review.version, manuscriptEffect.previewHash, manuscriptEffect.authorityCommandId, f.cap);
    await f.k.manuscriptRecordAdoption({ manuscriptId: originalSaved.manuscript.manuscriptId, draftId: originalSaved.manuscript.draftId, receiptId: manuscriptReceipt.id }, f.cap);

    const updatedBundle = importBibliography("bibtex", "@article{alpha, title={Alpha synthetic study, revised}, author={Smith, Jane}, year={2022}, doi={10.1234/alpha}, journal={Journal A}}\n@article{beta, title={Beta synthetic study}, author={Research Group}, year={2020}, doi={10.1234/beta}, journal={Journal B}}"),
      updatedCandidate = await f.k.intakeMaterial({ requestId: "bibliography-selective-v2", name: "Synthetic bibliography.json", mode: "text", text: JSON.stringify(updatedBundle) }, f.cap),
      updateReview = f.k.createReview("Adopt revised synthetic bibliography", f.cap), updateReady = await f.k.skipAssessment(updateReview.id, updateReview.version, f.cap),
      updatePrepared = f.k.prepareEffect(updateReady.id, updateReady.version, { kind: "append_revision", candidateId: updatedCandidate.id, artifactId: bibliographyArtifact.id,
        expectedCurrentRevision: bibliographyRevision.id, reason: "Append a synthetic title correction while preserving the old bibliography version." }, f.cap), updateEffect = updatePrepared.effectDraft;
    if (!updateEffect?.authorityCommandId) throw Error("bibliography_v2_effect_missing");
    f.k.commitEffect(updatePrepared.id, updatePrepared.version, updateEffect.previewHash, updateEffect.authorityCommandId, f.cap);
    const updatedArtifact = f.k.materials(f.cap).artifacts.find((item) => item.id === bibliographyArtifact.id), updatedRevision = updatedArtifact?.revisions.find((item) => item.managedMaterial?.candidateId === updatedCandidate.id),
      revisedAlpha = updatedBundle.entries.find((entry) => entry.citekey === "alpha");
    if (!updatedArtifact || !updatedRevision || !revisedAlpha) throw Error("bibliography_v2_record_missing");
    const updateSelection = [{ referenceId: referenceA.id, bibliographyArtifactId: updatedArtifact.id, bibliographyRevisionId: updatedRevision.id, entryId: revisedAlpha.id,
      reason: "The revised Alpha entry corrects the selected work's title." }], choices = manuscripts.bibliographyChoices({ manuscriptId: originalSaved.manuscript.manuscriptId, draftId: originalSaved.manuscript.draftId });
    expect(choices.bibliographies.map((item) => item.revisionId)).toContain(bibliographyRevision.id);
    expect(choices.bibliographies.find((item) => item.revisionId === updatedRevision.id)?.current).toBe(true);
    const updatePreview = manuscripts.bibliographyPreview({ manuscriptId: originalSaved.manuscript.manuscriptId, draftId: originalSaved.manuscript.draftId, selections: updateSelection });
    expect(updatePreview.diff[0]).toMatchObject({ before: { projection: { title: "Alpha synthetic study" } }, after: { projection: { title: "Alpha synthetic study, revised" } } });
    const firstSelection = updateSelection[0];
    if (!firstSelection) throw Error("bibliography_update_selection_missing");
    expect(() => manuscripts.bibliographyPreview({ manuscriptId: originalSaved.manuscript.manuscriptId, draftId: originalSaved.manuscript.draftId,
      selections: [{ ...firstSelection, bibliographyArtifactId: bibliographyCandidate.id }] })).toThrow();
    expect(() => new KernelManuscripts(f.k.database, `rprj_${"0".repeat(24)}`).readBibliographyBinding(updatePreview.diff[0]?.after.binding)).toThrow();
    const updatedSaved = await manuscripts.bibliographySave({ manuscriptId: originalSaved.manuscript.manuscriptId, draftId: originalSaved.manuscript.draftId,
      requestId: "bibliography-selective-v2-draft", previewHash: updatePreview.previewHash, selections: updateSelection }), repeated = await manuscripts.bibliographySave({
        manuscriptId: originalSaved.manuscript.manuscriptId, draftId: originalSaved.manuscript.draftId, requestId: "bibliography-selective-v2-draft", previewHash: updatePreview.previewHash, selections: updateSelection });
    expect(repeated.manuscript.draftId).toBe(updatedSaved.manuscript.draftId);
    expect(updatedSaved.manuscript.sections).toEqual(originalSaved.manuscript.sections);
    const updatedA = updatedSaved.manuscript.references.find((reference) => reference.id === referenceA.id), unchangedB = updatedSaved.manuscript.references.find((reference) => reference.id === referenceB.id);
    expect(updatedA).toMatchObject({ title: "Alpha synthetic study, revised", bibliographyBinding: { revisionId: updatedRevision.id, entryId: revisedAlpha.id } });
    expect(unchangedB).toMatchObject({ title: "Beta synthetic study", bibliographyBinding: { revisionId: bibliographyRevision.id, entryId: beta.id } });
    expect(manuscripts.read({ manuscriptId: originalSaved.manuscript.manuscriptId, draftId: originalSaved.manuscript.draftId }).manuscript.references.find((reference) => reference.id === referenceA.id))
      .toMatchObject({ title: "Alpha synthetic study", bibliographyBinding: { revisionId: bibliographyRevision.id, entryId: alpha.id } });
    const updatedDraftCandidate = f.k.materials(f.cap).candidates.find((candidate) => candidate.material.name === "研究稿件.json" &&
      candidate.material.derivedFromCandidateIds?.includes(updatedCandidate.id));
    expect(updatedDraftCandidate?.material.derivedFromCandidateIds).toEqual(expect.arrayContaining([bibliographyCandidate.id, updatedCandidate.id]));
    const updatedReview = await f.k.manuscriptPrepareAdoption({ manuscriptId: updatedSaved.manuscript.manuscriptId, draftId: updatedSaved.manuscript.draftId,
      previewHash: updatedSaved.previewHash, requestId: "bibliography-selective-v2-review", reason: "Adopt the selectively updated synthetic manuscript.", target: null }, f.cap), updatedEffect = updatedReview.review.effectDraft;
    if (!updatedEffect?.authorityCommandId) throw Error("bibliography_v2_manuscript_effect_missing");
    const updatedReceipt = f.k.commitEffect(updatedReview.review.id, updatedReview.review.version, updatedEffect.previewHash, updatedEffect.authorityCommandId, f.cap);
    await f.k.manuscriptRecordAdoption({ manuscriptId: updatedSaved.manuscript.manuscriptId, draftId: updatedSaved.manuscript.draftId, receiptId: updatedReceipt.id }, f.cap);
    expect(manuscripts.read({ manuscriptId: updatedSaved.manuscript.manuscriptId, draftId: updatedSaved.manuscript.draftId }).adoption?.revisionId).toBe(updatedReceipt.resultingObjects.find((item) => item.kind === "revision")?.id);
    expect(() => manuscripts.bibliographyPreview({ manuscriptId: originalSaved.manuscript.manuscriptId, draftId: originalSaved.manuscript.draftId, selections: updateSelection })).toThrow();
  } finally { await f.close(); }
});

it("renders the generated bibliography in the user's references section and preserves its order", async () => {
  const f = await agentFixture();
  try {
    const created = await new KernelManuscripts(f.k.database, f.k.projectId).create({ requestId: "manuscript-reference-order", title: "A bilingual manuscript", language: "en", selected: theorySelection }),
      sourceRef = parseMaterialSourceRef(f.source.sourceRef), abstract = requiredSection(created.manuscript, "abstract"), refsSection = requiredSection(created.manuscript, "references"),
      quote = f.source.text.slice(0, 8), block = requiredBlock(abstract), citation = { sourceKey: `${sourceRef.artifactId}:${sourceRef.revisionId}:${sourceRef.fragmentId}`, start: 0, end: quote.length, quote, sourceRef, locator: { ...sourceRef.locator, start: sourceRef.locator.start, end: sourceRef.locator.start + quote.length }, manuscriptLocation: { sectionId: abstract.id, blockId: block.id, offset: block.text.length } },
      reference = { id: manuscriptReferenceId(sourceRef), sourceRef, sourceName: f.source.material.name, title: null, authors: [], year: null, doi: null, missingFields: ["author", "year", "doi", "title"] as const },
      sections = [
        { ...abstract, title: "Summary", blocks: [{ ...block, basis: "author_claim" as const, sourceRefs: [sourceRef], citations: [citation] }] },
        { ...refsSection, title: "Sources", blocks: [] },
        { ...requiredSection(created.manuscript, "discussion"), title: "Interpretation" },
      ], document = { ...created.manuscript, sections, references: [reference] }, markdown = renderManuscriptMarkdown(document),
      withoutReferences = renderManuscriptMarkdown({ ...document, sections: sections.filter((section) => section.kind !== "references") });
    expect(markdown.indexOf("## Summary")).toBeLessThan(markdown.indexOf("## Sources"));
    expect(markdown.indexOf("## Sources")).toBeLessThan(markdown.indexOf("## Interpretation"));
    expect(markdown).toContain("## Sources\n\n[1]");
    expect(markdown.match(/^## References$/gm)).toBeNull();
    expect(withoutReferences).toContain("## Required citation records (generated from cited sources)");
    expect(withoutReferences.match(/^## Required citation records/gm)).toHaveLength(1);
  } finally { await f.close(); }
});

it("adopts canonical refreshed Results bindings while requiring calibration for preserved author values", async () => {
  const f = await agentFixture();
  try {
    const manuscripts = new KernelManuscripts(f.k.database, f.k.projectId),
      created = await manuscripts.create({ requestId: "manuscript-results-refresh", title: "Results refresh", language: "en", selected: theorySelection }),
      binding = (id: string, sourceId: string, value: number): ResultsNumericBinding => ({
        id,
        sourceId,
        fieldPath: "summary.mean",
        metric: "mean",
        group: null,
        rawValue: value,
        displayValue: String(value),
        displayRule: "integer",
        denominator: { metric: "nonmissingRows", value: 2 },
        sampleDefinition: "All records with observed values",
        variable: "value",
        meaning: "Observed value",
        unit: null,
        methodConditions: { methodId: "descriptive-statistics", methodVersion: "1.0.0", missing: "exclude_value_keep_record", duplicates: "keep_all" },
      }),
      source = (sourceId: string): ResultsSourceProjection => ({
        sourceId,
        ref: { sourceKind: "analysis-job", projectId: f.k.projectId, runId: `run-${sourceId}` } as unknown as ResultsSourceRef,
        method: { id: "descriptive-statistics" },
      } as ResultsSourceProjection),
      oldSource = source("source-old"), newSource = source("source-new"),
      oldBinding = binding("binding-old", oldSource.sourceId, 2), newBinding = binding("binding-new", newSource.sourceId, 3),
      oldRevisionId = "rrev_old", newRevisionId = "rrev_new",
      oldSourceBlock = { id: "results-row", selected: true, sourceIds: [oldSource.sourceId], bindingIds: [oldBinding.id], text: "Mean: 2", kind: "observation", bindingStatus: "verified", updateStatus: "current" },
      newSourceBlock = { id: "results-row", selected: true, sourceIds: [newSource.sourceId], bindingIds: [newBinding.id], text: "Mean: 3", kind: "observation", bindingStatus: "verified", updateStatus: "current" },
      stubResults = (sourceBlock: typeof oldSourceBlock, projection: ResultsSourceProjection, resultBinding: ResultsNumericBinding) => ({
        document: { blocks: [sourceBlock], sources: [projection], bindings: [resultBinding] },
      }),
      internals = manuscripts as unknown as {
        readResultsMaterial(ref: { artifactId: string; revisionId: string }): { results: ReturnType<typeof stubResults> };
        resultReplacement(previous: ManuscriptBlock, materialRef: { artifactId: string; revisionId: string }, resolution?: "replace"): { block: ManuscriptBlock };
      };
    internals.readResultsMaterial = (ref) => ({ results: ref.revisionId === oldRevisionId ? stubResults(oldSourceBlock, oldSource, oldBinding) : stubResults(newSourceBlock, newSource, newBinding) });
    const abstract = created.manuscript.sections.find((section) => section.kind === "abstract");
    if (!abstract?.blocks[0]) throw Error("manuscript_results_test_block_missing");
    const previous: ManuscriptBlock = {
      ...abstract.blocks[0],
      kind: "results",
      basis: "executed_fact",
      text: oldSourceBlock.text,
      resultRefs: [oldSource.ref],
      resultSources: [oldSource],
      bindings: [oldBinding],
      bindingStatus: "verified",
      updateStatus: "current",
      sourceBlockId: oldSourceBlock.id,
      resultMaterialRef: { artifactId: "rart_results", revisionId: oldRevisionId },
    };
    const target = { artifactId: "rart_results", revisionId: newRevisionId };
    const canonical = internals.resultReplacement(previous, target).block;
    expect(canonical).toMatchObject({ text: "Mean: 3", bindingStatus: "verified", updateStatus: "current" });
    const authored = internals.resultReplacement({ ...previous, text: "Mean: 99" }, target).block;
    expect(authored).toMatchObject({ text: "Mean: 99", bindingStatus: "needs_calibration", updateStatus: "needs_calibration" });
    const replaced = internals.resultReplacement({ ...previous, text: "Mean: 99" }, target, "replace").block;
    expect(replaced).toMatchObject({ text: "Mean: 3", bindingStatus: "verified", updateStatus: "current" });
  } finally {
    await f.close();
  }
});

it("tracks and selectively relocates a citation only when the exact quote has one new source location", async () => {
  const f = await agentFixture();
  try {
    const manuscripts = new KernelManuscripts(f.k.database, f.k.projectId), sourceRef = parseMaterialSourceRef(f.source.sourceRef), created = await manuscripts.create({ requestId: "manuscript-source-version", title: "Source version tracking", language: "en", selected: theorySelection }),
      quote = "A survey observed a correlation in 120 participants.", abstract = requiredSection(created.manuscript, "abstract"), baseBlock = requiredBlock(abstract);
    const nextCandidate = await f.k.intakeMaterial({ requestId: "source-a-next-version", name: "Source-A.md", mode: "text", text: `${quote} A new version note.` }, f.cap), assessment = f.k.createReview("Append a synthetic source revision", f.cap), ready = await f.k.skipAssessment(assessment.id, assessment.version, f.cap), prepared = f.k.prepareEffect(ready.id, ready.version, { kind: "append_revision", candidateId: nextCandidate.id, artifactId: sourceRef.artifactId, expectedCurrentRevision: sourceRef.revisionId, reason: "Synthetic source update" }, f.cap), effect = prepared.effectDraft;
    if (!effect?.authorityCommandId) throw Error("source_revision_effect_missing");
    const receipt = f.k.commitEffect(prepared.id, prepared.version, effect.previewHash, effect.authorityCommandId, f.cap), nextRevisionId = receipt.resultingObjects.find((item) => item.kind === "revision")?.id;
    if (!nextRevisionId) throw Error("source_revision_missing");
    const blockId = baseBlock.id, citation = { sourceKey: `${sourceRef.artifactId}:${sourceRef.revisionId}:${sourceRef.fragmentId}`, start: 0, end: quote.length, quote, sourceRef, locator: { ...sourceRef.locator, start: sourceRef.locator.start, end: sourceRef.locator.start + quote.length }, manuscriptLocation: { sectionId: abstract.id, blockId, offset: quote.length } },
      reference = { id: manuscriptReferenceId(sourceRef), sourceRef, sourceName: f.source.material.name, title: null, authors: [], year: null, doi: null, missingFields: ["author", "year", "doi", "title"] as const }, draftId = `md_${"a".repeat(32)}`,
      document = { ...created.manuscript, draftId, parentDraftId: created.manuscript.draftId, previousDraftId: created.manuscript.draftId, version: created.manuscript.version + 1, references: [reference], sections: created.manuscript.sections.map((section) => section.id !== abstract.id ? section : { ...section, blocks: section.blocks.map((block) => block.id !== blockId ? block : { ...block, kind: "literature" as const, basis: "source_fact" as const, text: quote, sourceRefs: [sourceRef], citations: [citation] }) }) };
    await manuscripts.materials.intake({ requestId: `manuscript:draft:${document.manuscriptId}:${draftId}`, name: "研究稿件.json", mode: "text", text: JSON.stringify(document) });
    const read = manuscripts.read({ manuscriptId: document.manuscriptId, draftId }), state = read.sourceStates.find((item) => item.kind === "source");
    expect(state).toMatchObject({ selectedRevisionId: sourceRef.revisionId, currentRevisionId: nextRevisionId, state: "newer_available", blockIds: [blockId] });
    const preview = manuscripts.checkUpdates({ manuscriptId: document.manuscriptId, draftId });
    expect(preview.affectedBlockIds).toContain(blockId);
    expect(preview.proposedDocument.sections.flatMap((section) => section.blocks).find((block) => block.id === blockId)?.citations[0]).toMatchObject({ quote, sourceRef: { artifactId: sourceRef.artifactId, revisionId: nextRevisionId } });
    const updated = await manuscripts.update({ manuscriptId: document.manuscriptId, draftId, requestId: "relocate-exact-source-quote", previewHash: preview.previewHash, blockIds: [blockId], sourceChoices: [{ kind: "source", artifactId: sourceRef.artifactId, revisionId: nextRevisionId }] });
    expect(updated.manuscript.sections.flatMap((section) => section.blocks).find((block) => block.id === blockId)?.citations[0]?.sourceRef.revisionId).toBe(nextRevisionId);
    expect(updated.manuscript.selection).toEqual({ ...theorySelection, revisionEvidence: [] });
  } finally { await f.close(); }
});

it("relocates an adopted literature citation to an appended source revision and keeps its review provenance", async () => {
  const f = await agentFixture(true);
  try {
    const selectedMaterial = f.scope.materials[0];
    if (!selectedMaterial) throw Error("synthetic_fixture_missing:selected-material");
    const workflow: WorkflowInput = {
      schemaVersion: "1.0.0",
      kind: "evidence_matrix",
      revision: 1,
      config: {
        question: "所选来源支持什么观察？",
        extractionGoal: "保留精确引文及其访问范围",
        screeningRunId: null,
        confirmed: true,
        materials: [{ artifactId: selectedMaterial.artifactId, revisionId: selectedMaterial.revisionId, providedScope: "full_text" }],
      },
    };
    const scope: AgentScope = { ...f.scope, materials: [selectedMaterial], tools: ["read_source", "save_candidate"], toolLimits: WORKFLOW_TOOL_LIMITS, workflow },
      run = f.runs.create({ requestId: "adopted-literature-source-remap", projectSessionId: "session-literature-source-remap", goal: "读取所选来源并保存精确证据矩阵", scope });
    f.runs.approve(run.id, run.revision, "synthetic-user");
    const fragmentId = selectedMaterial.fragmentIds[0];
    if (!fragmentId) throw Error("synthetic_fixture_missing:selected-fragment");
    const broker = new ToolBroker(f.runs, f.runs.claim(run.id, "literature-remap-fixture")),
      read = JSON.parse((await broker.call("literature-source-read", "read_source", { artifactId: selectedMaterial.artifactId, revisionId: selectedMaterial.revisionId, fragmentId, offset: 0, limit: 6000 })).text) as { sourceKey: string; text: string; sourceRef: MaterialSourceRef };
    const row = {
      id: "evidence", materialId: selectedMaterial.artifactId, concept: "参与者报告的观察", context: "合成材料", method: "未报告随机分配", finding: "来源描述相关观察", limitations: "不足以建立因果",
      citations: [{ sourceKey: read.sourceKey, start: 0, end: read.text.length, quote: read.text }], unverified: ["合成证据，不代表科学有效性核验"],
    }, saved = JSON.parse((await broker.call("literature-matrix-save", "save_candidate", { name: "evidence-matrix.json", text: JSON.stringify({ schemaVersion: "1.0.0", kind: "evidence_matrix", workflowRevision: 1, rows: [row] }), rootHandle: scope.candidateRootHandle, sources: [read.sourceKey] })).text) as { candidateId: string },
      input = { runId: run.id, candidateId: saved.candidateId }, view = f.k.literatureRead(input, f.cap), matrixDraft = await f.k.saveLiterature({ ...input, requestId: "save-adopted-literature-source-remap", expectedDraftId: null, edits: view.rows.map((item) => ({ id: item.id, selected: true, fields: item.fields, note: "保留原文访问范围" })) }, f.cap), matrixReview = await f.k.prepareLiterature({ ...input, draftId: requiredText(matrixDraft.draftId, "matrix-draft-id"), previewHash: matrixDraft.previewHash, reason: "采用合成引文作为稿件来源追溯测试", target: null }, f.cap),
      matrixEffect = matrixReview.effectDraft, matrixAuthority = requiredText(matrixEffect?.authorityCommandId, "matrix-adoption-command");
    f.k.commitEffect(matrixReview.id, matrixReview.version, matrixEffect?.previewHash ?? "", matrixAuthority, f.cap);
    const matrixArtifact = f.k.materials(f.cap).artifacts.find((artifact) => artifact.revisions.some((revision) => revision.managedMaterial?.literature?.runId === run.id && revision.managedMaterial.literature.kind === "evidence_matrix")),
      writingInput = f.k.literatureInput({ matrix: { artifactId: requiredText(matrixArtifact?.id, "matrix-artifact"), revisionId: requiredText(matrixArtifact?.activeRevisionId, "matrix-revision") }, entryIds: ["evidence"], question: "所选来源支持什么观察？", section: "相关研究", outbound: true }, f.cap),
      writingScope: AgentScope = { ...scope, materials: writingInput.materials, workflow: writingInput.workflow },
      writingRun = f.runs.create({ requestId: "synthetic-literature-prose-remap", projectSessionId: "session-literature-source-remap", goal: "受控夹具：将所选证据整理为综述正文", scope: writingScope });
    f.runs.approve(writingRun.id, writingRun.revision, "synthetic-user");
    const writingBroker = new ToolBroker(f.runs, f.runs.claim(writingRun.id, "literature-prose-remap-fixture"));
    for (const material of writingInput.materials) for (const fragment of material.fragmentIds) {
      await writingBroker.call(`writing-read-${material.artifactId}-${fragment}`, "read_source", { artifactId: material.artifactId, revisionId: material.revisionId, fragmentId: fragment, offset: 0, limit: 6000 });
    }
    const writingCandidate = JSON.parse((await writingBroker.call("literature-prose-save", "save_candidate", { name: "literature-draft.json", text: JSON.stringify({ schemaVersion: "1.0.0", kind: "literature_draft", workflowRevision: 1, blocks: [{ id: "review-paragraph", text: "所选来源报告相关观察，不能据此推断因果。", basis: "evidence", entryIds: ["evidence"], citations: row.citations, limitations: ["合成夹具只检验来源关系"] }] }), rootHandle: scope.candidateRootHandle, sources: [...writingBroker.sourceRefs.keys()] })).text) as { candidateId: string },
      writingIdentity = { runId: writingRun.id, candidateId: writingCandidate.candidateId }, writingView = f.k.literatureRead(writingIdentity, f.cap),
      literatureDraft = await f.k.saveLiterature({ ...writingIdentity, requestId: "save-prose-literature-source-remap", expectedDraftId: null, edits: writingView.rows.map((item) => ({ id: item.id, selected: true, text: item.text })) }, f.cap),
      review = await f.k.prepareLiterature({ ...writingIdentity, draftId: requiredText(literatureDraft.draftId, "literature-draft-id"), previewHash: literatureDraft.previewHash, reason: "采纳合成综述作为稿件来源追溯测试", target: null }, f.cap),
      literatureEffect = review.effectDraft, literatureAuthority = requiredText(literatureEffect?.authorityCommandId, "literature-adoption-command"), literatureReceipt = f.k.commitEffect(review.id, review.version, literatureEffect?.previewHash ?? "", literatureAuthority, f.cap),
      literatureArtifact = f.k.materials(f.cap).artifacts.find((artifact) => artifact.revisions.some((revision) => revision.managedMaterial?.literature?.runId === writingRun.id && revision.managedMaterial.literature.kind === "literature_draft")),
      literatureRevisionId = requiredText(literatureArtifact?.activeRevisionId, "adopted-literature-revision"), literatureArtifactId = requiredText(literatureArtifact?.id, "adopted-literature-artifact"),
      manuscripts = new KernelManuscripts(f.k.database, f.k.projectId), created = await manuscripts.create({ requestId: "source-remap-manuscript", title: "Adopted literature source update", language: "en", selected: { ...theorySelection, literature: { artifactId: literatureArtifactId, revisionId: literatureRevisionId } } }),
      block = requiredBlock(requiredSection(created.manuscript, "related_work")), oldCitation = block.citations[0], oldReference = oldCitation ? created.manuscript.references.find((reference) => reference.id === manuscriptReferenceId(oldCitation.sourceRef)) : undefined;
    if (!oldCitation || !oldReference) throw Error("adopted_literature_citation_missing");
    expect(oldReference.reviewMaterialRef).toEqual({ artifactId: literatureArtifactId, revisionId: literatureRevisionId });
    const appendedText = `A short new preface.\n\n${f.source.text}\n\nA new version note.`, nextCandidate = await f.k.intakeMaterial({ requestId: "append-source-for-literature-remap", name: "Source-A.md", mode: "text", text: appendedText }, f.cap), assessment = f.k.createReview("Append a synthetic source revision for literature remapping", f.cap), ready = await f.k.skipAssessment(assessment.id, assessment.version, f.cap), sourceReview = f.k.prepareEffect(ready.id, ready.version, { kind: "append_revision", candidateId: nextCandidate.id, artifactId: oldCitation.sourceRef.artifactId, expectedCurrentRevision: oldCitation.sourceRef.revisionId, reason: "核验已采用综述中的同句唯一重定位" }, f.cap), sourceEffect = sourceReview.effectDraft,
      sourceAuthority = requiredText(sourceEffect?.authorityCommandId, "source-remap-authority"), sourceReceipt = f.k.commitEffect(sourceReview.id, sourceReview.version, sourceEffect?.previewHash ?? "", sourceAuthority, f.cap), nextRevisionId = requiredText(sourceReceipt.resultingObjects.find((object) => object.kind === "revision")?.id, "source-remap-revision"),
      preview = manuscripts.checkUpdates({ manuscriptId: created.manuscript.manuscriptId, draftId: created.manuscript.draftId }), proposedBlock = preview.proposedDocument.sections.flatMap((section) => section.blocks).find((candidate) => candidate.id === block.id);
    expect(literatureReceipt.resultingObjects.some((object) => object.kind === "revision" && object.id === literatureRevisionId)).toBe(true);
    expect(preview.affectedBlockIds).toContain(block.id);
    expect(proposedBlock?.citations[0]).toMatchObject({ quote: oldCitation.quote, sourceRef: { artifactId: oldCitation.sourceRef.artifactId, revisionId: nextRevisionId } });
    const updated = await manuscripts.update({ manuscriptId: created.manuscript.manuscriptId, draftId: created.manuscript.draftId, requestId: "apply-literature-source-remap", previewHash: preview.previewHash, blockIds: [block.id], sourceChoices: [{ kind: "source", artifactId: oldCitation.sourceRef.artifactId, revisionId: nextRevisionId }] }),
      updatedBlock = updated.manuscript.sections.flatMap((section) => section.blocks).find((candidate) => candidate.id === block.id),
      updatedOldReference = updated.manuscript.references.find((reference) => reference.id === oldReference.id), updatedCitation = updatedBlock?.citations[0], updatedCitationReference = updatedCitation ? updated.manuscript.references.find((reference) => reference.id === manuscriptReferenceId(updatedCitation.sourceRef)) : undefined;
    expect(updatedBlock).toMatchObject({ sourceBlockId: block.sourceBlockId, literatureMaterialRef: { artifactId: literatureArtifactId, revisionId: literatureRevisionId } });
    expect(updatedCitation?.sourceRef).toMatchObject({ revisionId: nextRevisionId });
    expect(updatedCitation?.locator.start).toBeGreaterThan(oldCitation.locator.start);
    expect(updatedBlock?.citationRemaps).toHaveLength(1);
    expect(updatedOldReference).toEqual(oldReference);
    expect(updatedCitationReference?.reviewMaterialRef).toEqual(oldReference.reviewMaterialRef);
    expect(updatedCitationReference?.accessScope).toMatchObject({ readState: "unknown" });
    const prepared = await f.k.manuscriptPrepareAdoption({ manuscriptId: created.manuscript.manuscriptId, draftId: updated.manuscript.draftId, previewHash: updated.previewHash, requestId: "prepare-remapped-literature-manuscript", reason: "复核唯一重定位后的已采用文献来源", target: null }, f.cap);
    expect(prepared.review.effectDraft).toMatchObject({ payload: { kind: "register_material", artifactKind: "manuscript" } });
    if (!updatedBlock) throw Error("source_remap_block_missing");
    const remap = updatedBlock.citationRemaps?.[0];
    if (!remap) throw Error("source_remap_provenance_missing");
    const forgedDraftId = `md_${"c".repeat(32)}`, forgedDocument = {
      ...updated.manuscript,
      draftId: forgedDraftId,
      parentDraftId: updated.manuscript.draftId,
      previousDraftId: updated.manuscript.draftId,
      version: updated.manuscript.version + 1,
      sections: updated.manuscript.sections.map((section) => ({ ...section, blocks: section.blocks.map((candidate) => candidate.id !== updatedBlock.id ? candidate : { ...candidate, citationRemaps: [{ from: remap.to, to: remap.to }] }) })),
    };
    await manuscripts.materials.intake({ requestId: `manuscript:draft:${created.manuscript.manuscriptId}:${forgedDraftId}`, name: "研究稿件.json", mode: "text", text: JSON.stringify(forgedDocument) });
    expect(() => manuscripts.prepare({ manuscriptId: created.manuscript.manuscriptId, draftId: forgedDraftId })).toThrow("quote_mismatch");
  } finally {
    await f.close();
  }
});

function requiredText(value: string | null | undefined, name: string): string {
  if (!value) throw Error(`synthetic_fixture_missing:${name}`);
  return value;
}
