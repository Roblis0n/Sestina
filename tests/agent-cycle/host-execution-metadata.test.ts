import { describe, expect, it } from "vitest";
import { createRequire } from "node:module";
import {
  AGENT_DEFAULT_BUDGET,
  AGENT_TOOL_LIMITS,
  isAgentScopeSubset,
  parseAgentHost,
  parseAgentScope,
  parseTaskGrant,
} from "@sestina/research";
import { decodeAgentRun } from "../../apps/research-room/client/src/api/agent-dto.js";
import { confirmationCopy } from "../../apps/desktop/src/native-copy.js";
import { AgentHostScopeDisclosure } from "../../apps/research-room/client/src/components/product/AgentTaskPanel.js";

const appRequire = createRequire(new URL("../../apps/research-room/package.json", import.meta.url));
const { createElement } = appRequire("react") as {
  createElement: (component: typeof AgentHostScopeDisclosure, props: Parameters<typeof AgentHostScopeDisclosure>[0]) => unknown;
};
const { renderToStaticMarkup } = appRequire("react-dom/server") as {
  renderToStaticMarkup: (element: unknown) => string;
};

const legacyHost = {
  schemaVersion: "1.0.0",
  product: "pi-cli",
  version: "0.99.1",
  mode: "supervised_host",
  executableDigest: "a".repeat(64),
  configDigest: "b".repeat(64),
  credentialScope: "isolated_host_owned",
  retention: "host_managed_unknown",
};
const execution = {
  schemaVersion: "1.0.0",
  boundary: "linux_brokered_v1",
  configurationId: "synthetic-configuration-1",
  requestedModel: "synthetic-model-v1",
  runtimeDigest: "c".repeat(64),
  network: {
    origin: "https://provider.example.test",
    maxConnections: 2,
    maxBytes: 1_048_576,
    maxDurationMs: 60_000,
  },
  authentication: {
    kind: "environment",
    variable: "OPENAI_API_KEY",
    credentialId: "synthetic-credential-1",
    generation: 3,
  },
};
const scope = (host: unknown = legacyHost) => ({
  host,
  materials: [],
  tools: ["read_source", "save_candidate", "submit_opinion"],
  provider: {
    endpoint: "http://127.0.0.1:1/v1/chat/completions",
    model: "external-host",
    configGeneration: 1,
    credentialBinding: "none",
    locality: "external",
    maxOutputTokens: 4096,
    timeoutMs: 30000,
  },
  toolLimits: AGENT_TOOL_LIMITS,
  candidateRootHandle: "managed-candidates",
  budget: { ...AGENT_DEFAULT_BUDGET },
  validUntil: "2030-01-01T00:00:00.000Z",
});
const projectedRun = (host: unknown) => ({
  id: "synthetic-run",
  projectId: "synthetic-project",
  goal: "Inspect synthetic source",
  goalRevision: 1,
  revision: 1,
  grantRevision: 1,
  status: "draft",
  scope: scope(host),
  lastError: null,
  forgotten: false,
});
const expectRejected = (value: unknown) => {
  const host = { ...legacyHost, execution: value };
  expect(() => parseAgentHost(host)).toThrow();
  expect(() => decodeAgentRun(projectedRun(host))).toThrow();
};

describe("nonsecret Host execution grant metadata", () => {
  it("accepts explicit network/auth identity and the offline boundary without changing schema 1", () => {
    for (const selected of [execution, { ...execution, requestedModel: null, network: null, authentication: null }]) {
      const host = { ...legacyHost, execution: selected };
      expect(parseAgentHost(host)).toEqual(host);
      expect(decodeAgentRun(projectedRun(host)).scope.host).toEqual(host);
    }
    expect(parseAgentHost(legacyHost)).not.toHaveProperty("execution");
    expect(decodeAgentRun(projectedRun(legacyHost)).scope.host).not.toHaveProperty("execution");
  });

  it("does not upgrade an old persisted Grant or treat new execution metadata as narrowing", () => {
    const previous = parseTaskGrant({
      schemaVersion: "1.0.0", id: "grant-1", projectId: "project-1", runId: "run-1",
      revision: 1, goalRevision: 1, authorizationMode: "delegated_task", scope: scope(),
      revocationEpoch: 0, approvedBy: "synthetic-user", approvalReceiptRef: "receipt-1",
      rootApprovalReceipt: "receipt-1", createdAt: "2026-10-01T00:00:00.000Z",
      derivedFromGrantRevision: null, directionReceiptRef: null, scopeDelta: null,
    });
    expect(previous.scope.host).not.toHaveProperty("execution");
    for (const added of [execution, { ...execution, requestedModel: null, network: null, authentication: null }]) {
      const next = parseAgentScope(scope({ ...legacyHost, execution: added }));
      expect(isAgentScopeSubset(next, previous.scope)).toBe(false);
      expect(isAgentScopeSubset(previous.scope, next)).toBe(false);
    }
  });

  it("requires exact execution equality including reduced network limits and credential generations", () => {
    const parent = parseAgentScope(scope({ ...legacyHost, execution }));
    expect(isAgentScopeSubset(parent, parent)).toBe(true);
    const changed = [
      { ...execution, configurationId: "synthetic-configuration-2" },
      { ...execution, requestedModel: "synthetic-model-v2" },
      { ...execution, requestedModel: execution.requestedModel.toUpperCase() },
      { ...execution, runtimeDigest: "d".repeat(64) },
      ...[
        { origin: "https://other.example.test" }, { maxConnections: 1 },
        { maxBytes: 1024 }, { maxDurationMs: 1000 },
      ].map(change => ({ ...execution, network: { ...execution.network, ...change } })),
      ...[
        { variable: "ANTHROPIC_API_KEY" }, { credentialId: "synthetic-credential-2" },
        { generation: 4 },
      ].map(change => ({ ...execution, authentication: { ...execution.authentication, ...change } })),
      { ...execution, authentication: null },
      { ...execution, requestedModel: null, network: null, authentication: null },
    ];
    for (const value of changed)
      expect(isAgentScopeSubset(parseAgentScope(scope({ ...legacyHost, execution: value })), parent)).toBe(false);
  });

  it("cannot reuse an auth-free Grant after identical settings receive a new configuration identity", () => {
    const previous = parseAgentScope(scope({ ...legacyHost, execution: { ...execution, authentication: null } }));
    const replacement = parseAgentScope(scope({ ...legacyHost, execution: {
      ...execution, authentication: null, configurationId: "synthetic-configuration-2",
    } }));
    expect(isAgentScopeSubset(replacement, previous)).toBe(false);
  });

  it("rejects unknown fields, secret values and missing required metadata", () => {
    for (const value of [
      null, [], {}, { ...execution, schemaVersion: "2.0.0" },
      { ...execution, boundary: "bare_process" },
      { ...execution, runtimeDigest: "C".repeat(64) },
      { ...execution, runtimeDigest: "invalid" },
      { ...execution, value: "synthetic-secret" },
      { ...execution, secretHash: "d".repeat(64) },
      { ...execution, network: { ...execution.network, endpoint: "https://other.example.test" } },
      { ...execution, authentication: { ...execution.authentication, value: "synthetic-secret" } },
      { ...execution, authentication: { ...execution.authentication, secretHash: "d".repeat(64) } },
    ]) expectRejected(value);
    for (const key of Object.keys(execution)) {
      const value = Object.fromEntries(Object.entries(execution).filter(([field]) => field !== key));
      expectRejected(value);
    }
  });

  it.each([
    "http://provider.example.test", "https://provider.example.test/",
    "https://provider.example.test/v1", "https://provider.example.test?key=synthetic",
    "https://provider.example.test#fragment", "https://user:synthetic@provider.example.test",
    "https://PROVIDER.example.test", "https://provider.example.test:443",
    " https://provider.example.test", "https://provider.example.test\n",
    "https://provider.example.test\\path", "file:///synthetic", "not-a-url",
  ])("rejects a noncanonical or non-HTTPS origin: %s", origin => {
    expectRejected({ ...execution, network: { ...execution.network, origin } });
  });

  it("accepts canonical HTTPS origins and exact inclusive network bounds", () => {
    for (const origin of ["https://provider.example.test", "https://provider.example.test:8443"]) {
      for (const bounds of [
        { maxConnections: 1, maxBytes: 1, maxDurationMs: 1 },
        { maxConnections: 8, maxBytes: 16_777_216, maxDurationMs: 300_000 },
      ]) {
        const host = { ...legacyHost, execution: { ...execution, network: { origin, ...bounds } } };
        expect(parseAgentHost(host)).toEqual(host);
        expect(decodeAgentRun(projectedRun(host)).scope.host).toEqual(host);
      }
    }
  });

  it("rejects zero, negative, fractional, NaN, infinite and excessive limits", () => {
    for (const [key, max] of [["maxConnections", 8], ["maxBytes", 16_777_216], ["maxDurationMs", 300_000]] as const)
      for (const value of [0, -1, 1.5, NaN, Infinity, max + 1, "1", null, undefined])
        expectRejected({ ...execution, network: { ...execution.network, [key]: value } });
  });

  it("accepts explicit bounded requested model identifiers without claiming verified execution", () => {
    for (const requestedModel of ["m", "synthetic-family/model-2.1:revision_3", "m".repeat(128)]) {
      const host = { ...legacyHost, execution: { ...execution, requestedModel } };
      expect(parseAgentHost(host)).toEqual(host);
      expect(decodeAgentRun(projectedRun(host)).scope.host).toEqual(host);
    }
  });

  it("rejects absent, automatic, ambiguous and oversized requested model identifiers", () => {
    for (const requestedModel of [null, undefined, "", " ", "auto", "AUTO", "default", "Default", "automatic", "Automatic",
      "-model", ".model", "/model", "model name", "model\nname", "model?key=value", "m".repeat(129), 1])
      expectRejected({ ...execution, requestedModel });
    expectRejected({ ...execution, network: null, authentication: null });
  });

  it("allows only supported auth variables and positive safe generation identities", () => {
    for (const variable of ["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "XAI_API_KEY", "GEMINI_API_KEY"]) {
      const host = { ...legacyHost, execution: { ...execution, authentication: { ...execution.authentication, variable } } };
      expect(parseAgentHost(host)).toEqual(host);
      expect(decodeAgentRun(projectedRun(host)).scope.host).toEqual(host);
    }
    for (const variable of ["HOME", "NODE_OPTIONS", "HTTPS_PROXY", "PATH", "OPENAI_API_KEY\n", "openai_api_key", "OTHER_TOKEN"])
      expectRejected({ ...execution, authentication: { ...execution.authentication, variable } });
    for (const generation of [0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, "1"])
      expectRejected({ ...execution, authentication: { ...execution.authentication, generation } });
    for (const credentialId of ["", " ", "synthetic\ncredential", "../credential", "a/b", "https://example.test", "a".repeat(129)])
      expectRejected({ ...execution, authentication: { ...execution.authentication, credentialId } });
    for (const configurationId of ["", " ", "synthetic\nconfiguration", "../configuration", "a/b", "a".repeat(129)])
      expectRejected({ ...execution, configurationId });
    expectRejected({ ...execution, network: null });
    expectRejected({ ...execution, authentication: { ...execution.authentication, kind: "file" } });
  });

  it.each(["en", "zh"])("discloses endpoint, credential reference and limits in native approval (%s)", language => {
    const result = confirmationCopy({
      action: "agent_approve", projectId: "synthetic-project", bindingHash: "synthetic-binding",
      snapshot: { preview: { run: projectedRun({ ...legacyHost, execution }) } },
    }, language);
    expect(result.detail).toContain(language === "en" ? "Host network origin: " : "Host 网络目标：");
    expect(result.detail).toContain(execution.network.origin);
    expect(result.detail).toContain(language === "en" ? "Credential reference (not the key): " : "凭证引用（不是密钥）：");
    expect(result.detail).toContain(execution.authentication.credentialId);
    expect(result.detail).toContain(execution.authentication.variable);
    expect(result.detail).toContain(execution.configurationId);
    expect(result.detail).toContain(language === "en" ? "Requested model (unverified): " : "请求模型（未经验证）：");
    expect(result.detail).toContain(execution.requestedModel);
    expect(result.detail).toContain(language === "en" ? "Credential generation: 3" : "凭证代次：3");
    expect(result.detail).toContain(language === "en" ? "Connections / bytes / milliseconds: 2 / 1048576 / 60000" : "连接数／字节／毫秒：2 / 1048576 / 60000");
  });

  it.each([true, false])("renders typed Host scope details with visible limits and auth reference (English=%s)", en => {
    const host = decodeAgentRun(projectedRun({ ...legacyHost, execution })).scope.host;
    if (!host) throw Error("missing_host_projection");
    const markup = renderToStaticMarkup(createElement(AgentHostScopeDisclosure, { host, en }));
    for (const text of [execution.network.origin, execution.authentication.credentialId,
      execution.authentication.variable, execution.configurationId, execution.runtimeDigest, execution.requestedModel,
      "1048576", "60000", "linux_brokered_v1"])
      expect(markup).toContain(text);
    expect(markup).toContain(en ? "Credential generation" : "凭证代次");
    expect(markup).toContain(en ? "Network limits" : "网络上限");
    expect(markup).toContain(en ? "Requested model (unverified)" : "请求模型（未经验证）");
    expect(markup).toContain("<dl");
  });

  it("renders explicit zero rights for legacy Host selection and offline metadata", () => {
    for (const selected of [legacyHost, { ...legacyHost, execution: { ...execution, requestedModel: null, network: null, authentication: null } }]) {
      const host = decodeAgentRun(projectedRun(selected)).scope.host;
      if (!host) throw Error("missing_host_projection");
      const markup = renderToStaticMarkup(createElement(AgentHostScopeDisclosure, { host, en: true }));
      expect(markup).toContain("No network permission granted");
      expect(markup).toContain("No authentication permission granted");
    }
  });

  it("explicitly discloses zero network/auth rights for legacy Host approval", () => {
    const result = confirmationCopy({
      action: "agent_approve", projectId: "synthetic-project", bindingHash: "synthetic-binding",
      snapshot: { preview: { run: projectedRun(legacyHost) } },
    }, "en");
    expect(result.detail).toContain("No Host network or authentication permission is granted.");
  });

  it.each(["agent_approve", "agent_direction", "agent_handoff"] as const)("preserves real Grant expiry without unrelated bridge lifetime copy for %s", action => {
    for (const language of ["en", "zh"]) {
      const result = confirmationCopy({
        action, projectId: "synthetic-project", bindingHash: "synthetic-binding",
        snapshot: { preview: { run: projectedRun(legacyHost) } },
      }, language);
      expect(result.detail).toContain(scope().validUntil);
      expect(result.detail).not.toContain("For 10 minutes, the holder");
      expect(result.detail).not.toContain("10 分钟内，持有者");
    }
  });

  it("retains the existing temporary bridge lifetime for the bridge action", () => {
    const result = confirmationCopy({
      action: "enable_host_bridge", projectId: "synthetic-project",
      bindingHash: "synthetic-binding", snapshot: {},
    }, "en");
    expect(result.detail).toContain("For 10 minutes, the holder");
  });
});
