import { expect, it } from "vitest";
import { decodeRevisionDeliveryPreview, decodeRevisionDeliverySelection } from "../../apps/research-room/client/src/api/revision-delivery-dto.js";
import { decodeManuscriptHandoffPreview } from "../../apps/research-room/client/src/api/manuscript-dto.js";
import { revisionOptions } from "../../packages/core/src/kernel-revision-selection.js";

it("reads the exact chosen sentence attachment even when its quotation starts mid-reply", () => {
  const digest = "a".repeat(64);
  const itemId = "comment", responseId = "reply-paragraph", associationId = "statistics-basis";
  const adopted = { receiptId: "receipt", artifactId: "adopted", revisionId: "version" };
  const binding = { id: "sentence", kind: "author_basis", referenceId: associationId, start: 9, end: 19, text: "One record",
    author: { reason: "Frozen observations", historical: false, basisDigest: digest, itemIds: [itemId] } };
  const side = (runId: string, version: number) => {
    const output = { artifactId: `data-${runId}`, revisionId: `revision-${runId}`, name: "derived.csv", newerRevisionId: null };
    const sourceRef = { schemaVersion: "1.0.0", sourceKind: "analysis-job", projectId: "project", runId, jobAttemptId: `attempt-${runId}`,
      ownerTaskId: "task", ownerAgentId: "agent", goalRevision: 1, grantRevision: 1, executionIdentity: digest, manifestDigest: digest, inputSnapshotDigest: digest, methodDigest: digest,
      input: { artifactId: output.artifactId, revisionId: output.revisionId, parser: runId.startsWith("after") ? "csv-parse/6.1.0+sestina/1" : "csv-parse/6.1.0", digest, originalDigest: digest },
      output: { candidateId: `statistics-${runId}`, name: "statistics.json", digest, bytes: 123 } };
    return { runId, output, sourceRef, observation: { ...output, name: "measures.csv" }, reference: { ...output, name: "mapping.csv", version } };
  };
  const old = side("old", 1), next = side("new", 2);
  const fact = { kind: "word_follow_up_overall_statistics", sectionId: "methods", blockId: "text-block", originalItemId: "original-item",
    version: { ...adopted, manuscriptId: "main-text", draftId: "draft" }, oldSourceRef: old.sourceRef, newSourceRef: next.sourceRef };
  const selected = { group: "example", value: 12, status: "included", referenceRecord: 1, duplicateOf: null, counted: true, reason: "included" };
  const summary = { effectiveRows: 1, mean: 12, sum: 12 };
  const overallObservations = { itemId, responseId, associationId, bindingId: binding.id, binding, path: "details.csv", digest,
    group: { kind: "overall", group: null }, old, next, rows: [{ key: "site", observationRecord: 1, before: selected, after: selected }],
    beforeEffectiveRows: 1, afterEffectiveRows: 1, beforeSummary: summary, afterSummary: summary,
    statistics: { old: { path: "old/statistics.json", digest, bytes: 123 }, next: { path: "next/statistics.json", digest, bytes: 123 } } };
  const preview = { replies: adopted, matrix: adopted, manuscriptActive: true, replyActive: true, matrixActive: true, itemIds: [itemId],
    roundCandidateId: "round", replyDraftCandidateId: "reply-draft", matrixDraftCandidateId: "matrix-draft", replyDigest: digest, matrixDigest: digest,
    selectedItems: [{ itemId, summary: "Check totals", disposition: { kind: "addressed", reason: "Reviewed totals" }, workStatus: "accepted", matrixWorkStatus: "accepted" }],
    currentOpinionStatuses: [{ itemId, status: "unchanged" }], reports: [], comparisonReviews: [], changeStatuses: [], issues: [],
    authorAssociations: [{ id: associationId, itemId, reason: "Statistics checked", fact }],
    authorAssociationStatuses: [{ associationId, itemId, status: "current", reasons: [], sourceNewer: false, inSelectedManuscript: true, selectedRevisionId: adopted.revisionId }],
    authorClaimBindings: [{ responseId, itemIds: [itemId], status: "current", reasons: [], binding, sourceLocationVerified: false,
      changeFactVerified: false, authorRelationshipConfirmed: true, scientificValidity: "not_established" }],
    authorAssociationHistory: [], responseBindingHistory: [], overallObservations };
  expect(decodeRevisionDeliveryPreview(preview).overallObservations?.binding).toEqual(binding);
  expect(() => decodeRevisionDeliveryPreview({ ...preview, overallObservations: { ...overallObservations, binding: { ...binding, start: 0, end: 10 } } })).toThrow();
  const { overallObservations: ignored, ...correctionScope } = preview;
  expect(ignored.binding.start).toBe(9);
  const file = (name: string, text: string) => ({ name, text, digest, bytes: new TextEncoder().encode(text).byteLength, encoding: "utf8" });
  const files = [file("更正说明.md", "# 说明"), file("表图更正前后对照.csv", "n,mean\n1,12\n"), file("表1与图1对照.md", "# 结果"),
    file("更正依据/第2版/statistics.json", "{}"), file("返修来源与版本索引.json", '{"schemaVersion":"2.1.0","correction":{"includeRecords":true}}')];
  const document = { name: "Correction", description: "", title: "Correction", preface: "Correction note", groupBy: "none", includeLocation: true, includeEvidence: true, includeAttachments: true, docx: true, pdf: true };
  const handoff = decodeManuscriptHandoffPreview({ manuscriptId: "manuscript", draftId: "new-draft", artifactId: adopted.artifactId, revisionId: adopted.revisionId,
    previewHash: digest, files, choices: [], issues: [], excluded: [], canRerun: false,
    revisionDelivery: { ...correctionScope, document, responseDocument: { paragraphs: [{ role: "title", text: "Correction" }] },
      entries: [{ ...correctionScope, replyText: "The corrected record was excluded.", roundId: "round", files: [] }] } });
  expect(handoff.files).toEqual(files);
  expect(handoff.revisionDelivery?.entries?.[0]).toMatchObject({ replyText: "The corrected record was excluded." });
  const correction = { historyId: "prior", includeRecords: false, beforeRefs: [old.sourceRef, next.sourceRef],
    afterRefs: [side("after1", 1).sourceRef, side("after2", 2).sourceRef] };
  const delivery = { entries: [{ replies: adopted, matrix: adopted, reportIds: [] }], document, baseHistoryId: "prior", correction,
    tracked: { baseRevisionId: "baseline", author: "Author", includeChanges: true, includeEvidence: false } };
  expect(revisionOptions(delivery).correction).toEqual(correction);
  const formatted = { ...correction, numberedReferences: true };
  expect(revisionOptions({ ...delivery, correction: formatted }).correction).toEqual(formatted);
  expect(decodeRevisionDeliverySelection({ ...delivery, correction: formatted })).toMatchObject({ correction: formatted });
  expect(() => revisionOptions({ ...delivery, correction: { ...correction, afterRefs: correction.beforeRefs } })).toThrow();
  expect(() => revisionOptions({ ...delivery, correction: { ...correction, numberedReferences: "true" } })).toThrow();
  expect(() => revisionOptions({ ...delivery, entries: [{ ...delivery.entries[0], overallObservations: { responseId, bindingId: binding.id } }] })).toThrow();
});
