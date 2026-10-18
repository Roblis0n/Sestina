import { describe, expect, it } from "vitest";
import {
  decodeResearchDesignAdoptionPreview,
  decodeResearchDesignList,
  decodeResearchDesignStepPrefill,
  projectResearchDesignComparison,
} from "../client/src/api/research-design-dto.js";
import { decodeWorkflowInput } from "../client/src/api/workflow-dto.js";

const candidate = {
  sourceRefs: [],
  researchQuestion: "",
  researchObject: "",
  analysisUnit: "",
  proposedClaim: "",
  evidenceTests: { supports: [], contradicts: [], limits: [] },
  materials: { needed: ["source text"], available: [], missing: ["source text"] },
  method: { name: "interpretive reading", rationale: "", conditions: [], unsupportedReason: "No supported executor" },
  steps: [{ id: "matrix", purpose: "Build a source matrix", inputs: [], preconditions: [], outputs: ["matrix"], workflowKind: "evidence_matrix", sourceKeys: [], requiredInputs: ["selected source"], missingInputs: ["selected source"], userDecisionsRequired: [], workflowConfig: {}, briefFieldKeys: ["projectQuestion", "currentTask"] }],
  expectedProducts: [], alternatives: [], risks: [], unknowns: ["The source set is not yet selected"], nonGoals: [],
  bases: [{ kind: "user_setting", statement: "", citations: [] }],
};

const view = {
  candidateId: "rdc_test",
  draftId: "rdd_test",
  design: candidate,
  question: "",
  goal: "",
  userContext: "",
  briefBasis: { versionId: null, digest: null, version: null },
  origin: null,
  pendingReview: null,
  adoption: null,
  steps: [{ step: candidate.steps[0], status: "waiting_user", reasons: ["Adopt the design first"], staleFields: [], runs: [] }],
  staleReasons: [],
};

describe("research design API projections", () => {
  it("keeps an empty-material theory draft and its blocked step explicit", () => {
    expect(decodeResearchDesignList({ designs: [view] }).designs[0]).toMatchObject({
      design: { researchQuestion: "", method: { name: "interpretive reading" }, sourceRefs: [] },
      steps: [{ status: "waiting_user", runs: [] }],
    });
  });

  it("rejects invented readiness states and prefill material identities", () => {
    expect(() => decodeResearchDesignList({ designs: [{ ...view, steps: [{ ...view.steps[0], status: "completed" }] }] })).toThrow("invalid_research_design");
    expect(() => decodeResearchDesignStepPrefill({
      requestId: "request-1",
      origin: { candidateId: "rdc_test", draftId: "rdd_test", stepId: "matrix", requestId: "request-1" },
      prefill: { workflow: { schemaVersion: "1.0.0", kind: "evidence_matrix", revision: 1, config: {} }, materials: [{ artifactId: "artifact-1", revisionId: "revision-1", fragmentIds: [], contentHash: "digest", permissionVersion: 1, outbound: true },], goal: "Build a matrix", expectedProducts: ["matrix"], sources: [], outboundContext: {} },
    })).toThrow("invalid_research_design");
  });

  it("preserves the frozen adopted Brief context and allows only explicit outbound approval", () => {
    const context = {
      schemaVersion: "1.0.0",
      memories: [],
      constraints: [{ kind: "brief", id: "brief_test", version: 2, contentHash: "a".repeat(64), outbound: false }],
      retention: "candidates_only",
      compression: "deterministic",
      maxBytes: 65536,
    };
    const prefill = decodeResearchDesignStepPrefill({
      requestId: "request-1",
      origin: { candidateId: "rdc_test", draftId: "rdd_test", stepId: "matrix", requestId: "request-1" },
      prefill: {
        workflow: { schemaVersion: "1.0.0", kind: "evidence_matrix", revision: 1, config: {} },
        materials: [], goal: "Build a matrix", expectedProducts: ["matrix"], sources: [], outboundContext: {}, context,
      },
    });
    expect(prefill.prefill.context).toEqual(context);
    expect(() => decodeResearchDesignStepPrefill({
      requestId: "request-1",
      origin: { candidateId: "rdc_test", draftId: "rdd_test", stepId: "matrix", requestId: "request-1" },
      prefill: {
        workflow: { schemaVersion: "1.0.0", kind: "evidence_matrix", revision: 1, config: {} },
        materials: [], goal: "Build a matrix", expectedProducts: ["matrix"], sources: [], outboundContext: {},
        context: { ...context, constraints: [{ ...context.constraints[0], contentHash: "bad" }] },
      },
    })).toThrow("invalid_research_design");
  });

  it("accepts unconfirmed screening prefill while retaining an explicit user confirmation field", () => {
    const workflow = decodeWorkflowInput({
      schemaVersion: "1.0.0", kind: "screening", revision: 1,
      config: {
        rules: { revision: 1, object: "", time: "", region: "", materialTypes: "", include: "", exclude: "", confirmed: false },
        previousRunId: null,
      },
    });
    expect(workflow.kind === "screening" && workflow.config.rules.confirmed).toBe(false);
  });

  it("accepts an initialize Brief preview without a prior version", () => {
    const preview = decodeResearchDesignAdoptionPreview({
      action: "initialize_brief",
      payload: { kind: "patch_brief", mode: "initialize", fields: {} },
      payloadHash: "b".repeat(64),
      baseBriefVersionId: null,
      before: null,
      after: { projectQuestion: "A provisional research question" },
    });
    expect(preview.before).toBeNull();
    expect(preview.after.projectQuestion).toBe("A provisional research question");
  });

  it("projects a complete side-by-side comparison without dropping long text or exact source revisions", () => {
    const longRisk = "Important limitation ".repeat(80);
    const current = {
      ...candidate,
      researchQuestion: "Question A",
      materials: { ...candidate.materials, missing: ["interview transcripts"] },
      risks: [longRisk],
      sourceRefs: [{ schemaVersion: "1.0.0", projectId: "project-test", artifactId: "artifact-a", revisionId: "revision-7", digest: "a".repeat(64), originalDigest: "b".repeat(64), fragmentId: "fragment-1", locator: { kind: "text", start: 0, end: 20 }, availability: "parsed" as const, permissionVersion: 1 }],
    };
    const compared = {
      ...candidate,
      researchQuestion: "Question B",
      materials: { ...candidate.materials, missing: ["archival records"] },
      steps: [{ ...candidate.steps[0], id: "analysis", workflowKind: "analysis" as const }],
      sourceRefs: [{ schemaVersion: "1.0.0", projectId: "project-test", artifactId: "artifact-a", revisionId: "revision-8", digest: "c".repeat(64), originalDigest: "d".repeat(64), fragmentId: "fragment-2", locator: { kind: "text", start: 21, end: 40 }, availability: "parsed" as const, permissionVersion: 1 }],
    };
    const rows = projectResearchDesignComparison(current, compared);
    expect(rows.find((row) => row.key === "question")).toMatchObject({ current: "Question A", compared: "Question B" });
    expect(rows.find((row) => row.key === "risksAndUnknowns")?.current).toContain(longRisk);
    expect(rows.find((row) => row.key === "materialGaps")?.current).toContain("interview transcripts");
    expect(rows.find((row) => row.key === "steps")?.compared).toContain("analysis");
    expect(rows.find((row) => row.key === "sourceVersions")?.current).toContain("revision-7");
    expect(rows.find((row) => row.key === "sourceVersions")?.compared).toContain("revision-8");
  });
});
