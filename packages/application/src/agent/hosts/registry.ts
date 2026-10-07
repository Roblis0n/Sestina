import {
  agentFail,
  kernelHash,
  kernelRecord,
  kernelText,
  parseAgentHost,
} from "@sestina/core";
import {
  discoverHostPaths,
  probeHost,
  OwnedHostConnection,
  releaseHostProbe,
  type HostInstallation,
} from "./connection.js";
import { hostProfile, type HostProduct } from "./protocol.js";
import {
  installationIdentity,
  ProcessHostRunConnection,
} from "./process-run.js";
import type { HostExecutionConfigurationProvider } from "./execution-config.js";
import type { HostRunIdentity, HostRunPort } from "./runtime-adapter.js";
const products: HostProduct[] = [
  "chatgpt-desktop",
  "codex-app",
  "codex-cli",
  "antigravity",
  "pi-cli",
  "claude-code-cli",
  "grok-build",
];
export class HostRegistry {
  private paths: Partial<Record<HostProduct, string>>;
  private entries = new Map<HostProduct, ReturnType<typeof hostProfile>>();
  private connections = new Map<HostProduct, OwnedHostConnection>();
  private installations = new Map<HostProduct, HostInstallation>();
  private identities = new Map<HostProduct, HostRunIdentity>();
  private failures = new Map<HostProduct, string>();
  constructor(
    private readonly executionConfiguration?: HostExecutionConfigurationProvider,
    bundledPaths: Partial<Record<HostProduct, string>> = {},
  ) {
    this.paths = { ...bundledPaths };
  }
  async discover() {
    this.paths = { ...(await discoverHostPaths()), ...this.paths };
    for (const product of this.installations.keys()) await this.selection(product);
    return this.list();
  }
  list() {
    return products.map((product) => {
      const profile = this.entries.get(product) ?? hostProfile(product, null);
      const execution = this.identities.get(product)?.execution;
      if (execution?.boundary === "windows_lpac_brokered_v1") {
        profile.capabilities.permissions = { support: "supported", evidence: "probed_synthetic", version: "windows_lpac_brokered_v1", testEvidence: "tests/agent-cycle/windows-pi-boundary.test.ts" };
        profile.capabilities.resume.support = "unsupported";
        profile.capabilities.steer.support = "unsupported";
      }
      return {
        ...profile,
        controlledExecution: Boolean(execution),
        credentialOwner: execution?.boundary === "windows_lpac_brokered_v1" ? "sestina_parent_lease" : profile.credentialOwner,
        recipient: execution?.network?.origin ?? profile.recipient,
        installation: this.paths[product] ? "found" : "unknown",
        connected: this.connections.get(product)?.connected ?? false,
        connectionState: this.connections.get(product)?.connected
          ? "handshake_verified"
          : this.installations.has(product)
            ? "probe_only"
            : "unknown",
        runnable:
          execution && (execution.boundary !== "windows_lpac_brokered_v1" || (execution.network && execution.authentication))
            ? "supervised_host"
            : "context_candidate_handoff",
        executionBoundary: execution?.boundary ?? "unverified",
        executionState: this.failures.get(product) ?? (!this.paths[product] ? "runtime_missing" : !execution ? "isolation_unavailable" :
          !execution.network || !execution.authentication ? "authentication_unconfigured" : "ready"),
        limitations: [
          "account_dependent_model_calls_not_run",
          execution?.boundary === "windows_lpac_brokered_v1" ? "approved_prompt_exact_pipe_broker" : "host_retention_and_encrypted_request_contents_unknown",
          ...(!execution?.network ? ["no_model_egress_configured"] : []),
          ...(!execution
            ? ["host_execution_boundary_unverified"]
            : []),
        ],
        executable: this.paths[product] ?? null,
      };
    });
  }
  async connect(input: unknown) {
    const v = kernelRecord(input, ["product", "executable"]);
    if (!products.includes(v.product as HostProduct))
      agentFail("invalid_record");
    const product = v.product as HostProduct,
      executable = v.executable ?? this.paths[product];
    kernelText(executable, 4096);
    this.disconnect(product);
    this.paths[product] = executable;
    this.identities.delete(product); this.installations.delete(product); this.entries.delete(product);
    const probe = await probeHost(product, executable).catch((error: unknown) => {
      this.failures.set(product, error instanceof Error && error.message.includes("boundary") ? "isolation_unavailable" : "probe_failed");
      throw error;
    });
    this.failures.delete(product);
    this.entries.set(product, probe.profile);
    this.installations.set(product, probe.installation);
    // Metadata is probed in the same no-network/no-secret confinement; no model startup.
    await releaseHostProbe(probe.root);
    this.identities.set(
      product,
      await installationIdentity(
        probe.installation,
        this.executionConfiguration,
      ),
    );
    return this.list();
  }
  async selection(product: HostProduct): Promise<HostRunIdentity> {
    if (
      !products.includes(product) ||
      ["chatgpt-desktop", "codex-app"].includes(product)
    )
      agentFail("host_capability_missing");
    let installation = this.installations.get(product);
    if (!installation) {
      const executable = this.paths[product];
      if (!executable) agentFail("host_not_connected");
      const probe = await probeHost(product, executable);
      installation = probe.installation;
      this.installations.set(product, installation);
      this.entries.set(product, probe.profile);
      await releaseHostProbe(probe.root);
    }
    const identity = await installationIdentity(
      installation,
      this.executionConfiguration,
    );
    this.identities.set(product, identity);
    return identity;
  }
  async executionTarget(product: HostProduct) {
    const hostIdentity = await this.selection(product);
    const installation = this.installations.get(product);
    if (!installation) agentFail("host_not_connected");
    return { installation: structuredClone(installation), hostIdentity };
  }
  async assertSelection(expected: HostRunIdentity): Promise<void> {
    parseAgentHost(expected);
    if (
      kernelHash(await this.selection(expected.product)) !==
      kernelHash(expected)
    )
      agentFail("configuration_changed");
  }
  async createRunConnection(expected: HostRunIdentity): Promise<HostRunPort> {
    await this.assertSelection(expected);
    const installation = this.installations.get(expected.product);
    if (!installation) agentFail("host_not_connected");
    return new ProcessHostRunConnection(
      installation,
      expected,
      this.executionConfiguration,
    );
  }
  disconnect(product: HostProduct) {
    const result = this.connections.get(product)?.disconnect();
    this.connections.delete(product);
    return result ?? { type: "unknown", code: "host_not_connected" };
  }
  close() {
    for (const product of this.connections.keys()) this.disconnect(product);
  }
}
