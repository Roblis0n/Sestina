import { describe, expect, it, vi } from "vitest";
import { KernelFault } from "@sestina/research";
import type { StorageDatabase } from "@sestina/storage";
import { KernelFigures } from "../src/kernel-figures.js";

const projectId = "rprj_00000000000000000000000000000001";
const otherFigureId = `rfig_${"a".repeat(32)}`;
const requestedFigureId = `rfig_${"b".repeat(32)}`;

describe("figure draft isolation", () => {
  it("does not let a corrupt unrelated draft block an exact read for another figure", () => {
    const db = {
      path: `${process.cwd()}/package.json`,
      get: (sql: string) => sql.includes("sqlite_schema") ? { name: "research_material_candidates" } : null,
      all: (sql: string) => sql.includes("research_material_candidates")
        ? [{ candidate_id: "mat_corrupt", request_id: `figure:draft:${otherFigureId}:0123456789abcdef01234567`, status: "pending" }]
        : [],
    } as unknown as StorageDatabase;
    const figures = new KernelFigures(db, projectId);
    vi.spyOn(figures.materials, "candidate").mockImplementation(() => { throw new KernelFault("corrupt_state"); });

    expect(() => figures.read({ figureId: requestedFigureId })).toThrowError(/relation_mismatch/);
  });
});
