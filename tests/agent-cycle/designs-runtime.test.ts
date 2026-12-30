import { expect, it } from "vitest";
import { ToolBroker } from "@sestina/application";
import {
  WORKFLOW_TOOL_LIMITS,
  KernelDesigns,
  kernelHash,
  openResearchDeliberationKernel,
  type AgentScope,
} from "@sestina/core";
import { researchDesignSourceKey } from "@sestina/research";
import { agentFixture } from "./agent-fixture.js";

function managedHost() {
  return {
    schemaVersion: "1.0.0" as const,
    product: "pi-cli" as const,
    version: "1.12.0",
    mode: "supervised_host" as const,
    executableDigest: kernelHash("synthetic-managed-pi-executable"),
    configDigest: kernelHash("synthetic-managed-pi-config"),
    credentialScope: "sestina_parent_lease" as const,
    retention: "host_managed_unknown" as const,
    execution: {
      schemaVersion: "2.0.0" as const,
      boundary: "windows_lpac_brokered_v1" as const,
      configurationId: "synthetic-design-runtime",
      requestedModel: "synthetic-model",
      runtimeDigest: kernelHash("synthetic-managed-pi-runtime"),
      network: {
        origin: "http://127.0.0.1:8123",
        maxConnections: 1,
        maxBytes: 2_097_152,
        maxDurationMs: 300_000,
      },
      authentication: {
        kind: "broker" as const,
        variable: "OPENAI_API_KEY" as const,
        credentialId: "synthetic-design-runtime",
        generation: 1,
      },
    },
  };
}

function designContent(question: string, sourceKey: string | null, quote: string | null) {
  const citation = sourceKey && quote
    ? [{ sourceKey, start: 0, end: quote.length, quote }]
    : [];
  return {
    researchQuestion: question,
    researchObject: sourceKey ? "The selected synthetic text" : "Arguments in a not-yet-selected primary text",
    analysisUnit: sourceKey ? "A located passage in the selected text" : "One bounded passage-level argument",
    proposedClaim: "The selected argument has a limited interpretive reach; contrary passages may narrow it.",
    evidenceTests: {
      supports: ["A located passage states the argument and its warrant."],
      contradicts: ["A located contrary passage uses the same terms differently."],
      limits: ["One selected text cannot establish coverage of the wider literature."],
    },
    materials: {
      needed: ["A primary text with surrounding passage context"],
      available: sourceKey ? ["The exact user-selected synthetic source version read by the approved tool"] : [],
      missing: sourceKey ? ["A second-year dataset, if quantitative follow-up is retained"] : ["A primary text has not been selected"],
    },
    method: {
      name: "comparative argument analysis",
      rationale: "Compare claims, warrants, counterarguments, and stated boundaries without requiring a dataset.",
      conditions: ["The selected passages retain enough surrounding context to interpret each argument."],
    },
    steps: sourceKey ? [
      {
        id: "screen-selected-text",
        purpose: "Screen the selected text for located arguments and counterexamples.",
        inputs: ["The exact selected source version"],
        preconditions: ["The user confirms the screening criteria in the existing workflow."],
        outputs: ["A source-linked screening candidate for user review"],
        workflowKind: "screening",
        sourceKeys: [sourceKey],
        requiredInputs: ["The exact selected source version"],
        missingInputs: [],
        userDecisionsRequired: [],
        workflowConfig: {
          rules: {
            revision: 1,
            object: "Arguments in the selected text",
            time: "As stated in the selected source; otherwise unknown",
            region: "As stated in the selected source; otherwise unknown",
            materialTypes: "Primary text passages",
            include: "Passages with a located claim, warrant, or counterexample",
            exclude: "Passages without a relevant argument",
            confirmed: false,
          },
          previousRunId: null,
        },
        briefFieldKeys: ["projectQuestion", "currentTask"],
      },
      {
        id: "quantitative-follow-up",
        purpose: "Describe second-year observations only if the user supplies that dataset.",
        inputs: ["Second-year dataset"],
        preconditions: ["The dataset is selected and its variables are documented."],
        outputs: ["A reproducible descriptive analysis result"],
        workflowKind: "analysis",
        sourceKeys: [],
        requiredInputs: ["Second-year dataset", "Variable definitions"],
        missingInputs: ["Second-year dataset", "Variable definitions"],
        userDecisionsRequired: [],
        workflowConfig: null,
        briefFieldKeys: ["projectQuestion", "currentTask"],
      },
    ] : [
      {
        id: "compare-primary-texts",
        purpose: "Compare claims, warrants, counterarguments, and interpretive limits in selected primary passages.",
        inputs: ["Selected primary text"],
        preconditions: ["A primary text with surrounding passage context is selected."],
        outputs: ["A source-linked argument comparison for user review"],
        workflowKind: "literature_draft",
        sourceKeys: [],
        requiredInputs: ["Selected primary text"],
        missingInputs: ["Selected primary text"],
        userDecisionsRequired: [],
        workflowConfig: null,
        briefFieldKeys: ["projectQuestion", "currentTask"],
      },
    ],
    expectedProducts: ["A bounded argument comparison with supporting and contrary evidence."],
    alternatives: ["Compare competing definitions before comparing their stated audiences."],
    risks: ["A passage may be ambiguous without chapter context."],
    unknowns: [sourceKey ? "The selected excerpt's representativeness is unknown." : "No primary text has been selected; evidence coverage is unknown."],
    nonGoals: ["Do not estimate population effects or infer causation from theoretical texts."],
    bases: [
      ...(sourceKey ? [{ kind: "source_fact", statement: "The selected passage contains this exact text; its scientific meaning still requires human interpretation.", citations: citation }] : []),
      { kind: "user_setting", statement: "Keep the design interpretive and preserve contrary arguments.", citations: [] },
      { kind: "model_suggestion", statement: "Compare claims and warrants before deciding whether to expand the source set.", citations: [] },
      { kind: "testable_hypothesis", statement: "A contrary passage may narrow the proposed interpretation.", citations: [] },
    ],
  };
}

function scopeForDesignDraft(
  base: AgentScope,
  config: Record<string, unknown>,
  materials: AgentScope["materials"],
): AgentScope {
  return {
    ...base,
    provider: { ...base.provider, locality: "external" },
    host: managedHost(),
    managedPi: { schemaVersion: "1.0.0", maxTokens: 200_000, maxDurationMs: 300_000 },
    toolLimits: WORKFLOW_TOOL_LIMITS,
    materials,
    tools: ["read_source", "save_candidate"],
    workflow: {
      schemaVersion: "1.0.0",
      kind: "design_draft",
      revision: 1,
      config,
    },
  };
}

it("saves design drafts only after actual broker reads and reopens both sourced and no-material designs", async () => {
  const f = await agentFixture(true, "A selected passage states a bounded interpretive claim and identifies a counterexample.", "synthetic-primary-text.md");
  try {
    const material = f.scope.materials[0];
    const fragmentId = material?.fragmentIds[0];
    if (!material || !fragmentId || !f.source.sourceRef) throw Error("design_source_fixture_missing");
    const sourceValue = f.source.sourceRef;
    if (!sourceValue.revisionId) throw Error("design_source_revision_missing");
    const sourceRef = { ...sourceValue, revisionId: sourceValue.revisionId };
    const sourceKey = researchDesignSourceKey(sourceRef);
    const question = "How does the selected text bound its interpretive claim?";
    const goal = "Develop a passage-level interpretive design and preserve contrary evidence.";
    const selectedSources = [sourceRef];
    const config = {
      question,
      goal,
      briefVersionId: null,
      briefContext: null,
      selectedSources,
      userContext: "The user selected one local primary text and asked for an interpretive design.",
    };
    const sourceRun = f.runs.create({
      requestId: "design-draft-sourced-run",
      projectSessionId: "design-runtime-synthetic",
      goal: `Propose an editable research design for: ${question}`,
      scope: scopeForDesignDraft(f.scope, config, [{
        artifactId: material.artifactId,
        revisionId: material.revisionId,
        fragmentIds: [fragmentId],
        contentHash: material.contentHash,
        permissionVersion: material.permissionVersion,
        outbound: true,
      }]),
    });
    f.runs.approve(sourceRun.id, sourceRun.revision, "synthetic-user");
    const sourceFence = f.runs.claim(sourceRun.id, "design-runtime-source");
    const sourceBroker = new ToolBroker(f.runs, sourceFence);
    const read = await sourceBroker.call("design-source-read", "read_source", {
      artifactId: material.artifactId,
      revisionId: material.revisionId,
      fragmentId,
      offset: 0,
      limit: 6_000,
    });
    const readPage = JSON.parse(read.text) as { sourceKey: string; text: string; offset: number; sourceRef: unknown };
    expect(read.sourceKey).toBe(sourceKey);
    expect(readPage.sourceKey).toBe(sourceKey);
    expect(readPage.sourceRef).toEqual(sourceRef);
    const quote = readPage.text.slice(0, Math.min(46, readPage.text.length));
    expect(quote.length).toBeGreaterThan(0);
    const modelCandidate = {
      schemaVersion: "1.0.0",
      kind: "design_draft",
      workflowRevision: 1,
      candidate: designContent(question, sourceKey, quote),
    };
    const savedToolResult = await sourceBroker.call("design-source-save", "save_candidate", {
      name: "research-design.json",
      text: JSON.stringify(modelCandidate),
      rootHandle: sourceRun.scope.candidateRootHandle,
      sources: [sourceKey],
    });
    const agentCandidateId = (JSON.parse(savedToolResult.text) as { candidateId: string }).candidateId;
    const sourceFinish = f.runs.finish(sourceFence);
    expect(sourceFinish.status).toBe("completed");
    const indexedCandidate = f.runs.repository.record(sourceRun.id, "candidate", agentCandidateId);
    expect(indexedCandidate?.payload.status).toBe("indexed");
    expect(f.runs.repository.records(sourceRun.id, "attempt").filter(attempt => attempt.payload.type === "tool").map(attempt => (attempt.payload.input as { name?: string }).name)).toEqual(["read_source", "save_candidate"]);

    const designs = new KernelDesigns(f.k.database, f.k.projectId);
    const sourcedDesign = await designs.saveCandidate({
      runId: sourceRun.id,
      agentCandidateId,
      requestId: "design-source-linked-snapshot",
    });
    expect(sourcedDesign.origin).toEqual({ runId: sourceRun.id, agentCandidateId });
    expect(sourcedDesign.design.sourceRefs).toEqual([sourceRef]);
    expect(sourcedDesign.design.bases.find(basis => basis.kind === "source_fact")?.citations).toEqual([
      { sourceKey, start: 0, end: quote.length, quote },
    ]);
    expect(sourcedDesign.design.steps.find(step => step.id === "quantitative-follow-up")?.missingInputs).toEqual(["Second-year dataset", "Variable definitions"]);

    const noMaterialQuestion = "How do competing arguments define this concept?";
    const noMaterialConfig = {
      question: noMaterialQuestion,
      goal: "Save a provisional theoretical design until a primary text is selected.",
      briefVersionId: null,
      briefContext: null,
      selectedSources: [],
      userContext: "No local material was selected; do not claim a literature search was completed.",
    };
    const noMaterialRun = f.runs.create({
      requestId: "design-draft-no-material-run",
      projectSessionId: "design-runtime-synthetic",
      goal: `Propose an editable research design for: ${noMaterialQuestion}`,
      scope: scopeForDesignDraft(f.scope, noMaterialConfig, []),
    });
    f.runs.approve(noMaterialRun.id, noMaterialRun.revision, "synthetic-user");
    const noMaterialFence = f.runs.claim(noMaterialRun.id, "design-runtime-empty");
    const noMaterialBroker = new ToolBroker(f.runs, noMaterialFence);
    const noMaterialCandidate = {
      schemaVersion: "1.0.0",
      kind: "design_draft",
      workflowRevision: 1,
      candidate: designContent(noMaterialQuestion, null, null),
    };
    const noMaterialSaved = await noMaterialBroker.call("design-empty-save", "save_candidate", {
      name: "research-design.json",
      text: JSON.stringify(noMaterialCandidate),
      rootHandle: noMaterialRun.scope.candidateRootHandle,
      sources: [],
    });
    const noMaterialAgentCandidateId = (JSON.parse(noMaterialSaved.text) as { candidateId: string }).candidateId;
    expect(f.runs.finish(noMaterialFence).status).toBe("completed");
    const provisional = await designs.saveCandidate({
      runId: noMaterialRun.id,
      agentCandidateId: noMaterialAgentCandidateId,
      requestId: "design-empty-theory-snapshot",
    });
    expect(provisional.design.sourceRefs).toEqual([]);
    expect(provisional.design.bases.every(basis => basis.citations.length === 0)).toBe(true);
    expect(provisional.design.steps[0]?.missingInputs).toEqual(["Selected primary text"]);

    f.k.close();
    f.k = await openResearchDeliberationKernel(f.root, f.options);
    f.runs = await f.k.agentRuns(f.cap);
    const reopenedDesigns = new KernelDesigns(f.k.database, f.k.projectId);
    const reopenedSourced = reopenedDesigns.read({ candidateId: sourcedDesign.candidateId, draftId: sourcedDesign.draftId });
    const reopenedNoMaterial = reopenedDesigns.read({ candidateId: provisional.candidateId, draftId: provisional.draftId });
    expect(reopenedSourced.design.bases.find(basis => basis.kind === "source_fact")?.citations[0]).toEqual({ sourceKey, start: 0, end: quote.length, quote });
    expect(reopenedSourced.origin).toEqual({ runId: sourceRun.id, agentCandidateId });
    expect(reopenedNoMaterial.design.sourceRefs).toEqual([]);
    expect(reopenedNoMaterial.design.steps[0]?.missingInputs).toEqual(["Selected primary text"]);
    expect(JSON.parse(f.runs.candidateText(sourceRun.id, agentCandidateId))).toEqual(modelCandidate);
    expect(JSON.parse(f.runs.candidateText(noMaterialRun.id, noMaterialAgentCandidateId))).toEqual(noMaterialCandidate);
  } finally {
    f.k.close();
    await f.close();
  }
});
