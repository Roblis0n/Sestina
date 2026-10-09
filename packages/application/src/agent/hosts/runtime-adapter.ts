import {
  agentFail,
  kernelHash,
  kernelRecord,
  kernelText,
  parseAgentHost,
  parseAgentCandidateInput,
  agentId,
  type AgentHostSelection,
} from "@sestina/core";
import type {
  AgentCapabilities,
  AgentRuntimeAdapter,
  RuntimeContext,
} from "../runtime-port.js";
import { hostProfile } from "./protocol.js";
import type { HostTurnResult } from "./lifecycle.js";
import { hostTaskPrompt } from "./task-prompt.js";
import { windowsPiRequest } from "./windows-fetch-broker.js";

export type HostRunIdentity = AgentHostSelection;
export interface HostRunPort {
  readonly identity: HostRunIdentity;
  start(
    prompt: string,
    beforeWrite: () => void,
    onSent: () => void,
    assertAuthorized?: () => void,
    maximumOutputTokens?: number,
    managed?: RuntimeContext,
  ): Promise<HostTurnResult>;
  assertSafeOutput?(value: unknown): void;
  cancel(): { status: "requested" };
  dispose(): void | Promise<void>;
}

/** External lifecycle, never a disguised embedded Pi/provider execution path. */
export class HostRuntimeAdapter implements AgentRuntimeAdapter {
  private connection: HostRunPort | undefined;
  private stopped = false;
  private running = false;
  private disposed = false;
  constructor(
    private readonly connectionFactory: () => Promise<HostRunPort>,
    readonly expected: HostRunIdentity,
  ) {
    parseAgentHost(expected);
  }
  describeCapabilities(): AgentCapabilities {
    const p = hostProfile(this.expected.product, this.expected.version);
    const no = {
      ...p.capabilities.permissions,
      support: "unsupported" as const,
    };
    return {
      start: p.capabilities.start,
      events: p.capabilities.events,
      steer: no,
      cancel: p.capabilities.cancel,
      resume: no,
      usage: p.capabilities.usage,
      permissions: this.expected.execution?.boundary === "windows_lpac_brokered_v1" ? {
        support: "supported", evidence: "probed_synthetic", version: "windows_lpac_brokered_v1",
        testEvidence: "tests/agent-cycle/windows-pi-boundary.test.ts",
      } : no,
      arbitraryCode: no,
      hostLifecycle: p.capabilities.start,
    };
  }
  steer() {
    return { status: "unsupported" as const };
  }
  pause() {
    return this.cancel();
  }
  cancel() {
    this.stopped = true;
    this.connection?.cancel();
    return { status: "requested" as const };
  }
  async dispose() {
    this.disposed = true;
    this.stopped = true;
    await this.connection?.dispose();
  }
  resume(_context: RuntimeContext): Promise<void> {
    void _context;
    agentFail("host_resume_requires_reconciliation");
  }
  private assertNotStopped() {
    if (this.stopped || this.disposed) agentFail("cancel_unconfirmed");
  }
  async start(context: RuntimeContext) {
    if (this.running || this.disposed || this.stopped)
      agentFail("illegal_transition");
    this.running = true;
    const { tools } = context,
      { runs, fence } = tools;
    let attemptId: string | undefined;
    let intent = false;
    try {
      const run = runs.assertFence(fence);
      if (
        !run.scope.host ||
        kernelHash(run.scope.host) !== kernelHash(this.expected)
      )
        agentFail("configuration_changed");
      if (run.scope.managedPi) {
        this.connection = await this.connectionFactory();
        this.assertNotStopped();
        if (kernelHash(this.connection.identity) !== kernelHash(this.expected)) agentFail("configuration_changed");
        const result = await this.connection.start(context.goal, () => { /* Each exact send is recorded by RequestBroker. */ }, () => { /* Per-request managed pipe acknowledgement. */ }, () => {
          this.assertNotStopped(); tools.assertOutbound(); runs.assertFence(fence);
        }, tools.scope().budget.outputTokens, context);
        if (result.status !== "completed" && !tools.yielded) agentFail(result.status === "unknown" ? "operation_unknown" : "host_execution_failed");
        await context.emit({ type: "end" });
        return;
      }
      const fragments: unknown[] = [];
      for (const material of tools.scope().materials) {
        if (!material.outbound) agentFail("outbound_permission_denied");
        for (const fragmentId of material.fragmentIds) {
          let offset: number | null = 0;
          while (offset !== null) {
            this.assertNotStopped();
            const result = await tools.call(
              `host-read:${kernelHash({ goalRevision: run.goalRevision, artifactId: material.artifactId, revisionId: material.revisionId, fragmentId, offset })}`,
              "read_source",
              {
                artifactId: material.artifactId,
                revisionId: material.revisionId,
                fragmentId,
                offset,
                limit: 6000,
              },
            );
            const source = JSON.parse(result.text) as {
              nextOffset: number | null;
            };
            fragments.push(source);
            offset = source.nextOffset;
            if (Buffer.byteLength(JSON.stringify(fragments)) > 196608)
              agentFail("context_limit_requires_selection");
          }
        }
      }
      const bundle = runs.context(run.id, fence);
      tools.restoreSources(bundle.sources);
      tools.assertOutbound();
      const prompt = hostTaskPrompt(context.goal, bundle, fragments, tools.scope().workflow ?? null);
      if (this.expected.execution?.boundary === "windows_lpac_brokered_v1") {
        const grant = runs.repository.grant(run.id, run.grantRevision);
        if (!this.expected.execution.requestedModel || grant.outboundRequestHash !== kernelHash(windowsPiRequest(prompt, this.expected.execution.requestedModel, tools.scope().budget.outputTokens)))
          agentFail("host_outbound_preview_changed");
      }
      const contextHash = kernelHash({
        goal: bundle.goal,
        included: bundle.included,
      });
      const requestId = `host-request:${kernelHash({ runId: run.id, goalRevision: run.goalRevision, taskId: fence.taskId ?? null, agentId: fence.agentId ?? null, identity: this.expected })}`;
      const attempt = runs.reserve(
        fence,
        requestId,
        "host",
        {
          prompt,
          identity: this.expected,
          contextBundle: bundle,
          authorization: "grant_authorized",
          requestVisibility: "host_prompt_only",
        },
        tools.provenance(),
      );
      const recovered = ["response_received", "settled"].includes(
        String(attempt.payload.state),
      );
      let result: HostTurnResult;
      if (recovered) {
        const stored = kernelRecord(attempt.payload.result, [
          "text",
          "hostSessionId",
          "status",
          "usage",
        ]);
        kernelText(stored.text, 262144);
        agentId(stored.hostSessionId);
        if (stored.status !== "completed" || !Array.isArray(stored.usage))
          agentFail("corrupt_state");
        result = {
          text: stored.text,
          sessionId: stored.hostSessionId,
          status: "completed",
          usage: stored.usage as HostTurnResult["usage"],
        };
      } else {
        attemptId = attempt.id;
        this.connection = await this.connectionFactory();
        this.assertNotStopped();
        if (kernelHash(this.connection.identity) !== kernelHash(this.expected))
          agentFail("configuration_changed");
        result = await this.connection.start(
          prompt,
          () => {
            this.assertNotStopped();
            tools.assertOutbound();
            const current = runs.context(run.id, fence);
            if (
              kernelHash({ goal: current.goal, included: current.included }) !==
              contextHash
            )
              agentFail("context_changed");
            runs.dispatch(fence, attempt.id);
            intent = true;
          },
          () => {
            runs.sent(fence, attempt.id);
          },
          () => {
            this.assertNotStopped();
            tools.assertOutbound();
            runs.assertFence(fence);
            const current = runs.context(run.id, fence);
            if (
              kernelHash({ goal: current.goal, included: current.included }) !==
              contextHash
            )
              agentFail("context_changed");
          },
          tools.scope().budget.outputTokens,
        );
      }
      agentId(result.sessionId);
      const usages = result.usage.length
        ? result.usage
        : [
            {
              type: "usage" as const,
              tokens: null,
              mode: "delta" as const,
              sequence: 1,
            },
          ];
      if (usages.length > 256) agentFail("queue_limit_exceeded");
      for (const u of usages) {
        if (
          u.type !== "usage" ||
          !["delta", "cumulative"].includes(String(u.mode)) ||
          (u.tokens !== null &&
            u.tokens !== undefined &&
            (!Number.isSafeInteger(u.tokens) || u.tokens < 0)) ||
          (u.sequence !== undefined &&
            (!Number.isSafeInteger(u.sequence) || u.sequence < 0))
        )
          agentFail("adapter_protocol_error");
      }
      const safeUsage = usages.map((u, index) => ({
        type: "usage" as const,
        mode: u.mode ?? "delta",
        tokens: u.tokens ?? null,
        sequence: u.sequence ?? index + 1,
      }));
      for (const [index, usage] of safeUsage.entries())
        runs.usage(run.id, {
          id: `host-usage:${attempt.id}:${index}`,
          attemptId: attempt.id,
          hostSessionId: result.sessionId,
          windowId: usage.mode === "cumulative" ? result.sessionId : attempt.id,
          sequence: usage.sequence,
          mode: usage.mode,
          tokens: usage.tokens,
        });
      if (result.status !== "completed")
        agentFail(
          result.status === "unknown"
            ? "operation_unknown"
            : result.status === "cancelled"
              ? "cancel_unconfirmed"
              : "host_execution_failed",
        );
      runs.assertFence(fence);
      const parsed = kernelRecord(JSON.parse(result.text), [
        "schemaVersion",
        "candidates",
      ]);
      if (
        parsed.schemaVersion !== "1.0.0" ||
        !Array.isArray(parsed.candidates) ||
        parsed.candidates.length < 1 ||
        parsed.candidates.length > 16
      )
        agentFail("adapter_protocol_error");
      // Validate the ENTIRE output graph before storing any host-derived body.
      for (const raw of parsed.candidates) {
        const c = kernelRecord(raw, ["name", "text", "sources", "opinion"]);
        parseAgentCandidateInput({
          name: c.name,
          text: c.text,
          rootHandle: context.candidateRootHandle,
          opinion: c.opinion ?? null,
        });
        if (
          !Array.isArray(c.sources) ||
          c.sources.length < 1 ||
          c.sources.length > 128 ||
          c.sources.some(
            (s) => typeof s !== "string" || !tools.sourceRefs.has(s),
          )
        )
          agentFail("source_missing");
      }
      this.connection?.assertSafeOutput?.(parsed);
      const safeText = JSON.stringify(parsed);
      this.connection?.assertSafeOutput?.(safeText);
      if (!recovered)
        runs.observe(fence, attempt.id, {
          text: safeText,
          hostSessionId: result.sessionId,
          status: result.status,
          usage: safeUsage,
        });
      // Once observed, never overwrite the response with an error from publication.
      attemptId = undefined;
      if (attempt.payload.state !== "settled") runs.settle(run.id, attempt.id);
      for (const [index, raw] of parsed.candidates.entries()) {
        this.assertNotStopped();
        const candidate = kernelRecord(raw, [
          "name",
          "text",
          "sources",
          "opinion",
        ]);
        const base = {
          name: candidate.name,
          text: candidate.text,
          sources: candidate.sources,
          rootHandle: context.candidateRootHandle,
        };
        if (candidate.opinion !== null && candidate.opinion !== undefined) {
          const opinion = kernelRecord(candidate.opinion, [
            "verdict",
            "publicReason",
          ]);
          await tools.call(
            `host-candidate:${attempt.id}:${index}`,
            "submit_opinion",
            { ...base, ...opinion },
          );
        } else
          await tools.call(
            `host-candidate:${attempt.id}:${index}`,
            "save_candidate",
            base,
          );
      }
      await context.emit({ type: "public_text", text: safeText });
      await context.emit({ type: "usage" });
      await context.emit({ type: "end" });
    } catch (error) {
      if (attemptId)
        runs.observe(fence, attemptId, null, "host_request_failed", !intent);
      throw error;
    } finally {
      this.running = false;
    }
  }
}
