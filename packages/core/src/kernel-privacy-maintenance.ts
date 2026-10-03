import { verifyManagedRecoveryBundle } from "./recovery.js";
import { lstat, readdir, readFile, realpath, unlink } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import {
  MaintenanceGuard,
  hashFile,
  openDatabase,
  readSchemaVersion,
  withTransaction,
  type StorageDatabase,
} from "@sestina/storage";
import { readKernelSnapshot, validateKernelDatabase } from "@sestina/research-store";
import {
  KernelFault,
  kernelHash,
  kernelCanonicalJson,
  kernelRecord,
  kernelText,
  kernelInteger,
  parseManagedMaterial,
  parseAgentRecord,
} from "@sestina/research";

export interface CopyFile {
  locationToken: string;
  contentHash: string;
}
export interface CleanupPlan {
  projectId: string;
  sourceRevision: number;
  files: CopyFile[];
  blocked: string[];
  planHash: string;
}
const pendingId = "kernel-privacy-cleanup";
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;

function savedPlan(raw: string): CleanupPlan {
  const value: unknown = JSON.parse(raw);
  const parent = kernelRecord(value, ["plan", "completed", "pagesPurged", "restoresBlocked", "externalCopies", "copyAction"]);
  const plan = kernelRecord(parent.plan, ["projectId", "sourceRevision", "files", "blocked", "planHash"]);
  kernelText(plan.projectId,160); kernelInteger(plan.sourceRevision); kernelText(plan.planHash,64);
  if (!Array.isArray(plan.files) || plan.files.length>10000 || !Array.isArray(plan.blocked) || plan.blocked.length>10000) throw new KernelFault("corrupt_state");
  for(const entry of plan.files) { const file=kernelRecord(entry,["locationToken","contentHash"]);kernelText(file.locationToken,4096);kernelText(file.contentHash,64); }
  for(const entry of plan.blocked) kernelText(entry,4096);
  const plannedFiles=plan.files;
  if(!Array.isArray(parent.completed) || parent.completed.length>10000 || parent.completed.some(entry=>typeof entry!=="string" || !plannedFiles.some(file=>(file as CopyFile).locationToken===entry))) throw new KernelFault("corrupt_state");
  if(typeof parent.pagesPurged!=="boolean" || parent.restoresBlocked!==true || parent.externalCopies!=="not_controlled" || (parent.copyAction!==undefined && parent.copyAction!=="delete" && parent.copyAction!=="retire")) throw new KernelFault("corrupt_state");
  return plan as unknown as CleanupPlan;
}

async function safeFile(root: string, token: string): Promise<string> {
  if (
    !token ||
    token.includes("\\") ||
    token.split("/").some((v) => !v || v === "." || v === "..")
  )
    throw new KernelFault("invalid_record");
  const target = resolve(root, ...token.split("/"));
  if (!target.startsWith(root + sep))
    throw new KernelFault("relation_mismatch");
  let path = root;
  for (const part of token.split("/")) {
    path = join(path, part);
    const stat = await lstat(path);
    if (stat.isSymbolicLink()) throw new KernelFault("relation_mismatch");
  }
  if (!(await lstat(target)).isFile() || (await realpath(target)) !== target)
    throw new KernelFault("relation_mismatch");
  return target;
}
async function directoryFiles(
  root: string,
  directory: string,
): Promise<CopyFile[]> {
  const result: CopyFile[] = [];
  async function walk(path: string): Promise<void> {
    const stat = await lstat(path);
    if (stat.isSymbolicLink()) throw new KernelFault("relation_mismatch");
    if (stat.isDirectory())
      for (const entry of await readdir(path)) await walk(join(path, entry));
    else {
      const token = relative(root, path).split(sep).join("/");
      result.push({
        locationToken: token,
        contentHash: await hashFile(await safeFile(root, token)),
      });
      if (result.length > 10_000) throw new KernelFault("invalid_record");
    }
  }
  try {
    await walk(directory);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
  return result;
}
export async function inspectKernelPrivacyCopies(
  db: StorageDatabase,
  projectId: string,
): Promise<CleanupPlan> {
  const snapshot = readKernelSnapshot(db, projectId),
    root = await realpath(dirname(db.path));
  const files: CopyFile[] = [],
    blocked: string[] = [];
  if (db.get("SELECT name FROM sqlite_schema WHERE name='research_material_candidates'")) {
    const rows = db.all<{status:string;data:string}>("SELECT status,data FROM research_material_candidates WHERE project_id=?", projectId);
    const active = new Set(rows.filter(r=>r.status!=="forgotten").flatMap(r=>{const m=parseManagedMaterial(kernelRecord(JSON.parse(r.data) as unknown,["id","projectId","material","createdAt"]).material);return [m.original.digest,m.parsed.digest,m.index.digest];}));
    const forgotten = new Set(rows.filter(r=>r.status==="forgotten").flatMap(r=>{const m=parseManagedMaterial(kernelRecord(JSON.parse(r.data) as unknown,["id","projectId","material","createdAt"]).material);return [m.original.digest,m.parsed.digest,m.index.digest];}));
    if(db.get("SELECT name FROM sqlite_schema WHERE name='research_agent_records'"))for(const row of db.all<{data:string}>("SELECT data FROM research_agent_records WHERE kind='candidate' AND run_id IN (SELECT run_id FROM research_agent_runs WHERE project_id=?)",projectId)) {
      const record=parseAgentRecord(JSON.parse(row.data));
      (record.payload.status==="forgotten"?forgotten:active).add(String(record.payload.digest));
    }
    for (const digest of forgotten) if (!active.has(digest)) {
      const token = `materials/blobs/${digest}`;
      try { const path=await safeFile(root,token); if(await hashFile(path)!==digest) throw new KernelFault("corrupt_state");files.push({locationToken:token,contentHash:digest}); }
      catch(e){if((e as NodeJS.ErrnoException).code!=="ENOENT")blocked.push(token);}
    }
    // Publication journals identify only files produced by this project. Unknown
    // files and pending candidates are never treated as disposable cache.
    const publications = join(root,"materials","publications");
    let journals: string[] = [];
    try { if ((await lstat(publications)).isSymbolicLink()) throw new KernelFault("relation_mismatch"); journals = await readdir(publications); }
    catch(e) { if((e as NodeJS.ErrnoException).code!=="ENOENT")throw e; }
    for(const name of journals) {
      const token = `materials/publications/${name}`;
      try {
        if(!/^[a-f0-9]{64}\.json$/.test(name)) { blocked.push(token); continue; }
        const path=await safeFile(root,token);
        if((await lstat(path)).size>262144)throw new KernelFault("invalid_record");
        const intent=kernelRecord(JSON.parse(await readFile(path,"utf8")) as unknown,["inputHash","candidate"]);
        const candidate=kernelRecord(intent.candidate,["id","projectId","material","createdAt"]);
        if(candidate.projectId!==projectId)throw new KernelFault("relation_mismatch");
        const material=parseManagedMaterial(candidate.material);
        const row=db.get<{status:string}>("SELECT status FROM research_material_candidates WHERE project_id=? AND candidate_id=?",projectId,material.candidateId);
        if(row && row.status!=="forgotten")continue;
        files.push({locationToken:token,contentHash:await hashFile(path)});
        for(const ref of [material.original,material.parsed,material.index])if(!active.has(ref.digest)) {
          const blobToken=`materials/blobs/${ref.digest}`;
          try {const blob=await safeFile(root,blobToken);if((await lstat(blob)).size!==ref.bytes||await hashFile(blob)!==ref.digest)throw new KernelFault("corrupt_state");if(!files.some(f=>f.locationToken===blobToken))files.push({locationToken:blobToken,contentHash:ref.digest});}
          catch(e){if((e as NodeJS.ErrnoException).code!=="ENOENT")blocked.push(blobToken);}
        }
      }catch{blocked.push(token);}
    }
  }
  for (const copy of db.all<{location_token:string;content_hash:string}>("SELECT location_token,content_hash FROM research_copy_inventory WHERE project_id=? AND copy_kind='managed_backup' AND (copy_id LIKE 'material-schema-%' OR copy_id LIKE 'agent-schema-%')",projectId)) {
    try { const path=await safeFile(root,copy.location_token);if(await hashFile(path)!==copy.content_hash)throw new KernelFault("corrupt_state");files.push({locationToken:copy.location_token,contentHash:copy.content_hash});const sidecar=copy.location_token+".sha256";files.push({locationToken:sidecar,contentHash:await hashFile(await safeFile(root,sidecar))}); }
    catch(e){if((e as NodeJS.ErrnoException).code!=="ENOENT")blocked.push(copy.location_token);}
  }
  // A process may die after publishing its snapshot but before recording the
  // inventory row. Recognize only verified same-project, standard snapshots.
  const backupRoot = join(root, "backups");
  const backupNames = await readdir(backupRoot).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  });
  for (const name of backupNames.filter(name => /^sestina-v(?:25|26|27|28|29|30|31|32)-backup-[\w-]+\.sqlite$/.test(name))) {
    const token = `backups/${name}`;
    if (files.some(file => file.locationToken === token)) continue;
    try {
      const path = await safeFile(root, token), digest = await hashFile(path);
      const sidecar = await safeFile(root, token + ".sha256");
      if ((await lstat(sidecar)).size > 128 || (await readFile(sidecar, "utf8")).trim() !== digest) throw new KernelFault("corrupt_state");
      const saved = await openDatabase({ path, readOnly: true, immutable: true, migrate: false });
      try {
        if (![25, 26, 27, 28, 29, 30, 31, 32].includes(readSchemaVersion(saved)) || saved.all("SELECT project_id FROM research_projects").length !== 1 || !saved.get("SELECT project_id FROM research_projects WHERE project_id=?", projectId)) throw new KernelFault("corrupt_state");
        validateKernelDatabase(saved, projectId, undefined, true);
      } finally { saved.close(); }
      files.push({ locationToken: token, contentHash: digest }, { locationToken: token + ".sha256", contentHash: await hashFile(sidecar) });
    } catch { blocked.push(token); }
  }
  for (const run of db.all<{ run_id: string }>(
    "SELECT run_id FROM research_migration_runs WHERE project_id=?",
    projectId,
  )) {
    if (!uuid.test(run.run_id)) throw new KernelFault("corrupt_state");
    for (const folder of ["backup", "original", "staging"])
      files.push(
        ...(await directoryFiles(
          root,
          join(root, "kernel-migrations", run.run_id, folder),
        )),
      );
  }
  for (const area of ["manual", "forensic"]) {
    const base = join(root, "backups", area);
    let entries: string[];
    try {
      if ((await lstat(base)).isSymbolicLink())
        throw new KernelFault("relation_mismatch");
      entries = await readdir(base);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw e;
    }
    for (const id of entries) {
      const token = `backups/${area}/${id}`;
      try {
        const entries = await directoryFiles(root, join(base, id));
        if (entries.length === 0) continue;
        const manifestFile = await safeFile(root, `${token}/manifest.json`);
        if ((await lstat(manifestFile)).size > 1_048_576)
          throw new KernelFault("invalid_record");
        const rawManifest: unknown = JSON.parse(await readFile(manifestFile, "utf8"));
        if (area === "forensic") {
          const manifest = kernelRecord(rawManifest, ["schemaVersion", "forensicId", "kind", "createdAt", "projectId", "files"]);
          if (manifest.schemaVersion !== "1.0.0" || manifest.kind !== "forensic_pre_restore" || manifest.projectId !== projectId || manifest.forensicId !== id || !/^forensic_\d{8}T\d{9}Z_[0-9a-f]{12}$/.test(id) || !Array.isArray(manifest.files) || manifest.files.length < 1 || manifest.files.length > 4) throw new KernelFault("relation_mismatch");
          const names = new Set<string>();
          for (const value of manifest.files) {
            const file = kernelRecord(value, ["name", "sha256", "sizeBytes"]);
            kernelText(file.name, 100); kernelText(file.sha256, 64); kernelInteger(file.sizeBytes, 0);
            const name = file.name, digest = file.sha256;
            if (!["state.sqlite", "state.sqlite-wal", "state.sqlite-shm", "research-brief.yaml"].includes(name) || names.has(name) || !/^[a-f0-9]{64}$/.test(digest)) throw new KernelFault("relation_mismatch");
            names.add(name);
            const path = await safeFile(root, `${token}/${name}`);
            if ((await lstat(path)).size !== file.sizeBytes || await hashFile(path) !== digest) throw new KernelFault("corrupt_state");
          }
          if (!names.has("state.sqlite") || entries.length !== names.size + 1) throw new KernelFault("relation_mismatch");
          files.push(...entries);
          continue;
        }
        const manifest = rawManifest as {
          projectId: string;
          backupId: string;
        };
        if (
          manifest.projectId !== projectId ||
          manifest.backupId !== id ||
          !/^(?:bkp|pre|upg)_\d{8}T\d{9}Z_[0-9a-f]{12}$/.test(id)
        )
          throw new KernelFault("relation_mismatch");
        if (area !== "manual") throw new KernelFault("relation_mismatch");
        const verified = await verifyManagedRecoveryBundle(dirname(root), id);
        if (verified.projectId !== projectId) throw new KernelFault("relation_mismatch");
        files.push(...entries);
      } catch {
        blocked.push(token);
      }
    }
  }
  for (const name of await readdir(root)) {
    if (/^\.brief-publish-[a-f0-9-]{36}\.tmp$/.test(name))
      files.push({
        locationToken: name,
        contentHash: await hashFile(await safeFile(root, name)),
      });
  }
  files.sort((a, b) => a.locationToken.localeCompare(b.locationToken));
  blocked.sort();
  const body = {
    projectId,
    sourceRevision: snapshot.head.revision,
    files,
    blocked,
  };
  return { ...body, planHash: kernelHash(body) };
}

export function kernelPrivacyCleanupStatus(
  db: StorageDatabase,
  projectId: string,
) {
  const row = db.get<{ status: string; data: string; source_revision: number }>(
    "SELECT status,data,source_revision FROM research_copy_inventory WHERE project_id=? AND copy_id=?",
    projectId,
    pendingId,
  );
  const forgotten = db.get<{ revision: number | null }>(
    "SELECT MAX(source_revision) revision FROM research_privacy_redactions WHERE project_id=? AND source_revision>1",
    projectId,
  )?.revision;
  return {
    status:
      row && ["removed","retained"].includes(row.status) && row.source_revision >= (forgotten ?? 0)
        ? row.status === "retained" ? "complete_retained" : "complete"
        : forgotten
          ? "cleanup_required"
          : "not_required",
    details: row ? (JSON.parse(row.data) as unknown) : null,
    externalCopies: "not_controlled",
    previouslySentContent: "cannot_recall",
  };
}

/** Explicit cleanup after Forget: failures leave the committed tombstone and a resumable file list. */
export async function cleanupKernelPrivacyCopies(
  db: StorageDatabase,
  projectId: string,
  planHash: string,
  resume = false,
  fault?: (token: string) => void,
  copyAction: "delete" | "retire" = "delete",
) {
  if (
    !db.get(
      "SELECT 1 FROM research_privacy_redactions WHERE project_id=? AND source_revision>1",
      projectId,
    )
  )
    throw new KernelFault("illegal_transition");
  const guard = await MaintenanceGuard.acquire({
    databasePath: db.path,
    scope: "retention",
    ownerId: "kernel-privacy-cleanup",
  });
  db.maintenanceOwned = true;
  try {
    if(!["delete","retire"].includes(copyAction)) throw new KernelFault("invalid_record");
    const previous = db.get<{ data: string }>(
      "SELECT data FROM research_copy_inventory WHERE project_id=? AND copy_id=?",
      projectId,
      pendingId,
    );
    const plan: CleanupPlan =
      resume && previous
        ? savedPlan(previous.data)
        : await inspectKernelPrivacyCopies(db, projectId);
    if(resume && previous && ((JSON.parse(previous.data) as {copyAction?:string}).copyAction ?? "delete")!==copyAction) throw new KernelFault("stale_object");
    if (
      plan.planHash !== planHash ||
      plan.projectId !== projectId ||
      plan.blocked.length
    )
      throw new KernelFault("stale_object");
    const { planHash: savedHash, ...body } = plan;
    if (
      kernelHash(body) !== savedHash ||
      plan.files.length > 10_000 ||
      plan.files.some(
        (file) =>
          !/^(?:kernel-migrations\/[a-f0-9-]{36}\/(?:backup|original|staging)\/|backups\/(?:manual|forensic)\/|backups\/sestina-v(?:25|26|27|28|29|30|31|32)[^/]+\.sqlite(?:\.sha256)?$|materials\/blobs\/[a-f0-9]{64}$|materials\/publications\/[a-f0-9]{64}\.json$|\.brief-publish-[a-f0-9-]{36}\.tmp$)/.test(
            file.locationToken,
          ),
      )
    )
      throw new KernelFault("corrupt_state");
    const root = await realpath(dirname(db.path));
    const save = (status: "unverified" | "removed" | "retained", completed: string[]) => {
      withTransaction(db, () => {
        db.withKernelWrite("workflow", () => {
          db.run(
            "INSERT INTO research_copy_inventory(copy_id,project_id,copy_kind,location_token,source_revision,content_hash,status,created_at,data) VALUES(?,?,'temporary','controlled_privacy_cleanup',?,?,?,datetime('now'),?) ON CONFLICT(copy_id) DO UPDATE SET status=excluded.status,data=excluded.data,source_revision=excluded.source_revision,content_hash=excluded.content_hash",
            pendingId,
            projectId,
            plan.sourceRevision,
            plan.planHash,
            status,
            kernelCanonicalJson({
              plan,
              completed,
              copyAction,
              pagesPurged: status !== "unverified",
              restoresBlocked: true,
              externalCopies: "not_controlled",
            }),
          );
        });
      });
    };
    const completed: string[] =
      resume && previous
        ? (JSON.parse(previous.data) as { completed: string[] }).completed
        : [];
    save("unverified", completed);
    for (const file of plan.files) {
      try {
        const target = await safeFile(root, file.locationToken);
        if ((await hashFile(target)) !== file.contentHash)
          throw new KernelFault("stale_object");
        fault?.(file.locationToken);
        if(copyAction === "delete" || file.locationToken.startsWith(".brief-publish-")) await unlink(target);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "ENOENT" || copyAction === "retire") throw e;
      }
      if (!completed.includes(file.locationToken))
        completed.push(file.locationToken);
      save("unverified", completed);
    }
    db.purgeKernelFreePages();
    // This final record contains only hashes and cleanup facts. The old frames
    // have already been removed; no second rewrite of canonical data is needed.
    withTransaction(db, () => { db.withKernelWrite("workflow", () => {
      for (const row of db.all<{copy_id:string;location_token:string;data:string}>("SELECT copy_id,location_token,data FROM research_copy_inventory WHERE project_id=? AND copy_kind='pre_migration_backup'", projectId)) {
        if (!plan.files.some(file => file.locationToken.startsWith(`kernel-migrations/${row.location_token}/backup/`))) continue;
        db.run("UPDATE research_copy_inventory SET status=?,data=? WHERE project_id=? AND copy_id=?", copyAction === "delete" ? "removed" : "retained", kernelCanonicalJson({ ...JSON.parse(row.data), privacyPlanHash: plan.planHash, copyAction, restoresBlocked:true }), projectId,row.copy_id);
      }
    }); });
    save(copyAction === "delete" ? "removed" : "retained", completed);
    return kernelPrivacyCleanupStatus(db, projectId);
  } finally {
    db.maintenanceOwned = false;
    guard.release();
  }
}
