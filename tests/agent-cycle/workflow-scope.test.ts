import { describe, expect, it } from "vitest";
import {
  AGENT_DEFAULT_BUDGET,
  WORKFLOW_TOOL_LIMITS,
  computeAnalysisStatistics,
  isAgentScopeSubset,
  kernelHash,
  parseAnalysisMethod,
  parseAgentScope,
  parseWorkflowInput,
  resultsSourceId,
  type AgentCollaboration,
} from "@sestina/research";
import { verifyOpinionWorkflowSourceReads, workflowRead } from "../../packages/core/src/kernel-workflows.js";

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
  it.each([
    ["opinion_decompose", "opinion-decomposition.json", { revision: 1, items: [], unprocessed: [] }],
    ["opinion_reply", "opinion-reply.json", { revision: 1, responses: [{ id: "response-1", itemIds: ["item-1"], text: "This remains a draft.", claimBindings: [], unverifiedClaims: [], status: "needs_calibration" }] }],
  ] as const)("counts an indexed %s proposal as completed workflow output", (kind, name, candidateText) => {
    const workflow = { schemaVersion: "1.0.0", kind, revision: 1, config: {} };
    const candidate = { id: "candidate-1", goalRevision: 1, payload: { status: "indexed", name, digest: "a".repeat(64) } };
    const fakeRuns = {
      read: () => ({ id: "run-1", forgotten: false, goalRevision: 1, scope: { workflow } }),
      repository: { records: (_runId: string, kind?: string) => kind === "candidate" ? [candidate] : [] },
      candidateText: () => JSON.stringify(candidateText),
    } as unknown as Parameters<typeof workflowRead>[0];

    const result = workflowRead(fakeRuns, "run-1");
    expect(result.results).toHaveLength(1);
    expect(result.results[0]).toMatchObject({ candidateId: candidate.id, kind });
    expect(result.counts).toMatchObject({ total: 1, processed: 1, unprocessed: 0, unread: 0 });
  });

  it("requires complete, verified read_source records for opinion workflow material", () => {
    const text = "Selected synthetic reviewer comment.", sourceRef = {
      schemaVersion: "1.0.0", projectId: "rprj_00000000000000000000000000",
      artifactId: "rart_00000000000000000000000001", revisionId: "rrev_00000000000000000000000001",
      digest: "a".repeat(64), originalDigest: "b".repeat(64), fragmentId: "fragment-1",
      locator: { kind: "text", start: 0, end: text.length }, availability: "parsed", permissionVersion: 1,
    }, key = `${sourceRef.artifactId}:${sourceRef.revisionId}:${sourceRef.fragmentId}`;
    const fence = { runId: "run-1", runEpoch: 1, goalRevision: 1, grantRevision: 1, coordinatorId: "coordinator-1" };
    const workflow = { schemaVersion: "1.0.0", kind: "opinion_reply", revision: 1, config: { materialRefs: [sourceRef] } };
    const scope = { workflow, materials: [{ artifactId: sourceRef.artifactId, revisionId: sourceRef.revisionId, fragmentIds: [sourceRef.fragmentId], outbound: true }] };
    const page = { text, sourceRef, offset: 0, nextOffset: null, totalCharacters: text.length, outbound: true, sourceKey: key };
    const attempt = {
      actorKind: "runtime", projectId: sourceRef.projectId, runId: fence.runId, runEpoch: fence.runEpoch,
      goalRevision: fence.goalRevision, grantRevision: fence.grantRevision, taskId: undefined, agentId: undefined,
      payload: { type: "tool", state: "settled", input: { name: "read_source", arguments: {
        artifactId: sourceRef.artifactId, revisionId: sourceRef.revisionId, fragmentId: sourceRef.fragmentId, offset: 0, limit: 6000,
      } }, sources: [sourceRef], result: { text: JSON.stringify(page), sources: [sourceRef], sourceKey: key, progressKey: kernelHash(page) } },
    };
    const fakeRuns = (attempts: unknown[]) => ({
      projectId: sourceRef.projectId, assertFence: () => ({ id: fence.runId, scope }), scopeFor: () => scope,
      repository: { records: () => attempts },
      source: (_f: unknown, _artifactId: string, _revisionId: string, _fragmentId: string, offset = 0, limit = 6000) => ({
        text: text.slice(offset, offset + limit), sourceRef, offset, nextOffset: offset + limit < text.length ? offset + limit : null,
        totalCharacters: text.length, outbound: true,
      }),
    }) as unknown as Parameters<typeof verifyOpinionWorkflowSourceReads>[0];
    expect(() => { verifyOpinionWorkflowSourceReads(fakeRuns([attempt]), fence); }).not.toThrow();
    expect(() => { verifyOpinionWorkflowSourceReads(fakeRuns([]), fence); }).toThrow("source_not_read");
    const tampered = structuredClone(attempt);
    (tampered.payload.result as { text: string }).text = JSON.stringify({ ...page, text: "forged source content" });
    expect(() => { verifyOpinionWorkflowSourceReads(fakeRuns([tampered]), fence); }).toThrow("source_not_read");
  });

  it("accepts only the bounded managed-Pi opinion workflows and exact read tools", () => {
    const comment = { id: "comment-1", sourceKey: "evidence:evidence-revision:first", start: 0, end: "Please clarify".length, text: "Please clarify" };
    const manuscript = { artifactId: "body", revisionId: "body-revision", digest: "c".repeat(64) };
    const decompose = { schemaVersion: "1.0.0", kind: "opinion_decompose", revision: 1, config: {
      roundCandidateId: "round-candidate", draftCandidateId: "round-draft", commentIds: [comment.id], manuscript, comments: [comment], confirmed: true,
    } };
    expect(parseWorkflowInput(decompose).kind).toBe("opinion_decompose");
    const reply = { schemaVersion: "1.0.0", kind: "opinion_reply", revision: 1, config: {
      roundCandidateId: "round-candidate", draftCandidateId: "matrix-draft", matrix: { artifactId: "matrix", revisionId: "matrix-revision", receiptId: "receipt" },
      scope: ["item-1"], authorReasons: [{ itemId: "item-1", disposition: "explain", reason: "Synthetic reason" }],
      evidenceRefs: [], selectedResults: [], confirmed: true,
    } };
    expect(parseWorkflowInput(reply).kind).toBe("opinion_reply");
    const managedPi = { schemaVersion: "1.0.0", maxTokens: 10000, maxDurationMs: 60000 };
    const host = {
      schemaVersion: "1.0.0", product: "pi-cli", version: "0.99.1", mode: "supervised_host",
      executableDigest: kernelHash("synthetic executable"), configDigest: kernelHash("synthetic config"),
      credentialScope: "sestina_parent_lease", retention: "host_managed_unknown",
      execution: {
        schemaVersion: "2.0.0", boundary: "windows_lpac_brokered_v1", configurationId: "synthetic",
        requestedModel: "synthetic", runtimeDigest: kernelHash("synthetic runtime"),
        network: { origin: "http://127.0.0.1:8123", maxConnections: 1, maxBytes: 1048576, maxDurationMs: 30000 },
        authentication: { kind: "broker", variable: "OPENAI_API_KEY", credentialId: "synthetic", generation: 1 },
      },
    };
    expect(() => parseAgentScope({ ...base, workflow: decompose, tools: ["read_source", "save_candidate"], managedPi, host })).not.toThrow();
    expect(() => parseAgentScope({ ...base, workflow: reply, tools: ["read_source", "save_candidate"], managedPi, host })).not.toThrow();
    for (const tools of [["read_result", "save_candidate"], ["read_source", "read_result", "save_candidate", "source_statistics"]]) {
      expect(() => parseAgentScope({ ...base, workflow: reply, tools, managedPi, host })).toThrow();
    }
    expect(() => parseAgentScope({ ...base, workflow: reply, tools: ["read_result", "save_candidate"], managedPi, host })).toThrow();
    expect(() => parseAgentScope({ ...base, workflow: reply, tools: ["read_source", "read_result", "save_candidate"], managedPi, host })).toThrow();

    const method = parseAnalysisMethod({
      schemaVersion: "1.0.0", id: "descriptive-statistics", version: "1.0.0",
      variables: { subject: "subject", group: "group", value: "value" },
      missing: "exclude_value_keep_record", duplicates: "subject_group_value_keep_first", seed: 0,
    });
    const selectedResults = ["first", "second"].map((label) => {
      const statistics = computeAnalysisStatistics([{ subject: "s1", group: "A", value: 2 }], method);
      const ref = {
        schemaVersion: "1.0.0", sourceKind: "analysis-job", projectId: "rprj_test",
        runId: `run-${label}`, jobAttemptId: `attempt-${label}`, ownerTaskId: "task", ownerAgentId: "agent",
        goalRevision: 1, grantRevision: 1, executionIdentity: kernelHash(`execution-${label}`),
        manifestDigest: kernelHash(`manifest-${label}`), inputSnapshotDigest: kernelHash(`input-${label}`), methodDigest: kernelHash(method),
        input: { artifactId: `rart_${label}`, revisionId: `rrev_${label}`, digest: kernelHash(`data-${label}`), originalDigest: kernelHash(`original-${label}`), parser: "json/1" },
        output: { candidateId: `result-${label}`, name: "statistics.json", digest: kernelHash(statistics), bytes: 128 },
      };
      const projection = {
        sourceId: resultsSourceId(ref), ref, status: "completed", method,
        dataDictionary: { value: "Observed value" }, statistics,
        coverage: { inputRows: statistics.inputRows, processedRows: statistics.processedRows, unprocessedRows: statistics.unprocessedRows }, notes: [],
      };
      return { sourceId: projection.sourceId, ref, projection, projectionDigest: kernelHash(projection) };
    });
    const replyWithTwoResults = { ...reply, config: { ...reply.config, selectedResults } };
    expect(parseWorkflowInput(replyWithTwoResults).kind).toBe("opinion_reply");
    expect(() => parseAgentScope({ ...base, workflow: replyWithTwoResults, tools: ["read_source", "read_result", "save_candidate"], managedPi, host })).not.toThrow();
    expect(() => parseAgentScope({ ...base, workflow: replyWithTwoResults, tools: ["read_source", "save_candidate"], managedPi, host })).toThrow();
  });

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
