import { expect, it } from "vitest";
import { KernelManuscripts } from "@sestina/core";
import { KernelManuscriptHandoff } from "../../packages/core/src/kernel-manuscript-handoff.js";
import { agentFixture } from "./agent-fixture.js";

function required<T>(value: T | undefined | null, label: string): T {
  if (value === undefined || value === null) throw Error(`fixture_value_missing:${label}`);
  return value;
}

it("freezes an actually adopted manuscript revision, refuses forged versions and exports only selected files", async () => {
  const f = await agentFixture();
  try {
    const manuscripts = new KernelManuscripts(f.k.database, f.k.projectId),
      handoff = new KernelManuscriptHandoff(f.k.database, f.k.projectId);
    await expect(f.k.intakeMaterial({ requestId: "manuscript:forged", name: "forged.json", mode: "text", text: "{}" }, f.cap)).rejects.toThrow();
    const created = await manuscripts.create({ requestId: "handoff-theory", title: "中文理论稿件", language: "zh",
      selected: { briefVersionId: null, design: null, literature: null, results: null, reproductionReportId: null } });
    const identity = { manuscriptId: created.manuscript.manuscriptId, draftId: created.manuscript.draftId };
    expect(() => handoff.preview({ ...identity, artifactId: "forged", revisionId: "forged", attachments: [] })).toThrow();
    const { review } = await f.k.manuscriptPrepareAdoption({ ...identity, previewHash: created.previewHash, requestId: "handoff-adopt", reason: "Adopt the exact local draft including explicit missing sections", target: null }, f.cap);
    const effect = required(review.effectDraft, "initial-adoption-effect");
    const receipt = f.k.commitEffect(review.id, review.version, effect.previewHash, required(effect.authorityCommandId, "initial-adoption-command"), f.cap);
    const adopted = await f.k.manuscriptRecordAdoption({ ...identity, receiptId: receipt.id }, f.cap);
    const adoption = required(adopted.adoption, "initial-adoption");
    const input = { ...identity, artifactId: adoption.artifactId, revisionId: adoption.revisionId, attachments: [] };
    const preview = handoff.preview(input);
    expect(preview.files.map(file => file.name)).toEqual(["研究稿件.md", "来源与运行索引.json", "交接说明.md"]);
    expect(preview.files[0]?.text).toBe(adopted.markdown);
    expect(preview.canRerun).toBe(false);
    expect(preview.files[2]?.text).toContain("不能独立重跑");
    const index = JSON.parse(required(preview.files[1]?.text, "handoff-index")) as { manuscript: { revisionId: string } };
    expect(index.manuscript.revisionId).toBe(adoption.revisionId);
    const repeated = await f.k.manuscriptPrepareAdoption({ ...identity, previewHash: created.previewHash, requestId: "repeat-adopt", reason: "Repeat after lost receipt", target: null }, f.cap);
    expect(repeated.review.id).toBe(review.id);
    const editableBlock = created.manuscript.sections.flatMap(section => section.blocks).find(block => block.basis === "missing");
    if (!editableBlock) throw Error("synthetic_editable_block_missing");
    const revised = await manuscripts.save({ ...identity, requestId: "author-after-adoption", edits: [{ blockId: editableBlock.id, text: "新作者文字未采纳" }] });
    expect(handoff.preview(input).previewHash).toBe(preview.previewHash);
    const next = await f.k.manuscriptPrepareAdoption({ manuscriptId: identity.manuscriptId, draftId: revised.manuscript.draftId, previewHash: revised.previewHash,
      requestId: "adopt-next-version", reason: "Append the author's new version to the same manuscript", target: null }, f.cap);
    expect(next.review.effectDraft?.payload).toMatchObject({ kind: "append_revision", artifactId: adoption.artifactId });
    const nextEffect = required(next.review.effectDraft, "next-adoption-effect");
    f.k.commitEffect(next.review.id, next.review.version, nextEffect.previewHash, required(nextEffect.authorityCommandId, "next-adoption-command"), f.cap);
    expect(handoff.preview(input).previewHash).toBe(preview.previewHash);
    expect(() => handoff.preview({ ...input, revisionId: "forged" })).toThrow();
    expect(() => handoff.preview({ ...input, attachments: [{ kind: "run_candidate", runId: f.run.id, candidateId: "not-selected" }] })).toThrow();
    expect(JSON.stringify(preview)).not.toContain(f.root);
  } finally { await f.close(); }
});
