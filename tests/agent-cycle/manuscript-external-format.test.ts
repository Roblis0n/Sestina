import { createHash } from "node:crypto";
import { unzipSync, zipSync } from "../../packages/core/node_modules/fflate/esm/index.mjs";
import { expect, it } from "vitest";
import { parseManuscriptExternalFormatResult, renderManuscriptMarkdown, type ManuscriptDocument } from "@sestina/research";
import {
  createManuscriptExportProjection,
  createManuscriptDocx,
  createManuscriptDocxReflowManifest,
  parseManuscriptMarkdown,
  type ManuscriptExportProjection,
} from "../../packages/core/src/manuscript-document-export.js";
import {
  decorateManuscriptHandoffMarkdown,
  parseExternalManuscriptSnapshot,
  wrapManuscriptHandoffBlock,
} from "../../packages/core/src/manuscript-external-format.js";

const sha = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex");
const identity = {
  projectId: "rprj_00000000000000000000000000",
  manuscriptId: "rman_00000000000000000000000000",
  draftId: "draft-synthetic",
  artifactId: "rart_00000000000000000000000000",
  revisionId: "rrev_00000000000000000000000000",
  receiptId: "receipt-synthetic",
  revisionDigest: sha("revision"),
  title: "Synthetic manuscript",
  language: "en",
  version: 1,
} as const;

function block(id: string, kind: "custom" | "table", text: string) {
  return {
    id,
    kind,
    text,
    basis: "author_claim" as const,
    sourceRefs: [],
    citations: [],
    resultRefs: [],
    resultSources: [],
    bindings: [],
    bindingStatus: "unverified" as const,
    updateStatus: "current" as const,
  };
}

function fixture() {
  const document = {
  format: "sestina-manuscript-draft",
    schemaVersion: "1.0.0",
    projectId: "rprj_00000000000000000000000000",
    manuscriptId: identity.manuscriptId,
    draftId: identity.draftId,
    parentDraftId: null,
    previousDraftId: null,
    version: 1,
    title: identity.title,
    language: "en",
    selection: { briefVersionId: null, design: null, literature: null, results: null, reproductionReportId: null, revisionEvidence: [] },
    sections: [{
      id: "section-results",
      kind: "results",
      title: "Results",
      blocks: [
        block("block-prose", "custom", "The result is **stable** across groups."),
        block("block-table", "table", "| Measure | Value |\n| --- | --- |\n| Mean | 2.0 |"),
      ],
    }],
    references: [],
    terminology: [],
  } as unknown as ManuscriptDocument;
  const projection = createManuscriptExportProjection(document, identity, new Map());
  return { document, projection, markdown: renderManuscriptMarkdown(document) };
}

it("keeps numerical coefficients and interval endpoints together inside editable Word table cells", async () => {
  const source = fixture().document, section = source.sections[0];
  if (!section) throw Error("synthetic_results_section_missing");
  const text = "| Term | Metric | Value | Unit |\n| --- | --- | --- | --- |\n| Long predictor | df | 35 | dimensionless |\n| Long predictor | HC3 SE | 1.76 | points / unit |\n| Long predictor | CI upper | 2.34 | points / unit |";
  const document = { ...source, sections: [{ ...section, blocks: [block("numeric-prose", "custom", "Residual df=35, HC3 SE=1.76, upper CI=2.34."), block("numeric-table", "table", text)] }] } as unknown as ManuscriptDocument;
  const projection = createManuscriptExportProjection(document, identity, new Map()), bytes = await createManuscriptDocx(projection);
  const xml = Buffer.from(unzipSync(bytes)["word/document.xml"] ?? []).toString("utf8"), cells = xml.match(/<w:tc(?:\s[^>]*)?>[\s\S]*?<\/w:tc>/g) ?? [];
  const paragraph = (xml.match(/<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g) ?? []).find(candidate => candidate.includes("Residual df=35, HC3 SE=1.76, upper CI=2.34."));
  expect(paragraph, "missing editable numeric prose").toBeDefined();
  expect(paragraph, "Word should use its normal word-wrapping behavior for numeric prose").not.toMatch(/<w:wordWrap\s+w:val="(?:false|0)"\s*\/>/);
  for (const value of ["35", "1.76", "2.34"]) {
    const cell = cells.find(candidate => candidate.includes(`>${value}</w:t>`));
    expect(cell, `missing editable cell for ${value}`).toBeDefined();
    expect(cell, `Word should use its normal word-wrapping behavior for ${value}`).not.toMatch(/<w:wordWrap\s+w:val="(?:false|0)"\s*\/>/);
  }
});

it("keeps consecutive result tables separate in Word while preserving their editable anchors and reflow", async () => {
  const source = fixture().document, section = source.sections[0];
  if (!section) throw Error("synthetic_results_section_missing");
  const text = "| Group | n | Mean |\n| --- | --- | --- |\n| A | 3 | 2.33 |\n| B | 4 | 7.25 |\n\n| Contrast | Metric | Value | Unit |\n| --- | --- | --- | --- |\n| B − A | meanDifference | 4.92 | points |\n| B − A | ci95Lower | -0.78 | points |";
  const document = { ...source, sections: [{ ...section, blocks: [block("block-table", "table", text)] }] } as unknown as ManuscriptDocument;
  const projection = createManuscriptExportProjection(document, identity, new Map()), bytes = await createManuscriptDocx(projection);
  const xml = Buffer.from(unzipSync(bytes)["word/document.xml"] ?? []).toString("utf8");
  expect(xml).toMatch(/<\/w:tbl>\s*<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>\s*<w:tbl(?:\s|>)/);
  const parsed = parseExternalManuscriptSnapshot({ bytes, format: "docx", projection });
  expect(parsed.blocks.find(item => item.blockId === "block-table")).toMatchObject({ anchorStatus: "verified" });
  expect(parsed.unmapped).toEqual([]);
});

function docxWithDocumentXml(bytes: Uint8Array, update: (xml: string) => string) {
  const archive = unzipSync(bytes), files: Record<string, Uint8Array> = {};
  for (const [name, content] of Object.entries(archive)) {
    files[name] = name === "word/document.xml" ? Buffer.from(update(Buffer.from(content).toString("utf8")), "utf8") : content;
  }
  return zipSync(files);
}

function docxWithoutReflowLocators(bytes: Uint8Array) {
  const archive = unzipSync(bytes), files: Record<string, Uint8Array> = {};
  for (const [name, content] of Object.entries(archive)) {
    files[name] = name === "docProps/custom.xml"
      ? Buffer.from(Buffer.from(content).toString("utf8").replace(/<property\b(?=[^>]*name="SestinaReflowManifest")[^>]*>[\s\S]*?<\/property>/, ""), "utf8")
      : name === "word/document.xml"
      ? Buffer.from(Buffer.from(content).toString("utf8").replace(/<w:bookmark(?:Start|End)\b[^>]*\/>/g, ""), "utf8")
      : content;
  }
  return zipSync(files);
}

function handoffMarkdown(document: ManuscriptDocument, projection: ManuscriptExportProjection) {
  const rendered = renderManuscriptMarkdown(document, { wrapBlock: block => wrapManuscriptHandoffBlock(block, projection) });
  return decorateManuscriptHandoffMarkdown(rendered, projection);
}

it("accepts literal bracket text edits without accepting new Markdown links", () => {
  const { projection, document } = fixture(), frozen = handoffMarkdown(document, projection),
    literalEdit = frozen.replace("across groups.", "across groups. [MD_EXTERNAL_SELECTED_20261023]"),
    literal = parseExternalManuscriptSnapshot({ bytes: Buffer.from(literalEdit), format: "markdown", projection }),
    linkEdit = frozen.replace("across groups.", "across groups. [external source](https://example.invalid/source)"),
    link = parseExternalManuscriptSnapshot({ bytes: Buffer.from(linkEdit), format: "markdown", projection });

  expect(literal.blocks.find(block => block.blockId === "block-prose")).toEqual(expect.objectContaining({
    externalText: "The result is **stable** across groups. [MD_EXTERNAL_SELECTED_20261023]",
    anchorStatus: "verified",
  }));
  expect(link.blocks.find(block => block.blockId === "block-prose")).toEqual(expect.objectContaining({
    anchorStatus: "invalid",
  }));
});

it("keeps reference links and footnotes unsupported while allowing ordinary bracket labels", () => {
  const oneBlock = (blockId: string, text: string) => {
    const source = fixture().document, section = source.sections[0];
    if (!section) throw new Error("expected the synthetic results section");
    const document = { ...source, sections: [{ ...section, blocks: [block(blockId, "custom", text)] }] } as unknown as ManuscriptDocument;
    return { document, projection: createManuscriptExportProjection(document, identity, new Map()) };
  };
  const baseline = "A result is stable.\n[ref]: https://example.invalid/", referenceFixture = oneBlock("block-reference", baseline),
    referenceEdit = handoffMarkdown(referenceFixture.document, referenceFixture.projection).replace(baseline, "A result is [stable][ref].\n[ref]: https://example.invalid/"),
    reference = parseExternalManuscriptSnapshot({ bytes: Buffer.from(referenceEdit), format: "markdown", projection: referenceFixture.projection }),
    footnoteBaseline = "A result is stable.\n[^fn]: note", footnoteFixture = oneBlock("block-footnote", footnoteBaseline),
    footnoteEdit = handoffMarkdown(footnoteFixture.document, footnoteFixture.projection).replace(footnoteBaseline, "A result is stable[^fn].\n[^fn]: note"),
    footnote = parseExternalManuscriptSnapshot({ bytes: Buffer.from(footnoteEdit), format: "markdown", projection: footnoteFixture.projection }),
    definitionBaseline = "A result is stable.\nA source note.", definitionFixture = oneBlock("block-definition", definitionBaseline),
    definitionEdit = handoffMarkdown(definitionFixture.document, definitionFixture.projection).replace(definitionBaseline, "A result is stable.\n[ref]: https://example.invalid/"),
    definition = parseExternalManuscriptSnapshot({ bytes: Buffer.from(definitionEdit), format: "markdown", projection: definitionFixture.projection }),
    literalDocument = fixture(), literalEdit = handoffMarkdown(literalDocument.document, literalDocument.projection)
      .replace("across groups.", "across groups. [NA] and [tag]"),
    literal = parseExternalManuscriptSnapshot({ bytes: Buffer.from(literalEdit), format: "markdown", projection: literalDocument.projection });

  expect(reference.blocks.find(item => item.blockId === "block-reference")?.anchorStatus).toBe("invalid");
  expect(footnote.blocks.find(item => item.blockId === "block-footnote")?.anchorStatus).toBe("invalid");
  expect(definition.blocks.find(item => item.blockId === "block-definition")?.anchorStatus).toBe("invalid");
  expect(literal.blocks.find(item => item.blockId === "block-prose")).toEqual(expect.objectContaining({
    externalText: "The result is **stable** across groups. [NA] and [tag]",
    anchorStatus: "verified",
  }));
});

it("keeps Markdown body and figure locators in their actual rendered order", () => {
  const projection = {
    kind: "sestina-manuscript-export",
    identity,
    projectionHash: sha("figure-order-projection"),
    sections: [{
      sectionId: "section-order",
      kind: "results",
      title: "Results",
      blocks: [
        { blockId: "before-figure", kind: "custom", originalText: "Before the figure.", nodes: [] },
        { blockId: "figure", kind: "figure", originalText: "", nodes: [], figure: { caption: "Figure caption", authorExplanation: "Figure explanation" } },
        { blockId: "after-figure", kind: "custom", originalText: "After the figure.", nodes: [] },
      ],
    }],
  } as unknown as ManuscriptExportProjection;
  const wrapText = (blockId: string, body: string) => wrapManuscriptHandoffBlock({ sectionId: "section-order", blockId, kind: blockId === "figure" ? "figure" : "custom", part: "text", body }, projection);
  const figureCaption = wrapManuscriptHandoffBlock({ sectionId: "section-order", blockId: "figure", kind: "figure", part: "figure_caption", body: "Figure caption" }, projection);
  const figureExplanation = wrapManuscriptHandoffBlock({ sectionId: "section-order", blockId: "figure", kind: "figure", part: "figure_author_explanation", body: "Figure explanation" }, projection);
  const markdown = decorateManuscriptHandoffMarkdown([
    "# Synthetic order fixture",
    "",
    "## Results",
    "",
    wrapText("before-figure", "Before the figure."),
    "",
    figureCaption,
    "",
    figureExplanation,
    "",
    wrapText("after-figure", "After the figure."),
    "",
  ].join("\n"), projection);
  const parsed = parseExternalManuscriptSnapshot({ bytes: Buffer.from(markdown), format: "markdown", projection });

  expect(parsed.blocks.map(block => [block.blockId, block.anchorStatus])).toEqual([
    ["before-figure", "verified"],
    ["figure", "verified"],
    ["after-figure", "verified"],
  ]);
  expect(parsed.parserVersion).toBe("1.0.9");
  expect(parsed.unsupported).toEqual([]);
});

it("embeds readable stable Markdown locators and reflows only anchored author blocks against the exact local baseline", () => {
  const { projection, document } = fixture(), frozen = handoffMarkdown(document, projection),
    edited = frozen.replace("The result is **stable** across groups.", "The result is **consistent** across groups."),
    parsed = parseExternalManuscriptSnapshot({ bytes: Buffer.from(edited), format: "markdown", projection, baseMarkdown: renderManuscriptMarkdown(document) });
  expect(frozen).toContain("<!-- sestina:manuscript-reflow/1");
  expect(frozen).toContain("<!-- sestina:block:start");
  expect(parsed.blocks).toContainEqual(expect.objectContaining({
    sectionId: "section-results",
    blockId: "block-prose",
    baseText: "The result is **stable** across groups.",
    externalText: "The result is **consistent** across groups.",
    anchorStatus: "verified",
  }));
  expect(parsed.blocks.find(item => item.blockId === "block-table")?.externalText).toBe(projection.sections[0]?.blocks[1]?.originalText);
  expect(JSON.stringify(parsed)).not.toMatch(/citations|bindings|figureRef|receiptId/);
});

it("marks lost, duplicated, and moved Markdown anchors as unresolved instead of remapping by order", () => {
  const { projection, document } = fixture(), markdown = renderManuscriptMarkdown(document), frozen = handoffMarkdown(document, projection),
    marker = /<!-- sestina:block:start:[^>]+ -->/.exec(frozen)?.[0];
  if (!marker) throw new Error("expected an exported Markdown block locator");
  const lost = parseExternalManuscriptSnapshot({ bytes: Buffer.from(frozen.replace(marker, "")), format: "markdown", projection });
  expect(lost.blocks.find(item => item.blockId === "block-prose")?.anchorStatus).toBe("missing");
  const duplicated = parseExternalManuscriptSnapshot({ bytes: Buffer.from(frozen.replace(marker, `${marker}\n${marker}`)), format: "markdown", projection });
  expect(duplicated.blocks.find(item => item.blockId === "block-prose")?.anchorStatus).toBe("duplicate");
  const close = /<!-- sestina:block:end:[^>]+ -->/.exec(frozen)?.[0];
  if (!close) throw new Error("expected an exported Markdown closing locator");
  const repeatedEnd = parseExternalManuscriptSnapshot({ bytes: Buffer.from(frozen.replace(close, `${close}\n${close}`)), format: "markdown", projection });
  expect(repeatedEnd.blocks.find(item => item.blockId === "block-prose")?.anchorStatus).toBe("duplicate");
  const legacy = parseExternalManuscriptSnapshot({ bytes: Buffer.from(markdown), format: "markdown", projection });
  expect(legacy.blocks).toEqual([]);
  expect(legacy.unmapped.length).toBeGreaterThan(0);
});

it("treats an LF-to-CRLF display-only save as unchanged while preserving the raw input digest", () => {
  const { projection, document } = fixture(), baseMarkdown = renderManuscriptMarkdown(document), frozen = handoffMarkdown(document, projection),
    crlf = frozen.replaceAll("\n", "\r\n"), parsed = parseExternalManuscriptSnapshot({ bytes: Buffer.from(crlf), format: "markdown", projection, baseMarkdown });
  expect(parsed.blocks.every(item => item.externalText === item.baseText && item.anchorStatus === "verified")).toBe(true);
  expect(parsed.unsupported).toEqual([]);
  expect(parsed.rawDigest).toBe(sha(Buffer.from(crlf)));
});

it("keeps inserted or generated Markdown outside verified author blocks unmapped", () => {
  const { projection, document } = fixture(), baseMarkdown = renderManuscriptMarkdown(document), frozen = handoffMarkdown(document, projection),
    edited = `${frozen}\n\nNew external text\n`,
    parsed = parseExternalManuscriptSnapshot({ bytes: Buffer.from(edited), format: "markdown", projection, baseMarkdown });
  expect(parsed.unsupported.some(issue => issue.code === "unmapped_unanchored_structure")).toBe(true);
  expect(parsed.unmapped.some(item => item.text.includes("New external text"))).toBe(true);
});

it("round trips DOCX bookmarks across Word-like XML changes and returns paragraph and table text edits", async () => {
  const { projection } = fixture(), bytes = await createManuscriptDocx(projection), archive = unzipSync(bytes),
    original = Buffer.from(archive["word/document.xml"] ?? []).toString("utf8");
  expect(original).toContain("sestina_");
  const candidate = docxWithDocumentXml(bytes, xml => xml
      .replace("stable", "consistent")
      .replace(/<w:t[^>]*>2\.0<\/w:t>/, "<w:t>2.5</w:t>")
      .replace("<w:rPr>", "<w:rPr><w:i/>")
      .replace("<w:rPr><w:i/></w:rPr>", "<w:rPr/>")),
    parsed = parseExternalManuscriptSnapshot({ bytes: candidate, format: "docx", projection });
  expect(parsed.blocks.find(item => item.blockId === "block-prose")?.externalText).toContain("consistent");
  expect(parsed.blocks.find(item => item.blockId === "block-table")?.externalText).toContain("2.5");
  expect(parsed.unsupported).toEqual([]);
});

it("keeps a 60-row DOCX table locator inside the research format contract", async () => {
  const { document } = fixture(), section = document.sections[0];
  if (!section) throw new Error("expected the synthetic Results section");
  const markdown = ["| Group | N | Mean | Status |", "| --- | ---: | ---: | --- |",
    ...Array.from({ length: 60 }, (_, index) => `| G${index + 1} | ${index + 1} | ${(index + 1) / 2} | observed |`)].join("\n"),
    longDocument = { ...document, sections: [{ ...section, blocks: [block("block-60-row-table", "table", markdown)] }] } as unknown as ManuscriptDocument,
    projection = createManuscriptExportProjection(longDocument, identity, new Map()),
    bytes = await createManuscriptDocx(projection), parsed = parseExternalManuscriptSnapshot({ bytes, format: "docx", projection }),
    result = parseManuscriptExternalFormatResult(parsed), table = result.blocks[0];
  expect(parsed.parserVersion).toBe("1.0.9");
  expect(createManuscriptDocxReflowManifest(projection).anchors.filter(anchor => anchor.nodeKind === "table_cell")).toHaveLength(244);
  expect(table).toEqual(expect.objectContaining({
    blockId: "block-60-row-table",
    locator: `docx:word/document.xml#${section.id}/block-60-row-table`,
    anchorStatus: "verified",
  }));
  expect(result.unmapped).toEqual([]);
});

it("keeps DOCX locator names within Word's 40-character bookmark limit", () => {
  const manifest = createManuscriptDocxReflowManifest(fixture().projection), names = manifest.anchors.map(anchor => anchor.bookmark);
  expect(manifest.generatorVersion).toBe("1.0.2");
  expect(names.every(name => name.length <= 40 && /^[A-Za-z][A-Za-z0-9_]*$/.test(name))).toBe(true);
  expect(new Set(names).size).toBe(names.length);
});

it("continues to read existing version 1.0.1 DOCX reflow manifests", async () => {
  const { projection } = fixture(), bytes = await createManuscriptDocx(projection), archive = unzipSync(bytes), files: Record<string, Uint8Array> = { ...archive };
  const oldManifest = createManuscriptDocxReflowManifest(projection, "1.0.1");
  const escapeXml = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  const customXml = Buffer.from(files["docProps/custom.xml"] ?? []).toString("utf8")
    .replace(/<vt:lpwstr>[\s\S]*?<\/vt:lpwstr>/, `<vt:lpwstr>${escapeXml(JSON.stringify(oldManifest))}</vt:lpwstr>`);
  files["docProps/custom.xml"] = Buffer.from(customXml, "utf8");
  const parsed = parseExternalManuscriptSnapshot({ bytes: zipSync(files), format: "docx", projection });
  expect(parsed.blocks.find(item => item.blockId === "block-table")).toMatchObject({ anchorStatus: "verified" });
  expect(parsed.unmapped).toEqual([]);
});

it("reads exact version 1.0.0 DOCX locators and leaves Word-truncated legacy names unresolved", async () => {
  const { projection } = fixture(), currentBytes = await createManuscriptDocx(projection),
    current = createManuscriptDocxReflowManifest(projection), legacy = createManuscriptDocxReflowManifest(projection, "1.0.0"),
    archive = unzipSync(currentBytes), files: Record<string, Uint8Array> = { ...archive },
    replacements = new Map(current.anchors.map((anchor, index) => [anchor.bookmark, legacy.anchors[index]?.bookmark ?? ""]));
  let documentXml = Buffer.from(files["word/document.xml"] ?? []).toString("utf8");
  for (const [from, to] of replacements) documentXml = documentXml.replaceAll(from, to);
  const xmlEscape = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  const customXml = Buffer.from(files["docProps/custom.xml"] ?? []).toString("utf8")
    .replace(/<vt:lpwstr>[\s\S]*?<\/vt:lpwstr>/, `<vt:lpwstr>${xmlEscape(JSON.stringify(legacy))}</vt:lpwstr>`);
  files["word/document.xml"] = Buffer.from(documentXml, "utf8");
  files["docProps/custom.xml"] = Buffer.from(customXml, "utf8");
  const legacyBytes = zipSync(files), legacyParsed = parseExternalManuscriptSnapshot({ bytes: legacyBytes, format: "docx", projection }),
    truncatedFiles: Record<string, Uint8Array> = { ...files };
  truncatedFiles["word/document.xml"] = Buffer.from(documentXml.replace(/w:name="(sestina_n_[^"]{30})[^"]*"/g, 'w:name="$1"'), "utf8");
  const truncatedParsed = parseExternalManuscriptSnapshot({ bytes: zipSync(truncatedFiles), format: "docx", projection });
  expect(legacy.generatorVersion).toBe("1.0.0");
  expect(legacy.anchors.every(anchor => anchor.bookmark.length === 42)).toBe(true);
  expect(legacyParsed.blocks.every(item => item.anchorStatus === "verified" && item.externalText === item.baseText)).toBe(true);
  expect(truncatedParsed.blocks.every(item => item.anchorStatus !== "verified" && item.externalText === item.baseText)).toBe(true);
  expect(truncatedParsed.unsupported.length).toBeGreaterThan(0);
});

it("ignores pagination and font-only changes while retaining real text whitespace", async () => {
  const { projection } = fixture(), bytes = await createManuscriptDocx(projection),
    displayOnly = docxWithDocumentXml(bytes, xml => xml.replace("<w:t>stable</w:t>", '<w:br w:type="page"/><w:t>stable</w:t>').replace("<w:rPr>", '<w:rPr><w:sz w:val="30"/>')),
    parsed = parseExternalManuscriptSnapshot({ bytes: displayOnly, format: "docx", projection });
  expect(parsed.blocks.every(block => block.anchorStatus === "verified" && block.externalText === block.baseText)).toBe(true);
  expect(parsed.unsupported).toEqual([]);
  const changedSpace = docxWithDocumentXml(bytes, xml => xml.replace("stable", "stable ")),
    textChange = parseExternalManuscriptSnapshot({ bytes: changedSpace, format: "docx", projection });
  expect(textChange.blocks.find(block => block.blockId === "block-prose")?.externalText).not.toBe(projection.sections[0]?.blocks[0]?.originalText);
});

it("reports damaged DOCX anchors and unsupported revisions and keeps generated sections outside author blocks", async () => {
  const { projection } = fixture(), bytes = await createManuscriptDocx(projection), archive = unzipSync(bytes),
    documentXml = Buffer.from(archive["word/document.xml"] ?? []).toString("utf8"),
    authorBookmark = createManuscriptDocxReflowManifest(projection).anchors.find(anchor => anchor.role === "author")?.bookmark,
    start = authorBookmark ? new RegExp(`<w:bookmarkStart(?=[^>]*w:name="${authorBookmark}")[^>]*/>`).exec(documentXml)?.[0] : undefined;
  if (!start) throw new Error("expected an exported DOCX author bookmark");
  const noAnchor = docxWithDocumentXml(bytes, xml => xml.replace(start, "")),
    parsed = parseExternalManuscriptSnapshot({ bytes: noAnchor, format: "docx", projection });
  expect(parsed.blocks.some(item => item.anchorStatus === "missing")).toBe(true);
  const tracked = docxWithDocumentXml(bytes, xml => xml.replace("</w:body>", "<w:ins w:id=\"9\"><w:r><w:t>unaccepted</w:t></w:r></w:ins></w:body>")),
    revision = parseExternalManuscriptSnapshot({ bytes: tracked, format: "docx", projection });
  expect(revision.unsupported.some(item => item.code === "tracked_changes")).toBe(true);
  expect(revision.blocks.every(item => item.externalText === item.baseText && item.anchorStatus === "invalid")).toBe(true);
});

it("keeps legacy DOCX text as distinct manual candidates without guessing block identity", async () => {
  const { projection } = fixture(), bytes = await createManuscriptDocx(projection), legacy = docxWithoutReflowLocators(bytes),
    parsed = parseExternalManuscriptSnapshot({ bytes: legacy, format: "docx", projection });
  expect(parsed.blocks).toEqual([]);
  expect(parsed.unmapped.some(item => item.text.includes("The result is stable across groups.") && item.reason === "legacy_docx_candidate_requires_manual_mapping")).toBe(true);
  expect(parsed.unmapped.some(item => item.text === "2.0" && item.reason === "legacy_docx_candidate_requires_manual_mapping")).toBe(true);
  expect(parsed.unmapped.some(item => item.text === "2.0" && typeof item.locator === "object" && item.locator.nodeKind === "table_cell" && typeof item.locator.location === "number")).toBe(true);
  expect(parsed.unmapped.some(item => item.reason === "unsupported_docx_generated_content")).toBe(true);
  expect(parsed.unmapped.every(item => item.text !== "The result is stable across groups.|Measure|Value|Mean|2.0")).toBe(true);
});

it("flags copied DOCX anchors as duplicate and never accepts their anchored text", async () => {
  const { projection } = fixture(), bytes = await createManuscriptDocx(projection), archive = unzipSync(bytes),
    original = Buffer.from(archive["word/document.xml"] ?? []).toString("utf8"),
    authorBookmark = createManuscriptDocxReflowManifest(projection).anchors.find(anchor => anchor.role === "author")?.bookmark,
    start = authorBookmark ? new RegExp(`<w:bookmarkStart(?=[^>]*w:name="${authorBookmark}")[^>]*/>`).exec(original)?.[0] : undefined;
  if (!start) throw new Error("expected an exported DOCX author bookmark");
  const copied = docxWithDocumentXml(bytes, xml => xml.replace(start, `${start}${start}`)),
    parsed = parseExternalManuscriptSnapshot({ bytes: copied, format: "docx", projection });
  expect(parsed.blocks.some(item => item.anchorStatus === "duplicate")).toBe(true);
  expect(parsed.unsupported.some(issue => issue.code === "duplicate_anchor")).toBe(true);
});

it("maps a long DOCX paragraph edit without truncating or rejecting the full text", async () => {
  const longText = `A long original sentence ${"repeated research wording ".repeat(140)} closes here.`,
    editedText = longText.replaceAll("repeated research wording", "consistent research wording"), baseDocument = fixture().document,
    baseSection = baseDocument.sections[0];
  if (!baseSection) throw new Error("expected the synthetic results section");
  const document = {
      ...baseDocument,
      sections: [{ ...baseSection, blocks: [block("block-long", "custom", longText)] }],
    } as unknown as ManuscriptDocument,
    identityProjection = createManuscriptExportProjection(document, identity, new Map()), bytes = await createManuscriptDocx(identityProjection),
    candidate = docxWithDocumentXml(bytes, xml => xml.replaceAll("repeated research wording", "consistent research wording")),
    parsed = parseExternalManuscriptSnapshot({ bytes: candidate, format: "docx", projection: identityProjection });
  expect(parsed.blocks.find(item => item.blockId === "block-long")?.externalText).toBe(editedText);
  expect(parsed.unsupported).toEqual([]);
});

it("maps DOCX edits to literal scientific underscores and Windows paths as text", async () => {
  const originalText = "The sample_standard_deviation uses C:\\data\\run_1.",
    editedText = "The sample SD *uses* C:\\results\\run_2.", baseDocument = fixture().document,
    baseSection = baseDocument.sections[0];
  if (!baseSection) throw new Error("expected the synthetic results section");
  const document = {
      ...baseDocument,
      sections: [{ ...baseSection, blocks: [block("block-literals", "custom", originalText)] }],
    } as unknown as ManuscriptDocument,
    projection = createManuscriptExportProjection(document, identity, new Map()), bytes = await createManuscriptDocx(projection),
    candidate = docxWithDocumentXml(bytes, xml => xml.replace(originalText, editedText)),
    parsed = parseExternalManuscriptSnapshot({ bytes: candidate, format: "docx", projection });
  const externalText = parsed.blocks.find(item => item.blockId === "block-literals")?.externalText;
  expect(externalText).toBeDefined();
  expect(parseManuscriptMarkdown(externalText).nodes).toContainEqual(expect.objectContaining({
    type: "paragraph",
    children: [expect.objectContaining({ type: "text", text: editedText })],
  }));
  expect(parsed.unsupported).toEqual([]);
});

it("imports distinct ordinary Word comments with complete quoted ranges and stable paragraph and table-cell targets", async () => {
  const { projection } = fixture(), original = await createManuscriptDocx(projection), archive = unzipSync(original),
    documentXml = Buffer.from(archive["word/document.xml"] ?? []).toString("utf8"),
    cellAnchor = createManuscriptDocxReflowManifest(projection).anchors.find(anchor => anchor.sectionId === "section-results" && anchor.blockId === "block-table" && anchor.nodeId === "n0.r0.c1"),
    startTag = cellAnchor ? new RegExp(`<w:bookmarkStart(?=[^>]*w:name="${cellAnchor.bookmark}")[^>]*/>`).exec(documentXml)?.[0] : undefined;
  if (!cellAnchor || !startTag) throw new Error("expected the exported rule-table cell bookmark");
  const bookmarkId = /w:id="([^"]+)"/.exec(startTag)?.[1], bookmarkEnd = bookmarkId ? documentXml.indexOf(`<w:bookmarkEnd w:id="${bookmarkId}"/>`) : -1,
    anchorEnd = documentXml.indexOf(startTag) + startTag.length, cellText = /<w:t(?: [^>]*)?>2\.0<\/w:t>/.exec(documentXml.slice(anchorEnd, bookmarkEnd));
  if (!cellText || bookmarkEnd < 0) throw new Error("expected the exported rule-table cell value");
  const textStart = anchorEnd + cellText.index, runStart = documentXml.lastIndexOf("<w:r>", textStart), runEnd = documentXml.indexOf("</w:r>", textStart) + "</w:r>".length,
    valueRun = documentXml.slice(runStart, runEnd), annotated = documentXml.replace(valueRun, '<w:commentRangeStart w:id="7"/><w:commentRangeStart w:id="8"/>' + valueRun + '<w:commentRangeEnd w:id="8"/><w:commentRangeEnd w:id="7"/><w:r><w:commentReference w:id="7"/></w:r><w:r><w:commentReference w:id="8"/></w:r>');
  const files: Record<string, Uint8Array> = Object.fromEntries(Object.entries(archive));
  files["word/document.xml"] = Buffer.from(annotated);
  files["word/_rels/document.xml.rels"] = Buffer.from(Buffer.from(files["word/_rels/document.xml.rels"] ?? []).toString("utf8")
    .replace("</Relationships>", '<Relationship Id="rIdCommentsExtended" Type="http://schemas.microsoft.com/office/2011/relationships/commentsExtended" Target="commentsExtended.xml"/></Relationships>'));
  files["[Content_Types].xml"] = Buffer.from(Buffer.from(files["[Content_Types].xml"] ?? []).toString("utf8")
    .replace("</Types>", '<Override PartName="/word/comments.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml"/><Override PartName="/word/commentsExtended.xml" ContentType="application/vnd.ms-word.commentsExtended+xml"/></Types>'));
  files["word/comments.xml"] = Buffer.from('<?xml version="1.0" encoding="UTF-8"?><w:comments xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml"><w:comment w:id="7" w:author="Reviewer A" w:initials="RA" w:date="2026-10-25T09:00:00Z"><w:p w14:paraId="11111111"><w:r><w:t>Could the table value be verified against the approved run?</w:t></w:r></w:p></w:comment><w:comment w:id="8" w:author="Reviewer A" w:initials="RA" w:date="2026-10-25T09:05:00Z"><w:p w14:paraId="22222222"><w:r><w:t>Please retain this separate note.</w:t></w:r></w:p></w:comment><w:comment w:id="9" w:author="Reviewer B" w:initials="RB" w:date="2026-10-25T09:06:00Z"><w:p w14:paraId="33333333"><w:r><w:t>Here is a reply that shares its parent range.</w:t></w:r></w:p></w:comment></w:comments>');
  files["word/commentsExtended.xml"] = Buffer.from('<?xml version="1.0" encoding="UTF-8"?><w15:commentsEx xmlns:w15="http://schemas.microsoft.com/office/word/2012/wordml"><w15:commentEx w15:paraId="11111111"/><w15:commentEx w15:paraId="22222222" w15:done="off"/><w15:commentEx w15:paraId="33333333" w15:paraIdParent="11111111" w15:done="1"/></w15:commentsEx>');
  const parsed = parseExternalManuscriptSnapshot({ bytes: zipSync(files), format: "docx", projection });
  expect(parsed.comments).toHaveLength(3);
  const comments = parsed.comments, primary = comments[0], secondary = comments[1], reply = comments[2];
  if (!primary || !secondary || !reply) throw new Error("expected parsed comments");
  expect(primary.commentId).toBe("7");
  expect(primary.text).toBe("Could the table value be verified against the approved run?");
  expect(primary.externalQuote).toBe("2.0");
  expect(primary.reportedAuthor).toEqual({ author: "Reviewer A", initials: "RA" });
  expect(primary.reportedDate).toBe("2026-10-25T09:00:00Z");
  expect(primary.mapping).toEqual({ status: "confirmed_candidate", sectionId: "section-results", blockId: "block-table", nodeId: "n0.r0.c1", field: "tableCell", cell: { row: 1, column: 1 }, start: 0, end: 3, quote: "2.0", reasonCodes: [] });
  expect(primary.externalState.resolved).toBe(false);
  expect(primary.externalState.threaded).toBe(true);
  expect(primary.externalState.replies[0]).toEqual({ commentId: "9", parentCommentId: "7", text: "Here is a reply that shares its parent range.", reportedAuthor: { author: "Reviewer B", initials: "RB" }, reportedDate: "2026-10-25T09:06:00Z" });
  expect(secondary.commentId).toBe("8");
  expect(secondary.text).toBe("Please retain this separate note.");
  expect(secondary.externalQuote).toBe("2.0");
  expect(secondary.mapping.status).toBe("confirmed_candidate");
  expect(secondary.mapping.quote).toBe("2.0");
  expect(secondary.externalState).toEqual({ resolved: false, threaded: false, replies: [], unsupportedParts: [] });
  expect(reply.commentId).toBe("9");
  expect(reply.text).toBe("Here is a reply that shares its parent range.");
  expect(reply.externalQuote).toBe("");
  expect(reply.mapping.status).toBe("orphaned");
  expect(reply.mapping.reasonCodes).toEqual(expect.arrayContaining(["comment_range_missing", "comment_reference_missing"]));
  expect(reply.externalState).toMatchObject({ resolved: true, threaded: true, parentCommentId: "7" });
  expect(parsed.unsupported.some(issue => issue.code === "comments")).toBe(false);
  const strict = parseManuscriptExternalFormatResult({ format: parsed.format, parserVersion: parsed.parserVersion, rawDigest: parsed.rawDigest, rawBytes: parsed.rawBytes,
    authorMetadata: parsed.authorMetadata, blocks: parsed.blocks, comments: parsed.comments, unmapped: parsed.unmapped, unsupported: parsed.unsupported, warnings: parsed.warnings });
  expect(strict.comments).toEqual(parsed.comments);
  const tamperedComments = [{ ...primary, mapping: { ...primary.mapping, quote: "wrong" } }, secondary, reply];
  expect(() => parseManuscriptExternalFormatResult({ format: parsed.format, parserVersion: parsed.parserVersion, rawDigest: parsed.rawDigest, rawBytes: parsed.rawBytes,
    authorMetadata: parsed.authorMetadata, blocks: parsed.blocks, comments: tamperedComments, unmapped: parsed.unmapped, unsupported: parsed.unsupported, warnings: parsed.warnings })).toThrow();
  const bodyAndComments: Record<string, Uint8Array> = { ...files };
  bodyAndComments["word/document.xml"] = Buffer.from(annotated.replace("The result is", "The observation is"));
  const mixedChanges = parseExternalManuscriptSnapshot({ bytes: zipSync(bodyAndComments), format: "docx", projection });
  expect(mixedChanges.blocks.find(block => block.blockId === "block-prose")?.externalText).toContain("The observation is");
  expect(mixedChanges.comments[0]?.mapping.status).toBe("confirmed_candidate");
  const changedFiles: Record<string, Uint8Array> = { ...files };
  changedFiles["word/document.xml"] = Buffer.from(annotated.replace(">2.0</w:t>", ">2.1</w:t>"));
  const changedBody = parseExternalManuscriptSnapshot({ bytes: zipSync(changedFiles), format: "docx", projection });
  expect(changedBody.comments[0]?.mapping.status).toBe("requires_confirmation");
  expect(changedBody.comments[0]?.mapping.reasonCodes).toContain("external_target_text_changed_or_range_invalid");
  const duplicatedFiles: Record<string, Uint8Array> = { ...files };
  duplicatedFiles["word/document.xml"] = Buffer.from(annotated.replace(startTag, `${startTag}${startTag}`));
  const duplicateAnchor = parseExternalManuscriptSnapshot({ bytes: zipSync(duplicatedFiles), format: "docx", projection });
  expect(duplicateAnchor.comments[0]?.mapping.status).toBe("requires_confirmation");
  expect(duplicateAnchor.comments[0]?.mapping.reasonCodes).toContain("target_anchor_duplicated");
  const crossedRanges: Record<string, Uint8Array> = { ...files };
  crossedRanges["word/document.xml"] = Buffer.from(annotated.replace('<w:commentRangeEnd w:id="8"/><w:commentRangeEnd w:id="7"/>', '<w:commentRangeEnd w:id="7"/><w:commentRangeEnd w:id="8"/>'));
  const crossed = parseExternalManuscriptSnapshot({ bytes: zipSync(crossedRanges), format: "docx", projection });
  expect(crossed.comments[0]?.mapping.status).toBe("unsupported");
  expect(crossed.comments[1]?.mapping.status).toBe("unsupported");
  expect(crossed.unsupported.some(issue => issue.code === "comment_range_overlap_crossed")).toBe(true);
  const spoofedIds: Record<string, Uint8Array> = { ...files };
  spoofedIds["word/document.xml"] = Buffer.from(annotated.replace('<w:commentRangeStart w:id="7"/>', '<w:commentRangeStart xmlns:x="urn:untrusted" x:id="7"/>'));
  const spoofed = parseExternalManuscriptSnapshot({ bytes: zipSync(spoofedIds), format: "docx", projection });
  expect(spoofed.comments[0]?.mapping.status).toBe("orphaned");
  expect(spoofed.comments[0]?.mapping.reasonCodes).toContain("comment_range_missing");
  const duplicateThreadIds: Record<string, Uint8Array> = { ...files };
  duplicateThreadIds["word/commentsExtended.xml"] = Buffer.from(Buffer.from(files["word/commentsExtended.xml"] ?? []).toString("utf8")
    .replace("</w15:commentsEx>", '<w15:commentEx w15:paraId="11111111" w15:done="1"/></w15:commentsEx>'));
  const duplicateThread = parseExternalManuscriptSnapshot({ bytes: zipSync(duplicateThreadIds), format: "docx", projection });
  expect(duplicateThread.comments[0]?.mapping.status).toBe("confirmed_candidate");
  expect(duplicateThread.comments[0]?.externalState.resolved).toBe(null);
  expect(duplicateThread.comments[0]?.externalState.unsupportedParts).toContain("ambiguous_thread_identity");
  const durableIds: Record<string, Uint8Array> = { ...files,
    "word/commentsIds.xml": Buffer.from('<?xml version="1.0" encoding="UTF-8"?><w16cid:commentsIds xmlns:w16cid="http://schemas.microsoft.com/office/word/2016/wordml/cid"><w16cid:commentId w16cid:paraId="11111111" w16cid:durableId="12345678"/></w16cid:commentsIds>') };
  const untrustedDurableId = parseExternalManuscriptSnapshot({ bytes: zipSync(durableIds), format: "docx", projection });
  expect(untrustedDurableId.comments[0]?.mapping.status).toBe("confirmed_candidate");
  expect(untrustedDurableId.comments[0]?.externalState.unsupportedParts).toContain("comment_identity_extension_uninterpreted");
  expect(untrustedDurableId.unsupported.some(issue => issue.code === "comments_extension_uninterpreted" && issue.locator === "word/commentsIds.xml")).toBe(true);
});

it("maps Word comments on figure captions and author explanations to their structured fields", async () => {
  const base = fixture().document, section = base.sections[0];
  if (!section) throw new Error("expected a synthetic figure section");
  const caption = "A clearly labeled synthetic figure.", explanation = "This interpretation remains unverified.", figureRef = { artifactId: "rart_00000000000000000000000000", revisionId: "rrev_00000000000000000000000000" },
    figureBlock = { ...block("block-figure", "custom", ""), kind: "figure", figureRef, figureCaption: caption, figureAltText: "Synthetic figure with one line.", figureAuthorExplanation: explanation },
    document = { ...base, sections: [{ ...section, blocks: [figureBlock] }] } as unknown as ManuscriptDocument,
    png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/bZcAAAAASUVORK5CYII=", "base64"),
    projection = createManuscriptExportProjection(document, identity, new Map([["block-figure", { figureId: "rfig_00000000000000000000000000000000", figureRef,
      caption, altText: "Synthetic figure with one line.", authorExplanation: explanation, png: { base64: png.toString("base64"), digest: sha(png), bytes: png.byteLength, width: 1, height: 1 },
      specDigest: "a".repeat(64), plotDataDigest: "b".repeat(64) }]])), archive = unzipSync(await createManuscriptDocx(projection)),
    captionText = `Figure 1. ${caption}`, explanationText = `作者解释 / Author explanation (not independently verified): ${explanation}`;
  const markRange = (xml: string, fullText: string, quote: string, id: string) => {
    const textTag = [...xml.matchAll(/(<w:t(?:\s[^>]*)?>)([\s\S]*?)<\/w:t>/g)].find(match => match[2] === fullText);
    if (!textTag) throw new Error("figure comment text tag missing");
    const openTag = textTag[1];
    if (openTag === undefined) throw new Error("figure comment opening tag missing");
    const tagStart = textTag.index, textOpenEnd = tagStart + openTag.length,
      textEnd = tagStart + textTag[0].length - "</w:t>".length,
      textRun = tagStart < 0 ? [] : [...xml.slice(0, tagStart).matchAll(/<w:r(?:\s[^>]*)?>/g)],
      runStart = textRun.at(-1)?.index ?? -1, runEnd = textEnd < 0 ? -1 : xml.indexOf("</w:r>", textEnd) + "</w:r>".length;
    if (tagStart < 0 || textOpenEnd < 0 || textEnd < 0 || xml.slice(textOpenEnd, textEnd) !== fullText || runStart < 0 || runEnd < "</w:r>".length || !fullText.includes(quote)) throw new Error("figure comment target run missing");
    const prefix = fullText.slice(0, fullText.indexOf(quote)), suffix = fullText.slice(fullText.indexOf(quote) + quote.length);
    return `${xml.slice(0, runStart)}<w:r><w:t>${prefix}</w:t></w:r><w:commentRangeStart w:id="${id}"/><w:r><w:t>${quote}</w:t></w:r><w:commentRangeEnd w:id="${id}"/><w:r><w:t>${suffix}</w:t></w:r><w:r><w:commentReference w:id="${id}"/></w:r>${xml.slice(runEnd)}`;
  };
  let documentXml = Buffer.from(archive["word/document.xml"] ?? []).toString("utf8");
  documentXml = markRange(documentXml, captionText, "synthetic figure", "31");
  documentXml = markRange(documentXml, explanationText, "interpretation", "32");
  const files: Record<string, Uint8Array> = Object.fromEntries(Object.entries(archive));
  files["word/document.xml"] = Buffer.from(documentXml);
  const rels = Buffer.from(files["word/_rels/document.xml.rels"] ?? []).toString("utf8");
  if (!rels.includes("/relationships/comments\"")) files["word/_rels/document.xml.rels"] = Buffer.from(rels
    .replace("</Relationships>", '<Relationship Id="rIdComments" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments" Target="comments.xml"/></Relationships>'));
  const types = Buffer.from(files["[Content_Types].xml"] ?? []).toString("utf8");
  if (!types.includes("/word/comments.xml")) files["[Content_Types].xml"] = Buffer.from(types
    .replace("</Types>", '<Override PartName="/word/comments.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml"/></Types>'));
  files["word/comments.xml"] = Buffer.from('<?xml version="1.0" encoding="UTF-8"?><w:comments xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:comment w:id="31"><w:p><w:r><w:t>Can the caption be more specific?</w:t></w:r></w:p></w:comment><w:comment w:id="32"><w:p><w:r><w:t>Could this explanation be separated from the observed result?</w:t></w:r></w:p></w:comment></w:comments>');
  const parsed = parseExternalManuscriptSnapshot({ bytes: zipSync(files), format: "docx", projection });
  expect(parsed.comments.map(comment => comment.mapping)).toEqual([
    expect.objectContaining({ status: "confirmed_candidate", sectionId: "section-results", blockId: "block-figure", nodeId: "figure-caption", field: "figureCaption", start: caption.indexOf("synthetic figure"), end: caption.indexOf("synthetic figure") + "synthetic figure".length, quote: "synthetic figure" }),
    expect.objectContaining({ status: "confirmed_candidate", sectionId: "section-results", blockId: "block-figure", nodeId: "figure-explanation", field: "figureAuthorExplanation", start: explanation.indexOf("interpretation"), end: explanation.indexOf("interpretation") + "interpretation".length, quote: "interpretation" }),
  ]);
});

it("reflows bracketed literal prose through an exported DOCX after a Word-like edit", async () => {
  const originalText = "A literal [tag] (ordinary note) remains author text.",
    editedText = "A revised literal [tag] (ordinary note) remains author text.", baseDocument = fixture().document,
    baseSection = baseDocument.sections[0];
  if (!baseSection) throw new Error("expected the synthetic results section");
  const document = {
      ...baseDocument,
      sections: [{ ...baseSection, blocks: [block("block-bracketed", "custom", originalText)] }],
    } as unknown as ManuscriptDocument,
    projection = createManuscriptExportProjection(document, identity, new Map()), bytes = await createManuscriptDocx(projection),
    candidate = docxWithDocumentXml(bytes, xml => xml.replace(originalText, editedText)),
    parsed = parseExternalManuscriptSnapshot({ bytes: candidate, format: "docx", projection });

  expect(parsed.blocks.find(item => item.blockId === "block-bracketed")).toEqual(expect.objectContaining({
    baseText: originalText,
    externalText: editedText,
    anchorStatus: "verified",
  }));
  expect(parsed.unsupported).toEqual([]);
});

it("rejects DOCX packages with unsafe paths, excessive expansion, or damaged XML", async () => {
  const { projection } = fixture(), bytes = await createManuscriptDocx(projection), archive = unzipSync(bytes),
    paths: Record<string, Uint8Array> = Object.fromEntries(Object.entries(archive));
  paths["../outside.xml"] = Buffer.from("x");
  const escaped = zipSync(paths);
  expect(() => parseExternalManuscriptSnapshot({ bytes: escaped, format: "docx", projection })).toThrow();
  const corrupt = docxWithDocumentXml(bytes, () => "<w:document><broken></w:document>");
  expect(() => parseExternalManuscriptSnapshot({ bytes: corrupt, format: "docx", projection })).toThrow();
  const brokenFooterRelationship = { ...archive, "word/_rels/footer1.xml.rels": Buffer.from('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="missing-image" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/missing.png"/></Relationships>') };
  expect(() => parseExternalManuscriptSnapshot({ bytes: zipSync(brokenFooterRelationship), format: "docx", projection })).toThrow(/damaged internal relationship/i);
});
