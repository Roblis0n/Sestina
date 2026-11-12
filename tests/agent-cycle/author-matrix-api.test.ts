import { expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { KernelApplicationApi, safeApplicationError } from "@sestina/application";

it("preserves bounded author source errors across the application boundary without exposing native detail", () => {
  expect(safeApplicationError({ code: "literature_dependency_stale", message: "private path", reasons: ["private path"] })).toMatchObject({ code: "literature_dependency_stale", reasons: [] });
  expect(safeApplicationError({ code: "source_selection_required" })).toMatchObject({ code: "source_selection_required" });
  expect(safeApplicationError({ code: "invalid_record", reasons: ["material_unavailable", "private path"] })).toMatchObject({ code: "invalid_record", reasons: ["material_unavailable"] });
});

it("routes author matrix reads to a local preparation boundary without creating a Run", async () => {
  const root = await mkdtemp(join(tmpdir(), "sestina-author-api-")), api = new KernelApplicationApi({});
  try {
    await api.create({ projectPath: root, title: "Synthetic author evidence", confirmed: true });
    const execute = (action: string, input?: unknown) => api.execute({ action, projectId: api.status().projectId, sessionGeneration: api.status().sessionGeneration, ...(input === undefined ? {} : { input }) }, true);
    await expect(execute("workflow_author_matrix_open", { preparation: { id: "missing-preparation", revision: 1, digest: "a".repeat(64) } })).rejects.toThrow("source_missing");
    await expect(execute("workflow_author_matrix_open", { preparation: { id: "missing-preparation", revision: 1, digest: "a".repeat(64), runId: "fake-run" } })).rejects.toThrow("invalid_record");
    expect(await execute("agent_list")).toEqual([]);
  } finally { api.close(); await rm(root, { recursive: true, force: true }); }
});
