import type { AgentFence, KernelRuns } from "@sestina/core";
import { ToolBroker } from "../agent/tool-broker.js";

export async function prepareScreeningReuse(runs: KernelRuns, f: AgentFence) {
  const run = runs.assertFence(f),
    workflow = run.scope.workflow;
  if (workflow?.kind !== "screening") return;
  const reuse = runs.screeningReuse(run.id);
  if (!reuse.rows.length) return;
  const broker = new ToolBroker(runs, f);
  broker.restoreSources(reuse.sources);
  await broker.call(`screening-reuse-g${run.goalRevision}`, "save_candidate", {
    name: "复用筛选结果.json",
    text: JSON.stringify({
      schemaVersion: "1.0.0",
      kind: "screening",
      workflowRevision: workflow.revision,
      rulesRevision: (workflow.config.rules as { revision: number }).revision,
      rows: reuse.rows,
    }),
    rootHandle: run.scope.candidateRootHandle,
    sources: [...broker.sourceRefs.keys()],
  });
}
