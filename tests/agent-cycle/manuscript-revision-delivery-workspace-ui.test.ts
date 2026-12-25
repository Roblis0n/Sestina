import { createRequire } from "node:module";
import { resolve } from "node:path";
import { expect, it, vi } from "vitest";
import type { RevisionWorkspaceItemDto, RevisionWorkspaceReplyDto } from "../../apps/research-room/client/src/api/revision-delivery-workspace-dto.js";
import { exactRevisionEntry, initialRevisionOpinionList, RevisionDeliveryOpinions, revisionItemKey } from "../../apps/research-room/client/src/components/product/RevisionDeliveryOpinions.js";
import { RevisionDeliveryHistory } from "../../apps/research-room/client/src/components/product/RevisionDeliveryHistory.js";
import { OpinionAdoptedReply } from "../../apps/research-room/client/src/components/product/OpinionAdoptedReply.js";

const requireApp = createRequire(resolve("apps/research-room/package.json"));
const { createElement } = requireApp("react") as { createElement: (component: unknown, props: unknown) => unknown };
const { renderToStaticMarkup } = requireApp("react-dom/server") as { renderToStaticMarkup: (element: unknown) => string };

it("shows the delivery's own group observation attachment separately from sentence-level evidence", () => {
  const reply = { revisionId: "revision", responseId: "answer", text: "The adopted answer" };
  const groupObservations = { itemId: "item", responseId: "answer", group: { kind: "group", group: "甲" } };
  const render = (responseId: string) => renderToStaticMarkup(createElement(OpinionAdoptedReply, {
    reply, projectId: "paper", busy: false, say: (zh: string) => zh,
    evidence: { roundCandidateId: "round", view: "basis", itemId: "item", replyRevisionId: "revision",
      groupObservations: { ...groupObservations, responseId } },
  }));
  expect(render("answer")).toContain("本次交付所附的分组观测");
  expect(render("answer")).toContain("未记录本事项的句级依据");
  expect(render("unrelated")).not.toContain("本次交付所附的分组观测");
});

it("can select a closed item using its original text and keeps the entire adopted reply scope", () => {
  const original = "为什么这里可以用‘仅’？";
  const disposition = { kind: "explain", reason: "在同一分析范围内说明。" };
  const earlierResponse = { responseId: "response-1", text: "Earlier adopted answer", calibrationStatus: "verified", evidence: ["Frozen observation reference"] };
  const older: RevisionWorkspaceReplyDto = { artifactId: "reply-artifact-1", revisionId: "reply-version-1", receiptId: "reply-receipt-1",
    roundCandidateId: "round-candidate", roundId: "round", draftCandidateId: "round-draft-1", itemIds: ["item-1", "item-2", "item-3"], active: false,
    matrix: { artifactId: "matrix-artifact-1", revisionId: "matrix-version-1", receiptId: "matrix-receipt-1" }, contentDigest: "a".repeat(64),
    overallObservationClaims: [], adoptedAt: "2026-12-11T09:00:00Z", original, replyText: "# Internal reply export\n## item-3", disposition,
    responses: [earlierResponse] };
  const newer = { ...older, revisionId: "reply-version-2", draftCandidateId: "round-draft-2", adoptedAt: "2026-12-12T09:00:00Z",
    responses: [{ ...earlierResponse, responseId: "response-2", text: "Later adopted answer" }], matrix: { ...older.matrix, revisionId: "matrix-version-2" } };
  const closed: RevisionWorkspaceItemDto = { roundCandidateId: older.roundCandidateId, roundId: older.roundId, draftId: "round-draft-2", roundTitle: "第一轮意见",
    source: "word", manuscriptRevisionId: "manuscript-version-10", itemId: "item-3", original, summary: "", disposition, workStatus: "candidate_ready",
    followUpStatus: "closed", word: true, parentItemId: null, pendingReviewIds: [], draftResponses: [], replies: [newer, older], unavailable: [] };
  expect(exactRevisionEntry(older)).toEqual({ replies: { artifactId: older.artifactId, revisionId: older.revisionId, receiptId: older.receiptId }, matrix: older.matrix, reportIds: [] });
  const markup = renderToStaticMarkup(createElement(RevisionDeliveryOpinions, { items: [{ ...closed, itemId: "item-1", followUpStatus: "open" }, closed],
    entries: [exactRevisionEntry(newer)], state: { ...initialRevisionOpinionList, filter: "closed", query: "仅", expanded: [revisionItemKey(closed)] },
    setState: vi.fn(), en: false, readOnly: false, busy: false, highlightedReplyId: older.revisionId, historicalRevisions: new Set([older.revisionId]),
    onPick: vi.fn(), onNavigate: vi.fn() }));
  expect(markup).toContain(original);
  expect(markup).toContain("显示 1 / 2 个事项");
  expect(markup).toContain("整份答复覆盖 3 个事项");
  expect(markup).toContain("已结束跟进");
  expect(markup).toContain("以此版替换已选版本");
  expect(markup).toContain("选入整份正式答复");
  expect(markup).toContain("依据校准");
  expect(markup).toContain("Frozen observation reference");
  expect(markup).toContain("Earlier adopted answer");
  expect(markup).not.toContain("Internal reply export");
  const historyMarkup = renderToStaticMarkup(createElement(RevisionDeliveryHistory, { en: true, items: [closed], current: "history-one", versions: [],
    history: [{ historyId: "history-one", createdAt: "2026-12-13T08:00:00Z", selection: { manuscriptId: "manuscript-one", draftId: "draft-ten",
      revisionId: "manuscript-version-10", artifactId: "manuscript-artifact", attachments: [], revisionDelivery: exactRevisionEntry(older) },
    files: [], archivePath: "Revision package.zip", archiveDigest: "1".repeat(64), archiveBytes: 100000, source: "import", issues: [], wordReadyItemIds: [closed.itemId] }],
    busy: false, readOnly: false, onSelect: vi.fn(), onArchive: vi.fn(), onClear: vi.fn(), onRestore: vi.fn(), onNavigate: vi.fn() }));
  expect(historyMarkup).toContain(original);
  expect(historyMarkup).toContain("Open the delivered formal reply");
  expect(historyMarkup).toContain("Open evidence for this reply");
  expect(historyMarkup).toContain("Import collaborator return for this delivery");
});
