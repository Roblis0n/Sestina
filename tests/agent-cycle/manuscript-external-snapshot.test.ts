import { expect, it } from "vitest";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { readSelectedManuscriptSnapshot } from "../../apps/desktop/src/manuscript-import.js";

it("freezes complete selected bytes without changing the original and rejects unsupported or oversized input", async () => {
  const directory = await mkdtemp(join(tmpdir(), "sestina-external-snapshot-"));
  try {
    const path = join(directory, "external.md"), content = Buffer.from("# 合成稿\n\n" + "完整外部修改。\n".repeat(500));
    await writeFile(path, content);
    const snapshot = await readSelectedManuscriptSnapshot(path);
    expect(snapshot.format).toBe("markdown");
    expect(Buffer.from(snapshot.bytes)).toEqual(content);
    expect(snapshot.digest).toBe(createHash("sha256").update(content).digest("hex"));
    expect(await readFile(path)).toEqual(content);
    await expect(readSelectedManuscriptSnapshot(path, 32)).rejects.toThrow("file_too_large");
    await expect(readSelectedManuscriptSnapshot(directory)).rejects.toThrow();
    const unsupported = join(directory, "external.pdf"); await writeFile(unsupported, "text");
    await expect(readSelectedManuscriptSnapshot(unsupported)).rejects.toThrow("unsupported_format");
  } finally { await rm(directory, { recursive: true, force: true }); }
});
