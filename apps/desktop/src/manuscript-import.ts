import { createHash } from "node:crypto";
import { lstat, open } from "node:fs/promises";
import { basename, extname } from "node:path";

/** Only the native picker supplies this path. No links, related files or URLs are read. */
export async function readSelectedManuscriptSnapshot(path: string, limit = 32 * 1024 * 1024) {
  const extension = extname(path).toLowerCase();
  const format = extension === ".docx" ? "docx" : [".md", ".markdown"].includes(extension) ? "markdown" : null;
  if (!format) throw Error("unsupported_format");
  const selected = await lstat(path);
  if (!selected.isFile() || selected.isSymbolicLink()) throw Error("permission_denied");
  if (!Number.isSafeInteger(selected.size) || selected.size > limit) throw Error("file_too_large");
  const same = (value: typeof selected) => value.isFile() && value.ino === selected.ino && value.dev === selected.dev && value.size === selected.size && value.mtimeMs === selected.mtimeMs && value.ctimeMs === selected.ctimeMs;
  const handle = await open(path, "r");
  try {
    if (!same(await handle.stat())) throw Error("source_changed");
    const readComplete = async () => {
      const buffer = Buffer.alloc(selected.size + 1); let position = 0;
      while (position < buffer.length) {
        const read = await handle.read(buffer, position, buffer.length - position, position);
        if (read.bytesRead === 0) break;
        position += read.bytesRead;
      }
      if (position !== selected.size) throw Error("source_changed");
      return buffer.subarray(0, position);
    };
    const bytes = await readComplete(), digest = createHash("sha256").update(bytes).digest("hex");
    // Re-read the same descriptor: metadata alone cannot prove a consistent snapshot.
    if (createHash("sha256").update(await readComplete()).digest("hex") !== digest || !same(await handle.stat())) throw Error("source_changed");
    const after = await lstat(path);
    if (after.isSymbolicLink() || !same(after)) throw Error("source_changed");
    return { name: basename(path), format, bytes, digest };
  } finally { await handle.close(); }
}
