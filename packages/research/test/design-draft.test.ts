import { describe, expect, it } from "vitest";
import {
  assertDesignDraftCitationPages,
  assertDesignDraftSources,
  parseDesignDraftPayload,
  parseResearchDesignCandidate,
  researchDesignSourceKey,
} from "../src/kernel/design.js";
import { parseWorkflowInput } from "../src/kernel/workflows.js";

const noMaterialCandidate = {
  researchQuestion: "How should this interpretive claim be bounded?",
  researchObject: "The argument in the selected theoretical text",
  analysisUnit: "A proposition and its supporting argument",
  proposedClaim: "The claim may hold only under the stated conceptual conditions.",
  evidenceTests: {
    supports: ["The source's argument entails the claim under those conditions."],
    contradicts: ["A counterexample satisfies the conditions but violates the claim."],
    limits: ["The source leaves an essential term undefined."],
  },
  materials: {
    needed: ["Primary text and relevant counterarguments"],
    available: [],
    missing: ["Primary text has not been selected or read."],
  },
  method: {
    name: "Conceptual argument analysis",
    rationale: "Compare the proposition with its premises and counterexamples.",
    conditions: ["Obtain the source text and identify the author's definitions."],
    unsupportedReason: "The application has no theory-analysis executor.",
  },
  steps: [
    {
      id: "read-primary-text",
      purpose: "Locate premises, definitions, and counterexamples.",
      inputs: ["Primary text"],
      preconditions: ["Primary text is selected and available."],
      outputs: ["Located argument map"],
      workflowKind: null,
      sourceKeys: [],
      requiredInputs: ["Primary text"],
      missingInputs: ["Primary text"],
      userDecisionsRequired: [],
      workflowConfig: null,
      briefFieldKeys: ["projectQuestion", "currentTask"],
    },
  ],
  expectedProducts: ["A bounded argument map"],
  alternatives: ["Compare a rival interpretation of the key concept."],
  risks: ["The available text may omit context needed to interpret the claim."],
  unknowns: ["Whether a relevant counterexample exists."],
  nonGoals: ["Estimating prevalence in a population."],
  bases: [
    {
      kind: "user_setting",
      statement: "The user wants a theory-focused project.",
      citations: [],
    },
    {
      kind: "model_suggestion",
      statement: "Compare the proposition with its premises and counterexamples.",
      citations: [],
    },
    {
      kind: "testable_hypothesis",
      statement: "The interpretation may hold only under narrower conditions.",
      citations: [],
    },
  ],
};
const selectedRef = {
  schemaVersion: "1.0.0",
  projectId: "rprj_00000000000000000000000000",
  artifactId: "rart_00000000000000000000000001",
  revisionId: "rrev_00000000000000000000000001",
  digest: "a".repeat(64),
  originalDigest: "b".repeat(64),
  fragmentId: "fragment-1",
  locator: { kind: "text", start: 0, end: 14 },
  availability: "parsed",
  permissionVersion: 1,
};

describe("research design draft contracts", () => {
  it("allows a theory design with no materials while keeping missing evidence unknown", () => {
    const parsed = parseDesignDraftPayload({
      schemaVersion: "1.0.0",
      kind: "design_draft",
      workflowRevision: 1,
      candidate: noMaterialCandidate,
    });
    expect(parsed.candidate.materials.available).toEqual([]);
    expect(parsed.candidate.materials.missing).toContain(
      "Primary text has not been selected or read.",
    );
    expect(parsed.candidate.steps[0]?.workflowKind).toBeNull();
    expect(parsed.candidate.steps[0]?.missingInputs).toContain("Primary text");
  });

  it("rejects source facts without citations and executable steps without a workflow", () => {
    expect(() =>
      parseDesignDraftPayload({
        schemaVersion: "1.0.0",
        kind: "design_draft",
        workflowRevision: 1,
        candidate: {
          ...noMaterialCandidate,
          bases: [
            {
              kind: "source_fact",
              statement: "The source establishes a particular premise.",
              citations: [],
            },
          ],
        },
      }),
    ).toThrow();
    expect(() =>
      parseDesignDraftPayload({
        schemaVersion: "1.0.0",
        kind: "design_draft",
        workflowRevision: 1,
        candidate: {
          ...noMaterialCandidate,
          steps: [
            {
              ...noMaterialCandidate.steps[0],
              workflowKind: null,
              workflowConfig: { kind: "screening" },
            },
          ],
        },
      }),
    ).toThrow();
  });

  it("allows empty source scope only for design drafting and freezes outbound context", () => {
    const workflow = parseWorkflowInput({
      schemaVersion: "1.0.0",
      kind: "design_draft",
      revision: 1,
      config: {
        question: "How should this interpretive claim be bounded?",
        goal: "Compare the claim against its premises and counterexamples.",
        briefVersionId: null,
        briefContext: null,
        selectedSources: [],
        userContext: "Theory-focused; no empirical dataset is expected.",
      },
    });
    expect(workflow.kind).toBe("design_draft");
    expect(() =>
      parseWorkflowInput({
        schemaVersion: "1.0.0",
        kind: "evidence_matrix",
        revision: 1,
        config: {
          question: "Q",
          extractionGoal: "Extract findings",
          materials: [],
          screeningRunId: null,
          confirmed: true,
        },
      }),
    ).toThrow();
  });

  it("requires trusted exact material references on the persisted candidate", () => {
    expect(() =>
      parseResearchDesignCandidate({
        ...noMaterialCandidate,
        sourceRefs: [],
      }),
    ).not.toThrow();
    expect(() =>
      parseResearchDesignCandidate({
        ...noMaterialCandidate,
        sourceRefs: [{ artifactId: "invented" }],
      }),
    ).toThrow();
  });

  it("binds source facts and step sources to exact materials actually read", () => {
    const sourceKey = researchDesignSourceKey(selectedRef);
    const payload = parseDesignDraftPayload({
      schemaVersion: "1.0.0",
      kind: "design_draft",
      workflowRevision: 1,
      candidate: {
        ...noMaterialCandidate,
        materials: { ...noMaterialCandidate.materials, available: ["Primary text excerpt"] },
        steps: [
          {
            ...noMaterialCandidate.steps[0],
            sourceKeys: [sourceKey],
            requiredInputs: ["Primary text"],
            missingInputs: [],
            workflowKind: "screening",
            workflowConfig: { rules: { confirmed: false } },
          },
        ],
        bases: [
          {
            kind: "source_fact",
            statement: "The selected text states a premise.",
            citations: [{ sourceKey, start: 0, end: 14, quote: "Selected fact." }],
          },
        ],
      },
    });
    const readKeys = assertDesignDraftCitationPages(payload, [
      { sourceKey, offset: 0, text: "Selected fact." },
    ]);
    assertDesignDraftSources(payload, readKeys, [selectedRef]);
    expect(
      parseResearchDesignCandidate({
        ...payload.candidate,
        sourceRefs: [selectedRef],
      }).sourceRefs,
    ).toEqual([selectedRef]);
    expect(() => assertDesignDraftCitationPages(payload, [{ sourceKey, offset: 0, text: "Different fact." }])).toThrow();
    expect(() => { assertDesignDraftSources(payload, [], [selectedRef]); }).toThrow();
  });

  it("rejects broken step dependencies and source workflows that claim authority", () => {
    expect(() =>
      parseDesignDraftPayload({
        schemaVersion: "1.0.0",
        kind: "design_draft",
        workflowRevision: 1,
        candidate: {
          ...noMaterialCandidate,
          steps: [
            {
              ...noMaterialCandidate.steps[0],
              dependsOn: ["missing-step"],
            },
          ],
        },
      }),
    ).toThrow();
    expect(() =>
      parseDesignDraftPayload({
        schemaVersion: "1.0.0",
        kind: "design_draft",
        workflowRevision: 1,
        candidate: {
          ...noMaterialCandidate,
          steps: [
            {
              ...noMaterialCandidate.steps[0],
              workflowKind: "screening",
              workflowConfig: { rules: { confirmed: true } },
            },
          ],
        },
      }),
    ).toThrow();
  });
});
