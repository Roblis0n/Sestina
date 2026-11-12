import { decodeLocalJson } from "./kernel-dto.js";
import { decodeWorkflowInput, type WorkflowInputDto } from "./workflow-dto.js";
export interface AgentBudgetDto {
  requests: number;
  tools: number;
  outputTokens: number;
  candidateBytes: number;
  concurrency: number;
}
export interface AgentHostExecutionDto {
  schemaVersion: "1.0.0" | "2.0.0";
  boundary: "linux_brokered_v1" | "windows_lpac_brokered_v1";
  configurationId: string;
  requestedModel: string | null;
  runtimeDigest: string;
  network: null | {
    origin: string;
    maxConnections: number;
    maxBytes: number;
    maxDurationMs: number;
  };
  authentication: null | {
    kind: "environment" | "broker";
    variable: "OPENAI_API_KEY" | "ANTHROPIC_API_KEY" | "XAI_API_KEY" | "GEMINI_API_KEY";
    credentialId: string;
    generation: number;
  };
}
export interface AgentHostSelectionDto {
  schemaVersion: "1.0.0";
  product: "codex-cli" | "antigravity" | "pi-cli" | "claude-code-cli" | "grok-build";
  version: string;
  mode: "supervised_host";
  executableDigest: string;
  configDigest: string;
  credentialScope: "isolated_host_owned" | "sestina_parent_lease";
  retention: "host_managed_unknown";
  execution?: AgentHostExecutionDto;
}
export interface AgentScopeDto {
  managedPi?: { schemaVersion: "1.0.0"; maxTokens: number; maxDurationMs: number };
  host?: AgentHostSelectionDto;
  workflow?: WorkflowInputDto;
  collaboration?: {
    schemaVersion: "1.0.0";
    mode: "single" | "parallel" | "independent" | "open";
    participants: number;
    depth: 1;
  };
  toolLimits: {
    version: string;
    readChunkCharacters: number;
    sourceRefs: number;
    candidateTextCharacters: number;
    candidateNamePattern: string;
  };
  materials: {
    artifactId: string;
    revisionId: string;
    fragmentIds: string[];
    selectedRanges?: { fragmentId: string; start: number; end: number }[];
    contentHash: string;
    permissionVersion: number;
    outbound: boolean;
  }[];
  tools: string[];
  provider: {
    endpoint: string;
    model: string;
    maxOutputTokens: number;
    configGeneration: number;
    credentialBinding: string;
    locality: string;
    timeoutMs: number;
  };
  candidateRootHandle: string;
  budget: AgentBudgetDto;
  validUntil: string;
}
export interface AgentRunDto {
  id: string;
  projectId: string;
  goal: string;
  goalRevision: number;
  revision: number;
  grantRevision: number;
  status: string;
  scope: AgentScopeDto;
  lastError: string | null;
  forgotten: boolean;
}
export interface AgentDetailDto {
  tasks?: AgentDetailDto["records"];
  highlights?: AgentDetailDto["records"];
  olderBefore: number | null;
  run: AgentRunDto;
  grant: unknown;
  records: {
    id: string;
    taskId?: string;
    agentId?: string;
    kind: string;
    goalRevision: number;
    payload: Record<string, unknown>;
  }[];
  budget: {
    analysis?: { jobs: number; jobLimit: number; artifacts: number; artifactLimit: number; elapsedMsKnown: number; unknownJobs: number; reservedExecutionMs: number; executionMsLimit: number };
    requests: number;
    tools: number;
    candidateBytes: number;
    knownTokens: number;
    networkBytes?: number;
    usageUnknown: boolean;
    unknownRequests: number;
    cost: string;
  };
}
const record = (v: unknown) => {
  if (!v || typeof v !== "object" || Array.isArray(v))
    throw Error("invalid_payload");
  return v as Record<string, unknown>;
};
const exactRecord = (input: unknown, keys: string[]) => {
  const value = record(input);
  if (Object.keys(value).some(key => !keys.includes(key))) throw Error("invalid_payload");
  return value;
};
const sha256 = (value: unknown) => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
const positiveInteger = (value: unknown, maximum = Number.MAX_SAFE_INTEGER) =>
  Number.isSafeInteger(value) && Number(value) >= 1 && Number(value) <= maximum;
export function decodeAgentHostExecution(input: unknown): AgentHostExecutionDto {
  const execution = exactRecord(input, ["schemaVersion", "boundary", "configurationId", "requestedModel", "runtimeDigest", "network", "authentication"]);
  const windows = execution.boundary === "windows_lpac_brokered_v1";
  if (execution.schemaVersion !== (windows ? "2.0.0" : "1.0.0") || (!windows && execution.boundary !== "linux_brokered_v1") || !sha256(execution.runtimeDigest) ||
    typeof execution.configurationId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(execution.configurationId)) throw Error("invalid_payload");
  if (execution.network === null) {
    if (execution.requestedModel !== null) throw Error("invalid_payload");
  } else if (typeof execution.requestedModel !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/.test(execution.requestedModel) ||
    ["auto", "default", "automatic"].includes(execution.requestedModel.toLowerCase())) throw Error("invalid_payload");
  if (execution.network !== null) {
    const network = exactRecord(execution.network, ["origin", "maxConnections", "maxBytes", "maxDurationMs"]);
    if (typeof network.origin !== "string" || network.origin.length > 2048) throw Error("invalid_payload");
    let origin: URL;
    try { origin = new URL(network.origin); } catch { throw Error("invalid_payload"); }
    const synthetic = windows && origin.protocol === "http:" && origin.hostname === "127.0.0.1" && Boolean(origin.port);
    if ((!synthetic && origin.protocol !== "https:") || origin.origin !== network.origin || origin.username || origin.password || origin.search || origin.hash ||
      !positiveInteger(network.maxConnections, 8) || !positiveInteger(network.maxBytes, 16_777_216) || !positiveInteger(network.maxDurationMs, 300_000)) throw Error("invalid_payload");
  }
  if (execution.authentication !== null) {
    const authentication = exactRecord(execution.authentication, ["kind", "variable", "credentialId", "generation"]);
    if (execution.network === null || authentication.kind !== (windows ? "broker" : "environment") || (windows && authentication.variable !== "OPENAI_API_KEY") ||
      !["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "XAI_API_KEY", "GEMINI_API_KEY"].includes(String(authentication.variable)) ||
      typeof authentication.credentialId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(authentication.credentialId) ||
      !positiveInteger(authentication.generation)) throw Error("invalid_payload");
  }
  return execution as unknown as AgentHostExecutionDto;
}
export function decodeAgentHost(input: unknown): AgentHostSelectionDto {
  const host = exactRecord(input, ["schemaVersion", "product", "version", "mode", "executableDigest", "configDigest", "credentialScope", "retention", "execution"]);
  if (host.schemaVersion !== "1.0.0" || !["codex-cli", "antigravity", "pi-cli", "claude-code-cli", "grok-build"].includes(String(host.product)) ||
    typeof host.version !== "string" || !host.version.trim() || new TextEncoder().encode(host.version).length > 128 || host.version.includes("\u0000") ||
    host.mode !== "supervised_host" || !sha256(host.executableDigest) || !sha256(host.configDigest) ||
    host.retention !== "host_managed_unknown") throw Error("invalid_payload");
  if (host.execution !== undefined) decodeAgentHostExecution(host.execution);
  if (host.credentialScope !== ((host.execution as AgentHostExecutionDto | undefined)?.boundary === "windows_lpac_brokered_v1" ? "sestina_parent_lease" : "isolated_host_owned")) throw Error("invalid_payload");
  return host as unknown as AgentHostSelectionDto;
}
export function decodeAgentRun(input: unknown): AgentRunDto {
  decodeLocalJson(input);
  const v = record(input),
    s = record(v.scope),
    b = record(s.budget);
  if (
    typeof v.id !== "string" ||
    typeof v.goal !== "string" ||
    typeof v.status !== "string" ||
    !Number.isSafeInteger(v.revision) ||
    !Number.isSafeInteger(v.goalRevision) ||
    !Array.isArray(s.materials) ||
    !Array.isArray(s.tools) ||
    typeof record(s.provider).endpoint !== "string" ||
    Object.values(b).some((v) => !Number.isSafeInteger(v))
  )
    throw Error("invalid_payload");
  if (s.workflow !== undefined) decodeWorkflowInput(s.workflow);
  if (s.host !== undefined) decodeAgentHost(s.host);
  if (s.managedPi !== undefined) {
    const m = exactRecord(s.managedPi, ["schemaVersion", "maxTokens", "maxDurationMs"]);
    if (m.schemaVersion !== "1.0.0" || !positiveInteger(m.maxTokens, 10000000) || !positiveInteger(m.maxDurationMs, 300000) ||
      (s.host as AgentHostSelectionDto | undefined)?.execution?.boundary !== "windows_lpac_brokered_v1") throw Error("invalid_payload");
  }
  return v as unknown as AgentRunDto;
}
export function decodeAgentRuns(input: unknown): AgentRunDto[] {
  if (!Array.isArray(input)) throw Error("invalid_payload");
  return input.map(decodeAgentRun);
}
export function decodeAgentDetail(input: unknown): AgentDetailDto {
  decodeLocalJson(input);
  const v = record(input);
  decodeAgentRun(v.run);
  if (!Array.isArray(v.records) || !v.budget) throw Error("invalid_payload");
  return v as unknown as AgentDetailDto;
}
