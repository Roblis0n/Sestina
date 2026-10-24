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
  expect(parsed.parserVersion).toBe("1.0.5");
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
  expect(parsed.parserVersion).toBe("1.0.5");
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
  expect(manifest.generatorVersion).toBe("1.0.1");
  expect(names.every(name => name.length <= 40 && /^[A-Za-z][A-Za-z0-9_]*$/.test(name))).toBe(true);
  expect(new Set(names).size).toBe(names.length);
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
