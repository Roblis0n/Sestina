import { strict as assert } from "node:assert";
import { renameSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { KernelManuscripts, openResearchDeliberationKernel } from "@sestina/core";
import { agentFixture } from "./agent-fixture.js";

it("projects each round's latest follow-up decisions independently and retains them after reopen", async () => {
  const fixture = await agentFixture();
  let reopened: Awaited<ReturnType<typeof openResearchDeliberationKernel>> | undefined;
  try {
    const sourceRef = fixture.source.sourceRef;
    assert(sourceRef);
    const openRound = (requestId: string) => fixture.k.opinionOpen({ requestId,
      manuscript: { artifactId: sourceRef.artifactId, revisionId: sourceRef.revisionId },
      comments: [{ sourceRef, start: 0, end: fixture.source.text.length }] }, fixture.cap);
    const first = await openRound("summary-round-one");
    const second = await openRound("summary-round-two");
    const saveItems = (opened: typeof first, requestId: string, spans: { id: string; start: number; end: number }[]) => {
      const comment = opened.round.comments[0];
      assert(comment);
      const items = spans.map(({ id, start, end }) => ({ id, commentId: comment.id,
        parentItemId: null, sourceSpan: { start, end, text: comment.text.slice(start, end) }, summary: id,
        category: "clarification", target: { status: "unlocated" },
        disposition: { kind: "explain", reason: "Explained" }, workStatus: "blocked",
        taskLinks: [], changes: [], evidenceRefs: [], resultRefs: [] }));
      return fixture.k.opinionSave({ candidateId: opened.candidateId, expectedDraftId: opened.draftId,
        requestId, items, unprocessed: [], responses: [] }, fixture.cap);
    };
    const firstSaved = await saveItems(first, "summary-first-items", [
      { id: "shared-item", start: 0, end: 8 }, { id: "first-only", start: 9, end: 17 },
    ]);
    const secondSaved = await saveItems(second, "summary-second-items", [{ id: "shared-item", start: 18, end: 29 }]);
    const endFirst = await fixture.k.opinionFollowUpSave({ candidateId: first.candidateId,
      expectedDraftId: firstSaved.draftId, itemId: "shared-item", action: "end", reason: "First round resolved.",
      requestId: "summary-end-first" }, fixture.cap);
    const endSecond = await fixture.k.opinionFollowUpSave({ candidateId: second.candidateId,
      expectedDraftId: secondSaved.draftId, itemId: "shared-item", action: "end", requestId: "summary-end-second" }, fixture.cap);
    const resumeSecond = await fixture.k.opinionFollowUpSave({ candidateId: second.candidateId,
      expectedDraftId: endSecond.draftId, itemId: "shared-item", action: "resume", reason: "Needs another look.",
      requestId: "summary-resume-second" }, fixture.cap);
    const manuscriptTitle = fixture.k.materials(fixture.cap).artifacts[0]?.title;
    const createdAt = fixture.k.database.get<{ createdAt: string }>(
      "SELECT json_extract(data, '$.createdAt') AS createdAt FROM research_material_candidates WHERE candidate_id=?", first.roundCandidateId)?.createdAt;

    const check = (rows: ReturnType<typeof fixture.k.opinionList>) => {
      const firstRow = rows.find((row) => row.roundCandidateId === first.roundCandidateId);
      const secondRow = rows.find((row) => row.roundCandidateId === second.roundCandidateId);
      assert(firstRow && secondRow);
      expect(firstRow.draftId).toBe(endFirst.draftId);
      expect(secondRow.draftId).toBe(resumeSecond.draftId);
      expect(firstRow.manuscriptTitle).toBe(manuscriptTitle);
      expect(firstRow.roundCreatedAt).toEqual(expect.any(String));
      expect(firstRow.roundCreatedAt).toBe(createdAt);
      expect(firstRow.followUpItems).toEqual([
        { itemId: "shared-item", text: "A survey", ended: true,
          latestDecision: { action: "end", reason: "First round resolved.", decidedAt: endFirst.round.followUpHistory?.at(-1)?.decidedAt } },
        { itemId: "first-only", text: "observed", ended: false },
      ]);
      expect(secondRow.followUpItems).toEqual([{ itemId: "shared-item", text: fixture.source.text.slice(18, 29),
        ended: false, latestDecision: { action: "resume", reason: "Needs another look.", decidedAt: resumeSecond.round.followUpHistory?.at(-1)?.decidedAt } }]);
    };
    check(fixture.k.opinionList(fixture.cap));
    const blob = join(fixture.root, ".sestina", "materials", "blobs", fixture.source.material.original.digest);
    renameSync(blob, blob + ".unavailable");
    try {
      expect(fixture.k.opinionList(fixture.cap).find(row => row.roundCandidateId === first.roundCandidateId))
        .toMatchObject({ status: "unavailable", unavailableReason: "material_blob_missing", followUpItems: [] });
    } finally { renameSync(blob + ".unavailable", blob); }
    fixture.k.close();
    reopened = await openResearchDeliberationKernel(fixture.root, fixture.options);
    check(reopened.opinionList(fixture.cap));
  } finally {
    reopened?.close();
    await fixture.close();
  }
});

it("reports an indexed round whose manuscript was forgotten without presenting its old items as current", async () => {
  const fixture = await agentFixture();
  try {
    const sourceRef = fixture.source.sourceRef;
    assert(sourceRef);
    const manuscripts = new KernelManuscripts(fixture.k.database, fixture.k.projectId);
    const created = await manuscripts.create({ requestId: "summary-manuscript-create", title: "Synthetic manuscript", language: "en" });
    const block = created.manuscript.sections.find((section) => section.kind === "introduction")?.blocks[0];
    assert(block);
    const saved = await manuscripts.save({ manuscriptId: created.manuscript.manuscriptId, draftId: created.manuscript.draftId,
      requestId: "summary-manuscript-save", edits: [{ blockId: block.id, text: "Synthetic introduction." }] });
    const prepared = await fixture.k.manuscriptPrepareAdoption({ manuscriptId: saved.manuscript.manuscriptId,
      draftId: saved.manuscript.draftId, previewHash: saved.previewHash, requestId: "summary-manuscript-adopt",
      reason: "Synthetic baseline" }, fixture.cap);
    const effect = prepared.review.effectDraft;
    assert(effect?.authorityCommandId);
    const receipt = fixture.k.commitEffect(prepared.review.id, prepared.review.version, effect.previewHash, effect.authorityCommandId, fixture.cap);
    const baseline = manuscripts.recordAdoption({ manuscriptId: saved.manuscript.manuscriptId, draftId: saved.manuscript.draftId, receiptId: receipt.id });
    assert(baseline.adoption);
    const opened = await fixture.k.opinionOpen({ requestId: "summary-indexed-round",
      manuscript: { artifactId: baseline.adoption.artifactId, revisionId: baseline.adoption.revisionId,
        manuscriptId: saved.manuscript.manuscriptId, draftId: saved.manuscript.draftId, receiptId: receipt.id },
      comments: [{ sourceRef, start: 0, end: fixture.source.text.length }] }, fixture.cap);
    const forget = fixture.k.previewForgetMaterial(baseline.adoption.artifactId, fixture.cap);
    fixture.k.forgetMaterial("summary-forget-source", forget.projectRevision, { artifactId: baseline.adoption.artifactId,
      expectedVersion: forget.artifact.version, reason: "Synthetic source removal" }, fixture.cap);
    expect(fixture.k.opinionList(fixture.cap).find((row) => row.roundCandidateId === opened.roundCandidateId))
      .toMatchObject({ status: "unavailable", unavailableReason: "bound_source_forgotten", draftId: null, followUpItems: [] });
  } finally {
    await fixture.close();
  }
});
