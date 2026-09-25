import { createHash, randomBytes } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  linkSync,
  unlinkSync,
  readdirSync,
} from "node:fs";
import { join } from "node:path";
import {
  KernelFault,
  parseManagedMaterial,
  kernelHash,
  kernelRecord,
  type MaterialBlob,
  parseAgentRecord,
} from "@sestina/research";
import type { StorageDatabase } from "@sestina/storage";

export function materialCopyRefs(db: StorageDatabase): MaterialBlob[] {
  if (
    !db.get(
      "SELECT name FROM sqlite_schema WHERE name='research_material_candidates'",
    )
  )
    return [];
  const refs = new Map<string, MaterialBlob>();
  for (const row of db.all<{ data: string }>(
    "SELECT data FROM research_material_candidates WHERE status<>'forgotten' ORDER BY candidate_id",
  )) {
    const material = parseManagedMaterial(
      kernelRecord(JSON.parse(row.data) as unknown, [
        "id",
        "projectId",
        "material",
        "createdAt",
      ]).material,
    );
    for (const blob of [material.original, material.parsed, material.index]) {
      if (refs.has(blob.digest) && refs.get(blob.digest)?.bytes !== blob.bytes)
        throw new KernelFault("corrupt_state");
      refs.set(blob.digest, blob);
    }
  }
  if(db.get("SELECT name FROM sqlite_schema WHERE name='research_agent_records'")) {
    for(const row of db.all<{data:string}>("SELECT data FROM research_agent_records WHERE kind='candidate'")) {
      const candidate=parseAgentRecord(JSON.parse(row.data));
      if(candidate.payload.status!=="indexed"&&candidate.payload.status!=="published")continue;
      const digest=String(candidate.payload.digest),bytes=Number(candidate.payload.bytes);
      if(refs.has(digest)&&refs.get(digest)?.bytes!==bytes)throw new KernelFault("corrupt_state");
      refs.set(digest,{digest,bytes});
    }
  }
  const result = [...refs.values()].sort((a, b) =>
    a.digest.localeCompare(b.digest),
  );
  if (
    result.length > 4096 ||
    result.reduce((n, b) => n + b.bytes, 0) > 512 * 1024 * 1024
  )
    throw new KernelFault("invalid_record");
  return result;
}
function blobPath(root: string, digest: string, create = false) {
  if (!/^[a-f0-9]{64}$/.test(digest)) throw new KernelFault("invalid_record");
  let path = root;
  for (const part of ["materials", "blobs"]) {
    path = join(path, part);
    if (existsSync(path)) {
      const stat = lstatSync(path);
      if (!stat.isDirectory() || stat.isSymbolicLink())
        throw new KernelFault("relation_mismatch");
    } else if (create) mkdirSync(path);
    else throw new KernelFault("corrupt_state");
  }
  return join(path, digest);
}
export function verifyMaterialCopy(root: string, ref: MaterialBlob) {
  const path = blobPath(root, ref.digest),
    stat = lstatSync(path);
  if (
    !stat.isFile() ||
    stat.isSymbolicLink() ||
    stat.size !== ref.bytes ||
    stat.size > 33554432
  )
    throw new KernelFault("corrupt_state");
  const bytes = readFileSync(path);
  if (createHash("sha256").update(bytes).digest("hex") !== ref.digest)
    throw new KernelFault("corrupt_state");
  return bytes;
}
export function copyMaterialClosure(
  sourceRoot: string,
  targetRoot: string,
  refs: readonly MaterialBlob[],
) {
  // Publish immutable verified bytes first. Database restore may safely fail later:
  // no canonical record can ever point at an unpublished file.
  for (const ref of refs) {
    const bytes = verifyMaterialCopy(sourceRoot, ref),
      target = blobPath(targetRoot, ref.digest, true);
    if (!existsSync(target)) {
      const stage = join(
        targetRoot,
        "materials",
        "blobs",
        ".copy-" + randomBytes(16).toString("hex"),
      );
      writeFileSync(stage, bytes, { flag: "wx", mode: 0o600 });
      try {
        linkSync(stage, target);
      } finally {
        unlinkSync(stage);
      }
    }
    verifyMaterialCopy(targetRoot, ref);
  }
}
export function verifyMaterialClosure(
  root: string,
  refs: readonly MaterialBlob[],
) {
  if (!refs.length && !existsSync(join(root, "materials"))) return;
  const directory = join(root, "materials");
  if (
    lstatSync(directory).isSymbolicLink() ||
    !lstatSync(directory).isDirectory() ||
    kernelHash(readdirSync(directory)) !== kernelHash(["blobs"])
  )
    throw new KernelFault("corrupt_state");
  const blobs = join(root, "materials", "blobs");
  if (lstatSync(blobs).isSymbolicLink() || !lstatSync(blobs).isDirectory())
    throw new KernelFault("corrupt_state");
  const actual = readdirSync(blobs).sort(),
    expected = refs.map((r) => r.digest).sort();
  if (kernelHash(actual) !== kernelHash(expected))
    throw new KernelFault("corrupt_state");
  for (const ref of refs) verifyMaterialCopy(root, ref);
}
