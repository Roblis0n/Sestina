import { expect, it } from "vitest";
import { KERNEL_COMMANDS, KERNEL_READ_ONLY_COMMANDS } from "@sestina/application-ports";
import { KernelManuscripts, createManuscriptDocx, openResearchDeliberationKernel } from "@sestina/core";
import { decodeOpinionDocxImportPreview, decodeOpinionRoundList, decodeOpinionWorkspace } from "../../apps/research-room/client/src/api/opinions-dto.js";
import { createRequire } from "node:module";
import { agentFixture } from "./agent-fixture.js";

const require = createRequire(import.meta.url);
const { unzipSync, zipSync } = require("../../packages/core/node_modules/fflate") as {
  unzipSync: (bytes: Uint8Array) => Record<string, Uint8Array>;
  zipSync: (files: Record<string, Uint8Array>) => Uint8Array;
};
function file(files: Record<string, Uint8Array>, name: string): Uint8Array {
  const value = files[name];
  if (!value) throw Error(`Missing generated fixture part: ${name}`);
  return value;
}

it("exposes explicit DOCX opinion preview and import with separate write authority", () => {
  expect(KERNEL_COMMANDS).toContain("workflow_opinions_docx_preview");
  expect(KERNEL_COMMANDS).toContain("workflow_opinions_docx_import");
  expect(KERNEL_READ_ONLY_COMMANDS).toContain("workflow_opinions_docx_preview");
  expect(KERNEL_READ_ONLY_COMMANDS).not.toContain("workflow_opinions_docx_import");
});

it("imports selected comments from a frozen DOCX once, retains their provenance, and never adopts its text", async () => {
  const f = await agentFixture();
  let reopened: Awaited<ReturnType<typeof openResearchDeliberationKernel>> | undefined;
  try {
    const manuscripts = new KernelManuscripts(f.k.database, f.k.projectId);
    const created = await manuscripts.create({ requestId: "docx-opinion-create", title: "Synthetic comment import", language: "en" });
    const block = created.manuscript.sections.find(section => section.kind === "introduction")?.blocks[0];
    if (!block) throw Error("missing introduction");
    const saved = await manuscripts.save({ manuscriptId: created.manuscript.manuscriptId, draftId: created.manuscript.draftId,
      requestId: "docx-opinion-save", edits: [{ blockId: block.id, text: "A bounded synthetic manuscript passage." }] });
    const prepared = await f.k.manuscriptPrepareAdoption({ manuscriptId: saved.manuscript.manuscriptId, draftId: saved.manuscript.draftId,
      previewHash: saved.previewHash, requestId: "docx-opinion-adopt", reason: "Synthetic baseline" }, f.cap);
    const effect = prepared.review.effectDraft;
    if (!effect?.authorityCommandId) throw Error("missing effect");
    const receipt = f.k.commitEffect(prepared.review.id, prepared.review.version, effect.previewHash, effect.authorityCommandId, f.cap);
    const baseline = manuscripts.recordAdoption({ manuscriptId: saved.manuscript.manuscriptId, draftId: saved.manuscript.draftId, receiptId: receipt.id });
    if (!baseline.adoption) throw Error("missing adoption");
    const projection = manuscripts.exportProjection({ manuscriptId: saved.manuscript.manuscriptId, draftId: saved.manuscript.draftId,
      artifactId: baseline.adoption.artifactId, revisionId: baseline.adoption.revisionId });
    const files = unzipSync(await createManuscriptDocx(projection));
    const xml = Buffer.from(file(files, "word/document.xml")).toString("utf8");
    const passageIndex = xml.indexOf("A bounded synthetic manuscript passage."), runStart = xml.lastIndexOf("<w:r>", passageIndex), runEnd = xml.indexOf("</w:r>", passageIndex) + 6;
    expect(runStart).toBeGreaterThan(0);
    files["word/document.xml"] = Buffer.from(xml.slice(0, runStart) + '<w:commentRangeStart w:id="0"/><w:commentRangeStart w:id="1"/>' + xml.slice(runStart, runEnd) +
      '<w:commentRangeEnd w:id="1"/><w:commentRangeEnd w:id="0"/><w:r><w:commentReference w:id="0"/><w:commentReference w:id="1"/></w:r>' + xml.slice(runEnd));
    files["word/comments.xml"] = Buffer.from('<w:comments xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:comment w:id="0" w:author="Unverified file author"><w:p><w:r><w:t>Please clarify.</w:t></w:r></w:p></w:comment><w:comment w:id="1"><w:p><w:r><w:t>Please clarify.</w:t></w:r></w:p></w:comment></w:comments>');
    files["word/_rels/document.xml.rels"] = Buffer.from(Buffer.from(file(files, "word/_rels/document.xml.rels")).toString().replace("</Relationships>", '<Relationship Id="comment-test" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments" Target="comments.xml"/></Relationships>'));
    files["[Content_Types].xml"] = Buffer.from(Buffer.from(file(files, "[Content_Types].xml")).toString().replace("</Types>", '<Override PartName="/word/comments.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml"/></Types>'));
    const imported = await manuscripts.externalImport({ manuscriptId: saved.manuscript.manuscriptId, baselineDraftId: saved.manuscript.draftId,
      baselineReceiptId: receipt.id, format: "docx", name: "Synthetic comments.docx", requestId: "docx-opinion-file" }, zipSync(files));
    const preview = f.k.opinionDocxPreview({ candidateId: imported.snapshot.candidateId }, f.cap);
    expect(decodeOpinionDocxImportPreview(preview).comments).toHaveLength(2);
    expect(preview.comments).toHaveLength(2);
    const selection = { candidateId: preview.candidateId, previewHash: preview.previewHash, commentIds: ["0"], requestId: "docx-opinion-select" };
    const opened = await f.k.opinionDocxImport(selection, f.cap);
    expect(opened.round.comments).toHaveLength(1);
    expect(opened.round.comments[0]).toMatchObject({ text: "Please clarify.", sourceRef: null, docxOrigin: { snapshotCandidateId: preview.candidateId, commentId: "0", fileDigest: preview.fileDigest } });
    expect(opened.round.items).toHaveLength(0);
    expect(opened.round.unprocessed).toHaveLength(1);
    expect(decodeOpinionWorkspace(opened).round.comments[0]?.origin?.commentId).toBe("0");
    const repeated = await f.k.opinionDocxImport({ ...selection, requestId: "different-ui-request" }, f.cap);
    expect(repeated.candidateId).toBe(opened.candidateId);
    const authorDraft = await f.k.opinionSave({ candidateId: opened.roundCandidateId, expectedDraftId: opened.draftId,
      requestId: "docx-author-pending-note", items: [], responses: [], unprocessed: opened.round.unprocessed.map(row => ({ ...row,
        reason: "Author keeps this comment pending until the supporting evidence is checked." })) }, f.cap);
    const repeatedAfterEditing = await f.k.opinionDocxImport({ ...selection, requestId: "retry-after-author-edit" }, f.cap);
    expect(repeatedAfterEditing.draftId).toBe(authorDraft.draftId);
    expect(repeatedAfterEditing.round.unprocessed).toEqual(authorDraft.round.unprocessed);
    expect(manuscripts.read({ manuscriptId: saved.manuscript.manuscriptId, draftId: saved.manuscript.draftId }).adoption?.revisionId).toBe(baseline.adoption.revisionId);
    await expect(f.k.opinionDocxImport({ ...selection, previewHash: "a".repeat(64) }, f.cap)).rejects.toThrow();
    await expect(f.k.opinionDocxImport({ ...selection, commentIds: ["not-in-this-file"] }, f.cap)).rejects.toThrow();
    expect(manuscripts.externalRead({ candidateId: preview.candidateId }).comments).toHaveLength(2);
    const foreign = await agentFixture();
    try {
      expect(() => foreign.k.opinionDocxPreview({ candidateId: preview.candidateId }, foreign.cap)).toThrow();
      await expect(foreign.k.opinionDocxImport(selection, foreign.cap)).rejects.toThrow();
    } finally { await foreign.close(); }
    f.k.close();
    reopened = await openResearchDeliberationKernel(f.root, f.options);
    const live = reopened;
    const restored = decodeOpinionWorkspace(live.opinionRead({ candidateId: opened.roundCandidateId }, f.cap));
    expect(restored.round.comments[0]?.origin).toEqual(decodeOpinionWorkspace(opened).round.comments[0]?.origin);
    expect(restored.round.unprocessed).toHaveLength(1);
    const forget = reopened.previewForgetMaterial(baseline.adoption.artifactId, f.cap);
    reopened.forgetMaterial("docx-opinion-forget-baseline", forget.projectRevision, { artifactId: baseline.adoption.artifactId,
      expectedVersion: forget.artifact.version, reason: "Synthetic ancestry forgetting check" }, f.cap);
    expect(() => live.opinionDocxPreview({ candidateId: preview.candidateId }, f.cap)).toThrow();
    expect(() => live.opinionRead({ candidateId: opened.roundCandidateId }, f.cap)).toThrow();
    expect(decodeOpinionRoundList(live.opinionList(f.cap))).toContainEqual(expect.objectContaining({ candidateId: opened.roundCandidateId,
      status: "unavailable", unavailableReason: "bound_source_forgotten", draftId: null }));
  } finally { reopened?.close(); await f.close(); }
});
