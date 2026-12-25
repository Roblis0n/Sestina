import { describe, expect, it } from "vitest";
import { createRequire } from "node:module";
import type { OpinionAuthorClaimPreviewDto, OpinionResponseDto, OpinionWorkspaceDto } from "../client/src/api/opinions-dto.js";
import { OpinionAuthorClaim } from "../client/src/components/product/OpinionAuthorBasisPanel.js";
import { assertOpinionClaimPreviewMatches } from "../client/src/components/product/opinion-author-claim-preview.js";

const appRequire = createRequire(new URL("../package.json", import.meta.url));
const { createElement } = appRequire("react") as { createElement: (component: typeof OpinionAuthorClaim, props: Parameters<typeof OpinionAuthorClaim>[0]) => unknown };
const { renderToStaticMarkup } = appRequire("react-dom/server") as { renderToStaticMarkup: (element: unknown) => string };
const base = { manuscriptId: "manuscript-1", draftId: "draft-1", artifactId: "artifact-1", revisionId: "revision-1", receiptId: "receipt-1" };
const fact = { kind: "text_change", base, after: { ...base, draftId: "draft-2", revisionId: "revision-2", receiptId: "receipt-2" }, sectionId: "section-1", blockId: "block-1", before: { start: 0, end: 1, text: "旧" }, afterText: { start: 0, end: 1, text: "新" } };
const response: OpinionResponseDto = { id: "response-1", itemIds: ["item-1", "item-2"], selected: true, text: "说明😀。说明😀。", status: "needs_calibration", staleReasons: [], claimBindings: [], unverifiedClaims: [] };
const workspace = { candidateId: "candidate-1", roundCandidateId: "candidate-1", draftId: "draft-2", round: { authorAssociations: [
  { id: "association-2", itemId: "item-2", reason: "其他意见", fact },
  { id: "association-1", itemId: "item-1", reason: "该意见的依据", fact },
] }, authorBasisStatuses: [
  { associationId: "association-1", status: "current", reasons: [], sourceNewer: false },
  { associationId: "association-2", status: "unavailable", reasons: ["author_source_corrupt"], sourceNewer: false },
], claimStatuses: [] } as unknown as OpinionWorkspaceDto;
const render = (selection: { start: number; end: number; text: string }, overrides: Partial<Parameters<typeof OpinionAuthorClaim>[0]> = {}) => renderToStaticMarkup(createElement(OpinionAuthorClaim, {
  projectId: "project-1", en: false, workspace, response, selection, focusedItemId: "item-1", suggestedAssociationId: "association-1",
  busy: false, readOnly: false, editorDirty: false,
  run: async (work: () => Promise<void> | void) => { await work(); },
  onSaved: value => { void value; }, onDirtyChange: (key, dirty) => { void key; void dirty; }, ...overrides,
}));

describe("focused author evidence", () => {
  it("identifies the earlier evidence without automatically selecting it and places the focused issue first", () => {
    const html = render({ start: 5, end: 10, text: "说明😀。" });
    expect(html).toContain("5–10 · 说明😀。");
    expect(html).toContain("对照中查看过的依据");
    expect(html.indexOf("该意见的依据")).toBeLessThan(html.indexOf("其他意见"));
    expect(html).not.toContain('checked=""');
    expect(html).toContain("来源记录损坏，无法核验");
    expect(html).toMatch(/<input type="checkbox" disabled=""/u);
  });

  it("rejects offsets that split a UTF-16 character even when the substring matches", () => {
    const html = render({ start: 2, end: 3, text: response.text.slice(2, 3) });
    expect(html).toContain("尚未选择有效的回复范围");
  });

  it("distinguishes links on a saved reply when the text is unsaved and disables the busy form", () => {
    const editedResponse: OpinionResponseDto = { ...response, text: "已改写的答复。", claimBindings: [{ id: "binding-1", kind: "author_basis", referenceId: "association-1", start: 0, end: 5, text: "说明😀。", author: { reason: "原理由", historical: false, basisDigest: "b".repeat(64), itemIds: ["item-1"] } }] };
    const html = render({ start: 0, end: 7, text: "已改写的答复。" }, { response: editedResponse, busy: true, editorDirty: true });
    expect(html).toContain("以下关联属于上次保存的回复");
    expect(html).toContain("上次保存时已关联的文字");
    expect(html).toMatch(/<textarea disabled=""/u);
    expect(html).toMatch(/<input type="checkbox" disabled=""/u);
  });

  it("rejects a preview for another occurrence, association, reason or unreadable source", () => {
    const intent = { responseId: "response-1", start: 5, end: 10, text: "说明😀。", associationIds: ["association-1"], reason: "作者确认" };
    const otherAssociation = workspace.round.authorAssociations?.[0];
    if (!otherAssociation) throw Error("missing fixture association");
    const preview = { previewHash: "a".repeat(64), ...intent,
      associations: [workspace.round.authorAssociations?.[1]], sourceStatus: [workspace.authorBasisStatuses?.[0]], scientificValidity: "not_established" } as unknown as OpinionAuthorClaimPreviewDto;
    expect(() => { assertOpinionClaimPreviewMatches(preview, intent); }).not.toThrow();
    expect(() => { assertOpinionClaimPreviewMatches({ ...preview, start: 0, end: 5 }, intent); }).toThrow("invalid_opinions_projection");
    expect(() => { assertOpinionClaimPreviewMatches({ ...preview, reason: "其他理由" }, intent); }).toThrow("invalid_opinions_projection");
    expect(() => { assertOpinionClaimPreviewMatches({ ...preview, associations: [otherAssociation] }, intent); }).toThrow("invalid_opinions_projection");
    expect(() => { assertOpinionClaimPreviewMatches({ ...preview, sourceStatus: [{ associationId: "association-1", status: "unavailable", reasons: [], sourceNewer: false }] }, intent); }).toThrow("invalid_opinions_projection");
    expect(() => { assertOpinionClaimPreviewMatches({ ...preview, sourceStatus: [] }, intent); }).toThrow("invalid_opinions_projection");
  });
});
