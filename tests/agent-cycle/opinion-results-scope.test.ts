import { describe, expect, it } from "vitest";
import { parseWorkflowInput } from "@sestina/research";
import { verifyResultsScope } from "../../packages/core/src/kernel-results.js";
import { assertWorkflowScope } from "../../packages/core/src/kernel-workflows.js";

describe("opinion reply result scope verification", () => {
  it("accepts the full parsed reply config while checking selected result sources", () => {
    const workflow = parseWorkflowInput({
      schemaVersion: "1.0.0",
      kind: "opinion_reply",
      revision: 1,
      config: {
        roundCandidateId: "round-candidate",
        draftCandidateId: "round-draft",
        matrix: { artifactId: "matrix", revisionId: "matrix-revision", receiptId: "receipt" },
        scope: ["item-1"],
        authorReasons: [{ itemId: "item-1", disposition: "explain", reason: "Synthetic author decision." }],
        evidenceRefs: [],
        materialRefs: [],
        items: [],
        selectedResults: [],
        confirmed: true,
      },
    });

    expect(() => { verifyResultsScope({} as never, workflow); }).not.toThrow();
  });

  it("keeps exact, explicitly listed manuscript revisions readable in one reply scope", () => {
    const workflow = parseWorkflowInput({
      schemaVersion: "1.0.0",
      kind: "opinion_reply",
      revision: 1,
      config: {
        roundCandidateId: "round-candidate",
        draftCandidateId: "round-draft",
        matrix: { artifactId: "matrix", revisionId: "matrix-revision", receiptId: "receipt" },
        scope: ["item-1"],
        authorReasons: [{ itemId: "item-1", disposition: "partial", reason: "Synthetic author decision." }],
        evidenceRefs: [],
        materialRefs: [],
        items: [],
        selectedResults: [],
        confirmed: true,
      },
    });
    const materials = [
      { artifactId: "manuscript", revisionId: "old-revision", fragmentIds: ["paragraph"], contentHash: "a".repeat(64), permissionVersion: 1, outbound: true },
      { artifactId: "manuscript", revisionId: "adopted-revision", fragmentIds: ["paragraph"], contentHash: "b".repeat(64), permissionVersion: 1, outbound: true },
    ];

    expect(() => { assertWorkflowScope({} as never, { scope: { workflow, materials } } as never); }).not.toThrow();
    expect(() => {
      assertWorkflowScope({} as never, { scope: { workflow: { ...workflow, kind: "analysis" }, materials } } as never);
    }).toThrow("ambiguous_material_revision");
  });
});
