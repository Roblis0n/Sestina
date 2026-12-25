import { expect, it } from "vitest";
import { AnalysisJobService, LOCAL_ANALYSIS_PROVIDER, ToolBroker } from "@sestina/application";
import { KernelDesigns, WORKFLOW_TOOL_LIMITS, kernelHash, type AgentScope } from "@sestina/core";
import { researchDesignSourceKey } from "@sestina/research";
import { agentFixture } from "./agent-fixture.js";

const sourceText = "A bounded interpretive claim and its limit. A counterexample may narrow the claim.";

function required<T>(value: T | null | undefined, label: string): T {
  if (value === null || value === undefined) throw Error(label);
  return value;
}

function capturedErrorCode(operation: () => unknown): unknown {
  try {
    operation();
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error) return error.code;
    return undefined;
  }
  return undefined;
}

function managedHost() {
  return {
    schemaVersion: "1.0.0" as const, product: "pi-cli" as const, version: "0.99.1",
    mode: "supervised_host" as const, executableDigest: kernelHash("synthetic-managed-pi-executable"),
    configDigest: kernelHash("synthetic-managed-pi-config"), credentialScope: "sestina_parent_lease" as const,
    retention: "host_managed_unknown" as const,
    execution: {
      schemaVersion: "2.0.0" as const, boundary: "windows_lpac_brokered_v1" as const,
      configurationId: "synthetic-design-provenance", requestedModel: "synthetic-model",
      runtimeDigest: kernelHash("synthetic-managed-pi-runtime"),
      network: { origin: "http://127.0.0.1:8123", maxConnections: 1, maxBytes: 2_097_152, maxDurationMs: 300_000 },
      authentication: { kind: "broker" as const, variable: "OPENAI_API_KEY" as const, credentialId: "synthetic-design-provenance", generation: 1 },
    },
  };
}

async function registerSource(f: Awaited<ReturnType<typeof agentFixture>>, requestId: string, name: string, text: string) {
  const candidate = await f.k.intakeMaterial({ requestId, name, mode: "text", text }, f.cap);
  const review = f.k.createReview(`Register ${name}`, f.cap);
  const ready = await f.k.skipAssessment(review.id, review.version, f.cap);
  const prepared = f.k.prepareEffect(ready.id, ready.version, { kind: "register_material", candidateId: candidate.id, reason: `Retain ${name} as a user-selected source.` }, f.cap);
  const effect = required(prepared.effectDraft, "design_source_review_effect_missing");
  f.k.commitEffect(prepared.id, prepared.version, effect.previewHash, required(effect.authorityCommandId, "design_source_authority_command_missing"), f.cap);
  const artifact = f.k.materials(f.cap).artifacts.find((item) => item.revisions.some((revision) => revision.managedMaterial?.candidateId === candidate.id));
  if (!artifact?.activeRevisionId) throw Error("design_secondary_source_missing");
  const fragmentId = f.k.readMaterialSource({ artifactId: artifact.id, revisionId: artifact.activeRevisionId }, f.cap).fragments[0]?.id;
  if (!fragmentId) throw Error("design_secondary_fragment_missing");
  const source = f.k.readMaterialSource({ artifactId: artifact.id, revisionId: artifact.activeRevisionId, fragmentId }, f.cap);
  const sourceRef = source.sourceRef, revisionId = sourceRef?.revisionId;
  if (!sourceRef || !revisionId) throw Error("design_secondary_source_ref_missing");
  return { ...sourceRef, revisionId };
}

function design(sourceKey: string, dependentSourceKey: string) {
  const quote = sourceText.slice(0, 43);
  return {
    researchQuestion: "How does the selected text bound its interpretive claim?",
    researchObject: "A bounded claim and its counterarguments in the selected text.",
    analysisUnit: "One passage-level claim, warrant, or counterexample.",
    proposedClaim: "The claim has a limited interpretive reach that contrary passages may narrow.",
    evidenceTests: {
      supports: ["A located passage states the claim and its warrant."],
      contradicts: ["A located contrary passage uses the same terms differently."],
      limits: ["One selected text cannot establish coverage of other sources."],
    },
    materials: {
      needed: ["The exact selected text with passage context."],
      available: ["One user-selected local text version."],
      missing: ["A second-year dataset, if the quantitative follow-up is retained."],
    },
    method: {
      name: "comparative argument analysis",
      rationale: "Compare claims, warrants, counterarguments, and stated boundaries without requiring a dataset.",
      conditions: ["Selected passages retain enough surrounding context."],
    },
    steps: [
      {
        id: "screen-selected-text", purpose: "Screen the selected text for located arguments and counterexamples.",
        inputs: ["The exact selected source version."], preconditions: ["The user confirms criteria in the existing screening workflow."],
        outputs: ["A source-linked screening candidate for user Review."], workflowKind: "screening", sourceKeys: [sourceKey],
        requiredInputs: ["The exact selected source version."], missingInputs: [], userDecisionsRequired: [],
        workflowConfig: { rules: { revision: 1, object: "Arguments in the selected text", time: "As stated in the selected source; otherwise unknown", region: "As stated in the selected source; otherwise unknown", materialTypes: "Primary text passages", include: "Passages with a located claim, warrant, or counterexample", exclude: "Passages without a relevant argument", confirmed: false }, previousRunId: null },
        briefFieldKeys: ["projectQuestion", "currentTask"],
      },
      {
        id: "quantitative-follow-up", purpose: "Describe second-year observations only if the user supplies that dataset.",
        inputs: ["Second-year dataset", "Variable definitions."], preconditions: ["The dataset is selected and its variables are documented."],
        outputs: ["A reproducible descriptive analysis result."], workflowKind: "analysis", sourceKeys: [],
        requiredInputs: ["Second-year dataset", "Variable definitions."], missingInputs: ["Second-year dataset", "Variable definitions."],
        userDecisionsRequired: [], workflowConfig: null, briefFieldKeys: ["projectQuestion", "currentTask"],
      },
      {
        id: "review-screening-output", dependsOn: ["screen-selected-text"],
        purpose: "Review the completed screening candidate before deciding whether to expand the source set.",
        inputs: ["The user-reviewed screening candidate."], preconditions: ["The screening step has a completed result."],
        outputs: ["A user-reviewed screening summary."], workflowKind: "screening",
        requiredInputs: ["The exact second selected text version."], missingInputs: [], userDecisionsRequired: [],
        sourceKeys: [dependentSourceKey],
        workflowConfig: { rules: { revision: 1, object: "Arguments in the selected text", time: "As stated in the selected source; otherwise unknown", region: "As stated in the selected source; otherwise unknown", materialTypes: "Primary text passages", include: "Passages with a located claim, warrant, or counterexample", exclude: "Passages without a relevant argument", confirmed: false }, previousRunId: null },
        briefFieldKeys: ["projectQuestion", "currentTask"],
      },
    ],
    expectedProducts: ["A bounded argument comparison with supporting and contrary evidence."],
    alternatives: ["Compare competing definitions before comparing stated audiences."],
    risks: ["A passage may be ambiguous without chapter context."],
    unknowns: ["The selected excerpt's representativeness is unknown."],
    nonGoals: ["Do not estimate population effects or infer causation from theoretical texts."],
    bases: [
      { kind: "source_fact", statement: "The approved source read contains a bounded claim; interpretation remains provisional.", citations: [{ sourceKey, start: 0, end: quote.length, quote }] },
      { kind: "user_setting", statement: "Keep the design interpretive and preserve contrary arguments.", citations: [] },
      { kind: "model_suggestion", statement: "Compare claims and warrants before expanding the source set.", citations: [] },
      { kind: "testable_hypothesis", statement: "A contrary passage may narrow the proposed interpretation.", citations: [] },
    ],
  };
}

function confirmedTaskScope(base: AgentScope, prepared: ReturnType<KernelDesigns["stepPrefill"]>): AgentScope {
  const workflow = structuredClone(prepared.prefill.workflow);
  if (workflow.kind === "screening") (workflow.config as { rules: { confirmed: boolean } }).rules.confirmed = true;
  return {
    ...base, provider: { ...base.provider, locality: "external" }, host: managedHost(),
    managedPi: { schemaVersion: "1.0.0", maxTokens: 200_000, maxDurationMs: 300_000 },
    toolLimits: WORKFLOW_TOOL_LIMITS,
    materials: prepared.prefill.materials.map((material) => ({ ...material, outbound: true })),
    context: { ...prepared.prefill.context, constraints: prepared.prefill.context.constraints.map((constraint) => ({ ...constraint, outbound: true })) },
    workflow, tools: ["read_source", "save_candidate"], designOrigin: prepared.origin,
  };
}

async function adoptThroughReview(f: Awaited<ReturnType<typeof agentFixture>>, designs: KernelDesigns, candidateId: string, draftId: string) {
  const reason = "Adopt the edited passage-level design through the existing Brief Review.";
  const preview = designs.adoptionPreview({ candidateId, draftId, reason });
  const prepared = await f.k.researchDesignPrepareAdoption({ candidateId, draftId, requestId: "design-provenance-adoption", payloadHash: preview.payloadHash, reason }, f.cap);
  const review = prepared.review, effect = review.effectDraft;
  if (!effect) throw Error("design_adoption_review_missing_effect");
  const receipt = f.k.commitEffect(review.id, review.version, effect.previewHash, required(effect.authorityCommandId, "design_adoption_authority_command_missing"), f.cap);
  return { receipt, preview, review };
}

it("creates a design-bound Results run from the selected statistics without granting raw materials", async () => {
  const records = [{ subject: "s1", group: "A", value: 2 }, { subject: "s2", group: "A", value: 4 }];
  const f = await agentFixture(false, JSON.stringify(records), "design-results.json");
  const analysis = new AnalysisJobService(f.runs);
  try {
    const material = required(f.scope.materials[0], "results_design_material_missing");
    const original = required(f.source.sourceRef, "results_design_source_missing");
    const source = { ...original, revisionId: required(original.revisionId, "results_design_revision_missing") };
    const sourceKey = researchDesignSourceKey(source);
    const analysisRun = f.runs.create({
      requestId: "results-design-statistics", projectSessionId: "results-design-session",
      goal: "Compute the selected descriptive statistics.",
      scope: {
        ...f.scope, materials: [{ ...material, outbound: true }], provider: LOCAL_ANALYSIS_PROVIDER,
        toolLimits: WORKFLOW_TOOL_LIMITS,
        workflow: { schemaVersion: "1.0.0", kind: "analysis", revision: 1, config: {
          sourceKey, format: "json", backend: "trusted_statistics",
          method: { schemaVersion: "1.0.0", id: "descriptive-statistics", version: "1.0.0", variables: { subject: "subject", group: "group", value: "value" }, missing: "exclude_value_keep_record", duplicates: "subject_group_value_keep_first", seed: 0 },
          dataDictionary: { subject: "Synthetic identifier", group: "Synthetic group", value: "Observed synthetic value" },
        } },
      },
    });
    f.runs.approve(analysisRun.id, analysisRun.revision, "synthetic-user");
    analysis.start(analysisRun.id);
    expect((await analysis.wait(analysisRun.id)).run.status).toBe("completed");
    const result = f.k.resultsSources({}, f.cap).sources.find(item => item.ref.runId === analysisRun.id);
    if (!result) throw Error("results_design_statistics_missing");
    const selected = f.k.resultsInput({ selectedSources: [result.ref], metrics: ["mean"], groups: ["A"], writingGoal: "Describe the observed synthetic values.", confirmed: true }, f.cap);
    const template = design(sourceKey, sourceKey);
    const designs = new KernelDesigns(f.k.database, f.k.projectId);
    const created = await designs.create({
      requestId: "results-design", question: template.researchQuestion,
      goal: "Describe the selected statistics.", userContext: "Synthetic local dataset.", selectedSources: [source],
      design: {
        ...template,
        bases: template.bases.filter(item => item.kind !== "source_fact"),
        steps: [{ ...template.steps[0], id: "write-results", workflowKind: "results_draft", sourceKeys: [sourceKey], workflowConfig: { ...selected.workflow.config, confirmed: false } }],
      },
    });
    const { receipt } = await adoptThroughReview(f, designs, created.candidateId, created.draftId);
    const prefill = designs.stepPrefill({ candidateId: created.candidateId, draftId: created.draftId, stepId: "write-results" });
    const input = {
      requestId: prefill.requestId, projectSessionId: "results-design-session", goal: prefill.prefill.goal,
      scope: { ...f.scope, materials: selected.materials, tools: ["read_result", "save_candidate"], toolLimits: WORKFLOW_TOOL_LIMITS, provider: LOCAL_ANALYSIS_PROVIDER, workflow: selected.workflow, context: prefill.prefill.context, designOrigin: prefill.origin },
    };
    const run = f.runs.create(input);
    expect(prefill.prefill.materials).toEqual([]);
    expect(prefill.prefill.sources).toEqual([source]);
    expect(prefill.prefill.outboundContext.sourceRefs).toEqual([source]);
    expect(run.scope.materials).toEqual([]);
    expect(run.scope.designOrigin).toMatchObject({ adoptionReceiptId: receipt.id, stepId: "write-results" });
    expect(f.runs.create(input).id).toBe(run.id);
    expect(designs.linkRun({ candidateId: created.candidateId, draftId: created.draftId, stepId: "write-results", requestId: prefill.requestId, runId: run.id }).runId).toBe(run.id);
    const approved = f.runs.approve(run.id, run.revision, "synthetic-user");
    expect(approved.scope.materials).toEqual([]);
    expect(approved.scope.tools).toEqual(["read_result", "save_candidate"]);
    expect(selected.outboundContext).toMatchObject({ rawInput: "not_included", code: "not_included", reproduction: "not_included" });

    const selectedSourceId = (selected.workflow.config as { selectedSources: { sourceId: string }[] }).selectedSources[0]?.sourceId;
    const broker = new ToolBroker(f.runs, f.runs.claim(run.id, "results-design-worker"));
    const page = await broker.call("results-design-read", "read_result", { sourceId: selectedSourceId, offset: 0, limit: 512 });
    expect(JSON.parse(page.text)).toMatchObject({ sourceId: selectedSourceId });

    // An existing task created by an older version may still carry the raw
    // source scope. A retry must return it before revalidating new prefill rules.
    const historicalPrefill = designs.stepPrefill({ candidateId: created.candidateId, draftId: created.draftId, stepId: "write-results", generation: 2 });
    const historicalInput = {
      ...input, requestId: historicalPrefill.requestId, goal: historicalPrefill.prefill.goal,
      scope: { ...input.scope, materials: [material], designOrigin: historicalPrefill.origin },
    };
    const historical = f.runs.repository.transaction(() => f.runs.repository.put({
      ...run, id: "run-results-design-history", requestId: historicalInput.requestId,
      inputHash: kernelHash(historicalInput), goal: historicalInput.goal,
      scope: { ...run.scope, materials: historicalInput.scope.materials, designOrigin: historicalPrefill.origin },
    }));
    expect(f.runs.create(historicalInput).id).toBe(historical.id);

    const stalePrefill = designs.stepPrefill({ candidateId: created.candidateId, draftId: created.draftId, stepId: "write-results", generation: 3 });
    const staleInput = { ...input, requestId: stalePrefill.requestId, goal: stalePrefill.prefill.goal, scope: { ...input.scope, designOrigin: stalePrefill.origin } };
    const analysisCurrent = f.runs.read(analysisRun.id);
    f.runs.repository.transaction(() => f.runs.repository.put({ ...analysisCurrent, revision: analysisCurrent.revision + 1, revocationEpoch: analysisCurrent.revocationEpoch + 1 }, analysisCurrent.revision));
    expect(capturedErrorCode(() => f.runs.create(staleInput))).toBe("grant_revoked");

    const revised = await f.k.intakeMaterial({ requestId: "results-design-source-v2", name: "design-results.json", mode: "text", text: JSON.stringify([...records, { subject: "s3", group: "A", value: 8 }]) }, f.cap);
    const appendReview = f.k.createReview("Update selected result source", f.cap);
    const ready = await f.k.skipAssessment(appendReview.id, appendReview.version, f.cap);
    const prepared = f.k.prepareEffect(ready.id, ready.version, { kind: "append_revision", candidateId: revised.id, artifactId: source.artifactId, expectedCurrentRevision: source.revisionId, reason: "Synthetic source revision." }, f.cap);
    const effect = required(prepared.effectDraft, "results_design_revision_missing");
    f.k.commitEffect(prepared.id, prepared.version, effect.previewHash, required(effect.authorityCommandId, "results_design_revision_authority_missing"), f.cap);
    expect(capturedErrorCode(() => f.runs.create(staleInput))).toBe("direction_stale");
    expect(f.runs.create(historicalInput).id).toBe(historical.id);
  } finally {
    await analysis.quiesce();
    await f.close();
  }
});

it("binds task creation to the adopted design and exact Brief, keeps one step waiting, and rejects changed-source starts", async () => {
  const f = await agentFixture(true, sourceText, "synthetic-primary-text.md");
  try {
    const maybeSourceRef = f.source.sourceRef, sourceRevisionId = maybeSourceRef?.revisionId;
    if (!maybeSourceRef || !sourceRevisionId) throw Error("design_source_fixture_missing");
    const sourceRef = { ...maybeSourceRef, revisionId: sourceRevisionId };
    const dependentSourceRef = await registerSource(f, "design-provenance-second-source", "synthetic-secondary-text.md", "A second primary text states a competing definition and its stated audience.");
    const sourceKey = researchDesignSourceKey(sourceRef), dependentSourceKey = researchDesignSourceKey(dependentSourceRef), designs = new KernelDesigns(f.k.database, f.k.projectId);
    const created = await designs.create({
      requestId: "design-provenance-user-edited",
      question: "How does the selected text bound its interpretive claim?",
      goal: "Develop a passage-level design and preserve contrary evidence.",
      userContext: "The user selected this local text and asked for an interpretive design.",
      selectedSources: [sourceRef, dependentSourceRef], design: { ...design(sourceKey, dependentSourceKey), sourceRefs: [sourceRef, dependentSourceRef] },
    });

    const { receipt, preview, review } = await adoptThroughReview(f, designs, created.candidateId, created.draftId);
    expect(preview.action).toBe("initialize_brief");
    expect(receipt.effectKind).toBe("patch_brief");
    const effectPreview = review.effectDraft?.preview as { objects?: { kind: string; after: unknown }[] } | undefined;
    const preparedBrief = effectPreview?.objects?.find((object) => object.kind === "brief")?.after;
    const recovered = new KernelDesigns(f.k.database, f.k.projectId).read({ candidateId: created.candidateId, draftId: created.draftId });
    expect(recovered.adoption?.receiptId).toBe(receipt.id);
    expect(recovered.adoption?.briefObject).toEqual(preparedBrief);
    const accepted = designs.read({ candidateId: created.candidateId, draftId: created.draftId });
    expect(accepted.adoption?.receiptId).toBe(receipt.id);
    expect(accepted.steps.map((step) => [step.step.id, step.status])).toEqual([
      ["screen-selected-text", "ready"], ["quantitative-follow-up", "waiting_material"],
      ["review-screening-output", "waiting_dependency"],
    ]);

    const first = designs.stepPrefill({ candidateId: created.candidateId, draftId: created.draftId, stepId: "screen-selected-text", generation: 1 });
    expect(first.origin).toMatchObject({
      candidateId: created.candidateId, draftId: created.draftId, adoptionReceiptId: receipt.id,
      briefVersionId: accepted.adoption?.briefVersionId, briefDigest: accepted.adoption?.briefDigest,
      stepId: "screen-selected-text", requestId: first.requestId,
    });
    expect(first.prefill.sources).toEqual([sourceRef]);
    expect(first.prefill.context.constraints).toEqual([
      expect.objectContaining({ kind: "brief", id: accepted.adoption?.briefId, version: accepted.adoption?.briefObjectVersion, contentHash: kernelHash(accepted.adoption?.briefObject), outbound: false }),
    ]);
    expect(first.prefill.outboundContext).toMatchObject({
      adoptionReceiptId: receipt.id, briefVersionId: accepted.adoption?.briefVersionId,
      briefDigest: accepted.adoption?.briefDigest, sourceRefs: [sourceRef],
    });

    const input = {
      requestId: first.requestId, projectSessionId: "design-provenance-session",
      goal: first.prefill.goal, scope: confirmedTaskScope(f.scope, first),
    };
    const run = f.runs.create(input);
    expect(run.status).toBe("draft");
    const grant = f.runs.approve(run.id, run.revision, "synthetic-user");
    expect(grant.scope.designOrigin).toEqual(first.origin);
    const adopted = accepted.adoption;
    if (!adopted) throw Error("design_adoption_recovery_missing");
    const acceptedContext = f.runs.context(run.id);
    expect(acceptedContext.included).toContainEqual(expect.objectContaining({
      kind: "constraint", id: adopted.briefId, version: adopted.briefObjectVersion,
      content: adopted.briefObject, authority: "canonical",
    }));
    expect(f.runs.create(input).id).toBe(run.id);
    expect(f.runs.read(run.id).scope.materials).toEqual(first.prefill.materials.map((material) => ({ ...material, outbound: true })));
    expect(f.runs.read(run.id).scope.context?.constraints).toEqual(input.scope.context?.constraints);
    expect(designs.linkRun({ candidateId: created.candidateId, draftId: created.draftId, stepId: "screen-selected-text", requestId: first.requestId, runId: run.id }).status).toBe("authorized");

    const broker = new ToolBroker(f.runs, f.runs.claim(run.id, "design-provenance-runtime"));
    const material = required(f.runs.read(run.id).scope.materials[0], "design_run_material_missing");
    const fragmentId = required(material.fragmentIds[0], "design_run_fragment_missing");
    const read = await broker.call("design-screen-read", "read_source", {
      artifactId: material.artifactId, revisionId: material.revisionId, fragmentId, offset: 0, limit: 6_000,
    });
    const page = JSON.parse(read.text) as { text: string; sourceKey: string };
    const screening = await broker.call("design-screen-save", "save_candidate", {
      name: "screening-result.json",
      text: JSON.stringify({
        schemaVersion: "1.0.0", kind: "screening", workflowRevision: 1, rulesRevision: 1,
        rows: [{ id: material.artifactId, status: "include_candidate", reason: "The selected passage contains a bounded argument for user review.", citations: [{ sourceKey: page.sourceKey, start: 0, end: page.text.length, quote: page.text }], unverified: [], inference: "not_applicable" }],
      }),
      rootHandle: f.runs.read(run.id).scope.candidateRootHandle,
      sources: [page.sourceKey],
    });
    const screeningCandidateId = (JSON.parse(screening.text) as { candidateId: string }).candidateId;
    f.runs.workflowDecide({
      runId: run.id, candidateId: screeningCandidateId, rowIds: [material.artifactId], decision: "include",
      reason: "The user confirms the bounded passage is relevant to the step's screening criterion.",
      requestId: "design-screening-user-decision", expectedRevision: 0,
    }, "synthetic-user");
    expect(f.runs.finish(broker.fence).status).toBe("completed");
    expect(new KernelDesigns(f.k.database, f.k.projectId).read({ candidateId: created.candidateId, draftId: created.draftId }).steps.find((step) => step.step.id === "review-screening-output")?.status).toBe("ready");

    const second = designs.stepPrefill({ candidateId: created.candidateId, draftId: created.draftId, stepId: "screen-selected-text", generation: 2 });
    const secondRun = f.runs.create({
      requestId: second.requestId, projectSessionId: "design-provenance-session",
      goal: second.prefill.goal, scope: confirmedTaskScope(f.scope, second),
    });
    expect(secondRun.id).not.toBe(run.id);
    expect(secondRun.scope.designOrigin?.requestId).toBe(second.requestId);

    const stale = designs.stepPrefill({ candidateId: created.candidateId, draftId: created.draftId, stepId: "screen-selected-text", generation: 3 });
    const revised = await f.k.intakeMaterial({
      requestId: "design-provenance-source-v2", name: "synthetic-primary-text.md", mode: "text",
      text: "A revised interpretive claim. The revised text changes the passage and its counterexample.",
    }, f.cap);
    const appendReview = f.k.createReview("Append a new version of the selected synthetic text", f.cap);
    const ready = await f.k.skipAssessment(appendReview.id, appendReview.version, f.cap);
    const prepared = f.k.prepareEffect(ready.id, ready.version, {
      kind: "append_revision", candidateId: revised.id, artifactId: sourceRef.artifactId,
      expectedCurrentRevision: sourceRef.revisionId, reason: "Synthetic source update for provenance validation.",
    }, f.cap);
    const effect = required(prepared.effectDraft, "design_revision_effect_missing");
    f.k.commitEffect(prepared.id, prepared.version, effect.previewHash, required(effect.authorityCommandId, "design_revision_authority_command_missing"), f.cap);

    const count = f.runs.list().length;
    const staleRunCode = capturedErrorCode(() => f.runs.create({
      requestId: stale.requestId, projectSessionId: "design-provenance-session",
      goal: stale.prefill.goal, scope: confirmedTaskScope(f.scope, stale),
    }));
    expect(staleRunCode).toBe("direction_stale");
    expect(f.runs.list()).toHaveLength(count);
    const stalePrefillCode = capturedErrorCode(() => designs.stepPrefill({ candidateId: created.candidateId, draftId: created.draftId, stepId: "screen-selected-text", generation: 4 }));
    expect(stalePrefillCode).toBe("direction_stale");

    const historical = f.runs.read(run.id);
    expect(historical.scope.designOrigin).toEqual(first.origin);
    expect(historical.scope.materials).toEqual(first.prefill.materials.map((material) => ({ ...material, outbound: true })));
    expect(historical.scope.context?.constraints).toEqual(input.scope.context?.constraints);
    const reopened = new KernelDesigns(f.k.database, f.k.projectId).read({ candidateId: created.candidateId, draftId: created.draftId });
    expect(reopened.adoption?.receiptId).toBe(receipt.id);
    expect(reopened.steps.find((step) => step.step.id === "screen-selected-text")?.status).toBe("stale");
    expect(reopened.steps.find((step) => step.step.id === "screen-selected-text")?.runs.map((item) => item.runId)).toContain(run.id);
    expect(reopened.steps.find((step) => step.step.id === "screen-selected-text")?.runs.map((item) => item.runId)).toContain(secondRun.id);
    expect(reopened.steps.find((step) => step.step.id === "review-screening-output")?.status).toBe("waiting_dependency");

    const liveBrief = f.k.brief(f.cap).brief;
    if (!liveBrief?.currentVersionId) throw Error("design_live_brief_missing");
    const editReview = f.k.createReview("Edit Brief after a callback-lost design adoption", f.cap);
    const editReady = await f.k.skipAssessment(editReview.id, editReview.version, f.cap);
    const editPrepared = f.k.prepareEffect(editReady.id, editReady.version, {
      kind: "patch_brief", targetId: liveBrief.id, expectedVersion: liveBrief.version,
      baseVersionId: liveBrief.currentVersionId,
      changes: { currentTask: "A later task edit that must not rewrite the approved Run context." },
      reason: "Synthetic later Brief edit for exact context snapshot coverage.",
    }, f.cap);
    const editEffect = required(editPrepared.effectDraft, "design_live_edit_effect_missing");
    f.k.commitEffect(editPrepared.id, editPrepared.version, editEffect.previewHash, required(editEffect.authorityCommandId, "design_live_edit_authority_command_missing"), f.cap);
    expect(f.runs.context(run.id).included).toContainEqual(expect.objectContaining({
      kind: "constraint", id: adopted.briefId, version: adopted.briefObjectVersion,
      content: adopted.briefObject, authority: "canonical",
    }));
  } finally {
    f.k.close();
    await f.close();
  }
});
