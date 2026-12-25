import { describe, expect, it } from "vitest";
import {
  parseOpinionRound,
  renderOpinionMatrix,
  renderOpinionReplies,
  type OpinionRound,
} from "../src/index.js";

const sha = (letter: string) => letter.repeat(64);
const sourceRef = {
  schemaVersion: "1.0.0",
  projectId: "rprj_00000000000000000000000000",
  artifactId: "rart_00000000000000000000000001",
  revisionId: "rrev_00000000000000000000000001",
  digest: sha("a"),
  originalDigest: sha("b"),
  fragmentId: "fragment-1",
  locator: { kind: "text", start: 0, end: 120 },
  availability: "parsed",
  permissionVersion: 1,
} as const;
const round: OpinionRound = {
  format: "sestina-opinion-round",
  schemaVersion: "1.0.0",
  projectId: sourceRef.projectId,
  roundId: "opn_round_01",
  version: 1,
  previousDraftId: null,
  manuscript: {
    artifactId: "rart_00000000000000000000000002",
    revisionId: "rrev_00000000000000000000000002",
    originalDigest: sha("c"),
    parsedDigest: sha("d"),
  },
  comments: [
    {
      id: "opn_comment_01",
      text: "Clarify this wording and report the existing analysis.",
      author: "Reviewer A",
      date: null,
      sourceRef,
      start: 5,
      end: 59,
    },
    {
      id: "opn_comment_02",
      text: "Keep the current scope; expand the scope.",
      author: null,
      date: "2026-10-01",
      sourceRef,
      start: 60,
      end: 101,
    },
  ],
  items: [
    {
      id: "opn_item_01",
      commentId: "opn_comment_01",
      parentItemId: null,
      sourceSpan: {
        start: 0,
        end: 20,
        text: "Clarify this wording",
      },
      summary: "Clarify wording.",
      category: "clarification",
      target: { status: "needs_confirmation" },
      disposition: { kind: "adopt", reason: "" },
      workStatus: "candidate_ready",
      taskLinks: [],
      changes: [],
      evidenceRefs: [],
      resultRefs: [],
    },
    {
      id: "opn_item_02",
      commentId: "opn_comment_01",
      parentItemId: null,
      sourceSpan: {
        start: 25,
        end: 53,
        text: "report the existing analysis",
      },
      summary: "Describe the completed analysis.",
      category: "evidence",
      target: { status: "unlocated" },
      disposition: { kind: "explain", reason: "Existing result is available." },
      workStatus: "not_started",
      taskLinks: [],
      changes: [],
      evidenceRefs: [],
      resultRefs: [],
    },
    {
      id: "opn_item_03",
      commentId: "opn_comment_02",
      parentItemId: null,
      sourceSpan: { start: 0, end: 22, text: "Keep the current scope" },
      summary: "Keep scope unchanged.",
      category: "method_scope",
      target: { status: "unlocated" },
      disposition: { kind: "clarify", reason: "Conflicts with the next item." },
      workStatus: "blocked",
      taskLinks: [],
      changes: [],
      evidenceRefs: [],
      resultRefs: [],
    },
    {
      id: "opn_item_04",
      commentId: "opn_comment_02",
      parentItemId: null,
      sourceSpan: { start: 24, end: 41, text: "expand the scope." },
      summary: "Expand scope.",
      category: "method_scope",
      target: { status: "unlocated" },
      disposition: { kind: "defer", reason: "Conflicts with prior item." },
      workStatus: "not_started",
      taskLinks: [],
      changes: [],
      evidenceRefs: [],
      resultRefs: [],
    },
  ],
  unprocessed: [
    {
      id: "opn_unprocessed_01",
      commentId: "opn_comment_01",
      start: 20,
      end: 25,
      text: " and ",
      reason: "Not assigned to a sub-item.",
    },
  ],
  responses: [
    {
      id: "opn_reply_01",
      itemIds: ["opn_item_01", "opn_item_02"],
      selected: true,
      text: "We clarified the wording and describe the existing analysis.",
      status: "needs_calibration",
      staleReasons: [],
      claimBindings: [],
      unverifiedClaims: ["describe the existing analysis"],
    },
  ],
};

describe("W06 opinion round contracts", () => {
  it("retains a Word thread state record linked to its original item and rejects an unrelated item", () => {
    const state = {
      id: "opn_word_state_01", itemId: "opn_item_01", originalCommentId: "opn_comment_01",
      sent: { candidateId: "mat_sent", digest: sha("a"), name: "sent.docx" },
      returned: { candidateId: "mat_return", digest: sha("b"), name: "returned.docx" },
      externalState: { sent: "open", returned: "resolved" },
      reply: { artifactId: "rart_reply", revisionId: "rrev_reply", receiptId: "rrcp_reply", responseId: "opn_response", text: "Answer", author: "Author" },
      manuscript: { manuscriptId: "rman_1", draftId: "md_1", artifactId: "rart_manuscript", revisionId: "rrev_manuscript", receiptId: "rrcp_manuscript" },
      indexCandidateId: "mat_index", indexDigest: sha("c"),
    };
    expect(parseOpinionRound({ ...round, wordThreadStates: [state] }).wordThreadStates).toEqual([state]);
    expect(() => parseOpinionRound({ ...round, wordThreadStates: [{ ...state, itemId: "other-item" }] })).toThrow();
  });
  it("preserves source text and split items while retaining uncovered ranges", () => {
    const parsed = parseOpinionRound(round);
    expect(parsed.comments[0]?.text).toBe(round.comments[0]?.text);
    expect(parsed.items).toHaveLength(4);
    expect(parsed.unprocessed[0]?.text).toBe(" and ");
    const markdown = renderOpinionMatrix(parsed);
    expect(markdown).toContain("Clarify this wording and report the existing analysis.");
    expect(markdown).toContain("Not assigned to a sub-item.");
    expect(markdown).toContain("Conflicts with the next item.");
  });

  it("rejects paraphrased source spans while retaining parsed verification as a server projection", () => {
    expect(() => parseOpinionRound({
      ...round,
      items: round.items.map((item, i) => i === 0
        ? { ...item, sourceSpan: { ...item.sourceSpan, text: "A paraphrase" } }
        : item),
    })).toThrow();
    expect(parseOpinionRound({
      ...round,
      responses: round.responses.map((response) => ({ ...response, status: "verified" })),
    }).responses[0]?.status).toBe("verified");
  });

  it("renders unresolved work and unverified response statements without declaring them complete", () => {
    const markdown = renderOpinionReplies(parseOpinionRound(round));
    expect(markdown).toContain("needs calibration");
    expect(markdown).toContain("Unverified statements");
    expect(markdown).not.toContain("verified complete");
  });

  it("binds structured targets to the exact adopted manuscript and preserves a full DOCX comment origin", () => {
    const structuredRound = {
      ...round,
      manuscript: { ...round.manuscript, structured: {
        manuscriptId: "rman_00000000000000000000000001", draftId: "md_structured_01", receiptId: "rrcp_00000000000000000000000001", documentDigest: sha("e"),
      } },
      comments: round.comments.map((comment, index) => index ? comment : {
        ...comment,
        sourceRef: null,
        start: 0,
        end: comment.text.length,
        docxOrigin: {
          kind: "docx_comment",
          snapshotCandidateId: "mc_docx_snapshot_01",
          snapshotId: "snapshot_01",
          commentId: "comment-7",
          fileDigest: sha("f"),
          parserVersion: "docx-comments-1.0.0",
          externalQuote: "Original Word text",
          locator: "word/document.xml/paragraph[3]",
          sourceRange: { start: 81, end: 99, coordinateSpace: "document_visible_text", bookmark: "block-3" },
          mapping: { status: "confirmed_candidate", sectionId: "section-1", blockId: "block-1", field: "text", start: 10, end: 28, quote: "Original Word text", reasonCodes: [] },
          reportedAuthor: { author: "Reviewer", initials: "R" },
          reportedDate: "2026-10-25T00:00:00Z",
          externalState: { resolved: true, threaded: true, replies: [{ commentId: "comment-8", parentCommentId: "comment-7", text: "Reply" }], unsupportedParts: ["comment extension" ] },
        },
      }),
      items: round.items.map((item, index) => index ? item : ({ ...item, target: {
        status: "confirmed",
        artifactId: "rart_00000000000000000000000002",
        revisionId: "rrev_00000000000000000000000002",
        start: 2,
        end: 7,
        quote: "claim",
        structured: {
          manuscriptId: "rman_00000000000000000000000001", draftId: "md_structured_01", artifactId: "rart_00000000000000000000000002",
          revisionId: "rrev_00000000000000000000000002", receiptId: "rrcp_00000000000000000000000001", sectionId: "section-1",
          blockId: "block-1", field: "text", blockDigest: sha("a"),
        },
      } })),
    };
    const parsed = parseOpinionRound(structuredRound);
    expect(parsed.items[0]?.target).toMatchObject({ status: "confirmed", quote: "claim", structured: { sectionId: "section-1", blockId: "block-1", field: "text" } });
    expect(parsed.comments[0]?.sourceRef).toBeNull();
    expect(parsed.comments[0]?.docxOrigin?.externalState.resolved).toBe(true);
    expect(parsed.comments[0]?.docxOrigin?.externalState.replies[0]?.text).toBe("Reply");
    const wrongReceiptItems = parsed.items.map((item, index) => index !== 0 || item.target.status !== "confirmed" ? item : ({
      ...item,
      target: { ...item.target, structured: { ...item.target.structured, receiptId: "rrcp_wrong" } },
    }));
    expect(() => parseOpinionRound({ ...structuredRound, items: wrongReceiptItems })).toThrow();
    expect(() => parseOpinionRound({ ...structuredRound, comments: structuredRound.comments.map((comment, index) => index ? comment : ({ ...comment, text: `${comment.text}!`, end: comment.text.length })) })).toThrow();
  });
});
