import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { readFile } from "node:fs/promises";
import { expect, it } from "vitest";
import { createProjectStateBackup, KernelManuscripts, migrateAgentProject, openResearchDeliberationKernel, previewProjectStateRestore, restoreProjectState } from "@sestina/core";
import { AGENT_SCHEMA_VERSION } from "@sestina/storage";
import { manuscriptAuthorEvidenceFixture } from "../manuscript-author-evidence-fixture.js";

function required<T>(value: T | null | undefined): T {
  if (value == null) throw new Error("synthetic_fixture_missing");
  return value;
}

it("migrates 57 author records through format 58 without rewriting them and preserves recovery and forget boundaries", async () => {
  const f = await manuscriptAuthorEvidenceFixture();
  let reopened: Awaited<ReturnType<typeof openResearchDeliberationKernel>> | undefined;
  try {
    const created = await f.manuscripts.create({ requestId: "format58-manuscript", title: "Existing author manuscript", language: "en" });
    const section = required(created.manuscript.sections.find(item => item.kind === "discussion"));
    const block = { id: "format58-author-block", kind: "prose", basis: "author_claim", text: "This interpretation is not established by the selected passage.",
      sourceRefs: [], citations: [], resultRefs: [], resultSources: [], bindings: [], bindingStatus: "unverified", updateStatus: "current" };
    const written = await f.manuscripts.save({ manuscriptId: created.manuscript.manuscriptId, draftId: created.manuscript.draftId, requestId: "format58-write",
      document: { ...created.manuscript, sections: created.manuscript.sections.map(item => item.id === section.id ? { ...item, blocks: [...item.blocks, block] } : item) } });
    const row = required(f.evidence.choices({ matrix: f.matrix }).rows.find(item => item.rowId === "first-row")), excerpt = required(row.excerpts[0]);
    const input = { manuscriptId: written.manuscript.manuscriptId, draftId: written.manuscript.draftId,
      selections: [{ blockId: block.id, matrix: f.matrix, rowId: row.rowId, excerptKeys: [excerpt.excerptKey], reason: "Choose exactly this excerpt" }],
      textKind: "synthesis", relationReason: "The author records the actual evidence boundary." };
    const preview = f.manuscripts.authorEvidencePreview(input), bound = await f.manuscripts.authorEvidenceSave({ ...input, previewHash: preview.previewHash, requestId: "format58-bind" });
    const history = f.kernel.database.all("SELECT project_id,matrix_id,sequence,request_id,input_hash,data FROM research_author_matrix_events ORDER BY matrix_id,sequence"),
      path = join(f.root, ".sestina/state.sqlite");
    f.kernel.close();
    const old = new DatabaseSync(path);
    old.exec("DELETE FROM migrations WHERE version>=58");
    old.close();
    const before = await readFile(path);
    expect(AGENT_SCHEMA_VERSION).toBeGreaterThanOrEqual(58);
    expect(await migrateAgentProject({ projectRoot: f.root, faultInjection: async point => {
      if (point === "validated") expect(await readFile(path)).toEqual(before);
    } })).toMatchObject({ state: "upgraded", sourceSchema: 57, targetSchema: AGENT_SCHEMA_VERSION });
    reopened = await openResearchDeliberationKernel(f.root, f.options);
    expect(reopened.database.all("SELECT project_id,matrix_id,sequence,request_id,input_hash,data FROM research_author_matrix_events ORDER BY matrix_id,sequence")).toEqual(history);
    expect(reopened.database.get("SELECT name,status FROM migrations WHERE version=58")).toEqual({ name: "058-opinion-author-basis", status: "completed" });
    expect(new KernelManuscripts(reopened.database, reopened.projectId).read({ manuscriptId: input.manuscriptId, draftId: bound.manuscript.draftId }).manuscript).toEqual(bound.manuscript);
    reopened.close(); reopened = undefined;
    const migrated = await readFile(path);
    const oldWriterPreflight = () => {
      const db = new DatabaseSync(path, { readOnly: true });
      try { if (Number(db.prepare("SELECT max(version) AS version FROM migrations WHERE status='completed'").get()?.version) > 57) throw Error("future_schema"); }
      finally { db.close(); }
    };
    expect(oldWriterPreflight).toThrow("future_schema");
    expect(await readFile(path)).toEqual(migrated);
    const backup = await createProjectStateBackup({ projectRoot: f.root, kernelRecovery: true });
    if (!backup.ok) throw Error(JSON.stringify(backup.error));
    expect(backup.value.databaseSchemaVersion).toBe(AGENT_SCHEMA_VERSION);
    const request = { projectRoot: f.root, backupId: backup.value.backupId, kernelRecovery: true }, restorePreview = await previewProjectStateRestore(request);
    if (!restorePreview.ok) throw Error(JSON.stringify(restorePreview.error));
    expect(await restoreProjectState({ ...request, confirmed: true, expectedStateHash: restorePreview.value.currentStateHash, expectedManifestHash: restorePreview.value.manifestHash })).toMatchObject({ ok: true });
    reopened = await openResearchDeliberationKernel(f.root, f.options);
    expect(new KernelManuscripts(reopened.database, reopened.projectId).read({ manuscriptId: input.manuscriptId, draftId: bound.manuscript.draftId }).manuscript).toEqual(bound.manuscript);
    const forgotten = reopened.previewForgetMaterial(f.material.artifactId, f.cap);
    reopened.forgetMaterial("format58-forget", forgotten.projectRevision, { artifactId: f.material.artifactId, expectedVersion: forgotten.artifact.version, reason: "Withdraw synthetic source" }, f.cap);
    reopened.close(); reopened = undefined;
    expect(await previewProjectStateRestore(request)).toMatchObject({ ok: false, error: { recoveryReason: "privacy_history_mismatch" } });
  } finally { reopened?.close(); await f.close(); }
});
