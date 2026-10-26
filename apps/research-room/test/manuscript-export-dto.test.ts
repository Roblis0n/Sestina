import { describe, expect, it } from "vitest";
import { decodeManuscriptExportProjection } from "../client/src/api/manuscript-export-dto.js";

const sourceRef = {
  schemaVersion: "1.0.0", projectId: "rprj_123456789ABCDEFGHJKMNPQRS", artifactId: "rart_123456789ABCDEFGHJKMNPQRS",
  revisionId: "rrev_123456789ABCDEFGHJKMNPQRS", digest: "a".repeat(64), originalDigest: "b".repeat(64), fragmentId: "fragment-1",
  locator: { kind: "text", start: 0, end: 3 }, availability: "parsed", permissionVersion: 1,
};

function projection(sourceKey: string) {
  const citation = {
    sourceKey, start: 0, end: 3, quote: "abc", sourceRef,
    locator: { kind: "text", start: 0, end: 3 }, manuscriptLocation: { sectionId: "section-1", blockId: "block-1", offset: 0 },
  };
  return {
    kind: "sestina-manuscript-export", schemaVersion: "1.0.0", projectionHash: "c".repeat(64),
    identity: {
      projectId: sourceRef.projectId, manuscriptId: "rman_123456789ABCDEFGHJKMNPQRS", draftId: "draft-1",
      artifactId: "rart_23456789ABCDEFGHJKMNPQRS1", revisionId: "rrev_23456789ABCDEFGHJKMNPQRS1",
      receiptId: "receipt-1", revisionDigest: "d".repeat(64), title: "Citation identity", language: "en", version: 1,
    },
    sections: [{ sectionId: "section-1", kind: "abstract", title: "Abstract", blocks: [{
      blockId: "block-1", kind: "literature", basis: "source_fact", bindingStatus: "verified", updateStatus: "current",
      originalText: "abc", nodes: [], citations: [citation], sourceRefs: [sourceRef], resultRefs: [], bindings: [],
    }] }],
    references: [], sourceAppendix: [], warnings: [], content: [{ type: "document_title", text: "Citation identity" }],
  };
}

describe("manuscript export DTO citation identity", () => {
  it("accepts only a source key equal to the citation's exact material identity", () => {
    const key = `${sourceRef.artifactId}:${sourceRef.revisionId}:${sourceRef.fragmentId}`;
    expect(decodeManuscriptExportProjection(projection(key)).sections[0]?.blocks[0]?.citations[0]?.sourceKey).toBe(key);
    expect(() => decodeManuscriptExportProjection(projection("e".repeat(64)))).toThrow("invalid_manuscript_export_projection");
  });
});
