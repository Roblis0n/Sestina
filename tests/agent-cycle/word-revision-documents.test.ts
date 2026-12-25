import { describe, expect, it, vi } from "vitest";
import { augmentManuscriptHandoff, documentByteHash } from "../../apps/desktop/src/manuscript-documents.js";
import { createRevisionDocuments, revisionPrintHtml } from "../../apps/desktop/src/revision-documents.js";
type RevisionResponseDocument = Parameters<typeof revisionPrintHtml>[0];

const identity = { artifactId: "rart_test", revisionId: "rrev_test", receiptId: "rrcp_test" };
function doc(): RevisionResponseDocument {
  return { options: { name: "Draft", description: "Private notes", title: "Test", preface: "<script>alert(1)</script>", groupBy: "round",
    includeLocation: true, includeAttachments: true, includeEvidence: true, docx: true, pdf: false },
    manuscript: { ...identity, manuscriptId: "rman_test", draftId: "md_test" },
    entries: [{ roundCandidateId: "mat_round", roundId: "round", replies: identity, matrix: identity, replyText: "Original export",
      items: [{ itemId: "item", source: "Reviewer", summary: "", original: "How many?", disposition: { kind: "explain", reason: "" }, location: "",
        responses: [{ responseId: "response", text: "Three.", evidence: [], calibrationStatus: "verified" }] }], attachments: [] }] };
}
const file = (name: string, text: string) => ({ name, text, encoding: "utf8" as const, bytes: Buffer.byteLength(text), digest: documentByteHash(text) });

describe("response documents in revision packages", () => {
  it("includes the requested native document, and indexes its actual bytes under both manifests", async () => {
    const print = vi.fn();
    const responses = await createRevisionDocuments(doc(), print);
    expect(print).not.toHaveBeenCalled();
    expect(responses.map(row => row.format)).toEqual(["docx"]);
    const revision = file("返修来源与版本索引.json", JSON.stringify({ format: "sestina-revision-delivery", schemaVersion: "2.0.0", files: [] }));
    const source = file("来源与运行索引.json", JSON.stringify({ files: [{ path: revision.name, digest: revision.digest }] }));
    const base = [file("研究稿件.md", "正文"), file("交接说明.md", "说明"), revision, source];
    const generated = augmentManuscriptHandoff(base, [], { ...identity, projectionHash: "p", layoutVersion: "a", generatorVersion: "b" }, responses);
    const revised = generated.find(row => row.name === revision.name);
    const updatedSource = generated.find(row => row.name === source.name);
    const document = responses[0];
    if (!revised?.text || !updatedSource?.text || !document) throw Error("missing revision files");
    const record = { path: "逐条回复.docx", bytes: document.bytes.length, digest: documentByteHash(document.bytes) };
    expect(JSON.parse(revised.text)).toMatchObject({ files: [record] });
    expect(JSON.parse(updatedSource.text)).toMatchObject({ files: [{ path: revised.name, digest: revised.digest }, record] });
    expect(generated.some(row => row.name === "逐条回复.pdf")).toBe(false);
  });
  it("uses inert escaped text and propagates a PDF failure instead of exporting a partial selection", async () => {
    const input = doc();
    input.options.pdf = true;
    input.options.docx = false;
    input.manuscriptTitle = "Methods & Findings";
    const html = revisionPrintHtml(input);
    expect(html).toContain('<p class="subtitle">稿件　Methods &amp; Findings</p>');
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toMatch(/<script>|Private notes|rrev_|rrcp_/);
    expect(html).toContain("Three.");
    await expect(createRevisionDocuments(input, () => Promise.reject(Error("pdf_resource_timeout")))).rejects.toThrow("pdf_resource_timeout");
    expect(await createRevisionDocuments(undefined, vi.fn())).toEqual([]);
  });
});
