import { describe, expect, it } from "vitest";
import {
  AGENT_DEFAULT_BUDGET,
  WORKFLOW_TOOL_LIMITS,
  kernelHash,
  manuscriptBlockDigest,
  manuscriptDraftDigest,
  parseManuscriptDraftPayload,
  parseAgentScope,
  parseWorkflowInput,
  type ManuscriptDraftBlockInput,
  type ManuscriptDraftConfig,
} from "@sestina/research";
import { manuscriptProtocolReply } from "./synthetic-manuscript.js";

const blockText = "A cautious interpretation remains tentative.";
const blockBase: Omit<ManuscriptDraftBlockInput, "blockDigest"> = {
  id: "mb_discussion_1",
  sectionId: "discussion",
  heading: "Discussion",
  kind: "prose",
  basis: "model_candidate",
  text: blockText,
  sourceRefs: [],
  resultRefs: [],
  bindingRefs: [],
};
const block = { ...blockBase, blockDigest: manuscriptBlockDigest(blockBase) };
const configBase: Omit<ManuscriptDraftConfig, "draftDigest"> = {
  manuscriptId: "rman_00000000000000000000000000",
  draftId: "mat_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
  draftVersion: 3,
  blockIds: [block.id],
  contextBlockIds: [],
  editKind: "expression",
  instruction: "Improve clarity while preserving the cautious claim.",
  selectedSources: [],
  selectedResults: [],
  selectedBindings: [],
  blocks: [block],
  contextBlocks: [],
  designConstraints: null,
  confirmed: true,
};
const manuscriptWorkflow = {
  schemaVersion: "1.0.0",
  kind: "manuscript_draft",
  revision: 1,
  config: {
    ...configBase,
    draftDigest: manuscriptDraftDigest(configBase),
  },
};
const managedPi = {
  schemaVersion: "1.0.0",
  maxTokens: 10000,
  maxDurationMs: 60000,
};
const host = {
  schemaVersion: "1.0.0",
  product: "pi-cli",
  version: "1.12.0",
  mode: "supervised_host",
  executableDigest: kernelHash("synthetic pi executable"),
  configDigest: kernelHash("synthetic pi configuration"),
  credentialScope: "sestina_parent_lease",
  retention: "host_managed_unknown",
  execution: {
    schemaVersion: "2.0.0",
    boundary: "windows_lpac_brokered_v1",
    configurationId: "synthetic-manuscript",
    requestedModel: "synthetic-model",
    runtimeDigest: kernelHash("synthetic pi runtime"),
    network: {
      origin: "http://127.0.0.1:8123",
      maxConnections: 1,
      maxBytes: 1048576,
      maxDurationMs: 30000,
    },
    authentication: {
      kind: "broker",
      variable: "OPENAI_API_KEY",
      credentialId: "synthetic",
      generation: 1,
    },
  },
};
const provider = {
  endpoint: "https://example.invalid/v1/chat/completions",
  model: "synthetic",
  configGeneration: 1,
  credentialBinding: "none",
  locality: "external",
  maxOutputTokens: 4096,
  timeoutMs: 30000,
};

describe("manuscript_draft workflow scope", () => {
  it("strips source metadata before using the constrained read_source tool", () => {
    const source = {
        schemaVersion: "1.0.0",
        projectId: "rprj_00000000000000000000000000",
        artifactId: "rart_00000000000000000000000000",
        revisionId: "rrev_00000000000000000000000000",
        fragmentId: "fragment-1",
        digest: "a".repeat(64),
        originalDigest: "a".repeat(64),
        permissionVersion: 1,
        availability: "parsed",
        locator: { kind: "text", start: 0, end: 5 },
      },
      body: Parameters<typeof manuscriptProtocolReply>[0] = {
        messages: [{
          role: "user",
          content: JSON.stringify({
            candidateRootHandle: "candidates",
            workflow: {
              kind: "manuscript_draft",
              revision: 1,
              config: {
                manuscriptId: configBase.manuscriptId,
                draftId: configBase.draftId,
                draftDigest: manuscriptDraftDigest(configBase),
                editKind: "expression",
                blockIds: [block.id],
                blocks: [{ id: block.id, text: block.text }],
                selectedSources: [source],
                selectedResults: [],
              },
            },
          }),
        }],
      },
      call = manuscriptProtocolReply(body);

    expect(call).toMatchObject({
      name: "read_source",
      arguments: {
        artifactId: source.artifactId,
        revisionId: source.revisionId,
        fragmentId: source.fragmentId,
        offset: 0,
        limit: 6000,
      },
    });
    expect(Object.keys(call?.arguments ?? {}).sort()).toEqual(["artifactId", "fragmentId", "limit", "offset", "revisionId"]);
  });

  it("freezes only confirmed selected blocks and permits the no-source manual-writing case", () => {
    expect(parseWorkflowInput(manuscriptWorkflow).kind).toBe("manuscript_draft");
    expect(() => parseWorkflowInput({
      ...manuscriptWorkflow,
      config: { ...manuscriptWorkflow.config, confirmed: false },
    })).toThrow();
    const config = manuscriptWorkflow.config;
    const payload = {
      schemaVersion: "1.0.0",
      kind: "manuscript_draft",
      workflowRevision: 1,
      manuscriptId: config.manuscriptId,
      draftId: config.draftId,
      draftDigest: config.draftDigest,
      blocks: [{ id: block.id, text: "The interpretation remains tentative.", editKind: "expression" }],
    };
    expect(parseManuscriptDraftPayload(payload, config).blocks).toHaveLength(1);
    expect(() => parseManuscriptDraftPayload({
      ...payload,
      blocks: [{ id: "mb_unselected", text: "Invented block.", editKind: "expression" }],
    }, config)).toThrow();
    expect(() => parseManuscriptDraftPayload({
      ...payload,
      blocks: [{ id: block.id, text: "The interpretation remains tentative.", editKind: "interpretation" }],
    }, config)).toThrow();

    const scope = parseAgentScope({
      materials: [],
      tools: ["save_candidate"],
      toolLimits: WORKFLOW_TOOL_LIMITS,
      provider,
      host,
      managedPi,
      candidateRootHandle: "run-candidates",
      budget: { ...AGENT_DEFAULT_BUDGET },
      validUntil: "2099-10-17T00:00:00.000Z",
      workflow: manuscriptWorkflow,
    });
    expect(scope.workflow?.kind).toBe("manuscript_draft");
    expect(scope.tools).toEqual(["save_candidate"]);
  });

  it("rejects tools outside the frozen writing inputs", () => {
    expect(() => parseAgentScope({
      materials: [],
      tools: ["read_source", "save_candidate"],
      toolLimits: WORKFLOW_TOOL_LIMITS,
      provider,
      host,
      managedPi,
      candidateRootHandle: "run-candidates",
      budget: { ...AGENT_DEFAULT_BUDGET },
      validUntil: "2099-10-17T00:00:00.000Z",
      workflow: manuscriptWorkflow,
    })).toThrow();
    expect(() => parseAgentScope({
      materials: [],
      tools: ["save_candidate", "source_statistics"],
      toolLimits: WORKFLOW_TOOL_LIMITS,
      provider,
      host,
      managedPi,
      candidateRootHandle: "run-candidates",
      budget: { ...AGENT_DEFAULT_BUDGET },
      validUntil: "2099-10-17T00:00:00.000Z",
      workflow: manuscriptWorkflow,
    })).toThrow();
  });
});
