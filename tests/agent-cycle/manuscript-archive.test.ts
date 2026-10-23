import { expect, it } from "vitest";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import {
  createManuscriptArchive,
  verifyManuscriptArchive,
} from "../../packages/core/src/manuscript-archive.js";
const fflate = createRequire(new URL("../../packages/core/package.json", import.meta.url))("fflate") as {
  unzipSync(input: Uint8Array): Record<string, Uint8Array>;
  zipSync(input: Record<string, Uint8Array>): Uint8Array;
  strToU8(text: string): Uint8Array;
};
const unzipSync = (input: Uint8Array) => fflate.unzipSync(input),
  zipSync = (input: Record<string, Uint8Array>) => fflate.zipSync(input),
  strToU8 = (text: string) => fflate.strToU8(text);

function required<T>(value: T | undefined | null, label: string): T {
  if (value === undefined || value === null) throw Error(`fixture_value_missing:${label}`);
  return value;
}

const file = (name: string, text: string) => ({ name, text,
  encoding: "utf8" as const,
  digest: createHash("sha256").update(text).digest("hex"), bytes: Buffer.byteLength(text) });
const binaryFile = (name: string, bytes: Uint8Array) => ({ name, encoding: "base64" as const,
  base64: Buffer.from(bytes).toString("base64"), digest: createHash("sha256").update(bytes).digest("hex"), bytes: bytes.length });
const files = [file("研究稿件.md", "# 合成稿件\n\n中文段落。[^source-1]\n\n|值|样本|\n|---|---|\n|9|4|\n\n[^source-1]: 原文位置"),
  file("来源与运行索引.json", JSON.stringify({ manuscriptId: "synthetic", revisionId: "revision-1", files: [] })),
  file("交接说明.md", "未包含原始数据，不能独立重跑。"), file("附件/run-1/code.py", "print(9)\n")];

it("verifies the actual zipped bytes, exact selected paths, digests and editable Chinese manuscript", () => {
  const archive = createManuscriptArchive(files);
  expect(verifyManuscriptArchive(archive, files)).toEqual({ files: 4, bytes: files.reduce((sum, f) => sum + f.bytes, 0) });
  const opened = unzipSync(archive);
  expect(Object.keys(opened).sort()).toEqual(files.map(f => f.name).sort());
  expect(Buffer.from(required(opened["研究稿件.md"], "manuscript-file")).toString("utf8")).toContain("|9|4|");
  const changed = zipSync({ ...opened, "研究稿件.md": strToU8("stale manuscript") });
  expect(() => verifyManuscriptArchive(changed, files)).toThrow();
  expect(() => verifyManuscriptArchive(zipSync({ ...opened, "unselected.txt": strToU8("secret") }), files)).toThrow();
});

it("refuses traversal, Windows aliases, duplicate output paths and stale content before writing", () => {
  for (const name of ["../secret", "/absolute", "C:/private", "附件/../x", "附件\\x", "附件/CON.txt", "附件/x.", "附件/a:stream", "附件//x"])
    expect(() => createManuscriptArchive([...files, file(name, "bad")])).toThrow();
  expect(() => createManuscriptArchive([...files, file("附件/RUN-1/CODE.PY", "collision")])).toThrow();
  expect(() => createManuscriptArchive([{ ...required(files[0], "first-file"), text: "changed" }, ...files.slice(1)])).toThrow();
  expect(() => createManuscriptArchive(files.slice(1))).toThrow();
});

it("archives explicitly encoded binary assets as their exact bytes and rejects ambiguous or non-canonical encodings", () => {
  const pixels = new Uint8Array([0, 255, 137, 80, 78, 71, 13, 10, 26, 10, 128, 0, 254]),
    image = binaryFile("图形/figure-1/rev-1/figure.png", pixels),
    withImage = [...files, image], archive = createManuscriptArchive(withImage), opened = unzipSync(archive);
  expect(verifyManuscriptArchive(archive, withImage).files).toBe(withImage.length);
  expect(opened[image.name]).toEqual(pixels);

  expect(() => createManuscriptArchive([...files, { ...image, base64: `${image.base64}\n` }])).toThrow();
  const ambiguous = { ...image, text: "looks like text" } as never;
  expect(() => createManuscriptArchive([...files, ambiguous])).toThrow();
  expect(() => createManuscriptArchive([...files, { ...image, bytes: image.bytes + 1 }])).toThrow();
  expect(() => createManuscriptArchive([...files, { ...image, digest: "0".repeat(64) }])).toThrow();
});
