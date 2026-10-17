import { describe, expect, it } from "vitest";
import { buildResultsBindings, kernelHash, parseResultsDraftOutput, parseWorkflowInput, parseWorkflowResult, resultsSourceId, validateManagedOutput } from "@sestina/research";
import { AGENT_DEFAULT_BUDGET, parseAgentScope, RESULTS_TOOLS, WORKFLOW_TOOL_LIMITS } from "@sestina/research";
import { AGENT_TOOL_DEFINITIONS } from "@sestina/application";

describe("S07 structured contracts", () => {
  it("rejects fabricated authority and unsupported result labels", () => {
    expect(() => parseWorkflowResult({schemaVersion:"1.0.0",kind:"claim_check",workflowRevision:1,rulesRevision:null,rows:[{id:"c1",status:"proven",reason:"model agrees",citations:[],unverified:[],inference:"causal"}]})).toThrow();
    expect(() => parseWorkflowInput({schemaVersion:"1.0.0",kind:"screening",revision:1,config:{rules:{revision:1,object:"youth",time:"any",region:"any",materialTypes:"research",include:"original",exclude:"news",confirmed:false},previousRunId:null}})).toThrow();
  });
  it("validates formats rather than merely accepting a filename", () => {
    expect(() => validateManagedOutput("result.json", "{broken}")).toThrow();
    expect(() => validateManagedOutput("data.csv", 'a,b\n"unfinished')).toThrow();
    expect(() => validateManagedOutput("old.ipynb", '{"nbformat":5}')).toThrow();
    expect(() => validateManagedOutput("result.json", '{"rows":[1,2]}')).not.toThrow();
    expect(() => validateManagedOutput("legacy.md", "unchanged legacy output")).not.toThrow();
  });
});

describe("results draft runtime capability", () => {
  const method = {
    schemaVersion: "1.0.0",
    id: "descriptive-statistics",
    version: "1.0.0",
    variables: { subject: "id", group: "cohort", value: "score" },
    missing: "exclude_value_keep_record",
    duplicates: "subject_group_value_keep_first",
    seed: 0,
  } as const;
  const ref = {
    schemaVersion: "1.0.0",
    sourceKind: "analysis-job",
    projectId: "project-1",
    runId: "run-1",
    jobAttemptId: "job-attempt-1",
    ownerTaskId: "task",
    ownerAgentId: "coordinator",
    goalRevision: 1,
    grantRevision: 1,
    executionIdentity: "a".repeat(64),
    manifestDigest: "b".repeat(64),
    inputSnapshotDigest: "c".repeat(64),
    methodDigest: kernelHash(method),
    input: { artifactId: "dataset-1", revisionId: "revision-1", digest: "d".repeat(64), originalDigest: "e".repeat(64), parser: "json/1.0.0" },
    output: { candidateId: "statistics-candidate", name: "statistics.json", digest: "f".repeat(64), bytes: 128 },
  } as const;
  const sourceId = resultsSourceId(ref);
  const projection = {
    sourceId,
    ref,
    status: "completed",
    method,
    dataDictionary: { score: "Recorded score; unit not specified" },
    statistics: {
      schemaVersion: "1.0.0", methodVersion: "1.0.0", inputRows: 2, uniqueRows: 2,
      duplicateRows: 0, missingValueRows: 0, nonmissingRows: 2, sum: 3, mean: 1.5,
      groups: [{ group: "A", uniqueRows: 2, nonmissingRows: 2, missingValueRows: 0, sum: 3, mean: 1.5 }],
      processedRows: 2, unprocessedRows: 0,
    },
    coverage: { inputRows: 2, processedRows: 2, unprocessedRows: 0 },
    notes: [],
  } as const;
  const bindingCatalog = buildResultsBindings(projection, ["mean"], ["A"]);
  const workflow = {
    schemaVersion: "1.0.0", kind: "results_draft", revision: 1,
    config: {
      selectedSources: [{ sourceId, ref, projection, projectionDigest: kernelHash(projection) }],
      metrics: ["mean"], groups: ["A"], bindingCatalog,
      writingGoal: "Describe the observed score distribution", confirmed: true,
    },
  };

  it("accepts a frozen, digest-bound projection and rejects invalid or unexecuted sources", () => {
    expect(parseWorkflowInput(workflow).kind).toBe("results_draft");
    expect(() => parseWorkflowInput({ ...workflow, config: { ...workflow.config, confirmed: false } })).toThrow("authority_required");
    expect(() => parseWorkflowInput({ ...workflow, config: { ...workflow.config, selectedSources: [{ ...workflow.config.selectedSources[0], projection: { ...projection, status: "failed" } }] } })).toThrow();
    expect(() => parseWorkflowInput({ ...workflow, config: { ...workflow.config, selectedSources: [{ ...workflow.config.selectedSources[0], projectionDigest: "0".repeat(64) }] } })).toThrow();
  });

  it("grants read_result only to a results_draft scope", () => {
    const scope = parseAgentScope({
      materials: [], tools: [...RESULTS_TOOLS, "save_candidate"], toolLimits: WORKFLOW_TOOL_LIMITS,
      provider: { endpoint: "https://example.invalid/v1/chat/completions", model: "synthetic", configGeneration: 1, credentialBinding: "none", locality: "external", maxOutputTokens: 4096, timeoutMs: 30000 },
      candidateRootHandle: "run-candidates", budget: { ...AGENT_DEFAULT_BUDGET }, validUntil: "2099-10-17T00:00:00.000Z", workflow,
    });
    expect(scope.tools).toContain("read_result");
    expect(() => parseAgentScope({
      materials: [], tools: ["read_result"], toolLimits: WORKFLOW_TOOL_LIMITS,
      provider: { endpoint: "https://example.invalid/v1/chat/completions", model: "synthetic", configGeneration: 1, credentialBinding: "none", locality: "external", maxOutputTokens: 4096, timeoutMs: 30000 },
      candidateRootHandle: "run-candidates", budget: { ...AGENT_DEFAULT_BUDGET }, validUntil: "2026-10-17T00:00:00.000Z",
    })).toThrow("permission_denied");
  });

  it("keeps model-written numeric claims separate from application-owned bindings", () => {
    const bindingId = bindingCatalog[0]?.id;
    expect(bindingId).toBeDefined();
    const output = parseResultsDraftOutput({
      schemaVersion: "1.0.0", kind: "results_draft", workflowRevision: 1,
      blocks: [
        { id: "observe", kind: "observation", text: `The mean was {{result:${bindingId ?? "missing"}}}.`, sourceIds: [sourceId] },
        { id: "interpret", kind: "interpretation", text: "This describes these records only.", sourceIds: [sourceId] },
        { id: "limit", kind: "limitations", text: "The analysis covered 2 records.", sourceIds: [sourceId] },
      ],
    }, 1, [sourceId], bindingCatalog.map((binding) => binding.id));
    expect(output.blocks[0]?.bindingIds).toEqual(bindingId ? [bindingId] : []);
    expect(output.blocks[2]?.unverifiedNumericClaims).toBe(true);
  });

  it("exposes a bounded result-projection reader as its own tool", () => {
    const tool = (AGENT_TOOL_DEFINITIONS as unknown as { name: string; parameters: unknown }[])
      .find((entry) => entry.name === "read_result");
    expect(tool).toBeDefined();
    expect(tool?.parameters).toMatchObject({
      type: "object",
      additionalProperties: false,
      required: ["sourceId", "offset", "limit"],
      properties: {
        sourceId: { type: "string" },
        offset: { type: "integer", minimum: 0 },
        limit: { type: "integer", minimum: 1, maximum: 6000 },
      },
    });
  });
});
