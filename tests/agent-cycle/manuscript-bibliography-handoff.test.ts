import { expect, it } from "vitest";
import {
  importBibliography,
  kernelHash,
  manuscriptReferenceId,
  type ManuscriptCitation,
} from "@sestina/research";
import { KernelManuscriptHandoff, KernelManuscripts } from "@sestina/core";
import { agentFixture } from "./agent-fixture.js";

function required<T>(value: T | undefined | null, label: string): T {
  if (value === undefined || value === null) throw new Error(`fixture_value_missing:${label}`);
  return value;
}

it("offers an explicit standard export of only cited adopted bibliography entries and records provenance", async () => {
  const fixture = await agentFixture();
  try {
    const uncitedImport = importBibliography("bibtex", "@article{shared, title={A distinct uncited record}, author={Other, Author}, journal={Synthetic Journal}, year={2025}, doi={10.1234/uncited}}"),
      imported = importBibliography("csl-json", JSON.stringify([{
        id: "shared", type: "article-journal", title: "The cited synthetic record",
        author: [{ given: "Ming", family: "Wang" }, { literal: "Research Group" }],
        "container-title": "Synthetic Journal", issued: { "date-parts": [[2024, 3]] }, volume: "2", issue: "1", page: "4-9",
        DOI: "10.1234/cited", "custom-extension": "retained in the exact source entry",
      }]), uncitedImport.entries);
    const citedEntry = required(imported.entries.find(entry => entry.title === "The cited synthetic record"), "cited_entry"),
      uncitedEntry = required(imported.entries.find(entry => entry.title === "A distinct uncited record"), "uncited_entry");
    expect(imported.conflicts.some(conflict => conflict.kind === "citekey_conflict" && conflict.entryIds.includes(citedEntry.id) && conflict.entryIds.includes(uncitedEntry.id))).toBe(true);

    const bibliographyCandidate = await fixture.k.intakeMaterial({ requestId: "bibliography-handoff-bundle", name: "本稿书目.json", mode: "text", text: JSON.stringify(imported) }, fixture.cap),
      bibliographyReview = fixture.k.createReview("Adopt synthetic bibliography for handoff test", fixture.cap),
      ready = await fixture.k.skipAssessment(bibliographyReview.id, bibliographyReview.version, fixture.cap),
      prepared = fixture.k.prepareEffect(ready.id, ready.version, { kind: "register_material", candidateId: bibliographyCandidate.id, reason: "Adopt this synthetic bibliography bundle" }, fixture.cap),
      bibliographyEffect = required(prepared.effectDraft, "bibliography_effect"),
      bibliographyReceipt = fixture.k.commitEffect(prepared.id, prepared.version, bibliographyEffect.previewHash,
        required(bibliographyEffect.authorityCommandId, "bibliography_command"), fixture.cap),
      bibliographyArtifact = required(fixture.k.materials(fixture.cap).artifacts.find(artifact =>
        artifact.revisions.some(revision => revision.managedMaterial?.candidateId === bibliographyCandidate.id)), "bibliography_artifact"),
      bibliographyRevision = required(bibliographyArtifact.revisions.find(revision => revision.managedMaterial?.candidateId === bibliographyCandidate.id), "bibliography_revision");
    expect(bibliographyReceipt.id).toBeTruthy();

    const manuscripts = new KernelManuscripts(fixture.k.database, fixture.k.projectId),
      created = await manuscripts.create({ requestId: "bibliography-handoff-manuscript", title: "Synthetic source correspondence", language: "en",
        selected: { briefVersionId: null, design: null, literature: null, results: null, reproductionReportId: null } }),
      sourceRef = { ...required(fixture.source.sourceRef, "source_ref"), revisionId: required(fixture.source.sourceRef?.revisionId, "source_revision") },
      quote = fixture.source.text.slice(0, 28),
      abstract = required(created.manuscript.sections.find(section => section.kind === "abstract"), "abstract"),
      body = required(abstract.blocks[0], "abstract_block"),
      citation: ManuscriptCitation = {
        sourceKey: `${sourceRef.artifactId}:${sourceRef.revisionId}:${sourceRef.fragmentId}`,
        start: 0,
        end: quote.length,
        quote,
        sourceRef,
        locator: { ...sourceRef.locator, start: sourceRef.locator.start, end: sourceRef.locator.start + quote.length },
        manuscriptLocation: { sectionId: abstract.id, blockId: body.id, offset: 0 },
      },
      manuscriptId = created.manuscript.manuscriptId,
      draftId = "md_bibliography_handoff_source",
      sourceCitationId = manuscriptReferenceId(sourceRef),
      seededDocument = {
        ...created.manuscript,
        draftId,
        parentDraftId: created.manuscript.draftId,
        previousDraftId: created.manuscript.draftId,
        version: created.manuscript.version + 1,
        references: [{ id: sourceCitationId, sourceRef, sourceName: fixture.source.material.name, title: null, authors: [], year: null, doi: null,
          missingFields: ["author", "year", "doi", "title"] }],
        sections: created.manuscript.sections.map(section => section.id !== abstract.id ? section : { ...section, blocks: section.blocks.map(block =>
          block.id !== body.id ? block : { ...block, text: "The source is quoted in this synthetic manuscript.", basis: "source_fact", sourceRefs: [sourceRef], citations: [citation] }) }),
      },
      draftCandidate = await manuscripts.materials.intake({ requestId: `manuscript:draft:${manuscriptId}:${draftId}`, name: "合成稿件.json", mode: "text", text: JSON.stringify(seededDocument) }),
      sourceDraft = manuscripts.read({ manuscriptId, draftId });
    expect(draftCandidate.material.name).toBe("合成稿件.json");

    const selections = [{ referenceId: sourceCitationId, bibliographyArtifactId: bibliographyArtifact.id,
      bibliographyRevisionId: bibliographyRevision.id, entryId: citedEntry.id, reason: "The author confirmed this exact record matches the source file" }],
      bindingPreview = manuscripts.bibliographyPreview({ manuscriptId, draftId, selections }),
      boundDraft = await manuscripts.bibliographySave({ manuscriptId, draftId, requestId: "save-bibliography-binding-for-handoff", previewHash: bindingPreview.previewHash, selections }),
      adoptionPreview = await fixture.k.manuscriptPrepareAdoption({ manuscriptId, draftId: boundDraft.manuscript.draftId, previewHash: boundDraft.previewHash,
        requestId: "adopt-bibliography-bound-manuscript", reason: "Adopt the exact user confirmed citation relation", target: null }, fixture.cap),
      adoptionEffect = required(adoptionPreview.review.effectDraft, "manuscript_adoption_effect"),
      manuscriptReceipt = fixture.k.commitEffect(adoptionPreview.review.id, adoptionPreview.review.version, adoptionEffect.previewHash,
        required(adoptionEffect.authorityCommandId, "manuscript_adoption_command"), fixture.cap),
      adopted = await fixture.k.manuscriptRecordAdoption({ manuscriptId, draftId: boundDraft.manuscript.draftId, receiptId: manuscriptReceipt.id }, fixture.cap),
      adoption = required(adopted.adoption, "manuscript_adoption"),
      handoff = new KernelManuscriptHandoff(fixture.k.database, fixture.k.projectId),
      input = { manuscriptId, draftId: boundDraft.manuscript.draftId, artifactId: adoption.artifactId, revisionId: adoption.revisionId, attachments: [] },
      preview = handoff.preview(input);

    const bibliographyChoice = preview.choices.find(choice => choice.selection.kind === "bibliography" && choice.selection.format === "bibtex");
    const bibliographySelection = bibliographyChoice?.selection;
    if (bibliographySelection?.kind !== "bibliography") throw new Error("bibliography_export_choice_missing");
    const risChoice = preview.choices.find(choice => choice.selection.kind === "bibliography" && choice.selection.format === "ris"),
      cslChoice = preview.choices.find(choice => choice.selection.kind === "bibliography" && choice.selection.format === "csl-json"),
      cslSelection = cslChoice?.selection;
    if (cslSelection?.kind !== "bibliography") throw new Error("csl_export_choice_missing");
    expect(bibliographySelection.entryIds).toEqual([citedEntry.id]);
    expect(bibliographyChoice?.relation).toContain("CSL JSON -> BibTeX");
    expect(bibliographyChoice?.relation).toContain("structured personal/group author distinctions, detailed dates and extension fields may be lost");
    expect(risChoice?.relation).toContain("CSL JSON -> RIS");
    expect(cslChoice?.relation).toContain("No cross-format conversion");
    expect(cslChoice?.relation).toContain("retain their original entry text and context");
    expect(preview.files.some(file => file.name.endsWith(".bib"))).toBe(false);
    expect(preview.bibliographyRecords).toMatchObject([{
      referenceId: sourceCitationId,
      sourceRef,
      binding: { artifactId: bibliographyArtifact.id, revisionId: bibliographyRevision.id, adoptionReceiptId: bibliographyReceipt.id,
        entryId: citedEntry.id, entryDigest: citedEntry.contentDigest },
      identityStatus: "researcher_confirmed",
      contentSupport: "not_established",
    }]);

    const withBibliography = handoff.preview({ ...input, attachments: [bibliographySelection, cslSelection] }),
      bibliographyFile = required(withBibliography.files.find(file => file.name.endsWith(".bib")), "cited_bibliography_file"),
      cslFile = required(withBibliography.files.find(file => file.name.startsWith("附件/") && file.name.endsWith(".json")), "same_format_csl_file"),
      indexFile = required(withBibliography.files.find(file => file.name === "来源与运行索引.json"), "handoff_index");
    if (bibliographyFile.encoding !== "utf8" || cslFile.encoding !== "utf8" || indexFile.encoding !== "utf8") throw new Error("unexpected_handoff_binary_file");
    expect(bibliographyFile.text).toContain("The cited synthetic record");
    expect(bibliographyFile.text).not.toContain("A distinct uncited record");
    expect(bibliographyFile.text).toContain(citedEntry.title ?? "");
    expect(cslFile.text).toContain(citedEntry.original);
    expect(cslFile.text).not.toContain("A distinct uncited record");
    const index = JSON.parse(indexFile.text) as { schemaVersion: string; references: unknown[]; attachments: { kind?: string; format?: string; relation: string }[]; bibliographyRecords: { binding: { entryId: string }; projection: { rawFields: Record<string, unknown> } }[] };
    expect(index.schemaVersion).toBe("1.1.0");
    expect(index.bibliographyRecords[0]?.binding.entryId).toBe(citedEntry.id);
    expect(index.bibliographyRecords[0]?.projection.rawFields).toMatchObject({ title: "The cited synthetic record", DOI: "10.1234/cited", "custom-extension": "retained in the exact source entry" });
    expect(index.attachments.find(item => item.kind === "bibliography" && item.format === "bibtex")?.relation).toContain("Raw fields remain in the handoff source index");
    expect(index.attachments.find(item => item.kind === "bibliography" && item.format === "csl-json")?.relation).toContain("library-level conflicts are resolved");
    expect(kernelHash(index.references)).toBe(kernelHash(withBibliography.bibliographyRecords.map(record => ({
      id: record.referenceId, sourceRef: record.sourceRef, sourceName: record.sourceName,
      title: record.projection?.title ?? null, authors: record.projection?.authors ?? [], year: record.projection?.year ?? null,
      doi: record.projection?.doi ?? null, missingFields: record.missingFields,
      bibliographyBinding: record.binding ?? undefined, bibliographyProjection: record.projection ?? undefined,
    }))));
    expect(() => handoff.preview({ ...input, attachments: [{ ...bibliographySelection, entryIds: [citedEntry.id, uncitedEntry.id] }] })).toThrow();
    expect(sourceDraft.manuscript.references[0]?.bibliographyBinding).toBeUndefined();
  } finally {
    await fixture.close();
  }
});
