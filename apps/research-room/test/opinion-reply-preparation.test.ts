import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { replyPreparationState, selectPreparationMatrix } from "../client/src/components/product/opinion-reply-preparation.js";
import { OpinionReplyPreparation } from "../client/src/components/product/OpinionReplyPreparation.js";
import { OpinionPendingReplyReviews } from "../client/src/components/product/OpinionPendingReplyReviews.js";
import { OpinionIssueReplies } from "../client/src/components/product/OpinionIssueReplies.js";
import type { OpinionWorkspaceDto } from "../client/src/api/opinions-dto.js";

const matrix = (id: string) => ({ artifactId: `artifact-${id}`, revisionId: `revision-${id}`, receiptId: `receipt-${id}` });
const response = { id: "reply-a", itemIds: ["item-a"], selected: true };
const submission = { responseId: "reply-a", itemIds: ["item-a"], selectedResponseIds: ["reply-a"], conflictingResponseIds: [], staleReasons: [], applicableMatrices: [matrix("one")] };

describe("preparing a reply from an issue", () => {
  it("lets a selected saved reply advance even when its calibration is pending", () => {
    expect(replyPreparationState({ itemId: "item-a", response, submission, pending: [] })).toMatchObject({ kind: "ready", itemIds: ["item-a"] });
    expect(replyPreparationState({ itemId: "item-a", response, submission, pending: [], alreadyAdopted: true }).kind).toBe("already_adopted");
  });

  it("keeps all linked issues and refuses to silently include another selected response", () => {
    const multi = { ...response, itemIds: ["item-a", "item-b"] };
    const overlap = { ...submission, itemIds: multi.itemIds, selectedResponseIds: ["reply-a", "reply-b"], conflictingResponseIds: ["reply-b"] };
    expect(replyPreparationState({ itemId: "item-a", response: multi, submission: overlap, pending: [] })).toMatchObject({ kind: "scope_conflict", itemIds: ["item-a", "item-b"], conflictingResponseIds: ["reply-b"] });
    expect(replyPreparationState({ itemId: "item-a", response: { ...response, selected: false }, submission, pending: [] }).kind).toBe("not_selected");
  });

  it("requires a current basis review and does not infer scope from inconsistent data", () => {
    expect(replyPreparationState({ itemId: "item-a", response, submission: { ...submission, staleReasons: ["source_changed"] }, pending: [] }).kind).toBe("basis_review");
    expect(replyPreparationState({ itemId: "item-a", response, submission: { ...submission, itemIds: ["item-b"] }, pending: [] }).kind).toBe("unavailable");
    expect(replyPreparationState({ itemId: "item-a", response, submission, pending: [], unverifiedConflict: true }).kind).toBe("review_conflict");
  });

  it("continues only an explicitly matching recoverable review while retaining older submissions", () => {
    const older = { reviewId: "older", responseIds: ["reply-a"], itemIds: ["item-a"], matchesCurrentDraft: false, canContinue: true };
    const same = { ...older, reviewId: "same", matchesCurrentDraft: true };
    expect(replyPreparationState({ itemId: "item-a", response, submission, pending: [older, same] })).toMatchObject({ kind: "pending", matchingReviewId: "same" });
    expect(replyPreparationState({ itemId: "item-a", response, submission, pending: [older] }).kind).toBe("ready");
    expect(replyPreparationState({ itemId: "item-a", response, submission, pending: [{ ...same, canContinue: false }] }).kind).toBe("review_conflict");
    expect(replyPreparationState({ itemId: "item-a", response, submission, pending: [{ ...same, canContinue: false, conflictReasons: ["project_revision_changed"] }] }).kind).toBe("ready");
  });

  it("chooses a sole applicable matrix automatically and asks for an explicit choice among several", () => {
    const one = matrix("one"), two = matrix("two");
    expect(selectPreparationMatrix([one], "")).toEqual(one);
    expect(selectPreparationMatrix([one, two], "")).toBeUndefined();
    expect(selectPreparationMatrix([one, two], JSON.stringify([two.artifactId, two.revisionId, two.receiptId]))).toEqual(two);
    expect(selectPreparationMatrix([one, two], "stale-choice")).toBeUndefined();
  });
});

describe("issue reply preparation display", () => {
  const draft = { id: "reply-a", itemIds: ["item-a"], selected: true, text: "新版甲组仅含第 4 条观测。作者判断。", status: "needs_calibration" as const, staleReasons: [], unverifiedClaims: [], claimBindings: [] };
  const adopted = { artifactId: "reply-artifact", revisionId: "reply-old", receiptId: "receipt-old", responseId: "reply-a", draftCandidateId: "old-draft", text: "旧版答复。", adoptedAt: "2026-11-01T00:00:00Z" };
  const formalMatrix = { ...matrix("one"), roundCandidateId: "round-candidate", roundId: "round", draftCandidateId: "matrix-draft", itemIds: ["item-a"], active: true, invalidationReasons: [], draftVersion: 7, adoptedAt: "2026-11-02T00:00:00Z" };
  const question = "为什么这里可以用‘仅’？";
  const view: OpinionWorkspaceDto = {
    candidateId: "round-candidate", roundCandidateId: "round-candidate", draftId: "draft-8", previewHash: "hash", invalidations: [], availableMatrices: [formalMatrix], availableAdoptions: [], pendingRevisionLinks: [],
    replySubmissions: [{ ...submission, applicableMatrices: [formalMatrix] }], pendingReplyReviews: [],
    round: {
      format: "sestina-opinion-round", schemaVersion: "1.0.0", projectId: "project", roundId: "round", version: 8, previousDraftId: "old-draft",
      manuscript: { artifactId: "manuscript", revisionId: "manuscript-revision", originalDigest: "a".repeat(64), parsedDigest: "b".repeat(64) },
      comments: [{ id: "comment", text: question, author: null, date: null, sourceStatus: "current", supersededBy: null, sourceRef: null,
        start: 0, end: question.length, origin: { kind: "docx_comment", snapshotCandidateId: "candidate", snapshotId: "snapshot",
          commentId: "0", fileDigest: "c".repeat(64), parserVersion: "1.0.0", externalQuote: "稿件中的原句",
          locator: { kind: "text" }, sourceRange: { start: 0, end: 6, coordinateSpace: "document_visible_text" },
          mapping: { status: "requires_confirmation", reasonCodes: [] },
          externalState: { resolved: false, threaded: true, replies: [], unsupportedParts: [] } } }],
      sourceUpdates: [], targetReviews: [], authorAssociations: [], unprocessed: [],
      items: [{ id: "item-a", commentId: "comment", parentItemId: null, sourceSpan: { start: 0, end: question.length, text: question },
        summary: "", category: "clarification", target: { status: "needs_confirmation" }, disposition: { kind: "explain", reason: "对照后保留" },
        workStatus: "not_started", taskLinks: [], changes: [], evidenceRefs: [], resultRefs: [] }],
      responses: [draft],
    },
  };
  const run = async (work: () => Promise<void> | void) => { await work(); };
  const onPrepare = async () => {};
  const onReviewBasis = async () => {};

  it("shows original comment, manuscript, disposition, actual response and adopted matrix together", () => {
    const html = renderToStaticMarkup(createElement(OpinionReplyPreparation, { workspace: view, response: draft, itemId: "item-a", reply: adopted,
      projectId: "project", en: false, busy: false, readOnly: false, alreadyAdopted: false, autoOpenKey: 1, run, onPrepare, onReviewBasis }));
    const text = html.replace(/<[^>]+>/gu, "");
    for (const expected of ["为什么这里可以用‘仅’？", "稿件中的原句", "对照后保留", "旧版答复。", "新版甲组", "作者判断。", "v7", "本事项未记录作者句级依据"])
      expect(text).toContain(expected);
    expect(text).toContain("这一标记本身不阻止送审");
  });

  it("keeps pending submissions visible after their response is removed from the current draft", () => {
    const pending = { reviewId: "review-a", candidateId: "candidate-a", draftId: "draft-7", draftVersion: 7, roundId: "round", responseIds: ["reply-a"], itemIds: ["item-a"], matrix: formalMatrix,
      frozenResponses: [draft], frozenAuthorAssociations: [], matchesCurrentDraft: false, canContinue: false, conflictReasons: ["project_revision_changed"] };
    const changed = { ...view, pendingReplyReviews: [pending], round: { ...view.round, responses: [] } };
    const html = renderToStaticMarkup(createElement(OpinionPendingReplyReviews, { workspace: changed, itemId: "item-a", projectId: "project", en: false, busy: false, readOnly: false, run }));
    expect(html).toContain("已准备答复，等待确认");
    expect(html).toContain("这条送审答复已不在当前草稿中");
    expect(html).toContain("继续上次的 Review");
    expect(html).toContain("新版甲组仅含第 4 条观测");
  });

  it("exposes an unverifiable submission without inventing its frozen contents", () => {
    const changed = { ...view, pendingReplyReviewConflicts: [{ reviewId: "conflict-review", itemIds: ["item-a"], reason: "relation_mismatch" }] };
    const html = renderToStaticMarkup(createElement(OpinionPendingReplyReviews, { workspace: changed, itemId: "item-a", projectId: "project", en: false, busy: false, readOnly: false, run, onRefresh: async () => {} }));
    expect(html).toContain("有一份送审记录的关联无法核对");
    expect(html).toContain("重新读取事项");
    expect(html).not.toContain("送审时的答复");
  });

  it("only offers the single-response basis review when the Kernel reports it is eligible", () => {
    const render = (canReviewBasis: boolean) => renderToStaticMarkup(createElement(OpinionReplyPreparation, {
      workspace: { ...view, replySubmissions: [{ ...submission, staleReasons: ["source_changed"], applicableMatrices: [formalMatrix], canReviewBasis }] },
      response: draft, itemId: "item-a", projectId: "project", en: false, busy: false, readOnly: false, alreadyAdopted: false,
      autoOpenKey: 1, run, onPrepare, onReviewBasis,
    }));
    expect(render(true)).toContain("仅复核此条回复的当前依据");
    expect(render(false)).not.toContain("仅复核此条回复的当前依据");
    expect(render(false)).toContain("请在意见轮中先核对发生变化或无法读取的来源");
  });

  it("defaults to the newly adopted reply and can explicitly return to an earlier revision", () => {
    const newer = { ...adopted, revisionId: "reply-new", receiptId: "receipt-new", text: draft.text, draftCandidateId: "draft-8", adoptedAt: "2026-12-01T00:00:00Z" };
    const props = { replies: [adopted, newer], allReplies: [adopted, newer], workspace: view, itemId: "item-a", projectId: "project", en: false, busy: false, readOnly: false, run, onPrepare, onReviewBasis };
    const html = renderToStaticMarkup(createElement(OpinionIssueReplies, props));
    expect(html).toContain("当前草稿文字与所选正式答复一致");
    expect(html).toContain("receipt-new");
    expect(html).toContain("对照另一份正式答复");
    const historic = renderToStaticMarkup(createElement(OpinionIssueReplies, { ...props, preferredRevisionId: "reply-old" }));
    expect(historic).toContain("当前草稿文字与所选正式答复不同");
  });
});
