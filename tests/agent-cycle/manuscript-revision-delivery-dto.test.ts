import { createRequire } from "node:module";
import { resolve } from "node:path";
import { expect, it } from "vitest";
import { decodeRevisionDeliveryPreview } from "../../apps/research-room/client/src/api/revision-delivery-dto.js";
import { RevisionDeliveryPreview } from "../../apps/research-room/client/src/components/product/RevisionDeliveryPreview.js";

const requireApp = createRequire(resolve("apps/research-room/package.json"));
const { createElement } = requireApp("react") as { createElement: (component: unknown, props: unknown) => unknown };
const { renderToStaticMarkup } = requireApp("react-dom/server") as { renderToStaticMarkup: (element: unknown) => string };

it("validates the revision preview identities, scope, report facts and status before rendering", () => {
  const v = { replies: { artifactId: "artifact-reply", revisionId: "revision-reply", receiptId: "receipt-reply" },
    matrix: { artifactId: "artifact-matrix", revisionId: "revision-matrix", receiptId: "receipt-matrix" },
    manuscriptActive: true, replyActive: false, matrixActive: true, itemIds: ["item-1"],
    selectedItems: [{ itemId: "item-1", summary: "Clarify direction", disposition: { kind: "explain", reason: "No data" }, workStatus: "blocked", matrixWorkStatus: "blocked" }],
    currentOpinionStatuses: [{ itemId: "item-1", status: "needs_review" }],
    comparisonReviews: [],
    changeStatuses: [{ itemId: "item-1", changeId: "change-1", revisionId: "revision-after", status: "applicable" }],
    roundCandidateId: "round", replyDraftCandidateId: "reply-draft", matrixDraftCandidateId: "matrix-draft", replyDigest: "a".repeat(64), matrixDigest: "b".repeat(64),
    reports: [{ reportId: "report", contractId: "contract", artifactId: "report-artifact", revisionId: "report-revision", receiptId: "report-receipt", targetIds: ["target"],
      included: true, purposes: ["opinion_comparison"], items: [{ itemId: "item-1", targetId: "target", judgment: "missing_material", executionStatus: "not_started", rule: { kind: "unconfirmed" }, reportedText: "9", actual: null, unit: "points", runId: null, timing: "post_hoc" }],
      statuses: [{ itemId: "item-1", reportId: "report", targetId: "target", status: "historical", reasons: [] }] }], issues: ["Author judgment required"] };
  expect(decodeRevisionDeliveryPreview(v)).toMatchObject({ itemIds: ["item-1"], reports: [{ included: true, targetIds: ["target"] }] });
  expect(() => decodeRevisionDeliveryPreview({ ...v, replyActive: "true" })).toThrow();
  expect(() => decodeRevisionDeliveryPreview({ ...v, selectedItems: [{ ...v.selectedItems[0], itemId: "other" }] })).toThrow();
  expect(() => decodeRevisionDeliveryPreview({ ...v, reports: [{ ...v.reports[0], included: "yes" }] })).toThrow();
  const wordReplies = { author: "研究作者", source: { snapshotCandidateId: "snapshot", name: "批注稿.docx", digest: "c".repeat(64) },
    items: [{ itemId: "item-1", summary: "Clarify direction", status: "ready", parentCommentId: "52",
      quote: "新版甲组仅包含第 4 条观测", commentText: "为什么这里可以用‘仅’？", replyText: "旧版甲组的第 1、2 条观测在新版转入丙组。\n完整答复。",
      replyRevisionId: v.replies.revisionId, responseId: "response-1", calibrationStatus: "needs_calibration", opinionStatus: "needs_review" }] };
  expect(decodeRevisionDeliveryPreview({ ...v, wordReplies }).wordReplies).toEqual(wordReplies);
  const second = { ...v, replies: { artifactId: "reply-2", revisionId: "version-2", receiptId: "receipt-2" },
    matrix: { artifactId: "matrix-2", revisionId: "matrix-version-2", receiptId: "matrix-receipt-2" }, replyText: "Second formal reply", roundId: "round-1", files: [] };
  const multi = { ...v, entries: [{ ...v, replyText: "First formal reply", roundId: "round-1", files: [] }, second],
    document: { name: "Delivery", description: "", title: "Replies", preface: "", groupBy: "none",
      includeLocation: true, includeEvidence: true, includeAttachments: true, includeHistory: true, docx: true, pdf: false },
    responseDocument: { paragraphs: [{ role: "title", text: "Replies" }, { role: "body", text: "Second formal reply" }] },
    wordReplyRevisionId: second.replies.revisionId,
    wordReplies: { ...wordReplies, items: [{ ...wordReplies.items[0], replyRevisionId: second.replies.revisionId,
      messages: [{ paragraphId: "paragraph-id", durableId: "durable-id", author: "Reader", text: "Original comment" }] }] } };
  expect(decodeRevisionDeliveryPreview(multi)).toMatchObject({ entries: [{ replyText: "First formal reply" }, { matrix: second.matrix }],
    document: { includeHistory: true }, responseDocument: multi.responseDocument, wordReplyRevisionId: second.replies.revisionId, wordReplies: multi.wordReplies });
  expect(() => decodeRevisionDeliveryPreview({ ...multi, wordReplyRevisionId: "wrong-version" })).toThrow();
  expect(() => decodeRevisionDeliveryPreview({ ...multi, entries: [second, second] })).toThrow();
  expect(() => decodeRevisionDeliveryPreview({ ...multi, document: { ...multi.document, includeHistory: "true" } })).toThrow();
  expect(() => decodeRevisionDeliveryPreview({ ...v, wordReplies: { ...wordReplies, source: undefined } })).toThrow();
  expect(() => decodeRevisionDeliveryPreview({ ...v, wordReplies: { ...wordReplies, items: [{ ...wordReplies.items[0], replyRevisionId: "later-draft" }] } })).toThrow();
  const followUp = { firstReply: { text: "第一次正式答复", author: "研究作者" }, followUp: { commentId: "22", text: "协作者追问", author: "审阅者" }, reference: { replyResponseId: "original-response" } };
  const secondDelivery = { ...wordReplies, items: [{ ...wordReplies.items[0], followUp }] };
  expect(decodeRevisionDeliveryPreview({ ...v, wordReplies: secondDelivery }).wordReplies?.items[0]).toMatchObject({
    followUp: { firstReply: followUp.firstReply, followUp: followUp.followUp },
  });
  const priorRound = { followUp: { text: "上轮追问", author: "审阅者" },
    secondReply: { text: "第二次正式答复", revisionId: "revision-2", responseId: "response-2" } };
  const thirdDelivery = { ...wordReplies, items: [{ ...wordReplies.items[0], followUp: { ...followUp, priorRound } }] };
  expect(decodeRevisionDeliveryPreview({ ...v, wordReplies: thirdDelivery }).wordReplies?.items[0]).toMatchObject({
    followUp: { priorRound, followUp: followUp.followUp },
  });
  expect(() => decodeRevisionDeliveryPreview({ ...v, wordReplies: { ...thirdDelivery, items: [{ ...thirdDelivery.items[0],
    followUp: { ...followUp, priorRound: { ...priorRound, secondReply: { ...priorRound.secondReply, revisionId: "" } } } }] } })).toThrow();
  const outputRef = (runId: string) => ({ schemaVersion: "1.0.0", sourceKind: "analysis-job", projectId: "project", runId,
    jobAttemptId: `attempt-${runId}`, ownerTaskId: "task", ownerAgentId: "agent", goalRevision: 1, grantRevision: 1,
    executionIdentity: `execution-${runId}`, manifestDigest: "a".repeat(64), inputSnapshotDigest: "b".repeat(64), methodDigest: "c".repeat(64),
    output: { candidateId: `statistics-${runId}`, name: "statistics.json", digest: "d".repeat(64), bytes: 123 } });
  const fact = { kind: "word_follow_up_overall_statistics", sectionId: "methods", blockId: "block",
    version: { manuscriptId: "manuscript", draftId: "draft", artifactId: "artifact", revisionId: "revision", receiptId: "receipt" },
    originalItemId: "original-item", oldSourceRef: outputRef("run-2"), newSourceRef: outputRef("run-3") };
  const authorAssociations = [{ id: "basis", itemId: "item-1", reason: "Selected statistics", fact }];
  const authorAssociationStatuses = [{ associationId: "basis", itemId: "item-1", status: "current", reasons: [],
    sourceNewer: false, inSelectedManuscript: true, selectedRevisionId: "revision" }];
  const authorClaimBindings = [{ responseId: "response-1", itemIds: ["item-1"], status: "current", reasons: [],
    sourceLocationVerified: false, changeFactVerified: false, authorRelationshipConfirmed: true, scientificValidity: "not_established",
    binding: { id: "binding", kind: "author_basis", referenceId: "basis", start: 0, end: 6, text: "answer",
      author: { reason: "Both outputs", historical: false, basisDigest: "e".repeat(64), itemIds: ["item-1"] } } }];
  const withStatistics = { ...v, authorAssociations, authorAssociationStatuses, authorClaimBindings,
    authorAssociationHistory: [], responseBindingHistory: [] };
  expect(decodeRevisionDeliveryPreview(withStatistics).authorAssociations?.[0]?.fact).toEqual(fact);
  const render = (delivery: unknown) => renderToStaticMarkup(createElement(RevisionDeliveryPreview, {
    delivery: decodeRevisionDeliveryPreview(delivery), manuscript: fact.version, en: false,
  }));
  const input = { artifactId: "data", revisionId: "data-version", digest: "f".repeat(64), originalDigest: "a".repeat(64), parser: "csv" };
  const group = { kind: "group", group: "甲" };
  const supplementary = { ...fact, kind: "supplementary_group_comparison", group, before: { effectiveRows: 2, mean: 12 }, after: { effectiveRows: 1, mean: 15 },
    oldSourceRef: { ...fact.oldSourceRef, input }, newSourceRef: { ...fact.newSourceRef, input } };
  const groupDelivery = { ...withStatistics, authorAssociations: [{ ...authorAssociations[0], fact: supplementary }] };
  expect(render(groupDelivery)).toContain("已核对补充分组对照");
  expect(render(groupDelivery)).not.toContain("引用来源目前无法核对");
  expect(render(groupDelivery)).not.toContain("已有摘录可作为依据");
  expect(render({ ...groupDelivery, authorClaimBindings: [{ ...authorClaimBindings[0], status: "unavailable" }] })).toContain("补充分组对照目前无法核对");
  const base = { ...fact.version, draftId: "base-draft", revisionId: "base-revision", receiptId: "base-receipt" };
  const review = { kind: "manuscript_statement_review", blockId: fact.blockId, sectionId: fact.sectionId, base, after: fact.version,
    review: { scope: "manuscript_wording", text: "甲组有效观测不同。", reason: "按所选组核对冻结输出。",
      target: { artifactId: base.artifactId, revisionId: base.revisionId, draftId: base.draftId, blockId: fact.blockId },
      group, sources: { old: fact.oldSourceRef, new: fact.newSourceRef } } };
  const reviewMarkup = render({ ...withStatistics, authorAssociations: [{ ...authorAssociations[0], fact: review }],
    authorStatements: [{ blockId: fact.blockId, resultMaterialRef: { artifactId: "results", revisionId: "results-revision", version: 3 },
      status: "current", outputs: [], historicalReview: { status: "unmatched", reason: "text_changed_or_ambiguous" } }] });
  expect(reviewMarkup).toContain("已核对稿件措辞复核");
  expect(reviewMarkup).toContain("查看旧 Results 段落匹配");
  expect(reviewMarkup).not.toContain("原段有变化或不唯一，无法对应历史复核。");
  expect(() => decodeRevisionDeliveryPreview({ ...withStatistics, authorAssociations: [{ ...authorAssociations[0], fact: {
    ...fact, newSourceRef: { ...fact.newSourceRef, projectId: "other-project" } } }] })).toThrow();
  expect(() => decodeRevisionDeliveryPreview({ ...v, wordReplies: { ...secondDelivery, items: [{ ...secondDelivery.items[0],
    followUp: { ...followUp, followUp: { ...followUp.followUp, text: "" } } }] } })).toThrow();
});
