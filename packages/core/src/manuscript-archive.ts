import { createHash } from "node:crypto";
import { unzipSync, zipSync } from "fflate";

export interface ManuscriptHandoffFile {
  name: string;
  text: string;
  digest: string;
  bytes: number;
}
const requiredFiles = ["研究稿件.md", "来源与运行索引.json", "交接说明.md"];
const maximumBytes = 32 * 1024 * 1024;
const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

function checkedFiles(files: readonly ManuscriptHandoffFile[]) {
  if (files.length < 3 || files.length > 131)
    throw Error("handoff_files_invalid");
  const names = new Set<string>();
  let total = 0;
  return files.map(file => {
    if (typeof file.name !== "string" || file.name.length > 240 ||
      /[\\<>:"|?*]/.test(file.name) || Array.from(file.name).some(char => char.charCodeAt(0) < 32) || file.name.startsWith("/") ||
      file.name.split("/").some(p => !p || p === "." || p === ".." || /[. ]$/.test(p) || /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(p)))
      throw Error("handoff_path_invalid");
    const canonical = file.name.normalize("NFC").toLocaleLowerCase("en-US");
    if (names.has(canonical)) throw Error("handoff_path_collision");
    names.add(canonical);
    if (typeof file.text !== "string") throw Error("handoff_files_invalid");
    const bytes = Buffer.from(file.text, "utf8");
    total += bytes.length;
    if (bytes.length !== file.bytes || hash(bytes) !== file.digest || total > maximumBytes)
      throw Error("handoff_content_changed");
    return { ...file, content: bytes };
  });
}

/** Archive only the explicit, frozen file list. No filesystem discovery occurs. */
export function createManuscriptArchive(files: readonly ManuscriptHandoffFile[]) {
  const checked = checkedFiles(files);
  for (const name of requiredFiles)
    if (!checked.some(f => f.name === name)) throw Error("handoff_required_file_missing");
  const entries = Object.fromEntries(checked.map(file => [file.name, [file.content, {
    mtime: new Date("2000-01-01T00:00:00Z"), level: 6 as const,
  }]]));
  return zipSync(entries as Parameters<typeof zipSync>[0]);
}

/** Re-read archive entries, including size limits, before reporting a successful save. */
export function verifyManuscriptArchive(archive: Uint8Array, files: readonly ManuscriptHandoffFile[]) {
  const checked = checkedFiles(files);
  if (archive.length > maximumBytes + 1024 * 1024) throw Error("handoff_archive_invalid");
  const expected = new Map(checked.map(file => [file.name, file]));
  const seen = new Set<string>();
  const opened = unzipSync(archive, { filter: entry => {
    const file = expected.get(entry.name);
    if (!file || seen.has(entry.name) || entry.originalSize !== file.bytes)
      throw Error("handoff_archive_invalid");
    seen.add(entry.name);
    return true;
  }});
  if (Object.keys(opened).length !== checked.length || seen.size !== checked.length)
    throw Error("handoff_archive_invalid");
  for (const file of checked) {
    const content = opened[file.name];
    if (content?.length !== file.bytes || hash(content) !== file.digest)
      throw Error("handoff_archive_invalid");
  }
  return { files: checked.length, bytes: checked.reduce((sum, file) => sum + file.bytes, 0) };
}
