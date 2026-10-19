import { expect, it } from "vitest";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { saveFrozenManuscriptArchive } from "../../apps/desktop/src/manuscript-export.js";
const file = (name: string, text: string) => ({ name, text,
  digest: createHash("sha256").update(text).digest("hex"), bytes: Buffer.byteLength(text) });
const files = [file("研究稿件.md", "# 中文稿件\n\n作者文字"), file("来源与运行索引.json", "{}"), file("交接说明.md", "不能独立重跑")];
function required<T>(value: T | undefined | null, label: string): T {
  if (value === undefined || value === null) throw Error(`fixture_value_missing:${label}`);
  return value;
}

it("saves and verifies the on-disk archive and preserves existing output when final validation fails", async () => {
  const directory = await mkdtemp(join(tmpdir(), "sestina-manuscript-export-")), path = join(directory, "交接.zip");
  try {
    const result = await saveFrozenManuscriptArchive(path, files, () => undefined);
    expect(result.files).toBe(3);
    expect(result.digest).toBe(createHash("sha256").update(await readFile(path)).digest("hex"));
    const old = await readFile(path);
    await expect(saveFrozenManuscriptArchive(path, files, () => { throw Error("source_changed"); })).rejects.toThrow("source_changed");
    expect(await readFile(path)).toEqual(old);
    expect(await readdir(directory)).toEqual(["交接.zip"]);
    await writeFile(path, "original destination");
    await expect(saveFrozenManuscriptArchive(path, [{ ...required(files[0], "first-file"), text: "wrong" }, ...files.slice(1)], () => undefined)).rejects.toThrow();
    expect(await readFile(path, "utf8")).toBe("original destination");
  } finally { await rm(directory, { recursive: true, force: true }); }
});
