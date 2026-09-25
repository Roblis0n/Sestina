import { it, expect } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  createKernelProject,
  openResearchDeliberationKernel,
} from "@sestina/core";
import { AGENT_TOOL_LIMITS, AGENT_DEFAULT_BUDGET } from "@sestina/research";

it("W08/W10 durable grants, fenced dispatch, unknown reservations and usage survive reopen", async () => {
  const root = await mkdtemp(join(tmpdir(), "sestina-run-")),
    cap = Object.freeze({});
  const options = {
    resolveUser: (v: unknown) =>
      v === cap ? { kind: "user" as const, actorId: "synthetic" } : undefined,
  };
  await createKernelProject({
    projectPath: root,
    title: "Synthetic run",
    confirmed: true,
  });
  let k = await openResearchDeliberationKernel(root, options);
  try {
    const runs = await k.agentRuns(cap);
    const scope = {
      materials: [],
      tools: ["read_source", "save_candidate", "submit_opinion"],
      provider: {
        endpoint: "http://127.0.0.1:8123/v1/chat/completions",
        model: "synthetic",
        configGeneration: 1,
        credentialBinding: "none",
        locality: "local",
        maxOutputTokens: 4096,
        timeoutMs: 30000,
      },
      toolLimits: AGENT_TOOL_LIMITS,
      candidateRootHandle: "candidates",
      budget: { ...AGENT_DEFAULT_BUDGET },
      validUntil: new Date(Date.now() + 3600000).toISOString(),
    };
    const draft = runs.create({
      requestId: "one",
      projectSessionId: "session-a",
      goal: "Check the evidence",
      scope,
    });
    expect(() => runs.claim(draft.id, "coordinator-a")).toThrow(
      "permission_denied",
    );
    const grant = runs.approve(draft.id, draft.revision, "synthetic");
    expect(grant.approvedBy).toBe("synthetic");
    const fence = runs.claim(draft.id, "coordinator-a");
    expect(() => runs.claim(draft.id, "coordinator-b")).toThrow("project_busy");
    const attempt = runs.reserve(
      fence,
      "request-1",
      "provider",
      {
        body: '{"synthetic":true}',
        identity: scope.provider,
        authorization: "grant_authorized",
        transcript: [],
      },
      [],
    );
    runs.dispatch(fence, attempt.id);
    runs.sent(fence, attempt.id);
    runs.stop(draft.id, "pause");
    expect(() => runs.assertFence(fence)).toThrow();
    for (const [id, session, n] of [
      ["u1", "a", 100],
      ["u2", "a", 160],
      ["u3", "a", 160],
      ["u4", "b", 30],
      ["u5", "b", null],
    ] as const)
      runs.usage(draft.id, {
        id,
        attemptId: attempt.id,
        hostSessionId: session,
        windowId: "main",
        sequence: Number(id.slice(1)),
        mode: "cumulative",
        tokens: n,
      });
    expect(runs.budget(draft.id)).toMatchObject({
      knownTokens: 190,
      usageUnknown: true,
      requests: 1,
    });
    k.close();
    k = await openResearchDeliberationKernel(root, options);
    const reopened = await k.agentRuns(cap);
    reopened.recover(true);
    expect(reopened.read(draft.id).status).toBe("uncertain");
    expect(() => reopened.claim(draft.id, "coordinator-new")).toThrow(
      "operation_unknown",
    );
    expect(reopened.budget(draft.id)).toMatchObject({
      knownTokens: 190,
      requests: 1,
      unknownRequests: 1,
    });
    expect(() =>
      reopened.repository.transaction(() =>
        k.database.withKernelWrite("canonical", () => undefined),
      ),
    ).toThrow();
    expect(() =>
      reopened.repository.transaction(() =>
        k.database.run("UPDATE research_projects SET project_id=project_id"),
      ),
    ).toThrow();
  } finally {
    k.close();
    await rm(root, { recursive: true, force: true });
  }
});
