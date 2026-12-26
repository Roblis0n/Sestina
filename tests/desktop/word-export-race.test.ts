import { unlinkSync, writeFileSync } from "node:fs";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { saveFrozenBytes } from "../../apps/desktop/src/manuscript-export.js";

it.each([false, true])("preserves a concurrent replacement when final verification fails, existing target %s", async existing => {
  const directory = await mkdtemp(join(tmpdir(), "sestina-export-race-"));
  const target = join(directory, "manuscript.docx");
  try {
    if (existing) await writeFile(target, "original file");
    let checks = 0;
    const save = saveFrozenBytes(target, Buffer.from("our export"), () => undefined, bytes => {
      checks += 1;
      if (checks === 2) {
        unlinkSync(target);
        writeFileSync(target, "other writer's file");
        throw Error("final_readback_failed");
      }
      return bytes.length;
    });
    await expect(save).rejects.toMatchObject({ message: existing ? "export_backup_retained" : "export_target_replaced" });
    expect(await readFile(target, "utf8")).toBe("other writer's file");
    if (existing) {
      const backups = (await readdir(directory)).filter(name => name.endsWith(".backup"));
      expect(backups).toHaveLength(1);
      const backup = backups[0];
      if (!backup) throw Error("missing_backup");
      expect(await readFile(join(directory, backup), "utf8")).toBe("original file");
    }
  } finally { await rm(directory, { recursive: true, force: true }); }
});

it("keeps an in-place edit and a recoverable original when final verification fails", async () => {
  const directory = await mkdtemp(join(tmpdir(), "sestina-export-edit-"));
  const target = join(directory, "manuscript.docx");
  try {
    await writeFile(target, "original file");
    let checks = 0;
    const save = saveFrozenBytes(target, Buffer.from("our export"), () => undefined, bytes => {
      checks += 1;
      if (checks === 2) {
        writeFileSync(target, "their edit");
        throw Error("final_readback_failed");
      }
      return bytes.length;
    });
    let error: unknown;
    try { await save; } catch (reason: unknown) { error = reason; }
    expect(error).toMatchObject({ message: "export_backup_retained" });
    expect((error as Error).cause).toBeInstanceOf(Error);
    expect(((error as Error).cause as Error).message).toBe("final_readback_failed");
    expect(error).toHaveProperty("recoveryPath");
    const recoveryPath = (error as { recoveryPath: string }).recoveryPath;
    expect(await readFile(target, "utf8")).toBe("their edit");
    expect(await readFile(recoveryPath, "utf8")).toBe("original file");
  } finally { await rm(directory, { recursive: true, force: true }); }
});
