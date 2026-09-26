import { randomUUID } from "node:crypto";
import {
  agentFail,
  agentId,
  kernelHash,
  kernelRecord,
  kernelText,
  type KernelRuns,
  type AgentFence,
} from "@sestina/core";
import { ToolBroker } from "./tool-broker.js";
import { handoffCapabilities, assertExactHostSession } from "./host-adapter.js";
export interface ContextBundle {
  executionIdentity: {
    kind: "external_host";
    product: string;
    credentialOwner: "host";
    recipient: "host_managed_unknown";
  };
  schemaVersion: "1.0.0";
  bundleId: string;
  projectId: string;
  runId: string;
  taskId: string;
  agentId: string;
  runEpoch: number;
  goalRevision: number;
  grantRevision: number;
  hostSessionId: string;
  goal: string;
  expiresAt: string;
  candidateRootHandle: string;
  permission: "draft_only";
  sources: unknown[];
  bytes: number;
  digest: string;
}
export class TaskHandoff {
  readonly fence: AgentFence;
  readonly tools: ToolBroker;
  readonly bundle: ContextBundle;
  private timer: ReturnType<typeof setInterval>;
  constructor(
    readonly runs: KernelRuns,
    runId: string,
    hostSessionId: string,
    hostProduct = "unspecified-external-host",
  ) {
    agentId(hostSessionId);
    if (
      ![
        "chatgpt-desktop",
        "codex-app",
        "codex-cli",
        "antigravity",
        "pi-cli",
        "unspecified-external-host",
      ].includes(hostProduct)
    )
      agentFail("invalid_record");
    if (
      runs.read(runId).scope.collaboration?.mode &&
      runs.read(runId).scope.collaboration?.mode !== "single"
    )
      agentFail("host_capability_missing");
    const lease = runs.claim(runId, `host:${randomUUID()}`);
    try {
      this.fence = runs.bindHostTask(lease, hostSessionId, hostProduct);
    } catch (error) {
      runs.stop(runId, "pause");
      runs.finishStop(runId);
      throw error;
    }
    this.tools = new ToolBroker(runs, this.fence);
    const run = runs.read(runId),
      sources: unknown[] = [];
    try {
      for (const material of run.scope.materials) {
        if (!material.outbound) continue;
        for (const fragmentId of material.fragmentIds) {
          const source = runs.source(
            this.fence,
            material.artifactId,
            material.revisionId,
            fragmentId,
          );
          sources.push(source);
          this.tools.restoreSources([source.sourceRef]);
        }
      }
      const body = {
        executionIdentity: {
          kind: "external_host" as const,
          product: hostProduct,
          credentialOwner: "host" as const,
          recipient: "host_managed_unknown" as const,
        },
        schemaVersion: "1.0.0" as const,
        bundleId: `bundle:${randomUUID()}`,
        projectId: runs.projectId,
        runId,
        taskId: this.fence.taskId ?? agentFail("relation_mismatch"),
        agentId: this.fence.agentId ?? agentFail("relation_mismatch"),
        runEpoch: this.fence.runEpoch,
        goalRevision: run.goalRevision,
        grantRevision: run.grantRevision,
        hostSessionId,
        goal: run.goal,
        expiresAt: new Date(
          Math.min(Date.now() + 600000, Date.parse(run.scope.validUntil)),
        ).toISOString(),
        candidateRootHandle: run.scope.candidateRootHandle,
        permission: "draft_only" as const,
        sources,
      };
      const bytes = Buffer.byteLength(JSON.stringify(body));
      if (bytes > 131072) agentFail("output_limit_exceeded");
      this.bundle = { ...body, bytes, digest: kernelHash(body) };
      runs.repository.transaction(() => {
        runs.repository.add({
          schemaVersion: "1.0.0",
          id: body.bundleId,
          projectId: runs.projectId,
          runId,
          runEpoch: run.runEpoch,
          goalRevision: run.goalRevision,
          grantRevision: run.grantRevision,
          createdAt: new Date().toISOString(),
          actorKind: "user",
          kind: "host",
          payload: {
            hostSessionId,
            expiresAt: body.expiresAt,
            scopeHash: kernelHash(run.scope),
            bundleId: body.bundleId,
            executionIdentity: body.executionIdentity,
          },
        });
      });
    } catch (error) {
      runs.stop(runId, "pause");
      runs.finishStop(runId);
      throw error;
    }
    this.timer = setInterval(() => {
      try {
        this.check();
        runs.heartbeat(this.fence);
      } catch {
        this.close();
      }
    }, 10000);
    this.timer.unref();
  }
  private check() {
    if (Date.now() >= Date.parse(this.bundle.expiresAt))
      agentFail("grant_expired");
    this.runs.assertFence(this.fence);
  }
  context() {
    this.check();
    return { bundle: this.bundle, capabilities: handoffCapabilities() };
  }
  async submit(input: unknown) {
    this.check();
    const v = kernelRecord(input, [
      "schemaVersion",
      "proposalId",
      "projectId",
      "runId",
      "runEpoch",
      "goalRevision",
      "grantRevision",
      "hostSessionId",
      "bundleId",
      "candidate",
      "sourceRefs",
      "knownLimitations",
      "expiresAt",
    ]);
    if (v.schemaVersion !== "1.0.0") agentFail("unsupported_schema");
    agentId(v.proposalId);
    assertExactHostSession(this.bundle.hostSessionId, v.hostSessionId);
    for (const key of [
      "projectId",
      "runId",
      "runEpoch",
      "goalRevision",
      "grantRevision",
      "bundleId",
      "expiresAt",
    ] as const)
      if (v[key] !== this.bundle[key]) agentFail("relation_mismatch");
    if (Buffer.byteLength(JSON.stringify(input)) > 131072)
      agentFail("output_limit_exceeded");
    kernelText(v.knownLimitations, 8192, true);
    if (
      !Array.isArray(v.sourceRefs) ||
      !v.sourceRefs.length ||
      v.sourceRefs.some(
        (ref) =>
          !this.tools
            .provenance()
            .some((p) => kernelHash(p) === kernelHash(ref)),
      )
    )
      agentFail("source_missing");
    const c = kernelRecord(v.candidate, [
      "name",
      "text",
      "digest",
      "verdict",
      "publicReason",
    ]);
    kernelText(c.text, 100000);
    kernelText(c.digest, 64);
    const { createHash } = await import("node:crypto");
    if (createHash("sha256").update(c.text).digest("hex") !== c.digest)
      agentFail("digest_mismatch");
    const prepared = await this.tools.prepare(
      `host:${v.proposalId}`,
      "submit_opinion",
      {
        name: c.name,
        text: c.text,
        rootHandle: this.bundle.candidateRootHandle,
        sources: (
          v.sourceRefs as {
            artifactId: string;
            revisionId: string;
            fragmentId: string;
          }[]
        ).map((r) => `${r.artifactId}:${r.revisionId}:${r.fragmentId}`),
        verdict: c.verdict,
        publicReason: c.publicReason,
      },
    );
    const message = this.runs.message(this.fence, v.proposalId, {
      senderId: this.bundle.hostSessionId,
      recipientId: "sestina",
      kind: "result",
      body: JSON.stringify(input),
      sourceRefs: v.sourceRefs,
    });
    this.runs.delivered(this.fence, message.id);
    const result = await this.tools.execute(prepared.id);
    this.runs.acknowledge(this.fence, message.id, true);
    return {
      authority: "draft_only",
      candidate: JSON.parse(result.text) as unknown,
      proposalId: v.proposalId,
    };
  }
  status(proposalId: string) {
    this.check();
    agentId(proposalId);
    const message = this.runs.repository.record(
      this.bundle.runId,
      "message",
      proposalId,
    );
    if (message && message.payload.senderId !== this.bundle.hostSessionId)
      agentFail("host_session_mismatch");
    return message
      ? { status: message.payload.status, executed: message.payload.executed }
      : null;
  }
  close() {
    clearInterval(this.timer);
    try {
      if (this.runs.read(this.fence.runId).runEpoch === this.fence.runEpoch) {
        this.runs.stop(this.fence.runId, "pause");
        this.runs.finishStop(this.fence.runId);
      }
    } catch {
      /* Project disposal has already revoked the session. */
    }
  }
}
