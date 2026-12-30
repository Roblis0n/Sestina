import { agentFail, kernelHash } from "@sestina/core";
import { hostProfile, type HostProduct } from "./protocol.js";

export function createHostLaunchPlan(
  product: HostProduct,
  version: string,
  root: string,
) {
  if (hostProfile(product, version).capabilities.start.support !== "supported")
    agentFail("host_version_unsupported");
  let args: string[];
  let executionBoundary: "no_tools" | "unverified" = "unverified";
  if (product === "codex-cli") args = ["app-server", "--listen", "stdio://"];
  else if (product === "pi-cli") {
    args = [
      "--mode",
      "rpc",
      "--no-session",
      "--no-tools",
      "--no-extensions",
      "--no-skills",
      "--no-prompt-templates",
      "--no-themes",
      "--session-dir",
      `${root}/sessions`,
    ];
    if (version === "0.99.1" || version === "1.12.0") {
      args.push("--no-context-files", "--no-approve", "--offline");
      executionBoundary = "no_tools";
    }
  } else if (product === "antigravity")
    args = [
      "--input-format",
      "stream-json",
      "--output-format",
      "stream-json",
      "--sandbox",
    ];
  else if (product === "claude-code-cli") {
    args = [
      "-p",
      "--input-format",
      "stream-json",
      "--output-format",
      "stream-json",
      "--verbose",
      "--include-partial-messages",
      "--tools",
      "",
      "--disallowedTools",
      "*",
      "--strict-mcp-config",
      "--mcp-config",
      '{"mcpServers":{}}',
      "--setting-sources=",
      "--disable-slash-commands",
      "--permission-mode",
      "dontAsk",
      "--permission-prompts",
      "none",
      "--no-session-persistence",
    ];
    // Machine-managed policies may still run hooks outside the tool allow/deny gate.
    executionBoundary = "unverified";
  } else if (product === "grok-build")
    args = ["--no-auto-update", "agent", "stdio"];
  else return agentFail("host_capability_missing");
  return {
    product,
    version,
    args,
    mode: "supervised_host" as const,
    executionBoundary,
    // HOME isolation is not network or OS isolation, including for tool-free modes.
    networkEgress: "host_managed_unknown" as const,
    retention: "host_managed_unknown" as const,
    resume: "unavailable_no_persistent_session" as const,
    configDigest: kernelHash({
      schemaVersion: "1.0.0",
      product,
      version,
      args: args.map((a) => a.replace(root, "<owned-workspace>")),
      environment: "isolated-no-inherited-credentials-v2",
      platform: process.platform,
    }),
  };
}
