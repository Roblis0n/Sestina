import { describe, expect, it } from "vitest";
import { parseWorkflowInput } from "@sestina/research";

const commentText = "Please clarify the statement.";
const docxOrigin = {
  kind: "docx_comment",
  snapshotCandidateId: "candidate-1",
  snapshotId: "snapshot-1",
  commentId: "24",
  fileDigest: "a".repeat(64),
  parserVersion: "sestina-docx-comments/1",
  externalQuote: "The exact external sentence.",
  locator: { part: "word/document.xml", bookmark: "sestina_bm_1" },
  sourceRange: { start: 15, end: 45, coordinateSpace: "document_visible_text", bookmark: "sestina_bm_1" },
  mapping: {
    status: "confirmed_candidate",
    sectionId: "section-1",
    blockId: "block-1",
    nodeId: "node-1",
    field: "text",
    start: 0,
    end: "The exact external sentence.".length,
    quote: "The exact external sentence.",
    reasonCodes: [],
  },
  reportedAuthor: { author: "Unverified Word author", initials: "UW" },
  reportedDate: "2026-10-25T12:00:00Z",
  externalState: {
    resolved: false,
    threaded: false,
    replies: [],
    unsupportedParts: [],
  },
};

function workflow(comments: unknown[], commentIds = ["24"]) {
  return parseWorkflowInput({
    schemaVersion: "1.0.0",
    kind: "opinion_decompose",
    revision: 1,
    config: {
      roundCandidateId: "round-candidate",
      draftCandidateId: "round-draft",
      commentIds,
      manuscript: { artifactId: "manuscript", revisionId: "revision-1", digest: "b".repeat(64) },
      comments,
      confirmed: true,
    },
  });
}

describe("DOCX comments in opinion decomposition workflows", () => {
  it("retains a complete inline comment origin without inventing a sourceKey", () => {
    const parsed = workflow([{ id: "24", text: commentText, start: 0, end: commentText.length, docxOrigin }]);
    expect(parsed.config.comments).toEqual([
      { id: "24", text: commentText, start: 0, end: commentText.length, docxOrigin },
    ]);
  });

  it("continues to validate ordinary source-backed comments", () => {
    const parsed = workflow(
      [{ id: "24", text: commentText, sourceKey: "source:revision:fragment", start: 0, end: commentText.length }],
    );
    expect(parsed.config.comments).toHaveLength(1);
    expect((parsed.config.comments as { sourceKey: string }[])[0]?.sourceKey).toBe("source:revision:fragment");
  });

  it("rejects inline comments without their frozen snapshot identity", () => {
    const { snapshotId, ...incompleteOrigin } = docxOrigin;
    expect(snapshotId).toBe("snapshot-1");
    expect(() => workflow([
      { id: "24", text: commentText, start: 0, end: commentText.length, docxOrigin: incompleteOrigin },
    ])).toThrow();
  });

  it("keeps the full selected DOCX comment above the ordinary text-comment limit", () => {
    const longText = "Full comment text. ".repeat(1_100), externalQuote = "External quoted text. ".repeat(1_100),
      longOrigin = {
        ...docxOrigin,
        externalQuote,
        sourceRange: { start: 0, end: externalQuote.length, coordinateSpace: "document_visible_text", bookmark: "sestina_bm_1" },
        mapping: { ...docxOrigin.mapping, start: 0, end: externalQuote.length, quote: externalQuote },
      },
      parsed = workflow([{ id: "24", text: longText, start: 0, end: longText.length, docxOrigin: longOrigin }]);
    expect((parsed.config.comments as { text: string; docxOrigin: { externalQuote: string } }[])[0]).toMatchObject({ text: longText, docxOrigin: { externalQuote } });
  });
});
