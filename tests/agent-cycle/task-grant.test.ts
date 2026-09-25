import { describe, expect, it } from "vitest";
import {
  isAgentScopeSubset,
  parseAgentScope,
  AGENT_TOOL_LIMITS,
  AGENT_DEFAULT_BUDGET,
} from "@sestina/research";

const scope = () => ({
  materials: [
    {
      artifactId: "artifact-a",
      revisionId: "revision-a",
      fragmentIds: ["fragment-1"],
      permissionVersion: 1,
      contentHash: "a".repeat(64),
      outbound: false,
    },
  ],
  tools: [
    "read_source",
    "source_statistics",
    "save_candidate",
    "submit_opinion",
  ],
  provider: {
    endpoint: "http://127.0.0.1:8123/v1/chat/completions",
    model: "synthetic",
    configGeneration: 1,
    credentialBinding: "none",
    locality: "local",
    maxOutputTokens: 4096,
    timeoutMs: 30000,
  },
  toolLimits: AGENT_TOOL_LIMITS,
  candidateRootHandle: "run-candidates",
  budget: { ...AGENT_DEFAULT_BUDGET },
  validUntil: "2026-10-01T00:00:00.000Z",
});
describe("W08 task permission subsets", () => {
  it("rejects new sources, outbound permission, destinations, budget and expiry but permits narrowing", () => {
    const parent = parseAgentScope(scope());
    expect(isAgentScopeSubset(parent, parent)).toBe(true);
    expect(parent.toolLimits).toEqual(AGENT_TOOL_LIMITS);
    expect(() =>
      parseAgentScope({
        ...scope(),
        toolLimits: { ...AGENT_TOOL_LIMITS, readChunkCharacters: 9999 },
      }),
    ).toThrow("permission_denied");
    for (const expanded of [
      {
        ...scope(),
        materials: [{ ...scope().materials[0], artifactId: "artifact-b" }],
      },
      { ...scope(), materials: [{ ...scope().materials[0], outbound: true }] },
      {
        ...scope(),
        provider: {
          ...scope().provider,
          endpoint: "http://127.0.0.1:8124/v1/chat/completions",
        },
      },
      {
        ...scope(),
        budget: {
          ...AGENT_DEFAULT_BUDGET,
          requests: AGENT_DEFAULT_BUDGET.requests + 1,
        },
      },
      { ...scope(), validUntil: "2026-10-02T00:00:00.000Z" },
    ])
      expect(isAgentScopeSubset(parseAgentScope(expanded), parent)).toBe(false);
    expect(
      isAgentScopeSubset(
        parseAgentScope({
          ...scope(),
          tools: ["read_source"],
          materials: [],
          budget: { ...AGENT_DEFAULT_BUDGET, requests: 1 },
        }),
        parent,
      ),
    ).toBe(true);
  });
  it("rejects executable additions and unbounded inputs", () => {
    expect(() =>
      parseAgentScope({ ...scope(), implementation: "shell" }),
    ).toThrow();
    expect(() => parseAgentScope({ ...scope(), tools: ["shell"] })).toThrow();
    expect(() =>
      parseAgentScope({
        ...scope(),
        budget: { ...AGENT_DEFAULT_BUDGET, concurrency: 2 },
      }),
    ).toThrow();
  });
});
