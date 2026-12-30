import {
  kernelRecord,
  kernelText,
  kernelInteger,
  kernelHash,
  kernelTime,
  kernelSha,
  kernelId,
} from "./records.js";
import {
  parseWorkflowInput,
  validateManagedOutput,
  type ClaimMapping,
  type WorkflowInput,
} from "./workflows.js";

import { parseReproductionOrigin, type ReproductionOrigin } from "./reproduction.js";

export const AGENT_SCHEMA = "1.0.0" as const;
export const AGENT_TOOLS = [
  "read_source",
  "source_statistics",
  "save_candidate",
  "submit_opinion",
] as const;
export const TEAM_TOOLS = [
  "assign_task",
  "send_message",
  "read_messages",
  "read_candidate",
  "yield_task",
  "complete_task",
] as const;
export const TEAM_ANALYSIS_TOOLS = [
  "propose_analysis",
  "execute_analysis",
  "read_analysis",
] as const;
/** Result projections are a separate, workflow-scoped read surface. */
export const RESULTS_TOOLS = ["read_result"] as const;
export const COLLABORATION_MODES = [
  "single",
  "parallel",
  "independent",
  "open",
] as const;
export interface AgentCollaboration {
  schemaVersion: "1.0.0";
  mode: (typeof COLLABORATION_MODES)[number];
  participants: number;
  depth: 1;
}
export const AGENT_DEFAULT_BUDGET = Object.freeze({
  requests: 12,
  tools: 60,
  outputTokens: 4096,
  candidateBytes: 2_097_152,
  concurrency: 1,
});
export type AgentToolName =
  | (typeof AGENT_TOOLS)[number]
  | (typeof TEAM_TOOLS)[number]
  | (typeof TEAM_ANALYSIS_TOOLS)[number]
  | (typeof RESULTS_TOOLS)[number];
export const AGENT_TOOL_LIMITS = Object.freeze({
  version: "1.0.0",
  readChunkCharacters: 6000,
  sourceRefs: 128,
  candidateTextCharacters: 2097152,
  candidateNamePattern: "^[a-zA-Z0-9\\u3400-\\u9fff _-]+\\.(md|py|txt)$",
});
export const WORKFLOW_TOOL_LIMITS = Object.freeze({
  ...AGENT_TOOL_LIMITS,
  version: "2.0.0",
  candidateNamePattern:
    "^[a-zA-Z0-9\\u3400-\\u9fff _-]+\\.(md|py|txt|json|csv|bib|ris|ipynb)$",
});
export function parseAgentCandidateInput(input: unknown) {
  const v = kernelRecord(input, ["name", "text", "rootHandle", "opinion", "analysisRefs"]);
  kernelText(v.name, 128);
  kernelText(v.text, AGENT_TOOL_LIMITS.candidateTextCharacters);
  agentId(v.rootHandle);
  validateManagedOutput(v.name, v.text);
  if (v.opinion !== null) {
    const o = kernelRecord(v.opinion, ["verdict", "publicReason"]);
    if (
      ![
        "supported",
        "not_supported",
        "insufficient",
        "partially_supported",
        "contradicted",
        "insufficient_evidence",
        "source_unavailable",
        "mapping_uncertain",
      ].includes(String(o.verdict))
    )
      agentFail("invalid_record");
    kernelText(o.publicReason, 8192);
  }
  let analysisRefs: { planId: string; artifactName: string }[] | undefined;
  if (v.analysisRefs !== undefined) {
    if (!Array.isArray(v.analysisRefs) || v.analysisRefs.length > 32 || v.opinion === null || !v.name.endsWith(".md"))
      agentFail("invalid_record");
    const seen = new Set<string>();
    analysisRefs = v.analysisRefs.map((raw) => {
      const ref = kernelRecord(raw, ["planId", "artifactName"]);
      agentId(ref.planId);
      kernelText(ref.artifactName, 128);
      const key = `${ref.planId}:${ref.artifactName}`;
      if (seen.has(key)) agentFail("invalid_record");
      seen.add(key);
      return ref as { planId: string; artifactName: string };
    });
  }
  return {
    ...v,
    ...(analysisRefs !== undefined ? { analysisRefs } : {}),
  } as {
    name: string;
    text: string;
    rootHandle: string;
    opinion: null | { verdict: string; publicReason: string };
    analysisRefs?: { planId: string; artifactName: string }[];
  };
}
export interface AgentBudget {
  requests: number;
  tools: number;
  outputTokens: number;
  candidateBytes: number;
  concurrency: number;
}
export interface AgentMaterialScope {
  artifactId: string;
  revisionId: string;
  fragmentIds: string[];
  /** Optional exact UTF-16 ranges within selected fragments. Absence means the
   * whole listed fragment is available, preserving historical grants. */
  selectedRanges?: { fragmentId: string; start: number; end: number }[];
  contentHash: string;
  permissionVersion: number;
  outbound: boolean;
}
export interface AgentProviderIdentity {
  endpoint: string;
  model: string;
  configGeneration: number;
  credentialBinding: string;
  locality: "local" | "external";
  maxOutputTokens: number;
  timeoutMs: number;
}
export const AGENT_HOST_AUTHENTICATION_VARIABLES = [
  "OPENAI_API_KEY",
  "ANTHROPIC_API_KEY",
  "XAI_API_KEY",
  "GEMINI_API_KEY",
] as const;
export interface AgentHostNetworkGrant {
  origin: string;
  maxConnections: number;
  maxBytes: number;
  maxDurationMs: number;
}
/** An opaque authorization identity, never a credential value or value hash. */
export interface AgentHostAuthentication {
  kind: "environment" | "broker";
  variable: (typeof AGENT_HOST_AUTHENTICATION_VARIABLES)[number];
  credentialId: string;
  generation: number;
}
export interface AgentHostExecution {
  schemaVersion: "1.0.0" | "2.0.0";
  boundary: "linux_brokered_v1" | "windows_lpac_brokered_v1";
  /** Fresh trusted identity on every configuration, including auth-free ones. */
  configurationId: string;
  /** Requested identifier only; this does not establish the remote model used. */
  requestedModel: string | null;
  runtimeDigest: string;
  network: AgentHostNetworkGrant | null;
  authentication: AgentHostAuthentication | null;
}
export function parseAgentHostExecution(input: unknown): AgentHostExecution {
  const execution = kernelRecord(input, ["schemaVersion", "boundary", "configurationId", "requestedModel", "runtimeDigest", "network", "authentication"]);
  const windows = execution.boundary === "windows_lpac_brokered_v1";
  if (execution.schemaVersion !== (windows ? "2.0.0" : "1.0.0")) agentFail("unsupported_schema");
  if (!windows && execution.boundary !== "linux_brokered_v1") agentFail("permission_denied");
  kernelText(execution.configurationId, 128);
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(execution.configurationId)) agentFail("invalid_record");
  kernelSha(execution.runtimeDigest);
  if (execution.network === null) {
    if (execution.requestedModel !== null) agentFail("invalid_record");
  } else {
    kernelText(execution.requestedModel, 128);
    if (!/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/.test(execution.requestedModel) || ["auto", "default", "automatic"].includes(execution.requestedModel.toLowerCase()))
      agentFail("invalid_record");
  }
  if (execution.network !== null) {
    const network = kernelRecord(execution.network, ["origin", "maxConnections", "maxBytes", "maxDurationMs"]);
    kernelText(network.origin, 2048);
    let origin: URL;
    try { origin = new URL(network.origin); } catch { return agentFail("invalid_record"); }
    // Store only the exact canonical HTTPS origin; paths, credentials and query
    // strings cannot be hidden in an authorization destination. DNS and socket
    // policy remain the runtime's responsibility and must be checked at send.
    const synthetic = windows && origin.protocol === "http:" && origin.hostname === "127.0.0.1" && Boolean(origin.port);
    if ((!synthetic && origin.protocol !== "https:") || origin.origin !== network.origin || origin.username || origin.password || origin.search || origin.hash)
      agentFail("invalid_record");
    for (const [key, maximum] of [["maxConnections", 8], ["maxBytes", 16_777_216], ["maxDurationMs", 300_000]] as const) {
      kernelInteger(network[key]);
      if (network[key] > maximum) agentFail("invalid_record");
    }
  }
  if (execution.authentication !== null) {
    const authentication = kernelRecord(execution.authentication, ["kind", "variable", "credentialId", "generation"]);
    if (execution.network === null || authentication.kind !== (windows ? "broker" : "environment") || !AGENT_HOST_AUTHENTICATION_VARIABLES.includes(authentication.variable as AgentHostAuthentication["variable"]) || (windows && authentication.variable !== "OPENAI_API_KEY"))
      agentFail("permission_denied");
    kernelText(authentication.credentialId, 128);
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(authentication.credentialId)) agentFail("invalid_record");
    kernelInteger(authentication.generation);
  }
  return execution as unknown as AgentHostExecution;
}
export interface AgentHostSelection {
  schemaVersion: "1.0.0";
  product: "codex-cli" | "antigravity" | "pi-cli" | "claude-code-cli" | "grok-build";
  version: string;
  mode: "supervised_host";
  executableDigest: string;
  configDigest: string;
  credentialScope: "isolated_host_owned" | "sestina_parent_lease";
  retention: "host_managed_unknown";
  /** Absence on a legacy Grant confers no network or authentication rights. */
  execution?: AgentHostExecution;
}
export function parseAgentHost(input: unknown): AgentHostSelection {
  const h = kernelRecord(input, ["schemaVersion", "product", "version", "mode", "executableDigest", "configDigest", "credentialScope", "retention", "execution"]);
  if (h.schemaVersion !== "1.0.0") agentFail("unsupported_schema");
  if (!["codex-cli", "antigravity", "pi-cli", "claude-code-cli", "grok-build"].includes(String(h.product)) || h.mode !== "supervised_host" || h.retention !== "host_managed_unknown") agentFail("permission_denied");
  kernelText(h.version, 128); kernelSha(h.executableDigest); kernelSha(h.configDigest);
  if (h.execution !== undefined) parseAgentHostExecution(h.execution);
  if (h.credentialScope !== ((h.execution as AgentHostExecution | undefined)?.boundary === "windows_lpac_brokered_v1" ? "sestina_parent_lease" : "isolated_host_owned")) agentFail("permission_denied");
  if (h.execution && (h.execution as AgentHostExecution).boundary === "windows_lpac_brokered_v1" && (h.product !== "pi-cli" || (h.version !== "0.99.1" && h.version !== "1.12.0"))) agentFail("permission_denied");
  return h as unknown as AgentHostSelection;
}
export interface AgentScope {
  /** Explicit opt-in; absence preserves the Windows single-request preview. */
  managedPi?: { schemaVersion: "1.0.0"; maxTokens: number; maxDurationMs: number };
  host?: AgentHostSelection;
  context?: AgentContextScope;
  designOrigin?: AgentDesignOrigin;
  reproductionOrigin?: ReproductionOrigin;
  workflow?: WorkflowInput;
  collaboration?: AgentCollaboration;
  toolLimits: typeof AGENT_TOOL_LIMITS | typeof WORKFLOW_TOOL_LIMITS;
  materials: AgentMaterialScope[];
  tools: AgentToolName[];
  provider: AgentProviderIdentity;
  candidateRootHandle: string;
  budget: AgentBudget;
  validUntil: string;
}
/** Immutable link from an execution Run to the exact adopted design and step. */
export interface AgentDesignOrigin {
  schemaVersion: "1.0.0";
  candidateId: string;
  draftId: string;
  candidateDigest: string;
  adoptionReceiptId: string;
  briefVersionId: string | null;
  briefDigest: string | null;
  stepId: string;
  stepDigest: string;
  requestId: string;
}
export function parseAgentDesignOrigin(input: unknown): AgentDesignOrigin {
  const d = kernelRecord(input, ["schemaVersion", "candidateId", "draftId", "candidateDigest", "adoptionReceiptId", "briefVersionId", "briefDigest", "stepId", "stepDigest", "requestId"]);
  if (d.schemaVersion !== "1.0.0") agentFail("unsupported_schema");
  if (typeof d.candidateId !== "string" || !/^mat_[a-f0-9]{32}$/.test(d.candidateId)) agentFail("invalid_record");
  if (typeof d.draftId !== "string" || !/^mat_[a-f0-9]{32}$/.test(d.draftId)) agentFail("invalid_record");
  kernelSha(d.candidateDigest);
  kernelId(d.adoptionReceiptId, "rrcp_");
  if (d.briefVersionId === null) {
    if (d.briefDigest !== null) agentFail("invalid_record");
  } else {
    kernelId(d.briefVersionId, "rbrf_");
    kernelSha(d.briefDigest);
  }
  agentId(d.stepId);
  kernelSha(d.stepDigest);
  agentId(d.requestId);
  return d as unknown as AgentDesignOrigin;
}
/** Optional, versioned permissions. Absent on old grants means no access. */
export interface AgentContextScope {
  schemaVersion: "1.0.0";
  memories: { id: string; version: number; contentHash: string; outbound: boolean }[];
  constraints: { kind: "brief" | "decision" | "issue"; id: string; version: number; contentHash: string; outbound: boolean }[];
  retention: "candidates_only" | "memory_proposals";
  compression: "deterministic" | "model_summary";
  maxBytes: number;
}
export function parseAgentContext(input: unknown): AgentContextScope {
  const v = kernelRecord(input, ["schemaVersion", "memories", "constraints", "retention", "compression", "maxBytes"]);
  if (v.schemaVersion !== "1.0.0") agentFail("unsupported_schema");
  if (!["candidates_only", "memory_proposals"].includes(String(v.retention)) || !["deterministic", "model_summary"].includes(String(v.compression))) agentFail("invalid_record");
  agentInt(v.maxBytes, 262144);
  if (v.maxBytes < 16384) agentFail("invalid_record");
  for (const key of ["memories", "constraints"] as const) {
    const rows = v[key];
    if (!Array.isArray(rows) || rows.length > 32) agentFail("invalid_record");
    const identities=new Set<string>();
    for (const row of rows) {
      const r = kernelRecord(row, ["id", "version", "contentHash", "outbound", ...(key === "constraints" ? ["kind"] : [])]);
      agentId(r.id); kernelInteger(r.version); kernelSha(r.contentHash);
      if(identities.has(r.id))agentFail("invalid_record");identities.add(r.id);
      if (typeof r.outbound !== "boolean" || (key === "constraints" && !["brief", "decision", "issue"].includes(String(r.kind)))) agentFail("invalid_record");
    }
  }
  return v as unknown as AgentContextScope;
}
export interface TaskGrant {
  schemaVersion: typeof AGENT_SCHEMA;
  id: string;
  projectId: string;
  runId: string;
  revision: number;
  goalRevision: number;
  authorizationMode: "delegated_task";
  scope: AgentScope;
  revocationEpoch: number;
  approvedBy: string;
  approvalReceiptRef: string;
  rootApprovalReceipt: string;
  createdAt: string;
  derivedFromGrantRevision: number | null;
  directionReceiptRef: string | null;
  scopeDelta: string | null;
  /** Windows pipe Host: exact public HTTP body confirmed by the user. */
  outboundRequestHash?: string;
}
export const AGENT_RUN_STATES = [
  "draft",
  "ready",
  "running",
  "pause_requested",
  "paused",
  "awaiting_user",
  "cancel_requested",
  "cancelled",
  "completed",
  "failed",
  "uncertain",
] as const;
export type AgentRunStatus = (typeof AGENT_RUN_STATES)[number];
export const AGENT_TASK_STATES = [
  "queued",
  "blocked_dependency",
  "running",
  "awaiting_user",
  "completed",
  "failed",
  "cancelled",
  "superseded",
] as const;
export const AGENT_ATTEMPT_STATES = [
  "prepared",
  "dispatch_intent_saved",
  "sent",
  "response_received",
  "settled",
  "failed_before_send",
  "unknown_after_dispatch",
  "cancel_requested",
] as const;
export interface AgentRun {
  schemaVersion: typeof AGENT_SCHEMA;
  id: string;
  projectId: string;
  requestId: string;
  inputHash: string;
  projectSessionId: string;
  goal: string;
  goalRevision: number;
  revision: number;
  runEpoch: number;
  grantRevision: number;
  revocationEpoch: number;
  mode: "delegated_task";
  status: AgentRunStatus;
  scope: AgentScope;
  activeCoordinatorId: string | null;
  leaseUntil: number;
  createdAt: string;
  updatedAt: string;
  checkpointRef: string | null;
  lastError: string | null;
  forgotten: boolean;
}
export interface AgentFence {
  taskId?: string;
  agentId?: string;
  runId: string;
  runEpoch: number;
  goalRevision: number;
  grantRevision: number;
  coordinatorId: string;
}
export class AgentFault extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = "AgentFault";
  }
}
export function agentFail(code: string): never {
  throw new AgentFault(code);
}
export function agentId(v: unknown): asserts v is string {
  kernelText(v, 160);
  if (!/^[a-zA-Z0-9_.:-]+$/.test(v)) agentFail("invalid_record");
}
export function agentInt(v: unknown, max = 1_000_000_000): asserts v is number {
  kernelInteger(v, 0);
  if (v > max) agentFail("invalid_record");
}
export function agentStrings(v: unknown, max = 128): string[] {
  if (!Array.isArray(v) || v.length > max) return agentFail("invalid_record");
  v.forEach(agentId);
  if (new Set(v).size !== v.length) return agentFail("invalid_record");
  return v as string[];
}
export function parseAgentProvider(input: unknown): AgentProviderIdentity {
  const v = kernelRecord(input, [
    "endpoint",
    "model",
    "configGeneration",
    "credentialBinding",
    "locality",
    "maxOutputTokens",
    "timeoutMs",
  ]);
  kernelText(v.endpoint, 2048);
  kernelText(v.model, 256);
  agentId(v.credentialBinding);
  agentInt(v.configGeneration);
  agentInt(v.maxOutputTokens, 16384);
  agentInt(v.timeoutMs, 300000);
  const url = new URL(v.endpoint);
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.hash ||
    url.search ||
    !url.pathname.endsWith("/chat/completions") ||
    url.href !== v.endpoint ||
    !["local", "external"].includes(String(v.locality)) ||
    v.maxOutputTokens < 1 ||
    v.timeoutMs < 1
  )
    agentFail("invalid_record");
  return v as unknown as AgentProviderIdentity;
}
export function parseAgentScope(input: unknown): AgentScope {
  const v = kernelRecord(input, [
    "materials",
    "tools",
    "toolLimits",
    "provider",
    "candidateRootHandle",
    "budget",
    "validUntil",
    "collaboration",
    "workflow",
    "context",
    "designOrigin",
    "reproductionOrigin",
    "host",
    "managedPi",
  ]);
  if (
    ![kernelHash(AGENT_TOOL_LIMITS), kernelHash(WORKFLOW_TOOL_LIMITS)].includes(
      kernelHash(v.toolLimits),
    )
  )
    agentFail("permission_denied");
  if (!Array.isArray(v.materials) || v.materials.length > 64)
    return agentFail("invalid_record");
  const materials = v.materials.map((input) => {
    const m = kernelRecord(input, [
      "artifactId",
      "revisionId",
      "fragmentIds",
      "selectedRanges",
      "contentHash",
      "permissionVersion",
      "outbound",
    ]);
    agentId(m.artifactId);
    agentId(m.revisionId);
    kernelSha(m.contentHash);
    agentInt(m.permissionVersion);
    agentStrings(m.fragmentIds, 20000);
    if (m.selectedRanges !== undefined) {
      if (!Array.isArray(m.selectedRanges) || !m.selectedRanges.length || m.selectedRanges.length > 8192) agentFail("invalid_record");
      const ranges = m.selectedRanges.map((raw) => {
        const range = kernelRecord(raw, ["fragmentId", "start", "end"]);
        agentId(range.fragmentId); agentInt(range.start); agentInt(range.end);
        if (!(m.fragmentIds as string[]).includes(range.fragmentId) || range.end <= range.start) agentFail("invalid_record");
        return range as { fragmentId: string; start: number; end: number };
      });
      if ((m.fragmentIds as string[]).some((id) => !ranges.some((range) => range.fragmentId === id))) agentFail("invalid_record");
      for (let i = 1; i < ranges.length; i++) {
        const previous = ranges[i - 1], current = ranges[i];
        if (!previous || !current) agentFail("invalid_record");
        if (previous.fragmentId > current.fragmentId || (previous.fragmentId === current.fragmentId && previous.end >= current.start)) agentFail("invalid_record");
      }
    }
    if (
      typeof m.outbound !== "boolean" ||
      (!(m.fragmentIds as string[]).length &&
        !["screening", "evidence_matrix", "literature_draft", "results_draft", "design_draft"].includes(String((v.workflow as { kind?: unknown } | undefined)?.kind)))
    )
      agentFail("invalid_record");
    return m as unknown as AgentMaterialScope;
  });
  if (new Set(materials.map((m) => m.revisionId)).size !== materials.length)
    agentFail("invalid_record");
  const tools = agentStrings(v.tools);
  if (
      tools.some(
        (t) => !([...AGENT_TOOLS, ...TEAM_TOOLS, ...TEAM_ANALYSIS_TOOLS, ...RESULTS_TOOLS] as readonly string[]).includes(t),
      )
  )
    agentFail("permission_denied");
  const b = kernelRecord(v.budget, Object.keys(AGENT_DEFAULT_BUDGET));
  agentInt(b.requests, 1000);
  agentInt(b.tools, 10000);
  agentInt(b.outputTokens, 16384);
  agentInt(b.candidateBytes, 33554432);
  if (
    !Number.isSafeInteger(b.concurrency) ||
    Number(b.concurrency) > 8 ||
    Object.values(b).some((n) => typeof n !== "number" || n < 1)
  )
    agentFail("invalid_record");
  agentId(v.candidateRootHandle);
  kernelTime(v.validUntil);
  const provider = parseAgentProvider(v.provider);
  if (v.host !== undefined && provider.locality !== "external") agentFail("permission_denied");
  let collaboration: AgentCollaboration | undefined;
  if (v.collaboration !== undefined) {
    const c = kernelRecord(v.collaboration, [
      "schemaVersion",
      "mode",
      "participants",
      "depth",
    ]);
    if (
      c.schemaVersion !== "1.0.0" ||
      !COLLABORATION_MODES.includes(c.mode as AgentCollaboration["mode"]) ||
      c.depth !== 1
    )
      agentFail("invalid_record");
    agentInt(c.participants, 8);
    if (
      c.participants < 1 ||
      (c.mode !== "single" && c.participants < 2) ||
      (c.mode === "independent" && c.participants < 3) ||
      (c.mode === "single" && c.participants !== 1)
    )
      agentFail("invalid_record");
    collaboration = c as unknown as AgentCollaboration;
  }
  if (
    !collaboration &&
    (b.concurrency !== 1 ||
      tools.some((t) => (TEAM_TOOLS as readonly string[]).includes(t)))
  )
    agentFail("permission_denied");
  if (b.outputTokens > provider.maxOutputTokens) agentFail("invalid_record");
  const workflow = v.workflow === undefined ? undefined : parseWorkflowInput(v.workflow);
  if (workflow?.kind === "manuscript_draft" && (v.context !== undefined || v.designOrigin !== undefined || v.reproductionOrigin !== undefined)) agentFail("permission_denied");
  const reproductionOrigin = v.reproductionOrigin === undefined ? undefined : parseReproductionOrigin(v.reproductionOrigin);
  if (reproductionOrigin && workflow?.kind !== "analysis") agentFail("permission_denied");
  const designOrigin = v.designOrigin === undefined ? undefined : parseAgentDesignOrigin(v.designOrigin);
  if (designOrigin && (workflow === undefined || workflow.kind === "design_draft")) agentFail("permission_denied");
  let managedPi: AgentScope["managedPi"];
  if (v.managedPi !== undefined) {
    const m = kernelRecord(v.managedPi, ["schemaVersion", "maxTokens", "maxDurationMs"]);
    if (m.schemaVersion !== "1.0.0") agentFail("unsupported_schema");
    agentInt(m.maxTokens, 10000000); agentInt(m.maxDurationMs, 300000);
    const managedWorkflowAllowed = workflow === undefined || (
      ["claim_check", "screening", "evidence_matrix", "literature_draft", "results_draft", "opinion_decompose", "opinion_reply", "design_draft", "manuscript_draft"].includes(workflow.kind) &&
      (!collaboration || collaboration.mode === "single")
    );
    if (m.maxTokens < 1 || m.maxDurationMs < 1000 ||
      (v.host as AgentHostSelection | undefined)?.execution?.boundary !== "windows_lpac_brokered_v1" ||
      (v.host as AgentHostSelection | undefined)?.product !== "pi-cli" || !["0.99.1", "1.12.0"].includes((v.host as AgentHostSelection | undefined)?.version ?? "") ||
      !managedWorkflowAllowed ||
      (v.context as AgentContextScope | undefined)?.compression === "model_summary") agentFail("permission_denied");
    managedPi = m as unknown as NonNullable<AgentScope["managedPi"]>;
  }
  if ((workflow?.kind === "evidence_matrix" || workflow?.kind === "literature_draft" || workflow?.kind === "results_draft" || workflow?.kind === "opinion_decompose" || workflow?.kind === "opinion_reply" || workflow?.kind === "design_draft" || workflow?.kind === "manuscript_draft") && (collaboration && collaboration.mode !== "single" || v.host !== undefined && !managedPi)) agentFail("permission_denied");
  if (v.host !== undefined && (workflow?.kind === "analysis" || (collaboration && collaboration.mode !== "single" && !managedPi))) agentFail("host_capability_missing");
  if (workflow?.kind === "design_draft" && !managedPi) agentFail("permission_denied");
  if (workflow?.kind === "manuscript_draft" && (!managedPi || collaboration && collaboration.mode !== "single")) agentFail("permission_denied");
  const resultReaders = tools.filter((tool) => (RESULTS_TOOLS as readonly string[]).includes(tool));
  if (workflow?.kind === "results_draft" && resultReaders.length !== 1)
    agentFail("permission_denied");
  if (workflow?.kind === "results_draft" && tools.some((tool) => !["read_result", "save_candidate"].includes(tool)))
    agentFail("permission_denied");
  if (workflow?.kind === "opinion_decompose" && (resultReaders.length || tools.length !== 2 || tools.some((tool) => !["read_source", "save_candidate"].includes(tool)))) agentFail("permission_denied");
  if (workflow?.kind === "design_draft" && (resultReaders.length || tools.length !== 2 || tools.some((tool) => !["read_source", "save_candidate"].includes(tool)) || collaboration !== undefined)) agentFail("permission_denied");
  if (workflow?.kind === "opinion_reply" && (tools.some((tool) => !["read_source", "read_result", "save_candidate"].includes(tool)) || !tools.includes("save_candidate") || resultReaders.length !== ((workflow.config.selectedResults as unknown[]).length ? 1 : 0))) agentFail("permission_denied");
  if (workflow?.kind === "manuscript_draft") {
    const config = workflow.config as { selectedSources: unknown[]; selectedResults: unknown[] };
    const expected = ["save_candidate", ...(config.selectedSources.length ? ["read_source"] : []), ...(config.selectedResults.length ? ["read_result"] : [])];
    if (tools.length !== expected.length || expected.some((tool) => !tools.includes(tool)) || resultReaders.length !== (config.selectedResults.length ? 1 : 0)) agentFail("permission_denied");
  }
  if (resultReaders.length && (!workflow || !["results_draft", "opinion_reply", "manuscript_draft"].includes(workflow.kind))) agentFail("permission_denied");
  if (!workflowWithinMaterialScope(workflow, materials, collaboration))
    agentFail("permission_denied");
  const analysisTools = tools.filter((tool) =>
    (TEAM_ANALYSIS_TOOLS as readonly string[]).includes(tool),
  );
  if (collaboration && collaboration.mode !== "single" && analysisTools.length) {
    const managedWindowsPi = Boolean(
      managedPi &&
      (v.host as AgentHostSelection | undefined)?.product === "pi-cli" &&
      ["0.99.1", "1.12.0"].includes((v.host as AgentHostSelection | undefined)?.version ?? "") &&
      (v.host as AgentHostSelection | undefined)?.execution?.boundary ===
        "windows_lpac_brokered_v1",
    );
    if (!managedWindowsPi) agentFail("host_capability_missing");
    // A checker may receive read_analysis alone. Proposing or executing is a
    // single owner capability and is granted only as the complete tool set.
    if (
      analysisTools.some((tool) => tool !== "read_analysis") &&
      TEAM_ANALYSIS_TOOLS.some((tool) => !analysisTools.includes(tool))
    )
      agentFail("permission_denied");
  }
  return {
    ...(v.host === undefined ? {} : { host: parseAgentHost(v.host) }),
    ...(managedPi ? { managedPi } : {}),
    ...(v.context === undefined ? {} : { context: parseAgentContext(v.context) }),
    ...(designOrigin ? { designOrigin } : {}),
    ...(reproductionOrigin ? { reproductionOrigin } : {}),
    ...(workflow === undefined ? {} : { workflow }),
    ...(collaboration ? { collaboration } : {}),
    materials,
    tools: tools as AgentToolName[],
    toolLimits: v.toolLimits as AgentScope["toolLimits"],
    provider,
    candidateRootHandle: v.candidateRootHandle,
    budget: b as unknown as AgentBudget,
    validUntil: v.validUntil,
  };
}
function workflowWithinMaterialScope(
  workflow: WorkflowInput | undefined,
  materials: AgentMaterialScope[],
  collaboration: AgentCollaboration | undefined,
): boolean {
  if (workflow?.kind === "analysis") return collaboration === undefined;
  if (workflow?.kind === "design_draft") {
    const config = workflow.config as { selectedSources: { artifactId: string; revisionId: string; fragmentId: string }[] };
    return config.selectedSources.every((ref) => materials.some((material) =>
      material.artifactId === ref.artifactId && material.revisionId === ref.revisionId && material.fragmentIds.includes(ref.fragmentId),
    ));
  }
  if (workflow?.kind === "manuscript_draft") {
    const config = workflow.config as { selectedSources: { artifactId: string; revisionId: string; fragmentId: string; digest: string; permissionVersion: number }[] };
    const selectedByRevision = new Map<string, { ref: typeof config.selectedSources[number]; fragments: Set<string> }[]>();
    for (const ref of config.selectedSources) {
      const key = `${ref.artifactId}:${ref.revisionId}`;
      const group = selectedByRevision.get(key) ?? [];
      group.push({ ref, fragments: new Set([ref.fragmentId]) });
      selectedByRevision.set(key, group);
    }
    const expected = [...selectedByRevision.entries()];
    if (materials.length !== expected.length) return false;
    for (const [key, refs] of expected) {
      const [artifactId, revisionId] = key.split(":");
      const material = materials.find((entry) => entry.artifactId === artifactId && entry.revisionId === revisionId);
      const fragmentIds = [...new Set(refs.map((entry) => entry.ref.fragmentId))].sort(), firstRef = refs[0]?.ref;
      if (!material || !firstRef || !material.outbound || material.contentHash !== firstRef.digest || material.permissionVersion !== firstRef.permissionVersion || kernelHash([...material.fragmentIds].sort()) !== kernelHash(fragmentIds)) return false;
      if (refs.some(({ ref }) => ref.digest !== material.contentHash || ref.permissionVersion !== material.permissionVersion)) return false;
    }
    return collaboration === undefined || collaboration.mode === "single";
  }
  if (workflow?.kind === "opinion_decompose") {
    const config = workflow.config as { manuscript: { artifactId: string; revisionId: string }; comments: { sourceKey?: string; docxOrigin?: { kind?: string; snapshotCandidateId?: string; snapshotId?: string } }[] };
    const manuscriptScoped = materials.some((material) => material.artifactId === config.manuscript.artifactId && material.revisionId === config.manuscript.revisionId);
    return manuscriptScoped && config.comments.every((comment) => {
      if (comment.docxOrigin !== undefined) return comment.sourceKey === undefined && comment.docxOrigin.kind === "docx_comment" && Boolean(comment.docxOrigin.snapshotCandidateId && comment.docxOrigin.snapshotId);
      if (typeof comment.sourceKey !== "string") return false;
      const [artifactId, revisionId, fragmentId] = comment.sourceKey.split(":");
      return materials.some((material) => material.artifactId === artifactId && material.revisionId === revisionId && fragmentId !== undefined && material.fragmentIds.includes(fragmentId));
    });
  }
  if (workflow?.kind === "opinion_reply") {
    const config = workflow.config as { evidenceRefs: { artifactId: string; revisionId: string; fragmentId: string }[]; materialRefs?: { artifactId: string; revisionId: string; fragmentId: string }[] };
    return [...config.evidenceRefs, ...(config.materialRefs ?? [])].every((ref) => materials.some((material) => material.artifactId === ref.artifactId && material.revisionId === ref.revisionId && material.fragmentIds.includes(ref.fragmentId)));
  }
  if (workflow?.kind !== "claim_check") return true;
  // Claims are embedded in the initial prompt, so retaining the workflow also
  // requires retaining every body fragment and its material permission record.
  return (workflow.config.mappings as ClaimMapping[]).every((mapping) => {
    const [artifactId, revisionId, fragmentId] = mapping.sourceKey.split(":");
    return materials.some((material) =>
      material.artifactId === artifactId &&
      material.revisionId === revisionId &&
      fragmentId !== undefined && material.fragmentIds.includes(fragmentId),
    );
  });
}
/** Subset is structural; an agent's assertion of approval has no bearing on it. */
export function isAgentScopeSubset(
  child: AgentScope,
  parent: AgentScope,
): boolean {
  const childContext=child.context,parentContext=parent.context;
  return (
    (!childContext || (parentContext !== undefined &&
      (childContext.retention === "candidates_only" || parentContext.retention === "memory_proposals") &&
      (childContext.compression === "deterministic" || parentContext.compression === "model_summary") &&
      childContext.maxBytes <= parentContext.maxBytes &&
      (["memories", "constraints"] as const).every(key => childContext[key].every(c => parentContext[key].some(p => p.id === c.id && (!("kind" in c) || ("kind" in p && c.kind === p.kind)) && p.version === c.version && p.contentHash === c.contentHash && (!c.outbound || p.outbound)))))) &&
    workflowWithinMaterialScope(child.workflow, child.materials, child.collaboration) &&
    workflowWithinMaterialScope(parent.workflow, parent.materials, parent.collaboration) &&
    kernelHash(child.workflow ?? null) ===
      kernelHash(parent.workflow ?? null) &&
    (!child.collaboration ||
      (parent.collaboration !== undefined &&
        child.collaboration.participants <= parent.collaboration.participants &&
        child.collaboration.mode === parent.collaboration.mode)) &&
    // Execution destination, credential generation and limits are one exact
    // authorization binding; even a lower limit requires fresh approval.
    kernelHash(child.host ?? null) === kernelHash(parent.host ?? null) &&
    (child.managedPi ? Boolean(parent.managedPi && child.managedPi.maxTokens <= parent.managedPi.maxTokens && child.managedPi.maxDurationMs <= parent.managedPi.maxDurationMs) : !parent.managedPi) &&
    kernelHash(child.provider) === kernelHash(parent.provider) &&
    kernelHash(child.toolLimits) === kernelHash(parent.toolLimits) &&
    child.candidateRootHandle === parent.candidateRootHandle &&
    kernelHash(child.reproductionOrigin ?? null) === kernelHash(parent.reproductionOrigin ?? null) &&
    kernelHash(child.designOrigin ?? null) === kernelHash(parent.designOrigin ?? null) &&
    Date.parse(child.validUntil) <= Date.parse(parent.validUntil) &&
    child.tools.every((t) => parent.tools.includes(t)) &&
    (Object.keys(parent.budget) as (keyof AgentBudget)[]).every(
      (k) => child.budget[k] <= parent.budget[k],
    ) &&
    child.materials.every((m) =>
      parent.materials.some(
        (p) =>
          p.artifactId === m.artifactId &&
          p.revisionId === m.revisionId &&
          p.contentHash === m.contentHash &&
          p.permissionVersion === m.permissionVersion &&
          (!m.outbound || p.outbound) &&
          m.fragmentIds.every((f) => p.fragmentIds.includes(f)) &&
          (!p.selectedRanges || !m.fragmentIds.length || Boolean(m.selectedRanges?.every((range) =>
            p.selectedRanges?.some((parentRange) => parentRange.fragmentId === range.fragmentId && parentRange.start <= range.start && parentRange.end >= range.end)))),
      ),
    )
  );
}
export function parseTaskGrant(input: unknown): TaskGrant {
  const v = kernelRecord(input, [
    "schemaVersion",
    "id",
    "projectId",
    "runId",
    "revision",
    "goalRevision",
    "authorizationMode",
    "scope",
    "revocationEpoch",
    "approvedBy",
    "approvalReceiptRef",
    "rootApprovalReceipt",
    "createdAt",
    "derivedFromGrantRevision",
    "directionReceiptRef",
    "scopeDelta",
    "outboundRequestHash",
  ]);
  if (v.schemaVersion !== AGENT_SCHEMA) agentFail("unsupported_schema");
  if (v.authorizationMode !== "delegated_task") agentFail("permission_denied");
  for (const k of [
    "id",
    "projectId",
    "runId",
    "approvedBy",
    "approvalReceiptRef",
    "rootApprovalReceipt",
  ])
    agentId(v[k]);
  for (const k of ["revision", "goalRevision", "revocationEpoch"])
    agentInt(v[k]);
  parseAgentScope(v.scope);
  kernelTime(v.createdAt);
  if (v.derivedFromGrantRevision !== null) agentInt(v.derivedFromGrantRevision);
  if (v.directionReceiptRef !== null) agentId(v.directionReceiptRef);
  if (v.scopeDelta !== null) kernelSha(v.scopeDelta);
  if (v.outboundRequestHash !== undefined) kernelSha(v.outboundRequestHash);
  if ((v.scope as AgentScope).host?.execution?.boundary === "windows_lpac_brokered_v1" && !(v.scope as AgentScope).managedPi && v.outboundRequestHash === undefined)
    agentFail("host_outbound_preview_required");
  if ((v.scope as AgentScope).managedPi && v.outboundRequestHash !== undefined) agentFail("permission_denied");
  return v as unknown as TaskGrant;
}
export function parseAgentRun(input: unknown): AgentRun {
  const v = kernelRecord(input, [
    "schemaVersion",
    "id",
    "projectId",
    "requestId",
    "inputHash",
    "projectSessionId",
    "goal",
    "goalRevision",
    "revision",
    "runEpoch",
    "grantRevision",
    "revocationEpoch",
    "mode",
    "status",
    "scope",
    "activeCoordinatorId",
    "leaseUntil",
    "createdAt",
    "updatedAt",
    "checkpointRef",
    "lastError",
    "forgotten",
  ]);
  if (v.schemaVersion !== AGENT_SCHEMA) agentFail("unsupported_schema");
  for (const k of ["id", "projectId", "requestId", "projectSessionId"])
    agentId(v[k]);
  for (const k of [
    "goalRevision",
    "revision",
    "runEpoch",
    "grantRevision",
    "revocationEpoch",
    "leaseUntil",
  ])
    agentInt(v[k], Number.MAX_SAFE_INTEGER);
  kernelSha(v.inputHash);
  kernelText(v.goal, 8192);
  kernelTime(v.createdAt);
  kernelTime(v.updatedAt);
  parseAgentScope(v.scope);
  if (
    v.mode !== "delegated_task" ||
    !AGENT_RUN_STATES.includes(v.status as AgentRunStatus) ||
    typeof v.forgotten !== "boolean"
  )
    agentFail("invalid_record");
  for (const k of ["activeCoordinatorId", "checkpointRef", "lastError"])
    if (v[k] !== null) agentId(v[k]);
  return v as unknown as AgentRun;
}
