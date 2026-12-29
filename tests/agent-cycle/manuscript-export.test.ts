import { expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { unlinkSync, writeFileSync } from "node:fs";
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

it("preserves an equal-length edit with the same modification time during export", async () => {
  const directory = await mkdtemp(join(tmpdir(), "sestina-same-size-edit-"));
  const path = join(directory, "合稿.docx");
  const timestamp = new Date(1_710_000_000_000);
  try {
    await writeFile(path, "draft-v1");
    await utimes(path, timestamp, timestamp);
    const before = await stat(path);
    await expect(saveFrozenBytes(path, Buffer.from("exported"), async () => {
      execFileSync(process.execPath, ["-e", `
        const fs = require("node:fs");
        const time = new Date(process.argv[2]);
        fs.writeFileSync(process.argv[1], "draft-v2");
        fs.utimesSync(process.argv[1], time, time);
      `, path, timestamp.toISOString()], { windowsHide: true, timeout: 10000 });
      const after = await stat(path);
      expect([after.ino, after.size, after.mtimeMs]).toEqual([before.ino, before.size, before.mtimeMs]);
    }, bytes => bytes.length)).rejects.toThrow("destination_changed");
    expect(await readFile(path, "utf8")).toBe("draft-v2");
    expect(await readdir(directory)).toEqual(["合稿.docx"]);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

it("publishes revision deliveries without replacing existing or concurrently created files", async () => {
  const directory = await mkdtemp(join(tmpdir(), "sestina-no-overwrite-")), path = join(directory, "返修.zip");
  try {
    await writeFile(path, "previous delivery");
    await expect(saveFrozenManuscriptArchive(path, files, () => undefined, { noOverwrite: true })).rejects.toThrow("destination_exists");
    expect(await readFile(path, "utf8")).toBe("previous delivery");
    const racePath = join(directory, "concurrent.zip");
    await expect(saveFrozenManuscriptArchive(racePath, files, async () => { await writeFile(racePath, "other writer"); },
      { noOverwrite: true })).rejects.toThrow("destination_exists");
    expect(await readFile(racePath, "utf8")).toBe("other writer");
    const concurrentPath = join(directory, "race.zip");
    const outcomes = await Promise.allSettled([
      saveFrozenBytes(concurrentPath, Buffer.from("first"), () => undefined, bytes => bytes.length, { noOverwrite: true }),
      saveFrozenBytes(concurrentPath, Buffer.from("second"), () => undefined, bytes => bytes.length, { noOverwrite: true }),
    ]);
    expect(outcomes.filter(outcome => outcome.status === "fulfilled")).toHaveLength(1);
    expect(outcomes.filter(outcome => outcome.status === "rejected")).toHaveLength(1);
    expect(["first", "second"]).toContain(await readFile(concurrentPath, "utf8"));
    expect((await readdir(directory)).sort()).toEqual(["concurrent.zip", "race.zip", "返修.zip"].sort());
  } finally { await rm(directory, { recursive: true, force: true }); }
});

it("never reports success when final verification fails and keeps the complete staged bytes", async () => {
  const directory = await mkdtemp(join(tmpdir(), "sestina-no-overwrite-failure-")), path = join(directory, "返修.zip");
  try {
    let calls = 0;
    await expect(saveFrozenBytes(path, Buffer.from("frozen"), () => undefined, bytes => {
      calls += 1;
      if (calls === 2) throw Error("final_readback_failed");
      return bytes.length;
    }, { noOverwrite: true })).rejects.toThrow("final_readback_failed");
    expect(await readdir(directory)).toEqual(["返修.zip"]);
    expect(await readFile(path, "utf8")).toBe("frozen");
  } finally { await rm(directory, { recursive: true, force: true }); }
});

it("does not remove another writer's replacement if verification fails after publishing", async () => {
  const directory = await mkdtemp(join(tmpdir(), "sestina-replaced-delivery-")), path = join(directory, "返修.zip");
  try {
    let calls = 0;
    await expect(saveFrozenBytes(path, Buffer.from("frozen"), () => undefined, bytes => {
      calls += 1;
      if (calls === 2) {
        unlinkSync(path);
        writeFileSync(path, "other writer");
        throw Error("final_readback_failed");
      }
      return bytes.length;
    }, { noOverwrite: true })).rejects.toThrow("final_readback_failed");
    expect(await readFile(path, "utf8")).toBe("other writer");
    expect(await readdir(directory)).toEqual(["返修.zip"]);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

it("rechecks the frozen evidence after publishing before reporting delivery success", async () => {
  const directory = await mkdtemp(join(tmpdir(), "sestina-after-publish-check-")), path = join(directory, "返修.zip");
  try {
    let checks = 0;
    await expect(saveFrozenBytes(path, Buffer.from("complete bytes"), () => {
      checks += 1;
      if (checks === 2) throw Error("source_changed");
    }, bytes => bytes.length, { noOverwrite: true })).rejects.toThrow("source_changed");
    expect(checks).toBe(2);
    expect(await readFile(path, "utf8")).toBe("complete bytes");
    expect(await readdir(directory)).toEqual(["返修.zip"]);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

it("detects a target changed during the final evidence recheck", async () => {
  const directory = await mkdtemp(join(tmpdir(), "sestina-after-publish-target-")), path = join(directory, "返修.zip");
  try {
    let checks = 0;
    await expect(saveFrozenBytes(path, Buffer.from("complete bytes"), async () => {
      checks += 1;
      if (checks === 2) await writeFile(path, "other content");
    }, bytes => {
      if (Buffer.from(bytes).toString("utf8") !== "complete bytes") throw Error("destination_changed");
      return bytes.length;
    }, { noOverwrite: true })).rejects.toThrow("destination_changed");
    expect(await readFile(path, "utf8")).toBe("other content");
    expect(await readdir(directory)).toEqual(["返修.zip"]);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
