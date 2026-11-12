import { expect, it } from "vitest";
import {
  readFile,
  writeFile,
  unlink,
  symlink,
  mkdir,
  cp,
} from "node:fs/promises";
import { join } from "node:path";
import * as core from "@sestina/core";
import { agentFixture } from "../agent-fixture.js";
import { AGENT_SCHEMA_VERSION, withTransaction } from "@sestina/storage";

it("W23 schema 31 backup includes continuity and refuses an older branch ledger", async () => {
  const f = await agentFixture();
  try {
    const backup = await core.createProjectStateBackup({
      projectRoot: f.root,
      kernelRecovery: true,
    });
    expect(backup.ok).toBe(true);
    if (!backup.ok) throw Error("backup_failed");
    f.k.createResearchBranch(
      {
        requestId: "after-backup",
        runId: f.run.id,
        name: "Synthetic branch",
        hypothesis: "Synthetic hypothesis",
        artifactId: f.scope.materials[0]!.artifactId,
      },
      f.cap,
    );
    const preview = await core.previewProjectStateRestore({
      projectRoot: f.root,
      backupId: backup.value.backupId,
      kernelRecovery: true,
    });
    expect(preview.ok).toBe(false);
    if (!preview.ok)
      expect(preview.error).toHaveProperty(
        "recoveryReason",
        "execution_history_mismatch",
      );
  } finally {
    await f.close();
  }
});

it("W23 classifies missing material and emits only verified metadata in a separate rescue directory", async () => {
  const f = await agentFixture();
  try {
    const digest = f.source.material.parsed.digest;
    f.k.close();
    await unlink(join(f.root, ".sestina", "materials", "blobs", digest));
    const before = await readFile(join(f.root, ".sestina", "state.sqlite"));
    const diagnosis = await core.inspectRecoveryDiagnostics({
      projectRoot: f.root,
    });
    expect(diagnosis.ok).toBe(true);
    if (!diagnosis.ok) throw Error("diagnostic_failed");
    expect(
      diagnosis.value.issues.some((issue) => issue.kind === "material"),
    ).toBe(true);
    const rescue = await core.rescueProjectMetadata({
      projectRoot: f.root,
      confirmed: true,
    });
    expect(rescue.ok).toBe(true);
    if (!rescue.ok) throw Error("rescue_failed");
    const output = await readFile(rescue.value.manifestPath, "utf8");
    expect(JSON.parse(output)).toMatchObject({
      metadataOnly: true,
      formalProject: false,
    });
    expect(output).not.toContain("120 participants");
    expect(output).not.toContain("Does this survey");
    expect(await readFile(join(f.root, ".sestina", "state.sqlite"))).toEqual(
      before,
    );
  } finally {
    await f.close();
  }
});

it("W23 damaged database rescue reports privacy unknown and never guesses project authority", async () => {
  const f = await agentFixture();
  try {
    f.k.close();
    const path = join(f.root, ".sestina", "state.sqlite");
    await writeFile(path, "synthetic damaged database containing PRIVATE_BODY");
    const result = await core.rescueProjectMetadata({
      projectRoot: f.root,
      confirmed: true,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) throw Error("rescue_failed");
    expect(result.value.issues.some((issue) => issue.kind === "database")).toBe(
      true,
    );
    expect(
      result.value.issues.some((issue) => issue.kind === "privacy_unknown"),
    ).toBe(true);
    const output = await readFile(result.value.manifestPath, "utf8");
    expect(output).not.toContain("PRIVATE_BODY");
    expect(JSON.parse(output)).not.toHaveProperty("projectId");
    expect(await readFile(path, "utf8")).toContain("PRIVATE_BODY");
  } finally {
    await f.close();
  }
});

it("W23 rescue refuses a managed-output junction", async () => {
  const f = await agentFixture();
  try {
    const outside = join(f.root, "outside");
    await mkdir(outside);
    await symlink(
      outside,
      join(f.root, ".sestina", "recovery-rescue"),
      "junction",
    );
    expect(
      (
        await core.rescueProjectMetadata({
          projectRoot: f.root,
          confirmed: true,
        })
      ).ok,
    ).toBe(false);
  } finally {
    await f.close();
  }
});

it("W23 malformed backup manifests have a specific refusal reason", async () => {
  const f = await agentFixture();
  try {
    const backup = await core.createProjectStateBackup({
      projectRoot: f.root,
      kernelRecovery: true,
    });
    if (!backup.ok) throw Error("backup_failed");
    await writeFile(
      join(
        f.root,
        ".sestina",
        "backups",
        "manual",
        backup.value.backupId,
        "manifest.json",
      ),
      "{}",
    );
    const result = await core.previewProjectStateRestore({
      projectRoot: f.root,
      backupId: backup.value.backupId,
      kernelRecovery: true,
    });
    expect(result.ok).toBe(false);
    if (!result.ok)
      expect(result.error.recoveryReason).toBe("backup_manifest_unverifiable");
    const diagnostic = await core.inspectRecoveryDiagnostics({
      projectRoot: f.root,
      backupId: backup.value.backupId,
    });
    if (!diagnostic.ok) throw Error("diagnostic_failed");
    expect(
      diagnostic.value.issues.some((issue) => issue.kind === "manifest"),
    ).toBe(true);
  } finally {
    await f.close();
  }
});

it("W23 a valid backup from another project is never a restoration authority", async () => {
  const f = await agentFixture(),
    other = await agentFixture();
  try {
    const backup = await core.createProjectStateBackup({
      projectRoot: other.root,
      kernelRecovery: true,
    });
    if (!backup.ok) throw Error("backup_failed");
    await cp(
      join(other.root, ".sestina", "backups", "manual", backup.value.backupId),
      join(f.root, ".sestina", "backups", "manual", backup.value.backupId),
      { recursive: true },
    );
    const result = await core.previewProjectStateRestore({
      projectRoot: f.root,
      backupId: backup.value.backupId,
      kernelRecovery: true,
    });
    expect(result.ok).toBe(false);
    if (!result.ok)
      expect(result.error.recoveryReason).toBe("project_identity_mismatch");
  } finally {
    await f.close();
    await other.close();
  }
});

it("W23 future-schema metadata rescue refuses to infer project or privacy authority", async () => {
  const f = await agentFixture();
  try {
    withTransaction(f.k.database, () =>
      f.k.database.withKernelWrite("migration", () =>
        f.k.database.run(
          `INSERT INTO migrations(version,name,status,runtime_version,started_at,finished_at) VALUES(${AGENT_SCHEMA_VERSION + 1},'synthetic-future','completed','synthetic',1,1)`,
        ),
      ),
    );
    f.k.close();
    const result = await core.inspectRecoveryDiagnostics({
      projectRoot: f.root,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) throw Error("diagnostic_failed");
    expect(
      result.value.issues.some((issue) => issue.kind === "future_schema"),
    ).toBe(true);
    expect(
      result.value.issues.some((issue) => issue.kind === "privacy_unknown"),
    ).toBe(true);
    expect(result.value).not.toHaveProperty("projectId");
  } finally {
    await f.close();
  }
});
