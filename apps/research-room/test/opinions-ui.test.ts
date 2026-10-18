import { describe, expect, it } from "vitest";
import { createRequire } from "node:module";
import { OpinionWorkflowPanel } from "../client/src/components/product/OpinionWorkflowPanel.js";
import { renewedAgentScope } from "../client/src/api/agent-scope-renewal.js";
import type { AgentBudgetDto, AgentScopeDto } from "../client/src/api/agent-dto.js";
import { buildOpinionRevisionSaveInput, buildOpinionTargetReanchorInput, decodeOpinionSourceRefreshPreview, decodeOpinionWorkspace } from "../client/src/api/opinions-dto.js";

const appRequire = createRequire(
  new URL("../package.json", import.meta.url),
);
const { createElement } = appRequire("react") as {
  createElement: (component: typeof OpinionWorkflowPanel, props: Parameters<typeof OpinionWorkflowPanel>[0]) => unknown;
};
const { renderToStaticMarkup } = appRequire("react-dom/server") as {
  renderToStaticMarkup: (element: unknown) => string;
};

const sourceRef = {
  schemaVersion: "1.0.0",
  projectId: "rprj_123456789ABCDEFGHJKMNPQRS",
  artifactId: "rart_123456789ABCDEFGHJKMNPQRS",
  revisionId: "rrev_123456789ABCDEFGHJKMNPQRS",
  digest: "a".repeat(64),
  originalDigest: "b".repeat(64),
  fragmentId: "fragment-1",
  locator: { kind: "text", start: 0, end: 128 },
  availability: "parsed",
  permissionVersion: 1,
};
const commentText = "Please clarify the method and its limits.";
const workspace = () => ({
  candidateId: "candidate-1",
  roundCandidateId: "candidate-1",
  draftId: "draft-1",
  previewHash: "c".repeat(64),
  invalidations: [],
  availableMatrices: [],
  availableAdoptions: [],
  pendingRevisionLinks: [],
  round: {
    format: "sestina-opinion-round",
    schemaVersion: "1.0.0",
    projectId: sourceRef.projectId,
    roundId: "round-1",
    version: 1,
    previousDraftId: null,
    manuscript: {
      artifactId: sourceRef.artifactId,
      revisionId: sourceRef.revisionId,
      originalDigest: "d".repeat(64),
      parsedDigest: "e".repeat(64),
    },
    comments: [{
      id: "comment-1",
      text: commentText,
      author: null,
      date: null,
      sourceRef,
      start: 0,
      end: commentText.length,
    }],
    items: [{
      id: "item-1",
      commentId: "comment-1",
      parentItemId: null,
      sourceSpan: { start: 0, end: commentText.length, text: commentText },
      summary: "Clarify method limits",
      category: "clarification",
      target: { status: "needs_confirmation" },
      disposition: { kind: "pending", reason: "" },
      workStatus: "not_started",
      taskLinks: [],
      changes: [],
      evidenceRefs: [],
      resultRefs: [],
    }],
    unprocessed: [],
    responses: [{
      id: "response-1",
      itemIds: ["item-1"],
      selected: true,
      text: "",
      status: "draft",
      staleReasons: [],
      claimBindings: [],
      unverifiedClaims: [],
    }],
  },
});

describe("W06 opinion client projection", () => {
  it("renews managed Pi limits only for runs that already have the managed Pi scope", () => {
    const budget: AgentBudgetDto = { requests: 24, tools: 60, outputTokens: 4096, candidateBytes: 2_097_152, concurrency: 1 };
    const originalBudget: AgentBudgetDto = { requests: 12, tools: 40, outputTokens: 1024, candidateBytes: 2_097_152, concurrency: 1 };
    const scope: AgentScopeDto = {
      managedPi: { schemaVersion: "1.0.0", maxTokens: 200_000, maxDurationMs: 300_000 },
      toolLimits: { version: "1", readChunkCharacters: 1000, sourceRefs: 20, candidateTextCharacters: 10000, candidateNamePattern: "candidate" },
      materials: [],
      tools: ["read_source"],
      provider: { endpoint: "local", model: "pi-cli", maxOutputTokens: 4096, configGeneration: 1, credentialBinding: "local", locality: "local", timeoutMs: 300_000 },
      candidateRootHandle: "managed-candidates",
      budget: originalBudget,
      validUntil: "2026-10-18T12:00:00.000Z",
    };
    const renewed = renewedAgentScope(scope, budget, "2026-10-18T14:00:00.000Z", 600_000, 900);
    expect(renewed.managedPi).toEqual({ schemaVersion: "1.0.0", maxTokens: 600_000, maxDurationMs: 900_000 });
    expect(renewed.host).toBeUndefined();
    expect(renewed.budget).toEqual(budget);
    const scopeWithoutPi: AgentScopeDto = { ...scope };
    delete scopeWithoutPi.managedPi;
    const renewedWithoutPi = renewedAgentScope(scopeWithoutPi, budget, "2026-10-18T14:00:00.000Z", 600_000, 900);
    expect(renewedWithoutPi.managedPi).toBeUndefined();
  });

  it("validates the real source, item-span, author decision, and response links", () => {
    const decoded = decodeOpinionWorkspace(workspace());
    expect(decoded.round.comments[0]?.text).toBe(commentText);
    expect(decoded.round.comments[0]?.sourceStatus).toBe("current");
    expect(decoded.round.sourceUpdates).toEqual([]);
    expect(decoded.round.items[0]?.sourceSpan.text).toBe(commentText);
    expect(decoded.round.responses[0]?.itemIds).toEqual(["item-1"]);
    const recovery = workspace();
    recovery.pendingRevisionLinks = [{ artifactId: "manuscript-1", revisionId: "revision-2", receiptId: "receipt-1", itemIds: ["item-1"], title: "Updated manuscript", reason: "revision_committed_link_repair_required" }];
    expect(decodeOpinionWorkspace(recovery).pendingRevisionLinks[0]?.receiptId).toBe("receipt-1");
    const invalidRecovery = workspace();
    invalidRecovery.pendingRevisionLinks = [{ artifactId: "manuscript-1", revisionId: "revision-2", receiptId: "receipt-1", itemIds: ["item-1"], title: "Updated manuscript", reason: "candidate_is_not_receipt" }];
    expect(() => decodeOpinionWorkspace(invalidRecovery)).toThrow();
    const wrongSpan = workspace();
    const wrongItem = wrongSpan.round.items[0];
    if (!wrongItem) throw Error("test_fixture_item_missing");
    wrongItem.sourceSpan.text = "different text";
    expect(() => decodeOpinionWorkspace(wrongSpan)).toThrow();
    const wrongResponse = workspace();
    const wrongResponseLink = wrongResponse.round.responses[0];
    if (!wrongResponseLink) throw Error("test_fixture_response_missing");
    wrongResponseLink.itemIds = ["missing-item"];
    expect(() => decodeOpinionWorkspace(wrongResponse)).toThrow();
    const wrongBinding = workspace();
    const wrongResponseBinding = wrongBinding.round.responses[0];
    if (!wrongResponseBinding) throw Error("test_fixture_response_missing");
    wrongResponseBinding.claimBindings = [{ id: "binding-1", kind: "revision", referenceId: "receipt-1", start: 0, end: 4, text: "bad" }];
    expect(() => decodeOpinionWorkspace(wrongBinding)).toThrow();
  });

  it("decodes exact, ambiguous, added and removed source-version comparisons with visible source text", () => {
    const base = workspace().round.comments[0];
    if (!base) throw Error("test_fixture_comment_missing");
    const newExact = { ...base, id: "comment-new-exact" };
    const newChanged = { ...base, id: "comment-new-changed", text: "Please clarify the method and limits.", end: "Please clarify the method and limits.".length };
    const oldChanged = { ...base, id: "comment-old-changed" };
    const preview = decodeOpinionSourceRefreshPreview({
      candidateId: "candidate-1",
      roundCandidateId: "candidate-1",
      draftId: "draft-1",
      previewHash: "f".repeat(64),
      groups: [
        { status: "exact_unique", oldCommentIds: [base.id], newCommentIds: [newExact.id], oldComments: [base], newComments: [newExact] },
        { status: "ambiguous", oldCommentIds: [oldChanged.id], newCommentIds: [newChanged.id], oldComments: [oldChanged], newComments: [newChanged] },
        { status: "added", oldCommentIds: [], newCommentIds: ["comment-added"], oldComments: [], newComments: [{ ...newExact, id: "comment-added" }] },
        { status: "removed", oldCommentIds: ["comment-removed"], newCommentIds: [], oldComments: [{ ...oldChanged, id: "comment-removed" }], newComments: [] },
      ],
      exactMappings: [{ oldCommentId: base.id, newCommentId: newExact.id }],
    });
    expect(preview.groups.map((group) => group.status)).toEqual(["exact_unique", "ambiguous", "added", "removed"]);
    expect(preview.groups[1]?.newComments[0]?.text).toBe(newChanged.text);
    const invalidMapping = {
      candidateId: preview.candidateId,
      roundCandidateId: preview.roundCandidateId,
      draftId: preview.draftId,
      previewHash: preview.previewHash,
      groups: preview.groups,
      exactMappings: [{ oldCommentId: oldChanged.id, newCommentId: newChanged.id }],
    };
    expect(() => decodeOpinionSourceRefreshPreview(invalidMapping)).toThrow();
  });

  it("keeps source-version history linked to the exact old and new material revisions", () => {
    const snapshot = workspace();
    const oldComment = snapshot.round.comments[0];
    if (!oldComment) throw Error("test_fixture_comment_missing");
    const newRevisionComment = {
      ...oldComment,
      id: "comment-v2",
      sourceStatus: "current",
      supersededBy: null,
      sourceRef: { ...sourceRef, revisionId: "rrev_new", digest: "c".repeat(64), originalDigest: "d".repeat(64) },
    };
    oldComment.sourceStatus = "superseded";
    oldComment.supersededBy = newRevisionComment.id;
    snapshot.round.comments.push(newRevisionComment);
    snapshot.round.sourceUpdates = [{
      id: "source-update-1",
      artifactId: sourceRef.artifactId,
      fromRevisionId: sourceRef.revisionId,
      toRevisionId: "rrev_new",
      previousDraftId: "draft-1",
      entries: [{ id: "entry-1", status: "exact_preserved", oldCommentIds: [oldComment.id], newCommentIds: [newRevisionComment.id], reason: "author_confirmed_exact_unique_match" }],
    }];
    const decoded = decodeOpinionWorkspace(snapshot);
    expect(decoded.round.comments.find((comment) => comment.id === oldComment.id)?.sourceStatus).toBe("superseded");
    expect(decoded.round.sourceUpdates[0]?.entries[0]?.newCommentIds).toEqual([newRevisionComment.id]);
    const mismatchedVersion = workspace();
    mismatchedVersion.round.sourceUpdates = [{
      id: "source-update-2",
      artifactId: sourceRef.artifactId,
      fromRevisionId: "rrev_wrong",
      toRevisionId: "rrev_new",
      previousDraftId: "draft-1",
      entries: [{ id: "entry-2", status: "removed_pending", oldCommentIds: [oldComment.id], newCommentIds: [], reason: "unmapped" }],
    }];
    expect(() => decodeOpinionWorkspace(mismatchedVersion)).toThrow();
  });

  it("preserves server-confirmed target reanchor history and defaults legacy rounds to no reviews", () => {
    expect(decodeOpinionWorkspace(workspace()).round.targetReviews).toEqual([]);
    const snapshot = workspace();
    const item = snapshot.round.items[0];
    if (!item) throw Error("test_fixture_item_missing");
    const previousTarget = { status: "confirmed", artifactId: sourceRef.artifactId, revisionId: sourceRef.revisionId, fragmentId: "old-paragraph", start: 0, end: 12, quote: "Old passage" };
    const newTarget = { ...previousTarget, revisionId: "rrev_current", fragmentId: "new-paragraph", quote: "New passage" };
    item.target = newTarget;
    Object.assign(item, { changes: [{ id: "change-1", itemIds: [item.id], artifactId: sourceRef.artifactId, baseRevisionId: sourceRef.revisionId, newRevisionId: "rrev_current", receiptId: "receipt-1", editIds: ["edit-1"], afterRefs: [] }] });
    Object.assign(snapshot.round, { targetReviews: [{ id: "target-review-1", itemId: item.id, previousTarget, newTarget, reviewedChangeIds: ["change-1"], reason: "The adopted revision moved this passage." }] });
    const decoded = decodeOpinionWorkspace(snapshot);
    expect(decoded.round.targetReviews[0]?.newTarget).toEqual(newTarget);
    expect(decoded.round.targetReviews[0]?.reviewedChangeIds).toEqual(["change-1"]);
    const laterTargetChange = workspace();
    const adoptedChanges = decoded.round.items[0]?.changes;
    if (!adoptedChanges) throw Error("test_fixture_change_missing");
    Object.assign(laterTargetChange.round.items[0], { target: { status: "needs_confirmation" }, changes: adoptedChanges });
    Object.assign(laterTargetChange.round, { targetReviews: decoded.round.targetReviews });
    expect(decodeOpinionWorkspace(laterTargetChange).round.targetReviews[0]?.newTarget).toEqual(newTarget);
    const malformed = workspace();
    Object.assign(malformed.round, { targetReviews: [{ id: "target-review-2", itemId: "item-1", previousTarget, newTarget: { ...newTarget, status: "needs_confirmation" }, reviewedChangeIds: [], reason: "reason" }] });
    expect(() => decodeOpinionWorkspace(malformed)).toThrow();
  });

  it("saves the first exact revision candidate with a null revision-draft expectation and per-edit reason", () => {
    const body = buildOpinionRevisionSaveInput("candidate-1", "opinion-draft-1", null, [{
      id: "edit-1", itemIds: ["item-1"], selected: true, replacement: "new text", original: "old text", start: 0, end: 8, reason: "Clarify wording only.",
    }], {});
    expect(body.expectedRevisionDraftId).toBeNull();
    expect(body.itemIds).toEqual(["item-1"]);
    expect(body.edits[0]?.reason).toBe("Clarify wording only.");
  });

  it("builds target reanchor requests with the exact server input shape", () => {
    const target = {
      artifactId: "artifact-1", revisionId: "revision-2", fragmentId: "fragment-3",
      start: 12, end: 23, quote: "new passage",
    };
    const body = buildOpinionTargetReanchorInput("candidate-1", "draft-1", "item-1", target, "Reviewed the current paragraph.");
    expect(body).toEqual({
      candidateId: "candidate-1", draftId: "draft-1", itemId: "item-1", target,
      reason: "Reviewed the current paragraph.",
    });
    expect(body.target).not.toHaveProperty("status");
  });

  it("decodes the current server adoption projection used when reopening a saved opinion draft", () => {
    const response = workspace();
    const adoption = {
      artifactId: "artifact-results",
      revisionId: "revision-results-2",
      baseRevisionId: "revision-results-1",
      receiptId: "receipt-results-2",
      kind: "results",
      active: true,
      fragments: [{ sourceRef: { ...sourceRef, artifactId: "artifact-results", revisionId: "revision-results-2" }, excerpt: "# Results\n", truncated: false }],
      afterRefs: [{ ...sourceRef, artifactId: "artifact-results", revisionId: "revision-results-2" }],
    };
    response.availableAdoptions = [adoption];
    const decoded = decodeOpinionWorkspace(response);
    expect(decoded.availableAdoptions[0]?.artifactTitle).toBeUndefined();
    expect(decoded.availableAdoptions[0]?.sourceRefs[0]?.revisionId).toBe("revision-results-2");
    expect(decoded.availableAdoptions[0]?.afterRefs?.[0]?.revisionId).toBe("revision-results-2");
    const wrongAdoptedVersion = workspace();
    wrongAdoptedVersion.availableAdoptions = [{
      ...adoption,
      afterRefs: [{ ...sourceRef, artifactId: "artifact-results", revisionId: "old-revision" }],
    }];
    expect(() => decodeOpinionWorkspace(wrongAdoptedVersion)).toThrow();
  });

  it("exposes the new opinion round entrance in Chinese and English", () => {
    const props = {
      projectId: "synthetic-project",
      readOnly: false,
      materials: { artifacts: [], candidates: [] },
      executionHost: "pi-cli",
      managedPi: { schemaVersion: "1.0.0" as const, maxTokens: 200_000, maxDurationMs: 300_000 },
      runs: [],
      onCreated: () => undefined,
      onReview: () => undefined,
    };
    const zh = renderToStaticMarkup(createElement(OpinionWorkflowPanel, { ...props, en: false }));
    const en = renderToStaticMarkup(createElement(OpinionWorkflowPanel, { ...props, en: true }));
    expect(zh).toContain("意见处理与逐条回复");
    expect(en).toContain("Opinion handling and point-by-point replies");
    expect(en).toContain("manuscript revision");
    expect(en).toContain("comment material");
    expect(en).toContain("Choose one exact revision");
    expect(en).toContain("Read comment material");
    expect(en).not.toContain("dangerouslySetInnerHTML");
  });

});
