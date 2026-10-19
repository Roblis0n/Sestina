import { expect, it } from "vitest";
import { KernelManuscripts, manuscriptReferenceId, parseManuscriptDraftPayload } from "@sestina/core";
import { WORKFLOW_TOOL_LIMITS, type AgentScope, type WorkflowInput } from "@sestina/core";
import { ToolBroker } from "@sestina/application";
import {
  parseMaterialSourceRef,
  renderManuscriptMarkdown,
  type MaterialSourceRef,
  type ManuscriptBlock,
  type ManuscriptDocument,
  type ManuscriptSection,
  type ResultsNumericBinding,
  type ResultsSourceProjection,
  type ResultsSourceRef,
} from "@sestina/research";
import { agentFixture } from "./agent-fixture.js";

const theorySelection = {
  briefVersionId: null,
  design: null,
  literature: null,
  results: null,
  reproductionReportId: null,
};

function requiredSection(document: ManuscriptDocument, kind: ManuscriptSection["kind"]): ManuscriptSection {
  const section = document.sections.find((item) => item.kind === kind);
  if (!section) throw Error(`manuscript_${kind}_section_missing`);
  return section;
}

function requiredBlock(section: ManuscriptSection, index = 0): ManuscriptBlock {
  const block = section.blocks[index];
  if (!block) throw Error(`manuscript_${section.kind}_block_missing`);
  return block;
}

it("rejects model edits outside the explicitly frozen manuscript block scope", () => {
  const payload = {
    schemaVersion: "1.0.0",
    kind: "manuscript_draft",
    workflowRevision: 1,
    blocks: [{ id: "abstract-block", text: "A bounded theoretical comparison.", editKind: "expression" }],
  };
  expect(() => parseManuscriptDraftPayload(payload, {
    workflowRevision: 1,
    blockIds: ["introduction-block"],
    editKind: "expression",
  })).toThrow();
});

it("keeps stable block identities and author text across reorder, reopen and adoption", async () => {
  const f = await agentFixture();
  try {
    const manuscripts = new KernelManuscripts(f.k.database, f.k.projectId);
    const created = await manuscripts.create({
      requestId: "manuscript-theory-only",
      title: "Comparing bounded theoretical arguments",
      language: "en",
      selected: theorySelection,
    });
    const methodsBlocks = requiredSection(created.manuscript, "methods").blocks, resultsBlocks = requiredSection(created.manuscript, "results").blocks;
    expect(methodsBlocks.some((block) => block.basis === "missing" && block.text.includes("plan"))).toBe(true);
    expect(resultsBlocks.some((block) => block.basis === "missing")).toBe(true);

    const abstract = created.manuscript.sections.find((section) => section.kind === "abstract");
    if (!abstract?.blocks[0]) throw Error("manuscript_abstract_placeholder_missing");
    const abstractBlockId = abstract.blocks[0].id;
    expect(() => manuscripts.draftInput({ manuscriptId: created.manuscript.manuscriptId, draftId: created.manuscript.draftId,
      blockIds: [abstractBlockId], contextBlockIds: [], editKind: "expression", instruction: "Write an abstract from the current body",
      selectedSources: [], selectedResults: [], confirmed: true })).toThrow("abstract_body_context_required");
    const discussion = created.manuscript.sections.find((section) => section.kind === "discussion")?.blocks[0];
    if (!discussion) throw Error("manuscript_discussion_placeholder_missing");
    const authored = await manuscripts.save({
      manuscriptId: created.manuscript.manuscriptId,
      draftId: created.manuscript.draftId,
      requestId: "manuscript-author-edit",
      edits: [{ blockId: abstract.blocks[0].id, text: "This paper compares a bounded set of arguments without claiming empirical effects." },
        { blockId: discussion.id, text: "The comparison distinguishes conceptual premises from empirical observations; its claims remain bounded by the selected arguments." }],
      sectionOrder: [...created.manuscript.sections.map((section) => section.id)].reverse(),
    });
    expect(authored.manuscript.sections.map((section) => section.id)).toEqual(
      [...created.manuscript.sections.map((section) => section.id)].reverse(),
    );
    const abstractInput = manuscripts.draftInput({ manuscriptId: authored.manuscript.manuscriptId, draftId: authored.manuscript.draftId,
      blockIds: [abstract.blocks[0].id], contextBlockIds: [discussion.id], editKind: "expression", instruction: "Summarize the selected current body only",
      selectedSources: [], selectedResults: [], confirmed: true });
    expect(abstractInput.workflow.config.draftId).toBe(authored.manuscript.draftId);
    expect(abstractInput.workflow.config.contextBlocks[0]?.id).toBe(discussion.id);
    const reopened = new KernelManuscripts(f.k.database, f.k.projectId).read({
      manuscriptId: created.manuscript.manuscriptId,
      draftId: authored.manuscript.draftId,
    });
    expect(reopened.manuscript.sections.flatMap((section) => section.blocks).find((block) => block.id === abstract.blocks[0]?.id)?.text)
      .toContain("without claiming empirical effects");
    expect(reopened.markdown).toContain("## Abstract");

    const prepared = await f.k.manuscriptPrepareAdoption({
      manuscriptId: created.manuscript.manuscriptId,
      draftId: authored.manuscript.draftId,
      previewHash: authored.previewHash,
      requestId: "manuscript-adopt-theory",
      reason: "Register this locally authored theoretical manuscript.",
      target: null,
    }, f.cap);
    const review = prepared.review;
    const effect = review.effectDraft;
    if (!effect?.authorityCommandId) throw Error("manuscript_review_effect_missing");
    expect(effect.payload).toMatchObject({ kind: "register_material", artifactKind: "manuscript" });
    const receipt = f.k.commitEffect(review.id, review.version, effect.previewHash, effect.authorityCommandId, f.cap);
    const adopted = await f.k.manuscriptRecordAdoption({
      manuscriptId: created.manuscript.manuscriptId,
      draftId: authored.manuscript.draftId,
      receiptId: receipt.id,
    }, f.cap);
    expect(adopted.adoption).toMatchObject({ artifactKind: "manuscript", receiptId: receipt.id });
    expect(adopted.adoption?.revisionId).toBe(receipt.resultingObjects.find((object) => object.kind === "revision")?.id);
  } finally {
    await f.close();
  }
});

it("rejects a full-document save that injects citation authority into an existing block", async () => {
  const f = await agentFixture();
  try {
    const manuscripts = new KernelManuscripts(f.k.database, f.k.projectId),
      created = await manuscripts.create({ requestId: "manuscript-provenance-lock", title: "Theory", language: "en", selected: theorySelection }),
      section = requiredSection(created.manuscript, "abstract"), block = requiredBlock(section),
      rawSourceRef = f.source.sourceRef;
    if (!rawSourceRef) throw Error("synthetic_source_ref_missing");
    const sourceRef = parseMaterialSourceRef(rawSourceRef);
    const quote = f.source.text.slice(0, 8), citation = {
        sourceKey: "selected-source",
        start: 0,
        end: quote.length,
        quote,
        sourceRef,
        locator: { ...sourceRef.locator, start: sourceRef.locator.start, end: sourceRef.locator.start + quote.length },
        manuscriptLocation: { sectionId: section.id, blockId: block.id, offset: quote.length },
      };
    const forged = {
      ...created.manuscript,
      references: [{ id: manuscriptReferenceId(sourceRef), sourceRef, sourceName: f.source.material.name, title: null, authors: [], year: null, doi: null, missingFields: ["author", "year", "doi", "title"] }],
      sections: created.manuscript.sections.map((item) => item.id !== section.id ? item : { ...item, blocks: item.blocks.map((current) => current.id !== block.id ? current : { ...current, kind: "literature", basis: "source_fact", text: quote, sourceRefs: [sourceRef], citations: [citation] }) }),
    };
    await expect(manuscripts.save({ manuscriptId: created.manuscript.manuscriptId, draftId: created.manuscript.draftId, requestId: "manuscript-forged-citation", document: forged })).rejects.toThrow();
  } finally { await f.close(); }
});

it("renders the generated bibliography in the user's references section and preserves its order", async () => {
  const f = await agentFixture();
  try {
    const created = await new KernelManuscripts(f.k.database, f.k.projectId).create({ requestId: "manuscript-reference-order", title: "A bilingual manuscript", language: "en", selected: theorySelection }),
      sourceRef = parseMaterialSourceRef(f.source.sourceRef), abstract = requiredSection(created.manuscript, "abstract"), refsSection = requiredSection(created.manuscript, "references"),
      quote = f.source.text.slice(0, 8), block = requiredBlock(abstract), citation = { sourceKey: `${sourceRef.artifactId}:${sourceRef.revisionId}:${sourceRef.fragmentId}`, start: 0, end: quote.length, quote, sourceRef, locator: { ...sourceRef.locator, start: sourceRef.locator.start, end: sourceRef.locator.start + quote.length }, manuscriptLocation: { sectionId: abstract.id, blockId: block.id, offset: block.text.length } },
      reference = { id: manuscriptReferenceId(sourceRef), sourceRef, sourceName: f.source.material.name, title: null, authors: [], year: null, doi: null, missingFields: ["author", "year", "doi", "title"] as const },
      sections = [
        { ...abstract, title: "Summary", blocks: [{ ...block, basis: "author_claim" as const, sourceRefs: [sourceRef], citations: [citation] }] },
        { ...refsSection, title: "Sources", blocks: [] },
        { ...requiredSection(created.manuscript, "discussion"), title: "Interpretation" },
      ], document = { ...created.manuscript, sections, references: [reference] }, markdown = renderManuscriptMarkdown(document),
      withoutReferences = renderManuscriptMarkdown({ ...document, sections: sections.filter((section) => section.kind !== "references") });
    expect(markdown.indexOf("## Summary")).toBeLessThan(markdown.indexOf("## Sources"));
    expect(markdown.indexOf("## Sources")).toBeLessThan(markdown.indexOf("## Interpretation"));
    expect(markdown).toContain("## Sources\n\n[1]");
    expect(markdown.match(/^## References$/gm)).toBeNull();
    expect(withoutReferences).toContain("## Required citation records (generated from cited sources)");
    expect(withoutReferences.match(/^## Required citation records/gm)).toHaveLength(1);
  } finally { await f.close(); }
});

it("adopts canonical refreshed Results bindings while requiring calibration for preserved author values", async () => {
  const f = await agentFixture();
  try {
    const manuscripts = new KernelManuscripts(f.k.database, f.k.projectId),
      created = await manuscripts.create({ requestId: "manuscript-results-refresh", title: "Results refresh", language: "en", selected: theorySelection }),
      binding = (id: string, sourceId: string, value: number): ResultsNumericBinding => ({
        id,
        sourceId,
        fieldPath: "summary.mean",
        metric: "mean",
        group: null,
        rawValue: value,
        displayValue: String(value),
        displayRule: "integer",
        denominator: { metric: "nonmissingRows", value: 2 },
        sampleDefinition: "All records with observed values",
        variable: "value",
        meaning: "Observed value",
        unit: null,
        methodConditions: { methodId: "descriptive-statistics", methodVersion: "1.0.0", missing: "exclude_value_keep_record", duplicates: "keep_all" },
      }),
      source = (sourceId: string): ResultsSourceProjection => ({
        sourceId,
        ref: { sourceKind: "analysis-job", projectId: f.k.projectId, runId: `run-${sourceId}` } as unknown as ResultsSourceRef,
      } as ResultsSourceProjection),
      oldSource = source("source-old"), newSource = source("source-new"),
      oldBinding = binding("binding-old", oldSource.sourceId, 2), newBinding = binding("binding-new", newSource.sourceId, 3),
      oldRevisionId = "rrev_old", newRevisionId = "rrev_new",
      oldSourceBlock = { id: "results-row", selected: true, sourceIds: [oldSource.sourceId], bindingIds: [oldBinding.id], text: "Mean: 2", kind: "observation", bindingStatus: "verified", updateStatus: "current" },
      newSourceBlock = { id: "results-row", selected: true, sourceIds: [newSource.sourceId], bindingIds: [newBinding.id], text: "Mean: 3", kind: "observation", bindingStatus: "verified", updateStatus: "current" },
      stubResults = (sourceBlock: typeof oldSourceBlock, projection: ResultsSourceProjection, resultBinding: ResultsNumericBinding) => ({
        document: { blocks: [sourceBlock], sources: [projection], bindings: [resultBinding] },
      }),
      internals = manuscripts as unknown as {
        readResultsMaterial(ref: { artifactId: string; revisionId: string }): { results: ReturnType<typeof stubResults> };
        resultReplacement(doc: ManuscriptDocument, previous: ManuscriptBlock, materialRef: { artifactId: string; revisionId: string }): ManuscriptBlock;
      };
    internals.readResultsMaterial = (ref) => ({ results: ref.revisionId === oldRevisionId ? stubResults(oldSourceBlock, oldSource, oldBinding) : stubResults(newSourceBlock, newSource, newBinding) });
    const abstract = created.manuscript.sections.find((section) => section.kind === "abstract");
    if (!abstract?.blocks[0]) throw Error("manuscript_results_test_block_missing");
    const previous: ManuscriptBlock = {
      ...abstract.blocks[0],
      kind: "results",
      basis: "executed_fact",
      text: oldSourceBlock.text,
      resultRefs: [oldSource.ref],
      resultSources: [oldSource],
      bindings: [oldBinding],
      bindingStatus: "verified",
      updateStatus: "current",
      sourceBlockId: oldSourceBlock.id,
      resultMaterialRef: { artifactId: "rart_results", revisionId: oldRevisionId },
    };
    const canonical = internals.resultReplacement(created.manuscript, previous, { artifactId: "rart_results", revisionId: newRevisionId });
    expect(canonical).toMatchObject({ text: "Mean: 3", bindingStatus: "verified", updateStatus: "current" });
    const authored = internals.resultReplacement(created.manuscript, { ...previous, text: "Mean: 99" }, { artifactId: "rart_results", revisionId: newRevisionId });
    expect(authored).toMatchObject({ text: "Mean: 99", bindingStatus: "needs_calibration", updateStatus: "needs_calibration" });
  } finally {
    await f.close();
  }
});

it("tracks and selectively relocates a citation only when the exact quote has one new source location", async () => {
  const f = await agentFixture();
  try {
    const manuscripts = new KernelManuscripts(f.k.database, f.k.projectId), sourceRef = parseMaterialSourceRef(f.source.sourceRef), created = await manuscripts.create({ requestId: "manuscript-source-version", title: "Source version tracking", language: "en", selected: theorySelection }),
      quote = "A survey observed a correlation in 120 participants.", abstract = requiredSection(created.manuscript, "abstract"), baseBlock = requiredBlock(abstract);
    const nextCandidate = await f.k.intakeMaterial({ requestId: "source-a-next-version", name: "Source-A.md", mode: "text", text: `${quote} A new version note.` }, f.cap), assessment = f.k.createReview("Append a synthetic source revision", f.cap), ready = await f.k.skipAssessment(assessment.id, assessment.version, f.cap), prepared = f.k.prepareEffect(ready.id, ready.version, { kind: "append_revision", candidateId: nextCandidate.id, artifactId: sourceRef.artifactId, expectedCurrentRevision: sourceRef.revisionId, reason: "Synthetic source update" }, f.cap), effect = prepared.effectDraft;
    if (!effect?.authorityCommandId) throw Error("source_revision_effect_missing");
    const receipt = f.k.commitEffect(prepared.id, prepared.version, effect.previewHash, effect.authorityCommandId, f.cap), nextRevisionId = receipt.resultingObjects.find((item) => item.kind === "revision")?.id;
    if (!nextRevisionId) throw Error("source_revision_missing");
    const blockId = baseBlock.id, citation = { sourceKey: `${sourceRef.artifactId}:${sourceRef.revisionId}:${sourceRef.fragmentId}`, start: 0, end: quote.length, quote, sourceRef, locator: { ...sourceRef.locator, start: sourceRef.locator.start, end: sourceRef.locator.start + quote.length }, manuscriptLocation: { sectionId: abstract.id, blockId, offset: quote.length } },
      reference = { id: manuscriptReferenceId(sourceRef), sourceRef, sourceName: f.source.material.name, title: null, authors: [], year: null, doi: null, missingFields: ["author", "year", "doi", "title"] as const }, draftId = `md_${"a".repeat(32)}`,
      document = { ...created.manuscript, draftId, parentDraftId: created.manuscript.draftId, previousDraftId: created.manuscript.draftId, version: created.manuscript.version + 1, references: [reference], sections: created.manuscript.sections.map((section) => section.id !== abstract.id ? section : { ...section, blocks: section.blocks.map((block) => block.id !== blockId ? block : { ...block, kind: "literature" as const, basis: "source_fact" as const, text: quote, sourceRefs: [sourceRef], citations: [citation] }) }) };
    await manuscripts.materials.intake({ requestId: `manuscript:draft:${document.manuscriptId}:${draftId}`, name: "研究稿件.json", mode: "text", text: JSON.stringify(document) });
    const read = manuscripts.read({ manuscriptId: document.manuscriptId, draftId }), state = read.sourceStates.find((item) => item.kind === "source");
    expect(state).toMatchObject({ selectedRevisionId: sourceRef.revisionId, currentRevisionId: nextRevisionId, state: "newer_available", blockIds: [blockId] });
    const preview = manuscripts.checkUpdates({ manuscriptId: document.manuscriptId, draftId });
    expect(preview.affectedBlockIds).toContain(blockId);
    expect(preview.proposedDocument.sections.flatMap((section) => section.blocks).find((block) => block.id === blockId)?.citations[0]).toMatchObject({ quote, sourceRef: { artifactId: sourceRef.artifactId, revisionId: nextRevisionId } });
    const updated = await manuscripts.update({ manuscriptId: document.manuscriptId, draftId, requestId: "relocate-exact-source-quote", previewHash: preview.previewHash, blockIds: [blockId], sourceChoices: [{ kind: "source", artifactId: sourceRef.artifactId, revisionId: nextRevisionId }] });
    expect(updated.manuscript.sections.flatMap((section) => section.blocks).find((block) => block.id === blockId)?.citations[0]?.sourceRef.revisionId).toBe(nextRevisionId);
    expect(updated.manuscript.selection).toEqual({ ...theorySelection, revisionEvidence: [] });
  } finally { await f.close(); }
});

it("relocates an adopted literature citation to an appended source revision and keeps its review provenance", async () => {
  const f = await agentFixture(true);
  try {
    const selectedMaterial = f.scope.materials[0];
    if (!selectedMaterial) throw Error("synthetic_fixture_missing:selected-material");
    const workflow: WorkflowInput = {
      schemaVersion: "1.0.0",
      kind: "evidence_matrix",
      revision: 1,
      config: {
        question: "所选来源支持什么观察？",
        extractionGoal: "保留精确引文及其访问范围",
        screeningRunId: null,
        confirmed: true,
        materials: [{ artifactId: selectedMaterial.artifactId, revisionId: selectedMaterial.revisionId, providedScope: "full_text" }],
      },
    };
    const scope: AgentScope = { ...f.scope, materials: [selectedMaterial], tools: ["read_source", "save_candidate"], toolLimits: WORKFLOW_TOOL_LIMITS, workflow },
      run = f.runs.create({ requestId: "adopted-literature-source-remap", projectSessionId: "session-literature-source-remap", goal: "读取所选来源并保存精确证据矩阵", scope });
    f.runs.approve(run.id, run.revision, "synthetic-user");
    const fragmentId = selectedMaterial.fragmentIds[0];
    if (!fragmentId) throw Error("synthetic_fixture_missing:selected-fragment");
    const broker = new ToolBroker(f.runs, f.runs.claim(run.id, "literature-remap-fixture")),
      read = JSON.parse((await broker.call("literature-source-read", "read_source", { artifactId: selectedMaterial.artifactId, revisionId: selectedMaterial.revisionId, fragmentId, offset: 0, limit: 6000 })).text) as { sourceKey: string; text: string; sourceRef: MaterialSourceRef };
    const row = {
      id: "evidence", materialId: selectedMaterial.artifactId, concept: "参与者报告的观察", context: "合成材料", method: "未报告随机分配", finding: "来源描述相关观察", limitations: "不足以建立因果",
      citations: [{ sourceKey: read.sourceKey, start: 0, end: read.text.length, quote: read.text }], unverified: ["合成证据，不代表科学有效性核验"],
    }, saved = JSON.parse((await broker.call("literature-matrix-save", "save_candidate", { name: "evidence-matrix.json", text: JSON.stringify({ schemaVersion: "1.0.0", kind: "evidence_matrix", workflowRevision: 1, rows: [row] }), rootHandle: scope.candidateRootHandle, sources: [read.sourceKey] })).text) as { candidateId: string },
      input = { runId: run.id, candidateId: saved.candidateId }, view = f.k.literatureRead(input, f.cap), literatureDraft = await f.k.saveLiterature({ ...input, requestId: "save-adopted-literature-source-remap", expectedDraftId: null, edits: view.rows.map((item) => ({ id: item.id, selected: true, fields: item.fields, note: "保留原文访问范围" })) }, f.cap), review = await f.k.prepareLiterature({ ...input, draftId: requiredText(literatureDraft.draftId, "literature-draft-id"), previewHash: literatureDraft.previewHash, reason: "采用合成引文作为稿件来源追溯测试", target: null }, f.cap),
      literatureEffect = review.effectDraft, literatureAuthority = requiredText(literatureEffect?.authorityCommandId, "literature-adoption-command"), literatureReceipt = f.k.commitEffect(review.id, review.version, literatureEffect?.previewHash ?? "", literatureAuthority, f.cap),
      literatureArtifact = f.k.materials(f.cap).artifacts.find((artifact) => artifact.revisions.some((revision) => revision.managedMaterial?.literature?.runId === run.id && revision.managedMaterial.literature.kind === "evidence_matrix")),
      literatureRevisionId = requiredText(literatureArtifact?.activeRevisionId, "adopted-literature-revision"), literatureArtifactId = requiredText(literatureArtifact?.id, "adopted-literature-artifact"),
      manuscripts = new KernelManuscripts(f.k.database, f.k.projectId), created = await manuscripts.create({ requestId: "source-remap-manuscript", title: "Adopted literature source update", language: "en", selected: { ...theorySelection, literature: { artifactId: literatureArtifactId, revisionId: literatureRevisionId } } }),
      block = requiredBlock(requiredSection(created.manuscript, "related_work")), oldCitation = block.citations[0], oldReference = oldCitation ? created.manuscript.references.find((reference) => reference.id === manuscriptReferenceId(oldCitation.sourceRef)) : undefined;
    if (!oldCitation || !oldReference) throw Error("adopted_literature_citation_missing");
    expect(oldReference.reviewMaterialRef).toEqual({ artifactId: literatureArtifactId, revisionId: literatureRevisionId });
    const appendedText = `A short new preface.\n\n${f.source.text}\n\nA new version note.`, nextCandidate = await f.k.intakeMaterial({ requestId: "append-source-for-literature-remap", name: "Source-A.md", mode: "text", text: appendedText }, f.cap), assessment = f.k.createReview("Append a synthetic source revision for literature remapping", f.cap), ready = await f.k.skipAssessment(assessment.id, assessment.version, f.cap), sourceReview = f.k.prepareEffect(ready.id, ready.version, { kind: "append_revision", candidateId: nextCandidate.id, artifactId: oldCitation.sourceRef.artifactId, expectedCurrentRevision: oldCitation.sourceRef.revisionId, reason: "核验已采用综述中的同句唯一重定位" }, f.cap), sourceEffect = sourceReview.effectDraft,
      sourceAuthority = requiredText(sourceEffect?.authorityCommandId, "source-remap-authority"), sourceReceipt = f.k.commitEffect(sourceReview.id, sourceReview.version, sourceEffect?.previewHash ?? "", sourceAuthority, f.cap), nextRevisionId = requiredText(sourceReceipt.resultingObjects.find((object) => object.kind === "revision")?.id, "source-remap-revision"),
      preview = manuscripts.checkUpdates({ manuscriptId: created.manuscript.manuscriptId, draftId: created.manuscript.draftId }), proposedBlock = preview.proposedDocument.sections.flatMap((section) => section.blocks).find((candidate) => candidate.id === block.id);
    expect(literatureReceipt.resultingObjects.some((object) => object.kind === "revision" && object.id === literatureRevisionId)).toBe(true);
    expect(preview.affectedBlockIds).toContain(block.id);
    expect(proposedBlock?.citations[0]).toMatchObject({ quote: oldCitation.quote, sourceRef: { artifactId: oldCitation.sourceRef.artifactId, revisionId: nextRevisionId } });
    const updated = await manuscripts.update({ manuscriptId: created.manuscript.manuscriptId, draftId: created.manuscript.draftId, requestId: "apply-literature-source-remap", previewHash: preview.previewHash, blockIds: [block.id], sourceChoices: [{ kind: "source", artifactId: oldCitation.sourceRef.artifactId, revisionId: nextRevisionId }] }),
      updatedBlock = updated.manuscript.sections.flatMap((section) => section.blocks).find((candidate) => candidate.id === block.id),
      updatedOldReference = updated.manuscript.references.find((reference) => reference.id === oldReference.id), updatedCitation = updatedBlock?.citations[0], updatedCitationReference = updatedCitation ? updated.manuscript.references.find((reference) => reference.id === manuscriptReferenceId(updatedCitation.sourceRef)) : undefined;
    expect(updatedBlock).toMatchObject({ sourceBlockId: block.sourceBlockId, literatureMaterialRef: { artifactId: literatureArtifactId, revisionId: literatureRevisionId } });
    expect(updatedCitation?.sourceRef).toMatchObject({ revisionId: nextRevisionId });
    expect(updatedCitation?.locator.start).toBeGreaterThan(oldCitation.locator.start);
    expect(updatedBlock?.citationRemaps).toHaveLength(1);
    expect(updatedOldReference).toEqual(oldReference);
    expect(updatedCitationReference?.reviewMaterialRef).toEqual(oldReference.reviewMaterialRef);
    expect(updatedCitationReference?.accessScope).toMatchObject({ readState: "unknown" });
    const prepared = await f.k.manuscriptPrepareAdoption({ manuscriptId: created.manuscript.manuscriptId, draftId: updated.manuscript.draftId, previewHash: updated.previewHash, requestId: "prepare-remapped-literature-manuscript", reason: "复核唯一重定位后的已采用文献来源", target: null }, f.cap);
    expect(prepared.review.effectDraft).toMatchObject({ payload: { kind: "register_material", artifactKind: "manuscript" } });
    if (!updatedBlock) throw Error("source_remap_block_missing");
    const remap = updatedBlock.citationRemaps?.[0];
    if (!remap) throw Error("source_remap_provenance_missing");
    const forgedDraftId = `md_${"c".repeat(32)}`, forgedDocument = {
      ...updated.manuscript,
      draftId: forgedDraftId,
      parentDraftId: updated.manuscript.draftId,
      previousDraftId: updated.manuscript.draftId,
      version: updated.manuscript.version + 1,
      sections: updated.manuscript.sections.map((section) => ({ ...section, blocks: section.blocks.map((candidate) => candidate.id !== updatedBlock.id ? candidate : { ...candidate, citationRemaps: [{ from: remap.to, to: remap.to }] }) })),
    };
    await manuscripts.materials.intake({ requestId: `manuscript:draft:${created.manuscript.manuscriptId}:${forgedDraftId}`, name: "研究稿件.json", mode: "text", text: JSON.stringify(forgedDocument) });
    expect(() => manuscripts.prepare({ manuscriptId: created.manuscript.manuscriptId, draftId: forgedDraftId })).toThrow("quote_mismatch");
  } finally {
    await f.close();
  }
});

function requiredText(value: string | null | undefined, name: string): string {
  if (!value) throw Error(`synthetic_fixture_missing:${name}`);
  return value;
}
