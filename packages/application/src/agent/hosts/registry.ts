import { agentFail, kernelRecord, kernelText } from "@sestina/core";
import {
  discoverHostPaths,
  probeHost,
  OwnedHostConnection,
  releaseHostProbe,
} from "./connection.js";
import { hostProfile, type HostProduct } from "./protocol.js";
const products: HostProduct[] = [
  "chatgpt-desktop",
  "codex-app",
  "codex-cli",
  "antigravity",
  "pi-cli",
];
export class HostRegistry {
  private paths: Partial<Record<HostProduct, string>> = {};
  private entries = new Map<HostProduct, ReturnType<typeof hostProfile>>();
  private connections = new Map<HostProduct, OwnedHostConnection>();
  async discover() {
    this.paths = { ...this.paths, ...(await discoverHostPaths()) };
    return this.list();
  }
  list() {
    return products.map((product) => ({
      ...(this.entries.get(product) ?? hostProfile(product, null)),
      installation: this.paths[product] ? "found" : "unknown",
      connected: this.connections.get(product)?.connected ?? false,
      runnable: "context_candidate_handoff",
      executable: this.paths[product] ?? null,
    }));
  }
  async connect(input: unknown) {
    const v = kernelRecord(input, ["product", "executable"]);
    if (!products.includes(v.product as HostProduct))
      agentFail("invalid_record");
    const product = v.product as HostProduct,
      executable = v.executable ?? this.paths[product];
    kernelText(executable, 4096);
    this.disconnect(product);
    const probe = await probeHost(product, executable);
    this.paths[product] = executable;
    this.entries.set(product, probe.profile);
    if (product === "antigravity") {
      await releaseHostProbe(probe.root);
      return this.list();
    }
    const connection = new OwnedHostConnection(probe.installation, probe.root);
    await connection.connect();
    this.connections.set(product, connection);
    // Handshake verifies installation/connection only, not model execution.
    return this.list();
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
