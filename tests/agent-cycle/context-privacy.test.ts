import { expect, it } from "vitest";
import { kernelHash } from "@sestina/core";
import { agentFixture } from "./agent-fixture.js";

type Fixture = Awaited<ReturnType<typeof agentFixture>>;
const marker = "SYNTHETIC_PRIVATE_CONTEXT_7281";
const context = {
  schemaVersion: "1.0.0" as const,
  memories: [],
  constraints: [],
  retention: "memory_proposals" as const,
  compression: "deterministic" as const,
  maxBytes: 32768,
};

function confirmMemory(f: Fixture, input: unknown) {
  f.k.governMemory(
    "create-private-memory",
    f.k.memory(f.cap).projectStateRevision,
    input,
    f.cap,
  );
  let item = f.k.memory(f.cap).items[0]!.item;
  f.k.governMemory(
    "confirm-private-memory",
    f.k.memory(f.cap).projectStateRevision,
    {
      action: "confirm",
      itemId: item.id,
      expectedVersion: item.version,
      publicReason: "Keep synthetic context for this research",
    },
    f.cap,
  );
  item = f.k.memory(f.cap).items[0]!.item;
  if (item.state === "forgotten") throw Error("unexpected forgotten memory");
  return item;
}

it.each([false, true])(
  "W17 memory forget scrubs current and historical grant copies (retargeted=%s) while preserving send facts",
  async (retargeted) => {
    const f = await agentFixture();
    try {
      const memory = confirmMemory(f, {
        action: "create",
        kind: "resume_note",
        content: { text: marker },
        retention: { policy: "until_unpinned" },
        sensitivity: "project_private",
        outboundPolicy: "explicit_manifest_only",
        publicReason: "Synthetic privacy fixture",
      });
      const scope = {
        ...f.scope,
        context: {
          ...context,
          memories: [
            {
              id: memory.id,
              version: memory.version,
              contentHash: memory.contentHash,
              outbound: true,
            },
          ],
        },
      };
      const run = f.runs.create({
        requestId: "memory-run",
        projectSessionId: "session-1",
        goal: marker,
        scope,
      });
      f.runs.approve(run.id, run.revision, "synthetic-user");
      const branch = f.k.createResearchBranch(
        {
          requestId: "memory-branch",
          runId: run.id,
          name: marker,
          hypothesis: marker,
          artifactId: scope.materials[0]!.artifactId,
        },
        f.cap,
      );
      const fence = f.runs.claim(run.id, "privacy-fixture");
      const attempt = f.runs.reserve(
        fence,
        "sent-private-context",
        "tool",
        { text: marker },
        [f.source.sourceRef],
      );
      f.runs.dispatch(fence, attempt.id);
      f.runs.sent(fence, attempt.id);
      f.runs.checkpoint(
        fence,
        [{ role: "user", content: marker, timestamp: Date.now() }],
        [f.source.sourceRef],
        attempt.id,
      );
      const candidate = f.runs.candidate(
        fence,
        "private-candidate",
        {
          name: "private.md",
          text: marker,
          rootHandle: scope.candidateRootHandle,
          opinion: null,
        },
        [f.source.sourceRef],
      );
      const envelope = {
        schemaVersion: "1.0.0",
        projectId: f.k.projectId,
        suggestion: marker,
        source: {
          kind: "host",
          hostId: "synthetic",
          invocationId: candidate.id,
        },
        createdAt: candidate.createdAt,
      };
      const review = f.k.importReviewEnvelope(
        { ...envelope, envelopeHash: kernelHash(envelope) },
        `agent:${run.id}`,
      );
      f.runs.linkReview(run.id, candidate.id, review.id);
      if (retargeted)
        f.runs.direction(
          run.id,
          1,
          `${marker} changed direction`,
          f.scope,
          "synthetic-user",
          "privacy-direction",
        );
      const before = f.runs.details(run.id);
      const budget = f.runs.budget(run.id);
      f.k.governMemory(
        "forget-private-memory",
        f.k.memory(f.cap).projectStateRevision,
        {
          action: "forget",
          itemId: memory.id,
          expectedVersion: memory.version,
          confirmation: "FORGET",
          publicReason: "user_requested_irreversible_forget",
        },
        f.cap,
      );
      const after = f.runs.details(run.id);
      expect(after.run.forgotten).toBe(true);
      expect(after.run.scope).not.toHaveProperty("context");
      expect(after.run.scope).not.toHaveProperty("workflow");
      expect(f.runs.repository.grant(run.id, 1).scope).not.toHaveProperty(
        "context",
      );
      expect(JSON.stringify(after)).not.toContain(marker);
      const forgottenBranch = f.k
        .researchBranches(f.cap)
        .branches.find((b) => b.id === branch.id)!;
      expect(forgottenBranch).toMatchObject({
        ...branch,
        revision: branch.revision + 1,
        name: "[forgotten]",
        hypothesis: "[forgotten]",
        status: "forgotten",
        materials: [],
      });
      expect(
        f.runs.repository.record(run.id, "attempt", attempt.id)?.payload,
      ).toMatchObject({
        input: null,
        result: null,
        sources: [],
        state: "sent",
        sideEffectObservation: "dispatched",
        inputHash: attempt.payload.inputHash,
      });
      expect(f.runs.budget(run.id)).toEqual(budget);
      expect(after.records.filter((r) => r.kind === "reservation")).toEqual(
        before.records.filter((r) => r.kind === "reservation"),
      );
      if (retargeted)
        expect(
          f.runs.repository.record(run.id, "direction", "privacy-direction")
            ?.payload,
        ).toMatchObject({
          actorId: "synthetic-user",
          fromGoalRevision: 1,
          inputHash: before.records.find((r) => r.kind === "direction")!.payload
            .inputHash,
        });
      expect(() => f.runs.candidateText(run.id, candidate.id)).toThrow();
      expect(JSON.stringify(f.k.readReview(review.id, f.cap))).not.toContain(
        marker,
      );
      expect(f.runs.read(f.run.id).forgotten).toBe(false);
      expect(JSON.stringify(await f.k.privacyCopyPreview(f.cap))).toContain(
        String(candidate.payload.digest),
      );
    } finally {
      await f.close();
    }
  },
);

it("W17 source forget follows historical grants after the current direction dropped the source", async () => {
  const f = await agentFixture();
  try {
    const branch = f.k.createResearchBranch(
      {
        requestId: "source-branch",
        runId: f.run.id,
        name: marker,
        hypothesis: marker,
        artifactId: f.scope.materials[0]!.artifactId,
      },
      f.cap,
    );
    const fence = f.runs.claim(f.run.id, "historical-source");
    f.runs.checkpoint(
      fence,
      [{ role: "user", content: marker, timestamp: Date.now() }],
      [f.source.sourceRef],
      null,
    );
    f.runs.direction(
      f.run.id,
      1,
      marker,
      { ...f.scope, materials: [] },
      "synthetic-user",
      "drop-source",
    );
    const artifact = f.k.materials(f.cap).artifacts[0]!;
    const preview = f.k.previewForgetMaterial(artifact.id, f.cap);
    f.k.forgetMaterial(
      "forget-historical-source",
      preview.projectRevision,
      {
        artifactId: artifact.id,
        expectedVersion: artifact.version,
        reason: "Forget synthetic source",
      },
      f.cap,
    );
    expect(f.runs.read(f.run.id).forgotten).toBe(true);
    expect(JSON.stringify(f.runs.details(f.run.id))).not.toContain(marker);
    expect(
      f.k.researchBranches(f.cap).branches.find((b) => b.id === branch.id),
    ).toMatchObject({
      ...branch,
      revision: branch.revision + 1,
      name: "[forgotten]",
      hypothesis: "[forgotten]",
      status: "forgotten",
      materials: [],
    });
    expect(
      f.runs.repository.record(f.run.id, "direction", "drop-source"),
    ).toBeDefined();
  } finally {
    await f.close();
  }
});

it("W17 forgetting a source tombstones real candidate-derived memory and its consumer copies atomically", async () => {
  const f = await agentFixture();
  try {
    const origin = f.runs.create({
      requestId: "memory-origin",
      projectSessionId: "session-1",
      goal: f.run.goal,
      scope: { ...f.scope, context },
    });
    f.runs.approve(origin.id, origin.revision, "synthetic-user");
    const fence = f.runs.claim(origin.id, "memory-producer");
    const candidate = f.runs.candidate(
      fence,
      "origin-candidate",
      {
        name: "memory.md",
        text: marker,
        rootHandle: f.scope.candidateRootHandle,
        opinion: null,
      },
      [f.source.sourceRef],
    );
    const proposal = f.runs.memoryProposal(origin.id, candidate.id);
    const memory = confirmMemory(f, proposal.input);
    const consumer = f.runs.create({
      requestId: "memory-consumer",
      projectSessionId: "session-1",
      goal: f.run.goal,
      scope: {
        ...f.scope,
        materials: [],
        context: {
          ...context,
          memories: [
            {
              id: memory.id,
              version: memory.version,
              contentHash: memory.contentHash,
              outbound: false,
            },
          ],
        },
      },
    });
    f.runs.approve(consumer.id, consumer.revision, "synthetic-user");
    const consumerFence = f.runs.claim(consumer.id, "memory-consumer");
    f.runs.checkpoint(
      consumerFence,
      [{ role: "user", content: marker, timestamp: Date.now() }],
      [],
      null,
    );
    const artifact = f.k.materials(f.cap).artifacts[0]!;
    const preview = f.k.previewForgetMaterial(artifact.id, f.cap);
    f.k.forgetMaterial(
      "forget-memory-origin",
      preview.projectRevision,
      {
        artifactId: artifact.id,
        expectedVersion: artifact.version,
        reason: "Forget synthetic source and derived memory",
      },
      f.cap,
    );
    expect(
      f.k.memory(f.cap).items.find((m) => m.item.id === memory.id)?.item.state,
    ).toBe("forgotten");
    expect(JSON.stringify(f.k.memory(f.cap))).not.toContain(marker);
    expect(f.runs.read(consumer.id).forgotten).toBe(true);
    expect(JSON.stringify(f.runs.details(consumer.id))).not.toContain(marker);
  } finally {
    await f.close();
  }
});
