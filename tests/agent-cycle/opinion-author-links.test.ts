import { expect, it } from "vitest";
import { authorAssociationId, parseOpinionAuthorAssociation } from "@sestina/research";
import { authorFactCurrent, compareAuthorManuscripts, currentAuthorExcerpts } from "../../packages/core/src/kernel-opinion-author-links.js";
import { manuscriptAuthorEvidenceFixture } from "./manuscript-author-evidence-fixture.js";

function required<T>(value: T | null | undefined): T {
  if (value == null) throw new Error("synthetic_fixture_missing");
  return value;
}

it("compares accepted author text and citation-only changes while preserving exact bibliography identities", async () => {
  const f = await manuscriptAuthorEvidenceFixture();
  try {
    const { manuscripts, kernel, cap } = f;
    const created = await manuscripts.create({ requestId: "opinion-author-create", title: "Author revisions", language: "en" });
    const introduction = required(created.manuscript.sections.find(row => row.kind === "introduction"));
    const discussion = required(created.manuscript.sections.find(row => row.kind === "discussion"));
    const prose = (id: string, text: string) => ({ id, kind: "prose", basis: "author_claim", text, sourceRefs: [], citations: [], resultRefs: [], resultSources: [], bindings: [], bindingStatus: "unverified", updateStatus: "current" });
    const firstText = "First 😀 claim is tentative. Second claim is tentative.";
    const initial = await manuscripts.save({ manuscriptId: created.manuscript.manuscriptId, draftId: created.manuscript.draftId, requestId: "opinion-author-initial",
      document: { ...created.manuscript, sections: created.manuscript.sections.map(section => section.id === introduction.id ? { ...section, blocks: [...section.blocks, prose("first-author-block", firstText)] } : section.id === discussion.id ? { ...section, blocks: [...section.blocks, prose("citation-only-block", "Only the references will change.")] } : section) } });
    async function adopt(read: typeof initial, requestId: string) {
      const prepared = await kernel.manuscriptPrepareAdoption({ manuscriptId: read.manuscript.manuscriptId, draftId: read.manuscript.draftId,
        previewHash: read.previewHash, requestId, reason: "Synthetic author version", target: null }, cap);
      const effect = required(prepared.review.effectDraft);
      const receipt = kernel.commitEffect(prepared.review.id, prepared.review.version, effect.previewHash, required(effect.authorityCommandId), cap);
      const adopted = await kernel.manuscriptRecordAdoption({ manuscriptId: read.manuscript.manuscriptId, draftId: read.manuscript.draftId, receiptId: receipt.id }, cap);
      const identity = required(adopted.adoption);
      return { adopted, identity: { manuscriptId: identity.manuscriptId, draftId: identity.draftId, artifactId: identity.artifactId, revisionId: identity.revisionId, receiptId: identity.receiptId } };
    }
    const base = await adopt(initial, "opinion-author-adopt-base");
    const revised = await manuscripts.save({ manuscriptId: initial.manuscript.manuscriptId, draftId: initial.manuscript.draftId, requestId: "opinion-author-edit",
      edits: [{ blockId: "first-author-block", text: "First 😀 claim is cautious. Second claim is qualified." }] });
    const matrix = f.evidence.choices({ matrix: f.matrix });
    const picks = ["first-row", "second-row"].map(rowId => {
      const row = required(matrix.rows.find(item => item.rowId === rowId));
      return { blockId: "citation-only-block", matrix: f.matrix, rowId, excerptKeys: [required(row.excerpts[0]).excerptKey], reason: `Choose ${rowId}` };
    });
    const input = { manuscriptId: revised.manuscript.manuscriptId, draftId: revised.manuscript.draftId, selections: picks,
      textKind: "synthesis", relationReason: "These selected passages are distinct sources of the author's explanation." };
    const evidencePreview = manuscripts.authorEvidencePreview(input);
    const bound = await manuscripts.authorEvidenceSave({ ...input, previewHash: evidencePreview.previewHash, requestId: "opinion-author-citations" });
    const after = await adopt(bound, "opinion-author-adopt-after");
    const choices = compareAuthorManuscripts({ base: base.identity, after: after.identity, baseDocument: base.adopted.manuscript, afterDocument: after.adopted.manuscript });
    const text = choices.filter(choice => choice.fact.kind === "text_change" && choice.fact.blockId === "first-author-block");
    const additions = choices.filter(choice => choice.fact.kind === "citation_added");
    expect(text.length).toBeGreaterThanOrEqual(2);
    for (const entry of text) if (entry.fact.kind === "text_change") {
      const oldBlock = required(base.adopted.manuscript.sections.flatMap(section => section.blocks).find(block => block.id === entry.fact.blockId));
      const newBlock = required(after.adopted.manuscript.sections.flatMap(section => section.blocks).find(block => block.id === entry.fact.blockId));
      const oldRange = required(entry.fact.before), newRange = required(entry.fact.afterText);
      expect(oldBlock.text.slice(oldRange.start, oldRange.end)).toBe(oldRange.text);
      expect(newBlock.text.slice(newRange.start, newRange.end)).toBe(newRange.text);
      expect(newRange.text.isWellFormed()).toBe(true);
    }
    expect(choices.some(choice => choice.fact.kind === "text_change" && choice.fact.blockId === "citation-only-block")).toBe(false);
    expect(additions).toHaveLength(2);
    const facts = additions.map(choice => { if (choice.fact.kind !== "citation_added") throw Error("unexpected_fact"); return choice.fact; });
    expect(facts.map(fact => fact.citation.authorEvidence?.rowId).sort()).toEqual(["first-row", "second-row"]);
    expect(facts[0]?.citation.sourceRef.artifactId).toBe(facts[1]?.citation.sourceRef.artifactId);
    expect(facts[0]?.citation.referenceId).not.toBe(facts[1]?.citation.referenceId);
    expect(facts.every(fact => fact.reference.id === fact.citation.referenceId)).toBe(true);
    const current = currentAuthorExcerpts({ version: after.identity, document: after.adopted.manuscript });
    expect(current).toHaveLength(2);
    expect(current.every(choice => choice.fact.kind === "current_excerpt")).toBe(true);
    expect(JSON.stringify(current)).not.toContain("Other unselected sentence");
    expect(() => compareAuthorManuscripts({ base: { ...base.identity, manuscriptId: "other" }, after: after.identity, baseDocument: base.adopted.manuscript, afterDocument: after.adopted.manuscript })).toThrow();

    const fact = required(facts[0]), association = { id: authorAssociationId("opinion-one", fact), itemId: "opinion-one", reason: "The author explicitly relates this source change to this opinion.", fact };
    expect(parseOpinionAuthorAssociation(association)).toEqual(association);
    expect(() => parseOpinionAuthorAssociation({ ...association, id: "forged" })).toThrow();
    expect(() => parseOpinionAuthorAssociation({ ...association, fact: { ...fact, citation: { ...fact.citation, authorEvidence: undefined } } })).toThrow();

    // Rebind exactly one selected citation in the already adopted paragraph.
    // Its sibling reference uses the same material but a different bibliography entry.
    const replaced = required(facts.find(item => item.citation.authorEvidence?.rowId === "first-row"));
    const kept = required(facts.find(item => item.citation.authorEvidence?.rowId === "second-row"));
    const oldProof = required(replaced.citation.authorEvidence), firstRow = required(matrix.rows.find(row => row.rowId === "first-row"));
    const alternative = required(firstRow.excerpts.find(item => item.excerptKey !== oldProof.excerptKey));
    const rebindInput = { manuscriptId: after.identity.manuscriptId, draftId: after.identity.draftId, textKind: "synthesis",
      relationReason: "Keep this interpretation distinct from the selected excerpts.",
      selections: [{ blockId: replaced.blockId, matrix: f.matrix, rowId: "first-row", excerptKeys: [alternative.excerptKey], reason: "Use the other exact excerpt" }],
      replaceCitations: [{ blockId: replaced.blockId, matrix: oldProof.matrixRef, rowId: oldProof.rowId, excerptKey: oldProof.excerptKey }] };
    const rebindPreview = manuscripts.authorEvidencePreview(rebindInput);
    const rebindDraft = await manuscripts.authorEvidenceSave({ ...rebindInput, previewHash: rebindPreview.previewHash, requestId: "opinion-author-rebind" });
    const rebound = await adopt(rebindDraft, "opinion-author-adopt-rebind");
    const changed = compareAuthorManuscripts({ base: after.identity, after: rebound.identity, baseDocument: after.adopted.manuscript, afterDocument: rebound.adopted.manuscript });
    expect(changed.map(item => item.fact.kind).sort()).toEqual(["citation_added", "citation_removed"]);
    expect(changed.every(item => item.fact.blockId === "citation-only-block")).toBe(true);
    expect(authorFactCurrent(replaced, after.adopted.manuscript, rebound.adopted.manuscript)).toBe(false);
    expect(authorFactCurrent(kept, after.adopted.manuscript, rebound.adopted.manuscript)).toBe(true);
    const remainingText = text.map(item => item.fact).filter(item => item.kind === "text_change");
    expect(remainingText.every(item => authorFactCurrent(item, after.adopted.manuscript, rebound.adopted.manuscript))).toBe(true);

    // Alter one exact text change, at the same length, leaving its sibling and
    // all selected citation relations in place.
    const firstChange = required(remainingText.find(item => item.afterText && item.afterText.text.length > 0));
    const selectedRange = required(firstChange.afterText), priorText = required(rebound.adopted.manuscript.sections.flatMap(section => section.blocks).find(block => block.id === firstChange.blockId)).text;
    const alteredText = priorText.slice(0, selectedRange.start) + "X".repeat(selectedRange.text.length) + priorText.slice(selectedRange.end);
    const alteredDraft = await manuscripts.save({ manuscriptId: rebound.identity.manuscriptId, draftId: rebound.identity.draftId,
      requestId: "opinion-author-change-only-one", edits: [{ blockId: firstChange.blockId, text: alteredText }] });
    const altered = await adopt(alteredDraft, "opinion-author-adopt-one-change");
    expect(authorFactCurrent(firstChange, after.adopted.manuscript, altered.adopted.manuscript)).toBe(false);
    expect(remainingText.filter(item => item !== firstChange).every(item => authorFactCurrent(item, after.adopted.manuscript, altered.adopted.manuscript))).toBe(true);
    expect(authorFactCurrent(kept, after.adopted.manuscript, altered.adopted.manuscript)).toBe(true);

    // A new empty author block has a missing baseline, not a fabricated text
    // replacement. This distinction remains explicit in the comparison.
    const addedEmptyDraft = await manuscripts.save({ manuscriptId: altered.identity.manuscriptId, draftId: altered.identity.draftId,
      requestId: "opinion-author-add-empty", document: { ...altered.adopted.manuscript,
        sections: altered.adopted.manuscript.sections.map(section => section.id === introduction.id
          ? { ...section, blocks: [...section.blocks, prose("new-empty-author-block", "")] } : section) } });
    const addedEmpty = await adopt(addedEmptyDraft, "opinion-author-adopt-empty");
    const emptyChanges = compareAuthorManuscripts({ base: altered.identity, after: addedEmpty.identity, baseDocument: altered.adopted.manuscript, afterDocument: addedEmpty.adopted.manuscript });
    expect(emptyChanges).toHaveLength(1);
    expect(emptyChanges[0]?.fact).toMatchObject({ kind: "text_change", blockId: "new-empty-author-block", before: null, afterText: { start: 0, end: 0, text: "" } });

    const removedRelation = required(changed.map(item => item.fact).find(item => item.kind === "citation_removed"));
    const deletedBlockDraft = await manuscripts.save({ manuscriptId: addedEmpty.identity.manuscriptId, draftId: addedEmpty.identity.draftId,
      requestId: "opinion-author-remove-block", document: { ...addedEmpty.adopted.manuscript,
        sections: addedEmpty.adopted.manuscript.sections.map(section => section.id === discussion.id
          ? { ...section, blocks: section.blocks.filter(item => item.id !== "citation-only-block") } : section) } });
    const deletedBlock = await adopt(deletedBlockDraft, "opinion-author-adopt-remove-block");
    expect(authorFactCurrent(removedRelation, rebound.adopted.manuscript, deletedBlock.adopted.manuscript)).toBe(false);
  } finally { await f.close(); }
});
