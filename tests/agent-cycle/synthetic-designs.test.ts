import { describe, expect, it } from "vitest";
import { designProtocolReply } from "./synthetic-designs.js";
import { parseDesignDraftPayload, parseWorkflowResult } from "@sestina/research";

describe("local design protocol engineering fixture", () => {
  const task = { workflow: { kind: "design_draft", revision: 1, config: { question: "解释什么？", goal: "保留反例" } }, materials: [{ artifactId: "artifact", revisionId: "revision", fragmentIds: ["fragment"] }], candidateRootHandle: "root" };
  it("reads approved material before deriving an exact quotation and saving a candidate", () => {
    const user = { role: "user", content: JSON.stringify(task) };
    expect(designProtocolReply({ messages: [user] })).toMatchObject({ name: "read_source", arguments: { offset: 0, revisionId: "revision" } });
    const reply = designProtocolReply({ messages: [user, { role: "tool", content: JSON.stringify({ sourceKey: "artifact:revision:fragment", text: "  实际读回的论据。\n", offset: 0, nextOffset: null }) }] });
    expect(reply?.name).toBe("save_candidate");
    const value: unknown = JSON.parse(String(reply?.arguments.text)), parsed = parseDesignDraftPayload(value);
    expect(parsed.candidate.researchQuestion).toBe("解释什么？");
    expect(parsed.candidate.bases[0]).toEqual({ kind: "source_fact", statement: "所选片段包含本次设计依据；科学支持仍需作者判断。", citations: [{ sourceKey: "artifact:revision:fragment", start: 2, end: 10, quote: "实际读回的论据。" }] });
    expect(parsed.candidate.steps).toHaveLength(2);
  });
  it("makes no source or survey assertion when no materials were selected", () => {
    const reply = designProtocolReply({ messages: [{ role: "user", content: JSON.stringify({ ...task, materials: [] }) }] });
    expect(reply?.name).toBe("save_candidate");
    const value: unknown = JSON.parse(String(reply?.arguments.text)), parsed = parseDesignDraftPayload(value);
    expect(parsed.candidate.materials.available).toEqual([]);
    expect(parsed.candidate.steps[0]?.missingInputs).toEqual(["可定位的文本材料"]);
    expect(reply?.arguments.sources).toEqual([]);
  });
  it("uses the existing screening result contract and leaves the research judgment with the user", () => {
    const screening = { ...task, workflow: { kind: "screening", revision: 1, config: { rules: { revision: 2 } } } };
    const reply = designProtocolReply({ messages: [
      { role: "user", content: JSON.stringify(screening) },
      { role: "tool", content: JSON.stringify({ sourceKey: "artifact:revision:fragment", text: "实际读回的论据。", offset: 0, nextOffset: null }) },
    ] });
    const value: unknown = JSON.parse(String(reply?.arguments.text)), parsed = parseWorkflowResult(value);
    expect(parsed.rulesRevision).toBe(2);
    expect(parsed.rows[0]?.id).toBe("artifact");
    expect(parsed.rows[0]?.status).toBe("needs_human");
    expect(parsed.rows[0]?.unverified).toContain("合成工程验收不证明科研语义质量");
  });
  it("does not turn an actually read blank fragment into an empty fabricated citation", () => {
    const reply = designProtocolReply({ messages: [
      { role: "user", content: JSON.stringify(task) },
      { role: "tool", content: JSON.stringify({ sourceKey: "artifact:revision:fragment", text: "\n", offset: 0, nextOffset: null }) },
    ] });
    const value: unknown = JSON.parse(String(reply?.arguments.text));
    expect(() => parseDesignDraftPayload(value)).not.toThrow();
    expect(reply?.arguments.sources).toEqual([]);
  });
});
