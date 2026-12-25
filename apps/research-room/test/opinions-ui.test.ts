import { describe, expect, it } from "vitest";
import { createRequire } from "node:module";
import { OpinionWorkflowPanel } from "../client/src/components/product/OpinionWorkflowPanel.js";
import { draftAdoption, followUpReplyContext, replyTextSelection, resolveDraftResponse } from "../client/src/components/product/opinion-follow-up-editor.js";
import { replySegments } from "../client/src/api/opinions-dto.js";
import { submittedReply } from "../client/src/components/product/opinion-review-origin.js";
import { decodeReview } from "../client/src/api/kernel-dto.js";
import { opinionTargetSelectionFromOffsets } from "../client/src/components/product/opinion-target-selection.js";
import { opinionDocxCellLocation, opinionDocxMappingStatusLabel, opinionStructuredFieldForBlock } from "../client/src/components/product/opinion-docx-labels.js";
import { externalDetailLabel } from "../client/src/components/product/manuscript-external-labels.js";
import { prepareOpinionMatrixExport } from "../client/src/components/product/opinion-matrix-export.js";
import { renewedAgentScope } from "../client/src/api/agent-scope-renewal.js";
import type { AgentBudgetDto, AgentScopeDto } from "../client/src/api/agent-dto.js";
import { buildOpinionDocxImportInput, buildOpinionResponseBasisReviewInput, buildOpinionRevisionRecoveryInput, buildOpinionRevisionSaveInput, buildOpinionTargetReanchorInput, decodeOpinionDocxImportPreview, decodeOpinionRevisionPreview, decodeOpinionRoundList, decodeOpinionSourceRefreshPreview, decodeOpinionWordFollowUpIndex, decodeOpinionWordFollowUpPreview, decodeOpinionWordFollowUpRead, decodeOpinionFollowUpReplies, decodeOpinionWorkspace, opinionFollowUpEnded, sameOpinionManuscriptBinding, type OpinionWorkspaceDto, type OpinionPreviewDto } from "../client/src/api/opinions-dto.js";
import type { MaterialListDto, MaterialSourceRefDto } from "../client/src/api/material-dto.js";
import { activeStructuredManuscriptHeads, matchesFormalManuscriptRead } from "../client/src/components/product/opinion-manuscript-head.js";

const appRequire = createRequire(
  new URL("../package.json", import.meta.url),
);
const { createElement } = appRequire("react") as {
  createElement: (component: typeof OpinionWorkflowPanel, props: Parameters<typeof OpinionWorkflowPanel>[0]) => unknown;
};
const { renderToStaticMarkup } = appRequire("react-dom/server") as {
  renderToStaticMarkup: (element: unknown) => string;
};

describe("continuing a response from its issue", () => {
  it("finds the exact draft among multiple adopted revisions of a reply", () => {
    const adopted = { draftCandidateId: "draft-1", responseId: "reply" };
    const next = { draftCandidateId: "draft-2", responseId: "elsewhere" };
    expect(draftAdoption([adopted, next], "draft-2", "reply")).toBe("not_found");
    expect(draftAdoption([adopted, next], "draft-1", "reply")).toBe("adopted");
    expect(draftAdoption([{ responseId: "reply" }, next], "draft-2", "reply")).toBe("unknown");
  });
  it("matches only the selected issue and requires an explicit choice if the old response is gone", () => {
    const value = workspace();
    const original = { ...value.round.responses[0]!, text: "完全相同。" };
    const alternate = { ...original, id: "alternate" };
    const unrelated = { ...original, itemIds: ["other"] };
    expect(resolveDraftResponse([unrelated, alternate], "item-1", original.id)).toBeUndefined();
    expect(resolveDraftResponse([original, alternate], "item-1")).toBeUndefined();
    expect(resolveDraftResponse([alternate, original], "item-1", original.id)).toBe(original);
    expect(resolveDraftResponse([unrelated, alternate], "item-1", alternate.id)).toBe(alternate);
  });
  it("does not carry a selection across drafts, rounds, projects or moved responses", () => {
    const value = workspace();
    const target = { projectId: value.round.projectId, roundCandidateId: value.roundCandidateId,
      draftId: "draft-1", itemId: "item-1", responseId: "response-1" };
    expect(followUpReplyContext(value, target)?.response.id).toBe(target.responseId);
    for (const field of ["projectId", "roundCandidateId", "draftId", "itemId", "responseId"]) {
      expect(followUpReplyContext(value, { ...target, [field]: "different" })).toBeUndefined();
    }
    value.round.responses[0]!.itemIds = ["another-item"];
    expect(followUpReplyContext(value, target)).toBeUndefined();
  });
  it("records the exact copy of repeated text and rejects stale or collapsed selections", () => {
    const text = "甲。甲。🧪";
    expect(replyTextSelection(text, { value: text, selectionStart: 2, selectionEnd: 4 })).toEqual({ start: 2, end: 4, text: "甲。" });
    expect(replyTextSelection(text, { value: text + "改", selectionStart: 2, selectionEnd: 4 })).toBeUndefined();
    expect(replyTextSelection(text, { value: text, selectionStart: 2, selectionEnd: 2 })).toBeUndefined();
    expect(replyTextSelection(text, { value: text, selectionStart: 4, selectionEnd: 5 })).toBeUndefined();
  });
});

const sourceRef: MaterialSourceRefDto = {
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
const workspace = (): OpinionWorkspaceDto => ({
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
    sourceUpdates: [],
    targetReviews: [],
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
      sourceStatus: "current",
      supersededBy: null,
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
  it("keeps the exact prepared reply and rejects mismatched round, matrix and response projections", () => {
    const value = workspace(), response = { ...value.round.responses[0]!, text: "Frozen draft." };
    const matrix = { artifactId: "artifact", revisionId: "revision", receiptId: "receipt",
      roundCandidateId: value.roundCandidateId, draftCandidateId: "matrix-draft", roundId: value.round.roundId,
      itemIds: response.itemIds, active: true, invalidationReasons: [] };
    const submission = { responseId: response.id, itemIds: response.itemIds, selectedResponseIds: [response.id],
      conflictingResponseIds: [], staleReasons: [], applicableMatrices: [matrix] };
    const pending = { reviewId: "review", candidateId: "prepared", draftId: "older", draftVersion: 1,
      roundId: value.round.roundId, itemIds: response.itemIds, responseIds: [response.id], frozenResponses: [response],
      matrix, frozenAuthorAssociations: [], matchesCurrentDraft: false, canContinue: true, conflictReasons: [] };
    const input = { ...value, availableMatrices: [matrix], replySubmissions: [submission], pendingReplyReviews: [pending] };
    const decoded = decodeOpinionWorkspace(input);
    expect(decoded.pendingReplyReviews).toEqual([pending]);
    expect(decoded.replySubmissions).toEqual([submission]);
    const conflict = { reviewId: "earlier", itemIds: ["item-1"], reason: "matrix_not_adopted" };
    expect(decodeOpinionWorkspace({ ...input, pendingReplyReviewConflicts: [conflict] }).pendingReplyReviewConflicts).toEqual([conflict]);
    expect(() => decodeOpinionWorkspace({ ...input, pendingReplyReviewConflicts: [{ ...conflict, itemIds: [] }] })).toThrow();
    const review = decodeReview({ id: "review", version: 3, status: "manifest_confirmed", suggestion: "",
      attemptIds: [], effectDraft: { payload: { kind: "register_material", candidateId: pending.candidateId } } });
    const origin = { reviewId: review.id, candidateId: pending.candidateId, responseId: response.id,
      draftId: pending.draftId, matrixRevisionId: matrix.revisionId, itemId: "item-1", roundCandidateId: value.roundCandidateId };
    const route = { projectId: value.round.projectId, target: { ...origin, label: "Issue" }, origin };
    expect(submittedReply(route, decoded, review)?.frozenResponses[0]?.text).toBe(response.text);
    expect(submittedReply({ ...route, projectId: "other" }, decoded, review)).toBeUndefined();
    for (const field of Object.keys(origin)) {
      expect(submittedReply({ ...route, origin: { ...origin, [field]: "other" } }, decoded, review)).toBeUndefined();
    }
    for (const mismatched of [{ roundId: "other" }, { matrix: { ...matrix, roundCandidateId: "other" } },
      { responseIds: ["other"] }, { frozenResponses: [{ ...response, selected: false }] }, { matchesCurrentDraft: true }])
      expect(() => decodeOpinionWorkspace({ ...input, pendingReplyReviews: [{ ...pending, ...mismatched }] })).toThrow();
    const adopted = { artifactId: "a", revisionId: "r", receiptId: "saved", responseId: response.id,
      draftCandidateId: "older", text: response.text, adoptedAt: "2026-12-12T00:00:00Z" };
    expect(decodeOpinionFollowUpReplies({ replies: [adopted] })).toEqual([adopted]);
    expect(() => decodeOpinionFollowUpReplies({ replies: [{ ...adopted, adoptedAt: "unknown" }] })).toThrow();
  });
  it("retains separate follow-up decisions and derives the latest state for each stable item", () => {
    const value = workspace();
    expect(opinionFollowUpEnded(value.round, "item-1")).toBe(false);
    const history = [
      { itemId: "item-1", action: "end", decidedAt: "2026-12-09T01:00:00.000Z", actorId: "author-1", reason: "Answered" },
      { itemId: "retired-item", action: "end", decidedAt: "2026-12-09T01:01:00.000Z", actorId: "author-1" },
      { itemId: "item-1", action: "resume", decidedAt: "2026-12-09T02:00:00.000Z", actorId: "author-1", reason: "Recheck" },
    ];
    const round = { ...value.round, followUpHistory: history };
    const decoded = decodeOpinionWorkspace({ ...value, round });
    expect(decoded.round.followUpHistory).toEqual(history);
    expect(opinionFollowUpEnded(decoded.round, "item-1")).toBe(false);
    expect(opinionFollowUpEnded(decoded.round, "retired-item")).toBe(true);
    expect(opinionFollowUpEnded(decoded.round, "another-item")).toBe(false);
    expect(() => decodeOpinionWorkspace({ ...value, round: { ...round, followUpHistory: [{ ...history[0], action: "unknown" }] } })).toThrow();
  });

  it("checks the formal reply projection before showing item evidence", () => {
    const reply = { artifactId: "artifact-1", revisionId: "revision-1", receiptId: "receipt-1", responseId: "response-1", text: "The denominator is unchanged." };
    expect(decodeOpinionFollowUpReplies({ replies: [reply] })).toEqual([reply]);
    expect(() => decodeOpinionFollowUpReplies({ replies: [{ ...reply, revisionId: null }] })).toThrow();
    const mismatched = { id: "claim", referenceId: "link", kind: "author_basis", text: "Other", start: 0, end: 5,
      author: { itemIds: ["item"], reason: "reason", historical: false, basisDigest: "a".repeat(64) } };
    expect(() => decodeOpinionFollowUpReplies({ replies: [{ ...reply, authorClaimBindings: [mismatched], authorAssociations: [] }] })).toThrow();
  });

  it("keeps identical item IDs in distinct rounds and rejects inconsistent decisions", () => {
    const item = { itemId: "same", text: "Why?", ended: false };
    const round = (id: string) => ({ candidateId: id, roundCandidateId: id, title: id, version: 3,
      manuscript: { artifactId: "artifact", revisionId: "rev" }, draftId: "draft", followUpItems: [item] });
    expect(decodeOpinionRoundList([round("first"), round("second")]).map(row => row.followUpItems?.[0]?.itemId))
      .toEqual(["same", "same"]);
    expect(() => decodeOpinionRoundList([{ ...round("first"), followUpItems: [item, item] }])).toThrow();
    expect(() => decodeOpinionRoundList([{ ...round("first"), followUpItems: [{ ...item, ended: true }] }])).toThrow();
    expect(() => decodeOpinionRoundList([{ ...round("first"), roundCreatedAt: "invalid" }])).toThrow();
  });

  it("marks only the saved passages, keeping UTF-16 offsets and overlapping references intact", () => {
    const text = "前😀。第二句。结尾";
    const bindings = [[1, 4], [3, 7]].map(([a, b], index) => ({
      id: String(index), kind: "author_basis" as const, referenceId: "ref" + String(index),
      start: a ?? 0, end: b ?? 0, text: text.slice(a, b),
    }));
    const segments = replySegments({ artifactId: "a", revisionId: "r", receiptId: "p", responseId: "s", text, authorClaimBindings: bindings });
    expect(segments.map(segment => segment.text).join("")).toBe(text);
    expect(segments.map(segment => segment.bindings.length)).toEqual([0, 1, 2, 1, 0]);
  });
  it("keeps the sent manuscript distinct from the historical opinion while decoding the full thread", () => {
    const history = { manuscriptId: "manuscript-1", draftId: "draft-7", artifactId: "artifact-1", revisionId: "revision-7", receiptId: "receipt-7" };
    const manuscript = { ...history, draftId: "draft-10", revisionId: "revision-10", receiptId: "receipt-10" };
    const index = { format: "sestina-revision-delivery", schemaVersion: "1.0.0", manuscript, wordThreadTransfer: { targetRevisionId: manuscript.revisionId } };
    expect(decodeOpinionWordFollowUpIndex(index, history).manuscript).toEqual(manuscript);
    expect(decodeOpinionWordFollowUpIndex({ format: index.format, schemaVersion: index.schemaVersion, manuscript: history, wordReplies: {} }, history).manuscript).toEqual(history);
    expect(() => decodeOpinionWordFollowUpIndex({ ...index, manuscript: { ...manuscript, artifactId: "another-artifact" } }, history)).toThrow();
    expect(() => decodeOpinionWordFollowUpIndex({ ...index, wordThreadTransfer: { targetRevisionId: "revision-9" } }, history)).toThrow();

    const priorRound = { followUp: { text: "Earlier question", author: "Collaborator" }, secondReply: { text: "Second reply", revisionId: "reply-revision-2", responseId: "response-2" } };
    const conversation = { original: { commentId: "comment-1", text: "Original question", quote: "Original selection" },
      firstReply: { responseId: "response-1", revisionId: "reply-revision-1", text: "First reply", claimBindings: [], authorAssociations: [] },
      manuscript, historyManuscript: history, priorRound };
    const preview = decodeOpinionWordFollowUpPreview({ ...conversation, candidateId: "candidate-1", draftId: "opinion-draft-1", itemId: "item-1",
      sentCandidateId: "sent-1", returnCandidateId: "return-1", sentDigest: "a".repeat(64), returnedDigest: "b".repeat(64), previewHash: "c".repeat(64),
      externalState: { sent: "open", returned: "open" }, differences: [], followUps: [{ id: "new-comment", text: "New question", author: "Collaborator", date: "2026-12-02", alreadyImported: false, supported: true }] });
    expect(preview.manuscript.revisionId).toBe("revision-10");
    expect(preview.historyManuscript?.revisionId).toBe("revision-7");
    expect(preview.priorRound).toEqual(priorRound);
    expect(preview.followUps.map(row => row.text)).toEqual(["New question"]);

    const read = decodeOpinionWordFollowUpRead({ ...conversation, root: { root: { externalState: "open" } },
      sent: { candidateId: "sent-1", name: "sent.docx", digest: "a".repeat(64) },
      returned: { candidateId: "return-1", name: "returned.docx", digest: "b".repeat(64) } });
    expect(read.priorRound).toEqual(priorRound);
    expect(read.sent.name).toBe("sent.docx");
    expect(read.returned.name).toBe("returned.docx");
    const legacyRead = decodeOpinionWordFollowUpRead({ original: conversation.original, firstReply: conversation.firstReply,
      root: { root: { externalState: "open" } }, sent: read.sent, returned: read.returned });
    expect(legacyRead.firstReply.text).toBe("First reply");
    expect(legacyRead.priorRound).toBeUndefined();
  });

  it("rechecks each exact reproduction source at export and retains its version status", async () => {
    const base = workspace();
    const item = base.round.items[0];
    if (!item) throw Error("missing test item");
    item.reproductionRefs = [{ reportId: "report-1", targetId: "target-1" }] as NonNullable<typeof item.reproductionRefs>;
    const preview = { ...base, draftId: "draft-1", previewHash: "c".repeat(64), matrixMarkdown: "previous matrix" } as OpinionPreviewDto;
    const fresh = { ...preview, matrixMarkdown: "current verified matrix", reproductionStatuses: [{ itemId: item.id, reportId: "report-1", targetId: "target-1", status: "needs_review" as const, reasons: ["reproduction_target_or_conditions_changed"] }] };
    let reads = 0;
    const fetchFresh = () => { reads += 1; return Promise.resolve(fresh); };
    const markdown = await prepareOpinionMatrixExport(preview, "markdown", fetchFresh);
    const json = await prepareOpinionMatrixExport(preview, "json", fetchFresh);
    expect(reads).toBe(2);
    expect(markdown).toBe("current verified matrix");
    expect(JSON.parse(json)).toMatchObject({ format: "sestina-opinion-matrix-export", schemaVersion: "1.0.0", draftId: "draft-1", round: base.round, reproductionStatuses: fresh.reproductionStatuses });
    await expect(prepareOpinionMatrixExport(preview, "markdown", () => Promise.resolve({ ...fresh, reproductionStatuses: [{ ...fresh.reproductionStatuses[0], itemId: item.id, reportId: "report-1", targetId: "target-1", status: "unverifiable" as const, reasons: ["reproduction_source_unverifiable"] }] }))).rejects.toThrow("reproduction_source_unverifiable");
    await expect(prepareOpinionMatrixExport(preview, "json", () => Promise.resolve({ ...fresh, reproductionStatuses: [] }))).rejects.toThrow("reproduction_source_unverifiable");
    await expect(prepareOpinionMatrixExport(preview, "json", () => Promise.resolve({ ...fresh, draftId: "other-draft" }))).rejects.toThrow("opinion_export_revision_changed");
  });
  it("keeps the legacy matrix JSON shape and avoids a new fetch when there are no reproduction references", async () => {
    const preview = { ...workspace(), draftId: "draft-1", previewHash: "c".repeat(64), matrixMarkdown: "original matrix" } as OpinionPreviewDto;
    const unexpectedRead = () => { throw Error("unexpected read"); };
    expect(await prepareOpinionMatrixExport(preview, "json", unexpectedRead)).toBe(JSON.stringify(preview.round, null, 2));
    expect(await prepareOpinionMatrixExport(preview, "markdown", unexpectedRead)).toBe("original matrix");
  });
  it("rejects incomplete reproduction comparison references instead of treating them as trusted evidence", () => {
    const value = structuredClone(workspace()) as unknown as { round: { items: Record<string, unknown>[] } };
    const item = value.round.items[0];
    if (!item) throw Error("missing test item");
    item.reproductionRefs = [{ reportId: "report-1" }];
    expect(() => decodeOpinionWorkspace(value)).toThrow();
  });
  it("retains exact adopted comparison references and their item-specific review status", () => {
    const ref = {
      schemaVersion: "1.0.0", reportId: "report-1", contractId: "contract-1", contractDigest: "a".repeat(64),
      targetId: "target-1", targetDigest: "b".repeat(64), comparisonDigest: "c".repeat(64),
      artifactId: "artifact-1", revisionId: "revision-1", receiptId: "receipt-1", candidateId: "candidate-2", reportDigest: "d".repeat(64),
      runId: null, timing: "post_hoc", sourceRef: null, executionStatus: "not_started", metric: "p", reportedText: "p < 0.05",
      value: null, actual: null, rawActual: null, absoluteDifference: null, relativeDifference: null,
      unit: "dimensionless", precision: null, judgment: "failed_or_unknown", comparisonReason: "verified_result_unavailable", undefinedReason: null, missing: [], rule: { kind: "unconfirmed" }, mappingSummary: "{}", scope: null,
    };
    const value = structuredClone(workspace()) as unknown as Record<string, unknown>;
    const round = value.round as { items: Record<string, unknown>[] };
    const item = round.items[0];
    if (!item) throw Error("missing test item");
    item.reproductionRefs = [ref];
    value.availableReproductions = [ref];
    value.reproductionStatuses = [{ itemId: "item-1", reportId: "report-1", targetId: "target-1", status: "needs_review", reasons: ["target_changed"] }];
    const decoded = decodeOpinionWorkspace(value);
    expect(decoded.round.items[0]?.reproductionRefs?.[0]).toMatchObject({ executionStatus: "not_started", value: null, judgment: "failed_or_unknown", receiptId: "receipt-1" });
    expect(decoded.availableReproductions).toHaveLength(1);
    expect(decoded.reproductionStatuses?.[0]).toMatchObject({ itemId: "item-1", status: "needs_review" });
    value.reproductionStatuses = [{ itemId: "other-item", reportId: "report-1", targetId: "target-1", status: "current", reasons: [] }];
    expect(() => decodeOpinionWorkspace(value)).toThrow();
  });
  it("requires an inspectable logarithmic probability for an OLS underflow basis", () => {
    const ref = {
      schemaVersion: "1.0.0", reportId: "report-1", contractId: "contract-1", contractDigest: "a".repeat(64),
      targetId: "target-1", targetDigest: "b".repeat(64), comparisonDigest: "c".repeat(64),
      artifactId: "artifact-1", revisionId: "revision-1", receiptId: "receipt-1", candidateId: "candidate-2", reportDigest: "d".repeat(64),
      runId: "run-1", timing: "post_hoc", sourceRef: { sourceKind: "analysis-job", runId: "run-1", jobAttemptId: "job-1", executionIdentity: "e".repeat(64), output: { candidateId: "candidate-3", digest: "f".repeat(64), name: "statistics.json", bytes: 42 } }, executionStatus: "completed", metric: "p", reportedText: "p < 0.05",
      value: null, actual: null, rawActual: null, absoluteDifference: null, relativeDifference: null, unit: "dimensionless", precision: null, judgment: "scope_uncertain", comparisonReason: "conditions_or_paper_sample_unproven", undefinedReason: "probability_underflow", missing: [], rule: { kind: "unconfirmed" }, mappingSummary: "{}", scope: null,
      ols: { termId: "field:x", metric: "pTwoSided", modelId: "model-1", numericJudgment: "within_tolerance", conditions: { identity: "matched", model: "matched", variables: "matched", units: "matched", sample: "unproven", inference: "matched" }, valueStatus: "probability_underflow", log10Probability: -400 },
    };
    const value = structuredClone(workspace()) as unknown as Record<string, unknown>;
    const item = (value.round as { items: Record<string, unknown>[] }).items[0];
    if (!item) throw Error("missing test item");
    item.reproductionRefs = [ref]; value.availableReproductions = [ref];
    expect(decodeOpinionWorkspace(value).availableReproductions[0]?.ols?.log10Probability).toBe(-400);
    item.reproductionRefs = [{ ...ref, ols: { ...ref.ols, log10Probability: null } }];
    expect(() => decodeOpinionWorkspace(value)).toThrow("invalid_opinions_projection");
  });
  it("keeps the active adopted manuscript current when a newer saved draft is not adopted", () => {
    const manuscriptId = "rman_123456789ABCDEFGHJKMNPQRS";
    const material = (draftId: string) => ({
      candidateId: `candidate-${draftId}`,
      name: "研究稿件.md",
      mode: "text" as const,
      original: { digest: "a".repeat(64), bytes: 10 },
      parsed: { digest: "a".repeat(64), bytes: 10 },
      index: { digest: "b".repeat(64), bytes: 0 },
      parser: "utf8",
      availability: "parsed",
      gaps: [],
      encoding: "utf-8",
      offsetConvention: "utf-16-code-units-end-exclusive",
      privacyVersion: 1,
      manuscript: {
        kind: "manuscript_draft" as const,
        manuscriptId,
        draftId,
        draftVersion: draftId === "md_r6" ? 6 : 5,
        documentDigest: "c".repeat(64),
        markdownDigest: "a".repeat(64),
        sourceRefs: [],
        resultRefs: [],
      },
    });
    const catalog: MaterialListDto = {
      artifacts: [{
        id: "rart_123456789ABCDEFGHJKMNPQRS",
        title: "研究稿件",
        version: 6,
        activeRevisionId: "rrev_r6",
        revisions: [
          { id: "rrev_r5", content: { contentHash: "b".repeat(64) }, managedMaterial: material("md_r5") },
          { id: "rrev_r6", content: { contentHash: "a".repeat(64) }, managedMaterial: material("md_r6") },
        ],
      }],
      candidates: [],
    };
    const heads = activeStructuredManuscriptHeads(catalog);
    const head = heads.get(manuscriptId);
    expect(head).toEqual({ manuscriptId, draftId: "md_r6", artifactId: "rart_123456789ABCDEFGHJKMNPQRS", revisionId: "rrev_r6" });
    const adoptedRead = { manuscript: { manuscriptId, draftId: "md_r6" }, adoption: { artifactId: "rart_123456789ABCDEFGHJKMNPQRS", revisionId: "rrev_r6", receiptId: "receipt-r6" } };
    const newerUnadoptedRead = { manuscript: { manuscriptId, draftId: "md_candidate" }, adoption: null };
    expect(matchesFormalManuscriptRead(adoptedRead, head)).toBe(true);
    expect(matchesFormalManuscriptRead(newerUnadoptedRead, head)).toBe(false);
  });

  it("accepts only nonempty bounded UTF-16 ranges that do not split surrogate pairs", () => {
    expect(opinionTargetSelectionFromOffsets("a😀b", "1", "3")).toEqual({ start: 1, end: 3, quote: "😀" });
    expect(opinionTargetSelectionFromOffsets("a😀b", "2", "3")).toBeUndefined();
    expect(opinionTargetSelectionFromOffsets("a😀b", "1", "2")).toBeUndefined();
    expect(opinionTargetSelectionFromOffsets("a😀b", "1", "1")).toBeUndefined();
    expect(opinionTargetSelectionFromOffsets("a😀b", "3", "5")).toBeUndefined();
    expect(opinionTargetSelectionFromOffsets("a😀b", "1.5", "3")).toBeUndefined();
  });

  it("shows readable DOCX mapping and parser details while presenting one-based table coordinates", () => {
    expect(opinionDocxMappingStatusLabel("confirmed_candidate", false)).toBe("原文与结构匹配，待作者确认");
    expect(opinionDocxMappingStatusLabel("confirmed_candidate", true)).toContain("author confirmation");
    expect(externalDetailLabel("comment_identity_extension_uninterpreted", false)).toContain("保留在原文件中");
    expect(opinionDocxCellLocation({ row: 1, column: 2 }, false)).toBe("第 2 行，第 3 列（表头计入行号）");
    expect(opinionDocxCellLocation({ row: 1, column: 2 }, true)).toBe("Row 2, column 3 (the header is row 1)");
    expect(opinionStructuredFieldForBlock("table", "text")).toBe("tableCell");
    expect(opinionStructuredFieldForBlock("figure", "figureAuthorExplanation")).toBe("figureAuthorExplanation");
  });

  it("accepts complete DOCX comment text, quoted ranges and replies up to the per-field limit", () => {
    const value = structuredClone(workspace()) as unknown as Record<string, unknown>, round = value.round as Record<string, unknown>;
    const body = "c".repeat(1_048_577), origin = {
      kind: "docx_comment", snapshotCandidateId: "snapshot-candidate", snapshotId: "snapshot-1", commentId: "24",
      fileDigest: "f".repeat(64), parserVersion: "docx-comments-v1", externalQuote: body, locator: { part: "word/comments.xml", startOrder: 1 },
      sourceRange: { start: null, end: null, coordinateSpace: "anchored_node" },
      mapping: { status: "confirmed_candidate", field: null, reasonCodes: [] },
      externalState: { resolved: null, threaded: false, replies: [{ commentId: "25", text: body }], unsupportedParts: [] },
    };
    const comment = { id: "comment-docx-24", text: body, author: null, date: null, sourceStatus: "current", supersededBy: null, sourceRef: null, docxOrigin: origin, start: 0, end: body.length };
    round.comments = [comment];
    const item = (round.items as Record<string, unknown>[])[0];
    if (!item) throw Error("test_fixture_item_missing");
    item.commentId = comment.id;
    item.sourceSpan = { start: 0, end: 64, text: body.slice(0, 64) };
    const decoded = decodeOpinionWorkspace(value);
    expect(decoded.round.comments[0]?.text).toBe(body);
    expect(decoded.round.comments[0]?.origin?.externalState.replies[0]?.text).toBe(body);
  });

  it("rejects DOCX comment bodies, quotes and replies whose round aggregate exceeds eight MiB", () => {
    const value = structuredClone(workspace()) as unknown as Record<string, unknown>, round = value.round as Record<string, unknown>;
    const body = "c".repeat(1_500_000);
    const makeComment = (id: string) => ({
      id, text: body, author: null, date: null, sourceStatus: "current", supersededBy: null, sourceRef: null, start: 0, end: body.length,
      docxOrigin: { kind: "docx_comment", snapshotCandidateId: "snapshot-candidate", snapshotId: "snapshot-1", commentId: id,
        fileDigest: "f".repeat(64), parserVersion: "docx-comments-v1", externalQuote: body, locator: "word/comments.xml",
        sourceRange: { start: null, end: null, coordinateSpace: "document_visible_text" }, mapping: { status: "confirmed_candidate", field: null, reasonCodes: [] },
        externalState: { resolved: null, threaded: false, replies: [{ commentId: `reply-${id}`, text: body }], unsupportedParts: [] } },
    });
    const first = makeComment("comment-docx-24"), second = makeComment("comment-docx-45");
    round.comments = [first, second];
    const item = (round.items as Record<string, unknown>[])[0];
    if (!item) throw Error("test_fixture_item_missing");
    item.commentId = first.id;
    item.sourceSpan = { start: 0, end: 64, text: body.slice(0, 64) };
    expect(() => decodeOpinionWorkspace(value)).toThrow("invalid_opinions_projection");
  });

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
    invalidRecovery.pendingRevisionLinks = [{ artifactId: "manuscript-1", revisionId: "revision-2", receiptId: "receipt-1", itemIds: ["item-1"], title: "Updated manuscript", reason: "revision_committed_link_repair_required" }];
    const invalidLink = invalidRecovery.pendingRevisionLinks[0];
    if (!invalidLink) throw Error("test_fixture_revision_link_missing");
    Object.assign(invalidLink, { reason: "candidate_is_not_receipt" });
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

  it("preserves historical reply-basis scopes but rejects a missing reviewed item", () => {
    const value = structuredClone(workspace()) as unknown as Record<string, unknown>;
    const round = value.round as Record<string, unknown>;
    const responses = round.responses as Record<string, unknown>[];
    const response = responses[0];
    if (!response) throw Error("test_fixture_response_missing");
    const items = round.items as Record<string, unknown>[];
    const originalItem = items[0];
    if (!originalItem) throw Error("test_fixture_item_missing");
    items.push({ ...originalItem, id: "item-2" });
    response.basisReview = {
      id: "opn_basis_review_123",
      itemIds: ["item-2"],
      basisDigest: "f".repeat(64),
      reason: "I reviewed the current reply basis.",
    };
    expect(decodeOpinionWorkspace(value).round.responses[0]?.basisReview?.itemIds).toEqual(["item-2"]);

    const wrongScope = structuredClone(value);
    const wrongResponse = ((wrongScope.round as Record<string, unknown>).responses as Record<string, unknown>[])[0];
    if (!wrongResponse?.basisReview) throw Error("test_fixture_basis_review_missing");
    (wrongResponse.basisReview as Record<string, unknown>).itemIds = ["missing-item"];
    expect(() => decodeOpinionWorkspace(wrongScope)).toThrow("invalid_opinions_projection");
  });

  it("sends only the five fields accepted by committed revision recovery", () => {
    const input = buildOpinionRevisionRecoveryInput({
      candidateId: "candidate-1",
      opinionDraftId: "draft-1",
      link: { artifactId: "artifact-1", revisionId: "revision-2", receiptId: "receipt-1" },
    });
    expect(input).toEqual({ candidateId: "candidate-1", opinionDraftId: "draft-1", artifactId: "artifact-1", revisionId: "revision-2", receiptId: "receipt-1" });
    expect(Object.keys(input).sort()).toEqual(["artifactId", "candidateId", "opinionDraftId", "receiptId", "revisionId"]);
  });

  it("builds an explicit reply-basis review request without claiming scientific verification", () => {
    const input = buildOpinionResponseBasisReviewInput({
      candidateId: "candidate-1",
      draftId: "draft-2",
      responseId: "response-1",
      reason: " I checked the current opinion disposition and adopted manuscript receipt. ",
      requestId: "request-1",
    });
    expect(input).toEqual({
      candidateId: "candidate-1",
      draftId: "draft-2",
      responseId: "response-1",
      requestId: "request-1",
      reason: "I checked the current opinion disposition and adopted manuscript receipt.",
    });
    expect(() => buildOpinionResponseBasisReviewInput({ candidateId: "candidate-1", draftId: "draft-2", responseId: "response-1", reason: "  ", requestId: "request-1" })).toThrow("invalid_opinion_response_basis_review");
  });

  it("decodes structured manuscript identity and rejects a target bound to another accepted draft", () => {
    const snapshot = workspace();
    const binding = { manuscriptId: "rman_123456789ABCDEFGHJKMNPQRS", draftId: "mdraft_123456789ABCDEFGHJKMNPQRS", artifactId: snapshot.round.manuscript.artifactId, revisionId: snapshot.round.manuscript.revisionId, receiptId: "rrcp_123456789ABCDEFGHJKMNPQRS" };
    snapshot.round.manuscript.structured = { ...binding, documentDigest: "f".repeat(64) };
    const item = snapshot.round.items[0];
    if (!item) throw Error("test_fixture_item_missing");
    item.target = { status: "confirmed", artifactId: binding.artifactId, revisionId: binding.revisionId, start: 0, end: 1, quote: "A", structured: { ...binding, sectionId: "section-methods", blockId: "block-method", field: "tableCell", cell: { row: 0, column: 1 }, blockDigest: "a".repeat(64) } };
    expect(decodeOpinionWorkspace(snapshot).round.items[0]?.target.structured?.cell).toEqual({ row: 0, column: 1 });
    const wrongDraft = workspace();
    wrongDraft.round.manuscript.structured = { ...binding, documentDigest: "f".repeat(64) };
    const wrongDraftItem = wrongDraft.round.items[0];
    if (!wrongDraftItem) throw Error("test_fixture_item_missing");
    wrongDraftItem.target = {
      status: "confirmed", artifactId: binding.artifactId, revisionId: binding.revisionId, start: 0, end: 1, quote: "A",
      structured: { ...binding, draftId: "other-draft", sectionId: "section-methods", blockId: "block-method", field: "tableCell" as const, cell: { row: 0, column: 1 }, blockDigest: "a".repeat(64) },
    };
    expect(() => decodeOpinionWorkspace(wrongDraft)).toThrow();
  });

  it("normalizes the server round manuscript binding onto its outer adopted artifact revision", () => {
    const snapshot = workspace();
    const serverManuscript = snapshot.round.manuscript as Record<string, unknown>;
    serverManuscript.structured = {
      manuscriptId: "rman_123456789ABCDEFGHJKMNPQRS",
      draftId: "mdraft_123456789ABCDEFGHJKMNPQRS",
      receiptId: "rrcp_123456789ABCDEFGHJKMNPQRS",
      documentDigest: "f".repeat(64),
    };

    const decoded = decodeOpinionWorkspace(snapshot);

    expect(decoded.round.manuscript.structured).toEqual({
      manuscriptId: "rman_123456789ABCDEFGHJKMNPQRS",
      draftId: "mdraft_123456789ABCDEFGHJKMNPQRS",
      artifactId: snapshot.round.manuscript.artifactId,
      revisionId: snapshot.round.manuscript.revisionId,
      receiptId: "rrcp_123456789ABCDEFGHJKMNPQRS",
      documentDigest: "f".repeat(64),
    });

    const mismatched = workspace();
    const mismatchedManuscript = mismatched.round.manuscript as Record<string, unknown>;
    mismatchedManuscript.structured = {
      manuscriptId: "rman_123456789ABCDEFGHJKMNPQRS",
      draftId: "mdraft_123456789ABCDEFGHJKMNPQRS",
      artifactId: "wrong-artifact",
      revisionId: snapshot.round.manuscript.revisionId,
      receiptId: "rrcp_123456789ABCDEFGHJKMNPQRS",
      documentDigest: "f".repeat(64),
    };
    expect(() => decodeOpinionWorkspace(mismatched)).toThrow();
  });

  it("keeps added structured edits on the exact adopted version explicitly confirmed for their issue", () => {
    const original = { manuscriptId: "rman_123456789ABCDEFGHJKMNPQRS", draftId: "mdraft_original", artifactId: "artifact-1", revisionId: "revision-1", receiptId: "receipt-1" };
    const reanchored = { ...original, draftId: "mdraft_current", revisionId: "revision-2", receiptId: "receipt-2" };

    expect(sameOpinionManuscriptBinding(original, reanchored)).toBe(false);
    expect(sameOpinionManuscriptBinding(reanchored, { ...reanchored })).toBe(true);
    expect(sameOpinionManuscriptBinding(reanchored, { ...reanchored, receiptId: "other-receipt" })).toBe(false);
  });

  it("keeps a source-forgotten round visible but marked unavailable without blocking other rounds", () => {
    const values = decodeOpinionRoundList([
      { candidateId: "candidate-available", title: "Available round", manuscript: { artifactId: "artifact-1", revisionId: "revision-1" }, version: 1, draftId: "draft-1" },
      { candidateId: "candidate-unavailable", title: "Unavailable round", manuscript: { artifactId: "artifact-2", revisionId: "revision-2" }, version: 2, draftId: null, status: "unavailable", unavailableReason: "bound_source_forgotten" },
    ]);
    expect(values.map((row) => row.status)).toEqual(["available", "unavailable"]);
    expect(values[1]?.unavailableReason).toBe("bound_source_forgotten");
    expect(() => decodeOpinionRoundList([{ ...values[1], unavailableReason: "unknown" }])).toThrow();
  });

  it("validates complete Word comment provenance while retaining its external quote and thread", () => {
    const snapshot = workspace(), comment = snapshot.round.comments[0];
    if (!comment) throw Error("test_fixture_comment_missing");
    comment.sourceRef = null;
    comment.text = "Please clarify the wording.";
    comment.start = 0;
    comment.end = comment.text.length;
    const item = snapshot.round.items[0];
    if (!item) throw Error("test_fixture_item_missing");
    item.sourceSpan = { start: 0, end: comment.text.length, text: comment.text };
    const wireComment = comment as unknown as Record<string, unknown>;
    wireComment.docxOrigin = {
      kind: "docx_comment", snapshotCandidateId: "candidate-docx", snapshotId: "snapshot-1", commentId: "2", fileDigest: "a".repeat(64), parserVersion: "1.0.0", externalQuote: "the original wording", locator: { part: "word/document.xml", order: 14, table: { row: 2, cell: 1 } }, sourceRange: { start: 12, end: 32, coordinateSpace: "anchored_node", bookmark: "sestina-sec-intro" },
      mapping: { status: "confirmed_candidate", sectionId: "section-intro", blockId: "block-intro", field: "text", start: 3, end: 15, quote: "the wording", reasonCodes: [] },
      reportedAuthor: { author: "Reviewer" }, reportedDate: "2026-10-24T12:00:00Z", externalState: { resolved: false, threaded: true, replies: [{ commentId: "3", parentCommentId: "2", text: "Please also check the scope." }], unsupportedParts: [] },
    };
    delete wireComment.origin;
    const decoded = decodeOpinionWorkspace(snapshot).round.comments[0];
    expect(decoded?.sourceRef).toBeNull();
    expect(decoded?.origin?.externalQuote).toBe("the original wording");
    expect(decoded?.origin?.locator).toEqual({ part: "word/document.xml", order: 14, table: { row: 2, cell: 1 } });
    expect(decoded?.origin?.externalState.replies[0]?.parentCommentId).toBe("2");
    const lostSource = workspace();
    const lostSourceComment = lostSource.round.comments[0];
    if (!lostSourceComment) throw Error("test_fixture_comment_missing");
    lostSourceComment.sourceRef = null;
    expect(() => decodeOpinionWorkspace(lostSource)).toThrow();
  });

  it("binds a selected DOCX comment preview to the frozen file and exact local manuscript receipt", () => {
    const preview = decodeOpinionDocxImportPreview({
      candidateId: "candidate-docx", previewHash: "a".repeat(64), snapshotId: "snapshot-1", fileDigest: "b".repeat(64), parserVersion: "docx-comments/1",
      manuscript: { manuscriptId: "manuscript-1", draftId: "draft-1", artifactId: "artifact-1", revisionId: "revision-1", receiptId: "receipt-1" },
      comments: [{
        commentId: "7", text: "Please clarify the estimate.", externalQuote: "the estimate", locator: { part: "word/document.xml", order: 22, range: { start: 40, end: 52 } },
        sourceRange: { start: 10, end: 23, coordinateSpace: "anchored_node" },
        mapping: { status: "confirmed_candidate", sectionId: "section-results", blockId: "block-result", field: "text", start: 5, end: 18, quote: "the estimate", reasonCodes: [] },
        externalState: { resolved: null, threaded: false, replies: [], unsupportedParts: [] },
      }],
    });
    expect(preview.comments[0]?.text).toBe("Please clarify the estimate.");
    expect(preview.comments[0]?.locator).toEqual({ part: "word/document.xml", order: 22, range: { start: 40, end: 52 } });
    expect(buildOpinionDocxImportInput(preview.candidateId, preview.previewHash, ["7"])).toEqual({ candidateId: "candidate-docx", previewHash: "a".repeat(64), commentIds: ["7"] });
    expect(() => buildOpinionDocxImportInput(preview.candidateId, preview.previewHash, ["7", "7"])).toThrow();
  });

  it("retains complete DOCX comment fields above one MiB within the supported field and round limits", () => {
    const long = "x".repeat(1_048_577);
    const preview = decodeOpinionDocxImportPreview({
      candidateId: "candidate-docx", previewHash: "a".repeat(64), snapshotId: "snapshot-1", fileDigest: "b".repeat(64), parserVersion: "docx-comments/1",
      manuscript: { manuscriptId: "manuscript-1", draftId: "draft-1", artifactId: "artifact-1", revisionId: "revision-1", receiptId: "receipt-1" },
      comments: [{ commentId: "7", text: long, externalQuote: long, locator: "word/comments.xml", sourceRange: { start: null, end: null, coordinateSpace: "anchored_node" },
        mapping: { status: "confirmed_candidate", field: null, reasonCodes: [] }, externalState: { resolved: null, threaded: false, replies: [{ commentId: "8", text: long }], unsupportedParts: [] } }],
    });
    expect(preview.comments[0]?.text).toBe(long);
    expect(preview.comments[0]?.externalState.replies[0]?.text).toBe(long);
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
      sourceStatus: "current" as const,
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
    const previousTarget = { status: "confirmed" as const, artifactId: sourceRef.artifactId, revisionId: sourceRef.revisionId, fragmentId: "old-paragraph", start: 0, end: 12, quote: "Old passage" };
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
    const laterTargetItem = laterTargetChange.round.items[0];
    if (!laterTargetItem) throw Error("test_fixture_item_missing");
    Object.assign(laterTargetItem, { target: { status: "needs_confirmation" }, changes: adoptedChanges });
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

  it("keeps separately authored edits and explicit multi-opinion links in the saved revision request", () => {
    const added = {
      id: "opn_edit_0123456789abcdef",
      itemIds: ["item-1", "item-2"],
      selected: true,
      replacement: "3.6",
      original: "3.5",
      start: 0,
      end: 3,
      reason: "Author-approved unit clarification.",
      structured: {
        manuscriptId: "rman_123456789ABCDEFGHJKMNPQRS",
        draftId: "mdraft_123456789ABCDEFGHJKMNPQRS",
        artifactId: sourceRef.artifactId,
        revisionId: sourceRef.revisionId,
        receiptId: "rrcp_123456789ABCDEFGHJKMNPQRS",
        sectionId: "section-results",
        blockId: "block-table",
        field: "tableCell" as const,
        cell: { row: 2, column: 1 },
      },
    };
    const body = buildOpinionRevisionSaveInput("candidate-1", "opinion-draft-1", "revision-draft-1", [{
      id: "edit-1", itemIds: ["item-1"], selected: true, replacement: "clearer wording", original: "old wording", start: 0, end: 12, reason: "Clarify one phrase.",
    }], {}, [added]);

    expect(body.itemIds).toEqual(["item-1", "item-2"]);
    expect(body.edits).toHaveLength(2);
    expect(body.edits[1]).toEqual(added);
    expect(body.edits[1]?.structured).not.toHaveProperty("blockDigest");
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

  it("builds structured reanchor requests without a material fragment or client-computed block digest", () => {
    const body = buildOpinionTargetReanchorInput("candidate-1", "draft-1", "item-1", {
      artifactId: "artifact-1", revisionId: "revision-2", start: 2, end: 9, quote: "new text",
      structured: { manuscriptId: "manuscript-1", draftId: "manuscript-draft-2", artifactId: "artifact-1", revisionId: "revision-2", receiptId: "receipt-2", sectionId: "section-methods", blockId: "block-table", field: "tableCell", cell: { row: 1, column: 2 } },
    }, "Reviewed the newly adopted table cell.");
    expect(body.target).toEqual({
      artifactId: "artifact-1", revisionId: "revision-2", start: 2, end: 9, quote: "new text",
      structured: { manuscriptId: "manuscript-1", draftId: "manuscript-draft-2", artifactId: "artifact-1", revisionId: "revision-2", receiptId: "receipt-2", sectionId: "section-methods", blockId: "block-table", field: "tableCell", cell: { row: 1, column: 2 } },
    });
  });

  it("retains the original round baseline when a structured target is explicitly reanchored to a later receipt", () => {
    const snapshot = workspace();
    const original = { manuscriptId: "rman_123456789ABCDEFGHJKMNPQRS", draftId: "mdraft_123456789ABCDEFGHJKMNPQRS", artifactId: sourceRef.artifactId, revisionId: sourceRef.revisionId, receiptId: "rrcp_123456789ABCDEFGHJKMNPQRS" };
    snapshot.round.manuscript.structured = { ...original, documentDigest: "f".repeat(64) };
    const item = snapshot.round.items[0];
    if (!item) throw Error("test_fixture_item_missing");
    const priorChange = { id: "change-1", itemIds: [item.id], artifactId: original.artifactId, baseRevisionId: original.revisionId, newRevisionId: "rrev_current", receiptId: "receipt-current", editIds: ["edit-1"], afterRefs: [], structuredTargets: [{ editId: "edit-1", itemIds: [item.id], manuscriptId: original.manuscriptId, sectionId: "section-methods", blockId: "block-methods", field: "tableCell", cell: { row: 1, column: 2 }, start: 0, end: 3, afterStart: 0, afterEnd: 3, before: "old", after: "new", baseBlockDigest: "b".repeat(64), afterBlockDigest: "c".repeat(64) }] };
    const currentTarget = {
      status: "confirmed" as const, artifactId: original.artifactId, revisionId: "rrev_current", start: 0, end: 7, quote: "updated",
      structured: { ...original, draftId: "mdraft_current", revisionId: "rrev_current", receiptId: "receipt-current", sectionId: "section-methods", blockId: "block-methods", field: "tableCell" as const, cell: { row: 1, column: 2 }, blockDigest: "a".repeat(64) },
    };
    item.target = currentTarget;
    Object.assign(item, { changes: [priorChange] });
    Object.assign(snapshot.round, { targetReviews: [{ id: "target-review-current", itemId: item.id, previousTarget: { status: "confirmed", artifactId: original.artifactId, revisionId: original.revisionId, start: 0, end: 3, quote: "old", structured: { ...original, sectionId: "section-methods", blockId: "block-methods", field: "tableCell", cell: { row: 1, column: 2 } } }, newTarget: currentTarget, reviewedChangeIds: ["change-1"], reason: "Reviewed the current adopted table cell." }] });
    const decoded = decodeOpinionWorkspace(snapshot);
    expect(decoded.round.manuscript.structured?.draftId).toBe(original.draftId);
    expect(decoded.round.items[0]?.target.structured?.draftId).toBe("mdraft_current");
    expect(decoded.round.items[0]?.changes[0]?.structuredTargets?.[0]?.after).toBe("new");
  });

  it("decodes structured target conflicts with a full block-sized current value", () => {
    const current = "x".repeat(20_000);
    const decoded = decodeOpinionRevisionPreview({
      candidateId: "candidate-1", draftId: "revision-draft-1", previewHash: "c".repeat(64), before: "before", after: "after", conflict: true,
      artifactId: "artifact-1", revisionId: "revision-1", currentRevisionId: "revision-2", selectedCount: 1,
      edits: [{ id: "edit-1", itemIds: ["item-1"], selected: true, replacement: "new", original: "old", start: 0, end: 3, reason: "Clarify." }],
      structuredPreview: {
        manuscriptId: "manuscript-1", baseDraftId: "draft-1", currentDraftId: "draft-2", baseReceiptId: "receipt-1", currentReceiptId: "receipt-2",
        document: {
          format: "sestina-manuscript-draft", schemaVersion: "1.0.0", projectId: "project-1", manuscriptId: "manuscript-1", draftId: "draft-2", parentDraftId: "draft-1", title: "Study", language: "en",
          selection: { briefVersionId: null, design: null, literature: null, results: null, reproductionReportId: null, revisionEvidence: [] },
          sections: [], references: [], terminology: [], version: 2, previousDraftId: "draft-1",
        },
        conflicts: [{ editId: "edit-1", base: "old", current, proposed: "new", status: "conflict", sectionId: "section-1", blockId: "block-1", field: "text" }],
      },
    });
    expect(decoded.structuredPreview?.conflicts[0]?.current).toBe(current);
  });

  it("accepts a saved manuscript draft only when it is bound to its structured revision preview", () => {
    const document = {
      format: "sestina-manuscript-draft", schemaVersion: "1.0.0", projectId: "project-1", manuscriptId: "manuscript-1", draftId: "current-draft", parentDraftId: "base-draft", title: "Study", language: "en",
      selection: { briefVersionId: null, design: null, literature: null, results: null, reproductionReportId: null, revisionEvidence: [] },
      sections: [], references: [], terminology: [], version: 2, previousDraftId: "base-draft",
    };
    const preview = {
      candidateId: "candidate-1", draftId: "revision-draft-1", previewHash: "a".repeat(64), before: "before", after: "after", conflict: false,
      artifactId: "artifact-1", revisionId: "revision-1", currentRevisionId: "revision-1", selectedCount: 1, edits: [],
      structuredPreview: {
        manuscriptId: "manuscript-1", baseDraftId: "base-draft", currentDraftId: "current-draft", baseReceiptId: "receipt-1", currentReceiptId: "receipt-1",
        document, conflicts: [],
      },
      manuscriptDraft: { manuscriptId: "manuscript-1", draftId: "saved-draft", previewHash: "b".repeat(64) },
    };
    const decoded = decodeOpinionRevisionPreview(preview);
    expect(decoded.manuscriptDraft?.draftId).toBe("saved-draft");

    const withoutStructuredPreview = structuredClone(preview) as Record<string, unknown>;
    delete withoutStructuredPreview.structuredPreview;
    expect(() => decodeOpinionRevisionPreview(withoutStructuredPreview)).toThrow();

    const wrongManuscript = structuredClone(preview) as unknown as Record<string, unknown>;
    wrongManuscript.manuscriptDraft = { manuscriptId: "another-manuscript", draftId: "saved-draft", previewHash: "b".repeat(64) };
    expect(() => decodeOpinionRevisionPreview(wrongManuscript)).toThrow();
  });

  it("decodes the current server adoption projection used when reopening a saved opinion draft", () => {
    const response = workspace();
    const adoption = {
      artifactId: "artifact-results",
      revisionId: "revision-results-2",
      baseRevisionId: "revision-results-1",
      receiptId: "receipt-results-2",
      kind: "results" as const,
      active: true,
      fragments: [{ sourceRef: { ...sourceRef, artifactId: "artifact-results", revisionId: "revision-results-2" }, excerpt: "# Results\n", truncated: false }],
      afterRefs: [{ ...sourceRef, artifactId: "artifact-results", revisionId: "revision-results-2" }],
      sourceRefs: [{ ...sourceRef, artifactId: "artifact-results", revisionId: "revision-results-2" }],
      resultRefs: [],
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
