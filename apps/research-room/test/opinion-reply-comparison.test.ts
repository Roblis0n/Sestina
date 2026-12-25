import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { decodeOpinionFollowUpReplies, replySegments, type OpinionClaimBindingDto, type OpinionFollowUpReplyDto, type OpinionResponseDto, type OpinionWorkspaceDto } from "../client/src/api/opinions-dto.js";
import { classifyAdoptedBinding, classifyDraftProvenance, diffReplyText } from "../client/src/components/product/opinion-reply-comparison.js";
import { OpinionReplyComparison } from "../client/src/components/product/OpinionReplyComparison.js";

const oldText = "旧版甲组的第 1、2 条观测在新版转入丙组；新版只有第 4 条观测归入甲组，因此保留‘仅’。";
const newText = "新版甲组仅含第 4 条观测。两次结果的对照支持保留这一处措辞。";
const oldBinding: OpinionClaimBindingDto = {
  id: "old-binding", kind: "author_basis", referenceId: "basis-1", start: 0, end: oldText.length, text: oldText,
  author: { reason: "旧理由", historical: false, basisDigest: "a".repeat(64), itemIds: ["item-1"] },
};
const currentBinding: OpinionClaimBindingDto = {
  id: "new-binding", kind: "author_basis", referenceId: "basis-1", start: 0, end: 13, text: newText.slice(0, 13),
  author: { reason: "重新确认", historical: false, basisDigest: "b".repeat(64), itemIds: ["item-1"] },
};
const reply: OpinionFollowUpReplyDto = { artifactId: "artifact", revisionId: "revision", receiptId: "receipt", responseId: "response", text: oldText, authorClaimBindings: [oldBinding], authorAssociations: [] };
const response: OpinionResponseDto = { id: "response", itemIds: ["item-1"], selected: true, text: newText, status: "needs_calibration", staleReasons: [], unverifiedClaims: [], claimBindings: [], bindingHistory: [oldBinding] };
const workspace = { draftId: "draft-2", round: { authorAssociations: [] }, claimStatuses: [] } as unknown as OpinionWorkspaceDto;

describe("reply version comparison", () => {
  it("reads the formal snapshot identity without adding it to the decision identity", () => {
    const withDraft = { ...reply, draftCandidateId: "draft-1", authorClaimBindings: [], authorAssociations: [] };
    expect(decodeOpinionFollowUpReplies({ replies: [withDraft] })[0]?.draftCandidateId).toBe("draft-1");
    expect(decodeOpinionFollowUpReplies({ replies: [{ ...reply, authorClaimBindings: [], authorAssociations: [] }] })[0]?.draftCandidateId).toBeUndefined();
    expect(() => decodeOpinionFollowUpReplies({ replies: [{ ...withDraft, draftCandidateId: "" }] })).toThrow();
    expect(classifyDraftProvenance(withDraft, "draft-1")).toBe("same");
    expect(classifyDraftProvenance(withDraft, "draft-2")).toBe("different");
    expect(classifyDraftProvenance(reply, "draft-1")).toBe("unknown");
  });
  it("preserves each complete Chinese text and marks additions and removals", () => {
    const result = diffReplyText(oldText, newText);
    expect(result.pieces.filter(piece => piece.kind !== "added").map(piece => piece.text).join("")).toBe(oldText);
    expect(result.pieces.filter(piece => piece.kind !== "removed").map(piece => piece.text).join("")).toBe(newText);
    expect(result.pieces.some(piece => piece.kind === "added")).toBe(true);
    expect(result.pieces.some(piece => piece.kind === "removed")).toBe(true);
    expect(result.changeCount).toBe(2);
    expect(result.pieces.some(piece => piece.kind === "unchanged" && piece.text === "版甲组" && piece.change === 1)).toBe(true);
    expect(result.pieces.some(piece => piece.kind === "added" && piece.text.includes("仅"))).toBe(true);
  });

  it("keeps repeated passages and non-BMP characters intact", () => {
    const oldValue = "第一句🙂。重复句。重复句。最后一段";
    const nextValue = "第一句🙂。重复句。改写句。最后一段";
    const result = diffReplyText(oldValue, nextValue);
    expect(result.pieces.filter(piece => piece.kind !== "added").map(piece => piece.text).join("")).toBe(oldValue);
    expect(result.pieces.filter(piece => piece.kind !== "removed").map(piece => piece.text).join("")).toBe(nextValue);
    expect(result.pieces.every(piece => !/[\uD800-\uDBFF]$|^[\uDC00-\uDFFF]/u.test(piece.text))).toBe(true);
  });

  it("preserves both inputs across insertions, deletions, repeated text and mixed scripts", () => {
    let seed = 1234;
    const alphabet = ["甲", "乙", "仅", "x", "🙂", "。", " "];
    const makeText = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const length = seed % 32;
      return Array.from({ length }, () => { seed = (seed * 1664525 + 1013904223) >>> 0; return alphabet[seed % alphabet.length]; }).join("");
    };
    for (let index = 0; index < 500; index++) {
      const before = makeText(), after = makeText(), result = diffReplyText(before, after);
      expect(result.pieces.filter(piece => piece.kind !== "added").map(piece => piece.text).join("")).toBe(before);
      expect(result.pieces.filter(piece => piece.kind !== "removed").map(piece => piece.text).join("")).toBe(after);
    }
  });

  it("bounds expensive differences while preserving both complete texts", () => {
    const oldValue = "甲".repeat(3000), nextValue = "乙".repeat(3000);
    const result = diffReplyText(oldValue, nextValue);
    expect(result.simplified).toBe(true);
    expect(result.pieces.filter(piece => piece.kind !== "added").map(piece => piece.text).join("")).toBe(oldValue);
    expect(result.pieces.filter(piece => piece.kind !== "removed").map(piece => piece.text).join("")).toBe(nextValue);
  });

  it("does not treat a repeated response ID or similar text as a retained binding", () => {
    expect(classifyAdoptedBinding(reply, response, oldBinding, workspace)).toEqual({ location: "history" });
    const withNewBinding = { ...response, claimBindings: [currentBinding] };
    expect(classifyAdoptedBinding(reply, withNewBinding, oldBinding, workspace)).toEqual({ location: "history" });
    expect(classifyAdoptedBinding(reply, { ...response, id: "another-response" }, oldBinding, workspace)).toEqual({ location: "different_response" });
    expect(classifyAdoptedBinding(reply, { ...response, bindingHistory: [], claimBindings: [{ ...oldBinding, text: "different" }] }, oldBinding, workspace)).toEqual({ location: "conflict" });
  });

  it("requires the current Kernel status before marking an unchanged binding current", () => {
    const retained = { ...response, text: oldText, bindingHistory: [], claimBindings: [oldBinding] };
    expect(classifyAdoptedBinding(reply, retained, oldBinding, workspace)).toEqual({ location: "current", status: "unknown" });
    const checked = { ...workspace, claimStatuses: [{ responseId: "response", bindingId: oldBinding.id, status: "current" as const, reasons: [] }] };
    expect(classifyAdoptedBinding(reply, retained, oldBinding, checked)).toEqual({ location: "current", status: "current" });
  });

  it("leaves the second sentence unbound and renders the version state without claiming adoption", () => {
    const selected = newText.indexOf("。") + 1;
    const firstSentence = { ...currentBinding, end: selected, text: newText.slice(0, selected) };
    const segments = replySegments({ text: newText, authorClaimBindings: [firstSentence] });
    expect(segments.map(segment => segment.text).join("")).toBe(newText);
    expect(segments[0]?.bindings).toEqual([firstSentence]);
    expect(segments[1]?.bindings).toEqual([]);
    const withBasis = { ...workspace, round: { ...workspace.round, authorAssociations: [{ id: "basis-1", itemId: "item-1", reason: "依据", fact: {} }] },
      claimStatuses: [{ responseId: "response", bindingId: firstSentence.id, status: "unavailable", reasons: [] }] } as unknown as OpinionWorkspaceDto;
    const html = renderToStaticMarkup(createElement(OpinionReplyComparison, { reply, response: { ...response, claimBindings: [firstSentence] }, workspace: withBasis, itemId: "item-1", projectId: "project", en: false, busy: false, run: async (work: () => Promise<void> | void) => { await work(); } }));
    expect(html).toContain("已采纳的正式答复");
    expect(html).toContain("当前答复草稿");
    expect(html).toContain("两次结果的对照支持保留这一处措辞。");
    expect(html).toContain("未记录作者句级依据");
    expect(html).toContain("作者已为这段文字关联依据");
    expect(html).toContain("历史绑定");
  });

  it("does not attribute another issue's binding to this issue", () => {
    const withOtherBasis = { ...workspace, round: { ...workspace.round, authorAssociations: [{ id: "basis-1", itemId: "item-2", reason: "其他事项", fact: {} }] } } as unknown as OpinionWorkspaceDto;
    const html = renderToStaticMarkup(createElement(OpinionReplyComparison, { reply: { ...reply, authorClaimBindings: [] },
      response: { ...response, itemIds: ["item-1", "item-2"], claimBindings: [currentBinding], bindingHistory: [] }, workspace: withOtherBasis,
      itemId: "item-1", projectId: "project", en: false, busy: false, run: async (work: () => Promise<void> | void) => { await work(); } }));
    expect(html).toContain("本事项未记录作者句级依据");
    expect(html).not.toContain("作者已为这段文字关联依据");
    expect(html).not.toContain("所属事项无法核对");
  });

  it("marks a binding with missing association as unknown, rather than unbound", () => {
    const single = "唯一的一句。", binding = { ...currentBinding, start: 0, end: single.length, text: single };
    const html = renderToStaticMarkup(createElement(OpinionReplyComparison, { reply: { ...reply, authorClaimBindings: [] },
      response: { ...response, text: single, claimBindings: [binding], bindingHistory: [] }, workspace,
      itemId: "item-1", projectId: "project", en: false, busy: false, run: async (work: () => Promise<void> | void) => { await work(); } }));
    expect(html).toContain("无法确认所属事项");
    expect(html).not.toContain("本事项未记录作者句级依据");
  });
});
