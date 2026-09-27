import { agentFail } from "@sestina/research";

/** Explicit, versioned edges only. Cycles block reuse; this never dispatches work. */
export function dependencyCycles(
  edges: ReadonlyMap<string, readonly string[]>,
): string[][] {
  if (edges.size > 10000) agentFail("dependency_index_limit");
  const completed = new Set<string>(),
    active = new Map<string, number>(),
    path: string[] = [],
    cycles: string[][] = [];
  const visit = (node: string) => {
    const index = active.get(node);
    if (index !== undefined) {
      cycles.push([...path.slice(index), node]);
      return;
    }
    if (completed.has(node)) return;
    if (path.length >= 512) agentFail("dependency_index_limit");
    active.set(node, path.length);
    path.push(node);
    for (const dependency of edges.get(node) ?? []) visit(dependency);
    path.pop();
    active.delete(node);
    completed.add(node);
  };
  for (const node of edges.keys()) visit(node);
  return cycles;
}
