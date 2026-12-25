import { createHash } from "node:crypto";
import { inflateRawSync } from "node:zlib";
import { expect, it } from "vitest";
import {
  KernelManuscripts,
  createManuscriptDocx,
  createManuscriptExportProjection,
  manuscriptExportProjectionHash,
  manuscriptReferenceId,
  parseManuscriptMarkdown,
  type ManuscriptCitation,
  type ManuscriptDocument,
} from "@sestina/core";
import { type ManuscriptBlock, type ManuscriptSection } from "@sestina/research";
import { parseExternalManuscriptSnapshot, renderManuscriptHandoffMarkdown } from "../../packages/core/src/manuscript-external-format.js";
import { agentFixture } from "./agent-fixture.js";

const theorySelection = { briefVersionId: null, design: null, literature: null, results: null, reproductionReportId: null };
const sha256 = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/bZcAAAAASUVORK5CYII=", "base64");

function required<T>(value: T | null | undefined, name: string): T {
  if (value === null || value === undefined) throw new Error(`fixture_value_missing:${name}`);
  return value;
}
function section(document: ManuscriptDocument, kind: ManuscriptSection["kind"]): ManuscriptSection {
  return required(document.sections.find(item => item.kind === kind), `${kind}_section`);
}
function adopted(block: ManuscriptBlock): ManuscriptBlock {
  return {
    ...block,
    id: "figure-export-block",
    kind: "figure",
    text: "",
    basis: "executed_fact",
    sourceRefs: [],
    citations: [],
    resultRefs: [],
    resultSources: [],
    bindings: [],
    bindingStatus: "verified",
    updateStatus: "current",
    figureRef: { artifactId: "rart_figure_export000000000000", revisionId: "rrev_figure_export000000000000" },
    figureCaption: "Group values from the exact adopted Results revision.",
    figureAltText: "A single plotted value with axes and labels.",
    figureAuthorExplanation: "The displayed groups appear similar.",
  };
}
function unzipEntries(input: Uint8Array): Record<string, Buffer> {
  const bytes = Buffer.from(input), entries: Record<string, Buffer> = {};
  let offset = 0;
  while (offset + 30 <= bytes.length && bytes.readUInt32LE(offset) === 0x04034b50) {
    const method = bytes.readUInt16LE(offset + 8), compressedSize = bytes.readUInt32LE(offset + 18),
      nameLength = bytes.readUInt16LE(offset + 26), extraLength = bytes.readUInt16LE(offset + 28),
      nameStart = offset + 30, name = bytes.toString("utf8", nameStart, nameStart + nameLength),
      dataStart = nameStart + nameLength + extraLength, compressed = bytes.subarray(dataStart, dataStart + compressedSize);
    entries[name] = method === 0 ? Buffer.from(compressed) : method === 8 ? inflateRawSync(compressed) : (() => { throw new Error(`unsupported_zip_method:${method}`); })();
    offset = dataStart + compressedSize;
  }
  return entries;
}

it("parses a bounded editable Markdown subset and visibly preserves unsupported and oversized tables", () => {
  const wideHeader = Array.from({ length: 9 }, (_item, index) => `c${index + 1}`),
    wideSeparator = wideHeader.map(() => "---"), wideValues = wideHeader.map((_item, index) => `v${index + 1}`),
    rawTable = `| ${wideHeader.join(" | ")} |\n| ${wideSeparator.join(" | ")} |\n| ${wideValues.join(" | ")} |`,
    parsed = parseManuscriptMarkdown(`## Heading\n\nA **bold** statement.\n\n1. first\n2. second\n\n~~~txt\nline one\nline two\n~~~\n\n${rawTable}\n\nFormula $x$ and raw <em>markup</em>.`, { sectionId: "sec", blockId: "block" });

  expect(parsed.nodes.map(node => node.type)).toEqual(["heading", "paragraph", "list", "code_block", "unsupported", "unsupported"]);
  expect(parsed.nodes[1]).toMatchObject({ type: "paragraph", children: [{ type: "text", text: "A " }, { type: "strong", children: [{ type: "text", text: "bold" }] }, { type: "text", text: " statement." }] });
  expect(parsed.nodes[2]).toMatchObject({ type: "list", ordered: true, start: 1, items: [{ nodes: [{ type: "paragraph" }] }, { nodes: [{ type: "paragraph" }] }] });
  expect(parsed.nodes[4]).toEqual({ type: "unsupported", raw: rawTable });
  expect(parsed.nodes[5]).toEqual({ type: "unsupported", raw: "Formula $x$ and raw <em>markup</em>." });
  expect(parsed.warnings.map(item => item.code)).toContain("markdown_table_column_limit");
  expect(parsed.warnings.every(item => item.blockId === "block" && item.sectionId === "sec")).toBe(true);
});

it("preserves ordinary backslashes and identifier underscores while bounding unmatched inline delimiters", () => {
  const source = String.raw`C:\data\run_1\sample_standard_deviation.csv and URL a_b_c; \*literal asterisk\*`;
  const parsed = parseManuscriptMarkdown(source);
  expect(parsed.nodes).toEqual([{ type: "paragraph", children: [{ type: "text", text: String.raw`C:\data\run_1\sample_standard_deviation.csv and URL a_b_c; *literal asterisk*` }] }]);

  const unmatchedBracket = `[`.repeat(12_000), unmatchedBackticks = `\`\`${"`a".repeat(6_000)}`;
  expect(parseManuscriptMarkdown(unmatchedBracket).nodes).toEqual([{ type: "unsupported", raw: unmatchedBracket }]);
  expect(parseManuscriptMarkdown(unmatchedBackticks).nodes).toEqual([{ type: "unsupported", raw: unmatchedBackticks }]);
});

it("exports a reviewed author statement and its exact runs beside the matching manuscript block", async () => {
  const ref = (runId: string, digest: string) => ({
    schemaVersion: "1.0.0" as const, sourceKind: "analysis-job" as const, projectId: "project-statement", runId,
    jobAttemptId: `${runId}-attempt`, ownerTaskId: "task-statement", ownerAgentId: "agent-statement",
    goalRevision: 1, grantRevision: 1, executionIdentity: "a".repeat(64), manifestDigest: "b".repeat(64),
    inputSnapshotDigest: "c".repeat(64), methodDigest: "d".repeat(64),
    input: { artifactId: "rart_input", revisionId: "rrev_input", digest: "e".repeat(64), originalDigest: "f".repeat(64), parser: "csv" },
    output: { candidateId: `${runId}-output`, name: "statistics.json" as const, digest, bytes: 100 },
  });
  const oldRef = ref("run-old", "1".repeat(64)), newRef = ref("run-new", "2".repeat(64));
  const block: ManuscriptBlock = {
    id: "statement", kind: "prose", text: "两版甲组由不同观测构成。", basis: "author_claim",
    sourceRefs: [], citations: [], resultRefs: [oldRef, newRef], resultSources: [], bindings: [],
    bindingStatus: "unverified", updateStatus: "current",
  };
  const document: ManuscriptDocument = {
    format: "sestina-manuscript-draft", schemaVersion: "1.0.0", projectId: `rprj_${"0".repeat(26)}`, manuscriptId: `rman_${"0".repeat(26)}`,
    draftId: "draft-statement", parentDraftId: null, previousDraftId: null, version: 1, title: "研究稿件", language: "zh-CN", references: [],
    terminology: [], selection: { ...theorySelection, revisionEvidence: [] },
    sections: [{ id: "results-section", kind: "results", title: "结果", blocks: [block] }],
  };
  const identity = {
    projectId: document.projectId, manuscriptId: document.manuscriptId, draftId: document.draftId,
    artifactId: "rart_manuscript", revisionId: "rrev_manuscript", receiptId: "receipt-statement", revisionDigest: "a".repeat(64),
    title: document.title, language: document.language, version: 1,
  };
  const statement = {
    blockId: block.id, resultMaterialRef: { artifactId: "rart_results", revisionId: "rrev_v3", version: 3 },
    status: "current" as const,
    review: { target: { artifactId: "rart_results", revisionId: "rrev_v2", version: 2 },
      decision: { kind: "comparison" as const, group: { kind: "group" as const, group: "甲" } }, reason: "作者核对两次输出后选择比较。" },
    outputs: [{ role: "old" as const, ref: oldRef }, { role: "new" as const, ref: newRef }],
  };
  const projection = createManuscriptExportProjection(document, identity, new Map(), new Map([[block.id, statement]]));
  const exported = projection.sections[0]?.blocks[0], appendix = projection.sourceAppendix.find(item => item.blockId === block.id);
  expect(exported?.originalText).toBe(block.text);
  expect(exported?.authorStatement).toEqual(statement);
  expect(appendix?.lines.join("\n")).toContain("rart_results@rrev_v3");
  expect(appendix?.lines.join("\n")).toContain("rart_results@rrev_v2");
  expect(appendix?.lines.join("\n")).toContain("甲");
  expect(appendix?.lines.join("\n")).toContain(statement.review.reason);
  expect(appendix?.lines.join("\n")).toContain(oldRef.runId);
  expect(appendix?.lines.join("\n")).toContain(newRef.runId);
  const xml = required(unzipEntries(await createManuscriptDocx(projection))["word/document.xml"], "word_document").toString("utf8");
  expect(xml).toContain(block.text);
  expect(xml).toContain(statement.review.reason);
  expect(xml).toContain(oldRef.runId);
  expect(xml).toContain(newRef.runId);

  const source = { text: block.text, reason: statement.review.reason };
  const originalWithSource = createManuscriptExportProjection(document, identity, new Map(), new Map([[block.id, { ...statement, source }]]));
  expect(originalWithSource).toEqual(projection);
  const expandedBlock = { ...block, text: `${block.text}\n\n新增的表图阅读说明。` };
  const expandedDocument = { ...document, sections: [{ ...document.sections[0]!, blocks: [expandedBlock] }] };
  const expanded = createManuscriptExportProjection(expandedDocument, identity, new Map(), new Map([[block.id, { ...statement, source }]]));
  expect(expanded.sourceAppendix.find(item => item.blockId === block.id)?.lines).toContain(block.text);
  const expandedXml = required(unzipEntries(await createManuscriptDocx(expanded))["word/document.xml"], "expanded_word").toString("utf8");
  expect(expandedXml).toContain("复核对应的作者原句");
  expect(expandedXml).toContain(block.text);

  const retained = {
    ...statement,
    review: { ...statement.review, decision: { kind: "old_only" as const }, reason: "保留原句及其两版比较的适用范围。" },
  };
  const retainedProjection = createManuscriptExportProjection(document, identity, new Map(), new Map([[block.id, retained]]));
  const retainedLines = retainedProjection.sourceAppendix.find(item => item.blockId === block.id)?.lines.join("\n");
  expect(retainedLines).toContain("保留原句的原适用范围");
  expect(retainedLines).toContain(oldRef.output.digest);
  expect(retainedLines).toContain(newRef.output.digest);

  const artifactId = `rart_${"1".repeat(26)}`, revisionId = `rrev_${"2".repeat(26)}`;
  const wording = "两版甲组由不同记录构成。新版甲组仅包含第 4 条观测。";
  const manuscriptReview = {
    scope: "manuscript_wording" as const,
    target: { artifactId, revisionId: `rrev_${"3".repeat(26)}`, draftId: "draft-before-review", blockId: block.id },
    text: wording, reason: "第 1、2 条进入丙组，第 4 条进入甲组，作者保留「仅」。",
    group: statement.review.decision.group, sources: { old: oldRef, new: newRef },
  };
  const wordingDocument = { ...document, sections: [{ ...required(document.sections[0], "results_section"),
    blocks: [{ ...block, text: wording, statementReview: manuscriptReview }] }] };
  const { review: resultsReview, ...statementReferences } = statement;
  const wordingProjection = createManuscriptExportProjection(wordingDocument, { ...identity, artifactId, revisionId },
    new Map(), new Map([[block.id, { ...statementReferences, manuscriptReview }]]));
  const wordingLines = wordingProjection.sourceAppendix.find(item => item.blockId === block.id)?.lines.join("\n") ?? "";
  expect(wordingLines).toContain("作者对稿件措辞的判断");
  for (const value of [wording, manuscriptReview.reason, "甲", manuscriptReview.target.revisionId, oldRef.output.digest, newRef.output.digest])
    expect(wordingLines).toContain(value);
  expect(wordingLines).not.toContain(resultsReview.reason);
  const wordingXml = required(unzipEntries(await createManuscriptDocx(wordingProjection))["word/document.xml"], "word_document").toString("utf8");
  expect(wordingXml).toContain(manuscriptReview.reason);

  for (const [kind, role, source, label, absentRun] of [
    ["old_only", "old", oldRef, "仅旧版", newRef.runId],
    ["new", "new", newRef, "仅新版", oldRef.runId],
  ] as const) {
    const single = { ...statement, review: { ...statement.review, decision: { kind } }, outputs: [{ role, ref: source }] };
    const singleDocument = { ...document, sections: [{ ...required(document.sections[0], "results_section"), blocks: [{ ...block, resultRefs: [source] }] }] };
    const singleProjection = createManuscriptExportProjection(singleDocument, identity, new Map(), new Map([[block.id, single]]));
    const singleLines = singleProjection.sourceAppendix.find(item => item.blockId === block.id)?.lines.join("\n") ?? "";
    expect(singleLines).toContain(label);
    expect(singleLines).toContain(source.runId);
    expect(singleLines).not.toContain(absentRun);
  }

  const kept = { blockId: statement.blockId, resultMaterialRef: statement.resultMaterialRef,
    status: "review_required" as const, outputs: [{ role: null, ref: oldRef }] };
  const keptDocument = { ...document, sections: [{ ...required(document.sections[0], "results_section"), blocks: [{ ...block, text: "整稿手改后的句子。", resultRefs: [oldRef], updateStatus: "review_required" as const }] }] };
  const keptProjection = createManuscriptExportProjection(keptDocument, identity, new Map(), new Map([[block.id, kept]]));
  const keptLines = keptProjection.sourceAppendix.find(item => item.blockId === block.id)?.lines.join("\n") ?? "";
  expect(keptLines).toContain("review_required");
  expect(keptLines).toContain(oldRef.runId);
  expect(keptLines).not.toContain(statement.review.reason);
  expect(keptLines).not.toContain(newRef.runId);
  const keptMarkdown = renderManuscriptHandoffMarkdown(keptDocument, keptProjection, true);
  expect(keptMarkdown).toContain("作者说明待复核");
  expect(keptMarkdown).not.toContain(statement.review.reason);
  const returned = parseExternalManuscriptSnapshot({ bytes: Buffer.from(keptMarkdown), format: "markdown", projection: keptProjection,
    baseMarkdown: renderManuscriptHandoffMarkdown(keptDocument, keptProjection) });
  expect(returned.blocks).toMatchObject([{ blockId: block.id, externalText: "整稿手改后的句子。" }]);
  expect(returned.unmapped).toEqual([]);
});

it("exports only the exact adopted manuscript identity into a common deterministic editable DOCX projection", async () => {
  const fixture = await agentFixture();
  try {
    const manuscripts = new KernelManuscripts(fixture.k.database, fixture.k.projectId),
      created = await manuscripts.create({ requestId: "manuscript-document-projection", title: "可编辑的精确稿件 / Exact editable manuscript", language: "zh-CN", selected: theorySelection }),
      abstract = section(created.manuscript, "abstract"), abstractBlock = required(abstract.blocks[0], "abstract_block"),
      authored = await manuscripts.save({
        manuscriptId: created.manuscript.manuscriptId,
        draftId: created.manuscript.draftId,
        requestId: "author-document-markdown",
        edits: [{
          blockId: abstractBlock.id,
          text: "# 可编辑小节\n\n作者文字 **保持编辑性**，并显示 [来源链接](https://example.test/source)。\n\n1. 第一项\n2. 第二项\n\n~~~txt\nline one\nline two\n~~~\n\n| 左栏 | 右栏 |\n|---|---|\n| 甲 | 乙 |",
        }],
      }),
      sourceRef = {
        ...required(fixture.source.sourceRef, "fixture_source_ref"),
        revisionId: required(fixture.source.sourceRef?.revisionId, "fixture_source_revision"),
      },
      quote = fixture.source.text.slice(0, 40),
      adoptedSection = section(authored.manuscript, "abstract"),
      adoptedBlock = required(adoptedSection.blocks.find(item => item.id === abstractBlock.id), "authored_abstract_block"),
      adoptionDraftId = `md_${"c".repeat(32)}`,
      citation: ManuscriptCitation = {
        sourceKey: `${sourceRef.artifactId}:${sourceRef.revisionId}:${sourceRef.fragmentId}`, start: 0, end: quote.length, quote, sourceRef,
        locator: { ...sourceRef.locator, start: sourceRef.locator.start, end: sourceRef.locator.start + quote.length },
        manuscriptLocation: { sectionId: adoptedSection.id, blockId: adoptedBlock.id, offset: 1 },
      },
      adoptedDocument = {
        ...authored.manuscript,
        draftId: adoptionDraftId,
        parentDraftId: authored.manuscript.draftId,
        previousDraftId: authored.manuscript.draftId,
        version: authored.manuscript.version + 1,
        references: [{ id: manuscriptReferenceId(sourceRef), sourceRef, sourceName: fixture.source.material.name, title: null, authors: [], year: null, doi: null, missingFields: ["author", "year", "doi", "title"] }],
        sections: authored.manuscript.sections.map(item => item.id !== adoptedSection.id ? item : { ...item, blocks: item.blocks.map(block => block.id !== adoptedBlock.id ? block : { ...block, sourceRefs: [sourceRef], citations: [citation] }) }),
      } as ManuscriptDocument,
      manuscriptCandidate = await manuscripts.materials.intake({ requestId: `manuscript:draft:${adoptedDocument.manuscriptId}:${adoptionDraftId}`, name: "研究稿件.json", mode: "text", text: JSON.stringify(adoptedDocument) }),
      adoptedDraft = manuscripts.read({ manuscriptId: adoptedDocument.manuscriptId, draftId: adoptionDraftId }),
      prepared = await fixture.k.manuscriptPrepareAdoption({
        manuscriptId: adoptedDraft.manuscript.manuscriptId,
        draftId: adoptedDraft.manuscript.draftId,
        previewHash: adoptedDraft.previewHash,
        requestId: "adopt-document-projection",
        reason: "Adopt the synthetic manuscript for an exact export test.",
        target: null,
      }, fixture.cap),
      effect = required(prepared.review.effectDraft, "adoption_effect");
    if (!effect.authorityCommandId) throw new Error("adoption_authority_missing");
    const receipt = fixture.k.commitEffect(prepared.review.id, prepared.review.version, effect.previewHash, effect.authorityCommandId, fixture.cap),
      adoptedRead = await fixture.k.manuscriptRecordAdoption({ manuscriptId: adoptedDraft.manuscript.manuscriptId, draftId: adoptedDraft.manuscript.draftId, receiptId: receipt.id }, fixture.cap),
      artifactId = required(adoptedRead.adoption?.artifactId, "adopted_artifact"),
      revisionId = required(adoptedRead.adoption?.revisionId, "adopted_revision"),
      adoptionInput = { manuscriptId: adoptedDraft.manuscript.manuscriptId, draftId: adoptedDraft.manuscript.draftId, artifactId, revisionId },
      projection = manuscripts.exportProjection(adoptionInput);

    expect(manuscriptCandidate.material.name).toBe("研究稿件.json");
    expect(projection.identity).toMatchObject({ manuscriptId: adoptedDraft.manuscript.manuscriptId, draftId: adoptedDraft.manuscript.draftId, artifactId, revisionId, receiptId: receipt.id });
    expect(projection.sourceAppendix[0]?.kind).toBe("document");
    expect(projection.sourceAppendix[0]?.lines[2]).toContain(`${artifactId}@${revisionId}`);
    expect(projection.references).toHaveLength(1);
    expect(projection.sourceAppendix.some(item => item.kind === "block" && item.lines.some(line => line.includes(`${sourceRef.artifactId}@${sourceRef.revisionId}`)))).toBe(true);
    const block = projection.sections.flatMap(item => item.blocks).find(item => item.blockId === abstractBlock.id);
    expect(block?.nodes.map(node => node.type)).toEqual(["heading", "paragraph", "list", "code_block", "table"]);
    expect(() => manuscripts.exportProjection({ ...adoptionInput, revisionId: "rrev_ffffffffffffffffffffffff" })).toThrow();
    expect(() => manuscripts.exportProjection({ manuscriptId: created.manuscript.manuscriptId, draftId: created.manuscript.draftId, artifactId, revisionId })).toThrow();

    const resultSection = section(adoptedRead.manuscript, "results"), originalResultBlock = required(resultSection.blocks[0], "results_block"),
      referenceId = manuscriptReferenceId(sourceRef),
      syntheticDocument = {
        ...adoptedRead.manuscript,
        sections: adoptedRead.manuscript.sections.map(item => item.id === resultSection.id ? { ...item, blocks: [adopted(originalResultBlock)] } : item),
      } as ManuscriptDocument,
      figureRef = { artifactId: "rart_figure_export000000000000", revisionId: "rrev_figure_export000000000000" },
      projectionWithFigure = createManuscriptExportProjection(syntheticDocument, projection.identity, new Map([["figure-export-block", {
        figureId: "rfig_00000000000000000000000000000000",
        figureRef,
        caption: "Group values from the exact adopted Results revision.",
        altText: "A single plotted value with axes and labels.",
        authorExplanation: "The displayed groups appear similar.",
        png: { base64: png.toString("base64"), digest: sha256(png), bytes: png.length, width: 1, height: 1 },
        specDigest: "a".repeat(64), plotDataDigest: "b".repeat(64),
      }]])),
      mismatchedCitationIdentity = {
        ...projectionWithFigure,
        sections: projectionWithFigure.sections.map(item => ({ ...item, blocks: item.blocks.map(current => ({
          ...current,
          citations: current.citations.map(item => ({ ...item, sourceKey: "f".repeat(64) })),
        })) })),
      },
      mismatchedCitationProjection = { ...mismatchedCitationIdentity, projectionHash: manuscriptExportProjectionHash(mismatchedCitationIdentity) },
      body = projectionWithFigure.content.filter(item => item.type === "markdown_block").flatMap(item => item.nodes),
      citationMarker = body.flatMap(node => node.type === "paragraph" ? node.children : []).find(node => node.type === "citation_marker");
    await expect(createManuscriptDocx(mismatchedCitationProjection)).rejects.toThrow();
    expect(citationMarker).toMatchObject({ type: "citation_marker", referenceId, number: 1, label: "[1]" });
    const exportedFigure = projectionWithFigure.content.find((item): item is Extract<typeof item, { type: "figure" }> => item.type === "figure");
    expect(exportedFigure?.figure.captionText).toBe("图 1. Group values from the exact adopted Results revision.");
    expect(exportedFigure?.figure.explanationText).toContain("not independently verified");

    const first = await createManuscriptDocx(projectionWithFigure), second = await createManuscriptDocx(projectionWithFigure),
      zip = unzipEntries(first), xml = required(zip["word/document.xml"], "word_document").toString("utf8"), footer = required(zip["word/footer1.xml"], "word_footer").toString("utf8"),
      coreProperties = required(zip["docProps/core.xml"], "core_properties").toString("utf8");
    expect(first).toEqual(second);
    expect(xml).toContain("w:tblHeader");
    expect(xml).toContain("w:numPr");
    expect(xml).toContain("w:br");
    expect(xml).toContain("w:drawing");
    expect(xml).toContain('descr="A single plotted value with axes and labels."');
    expect(xml).toContain('w:color w:val="000000"');
    expect(xml).toContain("w:eastAsia=\"Microsoft YaHei\"");
    expect(xml).toContain("11906");
    expect(xml).toContain("16838");
    expect(xml).toContain("Citation records");
    expect(xml).toContain("Source and version index");
    expect(xml).toContain("图 1. Group values from the exact adopted Results revision.");
    expect(xml).toContain("not independently verified");
    expect(Object.entries(zip).find(([path]) => path.startsWith("word/media/") && path.endsWith(".png"))?.[1]).toEqual(png);
    expect(footer).toContain("PAGE");
    expect(coreProperties).not.toContain("Dr.J");

    const alteredPng = Buffer.from(png);
    alteredPng[32] = (alteredPng[32] ?? 0) ^ 1;
    const damagedContent = projectionWithFigure.content.map(item => item.type === "figure"
        ? { ...item, figure: { ...item.figure, png: { ...item.figure.png, base64: alteredPng.toString("base64") } } }
        : item),
      damagedWithoutHash = { ...projectionWithFigure, content: damagedContent },
      damagedProjection = { ...damagedWithoutHash, projectionHash: manuscriptExportProjectionHash(damagedWithoutHash) };
    await expect(createManuscriptDocx(damagedProjection)).rejects.toThrow();

    const laterDraft = await manuscripts.save({ manuscriptId: adoptionInput.manuscriptId, draftId: adoptionInput.draftId, requestId: "unsaved-after-adoption", edits: [{ blockId: abstractBlock.id, text: "An unsaved later draft that must not enter the adopted export." }] });
    expect(() => manuscripts.exportProjection({ ...adoptionInput, draftId: laterDraft.manuscript.draftId })).toThrow();
    expect(manuscripts.exportProjection(adoptionInput).projectionHash).toBe(projection.projectionHash);

    const forget = fixture.k.previewForgetMaterial(sourceRef.artifactId, fixture.cap);
    fixture.k.forgetMaterial("forget-manuscript-export-source", forget.projectRevision, { artifactId: sourceRef.artifactId, expectedVersion: forget.artifact.version, reason: "Exercise exact source revalidation for the synthetic export." }, fixture.cap);
    expect(() => manuscripts.exportProjection(adoptionInput)).toThrow();
  } finally {
    await fixture.close();
  }
});
