import { describe, expect, it } from "vitest";
import {
  AGENT_DEFAULT_BUDGET,
  WORKFLOW_TOOL_LIMITS,
  isAgentScopeSubset,
  parseAgentScope,
  type AgentCollaboration,
} from "@sestina/research";

const body = {
  artifactId: "body", revisionId: "body-revision", fragmentIds: ["first", "second"],
  permissionVersion: 1, contentHash: "a".repeat(64), outbound: false,
};
const evidence = {
  artifactId: "evidence", revisionId: "evidence-revision", fragmentIds: ["first"],
  permissionVersion: 1, contentHash: "b".repeat(64), outbound: true,
};
const base = {
  materials: [body, evidence], tools: ["read_source", "save_candidate"], toolLimits: WORKFLOW_TOOL_LIMITS,
  provider: { endpoint: "https://example.invalid/v1/chat/completions", model: "synthetic", configGeneration: 1, credentialBinding: "none", locality: "external", maxOutputTokens: 4096, timeoutMs: 30000 },
  candidateRootHandle: "run-candidates", budget: { ...AGENT_DEFAULT_BUDGET }, validUntil: "2026-10-01T00:00:00.000Z",
};
const claims = {
  schemaVersion: "1.0.0", kind: "claim_check", revision: 1,
  config: {
    document: "body:body-revision:first",
    mappings: ["first", "second"].map((fragment, i) => ({
      id: `claim-${i}`, sourceKey: `body:body-revision:${fragment}`, start: 0, end: 5,
      claim: "Claim", sourceKeys: ["evidence:evidence-revision:first"], mappingStatus: "confirmed",
    })),
  },
};

describe("S07 workflow text remains within every child material grant", () => {
  it("rejects missing claim body materials or fragments at parse and subset boundaries", () => {
    const parent = parseAgentScope({ ...base, workflow: claims });
    for (const materials of [
      [evidence],
      [{ ...body, fragmentIds: ["first"] }, evidence],
      [{ ...body, artifactId: "different-body" }, evidence],
      [{ ...body, revisionId: "different-revision" }, evidence],
    ]) {
      const child = { ...parent, materials };
      expect(isAgentScopeSubset(child, parent)).toBe(false);
      expect(() => parseAgentScope(child)).toThrow("permission_denied");
    }
  });

  it("retains body outbound restrictions while allowing unrelated evidence to be narrowed", () => {
    const parent = parseAgentScope({ ...base, workflow: claims });
    const child = parseAgentScope({ ...parent, materials: [body] });
    expect(isAgentScopeSubset(child, parent)).toBe(true);
    expect(child.materials.some(material => !material.outbound)).toBe(true);
    expect(isAgentScopeSubset({ ...child, materials: [{ ...body, outbound: true }] }, parent)).toBe(false);
  });

  it("allows screening workers to process a material subset under unchanged rules", () => {
    const workflow = { schemaVersion: "1.0.0", kind: "screening", revision: 1, config: {
      rules: { revision: 1, object: "Synthetic studies", time: "Any", region: "Any", materialTypes: "Articles", include: "Relevant", exclude: "Unrelated", confirmed: true }, previousRunId: null,
    } };
    const parent = parseAgentScope({ ...base, workflow });
    expect(isAgentScopeSubset(parseAgentScope({ ...parent, materials: [evidence] }), parent)).toBe(true);
  });

  it("rejects collaboration on the single analysis job, including the single collaboration mode", () => {
    const workflow = { schemaVersion: "1.0.0", kind: "analysis", revision: 1, config: {
      sourceKey: "body:body-revision:first", format: "json", backend: "trusted_statistics", dataDictionary: {},
      method: { schemaVersion: "1.0.0", id: "descriptive-statistics", version: "1.0.0", variables: { subject: "subject", group: "group", value: "value" }, missing: "exclude_value_keep_record", duplicates: "subject_group_value_keep_first", seed: 0 },
    } };
    const parent = parseAgentScope({ ...base, workflow });
    for (const mode of ["single", "parallel", "independent", "open"] as const) {
      const collaboration: AgentCollaboration = { schemaVersion: "1.0.0", mode, participants: mode === "single" ? 1 : mode === "independent" ? 3 : 2, depth: 1 };
      const invalid = { ...parent, collaboration };
      expect(() => parseAgentScope(invalid)).toThrow("permission_denied");
      expect(isAgentScopeSubset(invalid, invalid)).toBe(false);
    }
  });
});
