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
