import { expect, it } from "vitest";
import { authorMatrixErrorCode, authorMatrixScopeLabel, decodeAuthorMatrix } from "../client/src/api/author-matrix-dto.js";

it("distinguishes unavailable source reasons and makes known scope gaps readable in either language", () => {
  expect(authorMatrixErrorCode({ code: "invalid_record", reasons: ["material_unavailable"] })).toBe("material_unavailable");
  expect(authorMatrixErrorCode({ code: "invalid_record", reasons: ["material_blob_changed"] })).toBe("material_unavailable");
  expect(authorMatrixErrorCode({ code: "literature_dependency_stale" })).toBe("literature_dependency_stale");
  expect(authorMatrixScopeLabel("no_material_provided", false)).toBe("尚未提供材料");
  expect(authorMatrixScopeLabel("full_text_not_provided", true)).toBe("Full text not supplied");
  expect(authorMatrixScopeLabel("parsed", false)).toBe("已解析");
});

it("requires a local author source and rejects a fabricated Run identity", () => {
  const projection = { document: { format: "sestina-author-evidence-matrix", schemaVersion: "1.0.0", sourceType: "local_author", matrixId: "author-matrix", question: "Question", extractionGoal: "Goal", version: 0, preparation: { id: "prep", revision: 1, digest: "a".repeat(64) }, preparations: [], rows: [], coverage: { entryCount: 1, evidenceCount: 0, materials: [], relations: [], missing: [{ entryId: "entry", reason: "no_material_provided" }] } }, draftId: null, previewHash: "a".repeat(64), markdown: "An author matrix with a known material gap.", adopted: [], dependencyStates: [], materials: [], relations: [], missing: [{ entryId: "entry", reason: "no_material_provided" }] };
  expect(decodeAuthorMatrix(projection)).toMatchObject({ document: { sourceType: "local_author", coverage: { entryCount: 1, evidenceCount: 0 } } });
  expect(() => decodeAuthorMatrix({ ...projection, document: { ...projection.document, runId: "fake-run" } })).toThrow();
  expect(() => decodeAuthorMatrix({ ...projection, document: { ...projection.document, sourceType: "model_run" } })).toThrow();
});
