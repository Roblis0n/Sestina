import { unlinkSync, writeFileSync } from "node:fs";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { saveFrozenBytes } from "../../apps/desktop/src/manuscript-export.js";

it.each(["edit", "replace"])("leaves the latest %s alone on a failed final read-back", async mode => {
  const directory = await mkdtemp(join(tmpdir(), "sestina-export-race-"));
  const target = join(directory, "manuscript.docx");
  try {
    let checks = 0;
    await expect(saveFrozenBytes(target, Buffer.from("our export"), () => undefined, bytes => {
      if (++checks === 2) {
        if (mode === "replace") unlinkSync(target);
        writeFileSync(target, "their edit");
        throw Error("final_readback_failed");
      }
      return bytes.length;
    })).rejects.toThrow("final_readback_failed");
    expect(checks).toBe(2);
    expect(await readFile(target, "utf8")).toBe("their edit");
    expect(await readdir(directory)).toEqual(["manuscript.docx"]);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

it("keeps an existing Word file at its original path and allows a new name with the same bytes", async () => {
  const directory = await mkdtemp(join(tmpdir(), "sestina-export-edit-"));
  const target = join(directory, "manuscript.docx"), alternate = join(directory, "manuscript-2.docx");
  try {
    await writeFile(target, "original file");
    const frozen = Buffer.from("our export");
    const save = (path: string) => saveFrozenBytes(path, frozen, () => undefined, bytes => {
      expect(Buffer.from(bytes)).toEqual(frozen);
      return bytes.length;
    });
    await expect(save(target)).rejects.toThrow("destination_exists");
    expect(await readFile(target, "utf8")).toBe("original file");
    expect(await save(alternate)).toBe(frozen.length);
    expect(await readFile(alternate)).toEqual(frozen);
    expect(await readFile(target, "utf8")).toBe("original file");
    expect((await readdir(directory)).sort()).toEqual(["manuscript-2.docx", "manuscript.docx"]);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
