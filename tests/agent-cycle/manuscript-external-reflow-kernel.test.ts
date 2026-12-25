import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { createRequire } from "node:module";
import { createManuscriptDocx, createManuscriptDocxReflowManifest, KernelManuscripts, MANUSCRIPT_EXTERNAL_PARSER_VERSION, parseExternalManuscriptSnapshot } from "@sestina/core";
import { kernelHash, manuscriptReferenceId, parseMaterialSourceRef, type ManuscriptExternalSnapshot } from "@sestina/research";
import { withTransaction } from "@sestina/storage";
import { KernelManuscriptHandoff } from "../../packages/core/src/kernel-manuscript-handoff.js";
import { KernelMaterials, withMaterialVerificationScope } from "../../packages/core/src/kernel-materials.js";
import { agentFixture } from "./agent-fixture.js";

type ZipFiles = Record<string, Uint8Array>;
const requireFromTest = createRequire(import.meta.url);
const zipCodec = requireFromTest("../../packages/core/node_modules/fflate") as unknown as {
  unzipSync(bytes: Uint8Array): ZipFiles;
  zipSync(files: ZipFiles): Uint8Array;
};
const unzipSync = (bytes: Uint8Array) => zipCodec.unzipSync(bytes);
const zipSync = (files: ZipFiles) => zipCodec.zipSync(files);

function required<T>(value: T | undefined | null, label: string): T {
  if (value === undefined || value === null) throw Error(`fixture_value_missing:${label}`);
  return value;
}
function sectionIdForBlock(manuscript: { sections: readonly { id: string; blocks: readonly { id: string }[] }[] }, blockId: string): string {
  const section = manuscript.sections.find(item => item.blocks.some(block => block.id === blockId));
  if (!section) throw Error(`fixture_section_for_block_missing:${blockId}`);
  return section.id;
}
async function adopt(f: Awaited<ReturnType<typeof agentFixture>>, manuscripts: KernelManuscripts, read: Awaited<ReturnType<KernelManuscripts["read"]>>, requestId: string) {
  const prepared = await f.k.manuscriptPrepareAdoption({ manuscriptId: read.manuscript.manuscriptId, draftId: read.manuscript.draftId,
    previewHash: read.previewHash, requestId, reason: "Synthetic manuscript review", target: null }, f.cap),
    effect = required(prepared.review.effectDraft, "manuscript-effect"),
    receipt = f.k.commitEffect(prepared.review.id, prepared.review.version, effect.previewHash, required(effect.authorityCommandId, "manuscript-command"), f.cap);
  return manuscripts.recordAdoption({ manuscriptId: read.manuscript.manuscriptId, draftId: read.manuscript.draftId, receiptId: receipt.id });
}

it.each([
  { description: "wording", old: "分组均值", next: "各组均值", calibration: false },
  { description: "a number also present in another context", old: "40", next: "50", calibration: true },
  { description: "a standard compound unit", old: "mg/L", next: "g/L", calibration: true, unit: "mg/L" },
  { description: "the measurement unit", old: "mg/dL", next: "mmol/L", calibration: true },
  { description: "a Chinese unit changed to a percentage", old: "40 分", next: "40%", calibration: true, unit: "分" },
  { description: "Chinese words beginning with a unit character", old: "分组记录", next: "分数记录", calibration: false,
    source: "第 3 分组记录保留。第 3 次甲组均值为 40。" },
  { description: "a legacy preview receipt", old: "分组均值", next: "各组均值", calibration: false, legacy: true },
])("previews and saves a Word change to $description consistently", async ({ old, next, calibration, unit, source, legacy }) => {
  const f = await agentFixture();
  try {
    const manuscripts = new KernelManuscripts(f.k.database, f.k.projectId);
    const created = await manuscripts.create({ requestId: "word-impact-seed", title: "Word impact", language: "zh-CN" });
    const block = required(created.manuscript.sections.find(section => section.kind === "introduction")?.blocks[0], "word-impact-block");
    const text = source ?? `第 3 次运行的分组均值见表。第 3 次甲组均值为 40 ${unit ?? "mg/dL"}。旧运行及原始观测中有 50。`;
    const edited = await manuscripts.save({ manuscriptId: created.manuscript.manuscriptId, draftId: created.manuscript.draftId,
      requestId: "word-impact-baseline", edits: [{ blockId: block.id, text }] });
    const baseline = await adopt(f, manuscripts, edited, "word-impact-adopt");
    const adoption = required(baseline.adoption, "word-impact-adoption");
    const projection = manuscripts.exportProjection({ manuscriptId: baseline.manuscript.manuscriptId, draftId: baseline.manuscript.draftId,
      artifactId: adoption.artifactId, revisionId: adoption.revisionId });
    const files = unzipSync(await createManuscriptDocx(projection));
    const xml = Buffer.from(required(files["word/document.xml"], "word-impact-document")).toString("utf8");
    const index = text.indexOf(old);
    const tracked = `<w:r><w:t xml:space="preserve">${text.slice(0, index)}</w:t></w:r>` +
      `<w:del w:id="1" w:author="Editor" w:date="2026-11-26T00:00:00Z"><w:r><w:delText>${old}</w:delText></w:r></w:del>` +
      `<w:ins w:id="2" w:author="Editor" w:date="2026-11-26T00:00:00Z"><w:r><w:t>${next}</w:t></w:r></w:ins>` +
      `<w:r><w:t xml:space="preserve">${text.slice(index + old.length)}</w:t></w:r>`;
    const textTag = `<w:t xml:space="preserve">${text}</w:t>`;
    const textStart = xml.indexOf(textTag);
    const runStart = xml.lastIndexOf("<w:r>", textStart);
    const runEnd = xml.indexOf("</w:r>", textStart) + "</w:r>".length;
    if (textStart < 0 || runStart < 0 || runEnd <= runStart) throw Error("word_impact_text_missing");
    files["word/document.xml"] = Buffer.from(xml.slice(0, runStart) + tracked + xml.slice(runEnd));
    const imported = await manuscripts.externalImport({ manuscriptId: baseline.manuscript.manuscriptId, baselineDraftId: baseline.manuscript.draftId,
      baselineReceiptId: adoption.receiptId, format: "docx", name: "word-impact.docx", requestId: "word-impact-import" }, zipSync(files));
    const candidateId = imported.snapshot.candidateId;
    const comparison = manuscripts.externalCompare({ candidateId });
    const initialBlock = required(comparison.blocks.find(item => item.blockId === block.id), "word-impact-comparison");
    const revision = required(initialBlock.wordRevisions?.[0], "word-impact-revision");
    const oldCompare = (input: unknown) => withMaterialVerificationScope(f.k.database, f.k.projectId, () =>
      (manuscripts as unknown as { externalCompareInVerificationScope(input: unknown, legacyWordComparison: boolean, legacyImpacts: boolean): ReturnType<KernelManuscripts["externalCompare"]> })
        .externalCompareInVerificationScope(input, false, true));
    const selected = legacy ? oldCompare({ candidateId, wordRevisionIds: [revision.id] }) : manuscripts.externalCompare({ candidateId, wordRevisionIds: [revision.id] });
    const preview = required(selected.blocks.find(item => item.blockId === block.id), "word-impact-preview");
    expect(preview.impacts).toContain("external_text_changed");
    if (legacy) expect(preview.impacts).toContain("numeric_or_unit_values_changed");
    else {
      expect(preview.impacts).toContain("wording_requires_author_review");
      expect(preview.impacts.includes("numeric_or_unit_values_changed")).toBe(calibration);
      expect(preview.impacts.includes("result_text_needs_calibration")).toBe(calibration);
    }
    const compare = manuscripts.externalCompare;
    if (legacy) manuscripts.externalCompare = oldCompare;
    let saved: Awaited<ReturnType<KernelManuscripts["externalSave"]>>;
    try {
      saved = await manuscripts.externalSave({ candidateId, expectedHeadDraftId: selected.head.draftId, previewHash: selected.previewHash,
        requestId: "word-impact-save", wordRevisionIds: [revision.id],
        resolutions: [{ sectionId: sectionIdForBlock(baseline.manuscript, block.id), blockId: block.id, choice: "external" }] });
    } finally { manuscripts.externalCompare = compare; }
    const savedBlock = required(saved.read?.manuscript.sections.flatMap(section => section.blocks).find(item => item.id === block.id), "word-impact-saved");
    expect(savedBlock.text).toBe(text.replace(old, next));
    expect(savedBlock.updateStatus).toBe(calibration ? "needs_calibration" : "review_required");
    if (legacy) {
      const read = required(saved.read, "word-impact-saved-read");
      const prepared = await f.k.manuscriptPrepareAdoption({ manuscriptId: read.manuscript.manuscriptId, draftId: read.manuscript.draftId,
        previewHash: read.previewHash, requestId: "word-impact-legacy-prepare", reason: "Review the legacy preview receipt", target: null }, f.cap);
      expect(prepared.manuscript.draftId).toBe(read.manuscript.draftId);
    }
  } finally { await f.close(); }
});

it("persists independent Word revisions and saves only the selected revision through Review", async () => {
  const f = await agentFixture();
  try {
    const manuscripts = new KernelManuscripts(f.k.database, f.k.projectId), created = await manuscripts.create({ requestId: "word-revisions-seed", title: "Word revisions", language: "zh-CN" }),
      introduction = required(created.manuscript.sections.find(section => section.kind === "introduction")?.blocks[0], "word-revisions-block"),
      baselineText = "两版甲组由不同观测构成。旧版甲组包含第 1、2 条观测，新版甲组包含第 4 条观测。",
      edited = await manuscripts.save({ manuscriptId: created.manuscript.manuscriptId, draftId: created.manuscript.draftId,
        requestId: "word-revisions-baseline", edits: [{ blockId: introduction.id, text: baselineText }] }),
      baseline = await adopt(f, manuscripts, edited, "word-revisions-adopt"), adoption = required(baseline.adoption, "word-revisions-adoption"),
      projection = manuscripts.exportProjection({ manuscriptId: baseline.manuscript.manuscriptId, draftId: baseline.manuscript.draftId,
        artifactId: adoption.artifactId, revisionId: adoption.revisionId }),
      sectionId = sectionIdForBlock(baseline.manuscript, introduction.id),
      anchor = required(createManuscriptDocxReflowManifest(projection).anchors.find(item => item.sectionId === sectionId && item.blockId === introduction.id && item.nodeId === "n0"), "word-revisions-anchor"),
      files = unzipSync(await createManuscriptDocx(projection)), xml = Buffer.from(required(files["word/document.xml"], "word-revisions-document")).toString("utf8"),
      anchorStartTag = required(new RegExp(`<w:bookmarkStart(?=[^>]*w:name="${anchor.bookmark}")[^>]*/>`).exec(xml)?.[0], "word-revisions-bookmark"),
      anchorStart = xml.indexOf(anchorStartTag), bookmarkId = required(/w:id="([^"]+)"/.exec(anchorStartTag)?.[1], "word-revisions-bookmark-id"),
      anchorEnd = xml.indexOf(`<w:bookmarkEnd w:id="${bookmarkId}"/>`, anchorStart),
      textTag = required(new RegExp(`<w:t(?: [^>]*)?>${baselineText}</w:t>`).exec(xml.slice(anchorStart, anchorEnd))?.[0], "word-revisions-text"),
      textStart = anchorStart + xml.slice(anchorStart, anchorEnd).indexOf(textTag), runStart = xml.lastIndexOf("<w:r>", textStart), runEnd = xml.indexOf("</w:r>", textStart) + "</w:r>".length;
    if (runStart < anchorStart || runEnd <= runStart) throw Error("word_revisions_run_missing");
    const tracked = '<w:r><w:t>两版甲组由</w:t></w:r><w:ins w:id="1" w:author="Editor" w:date="2026-11-26T00:00:00Z"><w:r><w:t>不同记录</w:t></w:r></w:ins><w:del w:id="2" w:author="Editor" w:date="2026-11-26T00:00:00Z"><w:r><w:delText>不同观测</w:delText></w:r></w:del><w:r><w:t>构成。旧版甲组包含第 1、2 条观测，新版甲组</w:t></w:r><w:ins w:id="3" w:author="Editor" w:date="2026-11-26T00:00:00Z"><w:r><w:t>仅</w:t></w:r></w:ins><w:r><w:t>包含第 4 条观测。</w:t></w:r>';
    files["word/document.xml"] = Buffer.from(xml.slice(0, runStart) + tracked + xml.slice(runEnd));
    const trackedBytes = zipSync(files), imported = await manuscripts.externalImport({ manuscriptId: baseline.manuscript.manuscriptId, baselineDraftId: baseline.manuscript.draftId,
      baselineReceiptId: adoption.receiptId, format: "docx", name: "tracked.docx", requestId: "word-revisions-import" }, trackedBytes),
      candidateId = imported.snapshot.candidateId,
      initial = manuscripts.externalCompare({ candidateId }), block = required(initial.blocks.find(item => item.blockId === introduction.id), "word-revisions-comparison"),
      revisions = required(block.wordRevisions, "word-revisions-list");
    expect(revisions).toHaveLength(2);
    expect(revisions.map(item => ({ deleted: item.deletedText, inserted: item.insertedText }))).toEqual([
      { deleted: "不同观测", inserted: "不同记录" }, { deleted: "", inserted: "仅" },
    ]);
    expect(revisions.every(item => item.bookmark === anchor.bookmark && baselineText.slice(item.start, item.end) === item.deletedText)).toBe(true);
    const longerCurrent = baselineText.replace("不同观测", "不同的记录"),
      occupiedInsertion = longerCurrent.replace("新版甲组包含", "新版甲组已包含");
    expect(block.externalText).toBe(baselineText);
    expect(manuscripts.externalCompare({ candidateId }).blocks.find(item => item.blockId === introduction.id)?.wordRevisions).toEqual(revisions);
    const snapshotCandidate = manuscripts.materials.candidate(candidateId),
      snapshot = JSON.parse(manuscripts.materials.blob(snapshotCandidate.material.parsed.digest, snapshotCandidate.material.parsed.bytes).toString("utf8")) as ManuscriptExternalSnapshot,
      originalRaw = manuscripts.materials.candidate(snapshot.rawCandidateId),
      oldSnapshotId = kernelHash({ projectId: snapshot.projectId, manuscriptId: snapshot.manuscriptId, format: snapshot.fileFormat, name: snapshot.name,
        rawDigest: snapshot.rawDigest, parserVersion: "1.0.9", baseline: snapshot.baseline }),
      oldRaw = await manuscripts.materials.intake({ requestId: `manuscript:external:raw:${oldSnapshotId}`, name: snapshot.name, mode: "copy",
        derivedFromCandidateIds: originalRaw.material.derivedFromCandidateIds }, trackedBytes),
      oldSnapshot = { ...snapshot, snapshotId: oldSnapshotId, rawCandidateId: oldRaw.id, parserVersion: "1.0.9",
        blocks: snapshot.blocks.filter(item => !item.wordRevisions?.length),
        unsupported: [...snapshot.unsupported, { code: "tracked_changes", message: "Unaccepted revisions need separate handling." }] },
      oldCandidate = await manuscripts.materials.intake({ requestId: `manuscript:external:snapshot:${oldSnapshotId}`,
        name: "外部稿件候选快照.json", mode: "text", text: JSON.stringify(oldSnapshot), derivedFromCandidateIds: [oldRaw.id, snapshot.baseline.candidateId] }),
      oldRead = manuscripts.externalRead({ candidateId: oldCandidate.id }), oldComparison = manuscripts.externalCompare({ candidateId: oldCandidate.id });
    expect(oldRead.parserVersion).toBe("1.0.9");
    expect(oldRead.unsupported).toContainEqual({ code: "tracked_changes", message: "Unaccepted revisions need separate handling." });
    expect(oldComparison.blocks.every(item => !item.wordRevisions?.length)).toBe(true);
    const first = required(revisions[0], "word-first-revision"), second = required(revisions[1], "word-second-revision"),
      selected = manuscripts.externalCompare({ candidateId, wordRevisionIds: [first.id] }),
      selectedBlock = required(selected.blocks.find(item => item.blockId === introduction.id), "word-revisions-selected-block");
    expect(selectedBlock.externalText).toBe("两版甲组由不同记录构成。旧版甲组包含第 1、2 条观测，新版甲组包含第 4 条观测。");
    expect(selectedBlock.status).toBe("external_only");
    expect(() => manuscripts.externalCompare({ candidateId, wordRevisionIds: ["wordrev_000000000000000000000000"] })).toThrow();
    await expect(manuscripts.externalSave({ candidateId, expectedHeadDraftId: selected.head.draftId, previewHash: selected.previewHash,
      requestId: "word-revisions-invalid-local", wordRevisionIds: [first.id], resolutions: [{ sectionId, blockId: introduction.id, choice: "local" }] })).rejects.toThrow();
    const request = { candidateId, expectedHeadDraftId: selected.head.draftId, previewHash: selected.previewHash,
      requestId: "word-revisions-save", wordRevisionIds: [first.id], resolutions: [{ sectionId, blockId: introduction.id, choice: "external" }] },
      originalIntake = manuscripts.materials.intake.bind(manuscripts.materials);
    let interruptAfterDraft = true;
    manuscripts.materials.intake = async (input: unknown, ...args: Parameters<typeof originalIntake> extends [unknown, ...infer R] ? R : never) => {
      const requestId = input && typeof input === "object" ? (input as Record<string, unknown>).requestId : undefined;
      if (interruptAfterDraft && typeof requestId === "string" && requestId.includes(":external:save:")) {
        interruptAfterDraft = false;
        throw Error("synthetic interruption after Word revision draft");
      }
      return originalIntake(input, ...args);
    };
    await expect(manuscripts.externalSave(request)).rejects.toThrow("synthetic interruption after Word revision draft");
    expect(manuscripts.externalRead({ candidateId }).wordRevisionHistoryIncomplete).toBe(true);
    const saved = await manuscripts.externalSave(request), savedRead = required(saved.read, "word-revisions-saved");
    expect(savedRead.manuscript.sections.flatMap(section => section.blocks).find(item => item.id === introduction.id)?.text).toBe(selectedBlock.externalText);
    expect(manuscripts.externalCompare({ candidateId }).head.draftId).toBe(baseline.manuscript.draftId);
    expect(manuscripts.externalRead({ candidateId }).savedWordSelections).toContainEqual({ draftId: savedRead.manuscript.draftId, wordRevisionIds: [first.id] });
    expect(manuscripts.externalRead({ candidateId }).wordRevisionHistory).toContainEqual({ kind: "draft", draftId: savedRead.manuscript.draftId, wordRevisionIds: [first.id] });
    expect(manuscripts.externalRead({ candidateId }).wordRevisionHistoryIncomplete).toBeUndefined();
    const adopted = await adopt(f, manuscripts, savedRead, "word-revisions-adopt-saved");
    expect(adopted.manuscript.sections.flatMap(section => section.blocks).find(item => item.id === introduction.id)?.text).toBe(selectedBlock.externalText);
    expect((await manuscripts.externalSave(request)).read?.manuscript.draftId).toBe(savedRead.manuscript.draftId);
    expect(manuscripts.externalRead({ candidateId }).savedWordSelections).toContainEqual({ draftId: savedRead.manuscript.draftId, wordRevisionIds: [first.id] });
    expect(manuscripts.externalRead({ candidateId }).wordRevisionHistory).toContainEqual({ kind: "adopted", draftId: savedRead.manuscript.draftId,
      wordRevisionIds: [first.id], adoption: required(adopted.adoption, "word-revisions-first-adoption") });
    expect(manuscripts.externalRead({ candidateId }).savedWordSelections?.flatMap(item => item.wordRevisionIds)).not.toContain(second.id);
    const continued = manuscripts.externalCompare({ candidateId, wordRevisionIds: [second.id] }),
      continuedBlock = required(continued.blocks.find(item => item.blockId === introduction.id), "word-revisions-continued"),
      mergedText = "两版甲组由不同记录构成。旧版甲组包含第 1、2 条观测，新版甲组仅包含第 4 条观测。";
    expect(continuedBlock).toMatchObject({ status: "word_merged", baseText: baselineText,
      currentText: "两版甲组由不同记录构成。旧版甲组包含第 1、2 条观测，新版甲组包含第 4 条观测。",
      externalText: "两版甲组由不同观测构成。旧版甲组包含第 1、2 条观测，新版甲组仅包含第 4 条观测。",
      wordMerge: { kind: "merged", text: mergedText, edits: [{ revisionId: second.id, start: 32, end: 33 }] } });
    const continueRequest = { candidateId, expectedHeadDraftId: continued.head.draftId, previewHash: continued.previewHash,
      requestId: "word-revisions-continue", wordRevisionIds: [second.id], resolutions: [{ sectionId, blockId: introduction.id, choice: "external" }] },
      merged = await manuscripts.externalSave(continueRequest);
    expect(merged.read?.manuscript.sections.flatMap(section => section.blocks).find(item => item.id === introduction.id)?.text).toBe(mergedText);
    const continuedRead = required(merged.read, "word-revisions-continued-draft");
    expect(manuscripts.externalRead({ candidateId }).wordRevisionHistory).toContainEqual({ kind: "draft", draftId: continuedRead.manuscript.draftId, wordRevisionIds: [second.id] });
    const continuedAdopted = await adopt(f, manuscripts, continuedRead, "word-revisions-adopt-continued");
    expect(continuedAdopted.manuscript.sections.flatMap(section => section.blocks).find(item => item.id === introduction.id)?.text).toBe(mergedText);
    expect(manuscripts.externalRead({ candidateId }).wordRevisionHistory).toEqual(expect.arrayContaining([
      { kind: "adopted", draftId: savedRead.manuscript.draftId, wordRevisionIds: [first.id], adoption: required(adopted.adoption, "word-revisions-first-history") },
      { kind: "adopted", draftId: continuedRead.manuscript.draftId, wordRevisionIds: [second.id], adoption: required(continuedAdopted.adoption, "word-revisions-second-history") },
    ]));
    expect((await manuscripts.externalSave(continueRequest)).read?.manuscript.draftId).toBe(continuedRead.manuscript.draftId);
    await expect(manuscripts.externalSave({ ...continueRequest, requestId: "word-revisions-stale-preview" })).rejects.toThrow();

    const longerDraft = await manuscripts.save({ manuscriptId: continuedAdopted.manuscript.manuscriptId, draftId: continuedAdopted.manuscript.draftId,
      requestId: "word-revisions-longer-current", edits: [{ blockId: introduction.id, text: longerCurrent }] }),
      longerAdopted = await adopt(f, manuscripts, longerDraft, "word-revisions-adopt-longer-current"),
      longerComparison = manuscripts.externalCompare({ candidateId, wordRevisionIds: [second.id] }),
      longerBlock = required(longerComparison.blocks.find(item => item.blockId === introduction.id), "word-revisions-longer-comparison");
    expect(longerBlock).toMatchObject({ status: "word_merged", currentText: longerCurrent,
      wordMerge: { kind: "merged", text: "两版甲组由不同的记录构成。旧版甲组包含第 1、2 条观测，新版甲组仅包含第 4 条观测。",
        edits: [{ revisionId: second.id, start: 33, end: 34 }] } });
    const longerSaved = await manuscripts.externalSave({ candidateId, expectedHeadDraftId: longerComparison.head.draftId, previewHash: longerComparison.previewHash,
      requestId: "word-revisions-longer-merge", wordRevisionIds: [second.id], resolutions: [{ sectionId, blockId: introduction.id, choice: "external" }] });
    expect(longerSaved.read?.manuscript.sections.flatMap(section => section.blocks).find(item => item.id === introduction.id)?.text)
      .toBe("两版甲组由不同的记录构成。旧版甲组包含第 1、2 条观测，新版甲组仅包含第 4 条观测。");

    const duplicateCurrent = `${longerCurrent} ${longerCurrent}`,
      duplicateDraft = await manuscripts.save({ manuscriptId: longerAdopted.manuscript.manuscriptId, draftId: longerAdopted.manuscript.draftId,
        requestId: "word-revisions-duplicate-current", edits: [{ blockId: introduction.id, text: duplicateCurrent }] }),
      duplicateAdopted = await adopt(f, manuscripts, duplicateDraft, "word-revisions-adopt-duplicate-current"),
      duplicateComparison = manuscripts.externalCompare({ candidateId, wordRevisionIds: [second.id] }),
      duplicateBlock = required(duplicateComparison.blocks.find(item => item.blockId === introduction.id), "word-revisions-duplicate-comparison");
    expect(duplicateBlock).toMatchObject({ status: "conflict", wordMerge: { kind: "conflict", revisionIds: [second.id] } });

    const occupiedDraft = await manuscripts.save({ manuscriptId: duplicateAdopted.manuscript.manuscriptId, draftId: duplicateAdopted.manuscript.draftId,
      requestId: "word-revisions-occupied-current", edits: [{ blockId: introduction.id, text: occupiedInsertion }] });
    await adopt(f, manuscripts, occupiedDraft, "word-revisions-adopt-occupied-current");
    const conflict = manuscripts.externalCompare({ candidateId, wordRevisionIds: [second.id] }),
      conflictBlock = required(conflict.blocks.find(item => item.blockId === introduction.id), "word-revisions-conflict");
    expect(conflictBlock).toMatchObject({ status: "conflict", currentText: occupiedInsertion,
      wordMerge: { kind: "conflict", revisionIds: [second.id] } });
    await expect(manuscripts.externalSave({ candidateId, expectedHeadDraftId: conflict.head.draftId, previewHash: conflict.previewHash,
      requestId: "word-revisions-conflict-external", wordRevisionIds: [second.id], resolutions: [{ sectionId, blockId: introduction.id, choice: "external" }] })).rejects.toThrow();
    const manualText = "两版甲组由不同的记录构成。旧版甲组包含第 1、2 条观测，新版甲组仅包含第 4 条观测。",
      manuallyMerged = await manuscripts.externalSave({ candidateId, expectedHeadDraftId: conflict.head.draftId, previewHash: conflict.previewHash,
        requestId: "word-revisions-manual-merge", wordRevisionIds: [second.id], resolutions: [{ sectionId, blockId: introduction.id, choice: "merge", mergedText: manualText }] });
    expect(manuallyMerged.read?.manuscript.sections.flatMap(section => section.blocks).find(item => item.id === introduction.id)?.text).toBe(manualText);
    const manualRead = required(manuallyMerged.read, "word-revisions-manual-draft"),
      manualAdopted = await adopt(f, manuscripts, manualRead, "word-revisions-adopt-manual-draft");
    expect(manuscripts.externalRead({ candidateId }).wordRevisionHistory).toContainEqual({ kind: "unconfirmed", draftId: manualRead.manuscript.draftId, wordRevisionIds: [second.id] });
    const allInFirstOrder = manuscripts.externalCompare({ candidateId, wordRevisionIds: [first.id, second.id] }),
      allInSecondOrder = manuscripts.externalCompare({ candidateId, wordRevisionIds: [second.id, first.id] });
    expect(allInFirstOrder.previewHash).toBe(allInSecondOrder.previewHash);
    const destination = required(manualAdopted.manuscript.sections.find(section => section.kind === "abstract"), "word-revisions-moved-destination"),
      movedBlock = required(manualAdopted.manuscript.sections.flatMap(section => section.blocks).find(item => item.id === introduction.id), "word-revisions-moved-block"),
      movedDocument = { ...manualAdopted.manuscript, sections: manualAdopted.manuscript.sections.map(section => ({ ...section,
        blocks: section.id === destination.id ? [...section.blocks, movedBlock] : section.blocks.filter(item => item.id !== introduction.id) })) },
      movedDraft = await manuscripts.save({ manuscriptId: manualAdopted.manuscript.manuscriptId, draftId: manualAdopted.manuscript.draftId,
        requestId: "word-revisions-move-block", document: movedDocument });
    await adopt(f, manuscripts, movedDraft, "word-revisions-adopt-moved-block");
    const movedComparison = manuscripts.externalCompare({ candidateId, wordRevisionIds: [second.id] }),
      movedComparisonBlock = required(movedComparison.blocks.find(item => item.blockId === introduction.id), "word-revisions-moved-comparison");
    expect(movedComparisonBlock).toMatchObject({ status: "conflict", wordMerge: { kind: "conflict", reason: "source_changed", revisionIds: [second.id] } });
  } finally { await f.close(); }
});

it("compares one frozen external snapshot against its adopted baseline and the current adopted version, then selectively appends through Review", async () => {
  const f = await agentFixture();
  try {
    const manuscripts = new KernelManuscripts(f.k.database, f.k.projectId), created = await manuscripts.create({ requestId: "external-reflow-seed", title: "External reflow", language: "en" }),
      abstract = created.manuscript.sections.find(section => section.kind === "abstract")?.blocks[0], introduction = created.manuscript.sections.find(section => section.kind === "introduction")?.blocks[0];
    if (!abstract || !introduction) throw Error("fixture_manuscript_blocks_missing");
    const baselineDraft = await manuscripts.save({ manuscriptId: created.manuscript.manuscriptId, draftId: created.manuscript.draftId, requestId: "external-reflow-baseline",
      edits: [{ blockId: abstract.id, text: "Baseline author statement with 12 participants." }, { blockId: introduction.id, text: "Baseline introduction." }] }),
      baseline = await adopt(f, manuscripts, baselineDraft, "external-reflow-adopt-baseline"), baselineAdoption = required(baseline.adoption, "baseline-adoption"),
      handoff = new KernelManuscriptHandoff(f.k.database, f.k.projectId), exported = handoff.preview({ manuscriptId: baseline.manuscript.manuscriptId, draftId: baseline.manuscript.draftId,
        artifactId: baselineAdoption.artifactId, revisionId: baselineAdoption.revisionId, attachments: [] }),
      bodyFile = required(exported.files.find(file => file.name === "研究稿件.md"), "markdown-handoff"), body = required(bodyFile.text, "markdown-body"),
      changedBody = body.replace("Baseline introduction.", "Revised introduction from the external editor.").replace("Baseline author statement with 12 participants.", "External statement with 13 participants.");
    expect(changedBody).not.toBe(body);

    const parallel = await manuscripts.save({ manuscriptId: baseline.manuscript.manuscriptId, draftId: baseline.manuscript.draftId, requestId: "external-reflow-parallel-local",
      edits: [{ blockId: abstract.id, text: "Local parallel statement with 12 participants." }] }), current = await adopt(f, manuscripts, parallel, "external-reflow-adopt-parallel-local"),
      currentAdoption = required(current.adoption, "current-adoption"), api = manuscripts as unknown as {
        externalImport(input: unknown, bytes: Uint8Array): Promise<{ snapshot: { candidateId: string } }>;
        externalCompare(input: unknown): { previewHash: string; head: { draftId: string }; blocks: { blockId: string; status: string }[]; unmapped: unknown[]; unsupported: unknown[] };
        externalSave(input: unknown): Promise<{ changed: boolean; read: Awaited<ReturnType<KernelManuscripts["read"]>> | null }>;
      };
    const imported = await api.externalImport({ manuscriptId: baseline.manuscript.manuscriptId, baselineDraftId: baseline.manuscript.draftId, baselineReceiptId: baselineAdoption.receiptId,
      format: "markdown", name: "external.md", requestId: "external-reflow-import" }, Buffer.from(changedBody));
    const compared = api.externalCompare({ candidateId: imported.snapshot.candidateId });
    expect(compared.head).toMatchObject({ draftId: current.manuscript.draftId });
    expect(compared.blocks.find(block => block.blockId === abstract.id)?.status).toBe("conflict");
    expect(compared.blocks.find(block => block.blockId === introduction.id)?.status).toBe("external_only");
    expect(compared.unmapped).toEqual([]);
    expect(compared.unsupported).toEqual([]);

    const selection = { candidateId: imported.snapshot.candidateId, expectedHeadDraftId: current.manuscript.draftId, previewHash: compared.previewHash,
      requestId: "external-reflow-select", resolutions: [{ sectionId: sectionIdForBlock(current.manuscript, introduction.id), blockId: introduction.id, choice: "external" }] },
      originalIntake = manuscripts.materials.intake.bind(manuscripts.materials);
    let interruptAfterDraft = true;
    manuscripts.materials.intake = async (input: unknown, ...args: Parameters<typeof originalIntake> extends [unknown, ...infer R] ? R : never) => {
      const requestId = input && typeof input === "object" ? (input as Record<string, unknown>).requestId : undefined;
      if (interruptAfterDraft && typeof requestId === "string" && requestId.includes(":external:save:")) {
        interruptAfterDraft = false;
        throw Error("synthetic interruption after draft creation");
      }
      return originalIntake(input, ...args);
    };
    await expect(api.externalSave(selection)).rejects.toThrow("synthetic interruption");
    const saved = await api.externalSave(selection);
    expect(saved.changed).toBe(true);
    expect(manuscripts.externalRead({ candidateId: imported.snapshot.candidateId }).savedDraftIds).toContain(saved.read?.manuscript.draftId);
    const adopted = await adopt(f, manuscripts, required(saved.read, "saved-external-draft"), "external-reflow-adopt-imported"), nextAdoption = required(adopted.adoption, "external-adoption");
    expect(adopted.manuscript.manuscriptId).toBe(baseline.manuscript.manuscriptId);
    expect(nextAdoption.artifactId).toBe(currentAdoption.artifactId);
    expect(nextAdoption.revisionId).not.toBe(currentAdoption.revisionId);
    expect(adopted.manuscript.sections.find(section => section.kind === "abstract")?.blocks[0]?.text).toBe("Local parallel statement with 12 participants.");
    expect(adopted.manuscript.sections.find(section => section.kind === "introduction")?.blocks[0]?.text).toBe("Revised introduction from the external editor.");
    const repeated = await api.externalSave(selection);
    expect(repeated.read?.manuscript.draftId).toBe(saved.read?.manuscript.draftId);
    expect(repeated.read?.manuscript.version).toBe(saved.read?.manuscript.version);
  } finally { await f.close(); }
});

it("persists a frozen DOCX comment in the external snapshot and reuses an identical import", async () => {
  const f = await agentFixture();
  try {
    const manuscripts = new KernelManuscripts(f.k.database, f.k.projectId), created = await manuscripts.create({ requestId: "external-comment-seed", title: "DOCX comment import", language: "en" }),
      introduction = created.manuscript.sections.find(section => section.kind === "introduction")?.blocks[0];
    if (!introduction) throw Error("fixture_introduction_missing");
    const targetText = "Persistent comment target in the introduction.",
      baselineDraft = await manuscripts.save({ manuscriptId: created.manuscript.manuscriptId, draftId: created.manuscript.draftId,
        requestId: "external-comment-baseline", edits: [{ blockId: introduction.id, text: targetText }] }),
      baseline = await adopt(f, manuscripts, baselineDraft, "external-comment-adopt-baseline"), adoption = required(baseline.adoption, "external-comment-adoption"),
      projection = manuscripts.exportProjection({ manuscriptId: baseline.manuscript.manuscriptId, draftId: baseline.manuscript.draftId,
        artifactId: adoption.artifactId, revisionId: adoption.revisionId }), baseBytes = await createManuscriptDocx(projection), files = unzipSync(baseBytes),
      manifest = createManuscriptDocxReflowManifest(projection), anchor = required(manifest.anchors.find(item => item.sectionId === sectionIdForBlock(baseline.manuscript, introduction.id) && item.blockId === introduction.id && item.nodeId === "n0"), "comment-anchor"),
      sourceXml = Buffer.from(required(files["word/document.xml"], "docx-document")).toString("utf8"), anchorStartTag = required(new RegExp(`<w:bookmarkStart(?=[^>]*w:name="${anchor.bookmark}")[^>]*/>`).exec(sourceXml)?.[0], "comment-bookmark-start"),
      anchorStart = sourceXml.indexOf(anchorStartTag), bookmarkId = required(/w:id="([^"]+)"/.exec(anchorStartTag)?.[1], "bookmark-id"),
      bookmarkEnd = sourceXml.indexOf(`<w:bookmarkEnd w:id="${bookmarkId}"/>`, anchorStart), textTag = required(new RegExp(`<w:t(?: [^>]*)?>${targetText.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}</w:t>`).exec(sourceXml.slice(anchorStart, bookmarkEnd))?.[0], "comment-target-text"),
      textStart = anchorStart + sourceXml.slice(anchorStart, bookmarkEnd).indexOf(textTag), runStart = sourceXml.lastIndexOf("<w:r>", textStart), runEnd = sourceXml.indexOf("</w:r>", textStart) + "</w:r>".length;
    if (bookmarkEnd < 0 || runStart < anchorStart || runEnd <= runStart) throw Error("comment_target_markup_missing");
    const run = sourceXml.slice(runStart, runEnd), annotatedDocument = sourceXml.replace(run, `<w:commentRangeStart w:id="41"/>${run}<w:commentRangeEnd w:id="41"/><w:r><w:commentReference w:id="41"/></w:r>`);
    files["word/document.xml"] = Buffer.from(annotatedDocument);
    const documentRelsPath = "word/_rels/document.xml.rels", relationships = Buffer.from(required(files[documentRelsPath], "document-relationships")).toString("utf8"),
      commentRel = '<Relationship Id="rIdExternalComment" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments" Target="comments.xml"/>';
    if (!relationships.includes("/relationships/comments\"")) files[documentRelsPath] = Buffer.from(relationships.replace("</Relationships>", `${commentRel}</Relationships>`));
    const contentTypes = Buffer.from(required(files["[Content_Types].xml"], "content-types")).toString("utf8");
    if (!contentTypes.includes("/word/comments.xml")) files["[Content_Types].xml"] = Buffer.from(contentTypes.replace("</Types>", '<Override PartName="/word/comments.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml"/></Types>'));
    files["word/comments.xml"] = Buffer.from('<?xml version="1.0" encoding="UTF-8"?><w:comments xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:comment w:id="41" w:author="Synthetic reviewer" w:initials="SR" w:date="2026-10-25T09:00:00Z"><w:p><w:r><w:t>Please clarify this statement.</w:t></w:r></w:p></w:comment></w:comments>');
    const bytes = zipSync(files), request = { manuscriptId: baseline.manuscript.manuscriptId, baselineDraftId: baseline.manuscript.draftId,
      baselineReceiptId: adoption.receiptId, format: "docx", name: "review-comments.docx", requestId: "external-comment-import" } as const,
      imported = await manuscripts.externalImport(request, bytes), reopened = manuscripts.externalRead({ candidateId: imported.snapshot.candidateId }),
      repeated = await manuscripts.externalImport(request, bytes);
    expect(imported.snapshot.comments).toHaveLength(1);
    expect(imported.snapshot.snapshotId).toBe(reopened.snapshotId);
    expect(imported.snapshot.comments[0]).toMatchObject({ commentId: "41", text: "Please clarify this statement.", externalQuote: targetText,
      reportedAuthor: { author: "Synthetic reviewer", initials: "SR" }, reportedDate: "2026-10-25T09:00:00Z",
      mapping: { status: "confirmed_candidate", sectionId: sectionIdForBlock(baseline.manuscript, introduction.id), blockId: introduction.id, quote: targetText } });
    expect(reopened.comments).toEqual(imported.snapshot.comments);
    expect(repeated.snapshot.candidateId).toBe(imported.snapshot.candidateId);
    expect(repeated.snapshot.comments).toEqual(imported.snapshot.comments);
  } finally { await f.close(); }
});

it("does not load non-draft manuscript candidates while scanning manuscript drafts", async () => {
  const f = await agentFixture();
  try {
    const manuscripts = new KernelManuscripts(f.k.database, f.k.projectId), created = await manuscripts.create({ requestId: "external-reflow-docs-filter-seed", title: "Draft row filtering", language: "en" }),
      introduction = created.manuscript.sections.find(section => section.kind === "introduction")?.blocks[0];
    if (!introduction) throw Error("fixture_introduction_missing");
    const baselineDraft = await manuscripts.save({ manuscriptId: created.manuscript.manuscriptId, draftId: created.manuscript.draftId,
      requestId: "external-reflow-docs-filter-baseline", edits: [{ blockId: introduction.id, text: "Baseline introduction for row filtering." }] }),
      baseline = await adopt(f, manuscripts, baselineDraft, "external-reflow-docs-filter-adopt"), adoption = required(baseline.adoption, "docs-filter-adoption"),
      handoff = new KernelManuscriptHandoff(f.k.database, f.k.projectId), exported = handoff.preview({ manuscriptId: baseline.manuscript.manuscriptId,
        draftId: baseline.manuscript.draftId, artifactId: adoption.artifactId, revisionId: adoption.revisionId, attachments: [] }),
      markdown = required(exported.files.find(file => file.name === "研究稿件.md")?.text, "docs-filter-markdown"),
      changed = markdown.replace("Baseline introduction for row filtering.", "Externally edited introduction for row filtering."),
      imported = await manuscripts.externalImport({ manuscriptId: baseline.manuscript.manuscriptId, baselineDraftId: baseline.manuscript.draftId,
        baselineReceiptId: adoption.receiptId, format: "markdown", name: "row-filter.md", requestId: "external-reflow-docs-filter-import" }, Buffer.from(changed)),
      compared = manuscripts.externalCompare({ candidateId: imported.snapshot.candidateId }),
      saved = await manuscripts.externalSave({ candidateId: imported.snapshot.candidateId, expectedHeadDraftId: compared.head.draftId, previewHash: compared.previewHash,
        requestId: "external-reflow-docs-filter-save", resolutions: [{ sectionId: sectionIdForBlock(baseline.manuscript, introduction.id), blockId: introduction.id, choice: "external" }] }),
      nonDraftRows = f.k.database.all<{ candidate_id: string; request_id: string }>(
        "SELECT candidate_id,request_id FROM research_material_candidates WHERE project_id=? AND request_id LIKE 'manuscript:%' AND request_id NOT LIKE 'manuscript:draft:%' ORDER BY rowid", f.k.projectId),
      originalCandidates = manuscripts.materials.candidates.bind(manuscripts.materials), loadedCandidateIds: string[] = [];
    expect(saved.changed).toBe(true);
    expect(nonDraftRows.map(row => row.request_id)).toEqual(expect.arrayContaining([
      expect.stringMatching(/^manuscript:external:raw:/u),
      expect.stringMatching(/^manuscript:external:snapshot:/u),
      expect.stringMatching(/^manuscript:external:save:/u),
    ]));
    manuscripts.materials.candidates = candidateIds => {
      loadedCandidateIds.push(...candidateIds);
      return originalCandidates(candidateIds);
    };

    const documents = (manuscripts as unknown as { docs(): { requestId: string }[] }).docs();
    expect(documents.some(item => item.requestId === `manuscript:draft:${baseline.manuscript.manuscriptId}:${saved.read?.manuscript.draftId}`)).toBe(true);
    for (const row of nonDraftRows) expect(loadedCandidateIds).not.toContain(row.candidate_id);
  } finally { await f.close(); }
});

it("validates shared candidate ancestry once per batch and rechecks forgotten sources on later batches", async () => {
  const f = await agentFixture();
  try {
    const manuscripts = new KernelManuscripts(f.k.database, f.k.projectId), materials = manuscripts.materials, sourceId = f.source.material.candidateId,
      left = await materials.intake({ requestId: "candidate-batch-left", name: "left.md", mode: "text", text: "Left derived text.", derivedFromCandidateIds: [sourceId] }),
      right = await materials.intake({ requestId: "candidate-batch-right", name: "right.md", mode: "text", text: "Right derived text.", derivedFromCandidateIds: [sourceId] }),
      merge = await materials.intake({ requestId: "candidate-batch-merge", name: "merge.md", mode: "text", text: "Merged derived text.", derivedFromCandidateIds: [left.id, right.id] }),
      originalGet = f.k.database.get.bind(f.k.database);
    let sharedSourceReads = 0;
    f.k.database.get = ((sql: string, ...params: unknown[]) => {
      if (sql.startsWith("SELECT data,status,request_id FROM research_material_candidates") && params[1] === sourceId) sharedSourceReads += 1;
      return originalGet(sql, ...params);
    });
    try {
      expect(materials.candidates([merge.id, left.id, right.id]).map(candidate => candidate.id)).toEqual([merge.id, left.id, right.id]);
    } finally { f.k.database.get = originalGet; }
    expect(sharedSourceReads).toBe(1);

    withTransaction(f.k.database, () => f.k.database.withKernelWrite("workflow", () =>
      f.k.database.run("UPDATE research_material_candidates SET status='forgotten' WHERE project_id=? AND candidate_id=?", f.k.projectId, sourceId)));
    sharedSourceReads = 0;
    f.k.database.get = ((sql: string, ...params: unknown[]) => {
      if (sql.startsWith("SELECT data,status,request_id FROM research_material_candidates") && params[1] === sourceId) sharedSourceReads += 1;
      return originalGet(sql, ...params);
    });
    try { expect(() => materials.candidates([merge.id, left.id, right.id])).toThrow(); }
    finally { f.k.database.get = originalGet; }
    expect(sharedSourceReads).toBe(1);
  } finally { await f.close(); }
});

it("reuses exact material verification only inside one synchronous operation scope", async () => {
  const f = await agentFixture();
  try {
    const materials = new KernelManuscripts(f.k.database, f.k.projectId).materials, sourceId = f.source.material.candidateId,
      left = await materials.intake({ requestId: "candidate-scope-left", name: "left.md", mode: "text", text: "Left derived text.", derivedFromCandidateIds: [sourceId] }),
      right = await materials.intake({ requestId: "candidate-scope-right", name: "right.md", mode: "text", text: "Right derived text.", derivedFromCandidateIds: [sourceId] }),
      merge = await materials.intake({ requestId: "candidate-scope-merge", name: "merge.md", mode: "text", text: "Merged derived text.", derivedFromCandidateIds: [left.id, right.id] }),
      originalBlob = materials.blob.bind(materials), otherMaterials = new KernelMaterials(f.k.database, f.k.projectId);
    let sharedSourceReads = 0;
    const originalGet = f.k.database.get.bind(f.k.database);
    f.k.database.get = ((sql: string, ...params: unknown[]) => {
      if (sql.startsWith("SELECT data,status,request_id FROM research_material_candidates") && params[1] === sourceId) sharedSourceReads += 1;
      return originalGet(sql, ...params);
    });
    try {
      withMaterialVerificationScope(f.k.database, f.k.projectId, () => {
        materials.candidate(merge.id);
        otherMaterials.candidate(left.id);
        materials.candidate(right.id);
        const first = materials.blob(f.source.material.original.digest, f.source.material.original.bytes);
        first.fill(0);
        const cachedCopy = otherMaterials.blob(f.source.material.original.digest, f.source.material.original.bytes);
        expect(cachedCopy.equals(first)).toBe(false);
        expect(createHash("sha256").update(cachedCopy).digest("hex")).toBe(f.source.material.original.digest);
      });
    } finally {
      f.k.database.get = originalGet;
    }
    expect(sharedSourceReads).toBe(1);
    expect(originalBlob(f.source.material.original.digest, f.source.material.original.bytes).length).toBe(f.source.material.original.bytes);

    withTransaction(f.k.database, () => f.k.database.withKernelWrite("workflow", () =>
      f.k.database.run("UPDATE research_material_candidates SET status='forgotten' WHERE project_id=? AND candidate_id=?", f.k.projectId, sourceId)));
    expect(() => withMaterialVerificationScope(f.k.database, f.k.projectId, () => new KernelMaterials(f.k.database, f.k.projectId).candidate(merge.id))).toThrow();
  } finally { await f.close(); }
});

it("reads an exact manuscript draft without loading its other versions", async () => {
  const f = await agentFixture();
  try {
    const manuscripts = new KernelManuscripts(f.k.database, f.k.projectId), created = await manuscripts.create({ requestId: "external-reflow-exact-read-seed", title: "Exact draft read", language: "en" }),
      introduction = created.manuscript.sections.find(section => section.kind === "introduction")?.blocks[0];
    if (!introduction) throw Error("fixture_introduction_missing");
    let current = created;
    for (let index = 0; index < 4; index++) current = await manuscripts.save({ manuscriptId: created.manuscript.manuscriptId, draftId: current.manuscript.draftId,
      requestId: `external-reflow-exact-read-${index}`, edits: [{ blockId: introduction.id, text: `Version ${index}` }] });
    const targetDraftId = created.manuscript.draftId,
      draftRows = f.k.database.all<{ candidate_id: string; request_id: string }>("SELECT candidate_id,request_id FROM research_material_candidates WHERE project_id=? AND request_id LIKE ? ORDER BY rowid",
        f.k.projectId, `manuscript:draft:${created.manuscript.manuscriptId}:%`),
      targetRow = draftRows.find(row => row.request_id === `manuscript:draft:${created.manuscript.manuscriptId}:${targetDraftId}`),
      originalCandidate = manuscripts.materials.candidate.bind(manuscripts.materials), loadedCandidateIds: string[] = [];
    expect(draftRows.length).toBeGreaterThan(1);
    expect(targetRow).toBeDefined();
    manuscripts.materials.candidate = (candidateId, ...args) => {
      loadedCandidateIds.push(candidateId);
      return originalCandidate(candidateId, ...args);
    };

    const read = (manuscripts as unknown as { doc(manuscriptId: string, draftId: string): { document: { draftId: string } } }).doc(created.manuscript.manuscriptId, targetDraftId);
    expect(read.document.draftId).toBe(targetDraftId);
    expect(loadedCandidateIds).toEqual([targetRow?.candidate_id]);

    let exactCandidateRowReads = 0;
    const originalGet = f.k.database.get.bind(f.k.database);
    f.k.database.get = ((sql: string, ...params: unknown[]) => {
      if (sql.startsWith("SELECT data,status,request_id FROM research_material_candidates") && params[1] === targetRow?.candidate_id) exactCandidateRowReads += 1;
      return originalGet(sql, ...params);
    });
    try {
      expect(manuscripts.read({ manuscriptId: created.manuscript.manuscriptId, draftId: targetDraftId }).manuscript.draftId).toBe(targetDraftId);
    } finally {
      f.k.database.get = originalGet;
    }
    expect(exactCandidateRowReads).toBe(1);
    exactCandidateRowReads = 0;
    f.k.database.get = ((sql: string, ...params: unknown[]) => {
      if (sql.startsWith("SELECT data,status,request_id FROM research_material_candidates") && params[1] === targetRow?.candidate_id) exactCandidateRowReads += 1;
      return originalGet(sql, ...params);
    });
    try {
      expect(manuscripts.list().manuscripts.some(item => item.manuscriptId === created.manuscript.manuscriptId)).toBe(true);
    } finally {
      f.k.database.get = originalGet;
    }
    expect(exactCandidateRowReads).toBe(1);
  } finally { await f.close(); }
});

it("recovers an earlier external draft while its formal parent is current and rejects it after the head advances", async () => {
  const f = await agentFixture();
  try {
    const manuscripts = new KernelManuscripts(f.k.database, f.k.projectId), created = await manuscripts.create({ requestId: "external-reflow-multi-candidate-seed", title: "Concurrent external candidates", language: "en" }),
      abstract = created.manuscript.sections.find(section => section.kind === "abstract")?.blocks[0], introduction = created.manuscript.sections.find(section => section.kind === "introduction")?.blocks[0];
    if (!abstract || !introduction) throw Error("fixture_manuscript_blocks_missing");
    const baselineDraft = await manuscripts.save({ manuscriptId: created.manuscript.manuscriptId, draftId: created.manuscript.draftId, requestId: "external-reflow-multi-candidate-baseline",
      edits: [{ blockId: abstract.id, text: "Baseline abstract." }, { blockId: introduction.id, text: "Baseline introduction." }] }),
      baseline = await adopt(f, manuscripts, baselineDraft, "external-reflow-multi-candidate-adopt"), adoption = required(baseline.adoption, "multi-candidate-adoption"),
      handoff = new KernelManuscriptHandoff(f.k.database, f.k.projectId), exported = handoff.preview({ manuscriptId: baseline.manuscript.manuscriptId, draftId: baseline.manuscript.draftId,
        artifactId: adoption.artifactId, revisionId: adoption.revisionId, attachments: [] }),
      body = required(exported.files.find(file => file.name === "研究稿件.md")?.text, "multi-candidate-markdown"),
      changed = body.replace("Baseline abstract.", "External abstract.").replace("Baseline introduction.", "External introduction."),
      imported = await manuscripts.externalImport({ manuscriptId: baseline.manuscript.manuscriptId, baselineDraftId: baseline.manuscript.draftId, baselineReceiptId: adoption.receiptId,
        format: "markdown", name: "multi-candidate.md", requestId: "external-reflow-multi-candidate-import" }, Buffer.from(changed)),
      compared = manuscripts.externalCompare({ candidateId: imported.snapshot.candidateId }),
      saveChoice = (blockId: string, requestId: string) => manuscripts.externalSave({ candidateId: imported.snapshot.candidateId, expectedHeadDraftId: compared.head.draftId,
        previewHash: compared.previewHash, requestId, resolutions: [{ sectionId: sectionIdForBlock(baseline.manuscript, blockId), blockId, choice: "external" }] }),
      candidateA = await saveChoice(introduction.id, "external-reflow-multi-candidate-save-a"), candidateB = await saveChoice(abstract.id, "external-reflow-multi-candidate-save-b"),
      draftA = required(candidateA.read, "external-candidate-a"), draftB = required(candidateB.read, "external-candidate-b");
    expect(candidateA.changed).toBe(true);
    expect(candidateB.changed).toBe(true);
    expect(draftA.manuscript.draftId).not.toBe(draftB.manuscript.draftId);
    expect(draftA.manuscript.parentDraftId).toBe(baseline.manuscript.draftId);
    expect(draftB.manuscript.parentDraftId).toBe(baseline.manuscript.draftId);

    const reviewA = await f.k.manuscriptPrepareAdoption({ manuscriptId: baseline.manuscript.manuscriptId, draftId: draftA.manuscript.draftId,
      previewHash: draftA.previewHash, requestId: "external-reflow-multi-candidate-prepare-a", reason: "Review the first external candidate", target: null }, f.cap);
    expect(reviewA.manuscript.draftId).toBe(draftA.manuscript.draftId);

    const parallel = await manuscripts.save({ manuscriptId: baseline.manuscript.manuscriptId, draftId: baseline.manuscript.draftId, requestId: "external-reflow-multi-candidate-advance",
      edits: [{ blockId: abstract.id, text: "Parallel locally adopted abstract." }] }), advanced = await adopt(f, manuscripts, parallel, "external-reflow-multi-candidate-advance-adopt");
    expect(advanced.adoption?.draftId).toBe(advanced.manuscript.draftId);
    await expect(f.k.manuscriptPrepareAdoption({ manuscriptId: baseline.manuscript.manuscriptId, draftId: draftA.manuscript.draftId,
      previewHash: draftA.previewHash, requestId: "external-reflow-multi-candidate-prepare-a-stale", reason: "Try the stale external candidate", target: null }, f.cap))
      .rejects.toThrow("manuscript_binding_changed");
  } finally { await f.close(); }
});

it("preserves legacy 1.0.0 snapshots while assigning the same bytes a new identity under the current parser", async () => {
  const f = await agentFixture();
  try {
    const manuscripts = new KernelManuscripts(f.k.database, f.k.projectId), created = await manuscripts.create({ requestId: "external-reflow-parser-version-seed", title: "Parser identity", language: "en" }),
      baseline = await adopt(f, manuscripts, created, "external-reflow-parser-version-adopt"), adoption = required(baseline.adoption, "parser-version-adoption"),
      projection = manuscripts.exportProjection({ manuscriptId: baseline.manuscript.manuscriptId, draftId: baseline.manuscript.draftId, artifactId: adoption.artifactId, revisionId: adoption.revisionId }),
      handoff = new KernelManuscriptHandoff(f.k.database, f.k.projectId), exported = handoff.preview({ manuscriptId: baseline.manuscript.manuscriptId, draftId: baseline.manuscript.draftId,
        artifactId: adoption.artifactId, revisionId: adoption.revisionId, attachments: [] }),
      name = "same-input.md", bytes = Buffer.from(required(exported.files.find(file => file.name === "研究稿件.md")?.text, "parser-version-markdown")),
      parserResult = parseExternalManuscriptSnapshot({ bytes, format: "markdown", projection, baseMarkdown: baseline.markdown }),
      baselineCandidateId = required(f.k.database.get<{ candidate_id: string }>("SELECT candidate_id FROM research_material_candidates WHERE project_id=? AND request_id=?",
        f.k.projectId, `manuscript:draft:${baseline.manuscript.manuscriptId}:${baseline.manuscript.draftId}`)?.candidate_id, "parser-version-baseline-candidate"),
      baselineIdentity = { projectId: f.k.projectId, manuscriptId: baseline.manuscript.manuscriptId, draftId: baseline.manuscript.draftId, artifactId: adoption.artifactId,
        revisionId: adoption.revisionId, receiptId: adoption.receiptId, revisionDigest: adoption.revisionDigest, candidateId: baselineCandidateId, projectionHash: projection.projectionHash },
      rawDigest = parserResult.rawDigest,
      legacySnapshotId = kernelHash({ projectId: f.k.projectId, manuscriptId: baseline.manuscript.manuscriptId, format: "markdown", name, rawDigest, baseline: baselineIdentity }),
      rawCandidate = await manuscripts.materials.intake({ requestId: `manuscript:external:raw:${legacySnapshotId}`, name, mode: "copy", derivedFromCandidateIds: [baselineCandidateId] }, bytes),
      legacySnapshot = { format: "sestina-manuscript-external-snapshot", schemaVersion: "1.0.0", projectId: f.k.projectId, manuscriptId: baseline.manuscript.manuscriptId,
        snapshotId: legacySnapshotId, rawCandidateId: rawCandidate.id, fileFormat: "markdown", name, createdAt: rawCandidate.createdAt, rawDigest, parserVersion: "1.0.0",
        baseline: baselineIdentity, authorMetadata: parserResult.authorMetadata, blocks: parserResult.blocks, unmapped: parserResult.unmapped,
        unsupported: parserResult.unsupported, warnings: parserResult.warnings },
      legacyCandidate = await manuscripts.materials.intake({ requestId: `manuscript:external:snapshot:${legacySnapshotId}`, name: "外部稿件候选快照.json", mode: "text",
        text: JSON.stringify(legacySnapshot), derivedFromCandidateIds: [rawCandidate.id, baselineCandidateId] });
    expect(manuscripts.externalRead({ candidateId: legacyCandidate.id }).parserVersion).toBe("1.0.0");
    const previousSnapshotId = kernelHash({ projectId: f.k.projectId, manuscriptId: baseline.manuscript.manuscriptId, format: "markdown", name, rawDigest,
      parserVersion: "1.0.7", baseline: baselineIdentity });
    const previousRaw = await manuscripts.materials.intake({ requestId: `manuscript:external:raw:${previousSnapshotId}`, name, mode: "copy", derivedFromCandidateIds: [baselineCandidateId] }, bytes);
    const previousSnapshot = { ...legacySnapshot, snapshotId: previousSnapshotId, rawCandidateId: previousRaw.id, parserVersion: "1.0.7", comments: [] };
    const previousCandidate = await manuscripts.materials.intake({ requestId: `manuscript:external:snapshot:${previousSnapshotId}`, name: "外部稿件候选快照.json", mode: "text",
      text: JSON.stringify(previousSnapshot), derivedFromCandidateIds: [previousRaw.id, baselineCandidateId] });
    expect(manuscripts.externalRead({ candidateId: previousCandidate.id }).parserVersion).toBe("1.0.7");
    const imported = await manuscripts.externalImport({ manuscriptId: baseline.manuscript.manuscriptId, baselineDraftId: baseline.manuscript.draftId,
      baselineReceiptId: adoption.receiptId, format: "markdown", name, requestId: "external-reflow-parser-version-import" }, bytes);
    expect(imported.snapshot.parserVersion).toBe(MANUSCRIPT_EXTERNAL_PARSER_VERSION);
    expect(imported.snapshot.candidateId).not.toBe(legacyCandidate.id);
    expect(imported.snapshot.candidateId).not.toBe(previousCandidate.id);
    expect(manuscripts.externalRead({ candidateId: legacyCandidate.id }).parserVersion).toBe("1.0.0");
    expect(manuscripts.externalRead({ candidateId: previousCandidate.id }).parserVersion).toBe("1.0.7");
    const repeated = await manuscripts.externalImport({ manuscriptId: baseline.manuscript.manuscriptId, baselineDraftId: baseline.manuscript.draftId,
      baselineReceiptId: adoption.receiptId, format: "markdown", name, requestId: "external-reflow-parser-version-import" }, bytes);
    expect(repeated.snapshot.candidateId).toBe(imported.snapshot.candidateId);
  } finally { await f.close(); }
});

it("invalidates a comparison when the adopted head moves and allows Review adoption without upgrading stale numeric bindings", async () => {
  const f = await agentFixture();
  try {
    const manuscripts = new KernelManuscripts(f.k.database, f.k.projectId), created = await manuscripts.create({ requestId: "external-reflow-stale-seed", title: "Stale reflow", language: "en" }),
      abstract = created.manuscript.sections.find(section => section.kind === "abstract")?.blocks[0];
    if (!abstract) throw Error("fixture_abstract_missing");
    const baselineDraft = await manuscripts.save({ manuscriptId: created.manuscript.manuscriptId, draftId: created.manuscript.draftId, requestId: "external-reflow-stale-baseline",
      edits: [{ blockId: abstract.id, text: "The source reports 12 participants." }] }), baseline = await adopt(f, manuscripts, baselineDraft, "external-reflow-stale-adopt"), adoption = required(baseline.adoption, "baseline-adoption"),
      handoff = new KernelManuscriptHandoff(f.k.database, f.k.projectId), exported = handoff.preview({ manuscriptId: baseline.manuscript.manuscriptId, draftId: baseline.manuscript.draftId,
        artifactId: adoption.artifactId, revisionId: adoption.revisionId, attachments: [] }), body = required(exported.files.find(file => file.name === "研究稿件.md")?.text, "markdown-body"),
      changed = body.replace("The source reports 12 participants.", "The source reports 14 participants."), api = manuscripts as unknown as {
        externalImport(input: unknown, bytes: Uint8Array): Promise<{ snapshot: { candidateId: string } }>;
        externalCompare(input: unknown): { previewHash: string; head: { draftId: string } };
        externalSave(input: unknown): Promise<unknown>;
      }, imported = await api.externalImport({ manuscriptId: baseline.manuscript.manuscriptId, baselineDraftId: baseline.manuscript.draftId, baselineReceiptId: adoption.receiptId,
        format: "markdown", name: "numeric.md", requestId: "external-reflow-numeric" }, Buffer.from(changed)), compared = api.externalCompare({ candidateId: imported.snapshot.candidateId }),
      parallel = await manuscripts.save({ manuscriptId: baseline.manuscript.manuscriptId, draftId: baseline.manuscript.draftId, requestId: "external-reflow-stale-local",
        edits: [{ blockId: abstract.id, text: "The source reports 12 participants after local review." }] }), current = await adopt(f, manuscripts, parallel, "external-reflow-stale-local-adoption");
    await expect(api.externalSave({ candidateId: imported.snapshot.candidateId, expectedHeadDraftId: compared.head.draftId, previewHash: compared.previewHash, requestId: "external-reflow-stale-save",
      resolutions: [{ sectionId: sectionIdForBlock(baseline.manuscript, abstract.id), blockId: abstract.id, choice: "external" }] })).rejects.toThrow("manuscript_binding_changed");
    expect(current.adoption?.draftId).toBe(current.manuscript.draftId);
  } finally { await f.close(); }
});

it("rejects a previously prepared external Review when another adopted branch advances the manuscript head", async () => {
  const f = await agentFixture();
  try {
    const manuscripts = new KernelManuscripts(f.k.database, f.k.projectId), created = await manuscripts.create({ requestId: "external-reflow-review-fence-seed", title: "Review fence", language: "en" }),
      abstract = created.manuscript.sections.find(section => section.kind === "abstract")?.blocks[0], introduction = created.manuscript.sections.find(section => section.kind === "introduction")?.blocks[0];
    if (!abstract || !introduction) throw Error("fixture_manuscript_blocks_missing");
    const baselineDraft = await manuscripts.save({ manuscriptId: created.manuscript.manuscriptId, draftId: created.manuscript.draftId, requestId: "external-reflow-review-fence-baseline",
      edits: [{ blockId: abstract.id, text: "Baseline abstract." }, { blockId: introduction.id, text: "Baseline introduction." }] }),
      baseline = await adopt(f, manuscripts, baselineDraft, "external-reflow-review-fence-adopt"), adoption = required(baseline.adoption, "review-fence-baseline-adoption"),
      handoff = new KernelManuscriptHandoff(f.k.database, f.k.projectId), exported = handoff.preview({ manuscriptId: baseline.manuscript.manuscriptId, draftId: baseline.manuscript.draftId,
        artifactId: adoption.artifactId, revisionId: adoption.revisionId, attachments: [] }), body = required(exported.files.find(file => file.name === "研究稿件.md")?.text, "review-fence-markdown"),
      changed = body.replace("Baseline introduction.", "External introduction edit."), api = manuscripts as unknown as {
        externalImport(input: unknown, bytes: Uint8Array): Promise<{ snapshot: { candidateId: string } }>;
        externalCompare(input: unknown): { previewHash: string; head: { draftId: string } };
        externalSave(input: unknown): Promise<{ changed: boolean; read: Awaited<ReturnType<KernelManuscripts["read"]>> | null }>;
      }, imported = await api.externalImport({ manuscriptId: baseline.manuscript.manuscriptId, baselineDraftId: baseline.manuscript.draftId, baselineReceiptId: adoption.receiptId,
        format: "markdown", name: "review-fence.md", requestId: "external-reflow-review-fence-import" }, Buffer.from(changed)), compared = api.externalCompare({ candidateId: imported.snapshot.candidateId }),
      saved = await api.externalSave({ candidateId: imported.snapshot.candidateId, expectedHeadDraftId: compared.head.draftId, previewHash: compared.previewHash,
        requestId: "external-reflow-review-fence-save", resolutions: [{ sectionId: sectionIdForBlock(baseline.manuscript, introduction.id),
          blockId: introduction.id, choice: "external" }] });
    expect(saved.changed).toBe(true);
    const oldReview = await f.k.manuscriptPrepareAdoption({ manuscriptId: baseline.manuscript.manuscriptId, draftId: required(saved.read, "review-fence-saved-draft").manuscript.draftId,
      previewHash: required(saved.read, "review-fence-read").previewHash, requestId: "external-reflow-review-fence-old-review", reason: "Review the external prose edit", target: null }, f.cap),
      oldEffect = required(oldReview.review.effectDraft, "review-fence-old-effect"), parallel = await manuscripts.save({ manuscriptId: baseline.manuscript.manuscriptId,
        draftId: baseline.manuscript.draftId, requestId: "external-reflow-review-fence-local", edits: [{ blockId: abstract.id, text: "Parallel locally adopted abstract." }] }),
      current = await adopt(f, manuscripts, parallel, "external-reflow-review-fence-local-adoption");
    expect(current.adoption?.draftId).toBe(current.manuscript.draftId);
    expect(() => f.k.commitEffect(oldReview.review.id, oldReview.review.version, oldEffect.previewHash, required(oldEffect.authorityCommandId, "review-fence-old-command"), f.cap))
      .toThrow("stale_revision");
    expect(manuscripts.read({ manuscriptId: baseline.manuscript.manuscriptId }).manuscript.sections.find(section => section.kind === "introduction")?.blocks[0]?.text)
      .toBe("Baseline introduction.");
  } finally { await f.close(); }
});

it("maps the managed snapshot output limit to an external-file limit without leaving a candidate or changing the selected bytes", async () => {
  const f = await agentFixture();
  try {
    const manuscripts = new KernelManuscripts(f.k.database, f.k.projectId), created = await manuscripts.create({ requestId: "external-reflow-limit-seed", title: "Snapshot limit", language: "en" }),
      introduction = created.manuscript.sections.find(section => section.kind === "introduction")?.blocks[0];
    if (!introduction) throw Error("fixture_introduction_missing");
    const baselineText = "x".repeat(1_100_000), baselineDraft = await manuscripts.save({ manuscriptId: created.manuscript.manuscriptId, draftId: created.manuscript.draftId,
      requestId: "external-reflow-limit-baseline", edits: [{ blockId: introduction.id, text: baselineText }] }), baseline = await adopt(f, manuscripts, baselineDraft, "external-reflow-limit-adopt"),
      adoption = required(baseline.adoption, "external-limit-adoption"), handoff = new KernelManuscriptHandoff(f.k.database, f.k.projectId), exported = handoff.preview({ manuscriptId: baseline.manuscript.manuscriptId,
        draftId: baseline.manuscript.draftId, artifactId: adoption.artifactId, revisionId: adoption.revisionId, attachments: [] }),
      originalText = required(exported.files.find(file => file.name === "研究稿件.md")?.text, "external-limit-markdown"), changedText = originalText.replace(baselineText, "y".repeat(1_100_000)),
      sourceBytes = Buffer.from(changedText), originalBytes = Buffer.from(sourceBytes), before = f.k.database.all<{ request_id: string }>(
        "SELECT request_id FROM research_material_candidates WHERE project_id=? AND request_id LIKE 'manuscript:external:%'", f.k.projectId);
    expect(changedText).not.toBe(originalText);
    await expect(manuscripts.externalImport({ manuscriptId: baseline.manuscript.manuscriptId, baselineDraftId: baseline.manuscript.draftId, baselineReceiptId: adoption.receiptId,
      format: "markdown", name: "over-output-limit.md", requestId: "external-reflow-limit-import" }, sourceBytes)).rejects.toMatchObject({ code: "external_manuscript_limit" });
    expect(sourceBytes).toEqual(originalBytes);
    expect(f.k.database.all<{ request_id: string }>("SELECT request_id FROM research_material_candidates WHERE project_id=? AND request_id LIKE 'manuscript:external:%'", f.k.projectId))
      .toEqual(before);
    expect(manuscripts.externalList({ manuscriptId: baseline.manuscript.manuscriptId }).candidates).toEqual([]);
  } finally { await f.close(); }
});

it("runs the bounded DOCX structure validator before generic material intake and leaves malformed input unregistered", async () => {
  const f = await agentFixture();
  try {
    const manuscripts = new KernelManuscripts(f.k.database, f.k.projectId), created = await manuscripts.create({ requestId: "external-reflow-docx-preflight-seed", title: "DOCX preflight", language: "en" }),
      baseline = await adopt(f, manuscripts, created, "external-reflow-docx-preflight-adopt"), adoption = required(baseline.adoption, "docx-preflight-adoption"),
      bytes = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0x00]), originalBytes = Buffer.from(bytes),
      before = f.k.database.all<{ request_id: string }>("SELECT request_id FROM research_material_candidates WHERE project_id=? AND request_id LIKE 'manuscript:external:%'", f.k.projectId);
    await expect(manuscripts.externalImport({ manuscriptId: baseline.manuscript.manuscriptId, baselineDraftId: baseline.manuscript.draftId, baselineReceiptId: adoption.receiptId,
      format: "docx", name: "malformed.docx", requestId: "external-reflow-docx-preflight-import" }, bytes)).rejects.toMatchObject({ code: "external_manuscript_invalid" });
    expect(bytes).toEqual(originalBytes);
    expect(f.k.database.all<{ request_id: string }>("SELECT request_id FROM research_material_candidates WHERE project_id=? AND request_id LIKE 'manuscript:external:%'", f.k.projectId))
      .toEqual(before);
    expect(manuscripts.externalList({ manuscriptId: baseline.manuscript.manuscriptId }).candidates).toEqual([]);
  } finally { await f.close(); }
});

it("treats an unchanged external return as a no-op and keeps changed numeric text adoptable with calibration status", async () => {
  const f = await agentFixture();
  try {
    const manuscripts = new KernelManuscripts(f.k.database, f.k.projectId), created = await manuscripts.create({ requestId: "external-reflow-numeric-adoption", title: "Calibration reflow", language: "en" }),
      abstract = created.manuscript.sections.find(section => section.kind === "abstract")?.blocks[0];
    if (!abstract) throw Error("fixture_abstract_missing");
    const baselineDraft = await manuscripts.save({ manuscriptId: created.manuscript.manuscriptId, draftId: created.manuscript.draftId, requestId: "external-reflow-numeric-baseline",
      edits: [{ blockId: abstract.id, text: "The source reports 12 participants." }] }), baseline = await adopt(f, manuscripts, baselineDraft, "external-reflow-numeric-adopt"),
      adoption = required(baseline.adoption, "numeric-baseline-adoption"), handoff = new KernelManuscriptHandoff(f.k.database, f.k.projectId), exported = handoff.preview({ manuscriptId: baseline.manuscript.manuscriptId,
        draftId: baseline.manuscript.draftId, artifactId: adoption.artifactId, revisionId: adoption.revisionId, attachments: [] }), body = required(exported.files.find(file => file.name === "研究稿件.md")?.text, "numeric-markdown"),
      api = manuscripts as unknown as {
        externalImport(input: unknown, bytes: Uint8Array): Promise<{ snapshot: { candidateId: string } }>;
        externalCompare(input: unknown): { previewHash: string; head: { draftId: string }; blocks: { blockId: string; status: string }[] };
        externalSave(input: unknown): Promise<{ changed: boolean; read: Awaited<ReturnType<KernelManuscripts["read"]>> | null }>;
      };
    const sameImport = await api.externalImport({ manuscriptId: baseline.manuscript.manuscriptId, baselineDraftId: baseline.manuscript.draftId, baselineReceiptId: adoption.receiptId,
      format: "markdown", name: "same.md", requestId: "external-reflow-same" }, Buffer.from(body)), sameCompare = api.externalCompare({ candidateId: sameImport.snapshot.candidateId });
    expect(sameCompare.blocks.find(block => block.blockId === abstract.id)?.status).toBe("unchanged");
    expect(await api.externalSave({ candidateId: sameImport.snapshot.candidateId, expectedHeadDraftId: baseline.manuscript.draftId, previewHash: sameCompare.previewHash,
      requestId: "external-reflow-noop", resolutions: [] })).toEqual({ changed: false, read: null });

    const changed = body.replace("The source reports 12 participants.", "The source reports 14 participants."), imported = await api.externalImport({ manuscriptId: baseline.manuscript.manuscriptId,
      baselineDraftId: baseline.manuscript.draftId, baselineReceiptId: adoption.receiptId, format: "markdown", name: "numeric-change.md", requestId: "external-reflow-numeric-changed" }, Buffer.from(changed)),
      compared = api.externalCompare({ candidateId: imported.snapshot.candidateId }), saved = await api.externalSave({ candidateId: imported.snapshot.candidateId,
        expectedHeadDraftId: compared.head.draftId, previewHash: compared.previewHash, requestId: "external-reflow-numeric-accept",
        resolutions: [{ sectionId: sectionIdForBlock(baseline.manuscript, abstract.id), blockId: abstract.id, choice: "external" }] }),
      accepted = required(saved.read, "numeric-external-save"), acceptedBlock = accepted.manuscript.sections.flatMap(section => section.blocks).find(block => block.id === abstract.id);
    expect(saved.changed).toBe(true);
    expect(acceptedBlock).toMatchObject({ text: "The source reports 14 participants.", updateStatus: "needs_calibration", bindingStatus: "unverified" });
    const adopted = await adopt(f, manuscripts, accepted, "external-reflow-numeric-review-adoption");
    expect(adopted.adoption?.draftId).toBe(accepted.manuscript.draftId);
    expect(adopted.manuscript.sections.flatMap(section => section.blocks).find(block => block.id === abstract.id)).toMatchObject({ updateStatus: "needs_calibration", bindingStatus: "unverified" });
  } finally { await f.close(); }
});

it("reports a same-text local citation rebind as a local authority change", async () => {
  const f = await agentFixture();
  try {
    const manuscripts = new KernelManuscripts(f.k.database, f.k.projectId), created = await manuscripts.create({ requestId: "external-reflow-rebound-source", title: "Source binding comparison", language: "en" }),
      sourceValue = f.source.sourceRef;
    if (!sourceValue) throw Error("synthetic_source_ref_missing");
    const sourceRef = parseMaterialSourceRef(sourceValue), quote = f.source.text, section = created.manuscript.sections.find(item => item.kind === "abstract"), block = section?.blocks[0];
    if (!section || !block) throw Error("synthetic_abstract_missing");
    const citation = { sourceKey: `${sourceRef.artifactId}:${sourceRef.revisionId}:${sourceRef.fragmentId}`, start: 0, end: quote.length, quote, sourceRef,
        locator: { ...sourceRef.locator, start: sourceRef.locator.start, end: sourceRef.locator.start + quote.length }, manuscriptLocation: { sectionId: section.id, blockId: block.id, offset: quote.length } },
      reference = { id: manuscriptReferenceId(sourceRef), sourceRef, sourceName: f.source.material.name, title: null, authors: [], year: null, doi: null, missingFields: ["author", "year", "doi", "title"] as const },
      baselineId = `md_${"b".repeat(32)}`, document = { ...created.manuscript, draftId: baselineId, parentDraftId: created.manuscript.draftId, previousDraftId: created.manuscript.draftId,
        version: created.manuscript.version + 1, references: [reference], sections: created.manuscript.sections.map(item => item.id !== section.id ? item : { ...item, blocks: item.blocks.map(current => current.id !== block.id ? current :
          { ...current, kind: "literature" as const, basis: "source_fact" as const, text: quote, sourceRefs: [sourceRef], citations: [citation] }) }) };
    await manuscripts.materials.intake({ requestId: `manuscript:draft:${document.manuscriptId}:${baselineId}`, name: "研究稿件.json", mode: "text", text: JSON.stringify(document) });
    const baselineDraft = manuscripts.read({ manuscriptId: document.manuscriptId, draftId: baselineId }), baselineAdopted = await adopt(f, manuscripts, baselineDraft, "external-reflow-source-baseline"),
      adoption = required(baselineAdopted.adoption, "source-baseline-adoption"), handoff = new KernelManuscriptHandoff(f.k.database, f.k.projectId), exported = handoff.preview({ manuscriptId: document.manuscriptId,
        draftId: baselineId, artifactId: adoption.artifactId, revisionId: adoption.revisionId, attachments: [] }), markdown = required(exported.files.find(file => file.name === "研究稿件.md")?.text, "source-baseline-markdown"),
      nextCandidate = await f.k.intakeMaterial({ requestId: "external-reflow-source-next-revision", name: "Source-A.md", mode: "text", text: `${f.source.text}\nA new version note.` }, f.cap),
      assessment = f.k.createReview("Append synthetic source revision for rebind comparison", f.cap), ready = await f.k.skipAssessment(assessment.id, assessment.version, f.cap),
      sourceReview = f.k.prepareEffect(ready.id, ready.version, { kind: "append_revision", candidateId: nextCandidate.id, artifactId: sourceRef.artifactId, expectedCurrentRevision: sourceRef.revisionId, reason: "Rebind a synthetic citation to an appended source revision" }, f.cap),
      sourceEffect = required(sourceReview.effectDraft, "source-rebind-effect"), sourceReceipt = f.k.commitEffect(sourceReview.id, sourceReview.version, sourceEffect.previewHash,
        required(sourceEffect.authorityCommandId, "source-rebind-command"), f.cap), nextRevisionId = required(sourceReceipt.resultingObjects.find(object => object.kind === "revision")?.id, "source-rebind-revision"),
      updatePreview = manuscripts.checkUpdates({ manuscriptId: document.manuscriptId, draftId: baselineId });
    const locallyRebound = await manuscripts.update({ manuscriptId: document.manuscriptId, draftId: baselineId, requestId: "external-reflow-source-local-rebind",
      previewHash: updatePreview.previewHash, blockIds: [block.id], sourceChoices: [{ kind: "source", artifactId: sourceRef.artifactId, revisionId: nextRevisionId }] }),
      current = await adopt(f, manuscripts, locallyRebound, "external-reflow-source-local-rebound-adoption"), currentAdoption = required(current.adoption, "source-current-adoption"),
      api = manuscripts as unknown as { externalImport(input: unknown, bytes: Uint8Array): Promise<{ snapshot: { candidateId: string } }>; externalCompare(input: unknown): { blocks: { blockId: string; status: string; impacts: string[] }[] } },
      imported = await api.externalImport({ manuscriptId: document.manuscriptId, baselineDraftId: baselineId, baselineReceiptId: adoption.receiptId, format: "markdown", name: "old-export.md", requestId: "external-reflow-old-export" }, Buffer.from(markdown)),
      compared = api.externalCompare({ candidateId: imported.snapshot.candidateId }), row = compared.blocks.find(item => item.blockId === block.id);
    expect(currentAdoption.draftId).toBe(locallyRebound.manuscript.draftId);
    expect(locallyRebound.manuscript.sections.flatMap(item => item.blocks).find(item => item.id === block.id)?.text).toBe(quote);
    expect(row?.status).toBe("local_only");
    expect(row?.impacts).toContain("local_source_or_binding_changed");
  } finally { await f.close(); }
});

it("does not let manual mapping turn generated or unanchored structure into manuscript prose", async () => {
  const f = await agentFixture();
  try {
    const manuscripts = new KernelManuscripts(f.k.database, f.k.projectId), created = await manuscripts.create({ requestId: "external-reflow-unsafe-map-seed", title: "Unsafe mapping", language: "en" }),
      abstract = created.manuscript.sections.find(section => section.kind === "abstract")?.blocks[0];
    if (!abstract) throw Error("fixture_abstract_missing");
    const baselineDraft = await manuscripts.save({ manuscriptId: created.manuscript.manuscriptId, draftId: created.manuscript.draftId, requestId: "external-reflow-unsafe-map-baseline",
      edits: [{ blockId: abstract.id, text: "A verified baseline sentence." }] }), baseline = await adopt(f, manuscripts, baselineDraft, "external-reflow-unsafe-map-adopt"),
      adoption = required(baseline.adoption, "unsafe-map-adoption"), handoff = new KernelManuscriptHandoff(f.k.database, f.k.projectId), exported = handoff.preview({ manuscriptId: baseline.manuscript.manuscriptId,
        draftId: baseline.manuscript.draftId, artifactId: adoption.artifactId, revisionId: adoption.revisionId, attachments: [] }),
      original = required(exported.files.find(file => file.name === "研究稿件.md")?.text, "unsafe-map-markdown"),
      unanchored = original.replace(/<!-- sestina:block:start:[^>]+ -->\r?\n/g, "").replace(/\r?\n<!-- sestina:block:end:[^>]+ -->/g, "") + "\n\nGenerated source appendix changed outside author blocks.\n",
      api = manuscripts as unknown as {
        externalImport(input: unknown, bytes: Uint8Array): Promise<{ snapshot: { candidateId: string; unmapped: { id: string; reason: string }[] } }>;
        externalCompare(input: unknown): unknown;
      }, imported = await api.externalImport({ manuscriptId: baseline.manuscript.manuscriptId, baselineDraftId: baseline.manuscript.draftId,
        baselineReceiptId: adoption.receiptId, format: "markdown", name: "unanchored.md", requestId: "external-reflow-unsafe-map" }, Buffer.from(unanchored)),
      generated = imported.snapshot.unmapped.find(item => item.reason === "unmapped_external_structure_or_generated_text");
    expect(generated).toBeDefined();
    expect(() => api.externalCompare({ candidateId: imported.snapshot.candidateId, mappings: [{ unmappedId: required(generated, "unsafe-generated-item").id,
      sectionId: sectionIdForBlock(baseline.manuscript, abstract.id), blockId: abstract.id }] })).toThrow();
  } finally { await f.close(); }
});

it("permits a clearly chosen legacy Markdown text chunk to map to one existing non-figure block", async () => {
  const f = await agentFixture();
  try {
    const manuscripts = new KernelManuscripts(f.k.database, f.k.projectId), created = await manuscripts.create({ requestId: "external-reflow-legacy-map-seed", title: "Legacy mapping", language: "en" }),
      introduction = created.manuscript.sections.find(section => section.kind === "introduction")?.blocks[0];
    if (!introduction) throw Error("fixture_introduction_missing");
    const baselineDraft = await manuscripts.save({ manuscriptId: created.manuscript.manuscriptId, draftId: created.manuscript.draftId, requestId: "external-reflow-legacy-map-baseline",
      edits: [{ blockId: introduction.id, text: "Local baseline introduction." }] }), baseline = await adopt(f, manuscripts, baselineDraft, "external-reflow-legacy-map-adopt"),
      adoption = required(baseline.adoption, "legacy-map-adoption"), api = manuscripts as unknown as {
        externalImport(input: unknown, bytes: Uint8Array): Promise<{ snapshot: { candidateId: string; unmapped: { id: string; reason: string }[] } }>;
        externalCompare(input: unknown): { previewHash: string; blocks: { blockId: string; externalText: string; status: string }[] };
      }, imported = await api.externalImport({ manuscriptId: baseline.manuscript.manuscriptId, baselineDraftId: baseline.manuscript.draftId,
        baselineReceiptId: adoption.receiptId, format: "markdown", name: "legacy.md", requestId: "external-reflow-legacy-map" }, Buffer.from("Explicitly selected external paragraph.")),
      source = imported.snapshot.unmapped.find(item => item.reason === "legacy_markdown_requires_explicit_block_mapping");
    expect(source).toBeDefined();
    const compare = api.externalCompare({ candidateId: imported.snapshot.candidateId, mappings: [{ unmappedId: required(source, "legacy-markdown-source").id,
      sectionId: sectionIdForBlock(baseline.manuscript, introduction.id), blockId: introduction.id }] });
    expect(compare.blocks.find(block => block.blockId === introduction.id)).toMatchObject({ externalText: "Explicitly selected external paragraph.", status: "external_only" });
  } finally { await f.close(); }
});

it("imports legacy DOCX text only after explicit paragraph mapping and saves it through the shared compare flow", async () => {
  const f = await agentFixture();
  try {
    const manuscripts = new KernelManuscripts(f.k.database, f.k.projectId), created = await manuscripts.create({ requestId: "external-reflow-legacy-docx-seed", title: "Legacy DOCX mapping", language: "en" }),
      introduction = created.manuscript.sections.find(section => section.kind === "introduction")?.blocks[0];
    if (!introduction) throw Error("fixture_introduction_missing");
    const baselineDraft = await manuscripts.save({ manuscriptId: created.manuscript.manuscriptId, draftId: created.manuscript.draftId,
      requestId: "external-reflow-legacy-docx-baseline", edits: [{ blockId: introduction.id, text: "Local baseline introduction." }] }),
      baseline = await adopt(f, manuscripts, baselineDraft, "external-reflow-legacy-docx-adopt"), adoption = required(baseline.adoption, "legacy-docx-adoption"),
      projection = manuscripts.exportProjection({ manuscriptId: baseline.manuscript.manuscriptId, draftId: baseline.manuscript.draftId, artifactId: adoption.artifactId, revisionId: adoption.revisionId }),
      exportedDocx = await createManuscriptDocx(projection), archive = unzipSync(exportedDocx), documentXml = Buffer.from(archive["word/document.xml"] ?? []).toString("utf8"),
      legacyXml = documentXml.replace("Local baseline introduction.", "Explicitly mapped legacy DOCX paragraph.")
        .replace(/<w:bookmarkStart\b(?=[^>]*\bw:name="sestina_n_[^"]+")[^>]*\/>/g, "")
        .replace(/<w:bookmarkEnd\b[^>]*\/>/g, ""), customXml = Buffer.from(archive["docProps/custom.xml"] ?? []).toString("utf8");
    expect(createManuscriptDocxReflowManifest(projection).anchors.length).toBeGreaterThan(0);
    expect(customXml).toContain("SestinaReflowManifest");
    archive["word/document.xml"] = Buffer.from(legacyXml);
    archive["docProps/custom.xml"] = Buffer.from(customXml.replace("SestinaReflowManifest", "RetiredSestinaManifest"));
    const legacyDocx = zipSync(archive), api = manuscripts as unknown as {
      externalImport(input: unknown, bytes: Uint8Array): Promise<{ snapshot: { candidateId: string; unmapped: { id: string; text: string; reason: string }[] } }>;
      externalCompare(input: unknown): { previewHash: string; head: { draftId: string }; blocks: { blockId: string; externalText: string; status: string }[] };
      externalSave(input: unknown): Promise<{ changed: boolean; read: Awaited<ReturnType<KernelManuscripts["read"]>> | null }>;
    }, imported = await api.externalImport({ manuscriptId: baseline.manuscript.manuscriptId, baselineDraftId: baseline.manuscript.draftId,
      baselineReceiptId: adoption.receiptId, format: "docx", name: "legacy.docx", requestId: "external-reflow-legacy-docx-import" }, legacyDocx),
      source = imported.snapshot.unmapped.find(item => item.reason === "legacy_docx_candidate_requires_manual_mapping" && item.text.includes("Explicitly mapped legacy DOCX paragraph."));
    expect(source).toBeDefined();
    const mapping = { unmappedId: required(source, "legacy-docx-source").id, sectionId: sectionIdForBlock(baseline.manuscript, introduction.id), blockId: introduction.id },
      compared = api.externalCompare({ candidateId: imported.snapshot.candidateId, mappings: [mapping] });
    expect(compared.blocks.find(block => block.blockId === introduction.id)).toMatchObject({ externalText: "Explicitly mapped legacy DOCX paragraph.", status: "external_only" });
    const saved = await api.externalSave({ candidateId: imported.snapshot.candidateId, expectedHeadDraftId: compared.head.draftId, previewHash: compared.previewHash,
      requestId: "external-reflow-legacy-docx-save", mappings: [mapping], resolutions: [{ sectionId: mapping.sectionId, blockId: introduction.id, choice: "external" }] });
    expect(saved.changed).toBe(true);
    expect(saved.read?.manuscript.sections.find(section => section.id === mapping.sectionId)?.blocks.find(block => block.id === introduction.id)?.text)
      .toBe("Explicitly mapped legacy DOCX paragraph.");
  } finally { await f.close(); }
});

it("invalidates the frozen file, external snapshot, and saved draft when a referenced source is forgotten", async () => {
  const f = await agentFixture();
  try {
    const manuscripts = new KernelManuscripts(f.k.database, f.k.projectId), created = await manuscripts.create({ requestId: "external-reflow-forget-seed", title: "Forget chain", language: "en" }),
      sourceRef = f.source.sourceRef, abstractSection = created.manuscript.sections.find(section => section.kind === "abstract"), abstract = abstractSection?.blocks[0];
    if (!sourceRef || !abstractSection || !abstract) throw Error("fixture_source_or_abstract_missing");
    const baselineDraftId = `md_${"f".repeat(32)}`, baselineDocument = { ...created.manuscript, draftId: baselineDraftId, parentDraftId: created.manuscript.draftId,
      previousDraftId: created.manuscript.draftId, version: created.manuscript.version + 1,
      sections: created.manuscript.sections.map(section => section.id !== abstractSection.id ? section : { ...section, blocks: section.blocks.map(block => block.id !== abstract.id ? block :
        { ...block, text: "The source reports 120 participants.", basis: "source_fact" as const, sourceRefs: [sourceRef], updateStatus: "review_required" as const }) }) },
      baselineCandidate = await manuscripts.materials.intake({ requestId: `manuscript:draft:${baselineDocument.manuscriptId}:${baselineDraftId}`, name: "研究稿件.json", mode: "text", text: JSON.stringify(baselineDocument) }),
      baseline = manuscripts.read({ manuscriptId: baselineDocument.manuscriptId, draftId: baselineDraftId });
    expect(baselineCandidate.material.derivedFromCandidateIds ?? []).toEqual([]);
    const adoptedBaseline = await adopt(f, manuscripts, baseline, "external-reflow-forget-adopt"), adoption = required(adoptedBaseline.adoption, "forget-baseline-adoption"),
      handoff = new KernelManuscriptHandoff(f.k.database, f.k.projectId), exported = handoff.preview({ manuscriptId: baseline.manuscript.manuscriptId, draftId: baseline.manuscript.draftId,
        artifactId: adoption.artifactId, revisionId: adoption.revisionId, attachments: [] }), original = required(exported.files.find(file => file.name === "研究稿件.md")?.text, "forget-baseline-markdown"),
      changed = original.replace("The source reports 120 participants.", "The source reports 125 participants."), api = manuscripts as unknown as {
        externalImport(input: unknown, bytes: Uint8Array): Promise<{ snapshot: { candidateId: string } }>;
        externalCompare(input: unknown): { previewHash: string; head: { draftId: string } };
        externalSave(input: unknown): Promise<{ changed: boolean; read: Awaited<ReturnType<KernelManuscripts["read"]>> | null }>;
      }, imported = await api.externalImport({ manuscriptId: baseline.manuscript.manuscriptId, baselineDraftId: baseline.manuscript.draftId, baselineReceiptId: adoption.receiptId,
        format: "markdown", name: "forget.md", requestId: "external-reflow-forget-import" }, Buffer.from(changed)), compared = api.externalCompare({ candidateId: imported.snapshot.candidateId }),
      saved = await api.externalSave({ candidateId: imported.snapshot.candidateId, expectedHeadDraftId: compared.head.draftId, previewHash: compared.previewHash,
        requestId: "external-reflow-forget-save", resolutions: [{ sectionId: abstractSection.id, blockId: abstract.id, choice: "external" }] });
    expect(saved.changed).toBe(true);
    expect(manuscripts.externalRead({ candidateId: imported.snapshot.candidateId }).savedDraftIds).toContain(saved.read?.manuscript.draftId);
    const sourceArtifact = f.k.materials(f.cap).artifacts.find(artifact => artifact.id === sourceRef.artifactId);
    if (!sourceArtifact) throw Error("fixture_source_artifact_missing");
    const forget = f.k.previewForgetMaterial(sourceArtifact.id, f.cap);
    f.k.forgetMaterial("external-reflow-forget-source", forget.projectRevision, { artifactId: sourceArtifact.id, expectedVersion: forget.artifact.version,
      reason: "Synthetic source forget chain verification" }, f.cap);
    expect(manuscripts.externalList({ manuscriptId: baseline.manuscript.manuscriptId }).candidates).toContainEqual({ candidateId: imported.snapshot.candidateId, available: false, reason: "candidate_or_baseline_unavailable" });
    expect(() => manuscripts.externalRead({ candidateId: imported.snapshot.candidateId })).toThrow();
    expect(() => manuscripts.read({ manuscriptId: baseline.manuscript.manuscriptId, draftId: saved.read?.manuscript.draftId })).toThrow();
  } finally { await f.close(); }
});
