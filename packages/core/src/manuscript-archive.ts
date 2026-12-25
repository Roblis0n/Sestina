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

function checkArchivePath(name: string) {
  if (typeof name !== "string" || name.length > 240 ||
    /[\\<>:"|?*]/.test(name) || Array.from(name).some(char => char.charCodeAt(0) < 32) || name.startsWith("/") ||
    name.split("/").some(p => !p || p === "." || p === ".." || /[. ]$/.test(p) || /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(p)))
    throw Error("handoff_path_invalid");
}

function checkedFiles(files: readonly ManuscriptHandoffFile[]) {
  if (files.length < 3 || files.length > 2048)
    throw Error("handoff_files_invalid");
  const names = new Set<string>();
  let total = 0;
  return files.map(file => {
    const fields = file as unknown as Record<string, unknown>;
    checkArchivePath(file.name);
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

const revisionIndex = "返修来源与版本索引.json";
const handoffIndex = "来源与运行索引.json";
function manifestRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("revision_index_invalid");
  return value as Record<string, unknown>;
}

/** Inspect only files claimed by the two manifests. No archive entry becomes a filesystem path. */
export function readRevisionArchive(archive: Uint8Array, manuscriptWordPath?: string) {
  if (archive.length > maximumBytes + 1024 * 1024) throw Error("handoff_archive_invalid");
  const seen = new Set<string>();
  let total = 0;
  const opened = unzipSync(archive, { filter(entry) {
    const key = entry.name.normalize("NFC").toLowerCase();
    total += entry.originalSize;
    if (seen.size >= 2048 || seen.has(key) || total > maximumBytes || !Number.isSafeInteger(total)
        || entry.originalSize < 0 || entry.originalSize > maximumFileBytes || ["__proto__", "constructor", "prototype"].includes(key))
      throw Error("handoff_archive_invalid");
    seen.add(key);
    return true;
  } });
  const files = Object.entries(opened).map(([path, bytes]) => ({ path, digest: hash(bytes), bytes: bytes.length }));
  if (files.length !== seen.size || files.reduce((sum, f) => sum + f.bytes, 0) !== total ||
    [...requiredFiles, revisionIndex].some(path => !Object.hasOwn(opened, path))) throw Error("handoff_archive_invalid");
  for (const { path } of files) checkArchivePath(path);
  function parseIndex(name: string) {
    try {
      const raw = opened[name];
      if (!raw || raw.length > 8 * 1024 * 1024) throw Error("revision_index_invalid");
      return manifestRecord(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw)));
    } catch { throw Error("revision_index_invalid"); }
  }
  const index = parseIndex(revisionIndex), manuscriptIndex = parseIndex(handoffIndex);
  if (index.format !== "sestina-revision-delivery" || !["1.0.0", "2.0.0", "2.1.0"].includes(String(index.schemaVersion))
    || manuscriptIndex.format !== "sestina-manuscript-handoff" || manuscriptIndex.schemaVersion !== "1.1.0")
    throw Error("revision_index_invalid");
  const expected = new Map(files.map(f => [f.path, f]));
  const declared = new Set([handoffIndex, revisionIndex]);
  for (const manifest of [manuscriptIndex, index]) {
    if (!Array.isArray(manifest.files) || manifest.files.length > 2048) throw Error("revision_index_invalid");
    const claims = new Set<string>();
    for (const raw of manifest.files) {
      const value = manifestRecord(raw);
      if (typeof value.path !== "string" || claims.has(value.path)) throw Error("revision_index_invalid");
      claims.add(value.path);
      const entry = expected.get(value.path);
      if (!entry || entry.bytes !== value.bytes || entry.digest !== value.digest) throw Error("handoff_content_changed");
      declared.add(entry.path);
    }
  }
  if (declared.size !== files.length) throw Error("handoff_archive_invalid");
  const word = index.wordReplies ?? index.wordThreadTransfer;
  const path = word && manifestRecord(word).path;
  if (word && (typeof path !== "string" || !path.endsWith(".docx") || !expected.has(path))) throw Error("revision_index_invalid");
  if (manuscriptWordPath && (!manuscriptWordPath.endsWith(".docx") || !expected.has(manuscriptWordPath))) throw Error("revision_word_missing");
  return { index, manuscriptIndex, files, archiveBytes: archive.byteLength, archiveDigest: hash(archive),
    ...(index.tracked === undefined ? {} : { trackedInputs: { ordinary: opened["研究稿件.docx"],
      discussion: opened["所选稿件（含原批注）.docx"] } }),
    wordBytes: manuscriptWordPath ? opened[manuscriptWordPath] : typeof path === "string" ? opened[path] : undefined };
}
