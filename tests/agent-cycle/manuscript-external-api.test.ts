import { expect, it } from "vitest";
import { DESKTOP_METHODS, KERNEL_COMMANDS, KERNEL_READ_ONLY_COMMANDS } from "@sestina/application-ports";
import { decodeExternalComparison, decodeExternalSave, decodeExternalSnapshot } from "../../apps/research-room/client/src/api/manuscript-external-dto.js";
import { decodeLocalJson } from "../../apps/research-room/client/src/api/kernel-dto.js";
import { safeApplicationError } from "../../packages/application/src/safe-errors.js";

it("exposes file intake only through native selection and keeps external candidate saving out of read-only commands", () => {
  expect(DESKTOP_METHODS).toContain("importManuscriptExternal");
  for (const command of ["manuscript_external_list", "manuscript_external_read", "manuscript_external_compare"]) {
    expect(KERNEL_COMMANDS).toContain(command);
    expect(KERNEL_READ_ONLY_COMMANDS).toContain(command);
  }
  expect(KERNEL_COMMANDS).toContain("manuscript_external_save");
  expect(KERNEL_READ_ONLY_COMMANDS).not.toContain("manuscript_external_save");
  expect(KERNEL_COMMANDS).not.toContain("manuscript_external_import");
});

const snapshot = () => ({ candidateId: "candidate", format: "markdown", name: "合成外改.md", createdAt: "2026-10-23T00:00:00Z", rawDigest: "a".repeat(64), parserVersion: "test/1",
  baseline: { manuscriptId: "manuscript", draftId: "draft", artifactId: "artifact", revisionId: "revision", receiptId: "receipt", revisionDigest: "b".repeat(64) },
  authorMetadata: { kind: "external_editor" }, unmapped: [], unsupported: [], warnings: [] });
it("requires a frozen snapshot, exact local receipt and valid complete three-way text in UI projections", () => {
  expect(decodeExternalSnapshot(snapshot()).baseline.receiptId).toBe("receipt");
  expect(() => decodeExternalSnapshot({ ...snapshot(), rawDigest: "claimed-digest" })).toThrow();
  expect(() => decodeExternalSnapshot({ ...snapshot(), baseline: { manuscriptId: "same-title" } })).toThrow();
  const value = { snapshot: snapshot(), head: { draftId: "head", adoption: { artifactId: "artifact", revisionId: "head-revision", receiptId: "head-receipt", reviewId: "review", revisionDigest: "c".repeat(64) } }, previewHash: "d".repeat(64),
    blocks: [{ sectionId: "s", blockId: "b", kind: "prose", baseText: "old", currentText: "local", externalText: "long external text\n".repeat(10000), status: "conflict", impacts: ["review_required"] }], unmapped: [], unsupported: [], warnings: [] };
  expect(decodeExternalComparison(value).blocks[0]?.externalText).toHaveLength(190000);
  expect(() => decodeExternalComparison({ ...value, blocks: [...value.blocks, ...value.blocks] })).toThrow();
  expect(() => decodeExternalComparison({ ...value, blocks: [{ ...value.blocks[0], externalText: null }] })).toThrow();
  expect(() => decodeExternalSave({ changed: true, read: null })).toThrow();
  expect(decodeExternalSave({ changed: false, read: null })).toEqual({ changed: false, read: null });
});
it("validates complete DOCX comment provenance on the frozen external snapshot", () => {
  const comment = {
    commentId: "3", text: "Please clarify the estimate.", externalQuote: "the estimate", locator: { bookmark: "sestina-sec-results" },
    sourceRange: { start: 120, end: 131, coordinateSpace: "anchored_node", bookmark: "sestina-sec-results" },
    mapping: { status: "confirmed_candidate", sectionId: "section-results", blockId: "block-results", field: "text", start: 5, end: 16, quote: "the estimate", reasonCodes: [] },
    reportedAuthor: { author: "Reviewer", initials: "R" }, reportedDate: "2026-10-24T12:00:00Z",
    externalState: { resolved: null, threaded: false, replies: [], unsupportedParts: [] },
  };
  const decoded = decodeExternalSnapshot({ ...snapshot(), comments: [comment] });
  expect(decoded.comments[0]?.text).toBe(comment.text);
  expect(decoded.comments[0]?.externalState.resolved).toBeNull();
  expect(() => decodeExternalSnapshot({ ...snapshot(), comments: [{ ...comment, sourceRange: { ...comment.sourceRange, end: 1 } }] })).toThrow();
});
it("reads individual Word revisions and saved selections against the frozen paragraph", () => {
  const firstId = `wordrev_${"a".repeat(24)}`;
  const secondId = `wordrev_${"b".repeat(24)}`;
  const revisions = [
    { id: firstId, bookmark: "sestina_n_first", start: 5, end: 9, deletedText: "不同观测", insertedText: "不同记录" },
    { id: secondId, bookmark: "sestina_n_first", start: 16, end: 16, deletedText: "", insertedText: "仅" },
  ];
  const baseText = "两版甲组由不同观测构成。新版甲组包含第 4 条观测。";
  const block = { sectionId: "s", blockId: "b", kind: "prose", baseText, currentText: baseText, externalText: baseText, status: "unchanged", impacts: [], wordRevisions: revisions };
  const view = { snapshot: { ...snapshot(), format: "docx", savedDraftIds: ["draft-1"], savedWordSelections: [{ draftId: "draft-1", wordRevisionIds: [firstId] }] }, head: { draftId: "head", adoption: { artifactId: "artifact", revisionId: "head-revision", receiptId: "head-receipt", reviewId: "review", revisionDigest: "c".repeat(64) } }, previewHash: "d".repeat(64), blocks: [block], unmapped: [], unsupported: [], warnings: [] };
  expect(decodeExternalComparison(view).blocks[0]?.wordRevisions).toEqual(revisions);
  expect(decodeExternalComparison(view).snapshot.savedWordSelections).toEqual([{ draftId: "draft-1", wordRevisionIds: [firstId] }]);
  expect(() => decodeExternalComparison({ ...view, blocks: [{ ...block, wordRevisions: [{ ...revisions[0], end: 7 }] }] })).toThrow();
  expect(() => decodeExternalComparison({ ...view, blocks: [{ ...block, wordRevisions: [revisions[0], revisions[0]] }] })).toThrow();
  expect(() => decodeExternalSnapshot({ ...view.snapshot, savedWordSelections: [{ draftId: "draft-1", wordRevisionIds: ["invalid"] }] })).toThrow();
});
it("retains a long explicitly merged block with a bounded manuscript-specific string allowance", () => {
  const text = "A".repeat(1_100_000);
  expect(() => decodeLocalJson({ mergedText: text })).toThrow();
  expect(decodeLocalJson({ mergedText: text }, 0, 2_097_152)).toEqual({ mergedText: text });
  expect(() => decodeLocalJson({ mergedText: "A".repeat(2_097_153) }, 0, 2_097_152)).toThrow();
});
it("exposes bounded import failure categories without transporting raw file or XML details", () => {
  for (const code of ["external_manuscript_encoding_invalid", "external_manuscript_limit", "external_manuscript_invalid"]) {
    const result = safeApplicationError(Object.assign(new Error("private file content and XML details"), { code }));
    expect(result.code).toBe(code);
    expect(JSON.stringify(result)).not.toContain("private file");
  }
});
