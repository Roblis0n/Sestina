import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { readFile } from "node:fs/promises";
import { expect, it } from "vitest";
import { createProjectStateBackup, KernelManuscripts, migrateAgentProject, openResearchDeliberationKernel, previewProjectStateRestore, restoreProjectState } from "@sestina/core";
import { AGENT_SCHEMA_VERSION } from "@sestina/storage";
import { manuscriptAuthorEvidenceFixture } from "../manuscript-author-evidence-fixture.js";

it("upgrades 56 through 57 to the current format without changing author matrix or manuscript history, permits an identical restore, and rejects the 56 writer", async () => {
  const f = await manuscriptAuthorEvidenceFixture();
  try {
    const document = await f.manuscripts.create({ requestId: "format57-manuscript", title: "Existing manuscript", language: "en",
      selected: { briefVersionId: null, design: null, literature: null, results: null, reproductionReportId: null } });
    const history = f.kernel.database.all("SELECT project_id,matrix_id,sequence,request_id,input_hash,data FROM research_author_matrix_events ORDER BY matrix_id,sequence"),
      path = join(f.root, ".sestina/state.sqlite");
    f.kernel.close();
    const old = new DatabaseSync(path);
    old.exec("DELETE FROM migrations WHERE version>=57");
    old.close();
    const before = await readFile(path);
    expect(AGENT_SCHEMA_VERSION).toBeGreaterThanOrEqual(58);
    expect(await migrateAgentProject({ projectRoot: f.root, faultInjection: async point => {
      if (point === "validated") expect(await readFile(path)).toEqual(before);
    } })).toMatchObject({ state: "upgraded", sourceSchema: 56, targetSchema: AGENT_SCHEMA_VERSION });
    let kernel = await openResearchDeliberationKernel(f.root, f.options);
    expect(kernel.database.all("SELECT project_id,matrix_id,sequence,request_id,input_hash,data FROM research_author_matrix_events ORDER BY matrix_id,sequence")).toEqual(history);
    expect(kernel.database.get("SELECT name,status FROM migrations WHERE version=57")).toEqual({ name: "057-manuscript-author-evidence", status: "completed" });
    expect(kernel.manuscriptRead({ manuscriptId: document.manuscript.manuscriptId, draftId: document.manuscript.draftId }, f.cap).manuscript).toEqual(document.manuscript);
    kernel.close();
    const migrated = await readFile(path), oldWriter = () => {
      const db = new DatabaseSync(path, { readOnly: true });
      try { if (Number(db.prepare("SELECT max(version) AS version FROM migrations WHERE status='completed'").get()?.version) > 56) throw Error("future_schema"); }
      finally { db.close(); }
    };
    expect(oldWriter).toThrow("future_schema");
    expect(await readFile(path)).toEqual(migrated);
    const backup = await createProjectStateBackup({ projectRoot: f.root, kernelRecovery: true });
    if (!backup.ok) throw Error(JSON.stringify(backup.error));
    const request = { projectRoot: f.root, backupId: backup.value.backupId, kernelRecovery: true }, preview = await previewProjectStateRestore(request);
    if (!preview.ok) throw Error(JSON.stringify(preview.error));
    expect(await restoreProjectState({ ...request, confirmed: true, expectedStateHash: preview.value.currentStateHash, expectedManifestHash: preview.value.manifestHash })).toMatchObject({ ok: true });
    kernel = await openResearchDeliberationKernel(f.root, f.options);
    expect(kernel.database.all("SELECT project_id,matrix_id,sequence,request_id,input_hash,data FROM research_author_matrix_events ORDER BY matrix_id,sequence")).toEqual(history);
    expect(kernel.manuscriptRead({ manuscriptId: document.manuscript.manuscriptId, draftId: document.manuscript.draftId }, f.cap).manuscript).toEqual(document.manuscript);
    kernel.close();
  } finally { await f.close(); }
});

it("restores an identical bound author manuscript and cannot restore forgotten source access from that backup", async () => {
  const f = await manuscriptAuthorEvidenceFixture();
  let reopened: Awaited<ReturnType<typeof openResearchDeliberationKernel>> | undefined;
  try {
    const initial = await f.manuscripts.create({ requestId: "backup-create", title: "Restorable author manuscript", language: "en",
      selected: { briefVersionId: null, design: null, literature: null, results: null, reproductionReportId: null } });
    const section = initial.manuscript.sections.find(item => item.kind === "discussion");
    if (!section) throw Error("missing_discussion");
    const block = { id: "author-paragraph", kind: "prose", basis: "author_claim", text: "The selected observations remain insufficient for a universal inference.",
      sourceRefs: [], citations: [], resultRefs: [], resultSources: [], bindings: [], bindingStatus: "unverified", updateStatus: "current" };
    const written = await f.manuscripts.save({ manuscriptId: initial.manuscript.manuscriptId, draftId: initial.manuscript.draftId, requestId: "backup-write",
      document: { ...initial.manuscript, sections: initial.manuscript.sections.map(item => item.id === section.id ? { ...item, blocks: [...item.blocks, block] } : item) } });
    const choices = f.evidence.choices({ matrix: f.matrix });
    const selections = ["first-row", "second-row"].map(rowId => {
      const row = choices.rows.find(item => item.rowId === rowId), excerpt = row?.excerpts[0];
      if (!row || !excerpt) throw Error("missing_synthetic_excerpt");
      return { blockId: block.id, matrix: f.matrix, rowId, excerptKeys: [excerpt.excerptKey], reason: `Confirmed ${rowId}` };
    });
    const input = { manuscriptId: written.manuscript.manuscriptId, draftId: written.manuscript.draftId, selections, textKind: "synthesis", relationReason: "These observations remain bounded." },
      preview = f.manuscripts.authorEvidencePreview(input), saved = await f.manuscripts.authorEvidenceSave({ ...input, previewHash: preview.previewHash, requestId: "backup-bind" });
    const savedBlock = saved.manuscript.sections.flatMap(item => item.blocks).find(item => item.id === block.id);
    expect(savedBlock?.citations).toHaveLength(2);
    expect(savedBlock?.citations.every(citation => citation.authorEvidence && citation.referenceId)).toBe(true);
    expect(savedBlock?.bindingStatus).toBe("unverified");
    f.kernel.close();
    const backup = await createProjectStateBackup({ projectRoot: f.root, kernelRecovery: true });
    if (!backup.ok) throw Error(JSON.stringify(backup.error));
    expect(backup.value.databaseSchemaVersion).toBe(AGENT_SCHEMA_VERSION);
    const request = { projectRoot: f.root, backupId: backup.value.backupId, kernelRecovery: true }, restorePreview = await previewProjectStateRestore(request);
    if (!restorePreview.ok) throw Error(JSON.stringify(restorePreview.error));
    expect(await restoreProjectState({ ...request, confirmed: true, expectedStateHash: restorePreview.value.currentStateHash, expectedManifestHash: restorePreview.value.manifestHash })).toMatchObject({ ok: true });
    reopened = await openResearchDeliberationKernel(f.root, f.options);
    const read = new KernelManuscripts(reopened.database, reopened.projectId).read({ manuscriptId: saved.manuscript.manuscriptId, draftId: saved.manuscript.draftId });
    expect(read.manuscript).toEqual(saved.manuscript);
    expect(read.manuscript.sections.flatMap(item => item.blocks).find(item => item.id === block.id)?.citations).toEqual(savedBlock?.citations);
    const forgotten = reopened.previewForgetMaterial(f.material.artifactId, f.cap);
    reopened.forgetMaterial("backup-forget", forgotten.projectRevision, { artifactId: f.material.artifactId, expectedVersion: forgotten.artifact.version, reason: "Withdraw synthetic source" }, f.cap);
    reopened.close(); reopened = undefined;
    expect(await previewProjectStateRestore(request)).toMatchObject({ ok: false, error: { recoveryReason: "privacy_history_mismatch" } });
  } finally { reopened?.close(); await f.close(); }
});
