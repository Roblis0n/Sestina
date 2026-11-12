import { describe, expect, it } from "vitest";
import { decodeManuscriptDocument, decodeManuscriptRead } from "../client/src/api/manuscript-dto.js";
import { decodeManuscriptAuthorEvidenceChoices } from "../client/src/api/manuscript-author-evidence-dto.js";

const digest = "a".repeat(64);
const sourceRef = { schemaVersion: "1.0.0", projectId: "project", artifactId: "material", revisionId: "revision", digest, originalDigest: digest, fragmentId: "fragment", locator: { kind: "text", start: 0, end: 9 }, availability: "parsed", permissionVersion: 1 };
const citation = { sourceKey: "source", start: 1, end: 4, quote: "原文。", locator: sourceRef.locator, sourceRef, referenceId: "entry-one", manuscriptLocation: { sectionId: "section", blockId: "paragraph", offset: 0 }, authorEvidence: { schemaVersion: "1.0.0", sourceType: "local_author", matrixRef: { artifactId: "matrix", revisionId: "matrix-revision" }, adoptionReceiptId: "receipt", rowId: "row", rowDigest: digest, excerptKey: digest, linkId: "link", providedScope: "abstract", materialPart: "abstract", providedCoverage: "complete", relationReason: "原关系", confirmationReason: "此次确认", gaps: ["Only abstract supplied"] } };
const document = () => ({ format: "sestina-manuscript-draft", schemaVersion: "1.0.0", projectId: "project", manuscriptId: "manuscript", draftId: "draft", parentDraftId: null, previousDraftId: null, title: "稿件", language: "zh", version: 1,
  selection: { briefVersionId: null, design: null, literature: null, results: null, reproductionReportId: null, revisionEvidence: [] },
  sections: [{ id: "section", kind: "discussion", title: "讨论", blocks: [{ id: "paragraph", kind: "prose", text: "作者解释。", basis: "author_claim", sourceRefs: [sourceRef], citations: [structuredClone(citation)], resultRefs: [], resultSources: [], bindings: [], bindingStatus: "unverified", updateStatus: "current", authorEvidence: { schemaVersion: "1.0.0", textKind: "synthesis", relationReason: "材料之间存在差异", boundTextDigest: digest, boundDraftId: "draft", supportStatus: "unverified" } }] }],
  references: [{ id: "entry-one", sourceRef, sourceName: "摘要.txt", title: "文献", authors: [], year: null, doi: null, missingFields: ["author", "year", "doi"] }], terminology: [],
});

describe("author evidence manuscript projection", () => {
  it("accepts exact citation and author judgment without promoting claim support", () => {
    const decoded = decodeManuscriptDocument(document());
    expect(decoded.sections[0]?.blocks[0]?.citations[0]?.referenceId).toBe("entry-one");
    expect(decoded.sections[0]?.blocks[0]?.authorEvidence?.supportStatus).toBe("unverified");
  });
  it("rejects an invented support status, a missing adoption receipt and a dangling reference", () => {
    const asserted = document(); asserted.sections[0]!.blocks[0]!.authorEvidence.supportStatus = "verified";
    expect(() => decodeManuscriptDocument(asserted)).toThrow("invalid_manuscript_projection");
    const missingReceipt = document(); missingReceipt.sections[0]!.blocks[0]!.citations[0]!.authorEvidence.adoptionReceiptId = "";
    expect(() => decodeManuscriptDocument(missingReceipt)).toThrow("invalid_manuscript_projection");
    const dangling = document(); dangling.sections[0]!.blocks[0]!.citations[0]!.referenceId = "different-entry";
    expect(() => decodeManuscriptDocument(dangling)).toThrow("invalid_manuscript_projection");
  });
  it("rejects a Kernel citation-number projection for the wrong reference or position", () => {
    const base = { manuscript: document(), markdown: "正文", previewHash: digest, adoption: null, pendingReview: null, sourceStates: [] };
    const exact = [{ blockId: "paragraph", citationIndex: 0, referenceId: "entry-one" }];
    expect(decodeManuscriptRead({ ...base, citationReferenceIds: exact }).citationReferenceIds).toEqual(exact);
    expect(() => decodeManuscriptRead({ ...base, citationReferenceIds: [{ ...exact[0], referenceId: "wrong" }] })).toThrow("invalid_manuscript_projection");
    expect(() => decodeManuscriptRead({ ...base, citationReferenceIds: [{ ...exact[0], citationIndex: 2 }] })).toThrow("invalid_manuscript_projection");
  });
});

describe("author evidence choice projection", () => {
  const binding = { schemaVersion: "1.0.0", artifactId: "bibliography", revisionId: "bibliography-revision", adoptionReceiptId: "bibliography-receipt", entryId: "entry-one", entryDigest: digest, projectionVersion: "1.0.0", confirmationReason: "作者确认材料对应条目" };
  const projection = { schemaVersion: "1.0.0", citekey: "entry", entryType: "article", format: "csl-json", authors: [], date: null, year: null, title: "标题", doi: null, containerTitle: null, publisher: null, volume: null, issue: null, page: null, url: null, rawFields: {}, unsupportedFields: [] };
  const choices = () => ({ matrix: { artifactId: "matrix", revisionId: "matrix-revision" }, matrixId: "matrix-id", receiptId: "receipt", reviewId: "review", newerRevisionId: null, rows: [{ rowId: "row", entryId: "entry-one", fields: { concept: "", context: "", method: "", finding: "发现", limitations: "" }, fieldStates: { concept: "pending", context: "pending", method: "pending", finding: "reported", limitations: "pending" }, note: "", interpretation: "作者判断", unverified: ["不能推广"], state: "current", rowDigest: digest, excerpts: [{ excerptKey: digest, field: "excerpt", linkId: "link", sourceKey: "source", start: 1, end: 4, quote: "原文。", sourceRef, locator: sourceRef.locator, sourceName: "摘要.txt", relation: { part: "abstract", providedCoverage: "complete", providedScope: "abstract", reason: "材料与条目关系" }, availability: "parsed", gaps: ["仅提供摘要"], bibliography: { binding, projection }, dependencyCandidateIds: ["candidate"] }] }] });
  it("keeps the selected excerpt, scope and exact bibliography identity", () => {
    const result = decodeManuscriptAuthorEvidenceChoices(choices());
    expect(result.rows[0]?.excerpts[0]?.bibliography.binding.entryId).toBe("entry-one");
    expect(result.rows[0]?.excerpts[0]?.relation.providedScope).toBe("abstract");
  });
  it("rejects a quote with the wrong range or a bibliography attached to a different row", () => {
    const badQuote = choices(); badQuote.rows[0]!.excerpts[0]!.end = 5;
    expect(() => decodeManuscriptAuthorEvidenceChoices(badQuote)).toThrow("invalid_manuscript_author_evidence_projection");
    const badRelation = choices(); badRelation.rows[0]!.entryId = "different-entry";
    expect(() => decodeManuscriptAuthorEvidenceChoices(badRelation)).toThrow("invalid_manuscript_author_evidence_projection");
  });
});
