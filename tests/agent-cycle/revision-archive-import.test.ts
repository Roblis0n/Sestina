import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { createManuscriptArchive, readRevisionArchive } from "../../packages/core/src/manuscript-archive.js";

function syntheticArchive(version = "1.0.0", change = "") {
  function file(name: string, text: string) {
    return { name, text, digest: createHash("sha256").update(text).digest("hex"), bytes: Buffer.byteLength(text) };
  }
  const manuscript = { manuscriptId: "paper", revisionId: "draft" };
  const docs = [file("研究稿件.md", "稿件"), file("交接说明.md", "说明")];
  const reply = file("逐条回复.md", "已正式采纳");
  const entry = ({ name, bytes, digest }: ReturnType<typeof file>) => ({ path: name, bytes, digest });
  return createManuscriptArchive([...docs, change ? file(reply.name, change) : reply,
    file("来源与运行索引.json", JSON.stringify({ format: "sestina-manuscript-handoff", schemaVersion: "1.1.0", manuscript, files: docs.map(entry) })),
    file("返修来源与版本索引.json", JSON.stringify({ format: "sestina-revision-delivery", schemaVersion: version, manuscript, files: [entry(reply)] }))]);
}

it.each(["1.0.0", "2.0.0"])("reads both manifests and records the exact ZIP identity (%s)", version => {
  const bytes = syntheticArchive(version);
  const result = readRevisionArchive(bytes);
  expect(result.files).toHaveLength(5);
  expect(result.archiveDigest).toBe(createHash("sha256").update(bytes).digest("hex"));
  expect(result.archiveBytes).toBe(bytes.byteLength);
  expect(result.index.schemaVersion).toBe(version);
});

it("rejects incorrect content, future versions and incomplete archives before offering registration", () => {
  expect(() => readRevisionArchive(syntheticArchive("1.0.0", "已改写"))).toThrow("handoff_content_changed");
  expect(() => readRevisionArchive(syntheticArchive("3.0.0"))).toThrow("revision_index_invalid");
  expect(() => readRevisionArchive(syntheticArchive().slice(0, 60))).toThrow();
});
