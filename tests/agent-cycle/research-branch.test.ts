import { expect, it } from "vitest";
import { agentFixture } from "./agent-fixture.js";

it("W21 long selected text is carried by the managed revision without overflowing the Review envelope",async()=>{
  const f=await agentFixture();
  try{
    const branch=f.k.createResearchBranch({requestId:"long-branch",runId:f.run.id,name:"Long explanation",hypothesis:"Review a long paragraph",artifactId:f.scope.materials[0]!.artifactId},f.cap);
    const fence=f.runs.claim(f.run.id,"long-writer"),text="Synthetic source-bounded explanation. ".repeat(2100);
    f.runs.candidate(fence,"long-result",{name:"long.md",text,rootHandle:f.scope.candidateRootHandle,opinion:null},[f.source.sourceRef]);
    const selection=await f.k.prepareBranchAdoption({branchId:branch.id,candidateId:"long-result",paragraphs:[0],resolveConflicts:true,reason:"Select the inspected long explanation",requestId:"long-selection"},f.cap);
    const review=f.k.readReview(selection.reviewId,f.cap).review;expect(review.effectDraft?.payload).toMatchObject({kind:"append_revision"});expect(review.suggestion.length).toBeLessThan(65536);
  }finally{await f.close();}
});

it("W21 three-way partial adoption preserves advanced formal text and returns one receipt on retry", async () => {
  const f = await agentFixture();
  try {
    const input = {
      requestId: "branch-a",
      runId: f.run.id,
      name: "Explanation A",
      hypothesis: "Association with bounded interpretation",
      artifactId: f.scope.materials[0]!.artifactId,
    };
    const branch = f.k.createResearchBranch(input, f.cap);
    const fence = f.runs.claim(f.run.id, "branch-producer");
    f.runs.candidate(
      fence,
      "paragraph-a",
      {
        name: "explanation.md",
        text: "Candidate alternative explanation.\n\nAdditional candidate paragraph.",
        rootHandle: f.scope.candidateRootHandle,
        opinion: null,
      },
      [f.source.sourceRef],
    );
    const next = await f.k.intakeMaterial(
      {
        requestId: "formal-v2",
        name: "source-v2.md",
        mode: "text",
        text: "Formal v2 corrected statement.\n\nRetain this accepted second paragraph.",
      },
      f.cap,
    );
    let review = f.k.createReview("Advance formal source", f.cap);
    review = await f.k.skipAssessment(review.id, review.version, f.cap);
    review = f.k.prepareEffect(
      review.id,
      review.version,
      {
        kind: "append_revision",
        candidateId: next.id,
        artifactId: input.artifactId,
        expectedCurrentRevision: f.scope.materials[0]!.revisionId,
        reason: "User correction",
      },
      f.cap,
    );
    f.k.commitEffect(
      review.id,
      review.version,
      review.effectDraft!.previewHash,
      review.effectDraft!.authorityCommandId!,
      f.cap,
    );
    const comparison = f.k.compareResearchBranch(
      { branchId: branch.id, candidateId: "paragraph-a" },
      f.cap,
    );
    expect(comparison.base.text).toContain("survey");
    expect(comparison.current.text).toContain("Formal v2");
    expect(comparison.candidate?.text).toContain("alternative");
    expect(comparison.conflicts.some((c) => c.kind === "text")).toBe(true);
    await expect(
      f.k.prepareBranchAdoption(
        {
          branchId: branch.id,
          candidateId: "paragraph-a",
          paragraphs: [0],
          resolveConflicts: false,
          reason: "Select paragraph one",
          requestId: "select-a",
        },
        f.cap,
      ),
    ).rejects.toThrow();
    const selected = await f.k.prepareBranchAdoption(
      {
        branchId: branch.id,
        candidateId: "paragraph-a",
        paragraphs: [0],
        resolveConflicts: true,
        reason: "Explicitly replace this conflicting paragraph",
        requestId: "select-resolved",
      },
      f.cap,
    );
    const second = await f.k.prepareBranchAdoption(
      {
        branchId: branch.id,
        candidateId: "paragraph-a",
        paragraphs: [1],
        resolveConflicts: true,
        reason: "Separately prepare paragraph two",
        requestId: "select-two",
      },
      f.cap,
    );
    const prepared = f.k.readReview(selected.reviewId, f.cap).review;
    f.k.commitEffect(
      prepared.id,
      prepared.version,
      prepared.effectDraft!.previewHash,
      prepared.effectDraft!.authorityCommandId!,
      f.cap,
    );
    const current = f.k
      .materials(f.cap)
      .artifacts.find((a) => a.id === input.artifactId)!;
    const text = f.k.readMaterialSource(
      { artifactId: current.id, revisionId: current.activeRevisionId! },
      f.cap,
    ).text;
    expect(text).toContain("Candidate alternative");
    expect(text).toContain("Retain this accepted second paragraph");
    expect(text).not.toContain("Additional candidate");
    const retry = await f.k.prepareBranchAdoption(
      {
        branchId: branch.id,
        candidateId: "paragraph-a",
        paragraphs: [0],
        resolveConflicts: true,
        reason: "Explicitly replace this conflicting paragraph",
        requestId: "select-resolved",
      },
      f.cap,
    );
    expect(retry.reviewId).toBe(selected.reviewId);
    expect(retry.state).toBe("committed");
    expect(retry.receiptId).toBeTruthy();
    expect(
      (
        await f.k.prepareBranchAdoption(
          {
            branchId: branch.id,
            candidateId: "paragraph-a",
            paragraphs: [0],
            resolveConflicts: true,
            reason: "Explicitly replace this conflicting paragraph",
            requestId: "lost-response-retry",
          },
          f.cap,
        )
      ).reviewId,
    ).toBe(selected.reviewId);
    const states = f.k.compareResearchBranch(
      { branchId: branch.id, candidateId: "paragraph-a" },
      f.cap,
    ).adoptions;
    expect(states.find((a) => a.reviewId === selected.reviewId)?.state).toBe(
      "committed",
    );
    expect(states.find((a) => a.reviewId === second.reviewId)?.state).toBe(
      "conflict",
    );
    const otherReview = f.k.readReview(second.reviewId, f.cap).review;
    expect(() =>
      f.k.commitEffect(
        otherReview.id,
        otherReview.version,
        otherReview.effectDraft!.previewHash,
        otherReview.effectDraft!.authorityCommandId!,
        f.cap,
      ),
    ).toThrow();
    const refreshed=await f.k.prepareBranchAdoption({branchId:branch.id,candidateId:"paragraph-a",paragraphs:[1],resolveConflicts:true,reason:"Separately prepare paragraph two",requestId:"recheck-two-on-current"},f.cap);
    expect(refreshed.reviewId).not.toBe(second.reviewId);expect(refreshed.state).toBe("pending");
    const currentBranch = f.k
      .researchBranches(f.cap)
      .branches.find((b) => b.id === branch.id)!;
    const abandoned = f.k.abandonResearchBranch(
      {
        branchId: branch.id,
        expectedRevision: currentBranch.revision,
        reason: "Keep committed paragraph and abandon the remainder",
      },
      f.cap,
    );
    expect(abandoned.retainedReceiptIds).toContain(retry.receiptId);
    expect(
      f.k.compareResearchBranch(
        { branchId: branch.id, candidateId: "paragraph-a" },
        f.cap,
      ).blockedReason,
    ).toBe("branch_abandoned");
  } finally {
    await f.close();
  }
});
