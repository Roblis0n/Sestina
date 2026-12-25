import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import { migrateAgentProject, openResearchDeliberationKernel } from "@sestina/core";
import { openDatabase, withTransaction } from "@sestina/storage";
import { agentFixture } from "../agent-fixture.js";

it("upgrades a format 58 project before exposing a writer and preserves the exact source and Run", async () => {
  const csv = "station,value\n01,10\n1,30\n";
  const fixture = await agentFixture(false, csv, "observations.csv");
  let reopened: Awaited<ReturnType<typeof openResearchDeliberationKernel>> | undefined;
  try {
    const path = join(fixture.root, ".sestina", "state.sqlite");
    const sqliteShape = "SELECT type,name,sql FROM sqlite_schema ORDER BY type,name";
    const originalShape = fixture.k.database.all(sqliteShape);
    const originalRun = fixture.runs.details(fixture.run.id);
    const originalCandidates = fixture.k.database.all("SELECT * FROM research_material_candidates ORDER BY candidate_id");
    const artifact = fixture.k.materials(fixture.cap).artifacts[0];
    if (!artifact?.activeRevisionId) throw Error("synthetic_fixture_source_missing");
    const selection = { artifactId: artifact.id, revisionId: artifact.activeRevisionId };
    withTransaction(fixture.k.database, () => {
      fixture.k.database.withKernelWrite("migration", () => {
        fixture.k.database.run("DELETE FROM migrations WHERE version>58");
      });
    });
    fixture.k.close();
    const originalState = await readFile(path);

    let validated = false;
    const upgraded = await migrateAgentProject({ projectRoot: fixture.root, faultInjection: async (point) => {
      if (point === "validated") {
        validated = true;
        expect(await readFile(path)).toEqual(originalState);
      }
    } });
    expect(upgraded).toMatchObject({ state: "upgraded", sourceSchema: 58, targetSchema: 59 });
    expect(validated).toBe(true);
    if (upgraded.state !== "upgraded") throw Error("synthetic_fixture_migration_missing");
    const backup = await openDatabase({ path: upgraded.backupPath, readOnly: true, immutable: true, migrate: false });
    try {
      expect(backup.get("SELECT max(version) AS version FROM migrations")).toEqual({ version: 58 });
      expect(backup.all("SELECT * FROM research_material_candidates ORDER BY candidate_id")).toEqual(originalCandidates);
    } finally { backup.close(); }

    reopened = await openResearchDeliberationKernel(fixture.root, fixture.options);
    expect(reopened.schemaVersion).toBe(59);
    expect(reopened.database.get("SELECT version,name,status FROM migrations WHERE version=59"))
      .toEqual({ version: 59, name: "059-csv-table-join", status: "completed" });
    expect(reopened.database.all(sqliteShape)).toEqual(originalShape);
    expect(reopened.database.all("SELECT * FROM research_material_candidates ORDER BY candidate_id")).toEqual(originalCandidates);
    expect((await reopened.agentRuns(fixture.cap)).details(fixture.run.id)).toEqual(originalRun);
    expect(reopened.exportMaterial({ ...selection, part: "original" }, fixture.cap).bytes.toString("utf8")).toBe(csv);
  } finally { reopened?.close(); await fixture.close(); }
});
