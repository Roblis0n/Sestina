import { Type } from "typebox";
import { TEAM_TOOL_DEFINITIONS } from "./team-tools.js";
import {
  agentFail,
  agentId,
  agentInt,
  parseAgentCandidateInput,
  kernelRecord,
  kernelHash,
  type KernelRuns,
  type AgentFence,
  type AgentToolName,
} from "@sestina/core";

const sourceProperties = {
  artifactId: Type.String(),
  revisionId: Type.String(),
  fragmentId: Type.String(),
};
export const AGENT_TOOL_DEFINITIONS = Object.freeze([
  ...TEAM_TOOL_DEFINITIONS,
  {
    name: "read_source",
    description:
      "Read an approved source fragment. Continue from nextOffset until null; cite the returned locator.",
    parameters: Type.Object(
      {
        ...sourceProperties,
        offset: Type.Integer({ minimum: 0 }),
        limit: Type.Integer({ minimum: 1, maximum: 6000 }),
      },
      { additionalProperties: false },
    ),
  },
  {
    name: "source_statistics",
    description:
      "Deterministic character, word and line counts for one approved fragment.",
    parameters: Type.Object(sourceProperties, { additionalProperties: false }),
  },
  {
    name: "save_candidate",
    description:
      "Save a managed candidate. For a workflow, save its structured JSON result as instructed in the workflow contract. Other allowed formats are in toolLimits. Scripts and Notebooks are NOT executed. sources lists source fragment keys returned by read_source.",
    parameters: Type.Object(
      {
        name: Type.String(),
        text: Type.String(),
        rootHandle: Type.String(),
        sources: Type.Array(Type.String()),
      },
      { additionalProperties: false },
    ),
  },
  {
    name: "submit_opinion",
    description:
      "Save a candidate claim-check opinion with located sources. It is not a formal research decision.",
    parameters: Type.Object(
      {
        name: Type.String(),
        text: Type.String(),
        rootHandle: Type.String(),
        sources: Type.Array(Type.String()),
        verdict: Type.Union([
          Type.Literal("supported"),
          Type.Literal("not_supported"),
          Type.Literal("insufficient"),
          Type.Literal("partially_supported"),
          Type.Literal("contradicted"),
          Type.Literal("insufficient_evidence"),
          Type.Literal("source_unavailable"),
          Type.Literal("mapping_uncertain"),
        ]),
        publicReason: Type.String(),
      },
      { additionalProperties: false },
    ),
  },
]);
export interface BrokerToolResult {
  text: string;
  sources: unknown[];
  sourceKey?: string;
  progressKey: string;
}
export class ToolBroker {
  yielded = false;
  readonly sourceRefs = new Map<string, unknown>();
  readonly results = new Map<string, BrokerToolResult>();
  constructor(
    readonly runs: KernelRuns,
    readonly fence: AgentFence,
    private readonly hook?: (name: string, input: unknown) => Promise<unknown>,
  ) {}
  scope() {
    return this.runs.scopeFor(this.fence);
  }
  requestKey(callId: string) {
    return this.runs.executionKey(this.fence, callId);
  }
  restoreSources(refs: unknown[]) {
    for (const ref of refs) {
      const r = ref as {
        artifactId: string;
        revisionId: string;
        fragmentId: string;
      };
      const actual = this.runs.source(
        this.fence,
        r.artifactId,
        r.revisionId,
        r.fragmentId,
      );
      if (kernelHash(actual.sourceRef) !== kernelHash(ref))
        agentFail("source_changed");
      this.sourceRefs.set(this.key(r), ref);
    }
  }
  private key(r: {
    artifactId: unknown;
    revisionId: unknown;
    fragmentId: unknown;
  }) {
    return `${String(r.artifactId)}:${String(r.revisionId)}:${String(r.fragmentId)}`;
  }
  private validate(name: string, input: unknown) {
    const definition = TEAM_TOOL_DEFINITIONS.find((t) => t.name === name);
    if (definition) {
      if (!this.fence.taskId) agentFail("permission_denied");
      const keys = Object.keys(definition.parameters.properties),
        v = kernelRecord(input, keys);
      if (name !== "read_candidate" && Object.keys(v).length !== keys.length)
        agentFail("invalid_record");
      if (
        name === "send_message" &&
        (!Array.isArray(v.sources) ||
          v.sources.length > 128 ||
          v.sources.some(
            (s) => typeof s !== "string" || !this.sourceRefs.has(s),
          ))
      )
        agentFail("source_missing");
      if (
        name === "yield_task" &&
        !["messages", "dependencies", "user"].includes(String(v.waiting))
      )
        agentFail("invalid_record");
      return v;
    }
    const allowed =
      name === "read_source"
        ? ["artifactId", "revisionId", "fragmentId", "offset", "limit"]
        : name === "source_statistics"
          ? ["artifactId", "revisionId", "fragmentId"]
          : name === "save_candidate"
            ? ["name", "text", "rootHandle", "sources"]
            : name === "submit_opinion"
              ? [
                  "name",
                  "text",
                  "rootHandle",
                  "sources",
                  "verdict",
                  "publicReason",
                ]
              : agentFail("permission_denied");
    const v = kernelRecord(input, allowed);
    if (Object.keys(v).length !== allowed.length) agentFail("invalid_record");
    if (name === "read_source" || name === "source_statistics") {
      agentId(v.artifactId);
      agentId(v.revisionId);
      agentId(v.fragmentId);
      if (name === "read_source") {
        agentInt(v.offset);
        agentInt(v.limit, 6000);
      }
    } else {
      parseAgentCandidateInput({
        name: v.name,
        text: v.text,
        rootHandle: v.rootHandle,
        opinion:
          name === "submit_opinion"
            ? { verdict: v.verdict, publicReason: v.publicReason }
            : null,
      });
      if (
        !Array.isArray(v.sources) ||
        (!v.sources.length && this.scope().workflow?.kind !== "screening") ||
        v.sources.length > 128 ||
        v.sources.some((s) => typeof s !== "string" || !this.sourceRefs.has(s))
      )
        agentFail("source_missing");
    }
    return v;
  }
  async prepare(callId: string, name: string, input: unknown) {
    agentId(callId);
    this.validate(name, input);
    // As in ZCode's final-input recheck: hooks run before final resource resolution.
    const v = this.validate(
        name,
        this.hook ? await this.hook(name, structuredClone(input)) : input,
      ),
      run = this.runs.assertFence(this.fence);
    if (!this.scope().tools.includes(name as AgentToolName))
      agentFail("permission_denied");
    let sources: unknown[];
    if (TEAM_TOOL_DEFINITIONS.some((t) => t.name === name))
      sources = this.provenance();
    else if (name === "read_source" || name === "source_statistics")
      sources = [
        this.runs.source(
          this.fence,
          String(v.artifactId),
          String(v.revisionId),
          String(v.fragmentId),
        ).sourceRef,
      ];
    else {
      if (v.rootHandle !== run.scope.candidateRootHandle)
        agentFail("permission_denied");
      sources = (v.sources as string[]).map((key) => this.sourceRefs.get(key));
    }
    return this.runs.reserve(
      this.fence,
      this.requestKey(callId),
      "tool",
      { name, arguments: v },
      sources,
      typeof v.text === "string" ? Buffer.byteLength(v.text) : 0,
    );
  }
  async execute(preparedId: string): Promise<BrokerToolResult> {
    await Promise.resolve(); // Recheck after queue delivery, immediately before execution.
    this.runs.assertFence(this.fence);
    const a = this.runs.attemptFor(this.fence, preparedId);
    if (
      a.payload.state === "settled" ||
      a.payload.state === "response_received"
    ) {
      const result = a.payload.result as BrokerToolResult;
      this.restoreSources(result.sources);
      this.results.set(String(a.payload.requestId).slice(5), result);
      return result;
    }
    const input = kernelRecord(a.payload.input, ["name", "arguments"]),
      name = String(input.name),
      v = this.validate(name, input.arguments);
    this.runs.assertFence(this.fence);
    if (!this.scope().tools.includes(name as AgentToolName))
      agentFail("permission_denied");
    const sources = a.payload.sources as unknown[];
    this.runs.dispatch(this.fence, a.id);
    let result: BrokerToolResult;
    try {
      if (TEAM_TOOL_DEFINITIONS.some((t) => t.name === name)) {
        let value: unknown;
        if (name === "assign_task") value = this.runs.assignTask(this.fence, v);
        else if (name === "send_message")
          value = this.runs.routeMessage(
            this.fence,
            `message:${String(a.payload.requestId)}`,
            {
              recipientId: v.recipientId,
              kind: v.kind,
              body: v.body,
              sourceRefs: (v.sources as string[]).map((s) =>
                this.sourceRefs.get(s),
              ),
              replyTo: v.replyTo,
              disputeId: v.disputeId,
            },
          );
        else if (name === "read_messages") {
          const inbox = this.runs.inbox(this.fence);
          for (const message of inbox) {
            this.runs.delivered(this.fence, message.id);
            this.restoreSources(message.payload.sourceRefs as unknown[]);
          }
          value = inbox.map((m) => ({
            id: m.id,
            from: m.payload.senderId,
            kind: m.payload.kind,
            body: m.payload.body,
            sources: m.payload.sourceRefs,
            replyTo: m.payload.replyTo,
            disputeId: m.payload.disputeId,
          }));
        } else if (name === "read_candidate") {
          agentId(v.candidateId);
          const candidate = this.runs.readSharedCandidate(
            this.fence,
            v.candidateId,
            Number(v.offset ?? 0),
            Number(v.limit ?? 6000),
          );
          this.restoreSources(candidate.sources as unknown[]);
          value = candidate;
        } else if (name === "complete_task") {
          value = this.runs.completeTask(this.fence);
          this.yielded = true;
        } else {
          value = this.runs.updateTask(this.fence, {
            state:
              v.waiting === "user" ? "awaiting_user" : "blocked_dependency",
            waiting: v.waiting,
          });
          this.yielded = true;
        }
        result = {
          text: JSON.stringify(value),
          sources: this.provenance(),
          progressKey: kernelHash(
            name === "yield_task" ? v : name === "send_message" ? v : value,
          ),
        };
      } else if (name === "read_source" || name === "source_statistics") {
        const source = this.runs.source(
          this.fence,
          String(v.artifactId),
          String(v.revisionId),
          String(v.fragmentId),
          name === "read_source" ? Number(v.offset) : 0,
          name === "read_source" ? Number(v.limit) : 6000,
        );
        const sourceKey = this.key(
          v as {
            artifactId: unknown;
            revisionId: unknown;
            fragmentId: unknown;
          },
        );
        this.sourceRefs.set(sourceKey, source.sourceRef);
        if (name === "source_statistics") {
          // Read all pages through the same permissions, without model estimation.
          let text = source.text,
            next = source.nextOffset;
          while (next !== null) {
            const page = this.runs.source(
              this.fence,
              String(v.artifactId),
              String(v.revisionId),
              String(v.fragmentId),
              next,
              6000,
            );
            text += page.text;
            next = page.nextOffset;
          }
          result = {
            text: JSON.stringify({
              characters: text.length,
              words: text.trim() ? text.trim().split(/\s+/u).length : 0,
              lines: text.split("\n").length,
              sourceKey,
              sourceRef: source.sourceRef,
            }),
            sources,
            sourceKey,
            progressKey: kernelHash({ sourceKey, statistics: true }),
          };
        } else
          result = {
            text: JSON.stringify({ ...source, sourceKey }),
            sources,
            sourceKey,
            progressKey: kernelHash({
              sourceKey,
              offset: source.offset,
              nextOffset: source.nextOffset,
            }),
          };
      } else {
        const c = this.runs.candidate(
          this.fence,
          `candidate:${String(a.payload.requestId)}`,
          {
            name: v.name,
            text: v.text,
            rootHandle: v.rootHandle,
            opinion:
              name === "submit_opinion"
                ? { verdict: v.verdict, publicReason: v.publicReason }
                : null,
          },
          sources,
        );
        result = {
          text: JSON.stringify({
            candidateId: c.id,
            digest: c.payload.digest,
            status: "candidate_only",
            scriptExecution: String(v.name).endsWith(".py")
              ? "unavailable_not_run"
              : null,
          }),
          sources,
          progressKey: String(c.payload.digest),
        };
      }
      this.runs.observe(this.fence, a.id, result);
      this.runs.settle(this.fence.runId, a.id);
      this.results.set(String(a.payload.requestId).slice(5), result);
      return result;
    } catch (error) {
      const code =
        error && typeof error === "object" && "code" in error
          ? String(error.code)
          : "tool_failed";
      this.runs.observe(
        this.fence,
        a.id,
        null,
        code,
        name === "read_source" ||
          name === "source_statistics" ||
          [
            "output_incomplete",
            "permission_denied",
            "budget_exhausted",
            "authority_required",
            "recipient_missing",
            "message_scope_denied",
            "dependency_cycle_or_missing",
            "derivation_limit_exceeded",
            "participant_limit_exceeded",
          ].includes(code),
      );
      throw error;
    }
  }
  async call(callId: string, name: string, input: unknown) {
    const result = await this.execute(
      (await this.prepare(callId, name, input)).id,
    );
    this.results.set(callId, result);
    return result;
  }
  provenance() {
    return [...this.sourceRefs.values()];
  }
  assertOutbound() {
    this.runs.assertFence(this.fence);
    // A claim workflow embeds source-derived claim text before the first read tool.
    if (
      this.scope().workflow?.kind === "claim_check" &&
      this.scope().materials.some((m) => !m.outbound)
    )
      agentFail("outbound_permission_denied");
    for (const ref of this.provenance()) {
      const r = ref as {
        artifactId: string;
        revisionId: string;
        fragmentId: string;
      };
      if (
        !this.scope().materials.some(
          (m) =>
            m.artifactId === r.artifactId &&
            m.revisionId === r.revisionId &&
            m.outbound &&
            m.fragmentIds.includes(r.fragmentId),
        )
      )
        agentFail("outbound_permission_denied");
      this.runs.source(this.fence, r.artifactId, r.revisionId, r.fragmentId);
    }
  }
}
