import { describe, expect, it, vi } from "vitest";
import type { StorageDatabase } from "@sestina/storage";

const fixture = vi.hoisted((): {
  source: Record<string, unknown>;
  document: Record<string, unknown>;
  candidate: Record<string, unknown>;
  plotData: Record<string, unknown>;
} => ({ source: {}, document: {}, candidate: {}, plotData: {} }));

vi.mock("@napi-rs/canvas", () => {
  throw new Error("native renderer module unavailable");
});

vi.mock("@sestina/research", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@sestina/research")>();
  return {
    ...actual,
    parseFigureSettings: (input: unknown) => input,
    createFigureSpec: (projection: unknown, settings: unknown) => ({ sourceId: fixture.source.sourceId, projection, settings }),
    buildFigurePlotData: () => fixture.plotData,
    parseFigureDocument: () => fixture.document,
    resultsSourceId: () => fixture.source.sourceId,
  };
});

vi.mock("../src/kernel-results.js", () => ({
  KernelResults: class {
    readonly runs = {};
    sources() { return { sources: [fixture.source] }; }
  },
  resolveResultsSource: () => fixture.source,
}));

vi.mock("../src/kernel-materials.js", () => ({
  KernelMaterials: class {
    candidate() { return fixture.candidate; }
    blob() { return Buffer.from("{}"); }
  },
}));

import { KernelFigures } from "../src/kernel-figures.js";

const projectId = "rprj_00000000000000000000000000000001";
const figureId = `rfig_${"a".repeat(32)}`;
const draftId = "fd_renderer_offline";
const sourceId = "a".repeat(64);

describe("figure renderer unavailable", () => {
  it("keeps the Kernel and frozen read path available while preview reports a renderer failure", async () => {
    fixture.source = { sourceId, ref: { projectId }, method: {} };
    fixture.plotData = { plotDataDigest: "b".repeat(64) };
    fixture.document = {
      figureId,
      draftId,
      spec: { sourceId, source: { projection: fixture.source } },
    };
    fixture.candidate = {
      id: "mat_00000000000000000000000000000001",
      projectId,
      createdAt: "2026-10-23T00:00:00.000Z",
      material: {
        candidateId: "mat_00000000000000000000000000000001",
        parsed: { digest: "c".repeat(64), bytes: 2 },
        figure: { figureId, draftId },
      },
    };
    const row = {
      candidate_id: "mat_00000000000000000000000000000001",
      request_id: `figure:draft:${figureId}:0123456789abcdef01234567`,
      status: "pending",
    };
    const db = {
      get: (sql: string) => sql.includes("sqlite_schema") ? { name: "research_material_candidates" } : null,
      all: (sql: string) => sql.includes("research_material_candidates") ? [row] : [],
    } as unknown as StorageDatabase;
    const figures = new KernelFigures(db, projectId);
    vi.spyOn(figures, "validateMaterial").mockImplementation(() => undefined);
    vi.spyOn(figures as unknown as { sourceState: (projection: unknown) => unknown }, "sourceState").mockReturnValue({
      sourceId, status: "current", newerSourceIds: [], reason: null,
    });

    const read = figures.read({ figureId });
    expect(read.document).toBe(fixture.document);

    const preview = await figures.preview({
      sourceId,
      settings: { sourceId, metric: "mean", groups: [], showSampleStandardDeviation: false },
    });
    expect(preview.status).toBe("render_failed");
    expect(preview.assets).toBeNull();
    expect(preview.issues).toMatchObject([{ code: "figure_renderer_unavailable" }]);
  });
});
