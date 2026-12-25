import { describe, expect, it } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import { createRevisionDocx, renderLegacyRevisionMarkdown, renderRevisionMarkdown, revisionResponseParagraphs, type RevisionResponseDocument } from "../src/kernel-revision-documents.js";

function document(): RevisionResponseDocument {
  const identity = { artifactId: "rart_abc", revisionId: "rrev_xyz", receiptId: "rrcp_preview" };
  return { options: { name: "作者工作副本", description: "内部备注", title: "逐条回复", preface: "感谢审读。\nThank you.",
    groupBy: "source", includeLocation: true, includeAttachments: true, includeEvidence: true, docx: true, pdf: false },
    manuscript: { ...identity, manuscriptId: "rman_0", draftId: "md_private" },
    entries: ["甲", "乙", "甲"].map((source, i) => ({
      roundCandidateId: `mat_${i}`, roundId: `round_${i}`, replies: identity, matrix: identity, replyText: "technical opn_response_secret",
      items: [{ itemId: `opn_item_${i}`, source, summary: "", original: `原意见${i}`, ...(i === 1 ? { previous: ["前次问题", "前次回答"] } : {}),
        disposition: { kind: "explain", reason: "解释已有做法。" }, location: "Methods 研究对象",
        responses: [{ responseId: `opn_response_${i}`, text: `回复${i} <正文> & ` + "long text 中文 ".repeat(150), calibrationStatus: "verified", evidence: ["有效观测 3 条"] }] }],
      attachments: ["观测明细.csv"],
    })) };
}

async function wordXml(input: RevisionResponseDocument) {
  const xml = unzipSync(await createRevisionDocx(input))["word/document.xml"];
  if (!xml) throw Error("missing Word document");
  return strFromU8(xml);
}

describe("editable response documents", () => {
  it("shares grouped, readable paragraphs across Markdown and native Word without internal references", async () => {
    const input = document();
    input.options.includeHistory = true;
    const markdown = renderRevisionMarkdown(input);
    expect(markdown.indexOf("原意见0")).toBeLessThan(markdown.indexOf("原意见2"));
    expect(markdown.indexOf("原意见2")).toBeLessThan(markdown.indexOf("原意见1"));
    expect(markdown).toContain("前次回答");
    expect(markdown).not.toMatch(/opn_|mat_|rrcp_|rart_|rrev_|内部备注|作者工作副本|<正文>/);
    const xml = await wordXml(input);
    expect(xml).toContain("w:pStyle w:val=\"Heading1\"");
    expect(xml).toContain("w:widowControl");
    expect(xml).toContain("&lt;正文&gt; &amp;");
    expect(xml).not.toMatch(/w:drawing|w:altChunk|w:tbl|opn_|mat_|rrcp_|rart_|rrev_/);
    for (const phrase of ["前次问题", "前次回答", "原意见0", "Methods 研究对象", "有效观测 3 条", "观测明细.csv", "回复2", "Thank you."])
      expect(xml).toContain(phrase);
  });

  it("identifies the manuscript and links to the original item by its displayed number without repeating a reply", async () => {
    const input = document(), [first, next] = input.entries;
    if (!first?.items[0] || !next?.items[0]) throw Error("missing response items");
    input.manuscriptTitle = "分组均值与配对观测";
    next.roundCandidateId = first.roundCandidateId;
    Object.assign(next.items[0], { originalItemId: first.items[0].itemId, originalQuestion: "前次问题", isFollowUp: true });
    const paragraphs = revisionResponseParagraphs(input);
    expect(paragraphs[1]?.text).toContain(input.manuscriptTitle);
    const xml = await wordXml(input);
    for (const body of [renderRevisionMarkdown(input), xml]) {
      expect(body).toContain(input.manuscriptTitle);
      expect(body).toContain("续问意见 1");
      expect(body).not.toMatch(/前次回答|前次讨论|前次问题/);
    }
    expect(renderLegacyRevisionMarkdown(input)).toContain("前次回答");
    expect(renderLegacyRevisionMarkdown(input)).not.toContain(input.manuscriptTitle);
    input.entries = [next];
    expect(renderRevisionMarkdown(input)).toContain("前次问题");
    expect(renderRevisionMarkdown(input)).not.toContain("前次回答");
    input.options.includeHistory = true;
    expect(renderRevisionMarkdown(input)).toContain("前次回答");
  });

  it("omits unselected details, keeps custom ordering and does not infer changes", () => {
    const input = document();
    Object.assign(input.options, { groupBy: "none", includeEvidence: false, includeLocation: false, includeAttachments: false });
    const text = revisionResponseParagraphs(input).map(row => row.text).join("\n");
    expect(text).not.toMatch(/Methods|有效观测|观测明细|已修改|页码/);
    expect(text.indexOf("原意见1")).toBeLessThan(text.indexOf("原意见2"));
  });

  it("prints verified run counts and means only with their selected formal response, omitting technical paths", () => {
    const input = document();
    const entry = input.entries[0];
    if (!entry) throw Error("missing response entry");
    entry.groupObservations = { itemId: "opn_item_0", responseId: "opn_response_0", group: { kind: "group", group: "甲" },
      before: { runNumber: 2, n: 1, mean: 50 }, after: { runNumber: 3, n: 2, mean: 40 } };
    entry.attachments = ["复现依据/999aaabbbcccddde/run_private.json", "总体统计依据/前侧/statistics.json"];
    const body = renderRevisionMarkdown(input);
    expect(body).toContain("第 2 次运行中，甲组有效 n = 1，均值为 50");
    expect(body).toContain("第 3 次运行中，甲组有效 n = 2，均值为 40");
    expect(body).not.toMatch(/999aaabbbcccddde|run_private|statistics.json/);
    input.options.includeEvidence = false;
    expect(renderRevisionMarkdown(input)).not.toContain("有效 n = 1");
  });
});
