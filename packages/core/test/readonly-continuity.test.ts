import { describe, expect, it } from "vitest";
import { projectReadonlyContinuity } from "../src/readonly-continuity.js";

describe("read-only research continuity", () => {
  it("uses the current episode and retains only accepted or frozen decisions", () => {
    const episodes = [
      { id: "newer", status: "completed", updatedAt: "2026-02-01", artifactId: "a", lockedStart: { baselineRevisionId: "r1" } },
      { id: "active", status: "active", updatedAt: "2026-01-01", artifactId: "a", lockedStart: { baselineRevisionId: "r1" }, candidateRevisionId: "r2" },
    ];
    const decisions = [
      { id: "proposed", status: "proposed", statement: "proposal", reopenConditions: [] },
      { id: "accepted", status: "accepted", statement: "decision", reopenConditions: ["one", "two"] },
    ];
    const projected = projectReadonlyContinuity(episodes, decisions, [], "legacy");
    expect(projected.currentEpisode).toMatchObject({ id: "active", candidateRevisionId: "r2" });
    expect(projected.activeDecisions).toEqual([{ id: "accepted", status: "accepted", statement: "decision", reopenCondition: "one; two" }]);
    expect(episodes[0]?.id).toBe("newer");
  });

  it("preserves the legacy and Kernel interpretations of repeated invalidation markers", () => {
    const issues = [{ id: "issue", status: "resolved", summary: "summary", transitions: [{ reason: "Invalidation condition: first Invalidation condition: second" }], resolution: {} }];
    expect(projectReadonlyContinuity([], [], issues, "legacy").relevantIssues[0]).toMatchObject({ reopenCondition: "first Invalidation condition: second", resolutionRecorded: true });
    expect(projectReadonlyContinuity([], [], issues, "kernel").relevantIssues[0]).toMatchObject({ reopenCondition: "first", resolutionRecorded: true });
  });

  it("preserves an empty legacy reopening condition", () => {
    const decisions = [{ id: "decision", status: "accepted", statement: "s", reopenConditions: [""] }];
    expect(projectReadonlyContinuity([], decisions, [], "legacy").activeDecisions[0]?.reopenCondition).toBe("");
    expect(projectReadonlyContinuity([], decisions, [], "kernel").activeDecisions[0]?.reopenCondition).toBeNull();
  });
});
