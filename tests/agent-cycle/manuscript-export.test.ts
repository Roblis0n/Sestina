import { expect, it } from "vitest";
import { createHash } from "node:crypto";
import { chmod, mkdtemp, readFile, readdir, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { saveFrozenBytes, saveFrozenManuscriptArchive } from "../../apps/desktop/src/manuscript-export.js";
const file = (name: string, text: string) => ({ name, text,
  encoding: "utf8" as const,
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

it("restores the original destination when final read-back verification fails", async () => {
  const directory = await mkdtemp(join(tmpdir(), "sestina-frozen-bytes-")), path = join(directory, "figure.png");
  try {
    await writeFile(path, Buffer.from([1, 2, 3, 4]));
    await chmod(path, 0o640);
    await utimes(path, new Date(1_700_000_000_000), new Date(1_710_000_000_000));
    const originalMetadata = await stat(path);
    let calls = 0;
    await expect(saveFrozenBytes(path, new Uint8Array([9, 8, 7]), () => undefined, (bytes) => {
      calls += 1;
      if (calls === 2) throw Error("final_readback_failed");
      return bytes.length;
    })).rejects.toThrow("final_readback_failed");
    const restoredMetadata = await stat(path);
    expect(restoredMetadata.mode & 0o7777).toBe(originalMetadata.mode & 0o7777);
    expect(restoredMetadata.atimeMs).toBe(originalMetadata.atimeMs);
    expect(restoredMetadata.mtimeMs).toBe(originalMetadata.mtimeMs);
    expect(await readFile(path)).toEqual(Buffer.from([1, 2, 3, 4]));
    expect(await readdir(directory)).toEqual(["figure.png"]);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

it("protects a destination changed while the asynchronous source revalidation is pending", async () => {
  const directory = await mkdtemp(join(tmpdir(), "sestina-revalidate-save-")), path = join(directory, "稿件.pdf");
  try {
    await writeFile(path, "original");
    await expect(saveFrozenBytes(path, Buffer.from("frozen"), async () => {
      await writeFile(path, "new user content during revalidation");
    }, bytes => bytes.length)).rejects.toThrow("destination_changed");
    expect(await readFile(path, "utf8")).toBe("new user content during revalidation");
    expect(await readdir(directory)).toEqual(["稿件.pdf"]);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
