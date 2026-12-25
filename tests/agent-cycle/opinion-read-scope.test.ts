import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { KernelOpinions } from "../../packages/core/src/kernel-opinions.js";
import { KernelMaterials, withMaterialVerificationMemo, withMaterialVerificationScope } from "../../packages/core/src/kernel-materials.js";
import { agentFixture } from "./agent-fixture.js";

it("reuses verified opinion snapshot ancestry and blobs only during one synchronous read", async () => {
  const f = await agentFixture();
  const opinions = new KernelOpinions(f.k.database, f.k.projectId);
  const sourceRef = f.source.sourceRef;
  if (!sourceRef) throw Error("opinion_read_scope_source_missing");
  const opened = await opinions.open({
    requestId: "opinion-read-scope-open",
    manuscript: { artifactId: sourceRef.artifactId, revisionId: sourceRef.revisionId },
    comments: [{ sourceRef, start: 0, end: f.source.text.length }],
  });
  const saved = await opinions.saveDraft({
    candidateId: opened.roundCandidateId,
    expectedDraftId: opened.draftId,
    requestId: "opinion-read-scope-draft",
    items: [],
    unprocessed: opened.round.unprocessed,
    responses: [],
  }, "synthetic-author");

  const sourceCandidateId = f.source.material.candidateId;
  const digest = f.source.material.original.digest;
  const blobPath = join(f.root, ".sestina", "materials", "blobs", digest);
  const originalBytes = readFileSync(blobPath);
  const materials = (opinions as unknown as { materials: KernelMaterials }).materials;
  const blobDescriptor = Object.getOwnPropertyDescriptor(materials, "blob");
  const originalBlob = materials.blob.bind(materials);
  const originalGet = f.k.database.get.bind(f.k.database);
  let sourceReads = 0;
  let corrupted = false;

  f.k.database.get = ((sql: string, ...params: unknown[]) => {
    if (sql.includes("FROM research_material_candidates WHERE project_id=? AND candidate_id=?") &&
        params[0] === f.k.projectId && params[1] === sourceCandidateId) sourceReads += 1;
    return originalGet(sql, ...params);
  });
  Object.defineProperty(materials, "blob", {
    configurable: true,
    writable: true,
    value: (requestedDigest: string, size: number) => {
      const value = originalBlob(requestedDigest, size);
      if (!corrupted && requestedDigest === digest) {
        const damaged = Buffer.from(value);
        damaged[0] = (damaged[0] ?? 0) ^ 1;
        writeFileSync(blobPath, damaged);
        corrupted = true;
      }
      return value;
    },
  });

  try {
    const latest = opinions.read({ candidateId: opened.roundCandidateId });
    expect(latest).toMatchObject({ draftId: saved.draftId, round: { version: 2 } });
    expect(corrupted).toBe(true);
    expect(sourceReads).toBe(1);

    let nextReadError: unknown;
    try {
      opinions.read({ candidateId: opened.roundCandidateId });
    } catch (error) {
      nextReadError = error;
    }
    expect(nextReadError).toMatchObject({ code: "invalid_record", reasons: ["material_blob_changed"] });
    expect(sourceReads).toBeGreaterThan(1);
  } finally {
    writeFileSync(blobPath, originalBytes);
    f.k.database.get = originalGet;
    if (blobDescriptor) Object.defineProperty(materials, "blob", blobDescriptor);
    else Reflect.deleteProperty(materials, "blob");
    await f.close();
  }
});

it("reuses derived projections only within one synchronous material verification scope", async () => {
  const f = await agentFixture();
  let derivations = 0;
  try {
    const first = withMaterialVerificationScope(f.k.database, f.k.projectId, () => {
      const initial = withMaterialVerificationMemo(f.k.database, f.k.projectId, "test:exact-manuscript-draft", () => ({ sequence: ++derivations }));
      const repeated = withMaterialVerificationMemo(f.k.database, f.k.projectId, "test:exact-manuscript-draft", () => ({ sequence: ++derivations }));
      expect(repeated).toBe(initial);
      return initial;
    });
    expect(first.sequence).toBe(1);
    const second = withMaterialVerificationScope(f.k.database, f.k.projectId, () =>
      withMaterialVerificationMemo(f.k.database, f.k.projectId, "test:exact-manuscript-draft", () => ({ sequence: ++derivations })));
    expect(second.sequence).toBe(2);
    expect(derivations).toBe(2);
  } finally { await f.close(); }
});
