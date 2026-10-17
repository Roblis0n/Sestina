import { expect, it } from "vitest";
import { piAnalysisJobOwnerMatches } from "../src/kernel-results.js";

it("matches legacy Pi root jobs only to their manifest-bound root identity", () => {
  const singleRun = {
    scope: { collaboration: { mode: "single" } },
  } as const;
  const rootBinding = { taskId: "task", agentId: "coordinator" } as const;

  expect(
    piAnalysisJobOwnerMatches(
      singleRun,
      { schemaVersion: "1.0.0", taskId: undefined, agentId: undefined },
      rootBinding,
    ),
  ).toBe(true);
  expect(
    piAnalysisJobOwnerMatches(
      singleRun,
      { schemaVersion: "2.0.0", taskId: "task", agentId: "coordinator" },
      rootBinding,
    ),
  ).toBe(true);
  expect(
    piAnalysisJobOwnerMatches(
      singleRun,
      { schemaVersion: "2.0.0", taskId: "foreign-task", agentId: "coordinator" },
      rootBinding,
    ),
  ).toBe(false);
  expect(
    piAnalysisJobOwnerMatches(
      singleRun,
      { schemaVersion: "2.0.0", taskId: undefined, agentId: undefined },
      rootBinding,
    ),
  ).toBe(false);
  expect(
    piAnalysisJobOwnerMatches(
      { scope: { collaboration: { mode: "independent" } } } as const,
      { schemaVersion: "1.0.0", taskId: undefined, agentId: undefined },
      rootBinding,
    ),
  ).toBe(false);
  expect(
    piAnalysisJobOwnerMatches(
      singleRun,
      { schemaVersion: "1.0.0", taskId: undefined, agentId: undefined },
      { taskId: "worker-task", agentId: "worker:one" },
    ),
  ).toBe(false);
});
