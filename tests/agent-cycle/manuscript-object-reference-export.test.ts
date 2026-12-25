import { createHash } from "node:crypto";
import { inflateRawSync } from "node:zlib";
import { expect, it } from "vitest";
import { createManuscriptDocx, createManuscriptDocxReflowManifest, createManuscriptExportProjection, manuscriptExportContent, manuscriptPrintContent } from "@sestina/core";
import { renderManuscriptMarkdown, type ManuscriptBlock, type ManuscriptDocument } from "@sestina/research";
import { parseExternalManuscriptSnapshot, renderManuscriptHandoffMarkdown } from "../../packages/core/src/manuscript-external-format.js";
import * as canonical from "@sestina/research";
import * as display from "../../apps/research-room/client/src/api/manuscript-reference-display.js";

it("keeps local unsaved reference labels and paragraph boundaries aligned with formal exports", () => {
  for (const language of ["zh-CN", "en"]) {
    const document = { language, sections: [{ blocks: [{ id: "a", kind: "table" }, { id: "b", kind: "prose" }] },
      { blocks: [{ id: "c", kind: "figure" }, { id: "d", kind: "table" }] }] };
    const formal = canonical.manuscriptObjectNumbering(document);
    const draft = display.manuscriptObjectNumbering(document);
    expect(draft).toEqual(formal);
    for (const target of [...formal.values(), { kind: "table" as const, blockId: "c" }, { kind: "figure" as const, blockId: "gone" }]) {
      expect(display.manuscriptObjectReferenceLabel(draft, target, language)).toEqual(canonical.manuscriptObjectReferenceLabel(formal, target, language));
      expect(display.manuscriptObjectReferenceToken(target)).toEqual(canonical.manuscriptObjectReferenceToken(target));
      expect(display.manuscriptObjectReferenceAnchor(target)).toEqual(canonical.manuscriptObjectReferenceAnchor(target));
    }
  }
  const tokens = "[[sestina:table:id.1-a:2]] [[sestina:figure:c]] [[sestina:figure:]] [[sestina:table:" + "a".repeat(161) + "]]";
  expect([...tokens.matchAll(display.manuscriptObjectReferencePattern())]).toEqual([...tokens.matchAll(canonical.manuscriptObjectReferencePattern())]);
  for (const text of ["甲。", "乙。\r\n \r\n甲。\n\n丙。", "甲。\n\n甲。", "甲。乙。", "乙。甲。", ""]) {
    expect(display.manuscriptStatementReviewTextMatches(text, "甲。")).toBe(canonical.manuscriptStatementReviewTextMatches(text, "甲。"));
  }
});

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/bZcAAAAASUVORK5CYII=", "base64");
const figureRef = { artifactId: "rart_figure_export000000000000", revisionId: "rrev_figure_export000000000000" };
const base = {
  basis: "author_claim" as const, sourceRefs: [], citations: [], resultRefs: [], resultSources: [], bindings: [],
  bindingStatus: "unverified" as const, updateStatus: "current" as const,
};
const table: ManuscriptBlock = { ...base, id: "target-table", kind: "table", text: "| Group | Mean |\n| --- | --- |\n| A | 40 |", tableTitle: "Run 3 group means" };
const author: ManuscriptBlock = { ...base, id: "author", kind: "prose", text: "[[sestina:table:target-table]] lists Run 3. [[sestina:figure:target-figure]] compares Runs 2 and 3." };
const figure = { ...base, id: "target-figure", kind: "figure", text: "", basis: "executed_fact", figureRef, figureCaption: "Run comparison", figureAltText: "Group means", figureAuthorExplanation: "" } as ManuscriptBlock;
const document = {
  format: "sestina-manuscript-draft", schemaVersion: "1.0.0", projectId: `rprj_${"0".repeat(26)}`, manuscriptId: `rman_${"0".repeat(26)}`,
  draftId: "draft", parentDraftId: null, previousDraftId: null, version: 1, title: "Study", language: "en",
  selection: { briefVersionId: null, design: null, literature: null, results: null, reproductionReportId: null, revisionEvidence: [] },
  sections: [{ id: "results", kind: "results", title: "Results", blocks: [table, author, figure] }],
  references: [], terminology: [],
} as ManuscriptDocument;
const resultsSection = document.sections[0];
if (!resultsSection) throw new Error("Missing results section");
const identity = { projectId: "project", manuscriptId: "manuscript", draftId: "draft", artifactId: "artifact", revisionId: "revision", receiptId: "receipt", revisionDigest: "a".repeat(64), title: "Study", language: "en", version: 1 };
const figures = new Map([["target-figure", {
  figureId: "figure", figureRef, caption: "Run comparison", altText: "Group means", authorExplanation: "",
  png: { base64: png.toString("base64"), digest: createHash("sha256").update(png).digest("hex"), bytes: png.length, width: 1, height: 1 },
  specDigest: "a".repeat(64), plotDataDigest: "b".repeat(64),
}]]);
function documentXml(input: Uint8Array) {
  const data = Buffer.from(input);
  let offset = 0;
  while (offset + 30 <= data.length && data.readUInt32LE(offset) === 0x04034b50) {
    const method = data.readUInt16LE(offset + 8), size = data.readUInt32LE(offset + 18);
    const nameSize = data.readUInt16LE(offset + 26), extraSize = data.readUInt16LE(offset + 28);
    const name = data.toString("utf8", offset + 30, offset + 30 + nameSize);
    const start = offset + 30 + nameSize + extraSize, bytes = data.subarray(start, start + size);
    if (name === "word/document.xml") return (method === 0 ? bytes : inflateRawSync(bytes)).toString("utf8");
    offset = start + size;
  }
  throw new Error("document.xml missing");
}

it("provides table captions and stable object identities to the document renderers", () => {
  for (const insertFirst of [false, true]) {
    const firstTable = { ...table, id: "other-table", tableTitle: "Earlier table" };
    const current = { ...document, sections: [{ ...resultsSection, blocks: [...(insertFirst ? [firstTable] : []), table, author, figure] }] };
    const projection = createManuscriptExportProjection(current, identity, figures);
    const content = manuscriptPrintContent(projection);
    const tableNode = content.find(node => node.type === "markdown_block" && node.blockId === table.id);
    const figureNode = content.find(node => node.type === "figure" && node.blockId === figure.id);
    const authorNode = content.find(node => node.type === "markdown_block" && node.blockId === author.id);

    expect(tableNode).toMatchObject({ kind: "table", tableCaption: `Table ${insertFirst ? 2 : 1}. Run 3 group means` });
    expect(figureNode).toMatchObject({ type: "figure", blockId: "target-figure" });
    if (authorNode?.type !== "markdown_block" || !authorNode.objectReferences) throw new Error("Missing object references");
    expect(authorNode.objectReferences).toMatchObject([
      { kind: "table", blockId: "target-table" },
      { kind: "figure", blockId: "target-figure" },
    ]);
    const paragraph = authorNode.nodes[0];
    if (paragraph?.type !== "paragraph") throw new Error("Missing authored paragraph");
    const links = paragraph.children.filter(child => child.type === "link");
    expect(links.find(link => link.displayText === `Table ${insertFirst ? 2 : 1}`)?.href).toBe(authorNode.objectReferences[0]?.href);
    expect(links.find(link => link.displayText === "Figure 1")?.href).toBe(authorNode.objectReferences[1]?.href);
    expect(projection.content.find(node => node.type === "markdown_block" && node.blockId === table.id)).not.toHaveProperty("tableCaption");
    expect(manuscriptExportContent(projection)).toBe(projection.content);
  }
});

it("only marks structured references that have printable targets", () => {
  const prose = { ...author, text: "[[sestina:table:target-table]] [fake](sestina-object:table:target-table) [marker](sestina-object:print:0) [website](https://example.test) [file](C:/local/file) [[sestina:figure:missing]]" };
  const current = { ...document, sections: [{ ...resultsSection, blocks: [table, prose] }] };
  const projection = createManuscriptExportProjection(current, identity, new Map());
  const node = manuscriptPrintContent(projection).find(item => item.type === "markdown_block" && item.blockId === author.id);
  expect(node).toMatchObject({ objectReferences: [expect.objectContaining({ kind: "table", blockId: table.id })] });
  if (node?.type !== "markdown_block") throw new Error("Missing authored paragraph");
  const paragraph = node.nodes[0];
  if (paragraph?.type !== "paragraph") throw new Error("Missing paragraph");
  const links = paragraph.children.filter(child => child.type === "link");
  expect(links.map(link => link.displayText)).toEqual(["Table 1", "fake", "marker", "website (https://example.test)", "file (C:/local/file)"]);
  expect(node.objectReferences?.map(reference => reference.href)).not.toContain("sestina-object:table:target-table");
  expect(node.objectReferences?.map(reference => reference.href)).not.toContain("sestina-object:print:0");

  const noTable = { ...current, sections: [{ ...resultsSection, blocks: [{ ...table, text: "Not a rendered table" }, prose] }] };
  const invalidNode = manuscriptPrintContent(createManuscriptExportProjection(noTable, identity, new Map()))
    .find(item => item.type === "markdown_block" && item.blockId === author.id);
  expect(invalidNode).toMatchObject({ objectReferences: [] });
});

it("preserves frozen content when it cannot confirm a reference against the original text", () => {
  const projection = createManuscriptExportProjection(document, identity, figures);
  const section = projection.sections[0];
  if (!section) throw new Error("Missing projected results section");
  const changed = { ...projection, sections: [{ ...section, blocks: section.blocks.map(block => block.blockId === author.id
    ? { ...block, originalText: `${block.originalText} changed` } : block) }] };
  const frozen = projection.content.find(node => node.type === "markdown_block" && node.blockId === author.id);
  const print = manuscriptPrintContent(changed).find(node => node.type === "markdown_block" && node.blockId === author.id);
  expect(print).toMatchObject({ ...frozen, objectReferences: [] });
});

it("exports references to stable table and figure blocks and renumbers the same table", async () => {
  for (const insertFirst of [false, true]) {
    const firstTable = { ...table, id: "other-table", tableTitle: "Earlier table" };
    const current = { ...document, sections: [{ ...document.sections[0]!, blocks: [...(insertFirst ? [firstTable] : []), table, author, figure] }] };
    const projection = createManuscriptExportProjection(current, identity, figures);
    const manifest = createManuscriptDocxReflowManifest(projection);
    const tableAnchor = manifest.anchors.find(anchor => anchor.blockId === table.id && anchor.nodeKind === "table_cell")?.bookmark;
    const figureAnchor = manifest.anchors.find(anchor => anchor.blockId === figure.id && anchor.nodeKind === "figure_image")?.bookmark;
    const xml = documentXml(await createManuscriptDocx(projection));
    expect(tableAnchor).toBeTruthy();
    expect(figureAnchor).toBeTruthy();
    expect(xml).toContain(`w:anchor="${tableAnchor}"`);
    expect(xml).toContain(`w:anchor="${figureAnchor}"`);
    expect(xml).toContain(`Table ${insertFirst ? 2 : 1}`);
    expect(xml).toContain("Figure 1");
    expect(xml).toContain("Run 3 group means");
  }
});

it("renders a removed table target with a prompt instead of binding to another table", async () => {
  const current = { ...document, sections: [{ ...document.sections[0]!, blocks: [{ ...table, id: "other-table" }, author, figure] }] };
  const projection = createManuscriptExportProjection(current, identity, figures);
  const xml = documentXml(await createManuscriptDocx(projection));
  expect(xml).toContain("Table missing. Choose again.");
});

it("shows the current numbered table label in Markdown", () => {
  const noFigure = { ...document, sections: [{ ...document.sections[0]!, blocks: [table, { ...author, text: "[[sestina:table:target-table]] lists Run 3." }] }] };
  const markdown = renderManuscriptMarkdown(noFigure);
  expect(markdown).toContain("Table 1");
  expect(markdown).toContain("Run 3 group means");
  expect(markdown).not.toContain("[[sestina:table:target-table]]");
});

it("round-trips unchanged reference text through Word and Markdown without treating labels as author edits", async () => {
  const current = { ...document, sections: [{ ...document.sections[0]!, blocks: [table, { ...author, text: "[[sestina:table:target-table]] lists Run 3." }] }] };
  const projection = createManuscriptExportProjection(current, identity, new Map());
  const word = parseExternalManuscriptSnapshot({ bytes: await createManuscriptDocx(projection), format: "docx", projection });
  expect(word.blocks.find(block => block.blockId === author.id)).toMatchObject({ anchorStatus: "verified", externalText: current.sections[0]!.blocks[1]!.text });
  const anchored = renderManuscriptHandoffMarkdown(current, projection, true);
  const plain = renderManuscriptHandoffMarkdown(current, projection);
  const markdown = parseExternalManuscriptSnapshot({ bytes: Buffer.from(anchored), format: "markdown", projection, baseMarkdown: plain });
  expect(markdown.blocks.find(block => block.blockId === author.id)).toMatchObject({ anchorStatus: "verified", externalText: current.sections[0]!.blocks[1]!.text });
  expect(markdown.unmapped).toEqual([]);
  const edited = parseExternalManuscriptSnapshot({ bytes: Buffer.from(anchored.replace("lists Run 3.", "lists Run 3 values.")), format: "markdown", projection, baseMarkdown: plain });
  expect(edited.blocks.find(block => block.blockId === author.id)).toMatchObject({ anchorStatus: "verified", externalText: "[[sestina:table:target-table]] lists Run 3 values." });
  const changedLink = parseExternalManuscriptSnapshot({ bytes: Buffer.from(anchored.replace("[Table 1](#sestina-table-target-table)", "[Table 2](#sestina-table-target-table)")), format: "markdown", projection, baseMarkdown: plain });
  expect(changedLink.blocks.find(block => block.blockId === author.id)?.anchorStatus).toBe("invalid");
});
