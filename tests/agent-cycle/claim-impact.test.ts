import { assert, expect, it } from "vitest";
import { WORKFLOW_TOOL_LIMITS } from "@sestina/core";
import { ToolBroker } from "@sestina/application";
import { agentFixture } from "./agent-fixture.js";

it("previews per-claim dependencies, prepares only selected mappings and never accepts model-declared claim reuse", async () => {
  const f = await agentFixture(
    true,
    "Claim A.\nClaim B.\nClaim C.\n",
    "draft.md",
  );
  try {
    const m = f.scope.materials[0];
    assert(m);
    const key = (i: number) =>
      `${m.artifactId}:${m.revisionId}:fragment-${i + 1}`;
    const mappings = ["Claim A.", "Claim B.", "Claim C."].map((claim, i) => ({
      id: `claim-${i}`,
      sourceKey: key(i),
      start: 0,
      end: claim.length,
      claim,
      sourceKeys: [key(i)],
      mappingStatus: "confirmed",
    }));
    const run = f.runs.create({
      requestId: "claims",
      projectSessionId: "session",
      goal: "Check all three claims",
      scope: {
        ...f.scope,
        toolLimits: WORKFLOW_TOOL_LIMITS,
        workflow: {
          schemaVersion: "1.0.0",
          kind: "claim_check",
          revision: 1,
          config: { document: key(0), mappings },
        },
      },
    });
    f.runs.approve(run.id, run.revision, "synthetic-user");
    const fence = f.runs.claim(run.id, "coordinator"),
      broker = new ToolBroker(f.runs, fence);
    for (let i = 0; i < 3; i++)
      await broker.call(`read-${i}`, "read_source", {
        artifactId: m.artifactId,
        revisionId: m.revisionId,
        fragmentId: `fragment-${i + 1}`,
        offset: 0,
        limit: 6000,
      });
    const rows = mappings.map((mapping) => ({
      id: mapping.id,
      status: "insufficient_evidence",
      reason: "Only a synthetic assertion is supplied",
      citations: [
        {
          sourceKey: mapping.sourceKey,
          start: 0,
          end: mapping.claim.length,
          quote: mapping.claim,
        },
      ],
      unverified: ["Independent evidence"],
      inference: "descriptive",
    }));
    const output = {
      name: "claims.json",
      rootHandle: f.scope.candidateRootHandle,
      sources: mappings.map((m) => m.sourceKey),
      text: JSON.stringify({
        schemaVersion: "1.0.0",
        kind: "claim_check",
        workflowRevision: 1,
        rulesRevision: null,
        rows,
      }),
    };
    await broker.call("save", "save_candidate", output);
    const plan = f.k.researchImpact({ runId: run.id }, f.cap);
    expect(plan.items).toHaveLength(3);
    expect(
      plan.items.every((i) => i.kind === "claim" && i.status === "unknown"),
    ).toBe(true);
    const selected = plan.items[1];
    assert(selected);
    const prepared = f.k.prepareIncrementalResearch(
      {
        runId: run.id,
        planHash: plan.planHash,
        selectedKeys: [selected.key],
        requestId: "selected-b",
      },
      f.cap,
    );
    const next = f.runs.read(prepared.runId);
    expect(next.scope.workflow?.config.mappings).toEqual([mappings[1]]);
    expect(next.scope.materials[0]?.fragmentIds.slice().sort()).toEqual([
      "fragment-1",
      "fragment-2",
      "fragment-3",
    ]);
    expect(f.runs.budget(next.id).requests).toBe(0);
    f.runs.approve(next.id, next.revision, "synthetic-user");
    const nextFence = f.runs.claim(next.id, "next");
    expect(() =>
      f.runs.candidate(
        nextFence,
        "fake-reuse",
        {
          name: "fake.json",
          rootHandle: next.scope.candidateRootHandle,
          opinion: null,
          text: JSON.stringify({
            schemaVersion: "1.0.0",
            kind: "claim_check",
            workflowRevision: 1,
            rulesRevision: null,
            rows: [
              {
                ...rows[1],
                reusedFrom: { runId: run.id, candidateId: "candidate:save" },
              },
            ],
          }),
        },
        [
          f.k.readMaterialSource(
            {
              artifactId: m.artifactId,
              revisionId: m.revisionId,
              fragmentId: "fragment-2",
            },
            f.cap,
          ).sourceRef,
        ],
      ),
    ).toThrow("invalid_reuse");
    const view = f.runs.workflowRead(next.id);
    expect(view.counts).toMatchObject({
      total: 1,
      processed: 0,
      unprocessed: 1,
    });
    expect(view.claimCoverage).toHaveLength(3);
    // Continuing from the incremental run retains the whole original coverage,
    // including the two claims not executed by this run.
    expect(f.k.researchImpact({ runId: next.id }, f.cap).items).toHaveLength(3);
  } finally {
    await f.close();
  }
});
