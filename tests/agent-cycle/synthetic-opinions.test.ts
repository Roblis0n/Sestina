import { describe, expect, it } from "vitest";
import { opinionProtocolReply } from "./synthetic-opinions.js";

function replyFor(status: string) {
  const ref = { artifactId: "analysis-result", revisionId: "revision-1", fragmentId: "summary" };
  const sourceId = "result-source-1";
  const body = {
    messages: [
      {
        role: "user",
        content: JSON.stringify({
          workflow: {
            kind: "opinion_reply",
            revision: 1,
            config: {
              selectedResults: [{ sourceId, ref }],
              scope: ["item-1"],
              items: [{
                id: "item-1",
                commentText: "请说明分析结果。",
                disposition: { kind: "adopt" },
                resultRefs: [ref],
              }],
            },
          },
          materials: [],
          candidateRootHandle: "synthetic-root",
        }),
      },
      {
        role: "tool",
        content: JSON.stringify({
          sourceId,
          identity: ref,
          offset: 0,
          nextOffset: null,
          text: JSON.stringify({ status, ref }),
        }),
      },
    ],
  };
  return opinionProtocolReply(body);
}

function responseText(reply: ReturnType<typeof opinionProtocolReply>) {
  const parsed: unknown = JSON.parse(String(reply?.arguments.text));
  if (!parsed || typeof parsed !== "object" || !("responses" in parsed) || !Array.isArray(parsed.responses)) return "";
  const first: unknown = parsed.responses[0];
  return first && typeof first === "object" && "text" in first && typeof first.text === "string" ? first.text : "";
}

describe("synthetic opinion reply protocol", () => {
  it("uses the status returned by read_result when selectedResults contains only a source ref", () => {
    const completed = replyFor("completed");
    expect(completed?.name).toBe("save_candidate");
    expect(responseText(completed)).toContain("recorded as completed");

    const partial = replyFor("partial");
    expect(partial?.name).toBe("save_candidate");
    expect(responseText(partial)).toContain("is partial");
  });

  it("rejects a read_result payload with an unknown status", () => {
    expect(() => replyFor("unknown")).toThrow("synthetic_opinion_result_status_invalid");
  });
});

describe("synthetic opinion decomposition with inline DOCX comments", () => {
  it("reads the structured manuscript, keeps frozen comment provenance inline, and saves one candidate", () => {
    const text = "请对“需要进一步说明”增加来源，并运行新分析。", sourceKey = "manuscript:revision-1:block-1",
      ordinaryText = "Please clarify the wording.", ordinarySourceKey = "reviewer:revision-2:comment-fragment";
    const task = {
      workflow: {
        kind: "opinion_decompose",
        revision: 1,
        config: {
          roundCandidateId: "round-candidate",
          draftCandidateId: "round-draft",
          commentIds: ["opn-comment-1", "opn-comment-2"],
          manuscript: { artifactId: "manuscript", revisionId: "revision-1", digest: "b".repeat(64) },
          comments: [{
            id: "opn-comment-1",
            text,
            start: 0,
            end: text.length,
            docxOrigin: {
              kind: "docx_comment",
              snapshotCandidateId: "snapshot-candidate-1",
              snapshotId: "snapshot-1",
              commentId: "24",
              fileDigest: "a".repeat(64),
              parserVersion: "sestina-docx-comments/1",
              externalQuote: "需要进一步说明。",
              locator: { part: "word/document.xml", bookmark: "sestina_bm_1" },
              sourceRange: { start: 0, end: 10, coordinateSpace: "document_visible_text", bookmark: "sestina_bm_1" },
              mapping: { status: "confirmed_candidate", sectionId: "section-1", blockId: "block-1", nodeId: "node-1", field: "text", start: 0, end: 9, quote: "需要进一步说明。", reasonCodes: [] },
              reportedAuthor: { author: "Unverified author", initials: "UA" },
              reportedDate: "2026-10-25T12:00:00Z",
              externalState: { resolved: false, threaded: false, replies: [], unsupportedParts: [] },
            },
          }, { id: "opn-comment-2", text: ordinaryText, sourceKey: ordinarySourceKey, start: 0, end: ordinaryText.length }],
          confirmed: true,
        },
      },
      materials: [
        { artifactId: "manuscript", revisionId: "revision-1", fragmentIds: ["block-1"], contentHash: "b".repeat(64), permissionVersion: 1, outbound: true },
        { artifactId: "reviewer", revisionId: "revision-2", fragmentIds: ["comment-fragment"], contentHash: "c".repeat(64), permissionVersion: 1, outbound: true },
      ],
      candidateRootHandle: "synthetic-root",
    };
    const body = { messages: [{ role: "user", content: JSON.stringify(task) }] };
    const first = opinionProtocolReply(body);
    expect(first?.name).toBe("read_source");
    expect(first?.arguments).toMatchObject({ artifactId: "reviewer", revisionId: "revision-2", fragmentId: "comment-fragment" });

    const withOrdinaryCommentRead = {
      messages: [
        ...body.messages,
        { role: "tool", content: JSON.stringify({ sourceKey: ordinarySourceKey, offset: 0, nextOffset: null, text: ordinaryText }) },
      ],
    };
    const second = opinionProtocolReply(withOrdinaryCommentRead);
    expect(second?.name).toBe("read_source");
    expect(second?.arguments).toMatchObject({ artifactId: "manuscript", revisionId: "revision-1", fragmentId: "block-1" });
    const withBothReads = {
      messages: [
        ...withOrdinaryCommentRead.messages,
        { role: "tool", content: JSON.stringify({ sourceKey, offset: 0, nextOffset: null, text: "需要进一步说明。" }) },
      ],
    };
    const saved = opinionProtocolReply(withBothReads);
    expect(saved?.name).toBe("save_candidate");
    expect(saved?.arguments.sources).toEqual([ordinarySourceKey, sourceKey]);
    const decomposition = JSON.parse(String(saved?.arguments.text)) as { items: { commentId: string; quote: string }[] };
    expect(decomposition.items.filter((item) => item.commentId === "opn-comment-1").map((item) => item.quote).join("")).toBe(text);
    expect(decomposition.items.find((item) => item.commentId === "opn-comment-2")?.quote).toBe(ordinaryText);
    expect(decomposition.items[0]?.target).not.toHaveProperty("status");
    expect(String(saved?.arguments.text)).not.toContain("snapshot-candidate-1");
  });
});
