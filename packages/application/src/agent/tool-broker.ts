import { Type } from "typebox";
import { TEAM_TOOL_DEFINITIONS } from "./team-tools.js";
import { PI_ANALYSIS_TOOL_DEFINITIONS, proposePiAnalysis, executePiAnalysis, readPiAnalysis, analysisToolSources } from "../research-workflows/pi-analysis-job.js";
import {
  agentFail,
  agentId,
  agentInt,
  parseAgentCandidateInput,
  kernelRecord,
  kernelHash,
  resultsSourceId,
  TEAM_ANALYSIS_ARTIFACT_NAMES,
  type KernelRuns,
  type AgentFence,
  type AgentToolName,
  parsePiAnalysisRequest,
} from "@sestina/core";
import { validateDesignDraftCandidate } from "../research-workflows/screening-reuse.js";

const sourceProperties = {
  artifactId: Type.String(),
  revisionId: Type.String(),
  fragmentId: Type.String(),
};
export const AGENT_TOOL_DEFINITIONS = Object.freeze([
  ...PI_ANALYSIS_TOOL_DEFINITIONS,
  {
    name: "read_result",
    description:
      "Read a bounded page of one explicitly selected, Kernel-verified completed analysis result projection. Continue with nextOffset until null. This exposes statistics only, never raw data, code, or reproduction files.",
    parameters: Type.Object(
      {
        sourceId: Type.String(),
        offset: Type.Integer({ minimum: 0 }),
        limit: Type.Integer({ minimum: 1, maximum: 6000 }),
      },
      { additionalProperties: false },
    ),
  },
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
      "Save a managed candidate. For a workflow, save its structured JSON result as instructed in the workflow contract. Other allowed formats are in toolLimits. Scripts and Notebooks are NOT executed. sources lists source fragment keys returned by read_source; results_draft requires sources:[] and verifies block sourceIds against actual read_result calls. manuscript_draft preserves the frozen block identities and source/result bindings; only selected block text may be proposed.",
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
        analysisRefs: Type.Optional(Type.Array(Type.Object({ planId: Type.String(), artifactName: Type.String() }, { additionalProperties: false }), { maxItems: 32 })),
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
  awaitingAnalysis = false;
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
      if (ref && typeof ref === "object" &&
        ["analysis-job", "pi-analysis-job"].includes(String((ref as { sourceKind?: unknown }).sourceKind))) {
        if (!["results_draft", "opinion_reply", "manuscript_draft"].includes(this.scope().workflow?.kind ?? "")) agentFail("permission_denied");
        const sourceId = resultsSourceId(ref),
          actual = this.runs.readResultSource(this.fence, sourceId, 0, 1);
        if (kernelHash(actual.identity) !== kernelHash(ref)) agentFail("source_changed");
        this.sourceRefs.set(sourceId, ref);
        continue;
      }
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
    if (name === "propose_analysis") return parsePiAnalysisRequest(input) as unknown as Record<string, unknown>;
    if (name === "read_result") {
        if (!["results_draft", "opinion_reply", "manuscript_draft"].includes(this.scope().workflow?.kind ?? "")) agentFail("permission_denied");
      const v = kernelRecord(input, ["sourceId", "offset", "limit"]);
      if (typeof v.sourceId !== "string" || !/^[a-f0-9]{64}$/.test(v.sourceId)) agentFail("invalid_record");
      agentInt(v.offset); agentInt(v.limit, 6000);
      if (v.limit < 1) agentFail("invalid_record");
      return v;
    }
    const workflowKind = this.scope().workflow?.kind;
    if (workflowKind === "design_draft" && !["read_source", "save_candidate"].includes(name)) agentFail("permission_denied");
    if (workflowKind === "manuscript_draft" && !["read_source", "read_result", "save_candidate"].includes(name)) agentFail("permission_denied");
    if (name === "execute_analysis" || name === "read_analysis") {
      const v = kernelRecord(input, name === "execute_analysis" ? ["planId"] : ["planId", "artifactName", "offset", "limit"]);
      agentId(v.planId);
      if (name === "read_analysis") {
        if (![...TEAM_ANALYSIS_ARTIFACT_NAMES, "input.json", "input.csv"].includes(String(v.artifactName))) agentFail("invalid_record");
        agentInt(v.offset); agentInt(v.limit, 6000);
        if (v.limit < 1) agentFail("invalid_record");
      }
      return v;
    }
    const definition = TEAM_TOOL_DEFINITIONS.find((t) => t.name === name);
    if (definition) {
      if (!this.fence.taskId) agentFail("permission_denied");
      const keys = Object.keys(definition.parameters.properties),
        v = kernelRecord(input, keys);
      const required =
        name === "assign_task" ? keys.filter((key) => key !== "analysisOwner") : keys;
      if (name !== "read_candidate" && required.some((key) => !(key in v)))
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
                  "analysisRefs",
                ]
              : agentFail("permission_denied");
    const required = name === "submit_opinion" ? allowed.filter((key) => key !== "analysisRefs") : allowed;
    const v = kernelRecord(input, allowed);
    if (required.some((key) => !(key in v))) agentFail("invalid_record");
    if (v.analysisRefs !== undefined) {
      if (name !== "submit_opinion" || !Array.isArray(v.analysisRefs) || v.analysisRefs.length > 32) agentFail("invalid_record");
      for (const raw of v.analysisRefs) {
        const ref = kernelRecord(raw, ["planId", "artifactName"]);
        if (Object.keys(ref).length !== 2 || typeof ref.artifactName !== "string" || ref.artifactName.length > 128) agentFail("invalid_record");
        agentId(ref.planId);
      }
    }
    if (name === "read_source" || name === "source_statistics") {
      agentId(v.artifactId);
      agentId(v.revisionId);
      agentId(v.fragmentId);
      if (name === "read_source") {
        agentInt(v.offset);
        agentInt(v.limit, 6000);
      }
    } else {
      if (this.scope().workflow?.kind === "manuscript_draft" && (name !== "save_candidate" || v.name !== "manuscript-draft.json")) agentFail("permission_denied");
      if (this.scope().workflow?.kind === "results_draft" &&
        (name !== "save_candidate" || v.name !== "results-draft.json"))
        agentFail("permission_denied");
      if (this.scope().workflow?.kind === "opinion_decompose" && (name !== "save_candidate" || v.name !== "opinion-decomposition.json")) agentFail("permission_denied");
      if (this.scope().workflow?.kind === "opinion_reply" && (name !== "save_candidate" || v.name !== "opinion-reply.json")) agentFail("permission_denied");
      if (this.scope().workflow?.kind === "design_draft" && (name !== "save_candidate" || v.name !== "research-design.json")) agentFail("permission_denied");
      parseAgentCandidateInput({
        name: v.name,
        text: v.text,
        rootHandle: v.rootHandle,
        opinion:
          name === "submit_opinion"
            ? { verdict: v.verdict, publicReason: v.publicReason }
            : null,
        ...(Array.isArray(v.analysisRefs) ? { analysisRefs: v.analysisRefs } : {}),
      });
      if (
        !Array.isArray(v.sources) ||
        (!v.sources.length && !["screening", "results_draft", "opinion_reply", "design_draft", "manuscript_draft"].includes(this.scope().workflow?.kind ?? "")) ||
        v.sources.length > 128 ||
        v.sources.some((s) => typeof s !== "string" || !this.sourceRefs.has(s))
      )
        agentFail("source_missing");
      if (this.scope().workflow?.kind === "results_draft" && v.sources.length !== 0)
        agentFail("permission_denied");
      if (workflowKind === "design_draft") {
        validateDesignDraftCandidate(this.runs, this.fence, String(v.text), v.sources as string[]);
      }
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
    if (["propose_analysis", "execute_analysis", "read_analysis"].includes(name)) {
      if (name === "execute_analysis") this.runs.authorizedAnalysis(this.fence, String(v.planId));
      else if (name === "read_analysis") this.runs.analysisForRead(this.fence, String(v.planId));
      sources = analysisToolSources(this, name, v);
    } else if (name === "read_result") {
      const page = this.runs.readResultSource(this.fence, String(v.sourceId), Number(v.offset), Number(v.limit));
      sources = [page.identity];
    } else if (TEAM_TOOL_DEFINITIONS.some((t) => t.name === name))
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
    this.runs.verifyOpinionAuthorScope(this.scope());
    const a = this.runs.attemptFor(this.fence, preparedId);
    if (
      a.payload.state === "settled" ||
      a.payload.state === "response_received"
    ) {
      const previous = a.payload.input as { name: string; arguments: Record<string, unknown> };
      if (previous.name === "execute_analysis") return executePiAnalysis(this, String(previous.arguments.planId));
      if (previous.name === "read_analysis") return readPiAnalysis(this, previous.arguments as unknown as Parameters<typeof readPiAnalysis>[1]);
      const result = a.payload.result as BrokerToolResult;
      if (previous.name === "read_result") {
        const page = this.runs.readResultSource(
            this.fence,
            String(previous.arguments.sourceId),
            Number(previous.arguments.offset),
            Number(previous.arguments.limit),
          );
        let cached: unknown;
        try { cached = JSON.parse(result.text); }
        catch { agentFail("source_changed"); }
        if (kernelHash(cached) !== kernelHash(page)) agentFail("source_changed");
      }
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
      if (name === "propose_analysis") result = await proposePiAnalysis(this, v);
      else if (name === "execute_analysis") result = await executePiAnalysis(this, String(v.planId));
      else if (name === "read_analysis") result = readPiAnalysis(this, v as unknown as Parameters<typeof readPiAnalysis>[1]);
      else if (name === "read_result") {
        const page = this.runs.readResultSource(this.fence, String(v.sourceId), Number(v.offset), Number(v.limit));
        if (sources.length !== 1 || kernelHash(page.identity) !== kernelHash(sources[0])) agentFail("source_changed");
        result = { text: JSON.stringify(page), sources: [page.identity], sourceKey: String(v.sourceId), progressKey: kernelHash({ sourceId: v.sourceId, offset: page.offset, nextOffset: page.nextOffset }) };
      }
      else if (TEAM_TOOL_DEFINITIONS.some((t) => t.name === name)) {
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
          ...(Array.isArray(v.analysisRefs) ? { analysisRefs: v.analysisRefs } : {}),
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
          name === "read_result" ||
          name === "propose_analysis" || name === "read_analysis" ||
          (name === "execute_analysis" && this.runs.repository.records(this.fence.runId, "attempt").some(job => job.payload.requestId === `analysis:${String(v.planId)}` && ["settled", "response_received"].includes(String(job.payload.state)))) ||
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
    this.runs.assertOutboundProvenance(this.fence, this.provenance());
  }
}
