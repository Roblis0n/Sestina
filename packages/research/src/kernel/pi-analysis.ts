import { kernelRecord, kernelText, kernelSha, kernelHash } from "./records.js";
import { agentFail, agentId, agentInt } from "./agent.js";
import { parseWorkflowInput } from "./workflows.js";
import { approvedAnalysisCode, parseAnalysisMethod, type AnalysisMethod } from "./analysis-workflow.js";

export const ANALYSIS_AGENT_TOOLS = ["propose_analysis", "execute_analysis", "read_analysis"] as const;
export const PI_ANALYSIS_LIMITS = Object.freeze({ jobs: 8, artifacts: 64, executionMs: 40000 });
export const TEAM_ANALYSIS_ARTIFACT_NAMES = Object.freeze([
  "analysis.py",
  "analysis.ipynb",
  "execution-manifest.json",
  "reproduction.json",
  "statistics.json",
  "result.json",
  "result.csv",
  "result.txt",
] as const);
export type TeamAnalysisArtifactName = (typeof TEAM_ANALYSIS_ARTIFACT_NAMES)[number];

export interface AnalysisArtifactRef {
  schemaVersion: "1.0.0";
  projectId: string;
  runId: string;
  goalRevision: number;
  planId: string;
  planDigest: string;
  ownerTaskId: string;
  ownerAgentId: string;
  approvalMessageId: string;
  attemptId: string;
  executionIdentity: string;
  candidateId: string;
  artifactName: TeamAnalysisArtifactName;
  digest: string;
  bytes: number;
}

export function parseAnalysisArtifactRef(input: unknown): AnalysisArtifactRef {
  const ref = kernelRecord(input, [
    "schemaVersion", "projectId", "runId", "goalRevision", "planId", "planDigest",
    "ownerTaskId", "ownerAgentId", "approvalMessageId", "attemptId", "executionIdentity",
    "candidateId", "artifactName", "digest", "bytes",
  ]);
  if (ref.schemaVersion !== "1.0.0") agentFail("unsupported_schema");
  for (const key of ["projectId", "runId", "planId", "ownerTaskId", "ownerAgentId", "approvalMessageId", "attemptId", "candidateId"])
    agentId(ref[key]);
  for (const key of ["planDigest", "executionIdentity", "digest"]) kernelSha(ref[key]);
  agentInt(ref.goalRevision);
  agentInt(ref.bytes, 2_097_152);
  if (!TEAM_ANALYSIS_ARTIFACT_NAMES.includes(ref.artifactName as TeamAnalysisArtifactName))
    agentFail("permission_denied");
  return ref as unknown as AnalysisArtifactRef;
}

export function parseAnalysisArtifactReference(input: unknown): { planId: string; artifactName: TeamAnalysisArtifactName } {
  const reference = kernelRecord(input, ["planId", "artifactName"]);
  agentId(reference.planId);
  if (!TEAM_ANALYSIS_ARTIFACT_NAMES.includes(reference.artifactName as TeamAnalysisArtifactName))
    agentFail("permission_denied");
  return reference as { planId: string; artifactName: TeamAnalysisArtifactName };
}

export interface PiAnalysisRequest {
  artifactId: string;
  revisionId: string;
  format: "json" | "csv";
  method: AnalysisMethod;
  dataDictionary: Record<string, string>;
  code?: string;
  notebook?: string;
  expectedArtifacts: string[];
}
export function parsePiAnalysisRequest(input: unknown): PiAnalysisRequest {
  const v = kernelRecord(input, ["artifactId", "revisionId", "format", "method", "dataDictionary", "code", "notebook", "expectedArtifacts"]);
  agentId(v.artifactId); agentId(v.revisionId);
  if ((v.code === undefined) === (v.notebook === undefined)) agentFail("invalid_record");
  const source = v.code ?? v.notebook;
  kernelText(source, 32768);
  // Reuse the closed execution, notebook and output-slot contract.
  parseWorkflowInput({ schemaVersion: "1.0.0", kind: "analysis", revision: 1, config: {
    sourceKey: `${v.artifactId}:${v.revisionId}:fragment-1`, format: v.format, method: v.method,
    backend: "isolated_python", dataDictionary: v.dataDictionary,
    execution: { kind: v.code === undefined ? "notebook" : "python", source,
      digest: bytesHash(source), expectedArtifacts: v.expectedArtifacts },
  } });
  return { ...v, method: parseAnalysisMethod(v.method) } as unknown as PiAnalysisRequest;
}
import { createHash } from "node:crypto";
const bytesHash = (text: string) => createHash("sha256").update(text).digest("hex");
export interface PiAnalysisPlan {
  schemaVersion: "1.0.0";
  planId: string;
  binding: { projectId: string; runId: string; taskId: string; agentId: string; goalRevision: number; grantRevision: number; revocationEpoch: number; scopeHash: string };
  request: PiAnalysisRequest;
  input: { digest: string; originalDigest: string; snapshotDigest: string; parser: string; permissionVersion: number; outbound: boolean };
  code: string;
  codeDigest: string;
  backend: string;
  environment: Record<string, string>;
  resources: Record<string, number | string>;
  profileDigest: string;
  permissions: { read: "approved_input_snapshot"; write: "fixed_output_slots"; network: false; subprocesses: false };
}
export function piAnalysisCode(request: PiAnalysisRequest) {
  const source = request.code ?? request.notebook ?? agentFail("invalid_record");
  return approvedAnalysisCode(request.method, { kind: request.code === undefined ? "notebook" : "python", source, digest: bytesHash(source) });
}
export function parsePiAnalysisPlan(input: unknown): PiAnalysisPlan {
  const p = kernelRecord(input, ["schemaVersion", "planId", "binding", "request", "input", "code", "codeDigest", "backend", "environment", "resources", "profileDigest", "permissions"]);
  if (p.schemaVersion !== "1.0.0") agentFail("unsupported_schema");
  agentId(p.planId);
  const binding = kernelRecord(p.binding, ["projectId", "runId", "taskId", "agentId", "goalRevision", "grantRevision", "revocationEpoch", "scopeHash"]);
  for (const key of ["projectId", "runId", "taskId", "agentId"]) agentId(binding[key]);
  for (const key of ["goalRevision", "grantRevision", "revocationEpoch"]) if (!Number.isSafeInteger(binding[key]) || Number(binding[key]) < 0) agentFail("invalid_record");
  kernelSha(binding.scopeHash);
  const request = parsePiAnalysisRequest(p.request);
  kernelSha(p.codeDigest); kernelSha(p.profileDigest);
  if (p.code !== piAnalysisCode(request) || bytesHash(p.code) !== p.codeDigest) agentFail("source_changed");
  const source = kernelRecord(p.input, ["digest", "originalDigest", "snapshotDigest", "parser", "permissionVersion", "outbound"]);
  for (const key of ["digest", "originalDigest", "snapshotDigest"]) kernelSha(source[key]);
  kernelText(source.parser, 256);
  if (!Number.isSafeInteger(source.permissionVersion) || typeof source.outbound !== "boolean") agentFail("invalid_record");
  if (!["sestina-windows-lpac/1.0.0", "sestina-linux-single-process/1.0.0"].includes(String(p.backend))) agentFail("invalid_record");
  const permissions = kernelRecord(p.permissions, ["read", "write", "network", "subprocesses"]);
  if (permissions.read !== "approved_input_snapshot" || permissions.write !== "fixed_output_slots" || permissions.network !== false || permissions.subprocesses !== false) agentFail("permission_denied");
  const identity = Object.fromEntries(Object.entries(p).filter(([key]) => key !== "planId"));
  if (p.planId !== `analysis_${kernelHash(identity)}`) agentFail("source_changed");
  return p as unknown as PiAnalysisPlan;
}
