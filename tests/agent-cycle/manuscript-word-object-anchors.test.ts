import { unzipSync, zipSync } from "../../packages/core/node_modules/fflate/esm/index.mjs";
import { expect, it } from "vitest";
import { createManuscriptDocx, createManuscriptDocxReflowManifest, createManuscriptExportProjection } from "@sestina/core";
import type { ManuscriptDocument } from "@sestina/research";
import { parseExternalManuscriptSnapshot } from "../../packages/core/src/manuscript-external-format.js";

const identity = { projectId: "project", manuscriptId: "manuscript", draftId: "draft", artifactId: "artifact", revisionId: "revision", receiptId: "receipt", revisionDigest: "a".repeat(64), title: "Study", language: "en", version: 1 };
const base = { basis: "author_claim" as const, sourceRefs: [], citations: [], resultRefs: [], resultSources: [], bindings: [], bindingStatus: "unverified" as const, updateStatus: "current" as const };
const document = {
  format: "sestina-manuscript-draft", schemaVersion: "1.0.0", projectId: `rprj_${"0".repeat(26)}`, manuscriptId: `rman_${"0".repeat(26)}`,
  draftId: "draft", parentDraftId: null, previousDraftId: null, version: 1, title: "Study", language: "en",
  selection: { briefVersionId: null, design: null, literature: null, results: null, reproductionReportId: null, revisionEvidence: [] },
  sections: [{ id: "results", kind: "results", title: "Results", blocks: [
    { ...base, id: "table", kind: "table", text: "| Group | Mean |\n| --- | --- |\n| A | 40 |", tableTitle: "Group means" },
    { ...base, id: "prose", kind: "prose", text: "[[sestina:table:table]] lists the group means." },
  ] }], references: [], terminology: [],
} as ManuscriptDocument;

async function changedDocx(update: (xml: string, authorAnchor: string, tableAnchor: string) => string) {
  const projection = createManuscriptExportProjection(document, identity, new Map());
  const manifest = createManuscriptDocxReflowManifest(projection);
  const authorAnchor = manifest.anchors.find(anchor => anchor.blockId === "prose")?.bookmark;
  const tableAnchor = manifest.anchors.find(anchor => anchor.blockId === "table" && anchor.nodeKind === "table_cell")?.bookmark;
  if (!authorAnchor || !tableAnchor) throw new Error("Missing test anchors");
  const archive = unzipSync(await createManuscriptDocx(projection));
  archive["word/document.xml"] = Buffer.from(update(Buffer.from(archive["word/document.xml"] ?? []).toString("utf8"), authorAnchor, tableAnchor));
  return parseExternalManuscriptSnapshot({ bytes: zipSync(archive), format: "docx", projection });
}

it("accepts Word's adjacent body bookmark and local hyperlink field in a returned paragraph", async () => {
  const result = await changedDocx((xml, author, table) => {
    const paragraph = (xml.match(/<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g) ?? []).find(item => item.includes(`w:name="${author}"`));
    if (!paragraph) throw new Error("Missing authored paragraph");
    const start = paragraph.match(/<w:bookmarkStart\b[^>]*\/>/)?.[0];
    const link = paragraph.match(new RegExp(`<w:hyperlink[^>]*w:anchor="${table}"[^>]*>([\\s\\S]*?)<\\/w:hyperlink>`));
    if (!start || !link) throw new Error("Missing authored bookmark or hyperlink");
    const field = `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText>HYPERLINK \\l "${table}"</w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>${link[1]}<w:r><w:fldChar w:fldCharType="end"/></w:r>`;
    return xml.replace(paragraph, start + paragraph.replace(start, "").replace(link[0], field));
  });
  expect(result.unsupported.map(issue => issue.code)).not.toContain("field_code");
  expect(result.blocks.find(block => block.blockId === "prose")?.anchorStatus).toBe("verified");
});

it("keeps other Word field instructions outside supported returns", async () => {
  const result = await changedDocx((xml, _author, table) => xml.replace(
    new RegExp(`<w:hyperlink[^>]*w:anchor="${table}"[^>]*>([\\s\\S]*?)<\\/w:hyperlink>`),
    '<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText>HYPERLINK "https://example.invalid"</w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>$1<w:r><w:fldChar w:fldCharType="end"/></w:r>',
  ));
  expect(result.unsupported.map(issue => issue.code)).toContain("field_code");
});

it("rejects a body bookmark whose next paragraph is not its actual paragraph", async () => {
  const result = await changedDocx((xml, author) => {
    const paragraph = (xml.match(/<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g) ?? []).find(item => item.includes(`w:name="${author}"`));
    const start = paragraph?.match(/<w:bookmarkStart\b[^>]*\/>/)?.[0];
    if (!paragraph || !start) throw new Error("Missing authored bookmark");
    return xml.replace(paragraph, start + "<w:p/>" + paragraph.replace(start, ""));
  });
  expect(result.blocks.find(block => block.blockId === "prose")?.anchorStatus).toBe("invalid");
});
