import { agentFail } from "@sestina/core";
import type { HostExecutionConfiguration } from "./execution-config.js";
import type { HostProduct } from "./protocol.js";

/** Documented per-product recipes, not interchangeable subscription/account stores. */
export function hostAuthenticationRecipe(
  product: HostProduct,
  version: string,
  configuration: HostExecutionConfiguration,
) {
  const args: string[] = [],
    environment: NodeJS.ProcessEnv = {};
  if (!configuration.network)
    return { args, environment, compatibility: "offline" as const };
  const auth = configuration.authentication,
    model = configuration.requestedModel;
  if (!auth || !model) agentFail("host_authentication_required");
  if (auth.kind === "broker") {
    if (product !== "pi-cli" || version !== "1.12.0" || auth.variable !== "OPENAI_API_KEY" || configuration.network.maxConnections !== 1 ||
      !(configuration.network.origin === "https://api.openai.com" || /^http:\/\/127\.0\.0\.1:\d+$/.test(configuration.network.origin)))
      agentFail("host_authentication_recipient_mismatch");
    args.push("--provider", "sestina", "--model", model, "--thinking", "off", "--api-key", "sestina-broker-placeholder");
    return { args, environment, compatibility: "windows_pipe_broker" as const };
  }
  const origins: Record<string, string> = {
    OPENAI_API_KEY: "https://api.openai.com",
    ANTHROPIC_API_KEY: "https://api.anthropic.com",
    XAI_API_KEY: "https://api.x.ai",
    GEMINI_API_KEY: "https://generativelanguage.googleapis.com",
  };
  if (origins[auth.variable] !== configuration.network.origin)
    agentFail("host_authentication_recipient_mismatch");
  if (product === "pi-cli") {
    if (version !== "0.99.1" && version !== "1.12.0") agentFail("host_authentication_unavailable");
    const providers: Record<string, string> = {
      OPENAI_API_KEY: "openai",
      ANTHROPIC_API_KEY: "anthropic",
      XAI_API_KEY: "xai",
      GEMINI_API_KEY: "google",
    };
    args.push(
      "--provider",
      providers[auth.variable] ?? agentFail("host_authentication_unavailable"),
      "--model",
      model,
    );
    environment.PI_OFFLINE = "1";
    environment.PI_SKIP_VERSION_CHECK = "1";
  } else if (product === "codex-cli") {
    if (auth.variable !== "OPENAI_API_KEY")
      agentFail("host_authentication_unavailable");
    // The key is supplied only over the in-memory App Server login request.
    args.push("-c", 'cli_auth_credentials_store="ephemeral"');
  } else if (product === "claude-code-cli") {
    if (auth.variable !== "ANTHROPIC_API_KEY")
      agentFail("host_authentication_unavailable");
    args.push("--model", model);
    environment.ANTHROPIC_BASE_URL = configuration.network.origin;
  } else if (product === "grok-build") {
    if (auth.variable !== "XAI_API_KEY")
      agentFail("host_authentication_unavailable");
    environment.GROK_HOME = "/work/grok";
    environment.GROK_DEFAULT_MODEL = model;
    environment.GROK_XAI_API_BASE_URL = `${configuration.network.origin}/v1`;
    environment.GROK_DISABLE_AUTOUPDATER = "1";
    for (const source of ["CURSOR", "CLAUDE"])
      for (const kind of ["SKILLS", "RULES", "AGENTS", "MCPS", "HOOKS"])
        environment[`GROK_${source}_${kind}_ENABLED`] = "0";
  } else if (product === "antigravity") {
    if (version !== "1.2.11" || auth.variable !== "GEMINI_API_KEY")
      agentFail("host_authentication_unavailable");
    args.push("--model", model);
    environment.AGY_CLI_DISABLE_AUTO_UPDATE = "true";
    return {
      args,
      environment,
      compatibility: "experimental_proxy_unverified" as const,
    };
  } else agentFail("host_proxy_compatibility_unverified");
  return {
    args,
    environment,
    compatibility: "source_documented_runtime_unverified" as const,
  };
}
