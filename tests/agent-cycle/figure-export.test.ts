import { expect, it } from "vitest";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { saveFrozenFigureAsset } from "../../apps/desktop/src/figure-export.js";

it("saves exact binary figure bytes and preserves the existing asset when revalidation fails", async () => {
  const root = await mkdtemp(join(tmpdir(), "sestina-figure-save-")), path = join(root, "figure.png"), bytes = Buffer.from([137,80,78,71,13,10,26,10,0,255,128,0]), digest = createHash("sha256").update(bytes).digest("hex");
  try {
    await writeFile(path, "original");
    await expect(saveFrozenFigureAsset(path, bytes, digest, () => Promise.reject(Error("source_changed")))).rejects.toThrow("source_changed");
    expect(await readFile(path, "utf8")).toBe("original");
    expect(await readdir(root)).toEqual(["figure.png"]);
    await expect(saveFrozenFigureAsset(path, bytes, "0".repeat(64), () => Promise.resolve())).rejects.toThrow("figure_asset_changed");
    await expect(saveFrozenFigureAsset(path, bytes, digest, () => Promise.resolve())).rejects.toThrow("destination_exists");
    expect(await readFile(path, "utf8")).toBe("original");
    const alternate = join(root, "figure-2.png");
    const result = await saveFrozenFigureAsset(alternate, bytes, digest, () => Promise.resolve());
    expect(result).toEqual({ digest, bytes: bytes.length });
    expect(await readFile(alternate)).toEqual(bytes);
    expect((await readdir(root)).sort()).toEqual(["figure-2.png", "figure.png"]);
  } finally { await rm(root, { recursive: true, force: true }); }
});
