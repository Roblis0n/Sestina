import {
  agentFail,
  kernelHash,
  kernelRecord,
  kernelText,
  parseAgentHostExecution,
  type AgentHostExecution,
} from "@sestina/core";
import { assertProviderEndpoint } from "../../provider-transport.js";
import type { HostInstallation } from "./connection.js";
import type { HostRunIdentity } from "./runtime-adapter.js";

/** Nonsecret, inspectable grant data. The secret itself never enters this object. */
export type HostExecutionMetadata = AgentHostExecution;
export interface HostExecutionConfiguration {
  configurationId: string;
  requestedModel: string | null;
  network: HostExecutionMetadata["network"];
  authentication: HostExecutionMetadata["authentication"];
  /** Exact, explicitly selected immutable installation assets, never a HOME/project root. */
  runtimeReadPaths: string[];
}
export interface HostCredentialLease {
  value: string;
  signal: AbortSignal;
  release(): void | Promise<void>;
}
/** Trusted native integration only. Describing a selection must never obtain a secret. */
export interface HostExecutionConfigurationProvider {
  describe(
    installation: Readonly<HostInstallation>,
  ): Promise<HostExecutionConfiguration | undefined>;
  assertCurrent(
    installation: Readonly<HostInstallation>,
    configuration: Readonly<HostExecutionConfiguration>,
  ): void;
  signalFor?(
    installation: Readonly<HostInstallation>,
    configuration: Readonly<HostExecutionConfiguration>,
  ): AbortSignal;
  acquire(
    authentication: NonNullable<HostExecutionMetadata["authentication"]>,
    expectedHostIdentity: Readonly<HostRunIdentity>,
  ): Promise<HostCredentialLease>;
}
const credentialVariables = new Set([
  "OPENAI_API_KEY",
  "ANTHROPIC_API_KEY",
  "XAI_API_KEY",
  "GEMINI_API_KEY",
]);
export function validateHostExecutionConfiguration(
  input: HostExecutionConfiguration,
): HostExecutionConfiguration {
  const value = kernelRecord(input, [
    "configurationId",
    "requestedModel",
    "network",
    "authentication",
    "runtimeReadPaths",
  ]);
  if (
    typeof value.configurationId !== "string" ||
    !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(value.configurationId)
  )
    agentFail("configuration_changed");
  if (value.network !== null) {
    const network = kernelRecord(value.network, [
      "origin",
      "maxConnections",
      "maxBytes",
      "maxDurationMs",
    ]);
    kernelText(network.origin, 2048);
    const local = /^http:\/\/127\.0\.0\.1:\d+$/.test(network.origin);
    const { url } = assertProviderEndpoint(network.origin, local ? "local" : "external");
    if (url.origin !== network.origin || url.pathname !== "/")
      agentFail("host_egress_rejected");
    for (const [key, max] of [
      ["maxConnections", 8],
      ["maxBytes", 16_777_216],
      ["maxDurationMs", 300_000],
    ] as const)
      if (
        !Number.isSafeInteger(network[key]) ||
        Number(network[key]) < 1 ||
        Number(network[key]) > max
      )
        agentFail("host_egress_rejected");
  }
  if (value.authentication !== null) {
    const auth = kernelRecord(value.authentication, [
      "kind",
      "variable",
      "credentialId",
      "generation",
    ]);
    kernelText(auth.credentialId, 128);
    if (
      !value.network ||
      !["environment", "broker"].includes(String(auth.kind)) ||
      !credentialVariables.has(String(auth.variable)) ||
      !Number.isSafeInteger(auth.generation) ||
      Number(auth.generation) < 1
    )
      agentFail("credential_binding_mismatch");
  }
  if (
    !Array.isArray(value.runtimeReadPaths) ||
    value.runtimeReadPaths.length > 16 ||
    value.runtimeReadPaths.some((p) => typeof p !== "string" || p.length > 4096)
  )
    agentFail("host_runtime_paths_rejected");
  parseAgentHostExecution({
    schemaVersion: input.authentication?.kind === "broker" ? "2.0.0" : "1.0.0",
    boundary: input.authentication?.kind === "broker" ? "windows_lpac_brokered_v1" : "linux_brokered_v1",
    configurationId: input.configurationId,
    runtimeDigest: "0".repeat(64),
    requestedModel: input.requestedModel,
    network: input.network,
    authentication: input.authentication,
  });
  return structuredClone(input);
}
export async function describeHostExecution(
  installation: HostInstallation,
  provider?: HostExecutionConfigurationProvider,
): Promise<HostExecutionConfiguration> {
  const described = await provider?.describe(
    Object.freeze({ ...installation, args: [...installation.args] }),
  );
  if (provider && !described) agentFail("host_configuration_unavailable");
  return validateHostExecutionConfiguration(
    described ?? {
      configurationId: "offline_unconfigured",
      requestedModel: null,
      network: null,
      authentication: null,
      runtimeReadPaths: [],
    },
  );
}
export function hostExecutionConfigurationEqual(
  a: HostExecutionConfiguration,
  b: HostExecutionConfiguration,
) {
  return kernelHash(a) === kernelHash(b);
}
