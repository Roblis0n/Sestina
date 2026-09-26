import { it, expect, vi } from "vitest";
import { createHash } from "node:crypto";
import { agentFixture } from "./agent-fixture.js";
import { HostDraftBridge, TaskHandoff } from "@sestina/application";
it("W12–W14 exact handoff session cannot change its Host product identity", async () => {
  const f = await agentFixture();
  try {
    const handoff = new TaskHandoff(f.runs, f.run.id, "owned-host", "codex-cli");
    handoff.close();
    expect(() => new TaskHandoff(f.runs, f.run.id, "owned-host", "pi-cli"))
      .toThrow("host_session_mismatch");
    expect(f.runs.read(f.run.id).activeCoordinatorId).toBeNull();
    const resumed = new TaskHandoff(f.runs, f.run.id, "owned-host", "codex-cli");
    expect(resumed.context().bundle.executionIdentity.product).toBe("codex-cli");
    resumed.close();
  } finally { await f.close(); }
});
it("W11 bound bridge rejects foreign scope, replay mutation, hostile Origin and revoked tokens", async () => {
  const f = await agentFixture(),
    bridge = new HostDraftBridge(
      () => {
        throw new Error("legacy intake not allowed");
      },
      () => null,
    );
  try {
    const handoff = new TaskHandoff(f.runs, f.run.id, "fake-host-session", "codex-cli"),
      connection = await bridge.enable(handoff);
    const headers = {
      Authorization: `Bearer ${connection.token}`,
      "Content-Type": "application/json",
    };
    const context = await fetch(`${connection.origin}/context`, { headers });
    expect(context.status).toBe(200);
    const { bundle } = await context.json();
    const text = "Synthetic source does not establish causation.",
      proposal = {
        schemaVersion: "1.0.0",
        proposalId: "proposal-1",
        projectId: bundle.projectId,
        runId: bundle.runId,
        runEpoch: bundle.runEpoch,
        goalRevision: bundle.goalRevision,
        grantRevision: bundle.grantRevision,
        hostSessionId: bundle.hostSessionId,
        bundleId: bundle.bundleId,
        candidate: {
          name: "核查意见.md",
          text,
          digest: createHash("sha256").update(text).digest("hex"),
          verdict: "not_supported",
          publicReason: "Correlation only",
        },
        sourceRefs: bundle.sources.map((s: any) => s.sourceRef),
        knownLimitations: "Synthetic demonstration",
        expiresAt: bundle.expiresAt,
      };
    const send = (body: unknown, extra = {}) =>
      fetch(`${connection.origin}/proposals`, {
        method: "POST",
        headers: { ...headers, ...extra },
        body: JSON.stringify(body),
      });
    expect(
      (await send({ ...proposal, projectId: "another-project" })).status,
    ).toBe(400);
    expect(
      (await send(proposal, { Origin: "https://evil.invalid" })).status,
    ).toBe(403);
    for (const change of [
      { schemaVersion: "99.0.0" },
      { runId: "foreign-run" },
      { hostSessionId: "latest" },
      { expiresAt: "2000-01-01T00:00:00.000Z" },
      { candidate: { ...proposal.candidate, name: "../escape.md" } },
    ])
      expect((await send({ ...proposal, ...change })).status).toBe(400);
    const first = await send(proposal);
    expect(first.status).toBe(201);
    expect(await (await send(proposal)).json()).toEqual(await first.json());
    expect(
      (await send({ ...proposal, knownLimitations: "changed" })).status,
    ).toBe(400);
    expect(
      (
        await fetch(`${connection.origin}/drafts`, {
          method: "POST",
          headers,
          body: "{}",
        })
      ).status,
    ).toBe(404);
    expect(
      f.runs.details(f.run.id).records.filter((r) => r.kind === "candidate"),
    ).toHaveLength(1);
    const imported=f.runs.details(f.run.id).records.find(r=>r.kind==="candidate")!;
    expect(imported.taskId).toBe(handoff.bundle.taskId);
    expect(imported.agentId).toBe("host:fake-host-session");
    expect(f.runs.candidateHostId(f.run.id, imported.id)).toBe("sestina-external-codex-cli");
    expect(f.runs.budget(f.run.id).usageUnknown).toBe(true);
    expect(()=>f.runs.controlTask(f.run.id,handoff.bundle.taskId,"resume")).toThrow("host_capability_missing");
    expect(
      f.runs.details(f.run.id).records.find((r) => r.kind === "message")
        ?.payload,
    ).toMatchObject({ status: "acknowledged", executed: true });
    // Simulate result publication followed by loss before delivery acknowledgement.
    const ack = vi.spyOn(f.runs, "acknowledge").mockImplementationOnce(() => {
      throw Error("synthetic_lost_ack");
    });
    await expect(
      handoff.submit({ ...proposal, proposalId: "lost-ack" }),
    ).rejects.toThrow("synthetic_lost_ack");
    ack.mockRestore();
    handoff.close();
    const resumed = new TaskHandoff(f.runs, f.run.id, "fake-host-session", "codex-cli");
    expect(resumed.status("lost-ack")).toMatchObject({ executed: true });
    expect(
      f.runs.details(f.run.id).records.filter((r) => r.kind === "candidate"),
    ).toHaveLength(2);
    await expect(resumed.submit(proposal)).rejects.toThrow("relation_mismatch");
    resumed.close();
    const foreign = new TaskHandoff(f.runs, f.run.id, "foreign-session");
    expect(() => foreign.status("proposal-1")).toThrow("host_session_mismatch");
    foreign.close();
    const replacement = await bridge.enable();
    expect(
      (
        await fetch(`${replacement.origin}/status?invocationId=proposal-1`, {
          headers,
        })
      ).status,
    ).toBe(401);
  } finally {
    bridge.close();
    await f.close();
  }
});
