import { expect, it } from "vitest";
import { inflateRawSync } from "node:zlib";
import { unzipSync, zipSync } from "../../packages/core/node_modules/fflate/esm/index.mjs";
import { renderManuscriptMarkdown } from "@sestina/research";
import {
  createManuscriptDocx,
  createManuscriptDocxReflowManifest,
  createManuscriptExportProjection,
  KernelManuscripts,
  manuscriptExportContent,
  manuscriptReferenceId,
  type ManuscriptDocument,
} from "@sestina/core";
import { decorateManuscriptHandoffMarkdown, parseExternalManuscriptSnapshot, wrapManuscriptHandoffBlock } from "../../packages/core/src/manuscript-external-format.js";
import { agentFixture } from "./agent-fixture.js";

const referenceLines = (projection: ReturnType<typeof createManuscriptExportProjection>) =>
  manuscriptExportContent(projection).find(node => node.type === "reference");

function documentXml(input: Uint8Array) {
  const bytes = Buffer.from(input);
  let offset = 0;
  while (offset + 30 <= bytes.length && bytes.readUInt32LE(offset) === 0x04034b50) {
    const method = bytes.readUInt16LE(offset + 8), compressedSize = bytes.readUInt32LE(offset + 18),
      nameLength = bytes.readUInt16LE(offset + 26), extraLength = bytes.readUInt16LE(offset + 28),
      nameStart = offset + 30, name = bytes.toString("utf8", nameStart, nameStart + nameLength),
      dataStart = nameStart + nameLength + extraLength, compressed = bytes.subarray(dataStart, dataStart + compressedSize);
    if (name === "word/document.xml") return (method === 0 ? compressed : method === 8 ? inflateRawSync(compressed) : Buffer.alloc(0)).toString("utf8");
    offset = dataStart + compressedSize;
  }
  throw new Error("word_document_missing");
}

function transformDocx(input: Uint8Array, update: (xml: string) => string) {
  const archive = unzipSync(input), files: Record<string, Uint8Array> = { ...archive };
  files["word/document.xml"] = Buffer.from(update(Buffer.from(files["word/document.xml"] ?? []).toString("utf8")), "utf8");
  return zipSync(files);
}

function docxWithComments(input: Uint8Array, targets: { bookmark: string; needle: string; id: string; body: string }[]) {
  const archive = unzipSync(input), files: Record<string, Uint8Array> = { ...archive };
  let xml = Buffer.from(files["word/document.xml"] ?? []).toString("utf8");
  for (const target of targets) {
    const startTag = new RegExp(`<w:bookmarkStart(?=[^>]*w:name="${target.bookmark}")[^>]*/>`).exec(xml)?.[0];
    if (!startTag) throw new Error("comment_anchor_missing");
    const bookmarkId = /w:id="([^"]+)"/.exec(startTag)?.[1];
    if (!bookmarkId) throw new Error("comment_anchor_id_missing");
    const anchorStart = xml.indexOf(startTag) + startTag.length, anchorEnd = xml.indexOf(`<w:bookmarkEnd w:id="${bookmarkId}"/>`, anchorStart);
    if (anchorEnd < anchorStart) throw new Error("comment_anchor_end_missing");
    const region = xml.slice(anchorStart, anchorEnd), match = [...region.matchAll(/(<w:t(?:\s[^>]*)?>)([\s\S]*?)<\/w:t>/g)].find(row => (row[2] ?? "").includes(target.needle));
    if (match?.index === undefined) throw new Error("comment_target_text_missing");
    const textStart = anchorStart + match.index, runStart = xml.lastIndexOf("<w:r>", textStart), runEnd = xml.indexOf("</w:r>", textStart) + "</w:r>".length;
    if (runStart < anchorStart || runEnd < "</w:r>".length || runEnd > anchorEnd) throw new Error("comment_target_run_missing");
    xml = `${xml.slice(0, runStart)}<w:commentRangeStart w:id="${target.id}"/>${xml.slice(runStart, runEnd)}<w:commentRangeEnd w:id="${target.id}"/><w:r><w:commentReference w:id="${target.id}"/></w:r>${xml.slice(runEnd)}`;
  }
  files["word/document.xml"] = Buffer.from(xml, "utf8");
  const relationships = Buffer.from(files["word/_rels/document.xml.rels"] ?? []).toString("utf8");
  if (!relationships.includes("/relationships/comments\"")) files["word/_rels/document.xml.rels"] = Buffer.from(relationships.replace("</Relationships>", '<Relationship Id="rIdTestComments" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments" Target="comments.xml"/></Relationships>'), "utf8");
  const contentTypes = Buffer.from(files["[Content_Types].xml"] ?? []).toString("utf8");
  if (!contentTypes.includes("/word/comments.xml")) files["[Content_Types].xml"] = Buffer.from(contentTypes.replace("</Types>", '<Override PartName="/word/comments.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml"/></Types>'), "utf8");
  const commentsXml = Buffer.from(files["word/comments.xml"] ?? []).toString("utf8"), additions = targets.map(target => `<w:comment w:id="${target.id}" w:author="Reviewer" w:initials="R"><w:p><w:r><w:t>${target.body}</w:t></w:r></w:p></w:comment>`).join("");
  files["word/comments.xml"] = Buffer.from(commentsXml.includes("</w:comments>")
    ? commentsXml.replace("</w:comments>", `${additions}</w:comments>`)
    : commentsXml.replace(/<w:comments([^>]*)\/>/, `<w:comments$1>${additions}</w:comments>`), "utf8");
  return zipSync(files);
}

it("exports bound bibliography fields and exact provenance through one projection without moving author anchors", async () => {
  const fixture = await agentFixture();
  try {
    const source = fixture.source.sourceRef;
    if (!source?.revisionId) throw new Error("fixture_source_missing");
    const sourceRef = { ...source, revisionId: source.revisionId };
    const created = await new KernelManuscripts(fixture.k.database, fixture.k.projectId).create({
      requestId: "bibliography-export-manuscript",
      title: "Synthetic bibliography export",
      language: "zh-CN",
      selected: { briefVersionId: null, design: null, literature: null, results: null, reproductionReportId: null },
    });
    const reference = {
      id: manuscriptReferenceId(sourceRef),
      sourceRef,
      sourceName: fixture.source.material.name,
      title: "An exact Chinese title",
      authors: ["王明", "研究小组"],
      year: 2024,
      doi: "10.1234/synthetic.24",
      missingFields: [],
      bibliographyBinding: {
        schemaVersion: "1.0.0" as const,
        artifactId: "rart_12345678901234567890123456",
        revisionId: "rrev_12345678901234567890123456",
        adoptionReceiptId: "rrcp_12345678901234567890123456",
        entryId: "bib_entry_123",
        entryDigest: "a".repeat(64),
        projectionVersion: "1.0.0" as const,
        confirmationReason: "合成测试中由作者确认对应关系",
      },
      bibliographyProjection: {
        schemaVersion: "1.0.0" as const,
        citekey: "wang2024synthetic",
        entryType: "article",
        format: "bibtex" as const,
        authors: ["王明", "研究小组"],
        date: "2024-03",
        year: 2024,
        title: "An exact Chinese title",
        doi: "10.1234/synthetic.24",
        containerTitle: "本地研究期刊",
        publisher: null,
        volume: "7",
        issue: "2",
        page: "11-19",
        url: "https://example.invalid/synthetic",
        rawFields: { author: "王明 and 研究小组", title: "An exact Chinese title", year: "2024", journal: "本地研究期刊", customField: "原始字段值" },
        unsupportedFields: ["customField"],
      },
    };
    const document = { ...created.manuscript, references: [reference] } as unknown as ManuscriptDocument;
    const identity = {
      projectId: fixture.k.projectId,
      manuscriptId: document.manuscriptId,
      draftId: document.draftId,
      artifactId: "rart_22345678901234567890123456",
      revisionId: "rrev_22345678901234567890123456",
      receiptId: "rrcp_22345678901234567890123456",
      revisionDigest: "b".repeat(64),
      title: document.title,
      language: document.language,
      version: document.version,
    };
    const legacyReference = {
      id: manuscriptReferenceId(sourceRef), sourceRef, sourceName: fixture.source.material.name,
      title: null, authors: [], year: null, doi: null, missingFields: ["author", "year", "doi", "title"],
    },
      legacy = createManuscriptExportProjection({ ...document, references: [legacyReference] } as unknown as ManuscriptDocument, identity, new Map()),
      legacyRefNode = referenceLines(legacy);
    expect(legacy.schemaVersion).toBe("1.0.0");
    expect(legacyRefNode?.type).toBe("reference");
    if (legacyRefNode?.type !== "reference") throw new Error("legacy_reference_node_missing");
    expect(legacyRefNode.lines).toEqual([
      "[1] 作者缺失 / Author metadata missing (年份缺失 / Year metadata missing). 题名缺失 / Title metadata missing. DOI 缺失 / DOI metadata missing.",
      `来源文件 / Source record: ${fixture.source.material.name}.`,
      `确切版本 / Exact version: ${sourceRef.artifactId}@${sourceRef.revisionId}.`,
      "访问范围 / Access scope: unknown; this reference does not establish full-text access.",
      "缺失字段 / Missing fields: author, year, doi, title.",
    ]);
    const first = createManuscriptExportProjection(document, identity, new Map());
    const refNode = referenceLines(first);
    expect(refNode?.type).toBe("reference");
    if (refNode?.type !== "reference") throw new Error("reference_node_missing");
    expect(refNode.lines.join("\n")).toContain("王明, 研究小组");
    expect(refNode.lines.join("\n")).toContain("本地研究期刊, 卷 7, 期 2, 页 11-19");
    expect(refNode.lines.join("\n")).toContain("10.1234/synthetic.24");
    expect(refNode.lines.join("\n")).toContain("Bibliography binding");
    expect(refNode.record.bibliographyProjection?.rawFields.customField).toBe("原始字段值");
    expect(first.sourceAppendix.some(entry => entry.kind === "reference" && entry.lines.some(line => line.includes(reference.bibliographyBinding.entryId)))).toBe(true);
    expect(first.sourceAppendix.some(entry => entry.kind === "reference" && entry.lines.some(line => line.includes("原始字段值")))).toBe(true);

    const second = createManuscriptExportProjection({
      ...document,
      references: [{
        ...reference,
        year: 2025,
        bibliographyProjection: { ...reference.bibliographyProjection, schemaVersion: "1.0.0" as const, date: "2025", year: 2025 },
      }],
    }, identity, new Map());
    const firstManifest = createManuscriptDocxReflowManifest(first), secondManifest = createManuscriptDocxReflowManifest(second);
    expect(firstManifest.anchors.filter(anchor => anchor.role === "author").map(anchor => anchor.bookmark))
      .toEqual(secondManifest.anchors.filter(anchor => anchor.role === "author").map(anchor => anchor.bookmark));
    expect(firstManifest.anchors.filter(anchor => anchor.nodeId.startsWith("reference:" )).map(anchor => anchor.bookmark))
      .toEqual(secondManifest.anchors.filter(anchor => anchor.nodeId.startsWith("reference:" )).map(anchor => anchor.bookmark));

    const docx = await createManuscriptDocx(first);
    const xml = documentXml(docx);
    expect(xml).toContain("王明");
    expect(xml).toContain("本地研究期刊");
    expect(xml).toContain("Bibliography binding");
    expect(first.projectionHash).not.toBe(second.projectionHash);
  } finally {
    await fixture.close();
  }
});

it("keeps tampered generated bibliography text and comments outside trusted author reflow", async () => {
  const fixture = await agentFixture();
  try {
    const manuscripts = new KernelManuscripts(fixture.k.database, fixture.k.projectId),
      created = await manuscripts.create({ requestId: "bibliography-reflow-compatibility", title: "Bound bibliography reflow", language: "en",
        selected: { briefVersionId: null, design: null, literature: null, results: null, reproductionReportId: null } }),
      introduction = created.manuscript.sections.find(section => section.kind === "introduction"),
      originalBlock = introduction?.blocks[0];
    if (!introduction || !originalBlock) throw new Error("author_block_missing");
    const authorText = "Author body remains stable.", authored = await manuscripts.save({ manuscriptId: created.manuscript.manuscriptId,
      draftId: created.manuscript.draftId, requestId: "bibliography-reflow-author-text", edits: [{ blockId: originalBlock.id, text: authorText }] }),
      source = fixture.source.sourceRef;
    if (!source?.revisionId) throw new Error("source_ref_missing");
    const sourceRef = { ...source, revisionId: source.revisionId }, reference = {
      id: manuscriptReferenceId(sourceRef), sourceRef, sourceName: fixture.source.material.name,
      title: "Bibliography title for reflow", authors: ["Synthetic Author"], year: 2024, doi: "10.1234/reflow",
      missingFields: [],
      bibliographyBinding: { schemaVersion: "1.0.0" as const, artifactId: "rart_12345678901234567890123456", revisionId: "rrev_12345678901234567890123456",
        adoptionReceiptId: "rrcp_12345678901234567890123456", entryId: "bib_entry_reflow", entryDigest: "c".repeat(64), projectionVersion: "1.0.0" as const,
        confirmationReason: "Synthetic researcher confirmation" },
      bibliographyProjection: { schemaVersion: "1.0.0" as const, citekey: "synthetic2024", entryType: "article", format: "bibtex" as const,
        authors: ["Synthetic Author"], date: "2024", year: 2024, title: "Bibliography title for reflow", doi: "10.1234/reflow", containerTitle: "Synthetic Journal",
        publisher: null, volume: null, issue: null, page: null, url: null, rawFields: { title: "Bibliography title for reflow", author: "Synthetic Author", year: "2024" }, unsupportedFields: [] },
    }, document = { ...authored.manuscript, references: [reference] } as unknown as ManuscriptDocument,
      exportIdentity = { projectId: document.projectId, manuscriptId: document.manuscriptId, draftId: document.draftId,
        artifactId: "rart_22345678901234567890123456", revisionId: "rrev_22345678901234567890123456", receiptId: "rrcp_22345678901234567890123456",
        revisionDigest: "d".repeat(64), title: document.title, language: document.language, version: document.version },
      projection = createManuscriptExportProjection(document, exportIdentity, new Map()), manifest = createManuscriptDocxReflowManifest(projection),
      authorAnchors = manifest.anchors.filter(anchor => anchor.role === "author");
    expect(authorAnchors.length).toBeGreaterThan(0);

    const baselineMarkdown = renderManuscriptMarkdown(document), frozenMarkdown = decorateManuscriptHandoffMarkdown(
      renderManuscriptMarkdown(document, { wrapBlock: block => wrapManuscriptHandoffBlock(block, projection) }), projection),
      tamperedMarkdown = frozenMarkdown.replace("Bibliography title for reflow", "Tampered bibliography title"),
      markdownImport = parseExternalManuscriptSnapshot({ bytes: Buffer.from(tamperedMarkdown), format: "markdown", projection, baseMarkdown: baselineMarkdown }),
      mappedMarkdownAuthor = markdownImport.blocks.find(block => block.blockId === originalBlock.id);
    expect(mappedMarkdownAuthor).toMatchObject({ externalText: authorText, anchorStatus: "verified" });
    expect(markdownImport.unmapped.some(item => item.text.includes("Tampered bibliography title"))).toBe(true);
    expect(markdownImport.blocks.every(block => !block.externalText.includes("Tampered bibliography title"))).toBe(true);

    const referenceAnchor = manifest.anchors.find(anchor => anchor.nodeId === `reference:${reference.id}:0`),
      authorAnchor = authorAnchors.find(anchor => anchor.blockId === originalBlock.id);
    if (!referenceAnchor || !authorAnchor) throw new Error("bibliography_or_author_anchor_missing");
    const docx = await createManuscriptDocx(projection), tamperedDocx = transformDocx(docx,
      xml => xml.replaceAll("Bibliography title for reflow", "Tampered bibliography title")),
      commentedDocx = docxWithComments(tamperedDocx, [
        { bookmark: authorAnchor.bookmark, needle: authorText, id: "1", body: "Please preserve this author comment." },
        { bookmark: referenceAnchor.bookmark, needle: "Tampered bibliography title", id: "2", body: "This generated reference is not an author block." },
      ]),
      docxImport = parseExternalManuscriptSnapshot({ bytes: commentedDocx, format: "docx", projection }),
      mappedDocxAuthor = docxImport.blocks.find(block => block.blockId === originalBlock.id),
      authorComment = docxImport.comments.find(comment => comment.commentId === "1"),
      generatedComment = docxImport.comments.find(comment => comment.commentId === "2");
    expect(mappedDocxAuthor).toMatchObject({ externalText: authorText, anchorStatus: "verified" });
    expect(docxImport.blocks.every(block => !block.externalText.includes("Tampered bibliography title"))).toBe(true);
    expect(authorComment?.mapping).toMatchObject({ status: "confirmed_candidate", sectionId: authorAnchor.sectionId, blockId: originalBlock.id });
    expect(generatedComment?.mapping.status).toBe("unsupported");
    expect(generatedComment?.mapping.reasonCodes).toContain("comment_targets_generated_or_unrepresented_content");

    const updatedReference = { ...reference, year: 2025, bibliographyProjection: { ...reference.bibliographyProjection, date: "2025", year: 2025 } },
      updatedProjection = createManuscriptExportProjection({ ...document, references: [updatedReference] }, exportIdentity, new Map()),
      updatedAuthorAnchors = createManuscriptDocxReflowManifest(updatedProjection).anchors.filter(anchor => anchor.role === "author");
    expect(updatedAuthorAnchors).toEqual(authorAnchors);
  } finally {
    await fixture.close();
  }
});
