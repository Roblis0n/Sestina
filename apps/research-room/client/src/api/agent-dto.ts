import { decodeLocalJson } from "./kernel-dto.js";
import { decodeWorkflowInput, type WorkflowInputDto } from "./workflow-dto.js";
export interface AgentBudgetDto {
  requests: number;
  tools: number;
  outputTokens: number;
  candidateBytes: number;
  concurrency: number;
}
export interface AgentScopeDto {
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
    requests: number;
    tools: number;
    candidateBytes: number;
    knownTokens: number;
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
