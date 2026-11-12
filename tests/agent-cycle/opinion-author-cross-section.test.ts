import { expect, it } from "vitest";
import { authorFactCurrent, compareAuthorManuscripts } from "../../packages/core/src/kernel-opinion-author-links.js";
import { manuscriptAuthorEvidenceFixture } from "./manuscript-author-evidence-fixture.js";

function required<T>(value: T | null | undefined): T {
  if (value == null) throw new Error("synthetic_fixture_missing");
  return value;
}

it("compares a moved author block using its stable identity without inventing moved citations", async () => {
  const f = await manuscriptAuthorEvidenceFixture();
  try {
    const created = await f.manuscripts.create({ requestId: "cross-section-create", title: "Author block movement", language: "en" });
    const introduction = required(created.manuscript.sections.find(item => item.kind === "introduction")),
      discussion = required(created.manuscript.sections.find(item => item.kind === "discussion")), blockId = "cross-section-author-block";
    const block = { id: blockId, kind: "prose", basis: "author_claim", text: "This observation remains limited.",
      sourceRefs: [], citations: [], resultRefs: [], resultSources: [], bindings: [], bindingStatus: "unverified", updateStatus: "current" };
    const written = await f.manuscripts.save({ manuscriptId: created.manuscript.manuscriptId, draftId: created.manuscript.draftId, requestId: "cross-section-write",
      document: { ...created.manuscript, sections: created.manuscript.sections.map(item => item.id === introduction.id ? { ...item, blocks: [...item.blocks, block] } : item) } });
    const row = required(f.evidence.choices({ matrix: f.matrix }).rows.find(item => item.rowId === "first-row")),
      first = required(row.excerpts[0]), alternate = required(row.excerpts[1]);
    const input = { manuscriptId: written.manuscript.manuscriptId, draftId: written.manuscript.draftId, textKind: "synthesis",
      relationReason: "These observations remain bounded.",
      selections: [{ blockId, matrix: f.matrix, rowId: row.rowId, excerptKeys: [first.excerptKey], reason: "Select the first exact passage" }] };
    const firstPreview = f.manuscripts.authorEvidencePreview(input), bound = await f.manuscripts.authorEvidenceSave({ ...input, previewHash: firstPreview.previewHash, requestId: "cross-section-bind" });
    async function adopt(read: typeof bound, requestId: string) {
      const prepared = await f.kernel.manuscriptPrepareAdoption({ manuscriptId: read.manuscript.manuscriptId, draftId: read.manuscript.draftId,
        previewHash: read.previewHash, requestId, reason: "Adopt the synthetic author revision", target: null }, f.cap);
      const effect = required(prepared.review.effectDraft), receipt = f.kernel.commitEffect(prepared.review.id, prepared.review.version, effect.previewHash, required(effect.authorityCommandId), f.cap);
      const adopted = await f.kernel.manuscriptRecordAdoption({ manuscriptId: read.manuscript.manuscriptId, draftId: read.manuscript.draftId, receiptId: receipt.id }, f.cap);
      const identity = required(adopted.adoption);
      return { adopted, version: { manuscriptId: identity.manuscriptId, draftId: identity.draftId, artifactId: identity.artifactId, revisionId: identity.revisionId, receiptId: identity.receiptId } };
    }
    const base = await adopt(bound, "cross-section-adopt-base"), original = required(base.adopted.manuscript.sections.flatMap(section => section.blocks).find(item => item.id === blockId));
    const movedAndEdited = { ...original, text: "This observation remains limited to this study.",
      citations: original.citations.map(citation => ({ ...citation, manuscriptLocation: { ...citation.manuscriptLocation, sectionId: discussion.id } })) };
    const movedDraft = await f.manuscripts.save({ manuscriptId: base.version.manuscriptId, draftId: base.version.draftId, requestId: "cross-section-move-edit",
      document: { ...base.adopted.manuscript, sections: base.adopted.manuscript.sections.map(item => item.id === introduction.id
        ? { ...item, blocks: item.blocks.filter(value => value.id !== blockId) } : item.id === discussion.id ? { ...item, blocks: [...item.blocks, movedAndEdited] } : item) } });
    const previous = required(original.citations[0]?.authorEvidence), update = { ...input, draftId: movedDraft.manuscript.draftId,
      selections: [{ blockId, matrix: f.matrix, rowId: row.rowId, excerptKeys: [alternate.excerptKey], reason: "Rebind only the other exact passage" }],
      replaceCitations: [{ blockId, matrix: previous.matrixRef, rowId: previous.rowId, excerptKey: previous.excerptKey }] };
    const updatePreview = f.manuscripts.authorEvidencePreview(update), rebound = await f.manuscripts.authorEvidenceSave({ ...update,
      previewHash: updatePreview.previewHash, requestId: "cross-section-rebind" });
    const after = await adopt(rebound, "cross-section-adopt-move-edit");
    const changes = compareAuthorManuscripts({ base: base.version, after: after.version, baseDocument: base.adopted.manuscript, afterDocument: after.adopted.manuscript });
    const text = required(changes.find(choice => choice.fact.kind === "text_change" && choice.fact.blockId === blockId)),
      added = required(changes.find(choice => choice.fact.kind === "citation_added")), removed = required(changes.find(choice => choice.fact.kind === "citation_removed"));
    expect(text.fact.sectionId).toBe(discussion.id);
    expect(added.fact.sectionId).toBe(discussion.id);
    expect(removed.fact.sectionId).toBe(introduction.id);
    expect(authorFactCurrent(removed.fact, after.adopted.manuscript, after.adopted.manuscript)).toBe(false);
    const afterBlock = required(after.adopted.manuscript.sections.flatMap(section => section.blocks).find(item => item.id === blockId));
    const movedBack = { ...afterBlock, citations: afterBlock.citations.map(citation => ({ ...citation,
      manuscriptLocation: { ...citation.manuscriptLocation, sectionId: introduction.id } })) };
    const movedBackDraft = await f.manuscripts.save({ manuscriptId: after.version.manuscriptId, draftId: after.version.draftId, requestId: "cross-section-only-move",
      document: { ...after.adopted.manuscript, sections: after.adopted.manuscript.sections.map(item => item.id === discussion.id
        ? { ...item, blocks: item.blocks.filter(value => value.id !== blockId) } : item.id === introduction.id ? { ...item, blocks: [...item.blocks, movedBack] } : item) } });
    const movedBackAdopted = await adopt(movedBackDraft, "cross-section-adopt-only-move");
    expect(compareAuthorManuscripts({ base: after.version, after: movedBackAdopted.version,
      baseDocument: after.adopted.manuscript, afterDocument: movedBackAdopted.adopted.manuscript })).toEqual([]);
  } finally { await f.close(); }
});
