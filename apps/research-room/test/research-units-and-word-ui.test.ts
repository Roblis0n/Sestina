import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { decodeRevisionDeliverySelection } from "../client/src/api/revision-delivery-dto.js";
import { AnalysisTableJoinObservations } from "../client/src/components/product/AnalysisTableJoinObservations.js";
import type { AnalysisTableJoinComparisonSideDto } from "../client/src/api/analysis-table-join-dto.js";
import { decodeManuscriptCollationWorkspace } from "../client/src/api/manuscript-collation-dto.js";
import { RevisionDeliveryHistory } from "../client/src/components/product/RevisionDeliveryHistory.js";
import type { RevisionDeliveryHistoryDto, RevisionWorkspaceItemDto } from "../client/src/api/revision-delivery-workspace-dto.js";
import { OpinionIssueReplies } from "../client/src/components/product/OpinionIssueReplies.js";
import { decodeOpinionManuscriptChoices, decodeOpinionWordFollowUpIndex, type OpinionResponseDto, type OpinionWorkspaceDto } from "../client/src/api/opinions-dto.js";
import { decodeAnalysisUnitsView } from "../client/src/api/analysis-units-dto.js";

const rev = (revisionId: string) => ({ artifactId: "artifact", revisionId, receiptId: "receipt" });
const document = { name: "Delivery", description: "", title: "Replies", preface: "", groupBy: "none",
  includeLocation: true, includeEvidence: true, includeAttachments: true, docx: true, pdf: true };
const entries = ["reply-old", "reply-new"].map(reply => ({ replies: rev(reply), matrix: rev(`matrix-${reply}`), reportIds: [] }));
const threads = [{ itemId: "item-old", replyRevisionId: "reply-old", sourceCandidateId: "sent-docx",
  indexCandidateId: "sent-index", indexDigest: "a".repeat(64), historyId: "sent-history" },
{ itemId: "item-new", replyRevisionId: "reply-new" }];

describe("research units and manuscript Word delivery", () => {
  it("keeps exact adopted manuscript versions and rejects duplicate catalog heads", () => {
    const original = { ...rev("earlier"), manuscriptId: "manuscript", draftId: "earlier-draft", title: "Study", version: 7, current: false };
    const current = { ...rev("later"), manuscriptId: "manuscript", draftId: "later-draft", title: "Study", version: 9, current: true };
    expect(decodeOpinionManuscriptChoices({ versions: [original, current] })).toEqual({ versions: [original, current] });
    expect(() => decodeOpinionManuscriptChoices({ versions: [{ ...original, current: true }, current] })).toThrow("invalid_opinions_projection");
  });

  it("lets the author start a reply for an already saved opinion with no draft, once per item", () => {
    const render = (responses: OpinionResponseDto[]) => {
      const workspace = { draftId: "draft", roundCandidateId: "round", round: { manuscript: {}, responses,
        items: [{ id: "opinion" }] } } as unknown as OpinionWorkspaceDto;
      const doNothing = () => undefined;
      return renderToStaticMarkup(createElement(OpinionIssueReplies, {
        replies: [], allReplies: [], workspace, itemId: "opinion", projectId: "project", en: false, busy: false, readOnly: false,
        run: (work: () => Promise<void> | void) => Promise.resolve().then(work),
        onPrepare: () => Promise.resolve(), onReviewBasis: () => Promise.resolve(), onStart: doNothing,
      }));
    };
    expect(render([])).toContain("为此项撰写回复");
    expect(render([{ id: "response", itemIds: ["opinion"], text: "", selected: false,
      status: "draft", staleReasons: [], claimBindings: [], unverifiedClaims: [] }])).not.toContain("为此项撰写回复");
  });

  it("recovers each Word discussion and its own source when the delivery draft is reopened", () => {
    const selection = decodeRevisionDeliverySelection({ document, entries, wordReplies: { mode: "selected_manuscript", author: "Author", threads } });
    expect(selection.wordReplies).toEqual({ mode: "selected_manuscript", author: "Author", threads });
  });

  it("fails closed when a thread refers to a formal reply outside the delivery", () => {
    expect(() => decodeRevisionDeliverySelection({ document, entries, wordReplies: { mode: "selected_manuscript", author: "Author",
      threads: [{ ...threads[0], replyRevisionId: "other-reply" }] } })).toThrow("invalid_revision_delivery");
  });

  it("keeps source-specific relocation confirmations when restoring a discussion, and rejects a confirmation without a source digest", () => {
    const relocation = { itemId: "item-old", sourceRevisionId: "old", targetRevisionId: "new", blockId: "block", start: 2, end: 4,
      quote: "甲组", confirmed: true };
    const selection = (sourceDigest?: string) => decodeRevisionDeliverySelection({ document, entries,
      wordReplies: { mode: "selected_manuscript", author: "Author", threads: [{ ...threads[0],
        relocations: [{ ...relocation, ...(sourceDigest ? { sourceDigest } : {}) }] }, threads[1]] } });
    expect(() => selection()).toThrow("invalid_revision_delivery");
    expect(selection("b".repeat(64)).wordReplies).toMatchObject({ threads: [{ relocations: [{ sourceDigest: "b".repeat(64) }] }, {}] });
  });

  it("offers a new collaborator return at each root in a combined delivery without cached ready item IDs", () => {
    const revisionDelivery = decodeRevisionDeliverySelection({ document, entries, wordReplies: { mode: "selected_manuscript", author: "Author", threads } });
    const adoptedAt = "2026-12-13T00:00:00Z";
    const history: RevisionDeliveryHistoryDto[] = [{ historyId: "delivery", createdAt: adoptedAt, selection: {
      ...rev("manuscript-version"), manuscriptId: "manuscript", draftId: "draft", attachments: [], revisionDelivery,
    }, files: ["所选稿件（含原批注）.docx", "返修来源与版本索引.json"].map(path => ({ path, digest: "a".repeat(64), bytes: 10 })),
    archivePath: "delivery.zip", archiveDigest: "a".repeat(64), archiveBytes: 50, source: "export", issues: [] }];
    const sourceItem = (itemId: string, title: string, replyRevisionId: string): RevisionWorkspaceItemDto => {
      const disposition = { kind: "explain", reason: "Explanation" };
      return { roundCandidateId: `candidate-${itemId}`, roundId: `round-${itemId}`, draftId: "draft", roundTitle: title,
        source: "Collaborator", manuscriptRevisionId: "manuscript-version", itemId, original: title, summary: title, disposition,
        workStatus: "candidate_ready", followUpStatus: "open", word: true, parentItemId: null, pendingReviewIds: [],
        draftResponses: [], unavailable: [], replies: [{ ...rev(replyRevisionId), matrix: rev(`matrix-${replyRevisionId}`),
          roundCandidateId: `candidate-${itemId}`, roundId: `round-${itemId}`, draftCandidateId: "draft", itemIds: [itemId], active: true,
          contentDigest: "b".repeat(64), overallObservationClaims: [], adoptedAt,
          replyText: "Adopted response", original: title, disposition, responses: [] }] };
    };
    const doNothing = () => undefined;
    const html = renderToStaticMarkup(createElement(RevisionDeliveryHistory, { history, versions: [], items: [
      sourceItem("item-old", "Historical discussion", "reply-old"), sourceItem("item-new", "Denominator discussion", "reply-new"),
    ], current: "delivery", onSelect: doNothing, onArchive: doNothing, onClear: doNothing, onRestore: doNothing,
    onNavigate: doNothing, busy: false, readOnly: false, en: true }));
    expect(html).toContain("Word item for collaborator return");
    expect(html).toMatch(/<option[^>]+>Denominator discussion<\/option>/u);
    expect(html).toMatch(/<option[^>]+>Historical discussion<\/option>/u);
  });

  it("reads a combined Word discussion index for the sent manuscript from an earlier opinion", () => {
    const original = { ...rev("earlier"), manuscriptId: "manuscript", draftId: "earlier-draft" };
    const latest = { ...rev("later"), manuscriptId: "manuscript", draftId: "later-draft" };
    const transfer = { targetRevisionId: latest.revisionId, manuscript: latest, path: "所选稿件（含原批注）.docx", items: threads };
    const index = { format: "sestina-revision-delivery", schemaVersion: "2.1.0", manuscript: latest, wordThreadTransfer: transfer };
    expect(decodeOpinionWordFollowUpIndex(index, original).manuscript).toEqual(latest);
    expect(() => decodeOpinionWordFollowUpIndex({ ...index, wordThreadTransfer: { ...transfer, targetRevisionId: original.revisionId } }, original)).toThrow();
  });

  it("retains the frozen identity and three source texts for an independent return discussion", () => {
    const comment = { author: "Collaborator", text: "Which denominator is used?", selection: "Group A", status: "new",
      paragraphId: "2DDA6A8E", durableId: "58B9239F", rootParagraphId: "2DDA6A8E", rootDurableId: "58B9239F", rootCommentId: "5", kind: "root",
      currentText: "Group A includes two observations from one site.",
      anchor: { sectionId: "results", blockId: "block", nodeId: "node", bookmark: "researchResults", start: 0, end: 7,
        visibleText: "Group A includes two records.", sentText: "Group A has two records.", hasRevisions: true } };
    const workspace = { manuscriptId: "manuscript", historyId: "history", version: 1, baseRevisionId: "base", targetRevisionId: "target",
      localDraftId: "draft", latestDraftId: "draft", returnIds: ["return"], choices: [], locations: [], edits: [], complete: false, stale: false,
      returns: [{ returnId: "return", label: "Collaborator", name: "Return.docx", digest: "a".repeat(64), importedAt: "2026-12-13T00:00:00Z",
        candidateId: "candidate", sentPath: "Sent.docx", authors: ["Collaborator"], issues: [], changes: [], comments: [comment] }] };
    expect(decodeManuscriptCollationWorkspace(workspace, "manuscript", "history").returns[0]?.comments).toEqual([comment]);
  });

  it("offers the units inspection in the existing run observation view for both languages", () => {
    const comparisonSide = (runId: string, runNumber: number): AnalysisTableJoinComparisonSideDto => ({
      runId, runNumber,
      output: { artifactId: "prepared", revisionId: "output", name: "Prepared", newerRevisionId: null },
      observation: { artifactId: "observations", revisionId: "source", name: "Observations", newerRevisionId: null },
      reference: { artifactId: "groups", revisionId: "reference", version: runNumber, name: "Groups" },
      sourceRef: { sourceKind: "analysis-job", runId, jobAttemptId: "attempt", executionIdentity: "exec",
        output: { candidateId: "candidate", name: "Results", digest: "d".repeat(64), bytes: 100 } },
    });
    const comparison = { old: comparisonSide("old", 1), next: comparisonSide("next", 2), differences: [], rows: [] };
    const view = (en: boolean) => renderToStaticMarkup(createElement(AnalysisTableJoinObservations,
      { projectId: "project", en, comparison, group: { kind: "overall", group: null } }));
    expect(view(false)).toContain("核对统计口径");
    expect(view(true)).toContain("Inspect analysis units");
  });

  it("retains the whole-scope denominator when viewing one subject's single-record page", () => {
    const scope = {
      sourceRef: { sourceKind: "analysis-job", runId: "run", jobAttemptId: "attempt", executionIdentity: "exec",
        output: { candidateId: "candidate", name: "statistics.json", digest: "a".repeat(64), bytes: 100 } },
      group: { kind: "overall", group: null },
      method: { schemaVersion: "1.0.0", id: "descriptive-statistics", version: "2.0.0", missing: "exclude_value_keep_record", duplicates: "keep_all", seed: 0,
        variables: { subject: "site", group: null, value: "y" }, preparation: { version: "1.0.0", numericConversion: "strict_decimal",
          dictionary: { valueMeaning: null, unit: null, observationUnit: "record", sampleUnit: "site" }, missingMarkers: {} } },
      inputName: "Data", observation: null, reference: null, subjectField: "site", subjectOrigin: "prepared", subjectChoices: [],
      inputRows: 5, scopeRows: 5, effectiveRows: 5, excludedDuplicates: 0, missingValues: 0, missingGroups: null, unmatchedRows: null,
      missingSubjects: 0, knownSubjects: 4, distinctSubjects: 4, recordMean: 34.8, blockedReason: null, preparedDigest: "b".repeat(64),
      confirmationDigest: "c".repeat(64), offset: 1, subjectOffset: 0, limit: 1, rowTotal: 2,
      rows: [{ sourceRecord: 2, referenceRecord: null, subject: "A", group: null, value: 14, status: "included", duplicateOf: null }],
      subjects: [{ subject: "A", effectiveRows: 2, mean: 12 }],
      supplement: { candidateId: "supplement", digest: "d".repeat(64), createdAt: "2026-12-13T00:00:00Z", subjectMean: 40.5, difference: 40.5 - 34.8 },
    };
    expect(decodeAnalysisUnitsView(scope)).toMatchObject({ effectiveRows: 5, distinctSubjects: 4, recordMean: 34.8, rowTotal: 2,
      subjects: [{ effectiveRows: 2, mean: 12 }], supplement: { subjectMean: 40.5 } });
    expect(() => decodeAnalysisUnitsView({ ...scope, distinctSubjects: 1 })).toThrow("invalid_analysis_units_projection");
  });
});
