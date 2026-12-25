import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { decodeManuscriptEditPreview, decodeManuscriptEditWorkspace, type ManuscriptEditBlockDto } from "../client/src/api/manuscript-edit-dto.js";
import { decodeManuscriptCollationWorkspace } from "../client/src/api/manuscript-collation-dto.js";
import { decodeRevisionDeliverySelection } from "../client/src/api/revision-delivery-dto.js";
import { ManuscriptTextEditor } from "../client/src/components/product/ManuscriptTextEditor.js";
import { ManuscriptRecordedEdit } from "../client/src/components/product/ManuscriptEditEvidence.js";
import { MergeLocation } from "../client/src/components/product/ManuscriptCollation.js";
import { WordThreadRelocation } from "../client/src/components/product/WordThreadRelocation.js";

const oldText = "第 2 版甲组仅包含第 4 条观测。";
const newText = "按第 2 版对照表分组时，甲组仅包含站点 C 的第 4 条记录，数值为 50。";
const block: ManuscriptEditBlockDto = {
  blockId: "block-1", sectionId: "results", sectionTitle: "Results", kind: "prose", text: oldText, editable: true,
  requiresReview: true, located: true, originalText: oldText, reviewReason: "历史的作者理由", references: [],
  evidence: [
    { id: "direct", kind: "group", scope: "direct", group: "甲", label: "第 1、2 版对照表", reason: "用于原稿范围", before: { mean: 12, effectiveRows: 2 }, after: { mean: 50, effectiveRows: 1 } },
    { id: "background", kind: "group", scope: "background", group: "甲", label: "第 2、3 版对照表", reason: "补充研究背景", before: { mean: 50, effectiveRows: 1 }, after: { mean: 40, effectiveRows: 2 } },
  ],
};
const edit = { blockId: block.blockId, before: oldText, after: newText,
  sentences: [{ start: 0, end: newText.length, text: newText, reviewed: false, required: true }], changes: [] };
const version = { draftId: "md-v7", version: 7, title: "研究稿件", artifactId: "artifact", revisionId: "revision", receiptId: "receipt", adoptedAt: null };

describe("manuscript revision room", () => {
  it("shows the exact evidence under each reviewed sentence and reports unresolved references", () => {
    const item = { version, baseDraftId: "md-v6", blockId: block.blockId, sectionId: block.sectionId, sectionTitle: block.sectionTitle,
      before: oldText, after: "B。C。", reason: "复算", reply: null, replySentenceIds: [], evidence: block.evidence, reviews: [
        { start: 0, end: 2, text: "B。", reason: "未计入", evidenceIds: ["background"], confirmed: true },
        { start: 2, end: 4, text: "C。", reason: "计入", evidenceIds: ["direct", "unknown"], confirmed: true },
      ] };
    for (const en of [false, true]) {
      const markup = renderToStaticMarkup(createElement(ManuscriptRecordedEdit, { item, projectId: "project", en }));
      const [first, second] = markup.split("<li>").slice(1).map(value => value.split("</li>")[0]);
      expect(first).toContain("第 2、3 版对照表");
      expect(first).not.toContain("第 1、2 版对照表");
      expect(second).toContain("第 1、2 版对照表");
      expect(second).not.toContain("第 2、3 版对照表");
      expect(second).toContain(en ? "Evidence unavailable" : "本句依据暂不可用");
      expect(markup.match(/第 1、2 版对照表/g)).toHaveLength(1);
    }
  });

  it("keeps author evidence on the exact immutable wording range", () => {
    expect(decodeManuscriptEditPreview({ previewHash: "a".repeat(64), ready: false, edits: [edit] }).edits[0]?.sentences).toEqual(edit.sentences);
    const mismatch = { ...edit, sentences: [{ ...edit.sentences[0], start: 1, end: newText.length + 1 }] };
    expect(() => decodeManuscriptEditPreview({ previewHash: "a".repeat(64), ready: false, edits: [mismatch] })).toThrow("invalid_manuscript_edit_projection");
  });

  it("decodes an explicitly retained local draft and rejects an unrelated manuscript or reply", () => {
    const retainedDraft = { ...version, draftId: "md-v8", version: 8, revisionId: null, receiptId: null };
    const value = { manuscriptId: "manuscript-1", title: "示例稿件", baseDraftId: retainedDraft.draftId, retainedDraft,
      current: version, versions: [version, retainedDraft], pendingReview: null, reply: null, blocks: [{ ...block, localText: "本地稿内容" }], history: [] };
    const decoded = decodeManuscriptEditWorkspace(value, { manuscriptId: "manuscript-1" });
    expect(decoded.retainedDraft?.draftId).toBe("md-v8");
    expect(decoded.blocks[0]?.localText).toBe("本地稿内容");
    expect(() => decodeManuscriptEditWorkspace(value, { manuscriptId: "manuscript-2" })).toThrow();
    expect(() => decodeManuscriptEditWorkspace(value, { itemId: "item-1", replyRevisionId: "reply-1" })).toThrow();
  });

  it("shows original and proposed passages and distinguishes the direct evidence from background", () => {
    const html = renderToStaticMarkup(createElement(ManuscriptTextEditor, { block, value: { blockId: block.blockId, text: newText, reason: "", replySentenceIds: [], reviews: [] },
      reply: null, en: false, projectId: "project", preview: edit, readOnly: false, onChange: () => undefined }));
    expect(html).toContain(oldText);
    expect(html).toContain(newText);
    expect(html).toContain("第 1、2 版对照表 · 正文依据");
    expect(html).toContain("第 2、3 版对照表 · 澄清背景");
    expect(html).toContain("确认本句的文字范围与上述研究依据");
  });

  it("renders the old Word selection and requires an explicit target selection", () => {
    const html = renderToStaticMarkup(createElement(WordThreadRelocation, { en: true, disabled: false, onConfirm: () => undefined,
      item: { itemId: "opinion", status: "skipped", reason: "target_quote_missing", quote: "仅包含第 4 条观测",
        relocationPreview: { sourceRevisionId: "old", targetRevisionId: "new", blockId: "block-1", sectionId: "results",
          priorText: oldText, targetText: newText, start: 7, end: 17, quote: "仅包含第 4 条观测" } } }));
    expect(html).toContain("Original Word selection");
    expect(html).toContain("Proposed new selection");
    expect(html).toContain("disabled");
    expect(html).toContain(newText);
  });

  it("restores tracked export settings and a confirmed relocation as exact saved data", () => {
    const fileVersion = { artifactId: "artifact", revisionId: "reply", receiptId: "receipt" };
    const tracked = { baseRevisionId: "base", author: "合成作者", includeChanges: true, includeEvidence: true };
    const relocation = { itemId: "opinion", sourceRevisionId: "old", targetRevisionId: "new", blockId: "block-1", start: 2, end: 4, quote: "站点", confirmed: true };
    const selection = { entries: [{ replies: fileVersion, matrix: fileVersion, reportIds: [] }], tracked,
      document: { name: "交付", description: "", title: "逐条回复", preface: "", groupBy: "none", includeLocation: true, includeEvidence: true, includeAttachments: true, docx: true, pdf: true },
      wordReplies: { mode: "selected_manuscript", replyRevisionId: "reply", sourceCandidateId: "word-source", indexCandidateId: "index", indexDigest: "d".repeat(64), relocations: [relocation] } };
    expect(decodeRevisionDeliverySelection(selection)).toMatchObject({ tracked, wordReplies: { relocations: [relocation] } });
    expect(() => decodeRevisionDeliverySelection({ ...selection, wordReplies: { ...selection.wordReplies, relocations: [{ ...relocation, end: 5 }] } })).toThrow();
  });

  it("keeps resolved historical conflicts distinct from a pending selection on the current draft", () => {
    const location = { locationId: "place", sectionId: "results", sectionTitle: "Results", blockId: "block", start: 0, end: oldText.length,
      baselineText: oldText, targetText: oldText, localText: oldText, beforeContext: "", afterContext: "",
      returns: [{ returnId: "first", text: newText, changed: true }], kind: "conflict" as const, reason: "overlap" as const,
      finalText: newText, choice: { locationId: "place", choice: "manual" as const, text: newText } };
    const props = { location, labels: new Map([["first", "甲"]]), en: false, onChoice: () => undefined };
    const html = renderToStaticMarkup(createElement(MergeLocation, { ...props, choice: location.choice, snapshot: true, readOnly: true }));
    expect(html).toContain("合稿时的本地稿");
    expect(html).not.toContain("本地当前稿");
    expect(html).not.toContain("请决定最后保留的文字");
    expect(html).toContain(newText);
    const pending = renderToStaticMarkup(createElement(MergeLocation, { ...props, snapshot: false, readOnly: false,
      choice: { locationId: "place", choice: "pending" } }));
    expect(pending).toContain("本地当前稿");
    expect(pending).toContain("请决定最后保留的文字");
    expect(pending).not.toContain("拟保留的文字");
    const local = renderToStaticMarkup(createElement(MergeLocation, { ...props, snapshot: false, readOnly: false, choice: null,
      location: { ...location, kind: "local", localText: newText, choice: null, finalText: newText } }));
    expect(local).toContain("仅本地有改动，默认保留");
  });

  it("distinguishes an exact historical merge from the mutable current work", () => {
    const value = { manuscriptId: "manuscript", historyId: "delivery", candidateId: "progress", historical: true, version: 1, baseRevisionId: "base", targetRevisionId: "target",
      localDraftId: "before", latestDraftId: "current", returnIds: [], returns: [], choices: [], locations: [], edits: [], complete: false, stale: true };
    expect(decodeManuscriptCollationWorkspace(value, "manuscript", "delivery", "progress")).toEqual(value);
    expect(() => decodeManuscriptCollationWorkspace(value, "manuscript", "delivery", "different-progress")).toThrow();
    expect(() => decodeManuscriptCollationWorkspace({ ...value, historical: false }, "manuscript", "delivery", "progress")).toThrow();
  });
});
