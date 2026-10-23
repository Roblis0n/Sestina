import { createHash } from "node:crypto";
import { unzipSync, zipSync } from "fflate";

interface ManuscriptHandoffFileIdentity {
  name: string;
  digest: string;
  bytes: number;
  mimeType?: string;
}
export type ManuscriptHandoffFile =
  | (ManuscriptHandoffFileIdentity & { encoding: "utf8"; text: string; base64?: never })
  | (ManuscriptHandoffFileIdentity & { encoding: "base64"; base64: string; text?: never })
  /** Legacy UTF-8 entries remain readable; writers in this version emit an explicit encoding. */
  | (ManuscriptHandoffFileIdentity & { encoding?: undefined; text: string; base64?: never });
const requiredFiles = ["研究稿件.md", "来源与运行索引.json", "交接说明.md"];
const maximumBytes = 32 * 1024 * 1024;
const maximumFileBytes = 32 * 1024 * 1024;
const maximumBase64Chars = Math.ceil(maximumFileBytes / 3) * 4;
const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

function checkedFiles(files: readonly ManuscriptHandoffFile[]) {
  if (files.length < 3 || files.length > 2048)
    throw Error("handoff_files_invalid");
  const names = new Set<string>();
  let total = 0;
  return files.map(file => {
    const fields = file as unknown as Record<string, unknown>;
    if (typeof file.name !== "string" || file.name.length > 240 ||
      /[\\<>:"|?*]/.test(file.name) || Array.from(file.name).some(char => char.charCodeAt(0) < 32) || file.name.startsWith("/") ||
      file.name.split("/").some(p => !p || p === "." || p === ".." || /[. ]$/.test(p) || /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(p)))
      throw Error("handoff_path_invalid");
    const canonical = file.name.normalize("NFC").toLocaleLowerCase("en-US");
    if (names.has(canonical)) throw Error("handoff_path_collision");
    names.add(canonical);
    if (file.mimeType !== undefined && (typeof file.mimeType !== "string" || !/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i.test(file.mimeType) || file.mimeType.length > 128))
      throw Error("handoff_files_invalid");
    let bytes: Buffer;
    if (file.encoding === "base64") {
      if (typeof fields.base64 !== "string" || fields.text !== undefined || fields.base64.length > maximumBase64Chars ||
        !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(fields.base64))
        throw Error("handoff_files_invalid");
      bytes = Buffer.from(fields.base64, "base64");
      if (bytes.toString("base64") !== fields.base64) throw Error("handoff_files_invalid");
    } else {
      if ((fields.encoding !== undefined && fields.encoding !== "utf8") || typeof fields.text !== "string" || fields.base64 !== undefined)
        throw Error("handoff_files_invalid");
      bytes = Buffer.from(fields.text, "utf8");
    }
    total += bytes.length;
    if (!Number.isSafeInteger(file.bytes) || file.bytes < 0 || bytes.length > maximumFileBytes ||
      bytes.length !== file.bytes || !/^[a-f0-9]{64}$/.test(file.digest) || hash(bytes) !== file.digest || total > maximumBytes)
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
