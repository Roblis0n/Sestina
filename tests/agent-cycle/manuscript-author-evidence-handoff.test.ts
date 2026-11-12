import { expect, it } from "vitest";
import { KernelManuscriptHandoff } from "@sestina/core";
import { manuscriptAuthorEvidenceFixture } from "./manuscript-author-evidence-fixture.js";

function required<T>(value: T | undefined | null): T {
  if (value == null) throw new Error("missing_synthetic_fixture");
  return value;
}

it("delivers only the selected matrix rows and their exact citation-to-bibliography relations", async () => {
  const fixture = await manuscriptAuthorEvidenceFixture();
  try {
    const { manuscripts, evidence, matrix, kernel, cap } = fixture;
    const created = await manuscripts.create({ requestId: "author-handoff-create", title: "Author evidence handoff", language: "en",
      selected: { briefVersionId: null, design: null, literature: null, results: null, reproductionReportId: null } });
    const intro = required(created.manuscript.sections.find(section => section.kind === "introduction"));
    const discussion = required(created.manuscript.sections.find(section => section.kind === "discussion"));
    const firstBlock = required(intro.blocks[0]), secondBlock = required(discussion.blocks[0]);
    const authored = await manuscripts.save({ manuscriptId: created.manuscript.manuscriptId, draftId: created.manuscript.draftId, requestId: "author-handoff-write",
      edits: [{ blockId: firstBlock.id, text: "These two observations may relate, but do not establish a universal effect." },
        { blockId: secondBlock.id, text: "The appendix adds a separate qualification." }] });
    const choices = evidence.choices({ matrix });
    const excerpt = (rowId: string, text: string) => required(required(choices.rows.find(row => row.rowId === rowId)).excerpts.find(item => item.quote === text));
    const first = excerpt("first-row", "First observation"), second = excerpt("second-row", "Second observation"), appendix = excerpt("appendix-row", "Supplementary observation");
    const request = { manuscriptId: authored.manuscript.manuscriptId, draftId: authored.manuscript.draftId, textKind: "synthesis" as const,
      relationReason: "The researcher relates the selected observations and records their limitations.", selections: [
        { blockId: firstBlock.id, matrix, rowId: "first-row", excerptKeys: [first.excerptKey], reason: "Use the first work's observation" },
        { blockId: firstBlock.id, matrix, rowId: "second-row", excerptKeys: [second.excerptKey], reason: "Use the distinct second work" },
        { blockId: secondBlock.id, matrix, rowId: "appendix-row", excerptKeys: [appendix.excerptKey], reason: "Use the first work's appendix" },
      ] };
    const preview = manuscripts.authorEvidencePreview(request);
    const bound = await manuscripts.authorEvidenceSave({ ...request, previewHash: preview.previewHash, requestId: "author-handoff-bind" });
    const adoptionReview = await kernel.manuscriptPrepareAdoption({ manuscriptId: request.manuscriptId, draftId: bound.manuscript.draftId,
      previewHash: bound.previewHash, requestId: "author-handoff-adopt", reason: "Adopt these authored passages", target: null }, cap);
    const effect = required(adoptionReview.review.effectDraft);
    const receipt = kernel.commitEffect(adoptionReview.review.id, adoptionReview.review.version, effect.previewHash, required(effect.authorityCommandId), cap);
    const adopted = await kernel.manuscriptRecordAdoption({ manuscriptId: request.manuscriptId, draftId: bound.manuscript.draftId, receiptId: receipt.id }, cap);
    const adoption = required(adopted.adoption), handoff = new KernelManuscriptHandoff(kernel.database, kernel.projectId);
    const handoffInput = { manuscriptId: request.manuscriptId, draftId: bound.manuscript.draftId, artifactId: adoption.artifactId, revisionId: adoption.revisionId, attachments: [] };
    const handoffPreview = handoff.preview(handoffInput);
    const indexFile = required(handoffPreview.files.find(file => file.name === "来源与运行索引.json"));
    if (indexFile.encoding === "base64") throw new Error("unexpected_binary_index");
    const index = JSON.parse(indexFile.text) as { authorEvidenceRows: { rowId: string; note: string; interpretation: string; unverified: string[];
      uses: { referenceId: string; quote: string; sourceRef: { artifactId: string }; materialPart: string; relationReason: string; confirmationReason: string }[] }[] };
    expect(index.authorEvidenceRows.map(row => row.rowId)).toEqual(["first-row", "second-row", "appendix-row"]);
    expect(index.authorEvidenceRows[0]).toMatchObject({ note: "Author summary", interpretation: "All populations benefit", unverified: ["author_interpretation_not_verified"],
      uses: [{ quote: "First observation", sourceRef: { artifactId: fixture.material.artifactId }, materialPart: "full_text", confirmationReason: "Use the first work's observation" }] });
    expect(index.authorEvidenceRows[1]?.uses[0]).toMatchObject({ quote: "Second observation", sourceRef: { artifactId: fixture.material.artifactId }, confirmationReason: "Use the distinct second work" });
    expect(index.authorEvidenceRows[2]?.uses[0]).toMatchObject({ quote: "Supplementary observation", sourceRef: { artifactId: fixture.appendix.artifactId }, materialPart: "appendix" });
    expect(index.authorEvidenceRows[0]?.uses[0]?.referenceId).toBe(index.authorEvidenceRows[2]?.uses[0]?.referenceId);
    expect(index.authorEvidenceRows[0]?.uses[0]?.referenceId).not.toBe(index.authorEvidenceRows[1]?.uses[0]?.referenceId);
    expect(indexFile.text).not.toContain("Other unselected sentence");
    expect(indexFile.text).not.toContain("abstract alone");
    expect(handoffPreview.files.some(file => file.name.startsWith("附件/"))).toBe(false);
    const bibChoice = required(handoffPreview.choices.find(choice => choice.selection.kind === "bibliography" && choice.selection.format === "bibtex"));
    if (bibChoice.selection.kind !== "bibliography") throw new Error("expected_bibliography_selection");
    expect(bibChoice.selection.entryIds).toEqual([fixture.first.id, fixture.second.id]);
    const withBibliography = handoff.preview({ ...handoffInput, attachments: [bibChoice.selection] });
    const bibliography = required(withBibliography.files.find(file => file.name.endsWith(".bib")));
    if (bibliography.encoding === "base64") throw new Error("unexpected_binary_bibliography");
    expect(bibliography.text).toContain("First work");
    expect(bibliography.text).toContain("Second work");
    expect(bibliography.text).not.toContain("Other unselected sentence");

    // An externally edited author paragraph retains its selected quotations,
    // while the previous text-to-evidence correspondence requires review.
    const markdown = required(handoffPreview.files.find(file => file.name === "研究稿件.md"));
    if (markdown.encoding === "base64") throw new Error("unexpected_binary_markdown");
    const oldText = "These two observations may relate, but do not establish a universal effect.";
    const revisedText = "These two observations may relate across populations, but do not establish a universal effect.";
    const imported = await manuscripts.externalImport({ manuscriptId: request.manuscriptId, baselineDraftId: adopted.manuscript.draftId,
      baselineReceiptId: adoption.receiptId, format: "markdown", name: "author-evidence-edited.md", requestId: "author-evidence-external-import" },
      Buffer.from(markdown.text.replace(oldText, revisedText)));
    const comparison = manuscripts.externalCompare({ candidateId: imported.snapshot.candidateId });
    expect(comparison.blocks.find(block => block.blockId === firstBlock.id)?.status).toBe("external_only");
    const saved = await manuscripts.externalSave({ candidateId: imported.snapshot.candidateId, expectedHeadDraftId: comparison.head.draftId,
      previewHash: comparison.previewHash, requestId: "author-evidence-external-save", resolutions: [{ sectionId: intro.id, blockId: firstBlock.id, choice: "external" }] });
    const edited = required(saved.read).manuscript.sections.flatMap(section => section.blocks).find(block => block.id === firstBlock.id);
    const original = adopted.manuscript.sections.flatMap(section => section.blocks).find(block => block.id === firstBlock.id);
    expect(edited).toMatchObject({ text: revisedText, authorEvidence: { supportStatus: "needs_review" }, bindingStatus: "unverified", updateStatus: "review_required" });
    expect(edited?.citations).toEqual(original?.citations);
  } finally { await fixture.close(); }
});
