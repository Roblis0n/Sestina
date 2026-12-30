import { expect, it } from "vitest";
import { ToolBroker } from "@sestina/application";
import { KernelDesigns, WORKFLOW_TOOL_LIMITS, kernelHash } from "@sestina/core";
import { agentFixture } from "./agent-fixture.js";

async function initializeBrief(f: Awaited<ReturnType<typeof agentFixture>>) {
  const fields = {
    projectQuestion: "What did the original project ask?",
    currentTask: "Preserve the initial scope while refining the question.",
    currentStage: "",
    targetArtifacts: [],
    fixedDecisions: [],
    allowedChanges: [],
    forbiddenChanges: [],
    expectedDeltas: [],
    evidenceBoundaries: [{
      id: "",
      statement: "Do not infer causation from theoretical texts.",
      scope: { target: { kind: "project_path", relativePath: "." }, operations: ["add", "rewrite"] },
      forbiddenInferenceKinds: [],
    }],
    explicitNonGoals: ["Do not generalize beyond the selected theoretical texts."],
  };
  const sections = Object.fromEntries(
    [...Object.keys(fields), "knownUnknowns", "acceptedDecisions", "evidenceThresholds"].map((key) => [
      key,
      { status: ["projectQuestion", "currentTask", "evidenceBoundaries", "explicitNonGoals"].includes(key) ? "provided" : "not_provided" },
    ]),
  );
  const review = f.k.createReview("Initialize the existing research Brief", f.cap);
  const ready = await f.k.skipAssessment(review.id, review.version, f.cap);
  const prepared = f.k.prepareEffect(ready.id, ready.version, {
    kind: "patch_brief",
    mode: "initialize",
    fields: {
      ...fields,
      progressive: { schemaVersion: "2.0.0", sections, knownUnknowns: [], acceptedDecisions: [], evidenceThresholds: [] },
    },
    reason: "Create the baseline that the changed research question will formally replace.",
  }, f.cap);
  const effect = prepared.effectDraft;
  if (!effect?.authorityCommandId) throw Error("design_initial_brief_effect_missing");
  f.k.commitEffect(prepared.id, prepared.version, effect.previewHash, effect.authorityCommandId, f.cap);
}

function managedHost() {
  return {
    schemaVersion: "1.0.0" as const,
    product: "pi-cli" as const,
    version: "1.12.0",
    mode: "supervised_host" as const,
    executableDigest: kernelHash("synthetic-design-core-managed-pi"),
    configDigest: kernelHash("synthetic-design-core-pi-config"),
    credentialScope: "sestina_parent_lease" as const,
    retention: "host_managed_unknown" as const,
    execution: {
      schemaVersion: "2.0.0" as const,
      boundary: "windows_lpac_brokered_v1" as const,
      configurationId: "synthetic-design-core",
      requestedModel: "synthetic-model",
      runtimeDigest: kernelHash("synthetic-design-core-pi-runtime"),
      network: { origin: "http://127.0.0.1:8123", maxConnections: 1, maxBytes: 2_097_152, maxDurationMs: 300_000 },
      authentication: { kind: "broker" as const, variable: "OPENAI_API_KEY" as const, credentialId: "synthetic-design-core", generation: 1 },
    },
  };
}

const theoreticalDesign = {
  researchQuestion: "How does the concept change across the selected arguments?",
  researchObject: "The arguments in the locally selected theoretical texts.",
  analysisUnit: "A bounded passage-level argument.",
  proposedClaim: "The concept changes when its assumed audience changes.",
  evidenceTests: {
    supports: ["A passage explicitly changes the named audience."],
    contradicts: ["The same definition remains stable across audiences."],
    limits: ["The selected texts cannot establish use outside their stated context."],
  },
  materials: {
    needed: ["Primary theoretical texts."],
    available: [],
    missing: ["The primary text has not been selected."],
  },
  method: {
    name: "comparative argument analysis",
    rationale: "Compare the claim, warrant, and stated audience in each passage.",
    conditions: ["Passages must preserve enough surrounding text to interpret the argument."],
    unsupportedReason: "No selected primary text is available yet, so this theoretical comparison cannot be executed in-app.",
  },
  steps: [
    {
      id: "compare-arguments",
      purpose: "Compare selected passages and record supporting and contrary arguments.",
      inputs: ["Selected theoretical texts"],
      preconditions: ["A primary text is selected"],
      outputs: ["A source-linked argument comparison"],
      workflowKind: null,
      sourceKeys: [],
      requiredInputs: ["primary_text"],
      missingInputs: ["primary_text"],
      userDecisionsRequired: [],
      workflowConfig: null,
      briefFieldKeys: ["projectQuestion", "currentTask"],
    },
  ],
  expectedProducts: ["A bounded comparative argument memo."],
  alternatives: ["Compare competing definitions before comparing audiences."],
  risks: ["A passage may be ambiguous without the full chapter."],
  unknowns: ["Whether a complete primary text is available locally."],
  nonGoals: ["Estimating population effects or making causal claims."],
  bases: [
    {
      kind: "user_setting",
      statement: "This is a theoretical project and should not be forced into a statistics workflow.",
      citations: [],
    },
    {
      kind: "testable_hypothesis",
      statement: "The concept changes when its assumed audience changes.",
      citations: [],
    },
  ],
};

it("persists an editable theoretical design with no materials and leaves material needs unknown", async () => {
  const f = await agentFixture();
  try {
    const designs = new KernelDesigns(f.k.database, f.k.projectId);
    const created = await designs.create({
      requestId: "design-theory-without-materials",
      question: theoreticalDesign.researchQuestion,
      goal: "Develop a bounded theoretical argument comparison.",
      userContext: "Theory-only; local materials are not selected yet.",
      selectedSources: [],
      design: theoreticalDesign,
    });
    expect(created.design.method.name).toBe("comparative argument analysis");
    expect(created.design.sourceRefs).toEqual([]);
    expect(created.design.steps[0]?.missingInputs).toEqual(["primary_text"]);

    const reopened = new KernelDesigns(f.k.database, f.k.projectId).read({
      candidateId: created.candidateId,
    });
    expect(reopened.draftId).toBe(created.draftId);
    expect(reopened.design).toEqual(created.design);
    expect(reopened.userContext).toContain("Theory-only");
    expect(reopened.adoption).toBeNull();
  } finally {
    await f.close();
  }
});

it("does not treat an invented material reference as a grounded design source", async () => {
  const f = await agentFixture();
  try {
    const designs = new KernelDesigns(f.k.database, f.k.projectId);
    await expect(
      designs.create({
        requestId: "design-rejects-invented-source",
        question: theoreticalDesign.researchQuestion,
        goal: "Compare selected passages.",
        userContext: "",
        selectedSources: [
          {
            schemaVersion: "1.0.0",
            projectId: f.k.projectId,
            artifactId: `rart_${"0".repeat(26)}`,
            revisionId: `rrev_${"1".repeat(26)}`,
            digest: "a".repeat(64),
            originalDigest: "b".repeat(64),
            fragmentId: "frag_missing",
            locator: { kind: "text", start: 0, end: 1 },
            availability: "parsed",
            permissionVersion: 1,
          },
        ],
        design: theoreticalDesign,
      }),
    ).rejects.toThrow();
  } finally {
    await f.close();
  }
});

it("requires a real Review receipt for direction changes and commits the question with its design fields atomically", async () => {
  const f = await agentFixture();
  try {
    await initializeBrief(f);
    const designs = new KernelDesigns(f.k.database, f.k.projectId);
    const newQuestion = "How do the selected arguments change the concept's stated audience?";
    const design = structuredClone(theoreticalDesign);
    design.researchQuestion = newQuestion;
    const created = await designs.create({
      requestId: "design-formal-direction-change",
      question: newQuestion,
      goal: "Compare the stated audience and boundaries in the selected arguments.",
      userContext: "The user explicitly changed the formal research question.",
      selectedSources: [],
      design,
    });
    const reason = "Adopt the new research question and its linked design fields.";
    const preview = designs.adoptionPreview({ candidateId: created.candidateId, draftId: created.draftId, reason });
    expect(preview.action).toBe("formal_direction_change");
    expect(preview.payload.kind).toBe("formal_direction_change");
    if (preview.payload.kind !== "formal_direction_change") throw Error("design_direction_change_downgraded_to_patch");
    expect(preview.payload.newQuestion).toBe(newQuestion);
    const changes = preview.payload.changes;
    if (!changes) throw Error("design_direction_change_supplemental_fields_missing");
    expect(changes.currentTask).toContain("Compare the stated audience and boundaries");
    expect(preview.after).toMatchObject({ projectQuestion: newQuestion, currentTask: changes.currentTask });

    const prepared = await f.k.researchDesignPrepareAdoption({
      candidateId: created.candidateId, draftId: created.draftId,
      requestId: "design-formal-direction-review", payloadHash: preview.payloadHash, reason,
    }, f.cap);
    const review = prepared.review;
    const effect = review.effectDraft;
    if (!effect?.authorityCommandId) throw Error("design_direction_review_effect_missing");
    expect(effect.effectKind).toBe("formal_direction_change");
    expect(effect.payload).toEqual(preview.payload);
    expect(designs.read({ candidateId: created.candidateId, draftId: created.draftId }).adoption).toBeNull();

    const fakeReceipt = await f.k.researchDesignRecordAdoption({
      candidateId: created.candidateId, draftId: created.draftId, receiptId: "rrcp_not_committed",
    }, f.cap).then(() => null, (error: unknown) => error as { code?: string });
    expect(fakeReceipt).toMatchObject({ code: "receipt_missing" });
    expect(designs.read({ candidateId: created.candidateId, draftId: created.draftId }).adoption).toBeNull();

    const receipt = f.k.commitEffect(review.id, review.version, effect.previewHash, effect.authorityCommandId, f.cap);
    expect(receipt.effectKind).toBe("formal_direction_change");
    expect(receipt.resultingObjects.filter((object) => object.kind === "brief")).toHaveLength(1);
    const briefRef = receipt.resultingObjects.find((object) => object.kind === "brief");
    const committedBrief = f.k.brief(f.cap);
    const active = committedBrief.active;
    if (!briefRef || !active || !committedBrief.brief) throw Error("design_formal_brief_receipt_missing");
    expect(briefRef).toMatchObject({ id: committedBrief.brief.id, version: committedBrief.brief.version });
    expect(active.projectQuestion).toBe(newQuestion);
    expect(active.explicitNonGoals).toContain("Do not generalize beyond the selected theoretical texts.");
    expect(active.explicitNonGoals).toContain("Estimating population effects or making causal claims.");
    expect(active.evidenceBoundaries.some((boundary) => boundary.statement === "Do not infer causation from theoretical texts.")).toBe(true);
    expect(active.currentTask).toContain("Compare the stated audience and boundaries");

    await f.k.researchDesignRecordAdoption({ candidateId: created.candidateId, draftId: created.draftId, receiptId: receipt.id }, f.cap);
    const adopted = new KernelDesigns(f.k.database, f.k.projectId).read({ candidateId: created.candidateId, draftId: created.draftId });
    expect(adopted.adoption?.receiptId).toBe(receipt.id);
    expect(adopted.adoption?.briefVersion.projectQuestion).toBe(newQuestion);
  } finally {
    await f.close();
  }
});

it("reloading the same model candidate returns the author's latest saved text", async () => {
  const f = await agentFixture();
  try {
    const question = theoreticalDesign.researchQuestion;
    const goal = "Save a provisional theory-only design until a primary text is selected.";
    const config = { question, goal, briefVersionId: null, briefContext: null, selectedSources: [], userContext: "Initial model context." };
    const run = f.runs.create({
      requestId: "design-model-candidate-repeat",
      projectSessionId: "design-model-repeat-session",
      goal: `Propose an editable research design for: ${question}`,
      scope: {
        ...f.scope,
        provider: { ...f.scope.provider, locality: "external" },
        host: managedHost(),
        managedPi: { schemaVersion: "1.0.0", maxTokens: 200_000, maxDurationMs: 300_000 },
        materials: [],
        tools: ["read_source", "save_candidate"],
        toolLimits: WORKFLOW_TOOL_LIMITS,
        workflow: { schemaVersion: "1.0.0", kind: "design_draft", revision: 1, config },
      },
    });
    f.runs.approve(run.id, run.revision, "synthetic-user");
    const fence = f.runs.claim(run.id, "design-model-repeat-runtime");
    const broker = new ToolBroker(f.runs, fence);
    const modelPayload = {
      schemaVersion: "1.0.0",
      kind: "design_draft",
      workflowRevision: 1,
      candidate: structuredClone(theoreticalDesign),
    };
    const saved = await broker.call("design-model-repeat-save", "save_candidate", {
      name: "research-design.json",
      text: JSON.stringify(modelPayload),
      rootHandle: run.scope.candidateRootHandle,
      sources: [],
    });
    const agentCandidateId = (JSON.parse(saved.text) as { candidateId: string }).candidateId;
    expect(f.runs.finish(fence).status).toBe("completed");

    const designs = new KernelDesigns(f.k.database, f.k.projectId);
    const loaded = await designs.saveCandidate({ runId: run.id, agentCandidateId, requestId: "design-model-load-first" });
    const authored = {
      ...structuredClone(loaded.design),
      proposedClaim: "The author's revised claim narrows the comparison to audience changes stated in the text.",
      alternatives: [...loaded.design.alternatives, "Test the interpretation against an explicitly contrary passage."],
    };
    const edited = await designs.save({
      candidateId: loaded.candidateId,
      draftId: loaded.draftId,
      requestId: "design-model-author-edit",
      question,
      goal,
      userContext: "Initial model context. The author added this framing after generation.",
      selectedSources: [],
      design: authored,
    });

    const reloaded = await designs.saveCandidate({
      runId: run.id,
      agentCandidateId,
      requestId: "design-model-load-repeat",
      candidateId: loaded.candidateId,
      draftId: loaded.draftId,
    });
    expect(reloaded.draftId).toBe(edited.draftId);
    expect(reloaded.design.proposedClaim).toBe(authored.proposedClaim);
    expect(reloaded.design.alternatives).toEqual(authored.alternatives);
    expect(reloaded.userContext).toBe("Initial model context. The author added this framing after generation.");
    expect(f.runs.candidateText(run.id, agentCandidateId)).toBe(JSON.stringify(modelPayload));
  } finally {
    await f.close();
  }
});
