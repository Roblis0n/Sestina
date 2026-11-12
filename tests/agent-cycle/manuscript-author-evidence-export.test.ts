import { unzipSync, zipSync } from "../../packages/core/node_modules/fflate/esm/index.mjs";
import { expect, it } from "vitest";
import { kernelHash, renderManuscriptMarkdown, type ManuscriptCitation, type ManuscriptDocument, type ManuscriptReference } from "@sestina/research";
import { createManuscriptDocx, createManuscriptDocxReflowManifest, createManuscriptExportProjection, KernelManuscripts, parseExternalManuscriptSnapshot } from "@sestina/core";
import { agentFixture } from "./agent-fixture.js";

it("renders explicit bibliography identities and each selected quotation location in manuscript exports", async () => {
  const fixture = await agentFixture(false, "Selected first excerpt. Selected second excerpt. NEVER SELECTED MATERIAL CONTENT.");
  try {
    const manuscripts = new KernelManuscripts(fixture.k.database, fixture.k.projectId);
    const created = await manuscripts.create({ requestId: "explicit-evidence-export", title: "Synthetic author interpretation", language: "en",
      selected: { briefVersionId: null, design: null, literature: null, results: null, reproductionReportId: null } });
    const source = fixture.source.sourceRef;
    const section = created.manuscript.sections.find(item => item.kind === "introduction");
    const template = section?.blocks[0];
    if (!source?.revisionId || !section || !template) throw new Error("fixture_missing");
    const sourceRef = { ...source, revisionId: source.revisionId };
    const secondMaterial = { ...sourceRef, artifactId: "rart_22222222222222222222222222", revisionId: "rrev_22222222222222222222222222" };
    const binding = (entryId: string, digest: string) => ({ schemaVersion: "1.0.0" as const,
      artifactId: "rart_33333333333333333333333333", revisionId: "rrev_33333333333333333333333333",
      adoptionReceiptId: "rrcp_33333333333333333333333333", entryId, entryDigest: digest.repeat(64), projectionVersion: "1.0.0" as const,
      confirmationReason: "The author selected this exact relation." });
    const referenceId = (entryId: string, digest: string) => {
      const { artifactId, revisionId, entryDigest } = binding(entryId, digest);
      return `mref_${kernelHash({ artifactId, revisionId, entryId, entryDigest }).slice(0, 24)}`;
    };
    const firstId = referenceId("entry-a", "a"), secondId = referenceId("entry-b", "b");
    const projection = (citekey: string, title: string) => ({ schemaVersion: "1.0.0" as const, citekey, entryType: "article", format: "bibtex" as const,
      authors: ["Synthetic Author"], date: "2024", year: 2024, title, doi: "10.1234/same-doi", containerTitle: null, publisher: null,
      volume: null, issue: null, page: null, url: null, rawFields: { title }, unsupportedFields: [] });
    const reference = (id: string, entryId: string, digest: string, title: string): ManuscriptReference => ({
      id, sourceRef, sourceName: "summary-only.txt", title, authors: ["Synthetic Author"], year: 2024, doi: "10.1234/same-doi", missingFields: [],
      bibliographyBinding: binding(entryId, digest), bibliographyProjection: projection(entryId, title),
      accessScope: { providedScope: "abstract only", readState: "unknown", readCharacters: null, suppliedCharacters: fixture.source.text.length, gaps: ["Full text not supplied"] },
    });
    const quote = (ref: typeof sourceRef, referenceId: string, blockId: string, text: string, start: number, rowId: string, part: string) => ({
      sourceKey: `${ref.artifactId}:${ref.revisionId}:${ref.fragmentId}`, start, end: start + text.length, quote: text, sourceRef: ref,
      locator: { ...ref.locator, start: ref.locator.start + start, end: ref.locator.start + start + text.length },
      manuscriptLocation: { sectionId: section.id, blockId, offset: 0 }, referenceId,
      authorEvidence: { schemaVersion: "1.0.0", sourceType: "local_author", matrixRef: { artifactId: "rart_55555555555555555555555555", revisionId: "rrev_55555555555555555555555555" },
        adoptionReceiptId: "rrcp_55555555555555555555555555", rowId, rowDigest: kernelHash(rowId), excerptKey: kernelHash(text), linkId: `link_${rowId}`,
        providedScope: part === "abstract" ? "abstract only" : "appendix only", materialPart: part, providedCoverage: "partial", gaps: ["Full text not supplied"],
        relationReason: `The author associated this ${part} with the entry.`, confirmationReason: "The author selected this quotation." },
    }) as ManuscriptCitation;
    const authorEvidence = (text: string) => ({ schemaVersion: "1.0.0" as const, textKind: "synthesis" as const, relationReason: "The researcher relates the selected passages.",
      boundTextDigest: kernelHash(text), boundDraftId: created.manuscript.draftId, supportStatus: "unverified" as const });
    const firstText = "Selected first excerpt", secondText = "Selected second excerpt";
    const firstBlock = { ...template, text: "The author proposes a broad interpretation.", basis: "author_claim", bindingStatus: "unverified", updateStatus: "current",
      authorEvidence: authorEvidence("The author proposes a broad interpretation."), sourceRefs: [sourceRef],
      citations: [quote(sourceRef, firstId, template.id, firstText, 0, "row_one", "abstract"), quote(sourceRef, secondId, template.id, secondText, 24, "row_two", "abstract")] };
    const secondBlock = { ...template, id: "author_second_block", text: "Another interpretation uses the appendix.", basis: "author_claim", bindingStatus: "unverified", updateStatus: "current",
      authorEvidence: authorEvidence("Another interpretation uses the appendix."), sourceRefs: [secondMaterial], citations: [quote(secondMaterial, firstId, "author_second_block", firstText, 0, "row_three", "appendix")] };
    const document = { ...created.manuscript, sections: created.manuscript.sections.map(item => item.id === section.id ? { ...item, blocks: [firstBlock, secondBlock] } : item),
      references: [reference(firstId, "entry-a", "a", "One version"), reference(secondId, "entry-b", "b", "Other version")] } as ManuscriptDocument;
    const identity = { projectId: document.projectId, manuscriptId: document.manuscriptId, draftId: document.draftId,
      artifactId: "rart_44444444444444444444444444", revisionId: "rrev_44444444444444444444444444", receiptId: "rrcp_44444444444444444444444444",
      revisionDigest: "c".repeat(64), title: document.title, language: document.language, version: document.version };
    const output = createManuscriptExportProjection(document, identity, new Map());
    const blocks = output.content.filter(node => node.type === "markdown_block" && [template.id, "author_second_block"].includes(node.blockId));
    const markers = blocks.map(block => block.type === "markdown_block" ? block.nodes.flatMap(node => node.type === "paragraph" ? node.children.filter(child => child.type === "citation_marker").map(child => child.label) : []) : []);
    expect(markers).toEqual([["[1]", "[2]"], ["[1]"]]);
    const index = output.sourceAppendix.filter(entry => entry.kind === "block").flatMap(entry => entry.lines).join("\n");
    expect(index).toContain(firstText);
    expect(index).toContain(secondText);
    expect(index).toContain(sourceRef.fragmentId);
    expect(index).toContain("[0, 22)");
    expect(index).toContain("[24, 47)");
    expect(index).toContain(firstId);
    expect(index).toContain(secondId);
    expect(index).toContain("row_one");
    expect(index).toContain("row_three");
    expect(index).toContain("abstract only");
    expect(index).toContain("appendix only");
    expect(index).toContain("The author associated this appendix with the entry.");
    expect(index).toContain("The author selected this quotation.");
    expect(index).toContain("not establish full-text access or model reading");
    expect(index).not.toContain("NEVER SELECTED MATERIAL CONTENT");
    const markdown = renderManuscriptMarkdown(document);
    expect(markdown).toContain("The author proposes a broad interpretation.[1][2]");
    expect(markdown).toContain("Another interpretation uses the appendix.[1]");
    expect(markdown).toContain("abstract only");
    expect(markdown).toContain("appendix only");
    expect(markdown).not.toContain("NEVER SELECTED MATERIAL CONTENT");
    const docx = await createManuscriptDocx(output);
    const xml = Buffer.from(unzipSync(docx)["word/document.xml"] ?? []).toString("utf8");
    expect(xml).toContain(firstText);
    expect(xml).toContain(secondText);
    expect(xml).toContain(sourceRef.fragmentId);
    expect(xml).toContain("not independently verified");
    expect(xml).toContain("abstract only");
    expect(xml).toContain("appendix only");
    expect(xml).not.toContain("NEVER SELECTED MATERIAL CONTENT");
    const manifest = createManuscriptDocxReflowManifest(output);
    expect(manifest.anchors.filter(anchor => anchor.nodeId === "status:author_evidence")).toEqual(expect.arrayContaining([
      expect.objectContaining({ blockId: template.id, role: "generated" }), expect.objectContaining({ blockId: "author_second_block", role: "generated" }),
    ]));
    expect(manifest.anchors.filter(anchor => anchor.nodeId.startsWith("appendix:block:"))
      .every(anchor => anchor.role === "generated")).toBe(true);
    const unchanged = parseExternalManuscriptSnapshot({ bytes: docx, format: "docx", projection: output });
    expect(unchanged.unmapped.some(item => item.reason === "generated_provenance_requires_review")).toBe(false);
    const files = unzipSync(docx), altered = xml.replace("The author associated this appendix with the entry.", "Tampered generated relation reason.");
    expect(altered).not.toBe(xml);
    files["word/document.xml"] = Buffer.from(altered, "utf8");
    const imported = parseExternalManuscriptSnapshot({ bytes: zipSync(files), format: "docx", projection: output });
    expect(imported.blocks.find(block => block.blockId === template.id)).toMatchObject({ externalText: firstBlock.text, anchorStatus: "verified" });
    expect(imported.blocks.find(block => block.blockId === "author_second_block")).toMatchObject({ externalText: secondBlock.text, anchorStatus: "verified" });
    expect(imported.unmapped.some(item => item.text.includes("Tampered generated relation reason."))).toBe(true);
    expect(imported.unsupported.some(item => item.code === "generated_provenance_changed")).toBe(true);
    expect(imported.blocks.every(block => !block.externalText.includes("Tampered generated relation reason."))).toBe(true);
  } finally {
    await fixture.close();
  }
});
