import {
  kernelRecord,
  kernelText,
  kernelTime,
  kernelSha,
  kernelHash,
} from "./records.js";
import {
  AGENT_SCHEMA,
  AGENT_ATTEMPT_STATES,
  AGENT_TASK_STATES,
  agentId,
  agentInt,
  agentFail,
  parseAgentScope,
} from "./agent.js";
import { parseMaterialSourceRef } from "../artifact/managed-material.js";
import { parseAnalysisArtifactRef, parsePiAnalysisPlan } from "./pi-analysis.js";
import { parseResultsSourceRef } from "./results.js";
/** Persist only public transcript fields, never provider-specific reasoning blocks. */
export function parsePublicAgentMessages(input: unknown): unknown[] {
  if (!Array.isArray(input) || input.length > 512) agentFail("invalid_record");
  for (const value of input) {
    const m = kernelRecord(value, [
      "role",
      "content",
      "timestamp",
      "toolsAdded",
      "toolsRemoved",
      "api",
      "provider",
      "model",
      "usage",
      "stopReason",
      "errorMessage",
      "toolCallId",
      "toolName",
      "isError",
      "details",
    ]);
    if (!["system", "user", "assistant", "toolResult"].includes(String(m.role)))
      agentFail("adapter_protocol_error");
    agentInt(m.timestamp, Number.MAX_SAFE_INTEGER);
    if (typeof m.content === "string") kernelText(m.content, 262144, true);
    else {
      if (!Array.isArray(m.content) || m.content.length > 64)
        agentFail("adapter_protocol_error");
      for (const raw of m.content) {
        const block = kernelRecord(raw, [
          "type",
          "text",
          "id",
          "name",
          "arguments",
        ]);
        if (block.type === "text") kernelText(block.text, 262144, true);
        else if (block.type === "toolCall" && m.role === "assistant") {
          agentId(block.id);
          agentId(block.name);
          if (
            !block.arguments ||
            typeof block.arguments !== "object" ||
            Array.isArray(block.arguments)
          )
            agentFail("adapter_protocol_error");
        } else agentFail("hidden_reasoning_rejected");
      }
    }
    if (m.role === "toolResult") {
      agentId(m.toolCallId);
      agentId(m.toolName);
      if (typeof m.isError !== "boolean" || m.details !== undefined)
        agentFail("adapter_protocol_error");
    }
  }
  return input;
}
export interface AgentRecord {
  schemaVersion: typeof AGENT_SCHEMA | "2.0.0";
  taskId?: string;
  agentId?: string;
  id: string;
  projectId: string;
  runId: string;
  runEpoch: number;
  goalRevision: number;
  grantRevision: number;
  createdAt: string;
  actorKind: "user" | "runtime" | "host";
  kind:
    | "task"
    | "attempt"
    | "event"
    | "message"
    | "candidate"
    | "reservation"
    | "checkpoint"
    | "direction"
    | "usage"
    | "host";
  payload: Record<string, unknown>;
}
const fields: Record<AgentRecord["kind"], readonly string[]> = {
  task: ["state", "purpose", "expectedOutput", "attemptRefs"],
  attempt: [
    "requestId",
    "type",
    "inputHash",
    "input",
    "state",
    "result",
    "sources",
    "errorCode",
    "sideEffectObservation",
    "adapterVersion",
    "stale",
  ],
  event: ["type", "operationId", "code", "stale"],
  message: [
    "messageId",
    "senderId",
    "recipientId",
    "kind",
    "body",
    "sourceRefs",
    "status",
    "executed",
    "inputHash",
  ],
  candidate: [
    "name",
    "digest",
    "bytes",
    "sources",
    "status",
    "reviewId",
    "opinion",
    "inputHash",
  ],
  reservation: [
    "attemptId",
    "requests",
    "tools",
    "outputTokens",
    "candidateBytes",
    "state",
  ],
  checkpoint: ["messages", "sources", "lastAttemptId"],
  direction: [
    "fromGoalRevision",
    "goal",
    "scopeHash",
    "actorId",
    "parentGrantRevision",
    "inputHash",
  ],
  usage: [
    "attemptId",
    "hostSessionId",
    "windowId",
    "sequence",
    "mode",
    "tokens",
    "inputHash",
  ],
  host: ["hostSessionId", "expiresAt", "scopeHash", "bundleId"],
};
export function parseAgentRecord(input: unknown): AgentRecord {
  const v = kernelRecord(input, [
    "schemaVersion",
    "id",
    "projectId",
    "runId",
    "runEpoch",
    "goalRevision",
    "grantRevision",
    "createdAt",
    "actorKind",
    "kind",
    "payload",
    "taskId",
    "agentId",
  ]);
  if (v.schemaVersion !== AGENT_SCHEMA && v.schemaVersion !== "2.0.0")
    agentFail("unsupported_schema");
  if (v.schemaVersion === "2.0.0") {
    agentId(v.taskId);
    agentId(v.agentId);
  } else if (v.taskId !== undefined || v.agentId !== undefined)
    agentFail("invalid_record");
  for (const k of ["id", "projectId", "runId"]) agentId(v[k]);
  for (const k of ["runEpoch", "goalRevision", "grantRevision"]) agentInt(v[k]);
  kernelTime(v.createdAt);
  if (
    !["user", "runtime", "host"].includes(String(v.actorKind)) ||
    typeof v.kind !== "string" ||
    !Object.hasOwn(fields, v.kind)
  )
    return agentFail("invalid_record");
  const kind = v.kind as AgentRecord["kind"];
  const payloadObject = v.payload && typeof v.payload === "object"
    ? v.payload as Record<string, unknown>
    : {};
  const extra = [
    ...(kind === "attempt" && Object.hasOwn(payloadObject, "networkBytes") ? ["networkBytes"] : []),
    ...(v.schemaVersion === "2.0.0" && kind === "task"
      ? [
          "ownerAgentId", "parentTaskId", "dependsOn", "scope", "requestLimit", "priority",
          "checkpointRef", "round", "outputIds", "waiting", "instance",
          ...(Object.hasOwn(payloadObject, "analysisOwner") ? ["analysisOwner"] : []),
        ]
      : []),
    ...(kind === "candidate" && Object.hasOwn(payloadObject, "reviewSelections") ? ["reviewSelections"] : []),
    ...(kind === "candidate" && Object.hasOwn(payloadObject, "analysisRefs") ? ["analysisRefs"] : []),
    ...(v.schemaVersion === "2.0.0" && kind === "message" ? ["replyTo", "disputeId"] : []),
    ...(kind === "host" && Object.hasOwn(payloadObject, "executionIdentity") ? ["executionIdentity"] : []),
  ];
  const p = kernelRecord(v.payload, [...fields[kind], ...extra]);
  if (Object.keys(p).length !== fields[kind].length + extra.length)
    agentFail("invalid_record");
  if (kind === "attempt") {
    if (p.networkBytes !== undefined) {
      agentInt(p.networkBytes, 16777216);
      if (p.type !== "provider") agentFail("invalid_record");
    }
    agentId(p.requestId);
    kernelSha(p.inputHash);
    agentId(p.adapterVersion);
    if (
      !["provider", "tool", "host"].includes(String(p.type)) ||
      !AGENT_ATTEMPT_STATES.includes(
        p.state as (typeof AGENT_ATTEMPT_STATES)[number],
      ) ||
      typeof p.stale !== "boolean"
    )
      agentFail("invalid_record");
    if (p.errorCode !== null) agentId(p.errorCode);
    if (
      !["none", "not_sent", "dispatched", "observed", "unknown"].includes(
        String(p.sideEffectObservation),
      )
    )
      agentFail("invalid_record");
    if (p.type === "provider" && p.input !== null) {
      const input = kernelRecord(p.input, [
        "body",
        "identity",
        "authorization",
        "transcript",
        "purpose", "contextBundle", "compression",
      ]);
      kernelText(input.body, 1048576);
      if (input.authorization !== "grant_authorized")
        agentFail("invalid_record");
      if (input.purpose !== undefined && (typeof input.purpose!=="string" || !["research", "context_compaction"].includes(input.purpose))) agentFail("invalid_record");
      if (input.contextBundle !== undefined) {
        const b = kernelRecord(input.contextBundle, ["schemaVersion", "runId", "goalRevision", "projectRevision", "goal", "included", "excluded", "sources", "unknowns"]);
        if (b.schemaVersion !== "1.0.0" || b.runId !== v.runId || b.goalRevision !== v.goalRevision) agentFail("invalid_record");
        agentInt(b.projectRevision); kernelText(b.goal, 8192);
        if (!Array.isArray(b.included) || b.included.length > 64 || !Array.isArray(b.excluded) || b.excluded.length > 2048 || !Array.isArray(b.sources) || b.sources.length > 4096 || !Array.isArray(b.unknowns)) agentFail("invalid_record");
        b.sources.forEach(parseMaterialSourceRef);
        for (const row of b.included) { const r=kernelRecord(row,["kind","id","version","content","authority","sources"]); agentId(r.id); agentInt(r.version); if (!["memory","constraint"].includes(String(r.kind)) || !["working_memory_non_authoritative","canonical"].includes(String(r.authority)) || !Array.isArray(r.sources)) agentFail("invalid_record"); r.sources.forEach(parseMaterialSourceRef); }
        for (const row of b.excluded) { const r=kernelRecord(row,["kind","id","reason"]); agentId(r.id); agentId(r.reason); }
        b.unknowns.forEach(s=>{kernelText(s,4096);});
      }
      if (input.compression !== undefined) { const c=kernelRecord(input.compression,["inputHash","inputBytes","outputBytes","method","omitted","summaryAttemptId"]);kernelSha(c.inputHash);agentInt(c.inputBytes);agentInt(c.outputBytes);if(!["unchanged","deterministic"].includes(String(c.method))||!Array.isArray(c.omitted))agentFail("invalid_record");c.omitted.forEach(s=>{kernelText(s,256);});if(c.summaryAttemptId!==null)agentId(c.summaryAttemptId); }
      if (input.transcript !== undefined)
        parsePublicAgentMessages(input.transcript);
    }
    if (p.type === "provider" && p.result !== null)
      parsePublicAgentMessages([p.result]);
  } else if (kind === "task") {
    if (v.schemaVersion === "2.0.0") {
      agentId(p.ownerAgentId);
      if (p.parentTaskId !== null) agentId(p.parentTaskId);
      for (const key of ["dependsOn", "outputIds"]) {
        if (!Array.isArray(p[key]) || (p[key] as unknown[]).length > 128)
          agentFail("invalid_record");
        (p[key] as unknown[]).forEach(agentId);
      }
      agentInt(p.requestLimit, 1000);
      agentInt(p.priority, 100);
      agentInt(p.round, 1000);
      if (p.checkpointRef !== null) agentId(p.checkpointRef);
      if (
        ![null, "messages", "dependencies", "user", "paused"].includes(
          p.waiting as null,
        )
      )
        agentFail("invalid_record");
      const instance = kernelRecord(p.instance, [
        "adapter",
        "identity",
        "contextIsolation",
      ]);
      if (
        !["pi-embedded-0.87.0", "pi-windows-managed-0.99.1", "pi-windows-managed-1.12.0", "external-handoff"].includes(
          String(instance.adapter),
        ) ||
        instance.contextIsolation !== "per_task"
      )
        agentFail("invalid_record");
      const scope = parseAgentScope(p.scope);
      if (p.analysisOwner !== undefined && typeof p.analysisOwner !== "boolean")
        agentFail("invalid_record");
      if (instance.adapter === "pi-windows-managed-0.99.1" || instance.adapter === "pi-windows-managed-1.12.0") {
        if (instance.adapter !== "pi-windows-managed-" + (scope.host?.version ?? agentFail("invalid_record"))) agentFail("invalid_record");
        const identity = kernelRecord(instance.identity, ["kind", "host"]);
        if (!scope.managedPi || identity.kind !== "managed_host" || kernelHash(identity.host) !== kernelHash(scope.host)) agentFail("invalid_record");
      } else if (instance.adapter === "pi-embedded-0.87.0") {
        const identity = kernelRecord(instance.identity, ["kind", "provider"]);
        if (
          identity.kind !== "managed_provider" ||
          kernelHash(identity.provider) !== kernelHash(scope.provider)
        )
          agentFail("invalid_record");
      } else {
        const identity = kernelRecord(instance.identity, [
          "kind",
          "product",
          "credentialOwner",
          "recipient",
        ]);
        agentId(identity.product);
        if (
          identity.kind !== "external_host" ||
          identity.credentialOwner !== "host" ||
          identity.recipient !== "host_managed_unknown"
        )
          agentFail("invalid_record");
      }
    }
    if (
      !AGENT_TASK_STATES.includes(
        p.state as (typeof AGENT_TASK_STATES)[number],
      ) ||
      !Array.isArray(p.attemptRefs)
    )
      agentFail("invalid_record");
    kernelText(p.purpose, 8192);
    kernelText(p.expectedOutput, 512);
  } else if (kind === "event") {
    agentId(p.type);
    if (p.operationId !== null) agentId(p.operationId);
    if (p.code !== null) agentId(p.code);
    if (typeof p.stale !== "boolean") agentFail("invalid_record");
  } else if (kind === "reservation") {
    agentId(p.attemptId);
    for (const k of ["requests", "tools", "outputTokens", "candidateBytes"])
      agentInt(p[k]);
    if (
      !["reserved", "consumed", "unknown", "released"].includes(String(p.state))
    )
      agentFail("invalid_record");
  } else if (kind === "candidate") {
    if (p.analysisRefs !== undefined) {
      if (!Array.isArray(p.analysisRefs) || p.analysisRefs.length > 32)
        agentFail("invalid_record");
      p.analysisRefs.forEach(parseAnalysisArtifactRef);
    }
    if (p.reviewSelections !== undefined) {
      if (
        !p.reviewSelections ||
        typeof p.reviewSelections !== "object" ||
        Array.isArray(p.reviewSelections) ||
        Object.keys(p.reviewSelections).length > 256
      )
        agentFail("invalid_record");
      for (const [key, value] of Object.entries(p.reviewSelections)) {
        kernelSha(key);
        agentId(value);
      }
    }
    kernelSha(p.digest);
    kernelSha(p.inputHash);
    agentInt(p.bytes, 33554432);
    kernelText(p.name, 128);
    if (
      !/^[a-zA-Z0-9\u3400-\u9fff _-]+\.(md|py|txt|json|csv|bib|ris|ipynb)$/.test(
        p.name,
      ) ||
      !["published", "indexed", "forgotten", "unavailable"].includes(
        String(p.status),
      )
    )
      agentFail("invalid_record");
    if (p.reviewId !== null) agentId(p.reviewId);
  } else if (kind === "message") {
    if (v.schemaVersion === "2.0.0")
      for (const key of ["replyTo", "disputeId"])
        if (p[key] !== null) agentId(p[key]);
    for (const k of ["messageId", "senderId", "recipientId"]) agentId(p[k]);
    kernelSha(p.inputHash);
    kernelText(p.body, 65536);
    if (
      ![
        "user_direction",
        "assignment",
        "question",
        "evidence",
        "critique",
        "progress",
        "result",
        "escalation",
        "analysis_plan",
        "analysis_approval",
      ].includes(String(p.kind)) ||
      ![
        "drafted",
        "persisted",
        "delivered",
        "acknowledged",
        "superseded",
        "undeliverable",
      ].includes(String(p.status)) ||
      typeof p.executed !== "boolean"
    )
      agentFail("invalid_record");
    if (p.kind === "analysis_plan") {
      const plan = parsePiAnalysisPlan(JSON.parse(p.body));
      if (plan.binding.runId !== v.runId || plan.binding.projectId !== v.projectId || v.actorKind !== "runtime") agentFail("relation_mismatch");
    }
    if (p.kind === "analysis_approval") {
      const approval = kernelRecord(JSON.parse(p.body), ["planId", "planDigest"]);
      agentId(approval.planId); kernelSha(approval.planDigest);
      if (v.actorKind !== "user") agentFail("authority_required");
    }
  } else if (kind === "usage") {
    for (const k of ["attemptId", "hostSessionId", "windowId"]) agentId(p[k]);
    kernelSha(p.inputHash);
    agentInt(p.sequence);
    if (!["delta", "cumulative"].includes(String(p.mode)))
      agentFail("invalid_record");
    if (p.tokens !== null) agentInt(p.tokens);
  } else if (kind === "direction") {
    agentInt(p.fromGoalRevision);
    agentInt(p.parentGrantRevision);
    kernelText(p.goal, 8192);
    kernelSha(p.scopeHash);
    kernelSha(p.inputHash);
    agentId(p.actorId);
  } else if (kind === "host") {
    if (p.executionIdentity !== undefined) {
      const identity = kernelRecord(p.executionIdentity, [
        "kind",
        "product",
        "credentialOwner",
        "recipient",
      ]);
      agentId(identity.product);
      if (
        identity.kind !== "external_host" ||
        identity.credentialOwner !== "host" ||
        identity.recipient !== "host_managed_unknown"
      )
        agentFail("invalid_record");
    }
    agentId(p.hostSessionId);
    kernelTime(p.expiresAt);
    kernelSha(p.scopeHash);
    agentId(p.bundleId);
  } else {
    parsePublicAgentMessages(p.messages);
    if (p.lastAttemptId !== null) agentId(p.lastAttemptId);
  }
  const resultReadInput =
    kind === "attempt" &&
    p.type === "tool" &&
    p.input !== null &&
    typeof p.input === "object" &&
    !Array.isArray(p.input) &&
    (p.input as Record<string, unknown>).name === "read_result";
  const resultReadSourceId =
    resultReadInput
      ? (() => {
          const input = kernelRecord(p.input, ["name", "arguments"]);
          const args = kernelRecord(input.arguments, ["sourceId", "offset", "limit"]);
          kernelSha(args.sourceId);
          return args.sourceId;
        })()
      : null;
  if (resultReadSourceId !== null && !Array.isArray(p.sources))
    agentFail("invalid_record");
  for (const k of ["sources", "sourceRefs"])
    if (k in p) {
      if (!Array.isArray(p[k]) || (p[k] as unknown[]).length > 20000)
        agentFail("invalid_record");
      if (resultReadSourceId !== null && k === "sources" && (p[k] as unknown[]).length !== 1)
        agentFail("invalid_record");
      for (const ref of p[k] as unknown[]) {
        if (resultReadSourceId !== null && k === "sources") {
          const resultRef = parseResultsSourceRef(ref);
          if (resultRef.projectId !== v.projectId || kernelHash(resultRef) !== resultReadSourceId)
            agentFail("relation_mismatch");
        } else if (parseMaterialSourceRef(ref).projectId !== v.projectId) {
          agentFail("relation_mismatch");
        }
      }
    }
  if (Buffer.byteLength(JSON.stringify(v)) > 2_097_152)
    agentFail("output_limit_exceeded");
  return v as unknown as AgentRecord;
}
