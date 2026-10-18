import { expect, it, vi } from "vitest";
import { KernelOpinions } from "../../packages/core/src/kernel-opinions.js";
import { agentFixture } from "./agent-fixture.js";

it("accepts the renderer draftId alias when applying a reply candidate and rejects conflicting aliases", async () => {
  const f = await agentFixture();
  const apply = vi.spyOn(KernelOpinions.prototype, "applyReplyCandidate");
  try {
    const sourceRef = f.source.sourceRef;
    if (!sourceRef) throw new Error("fixture_opinion_source_ref_missing");
    const opened = await f.k.opinionOpen({
      requestId: "opinion-application-draft-alias",
      manuscript: { artifactId: sourceRef.artifactId, revisionId: sourceRef.revisionId },
      comments: [{ sourceRef, start: 0, end: 1 }],
    }, f.cap);
    const response = new KernelOpinions(f.k.database, f.k.projectId).read({ candidateId: opened.roundCandidateId, draftId: opened.draftId });
    let forwarded: unknown;
    apply.mockImplementation((input: unknown) => {
      forwarded = input;
      return Promise.resolve(response);
    });

    const workspace = await f.k.applyOpinionReplyCandidate({
      candidateId: opened.roundCandidateId,
      draftId: opened.draftId,
      runId: "synthetic-run-id",
      agentCandidateId: "synthetic-agent-candidate-id",
    }, f.cap);
    expect(workspace).toMatchObject({ candidateId: opened.roundCandidateId, draftId: opened.draftId });
    expect(forwarded).toEqual({
      candidateId: opened.roundCandidateId,
      draftId: opened.draftId,
      runId: "synthetic-run-id",
      agentCandidateId: "synthetic-agent-candidate-id",
    });

    await expect(f.k.applyOpinionReplyCandidate({
      candidateId: opened.roundCandidateId,
      draftId: opened.draftId,
      opinionDraftId: "different-draft",
      runId: "synthetic-run-id",
      agentCandidateId: "synthetic-agent-candidate-id",
    }, f.cap)).rejects.toThrow();
    expect(apply).toHaveBeenCalledTimes(1);
  } finally {
    apply.mockRestore();
    await f.close();
  }
});
