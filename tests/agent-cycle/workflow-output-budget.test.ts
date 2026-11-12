import { expect, it } from "vitest";
import { WORKFLOW_TOOL_LIMITS } from "@sestina/core";
import { ToolBroker } from "@sestina/application";
import { agentFixture } from "./agent-fixture.js";

it("S07 accounts for source-rich normalized candidate bytes instead of a fixed JSON allowance", async () => {
  const f = await agentFixture();
  try {
    const m = f.scope.materials[0]!;
    const key = `${m.artifactId}:${m.revisionId}:fragment-1`;
    // The 2026-10-16 claim-dependency contract embeds each row's full dependency
    // certificate (all mappings) in the normalized candidate, so wrapped bytes grow
    // roughly quadratically with row/mapping count. 24 source-rich mappings keep the
    // wrapped artifact (~264 KB measured) above the fixed JSON allowance below while
    // staying under the product's 2 MiB per-candidate cap; 128x128 now normalizes to
    // multiple MiB and can never be saved, which is a stale fixture scale, not a budget
    // rule this test may bypass.
    const mappings = Array.from({ length: 24 }, (_, index) => ({
      id: `claim-${index}`,
      sourceKey: key,
      start: 0,
      end: f.source.text.length,
      claim: f.source.text,
      sourceKeys: [key],
      mappingStatus: "confirmed",
    }));
    const rows = mappings.map((mapping) => ({
      id: mapping.id,
      status: "insufficient_evidence",
      reason: "Observed association is insufficient evidence for causation.",
      citations: [
        {
          sourceKey: key,
          start: 0,
          end: 16,
          quote: f.source.text.slice(0, 16),
        },
      ],
      unverified: ["Causal design is not supplied"],
      inference: "causal",
    }));
    const text = JSON.stringify({
      schemaVersion: "1.0.0",
      kind: "claim_check",
      workflowRevision: 1,
      rulesRevision: null,
      rows,
    });
    const limit = Buffer.byteLength(text) + 65_536 + 512;
    const run = f.runs.create({
      requestId: "bounded-claims",
      projectSessionId: "session",
      goal: "Check all authorized claim mappings",
      scope: {
        ...f.scope,
        toolLimits: WORKFLOW_TOOL_LIMITS,
        budget: { ...f.scope.budget, candidateBytes: limit },
        workflow: {
          schemaVersion: "1.0.0",
          kind: "claim_check",
          revision: 1,
          config: { document: key, mappings },
        },
      },
    });
    f.runs.approve(run.id, run.revision, "synthetic-user");
    const fence = f.runs.claim(run.id, "coordinator");
    const broker = new ToolBroker(f.runs, fence);
    await broker.call("read", "read_source", {
      artifactId: m.artifactId,
      revisionId: m.revisionId,
      fragmentId: "fragment-1",
      offset: 0,
      limit: 6000,
    });
    await expect(
      broker.call("save", "save_candidate", {
        name: "受限结果.json",
        text,
        rootHandle: f.scope.candidateRootHandle,
        sources: [key],
      }),
    ).rejects.toThrow("budget_exhausted");
    const publishedBytes = f.runs.repository
      .records(run.id, "candidate")
      .filter((record) => record.payload.status === "indexed")
      .reduce((sum, record) => sum + Number(record.payload.bytes), 0);
    expect(publishedBytes).toBeLessThanOrEqual(limit);
    const permitted = f.runs.create({
      requestId: "permitted-claims",
      projectSessionId: "session",
      goal: run.goal,
      scope: {
        ...run.scope,
        budget: { ...run.scope.budget, candidateBytes: 2_097_152 },
      },
    });
    f.runs.approve(permitted.id, permitted.revision, "synthetic-user");
    const allowedBroker = new ToolBroker(
      f.runs,
      f.runs.claim(permitted.id, "second-coordinator"),
    );
    await allowedBroker.call("read", "read_source", {
      artifactId: m.artifactId,
      revisionId: m.revisionId,
      fragmentId: "fragment-1",
      offset: 0,
      limit: 6000,
    });
    await allowedBroker.call("save", "save_candidate", {
      name: "可保存结果.json",
      text,
      rootHandle: f.scope.candidateRootHandle,
      sources: [key],
    });
    const actualBytes = f.runs.repository
      .records(permitted.id, "candidate")
      .reduce((sum, record) => sum + Number(record.payload.bytes), 0);
    expect(actualBytes).toBeGreaterThan(limit);
    expect(f.runs.budget(permitted.id).candidateBytes).toBe(actualBytes);
  } finally {
    await f.close();
  }
});
