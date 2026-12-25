import { describe, expect, it } from "vitest";
import { createRequire } from "node:module";
import { decodeOpinionAuthorClaimPreview } from "../client/src/api/opinions-dto.js";
import type { OpinionResponseDto, OpinionWorkspaceDto } from "../client/src/api/opinions-dto.js";
import { opinionTargetSelectionFromOffsets } from "../client/src/components/product/opinion-target-selection.js";
import { OpinionAuthorClaim } from "../client/src/components/product/OpinionAuthorBasisPanel.js";
import { RevisionDeliveryPreview } from "../client/src/components/product/RevisionDeliveryPreview.js";
import { decodeRevisionDeliveryPreview } from "../client/src/api/revision-delivery-dto.js";

const appRequire = createRequire(new URL("../package.json", import.meta.url));
const { createElement } = appRequire("react") as { createElement: (component: typeof OpinionAuthorClaim, props: Parameters<typeof OpinionAuthorClaim>[0]) => unknown };
const { createElement: createDeliveryElement } = appRequire("react") as { createElement: (component: typeof RevisionDeliveryPreview, props: Parameters<typeof RevisionDeliveryPreview>[0]) => unknown };
const { renderToStaticMarkup } = appRequire("react-dom/server") as { renderToStaticMarkup: (element: unknown) => string };

describe("author reply claim preview", () => {
  const base = { manuscriptId: "manuscript-1", draftId: "draft-1", artifactId: "artifact-1", revisionId: "revision-1", receiptId: "receipt-1" };
  const preview = {
    previewHash: "a".repeat(64),
    responseId: "response-1",
    start: 8,
    end: 12,
    text: "重复句。",
    associations: [{ id: "association-1", itemId: "item-1", reason: "关联理由", fact: { kind: "text_change", base, after: { ...base, draftId: "draft-2", revisionId: "revision-2", receiptId: "receipt-2" }, sectionId: "section-1", blockId: "block-1", before: { start: 0, end: 1, text: "旧" }, afterText: { start: 0, end: 1, text: "新" } } }],
    reason: "这句话对应选中的修改",
    sourceStatus: [{ associationId: "association-1", status: "current", reasons: [], sourceNewer: false }],
    scientificValidity: "not_established",
  };

  it("preserves the selected occurrence and separates verified location from scientific interpretation", () => {
    expect(decodeOpinionAuthorClaimPreview(preview)).toMatchObject({
      responseId: "response-1", start: 8, end: 12, text: "重复句。",
      sourceStatus: [{ associationId: "association-1", status: "current", reasons: [], sourceNewer: false }],
      scientificValidity: "not_established",
    });
  });

  it("rejects malformed offsets, unknown source states, and unsupported validity claims", () => {
    expect(() => decodeOpinionAuthorClaimPreview({ ...preview, end: 7 })).toThrow();
    expect(() => decodeOpinionAuthorClaimPreview({ ...preview, sourceStatus: [{ associationId: "association-1", status: "verified_science", reasons: [], sourceNewer: false }] })).toThrow();
    expect(() => decodeOpinionAuthorClaimPreview({ ...preview, scientificValidity: "verified" })).toThrow();
  });

  it("keeps identical response sentences at their selected UTF-16 positions", () => {
    const response = "说明😀。说明😀。";
    expect(opinionTargetSelectionFromOffsets(response, "0", "5")).toEqual({ start: 0, end: 5, quote: "说明😀。" });
    expect(opinionTargetSelectionFromOffsets(response, "5", "10")).toEqual({ start: 5, end: 10, quote: "说明😀。" });
    expect(opinionTargetSelectionFromOffsets(response, "7", "8")).toBeUndefined();
  });

  it("shows the selected occurrence and exposes review of an earlier binding", () => {
    const response: OpinionResponseDto = { id: "response-1", itemIds: ["item-1"], selected: true, text: "说明😀。说明😀。", status: "needs_calibration", staleReasons: [], claimBindings: [], unverifiedClaims: [], bindingHistory: [{ id: "old-binding", kind: "author_basis", referenceId: "association-1", start: 0, end: 5, text: "说明😀。", author: { reason: "原理由", historical: false, basisDigest: "b".repeat(64), itemIds: ["item-1"] } }] };
    const workspace = { candidateId: "candidate-1", roundCandidateId: "candidate-1", draftId: "draft-2", round: { authorAssociations: preview.associations }, authorBasisStatuses: preview.sourceStatus, claimStatuses: [] } as unknown as OpinionWorkspaceDto;
    const html = renderToStaticMarkup(createElement(OpinionAuthorClaim, { projectId: "project-1", en: false, workspace, response, selection: { start: 5, end: 10, text: "说明😀。" }, busy: false, readOnly: false, editorDirty: false, run: async (work: () => Promise<void> | void) => { await work(); }, onSaved: (value: OpinionWorkspaceDto) => { void value; }, onDirtyChange: (key: string, dirty: boolean) => { void key; void dirty; } }));
    expect(html).toContain("5–10 · 说明😀。");
    expect(html).toContain("选择此历史绑定进行复核");
    expect(html).toContain("原理由");
    const damagedWorkspace = { ...workspace, authorBasisStatuses: [{ associationId: "association-1", status: "unavailable" as const, reasons: ["author_source_corrupt"], sourceNewer: false }] };
    const damagedHtml = renderToStaticMarkup(createElement(OpinionAuthorClaim, { projectId: "project-1", en: false, workspace: damagedWorkspace, response, selection: { start: 5, end: 10, text: "说明😀。" }, busy: false, readOnly: false, editorDirty: false, run: async (work: () => Promise<void> | void) => { await work(); }, onSaved: (value: OpinionWorkspaceDto) => { void value; }, onDirtyChange: (key: string, dirty: boolean) => { void key; void dirty; } }));
    expect(damagedHtml).toContain("来源记录损坏，无法核验");
    expect(damagedHtml).not.toContain("author_source_corrupt");
    expect(damagedHtml).not.toContain("<blockquote>旧</blockquote>");
  });

  it("retains only selected author facts and separates fact verification from scientific validity in delivery", () => {
    const binding = { id: "binding-1", kind: "author_basis", referenceId: "association-1", start: 8, end: 12, text: "重复句。", author: { reason: "对应理由", historical: false, basisDigest: "c".repeat(64), itemIds: ["item-1"] } };
    const delivery = { replies: { artifactId: "reply", revisionId: "reply-revision", receiptId: "reply-receipt" }, matrix: { artifactId: "matrix", revisionId: "matrix-revision", receiptId: "matrix-receipt" }, manuscriptActive: true, replyActive: true, matrixActive: true,
      itemIds: ["item-1"], selectedItems: [{ itemId: "item-1", summary: "意见", disposition: { kind: "explain", reason: "理由" }, workStatus: "blocked", matrixWorkStatus: "blocked" }], currentOpinionStatuses: [{ itemId: "item-1", status: "unchanged" }], comparisonReviews: [], changeStatuses: [], roundCandidateId: "round", replyDraftCandidateId: "reply-draft", matrixDraftCandidateId: "matrix-draft", replyDigest: "a".repeat(64), matrixDigest: "b".repeat(64), reports: [], issues: [],
      authorAssociations: preview.associations,
      authorAssociationStatuses: [{ associationId: "association-1", itemId: "item-1", status: "historical", reasons: [], sourceNewer: true, inSelectedManuscript: false, selectedRevisionId: "revision-2" }],
      authorClaimBindings: [{ responseId: "response-1", itemIds: ["item-1"], binding, status: "historical", reasons: [], sourceLocationVerified: false, changeFactVerified: true, authorRelationshipConfirmed: true, scientificValidity: "not_established" }], authorAssociationHistory: [], responseBindingHistory: [] };
    const decoded = decodeRevisionDeliveryPreview(delivery);
    expect(decoded.authorAssociations).toEqual(preview.associations);
    expect(decoded.authorClaimBindings?.[0]).toMatchObject({ binding: { start: 8, end: 12, text: "重复句。" }, scientificValidity: "not_established" });
    const deliveryHtml = renderToStaticMarkup(createDeliveryElement(RevisionDeliveryPreview, { delivery: decoded, manuscript: { manuscriptId: "manuscript-1", draftId: "draft-2", artifactId: "artifact-1", revisionId: "revision-2", receiptId: "receipt-2" }, en: false }));
    expect(deliveryHtml).toContain("重复句。");
    expect(deliveryHtml).toContain("外部来源摘录位置不适用于正文修改");
    expect(deliveryHtml).toContain("科学解释及未绑定文字仍未证实");
    const damaged = { ...delivery,
      authorAssociationStatuses: [{ ...delivery.authorAssociationStatuses[0], status: "unavailable", reasons: ["author_source_corrupt"] }],
      authorClaimBindings: [{ ...delivery.authorClaimBindings[0], status: "unavailable", reasons: ["author_source_corrupt"], changeFactVerified: false }] };
    expect(() => decodeRevisionDeliveryPreview({ ...damaged,
      authorClaimBindings: [{ ...damaged.authorClaimBindings[0], changeFactVerified: true }] })).toThrow();
    const damagedDelivery = decodeRevisionDeliveryPreview(damaged);
    for (const en of [false, true]) {
      const damagedHtml = renderToStaticMarkup(createDeliveryElement(RevisionDeliveryPreview, { delivery: damagedDelivery, manuscript: { manuscriptId: "manuscript-1", draftId: "draft-2", artifactId: "artifact-1", revisionId: "revision-2" }, en }));
      expect(damagedHtml).toContain(en ? "Source record is damaged and cannot be verified" : "来源记录损坏，无法核验");
      expect(damagedHtml).not.toContain("author_source_corrupt");
    }
    expect(() => decodeRevisionDeliveryPreview({ ...delivery, authorAssociations: [{ ...preview.associations[0], itemId: "not-selected" }] })).toThrow();
    expect(() => decodeRevisionDeliveryPreview({ ...delivery, authorClaimBindings: [{ ...delivery.authorClaimBindings[0], scientificValidity: "verified" }] })).toThrow();
    expect(() => decodeRevisionDeliveryPreview({ ...delivery, authorClaimBindings: [{ ...delivery.authorClaimBindings[0], sourceLocationVerified: true }] })).toThrow();
    const sourceRef = { schemaVersion: "1.0.0", projectId: "project-1", artifactId: "source-1", revisionId: "source-revision", fragmentId: "fragment-1", digest: "d".repeat(64), originalDigest: "e".repeat(64), locator: { kind: "text", start: 0, end: 2 }, availability: "parsed", permissionVersion: 1 };
    const citation = { sourceKey: "source-1:fragment-1", start: 0, end: 2, quote: "原文", locator: { kind: "text", start: 0, end: 2 }, sourceRef, manuscriptLocation: { sectionId: "section-1", blockId: "block-1", offset: 3 }, referenceId: "reference-selected", authorEvidence: { schemaVersion: "1.0.0", sourceType: "local_author", matrixRef: { artifactId: "author-matrix", revisionId: "author-matrix-revision" }, adoptionReceiptId: "matrix-receipt", rowId: "row-1", rowDigest: "f".repeat(64), excerptKey: "a".repeat(64), linkId: "link-1", providedScope: "abstract", materialPart: "abstract", providedCoverage: "partial", relationReason: "对应这篇文献", confirmationReason: "用于说明", gaps: [] } };
    const reference = { id: "reference-selected", bibliographyBinding: { schemaVersion: "1.0.0", artifactId: "bibliography", revisionId: "bibliography-revision", adoptionReceiptId: "bibliography-receipt", entryId: "entry-1", entryDigest: "1".repeat(64), projectionVersion: "1.0.0", confirmationReason: "确认为此版本" }, bibliography: { title: "所选文献", authors: ["作者"], year: 2024, date: null, doi: null, citekey: "entry-selected", containerTitle: null } };
    const citationDelivery = { ...delivery, authorAssociations: [{ ...preview.associations[0], fact: { kind: "citation_added", base, after: { ...base, draftId: "draft-2", revisionId: "revision-2", receiptId: "receipt-2" }, sectionId: "section-1", blockId: "block-1", citation, reference, occurrence: 0 } }], authorClaimBindings: [{ ...delivery.authorClaimBindings[0], sourceLocationVerified: true }] };
    const selectedCitation = decodeRevisionDeliveryPreview(citationDelivery);
    expect(selectedCitation.authorAssociations?.[0]?.fact).toMatchObject({ citation: { referenceId: "reference-selected", sourceRef: { artifactId: "source-1" } }, reference: { bibliographyBinding: { entryId: "entry-1" } } });
    expect(JSON.stringify(selectedCitation)).not.toContain("entry-unselected");
    const citationHtml = renderToStaticMarkup(createDeliveryElement(RevisionDeliveryPreview, { delivery: selectedCitation, manuscript: { manuscriptId: "manuscript-1", draftId: "draft-2", artifactId: "artifact-1", revisionId: "revision-2" }, en: false }));
    expect(citationHtml).toContain("所选文献");
    expect(citationHtml).toContain("引用来源位置已核对");
    expect(citationHtml).not.toContain("entry-unselected");
  });
});
