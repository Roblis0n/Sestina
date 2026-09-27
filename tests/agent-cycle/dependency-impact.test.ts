import { expect, it } from "vitest";
import { agentFixture } from "./agent-fixture.js";

it("W22 updates only A-dependent X, explains B reuse, keeps unknown dependencies and deduplicates plans", async () => {
  const f = await agentFixture();
  try {
    const adopt = async (candidateId: string, artifactId?: string) => {
      let r = f.k.createReview("Synthetic dependency fixture", f.cap);
      r = await f.k.skipAssessment(r.id, r.version, f.cap);
      r = f.k.prepareEffect(
        r.id,
        r.version,
        artifactId
          ? {
              kind: "append_revision",
              candidateId,
              artifactId,
              expectedCurrentRevision: f.k
                .materials(f.cap)
                .artifacts.find((a) => a.id === artifactId)!.activeRevisionId!,
              reason: "Change only A",
            }
          : { kind: "register_material", candidateId, reason: "Register B" },
        f.cap,
      );
      f.k.commitEffect(
        r.id,
        r.version,
        r.effectDraft!.previewHash,
        r.effectDraft!.authorityCommandId!,
        f.cap,
      );
      return f.k
        .materials(f.cap)
        .artifacts.find((a) =>
          a.revisions.some(
            (r) => r.managedMaterial?.candidateId === candidateId,
          ),
        )!;
    };
    const b = await f.k.intakeMaterial(
        {
          requestId: "B",
          name: "B.md",
          mode: "text",
          text: "Independent source B remains unchanged.",
        },
        f.cap,
      ),
      ba = await adopt(b.id),
      bs = f.k.readMaterialSource(
        {
          artifactId: ba.id,
          revisionId: ba.activeRevisionId!,
          fragmentId: "fragment-1",
        },
        f.cap,
      );
    const scope = {
      ...f.scope,
      materials: [
        ...f.scope.materials,
        {
          artifactId: ba.id,
          revisionId: ba.activeRevisionId!,
          fragmentIds: ["fragment-1"],
          contentHash: bs.material.parsed.digest,
          permissionVersion: bs.material.privacyVersion,
          outbound: true,
        },
      ],
    };
    const origin = f.runs.create({
      requestId: "origin-ab",
      projectSessionId: "session",
      goal: f.run.goal,
      scope,
    });
    f.runs.approve(origin.id, origin.revision, "synthetic-user");
    const fence = f.runs.claim(origin.id, "producer");
    for (const [id, source] of [
      ["X", f.source],
      ["Y", bs],
    ] as const)
      f.runs.candidate(
        fence,
        id,
        {
          name: `${id}.md`,
          text: `Candidate ${id}`,
          rootHandle: scope.candidateRootHandle,
          opinion: null,
        },
        [source.sourceRef],
      );
    f.k.governMemory(
      "unknown-memory",
      f.k.memory(f.cap).projectStateRevision,
      {
        action: "create",
        kind: "working_hint",
        content: { text: "User note without explicit structural dependencies" },
        retention: { policy: "until_unpinned" },
        sensitivity: "project_private",
        outboundPolicy: "never_send",
        publicReason: "Synthetic unknown dependency",
      },
      f.cap,
    );
    const a2 = await f.k.intakeMaterial(
        {
          requestId: "A2",
          name: "A2.md",
          mode: "text",
          text: "Revised source A contradicts the old observation.",
        },
        f.cap,
      ),
      aa = await adopt(a2.id, f.scope.materials[0]!.artifactId),
      as = f.k.readMaterialSource(
        {
          artifactId: aa.id,
          revisionId: aa.activeRevisionId!,
          fragmentId: "fragment-1",
        },
        f.cap,
      );
    const target = f.runs.create({
      requestId: "target",
      projectSessionId: "session",
      goal: f.run.goal,
      scope: {
        ...scope,
        materials: scope.materials.map((m) =>
          m.artifactId === aa.id
            ? {
                ...m,
                revisionId: aa.activeRevisionId!,
                contentHash: as.material.parsed.digest,
                permissionVersion: as.material.privacyVersion,
              }
            : m,
        ),
      },
    });
    const plan = f.k.researchImpact({ runId: target.id }, f.cap);
    expect(plan.items.find((i) => i.candidateId === "X")?.status).toBe("stale");
    expect(plan.items.find((i) => i.candidateId === "Y")?.status).toBe(
      "reusable",
    );
    expect(plan.items.some((i) => i.status === "unknown")).toBe(true);
    const selectedKeys = [plan.items.find((i) => i.candidateId === "X")!.key];
    const prepared = f.k.prepareIncrementalResearch(
      {
        runId: target.id,
        planHash: plan.planHash,
        selectedKeys,
        requestId: "local-recheck",
      },
      f.cap,
    );
    expect(
      f.runs.read(prepared.runId).scope.materials.map((m) => m.artifactId),
    ).toEqual([aa.id]);
    expect(f.runs.read(prepared.runId).status).toBe("draft");
    expect(
      f.k.prepareIncrementalResearch(
        {
          runId: target.id,
          planHash: plan.planHash,
          selectedKeys,
          requestId: "local-recheck",
        },
        f.cap,
      ).runId,
    ).toBe(prepared.runId);
    expect(
      f.k.prepareIncrementalResearch(
        {
          runId: target.id,
          planHash: plan.planHash,
          selectedKeys,
          requestId: "retry-after-lost-response",
        },
        f.cap,
      ).runId,
    ).toBe(prepared.runId);
    expect(f.runs.budget(prepared.runId).requests).toBe(0);
    expect(
      f.k.researchImpact({ runId: target.id }, f.cap).automaticExecution,
    ).toBe(false);
    const changedGoal = f.runs.create({
      requestId: "semantic-change",
      projectSessionId: "session",
      goal: "Explain a different concept; no conclusion is automatically false",
      scope: target.scope,
    });
    expect(
      f.k
        .researchImpact({ runId: changedGoal.id }, f.cap)
        .items.find((i) => i.candidateId === "Y")?.status,
    ).toBe("needs_review");
    const changedTool = f.runs.create({
      requestId: "changed-tool",
      projectSessionId: "session",
      goal: target.goal,
      scope: {
        ...target.scope,
        provider: { ...target.scope.provider, model: "different-model" },
      },
    });
    expect(
      f.k
        .researchImpact({ runId: changedTool.id }, f.cap)
        .items.find((i) => i.candidateId === "Y")?.status,
    ).toBe("needs_review");
    const artifact = f.k
      .materials(f.cap)
      .artifacts.find((a) => a.id === aa.id)!;
    const forgetting = f.k.previewForgetMaterial(artifact.id,f.cap);
    f.k.forgetMaterial(
      "forget-A-impact",
      forgetting.projectRevision,
      {
        artifactId: artifact.id,
        expectedVersion: artifact.version,
        reason: "User forgets A",
      },
      f.cap,
    );
    expect(
      f.k
        .researchImpact({ runId: target.id }, f.cap)
        .items.find((i) => i.candidateId === "X")?.status,
    ).toBe("blocked");
  } finally {
    await f.close();
  }
});
