import { describe, expect, it } from "vitest";
import { decodeWorkflowInput } from "../../apps/research-room/client/src/api/workflow-dto.js";
import {
  decodeResults,
  decodeResultsSources,
} from "../../apps/research-room/client/src/api/results-dto.js";

describe("Results renderer boundary", () => {
  it("accepts the distinct results workflow without disguising it as literature", () => {
    expect(
      decodeWorkflowInput({
        schemaVersion: "1.0.0",
        revision: 1,
        kind: "results_draft",
        config: {},
      }).kind,
    ).toBe("results_draft");
  });
  it("rejects malformed source and editable draft projections before rendering", () => {
    expect(() =>
      decodeResultsSources({
        sources: [{ ref: { sourceKind: "model-said-complete" } }],
        unavailable: [],
      }),
    ).toThrow();
    expect(() =>
      decodeResults({
        format: "sestina-results-draft",
        schemaVersion: "1.0.0",
        blocks: [{ text: null }],
      }),
    ).toThrow();
    expect(() =>
      decodeResults({
        format: "sestina-results-draft",
        schemaVersion: "2.0.0",
        blocks: [],
      }),
    ).toThrow();
  });
  it("rejects a displayed binding whose approved result source is absent", () => {
    expect(() =>
      decodeResults({
        format: "sestina-results-draft",
        schemaVersion: "1.0.0",
        runId: "run",
        candidateId: "candidate",
        draftId: null,
        version: 1,
        previewHash: "digest",
        markdown: "Mean 99",
        sources: [],
        adopted: [],
        bindings: [
          {
            id: "value",
            sourceId: "not-approved",
            metric: "mean",
            group: null,
            rawValue: 99,
            displayValue: "99",
          },
        ],
        blocks: [
          {
            id: "observation",
            kind: "observation",
            text: "Mean 99",
            modelText: "Mean 99",
            selected: true,
            updateStatus: "current",
            bindingStatus: "verified",
            bindingIds: ["value"],
          },
        ],
      }),
    ).toThrow();
  });
});
