import { materialCopyRefs, copyMaterialClosure, verifyMaterialClosure, verifyMaterialCopy } from "./material-copies.js";
import type { MaterialBlob } from "@sestina/research";
import { createHash, randomBytes } from "node:crypto";
import {
  copyFile,
  lstat,
  mkdir,
  open,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, relative, resolve, sep } from "node:path";
import {
  AGENT_SCHEMA_VERSION,
  backupDatabase,
  assertInsideRoot,
  checkDatabaseIntegrity,
  hashFile,
  MaintenanceGuard,
  acquireProjectWriteLease,
  openDatabase,
  readSchemaVersion,
  RUNTIME_VERSION,
  SCHEMA_VERSION,
  type StorageDatabase,
} from "@sestina/storage";
import { SESTINA_RELEASE_CONTRACT } from "@sestina/schema";
import {
  coreErr,
  coreOk,
  type CoreErrorCode,
  type CoreResult,
} from "./errors.js";
import { openLegacyResearchReader as openSestina } from "./legacy-reader.js";
import {
  validateKernelDatabase,
  readKernelSnapshot,
} from "@sestina/research-store";
import { kernelHash } from "@sestina/research";

const MANIFEST_SCHEMA_VERSION = "1.0.0" as const;
const DATABASE_FILE = "state.sqlite";
const DATABASE_HASH_FILE = "state.sqlite.sha256";
const BRIEF_FILE = "research-brief.yaml";
const BRIEF_HASH_FILE = "research-brief.yaml.sha256";
const MANIFEST_FILE = "manifest.json";
const RESTORE_JOURNAL = ".managed-restore.json";
const RESTORE_FILES = [
  DATABASE_FILE,
  `${DATABASE_FILE}-wal`,
  `${DATABASE_FILE}-shm`,
  BRIEF_FILE,
] as const;
const MAX_MANIFEST_BYTES = 1024 * 1024;
const MAX_BRIEF_BYTES = 4 * 1024 * 1024;
const MAX_DATABASE_BYTES = 16 * 1024 * 1024 * 1024;
const MANAGED_ID = /^(?:bkp|pre|upg)_\d{8}T\d{9}Z_[0-9a-f]{12}$/;
const MANUAL_ID = /^bkp_\d{8}T\d{9}Z_[0-9a-f]{12}$/;
const PRE_UPGRADE_ID = /^upg_\d{8}T\d{9}Z_[0-9a-f]{12}$/;
const FORENSIC_ID = /^forensic_\d{8}T\d{9}Z_[0-9a-f]{12}$/;
const MANIFEST_KEYS = [
  "activeBriefId",
  "activeBriefVersionId",
  "backupId",
  "bindingHash",
  "brief",
  "createdAt",
  "database",
  "databaseSchemaVersion",
  "kind",
  "projectId",
  "runtimeVersion",
  "schemaVersion",
] as const;

export interface RecoveryFaultInjection {
  readonly beforePublish?: () => void | Promise<void>;
  readonly afterSourceValidation?: () => void | Promise<void>;
  readonly beforeBriefCommit?: () => void | Promise<void>;
  readonly beforeRollback?: () => void | Promise<void>;
  readonly beforeRollbackCleanup?: () => void | Promise<void>;
}

export interface ProjectRecoveryOptions {
  readonly projectRoot: string;
  readonly kernelRecovery?: boolean;
  readonly maintenanceBusyTimeoutMs?: number;
  readonly faultInjection?: RecoveryFaultInjection;
}

export interface RestoreProjectStateOptions extends ProjectRecoveryOptions {
  readonly backupId: string;
  readonly confirmed: boolean;
  readonly expectedStateHash?: string;
  readonly expectedManifestHash?: string;
}

export interface PreviewProjectStateRestoreOptions {
  readonly projectRoot: string;
  readonly backupId: string;
  readonly kernelRecovery?: boolean;
}

export interface RecoveryBackupSummary {
  readonly backupId: string;
  readonly kind: "manual" | "pre_restore" | "pre_upgrade";
  readonly createdAt?: string;
  readonly projectId?: string;
  readonly databaseSchemaVersion?: number;
  readonly databaseSizeBytes?: number;
  readonly briefSizeBytes?: number;
  readonly verification: "verified" | "failed";
  readonly valid: boolean;
}

export interface ProjectRecoveryStatus {
  readonly currentState: "healthy" | "recovery_required";
  readonly databaseIntegrity: "ok" | "failed" | "missing";
  readonly currentBriefBinding: "matched" | "mismatched" | "unavailable";
  readonly schema: {
    readonly status:
      "recognized" | "too_old" | "too_new" | "migration_failed" | "unavailable";
    readonly version?: number;
    readonly failedVersion?: number;
    readonly supportedVersion: number;
    readonly supportedMinimum: number;
  };
  readonly projectId?: string;
  readonly restoreAvailable: boolean;
  readonly interruptedRestore?: boolean;
  readonly backups: readonly RecoveryBackupSummary[];
  readonly networkUsed: false;
}

export interface ProjectStateBackupResult {
  readonly backupId: string;
  readonly kind: "manual" | "pre_restore" | "pre_upgrade";
  readonly projectId: string;
  readonly integrity: "ok";
  readonly briefBinding: "matched";
  readonly databaseHash: string;
  readonly briefHash: string;
  readonly bindingHash: string;
  readonly databaseSchemaVersion: number;
  readonly databaseSizeBytes: number;
  readonly briefSizeBytes: number;
  readonly networkUsed: false;
}

export interface ProjectStateRestorePreview {
  readonly currentStateHash?: string;
  readonly backupId: string;
  readonly kind: "manual" | "pre_restore" | "pre_upgrade";
  readonly projectId: string;
  readonly createdAt: string;
  readonly databaseIntegrity: "ok";
  readonly briefBinding: "matched";
  readonly databaseSchemaVersion: number;
  readonly databaseSizeBytes: number;
  readonly briefSizeBytes: number;
  readonly runtimeVersion: string;
  readonly manifestHash: string;
  readonly bindingHash: string;
  readonly compatibility: "supported";
  readonly currentStatePreservation: "complete_bundle_or_forensic_copy";
  readonly confirmationRequired: true;
  readonly networkUsed: false;
}

export interface ProjectStateRestoreResult {
  readonly restored: true;
  readonly backupId: string;
  readonly projectId: string;
  readonly preRestoreBackupId: string;
  readonly forensicCopyPreserved: boolean;
  readonly databaseIntegrity: "ok";
  readonly briefBinding: "matched";
  readonly sourceManifestHash: string;
  readonly sourceBindingHash: string;
  readonly rollback: {
    readonly performed: false;
    readonly currentStatePreserved: true;
  };
  readonly networkUsed: false;
}

export interface RecoveryDiagnosticIssue {
  readonly kind: "database" | "material" | "manifest" | "project_identity" | "privacy_unknown" | "future_schema" | "execution_history" | "privacy_history";
  readonly reason: string;
}
export interface RecoveryDiagnostics {
  readonly healthy: boolean;
  readonly metadataOnly: true;
  readonly issues: readonly RecoveryDiagnosticIssue[];
  readonly projectId?: string;
  readonly schemaVersion?: number;
  readonly sourceFiles: readonly { name: string; bytes: number; sha256: string }[];
  readonly counts: Readonly<Record<string, number>>;
}
export interface ProjectMetadataRescue {
  readonly rescueId: string;
  readonly outputDirectory: string;
  readonly manifestPath: string;
  readonly metadataOnly: true;
  readonly formalProject: false;
  readonly issues: readonly RecoveryDiagnosticIssue[];
}

export interface ProjectRecoveryConfirmationServiceOptions {
  readonly ttlMs?: number;
  readonly now?: () => number;
  readonly random?: (size: number) => Buffer;
}

export interface PrepareProjectStateRestoreInput {
  readonly kernelRecovery?: boolean;
  readonly projectRoot: string;
  readonly backupId: string;
  readonly sessionBinding: string;
}

export interface PreparedProjectStateRestore extends ProjectStateRestorePreview {
  readonly confirmationNonce: string;
  readonly stateBinding: string;
  readonly expiresAt: string;
  readonly currentState: Pick<
    ProjectRecoveryStatus,
    | "currentState"
    | "databaseIntegrity"
    | "currentBriefBinding"
    | "schema"
    | "projectId"
  >;
}

export interface ExecuteProjectStateRestoreInput extends PrepareProjectStateRestoreInput {
  readonly confirmed: boolean;
  readonly confirmationNonce: string;
  readonly expectedStateBinding: string;
}

export interface ExecutedProjectStateRestore extends ProjectStateRestoreResult {
  readonly confirmationConsumed: true;
  readonly postRestoreStateBinding: string;
}

interface BundleManifest {
  readonly materialFiles?: readonly MaterialBlob[];
  readonly schemaVersion: typeof MANIFEST_SCHEMA_VERSION;
  readonly backupId: string;
  readonly kind: "manual" | "pre_restore" | "pre_upgrade";
  readonly createdAt: string;
  readonly runtimeVersion: string;
  readonly databaseSchemaVersion: number;
  readonly projectId: string;
  readonly activeBriefId: string;
  readonly activeBriefVersionId: string;
  readonly database: { readonly sha256: string; readonly sizeBytes: number };
  readonly brief: { readonly sha256: string; readonly sizeBytes: number };
  readonly bindingHash: string;
  readonly kernelIdentity?: {
    readonly revision: number;
    readonly canonicalHash: string;
    readonly privacyHash: string;
  };
}

interface ValidBundle {
  readonly directory: string;
  readonly manifest: BundleManifest;
  readonly databasePath: string;
  readonly briefPath: string;
  readonly manifestBytes: string;
}

interface ProjectPaths {
  readonly projectRoot: string;
  readonly dataRoot: string;
  readonly databasePath: string;
  readonly briefPath: string;
  readonly manualRoot: string;
  readonly forensicRoot: string;
}

class RecoveryFailure extends Error {
  readonly code: CoreErrorCode;
  constructor(code: CoreErrorCode, readonly recoveryReason?: string) {
    super(code);
    this.code = code;
  }
}

function fail(code: CoreErrorCode, recoveryReason?: string): never {
  throw new RecoveryFailure(code, recoveryReason);
}

function resultFor<T>(error: unknown): CoreResult<T> {
  if (error instanceof RecoveryFailure && error.recoveryReason) {
    const result = coreErr<T>(error.code);
    if (!result.ok) return { ok: false, error: { ...result.error, recoveryReason: error.recoveryReason } };
  }
  return coreErr(
    error instanceof RecoveryFailure ? error.code : "infrastructure_failure",
  );
}

function sha256(value: string | Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}

function sameKeys(
  value: Record<string, unknown>,
  expected: readonly string[],
): boolean {
  const actual = Object.keys(value).sort();
  return (
    actual.length === expected.length &&
    actual.every((key, index) => key === [...expected].sort()[index])
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isHash(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
}
function isUtc(value: unknown): value is string {
  return (
    typeof value === "string" &&
    Number.isFinite(Date.parse(value)) &&
    value.endsWith("Z")
  );
}
function isSafeSize(value: unknown, maximum: number): value is number {
  return (
    Number.isSafeInteger(value) &&
    Number(value) >= 0 &&
    Number(value) <= maximum
  );
}

function bindingHash(
  input: Pick<
    BundleManifest,
    | "projectId"
    | "activeBriefId"
    | "activeBriefVersionId"
    | "database"
    | "brief"
    | "kernelIdentity"
    | "materialFiles"
  >,
): string {
  return sha256(
    JSON.stringify({
      projectId: input.projectId,
      activeBriefId: input.activeBriefId,
      activeBriefVersionId: input.activeBriefVersionId,
      databaseSha256: input.database.sha256,
      briefSha256: input.brief.sha256,
      ...(input.kernelIdentity ? { kernelIdentity: input.kernelIdentity } : {}),
      ...(input.materialFiles ? { materialFiles: input.materialFiles } : {}),
    }),
  );
}

function parseManifest(value: unknown, expectedId: string): BundleManifest {
  if (
    !isRecord(value) ||
    !sameKeys(
      value,
      [26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58].includes(Number(value.databaseSchemaVersion)) ? [...MANIFEST_KEYS, "kernelIdentity", "materialFiles"] : value.databaseSchemaVersion === 25
        ? [...MANIFEST_KEYS, "kernelIdentity"]
        : MANIFEST_KEYS,
    )
  )
    fail("state_conflict", "backup_manifest_unverifiable");
  const database = value.database;
  const brief = value.brief;
  if (!isRecord(database) || !sameKeys(database, ["sha256", "sizeBytes"]))
    fail("state_conflict", "backup_manifest_unverifiable");
  if (!isRecord(brief) || !sameKeys(brief, ["sha256", "sizeBytes"]))
    fail("state_conflict", "backup_manifest_unverifiable");
  if (
    value.schemaVersion !== MANIFEST_SCHEMA_VERSION ||
    value.backupId !== expectedId ||
    !MANAGED_ID.test(expectedId)
  )
    fail("state_conflict", "backup_manifest_unverifiable");
  if (
    value.kind !== "manual" &&
    value.kind !== "pre_restore" &&
    value.kind !== "pre_upgrade"
  )
    fail("state_conflict", "backup_manifest_unverifiable");
  if (
    (value.kind === "manual") !== MANUAL_ID.test(expectedId) ||
    (value.kind === "pre_upgrade") !== PRE_UPGRADE_ID.test(expectedId)
  )
    fail("state_conflict", "backup_manifest_unverifiable");
  if (
    !isUtc(value.createdAt) ||
    typeof value.runtimeVersion !== "string" ||
    value.runtimeVersion.length > 128
  )
    fail("state_conflict", "backup_manifest_unverifiable");
  if (
    !Number.isSafeInteger(value.databaseSchemaVersion) ||
    Number(value.databaseSchemaVersion) <
      SESTINA_RELEASE_CONTRACT.supportedSchemaMinimum ||
    (Number(value.databaseSchemaVersion) > SCHEMA_VERSION &&
      ![25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58].includes(Number(value.databaseSchemaVersion)))
  )
    fail("state_conflict", "backup_manifest_unverifiable");
  if ([25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58].includes(Number(value.databaseSchemaVersion))) {
    const identity = value.kernelIdentity;
    if (
      !isRecord(identity) ||
      !sameKeys(identity, ["revision", "canonicalHash", "privacyHash"]) ||
      !Number.isSafeInteger(identity.revision) ||
      Number(identity.revision) < 1 ||
      !isHash(identity.canonicalHash) ||
      !isHash(identity.privacyHash)
    )
      fail("state_conflict", "backup_manifest_unverifiable");
  }
  for (const name of [
    "projectId",
    "activeBriefId",
    "activeBriefVersionId",
  ] as const) {
    const field = value[name];
    if (typeof field !== "string" || field.length < 3 || field.length > 256)
      fail("state_conflict", "backup_manifest_unverifiable");
  }
  if (
    !isHash(database.sha256) ||
    !isSafeSize(database.sizeBytes, MAX_DATABASE_BYTES)
  )
    fail("state_conflict", "backup_manifest_unverifiable");
  if (!isHash(brief.sha256) || !isSafeSize(brief.sizeBytes, MAX_BRIEF_BYTES))
    fail("state_conflict", "backup_manifest_unverifiable");
  if (!isHash(value.bindingHash)) fail("state_conflict", "backup_manifest_unverifiable");
  if ([26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58].includes(Number(value.databaseSchemaVersion))) {
    if (!Array.isArray(value.materialFiles) || value.materialFiles.length > 4096 || value.materialFiles.some(b => !isRecord(b) || !sameKeys(b,["digest","bytes"]) || !isHash(b.digest) || !isSafeSize(b.bytes,33554432)) || new Set(value.materialFiles.map((b:unknown)=>isRecord(b)?b.digest:undefined)).size !== value.materialFiles.length) fail("state_conflict", "backup_manifest_unverifiable");
  }
  const manifest = value as unknown as BundleManifest;
  if (bindingHash(manifest) !== manifest.bindingHash) fail("state_conflict", "backup_manifest_unverifiable");
  return manifest;
}

function timestampId(prefix: "bkp" | "pre" | "upg" | "forensic"): string {
  const stamp = new Date()
    .toISOString()
    .replaceAll("-", "")
    .replaceAll(":", "")
    .replace(".", "");
  return `${prefix}_${stamp}_${randomBytes(6).toString("hex")}`;
}

async function regularFile(
  path: string,
  maximum: number,
): Promise<{ size: number }> {
  const value = await lstat(path).catch(() => undefined);
  if (
    value === undefined ||
    !value.isFile() ||
    value.isSymbolicLink() ||
    value.size > maximum
  )
    fail("state_conflict");
  return { size: value.size };
}

async function pathsFor(rawProjectRoot: string): Promise<ProjectPaths> {
  if (typeof rawProjectRoot !== "string" || rawProjectRoot.trim().length === 0)
    fail("invalid_input");
  const projectRoot = await realpath(resolve(rawProjectRoot)).catch(() =>
    fail("not_found"),
  );
  const dataRoot = join(projectRoot, ".sestina");
  const dataStat = await lstat(dataRoot).catch(() => undefined);
  if (
    dataStat === undefined ||
    !dataStat.isDirectory() ||
    dataStat.isSymbolicLink()
  )
    fail("not_found");
  const dataReal = await realpath(dataRoot).catch(() =>
    fail("infrastructure_failure"),
  );
  const rel = relative(projectRoot, dataReal);
  if (rel === ".." || rel.startsWith(`..${sep}`)) fail("invalid_input");
  const paths = {
    projectRoot,
    dataRoot: dataReal,
    databasePath: join(dataReal, DATABASE_FILE),
    briefPath: join(dataReal, BRIEF_FILE),
    manualRoot: join(dataReal, "backups", "manual"),
    forensicRoot: join(dataReal, "backups", "forensic"),
  };
  for (const candidate of [
    join(dataReal, "backups"),
    paths.manualRoot,
    paths.forensicRoot,
  ]) {
    const info = await lstat(candidate).catch(() => undefined);
    if (info === undefined) continue;
    if (!info.isDirectory() || info.isSymbolicLink()) fail("invalid_input");
    const candidateReal = await realpath(candidate).catch(() =>
      fail("infrastructure_failure"),
    );
    const candidateRel = relative(dataReal, candidateReal);
    if (candidateRel === ".." || candidateRel.startsWith(`..${sep}`))
      fail("invalid_input");
  }
  return paths;
}

async function assertManagedDirectory(
  manualRoot: string,
  backupId: string,
): Promise<string> {
  if (!MANAGED_ID.test(backupId)) fail("invalid_input");
  const directory = join(manualRoot, backupId);
  const located = await lstat(directory).catch(() => undefined);
  if (located === undefined) fail("not_found");
  if (!located.isDirectory() || located.isSymbolicLink()) fail("invalid_input");
  const manualReal = await realpath(manualRoot).catch(() =>
    fail("infrastructure_failure"),
  );
  const directoryReal = await realpath(directory).catch(() =>
    fail("infrastructure_failure"),
  );
  const rel = relative(manualReal, directoryReal);
  if (
    rel === "" ||
    rel === ".." ||
    rel.startsWith(`..${sep}`) ||
    rel.includes(sep)
  )
    fail("invalid_input");
  return directoryReal;
}

async function validateDatabaseBriefBinding(
  databasePath: string,
  briefText: string,
  manifest: BundleManifest,
): Promise<void> {
  if ([25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58].includes(manifest.databaseSchemaVersion)) {
    const binding = await kernelBackupBinding(databasePath, briefText).catch(() => fail("state_conflict", "backup_database_unverifiable"));
    if (binding.projectId !== manifest.projectId) fail("state_conflict", "project_identity_mismatch");
    if (
      binding.activeBriefId !== manifest.activeBriefId ||
      binding.activeBriefVersionId !== manifest.activeBriefVersionId ||
      kernelHash(binding.kernelIdentity) !== kernelHash(manifest.kernelIdentity)
    )
      fail("state_conflict", "backup_binding_mismatch");
    if (manifest.materialFiles) {
      const materialDb = await openDatabase({path: databasePath,readOnly:true,immutable:true,migrate:false});
      try { if (kernelHash(materialCopyRefs(materialDb)) !== kernelHash(manifest.materialFiles)) fail("state_conflict"); } finally { materialDb.close(); }
    }
    return;
  }
  const validationRoot = await mkdtemp(
    join(tmpdir(), "sestina-bundle-validation-"),
  );
  const validationDatabase = join(validationRoot, DATABASE_FILE);
  try {
    await copyFile(databasePath, validationDatabase);
    const database = await openDatabase({
      path: validationDatabase,
      readOnly: true,
      immutable: true,
    }).catch(() => fail("state_conflict"));
    try {
      const integrityRows = database.raw
        .prepare("PRAGMA integrity_check")
        .all() as Record<string, unknown>[];
      if (
        integrityRows.length === 0 ||
        !integrityRows.every((row) =>
          Object.values(row).every((value) => value === "ok"),
        )
      )
        fail("state_conflict");
      if (readSchemaVersion(database) !== manifest.databaseSchemaVersion)
        fail("state_conflict");
    } finally {
      database.close();
    }
    const opened = await openSestina({
      databasePath: validationDatabase,
      readOnly: true,
      immutable: true,
    });
    if (!opened.ok) fail("state_conflict");
    try {
      const projects = opened.value.listProjects();
      if (
        !projects.ok ||
        projects.value.length !== 1 ||
        projects.value[0]?.id !== manifest.projectId
      )
        fail("state_conflict");
      const projection = opened.value.getActiveBriefProjection(
        manifest.projectId,
      );
      if (!projection.ok || projection.value === undefined)
        fail("state_conflict");
      if (
        projection.value.briefId !== manifest.activeBriefId ||
        projection.value.versionId !== manifest.activeBriefVersionId ||
        projection.value.yaml !== briefText
      )
        fail("state_conflict");
    } finally {
      opened.value.close();
    }
  } finally {
    await rm(validationRoot, { recursive: true, force: true });
  }
}

/** Read the existing Kernel validator; backups do not implement research rules. */
async function kernelBackupBinding(
  databasePath: string,
  briefText: string,
  immutable = true,
) {
  const db = await openDatabase({
    path: databasePath,
    readOnly: true,
    immutable,
    migrate: false,
  });
  try {
    const projects = db.all<{ project_id: string }>(
      "SELECT project_id FROM research_projects",
    );
    const projectId = projects[0]?.project_id;
    if (projects.length !== 1 || !projectId) fail("state_conflict");
    validateKernelDatabase(db, projectId, briefText, true);
    const head = readKernelSnapshot(db, projectId).head;
    const brief = db.get<{ brief_id: string; current_version_id: string }>(
      "SELECT brief_id,current_version_id FROM research_briefs WHERE project_id=? AND current_version_id IS NOT NULL ORDER BY brief_id LIMIT 1",
      projectId,
    );
    const privacyHash = kernelHash(
      db.all(
        "SELECT * FROM research_privacy_redactions WHERE project_id=? ORDER BY redaction_id",
        projectId,
      ),
    );
    return {
      projectId,
      activeBriefId: brief?.brief_id ?? "none",
      activeBriefVersionId: brief?.current_version_id ?? "none",
      kernelIdentity: {
        revision: head.revision,
        canonicalHash: head.canonicalHash,
        privacyHash,
      },
    };
  } finally {
    db.close();
  }
}

async function validateBundle(
  paths: ProjectPaths,
  backupId: string,
): Promise<ValidBundle> {
  const directory = await assertManagedDirectory(paths.manualRoot, backupId);
  const entries = (await readdir(directory)).sort();
  const expected = [
    ...(entries.includes("materials") ? ["materials"] : []),
    BRIEF_FILE,
    BRIEF_HASH_FILE,
    DATABASE_FILE,
    DATABASE_HASH_FILE,
    MANIFEST_FILE,
  ].sort();
  if (
    entries.length !== expected.length ||
    !entries.every((entry, index) => entry === expected[index])
  )
    fail("state_conflict", "backup_manifest_unverifiable");
  const manifestPath = join(directory, MANIFEST_FILE);
  const databasePath = join(directory, DATABASE_FILE);
  const briefPath = join(directory, BRIEF_FILE);
  const manifestStat = await regularFile(manifestPath, MAX_MANIFEST_BYTES);
  await regularFile(join(directory, DATABASE_HASH_FILE), 128);
  await regularFile(join(directory, BRIEF_HASH_FILE), 128);
  const databaseStat = await regularFile(databasePath, MAX_DATABASE_BYTES);
  const briefStat = await regularFile(briefPath, MAX_BRIEF_BYTES);
  const manifestBytes = await readFile(manifestPath, "utf8");
  if (Buffer.byteLength(manifestBytes) !== manifestStat.size)
    fail("state_conflict");
  let parsed: unknown;
  try {
    parsed = JSON.parse(manifestBytes);
  } catch {
    fail("state_conflict", "backup_manifest_unverifiable");
  }
  const manifest = parseManifest(parsed, backupId);
  if (entries.includes("materials") && !manifest.materialFiles?.length) fail("state_conflict");
  if (manifest.materialFiles) {
    try { verifyMaterialClosure(directory, manifest.materialFiles); }
    catch { fail("state_conflict", "material_closure_unverifiable"); }
  }
  const databaseHash = await hashFile(databasePath).catch(() =>
    fail("state_conflict"),
  );
  const briefBuffer = await readFile(briefPath);
  const briefHash = sha256(briefBuffer);
  const databaseSidecar = await readFile(
    join(directory, DATABASE_HASH_FILE),
    "utf8",
  );
  const briefSidecar = await readFile(join(directory, BRIEF_HASH_FILE), "utf8");
  if (
    databaseHash !== manifest.database.sha256 ||
    databaseStat.size !== manifest.database.sizeBytes ||
    databaseSidecar !== `${databaseHash}\n`
  )
    fail("state_conflict", "backup_database_mismatch");
  if (
    briefHash !== manifest.brief.sha256 ||
    briefStat.size !== manifest.brief.sizeBytes ||
    briefSidecar !== `${briefHash}\n`
  )
    fail("state_conflict", "backup_brief_mismatch");
  await validateDatabaseBriefBinding(
    databasePath,
    briefBuffer.toString("utf8"),
    manifest,
  );
  return { directory, manifest, databasePath, briefPath, manifestBytes };
}

async function buildBundle(
  paths: ProjectPaths,
  kind: "manual" | "pre_restore" | "pre_upgrade",
  faultInjection?: RecoveryFaultInjection,
): Promise<ValidBundle> {
  const backupId = timestampId(
    kind === "manual" ? "bkp" : kind === "pre_restore" ? "pre" : "upg",
  );
  await mkdir(paths.manualRoot, { recursive: true });
  try {
    assertInsideRoot(
      paths.dataRoot,
      paths.manualRoot,
      "manual recovery directory",
    );
  } catch {
    fail("invalid_input");
  }
  const manualStat = await lstat(paths.manualRoot);
  if (!manualStat.isDirectory() || manualStat.isSymbolicLink())
    fail("invalid_input");
  const temporaryDirectory = join(
    paths.manualRoot,
    `.tmp-${backupId}-${randomBytes(4).toString("hex")}`,
  );
  const destination = join(paths.manualRoot, backupId);
  let published = false;
  let sourceTemporary: string | undefined, bindingTemporary: string | undefined;
  await mkdir(temporaryDirectory, { recursive: false });
  try {
    const sourceBriefStat = await regularFile(paths.briefPath, MAX_BRIEF_BYTES);
    const briefBuffer = await readFile(paths.briefPath);
    if (briefBuffer.byteLength !== sourceBriefStat.size) fail("state_conflict");
    const sourceCopy = await snapshotCurrentToTemporary(paths);
    sourceTemporary = sourceCopy.directory;
    if (!sourceCopy.databasePath) fail("state_conflict");
    const source = await openDatabase({
      path: sourceCopy.databasePath,
      readOnly: true,
    }).catch(() => fail("state_conflict"));
    let backup;
    try {
      backup = await backupDatabase(source, {
        backupDirectory: temporaryDirectory,
        dataRoot: paths.dataRoot,
      });
    } catch {
      fail("state_conflict");
    } finally {
      source.close();
      await rm(sourceCopy.directory, { recursive: true, force: true });
    }
    await rm(`${backup.path}-wal`, { force: true });
    await rm(`${backup.path}-shm`, { force: true });
    const databasePath = join(temporaryDirectory, DATABASE_FILE);
    await rename(backup.path, databasePath);
    await rm(`${backup.path}.sha256`, { force: true });
    const briefPath = join(temporaryDirectory, BRIEF_FILE);
    await writeFile(briefPath, briefBuffer, { flag: "wx" });
    const briefDigest = sha256(briefBuffer);
    await writeFile(
      join(temporaryDirectory, DATABASE_HASH_FILE),
      `${backup.hash}\n`,
      { encoding: "utf8", flag: "wx" },
    );
    await writeFile(
      join(temporaryDirectory, BRIEF_HASH_FILE),
      `${briefDigest}\n`,
      { encoding: "utf8", flag: "wx" },
    );

    const bindingRoot = await mkdtemp(
      join(tmpdir(), "sestina-backup-binding-"),
    );
    bindingTemporary = bindingRoot;
    const bindingDatabase = join(bindingRoot, DATABASE_FILE);
    await copyFile(databasePath, bindingDatabase);
    const kernelBinding =
      [25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58].includes(backup.version)
        ? await kernelBackupBinding(
            bindingDatabase,
            briefBuffer.toString("utf8"),
          )
        : undefined;
    const opened = kernelBinding
      ? undefined
      : await openSestina({
          databasePath: bindingDatabase,
          readOnly: true,
          immutable: true,
        });
    if (opened && !opened.ok) {
      await rm(bindingRoot, { recursive: true, force: true });
      fail("state_conflict");
    }
    let projectId: string;
    let activeBriefId: string;
    let activeBriefVersionId: string;
    try {
      if (kernelBinding)
        ({ projectId, activeBriefId, activeBriefVersionId } = kernelBinding);
      else {
        if (!opened?.ok) fail("state_conflict");
        const projects = opened.value.listProjects();
        if (
          !projects.ok ||
          projects.value.length !== 1 ||
          projects.value[0] === undefined
        )
          fail("state_conflict");
        projectId = projects.value[0].id;
        const projection = opened.value.getActiveBriefProjection(projectId);
        if (
          !projection.ok ||
          projection.value?.yaml !== briefBuffer.toString("utf8")
        )
          fail("state_conflict");
        activeBriefId = projection.value.briefId;
        activeBriefVersionId = projection.value.versionId;
      }
    } finally {
      if (opened?.ok) opened.value.close();
      await rm(bindingRoot, { recursive: true, force: true });
    }
    let materialFiles: MaterialBlob[] | undefined;
    if ([26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58].includes(backup.version)) {
      const materialDb = await openDatabase({path: databasePath, readOnly:true, immutable:true, migrate:false});
      try { materialFiles = materialCopyRefs(materialDb); } finally { materialDb.close(); }
      copyMaterialClosure(paths.dataRoot, temporaryDirectory, materialFiles);
    }
    const manifestBase = {
      ...(materialFiles ? { materialFiles } : {}),
      schemaVersion: MANIFEST_SCHEMA_VERSION,
      backupId,
      kind,
      createdAt: new Date().toISOString(),
      runtimeVersion: RUNTIME_VERSION,
      databaseSchemaVersion: backup.version,
      projectId,
      activeBriefId,
      activeBriefVersionId,
      database: { sha256: backup.hash, sizeBytes: backup.sizeBytes },
      brief: { sha256: briefDigest, sizeBytes: briefBuffer.byteLength },
      ...(kernelBinding
        ? { kernelIdentity: kernelBinding.kernelIdentity }
        : {}),
    };
    const manifest: BundleManifest = {
      ...manifestBase,
      bindingHash: bindingHash(manifestBase),
    };
    await writeFile(
      join(temporaryDirectory, MANIFEST_FILE),
      `${JSON.stringify(manifest, null, 2)}\n`,
      { encoding: "utf8", flag: "wx" },
    );
    await validateDatabaseBriefBinding(
      databasePath,
      briefBuffer.toString("utf8"),
      manifest,
    );
    await faultInjection?.beforePublish?.();
    await rename(temporaryDirectory, destination);
    published = true;
    return await validateBundle(paths, backupId);
  } catch (error) {
    await rm(temporaryDirectory, { recursive: true, force: true }).catch(
      () => undefined,
    );
    if (published)
      await rm(destination, { recursive: true, force: true }).catch(
        () => undefined,
      );
    throw error;
  } finally {
    for (const directory of [sourceTemporary, bindingTemporary])
      if (directory)
        await rm(directory, { recursive: true, force: true }).catch(
          () => undefined,
        );
  }
}

async function snapshotCurrentToTemporary(
  paths: ProjectPaths,
): Promise<{ directory: string; databasePath?: string; briefText?: string }> {
  const directory = await mkdtemp(join(tmpdir(), "sestina-recovery-status-"));
  const databaseStat = await lstat(paths.databasePath).catch(() => undefined);
  if (databaseStat?.isFile() && !databaseStat.isSymbolicLink()) {
    const databasePath = join(directory, DATABASE_FILE);
    await copyFile(paths.databasePath, databasePath);
    for (const suffix of ["-wal", "-shm"]) {
      const source = `${paths.databasePath}${suffix}`;
      const sidecar = await lstat(source).catch(() => undefined);
      if (sidecar?.isFile() && !sidecar.isSymbolicLink())
        await copyFile(source, `${databasePath}${suffix}`);
    }
  }
  const briefStat = await lstat(paths.briefPath).catch(() => undefined);
  const briefText =
    briefStat?.isFile() &&
    !briefStat.isSymbolicLink() &&
    briefStat.size <= MAX_BRIEF_BYTES
      ? await readFile(paths.briefPath, "utf8")
      : undefined;
  return {
    directory,
    ...(databaseStat?.isFile()
      ? { databasePath: join(directory, DATABASE_FILE) }
      : {}),
    ...(briefText === undefined ? {} : { briefText }),
  };
}

/** Inspect a private read-only copy. Unverifiable identities and text are never
 * promoted into the rescue metadata, and no repaired project is synthesized. */
export async function inspectRecoveryDiagnostics(options: {
  readonly projectRoot: string;
  readonly backupId?: string;
}): Promise<CoreResult<RecoveryDiagnostics>> {
  let temporary: string | undefined;
  let db: StorageDatabase | undefined;
  try {
    const paths = await pathsFor(options.projectRoot);
    const snapshot = await snapshotCurrentToTemporary(paths);
    temporary = snapshot.directory;
    const issues: RecoveryDiagnosticIssue[] = [];
    const sourceFiles: { name: string; bytes: number; sha256: string }[] = [];
    const counts: Record<string, number> = {};
    let projectId: string | undefined;
    let schemaVersion: number | undefined;
    const issue = (kind: RecoveryDiagnosticIssue["kind"], reason: string) => {
      if (!issues.some(i => i.kind === kind && i.reason === reason)) issues.push({ kind, reason });
    };
    for (const name of [DATABASE_FILE, `${DATABASE_FILE}-wal`]) {
      const path = join(snapshot.directory, name);
      const info = await lstat(path).catch(() => undefined);
      if (info?.isFile() && !info.isSymbolicLink()) sourceFiles.push({ name, bytes: info.size, sha256: await hashFile(path) });
    }
    if (snapshot.briefText !== undefined) sourceFiles.push({ name: BRIEF_FILE, bytes: Buffer.byteLength(snapshot.briefText), sha256: sha256(snapshot.briefText) });
    try {
      if (!snapshot.databasePath || !checkDatabaseIntegrity(snapshot.databasePath, "full").ok)
        throw new Error("database_unverifiable");
      db = await openDatabase({ path: snapshot.databasePath, readOnly: true, migrate: false });
      schemaVersion = readSchemaVersion(db);
      if (schemaVersion > AGENT_SCHEMA_VERSION) {
        issue("future_schema", "schema_newer_than_runtime");
        issue("privacy_unknown", "privacy_schema_unverifiable");
      } else if (schemaVersion < 25) {
        issue("database", "kernel_schema_unavailable");
        issue("privacy_unknown", "privacy_schema_unverifiable");
      } else {
        const projects = db.all<{ project_id: string }>("SELECT project_id FROM research_projects");
        const candidateProjectId = projects[0]?.project_id;
        if (projects.length !== 1 || !candidateProjectId || !/^rprj_[A-Z0-9]{26}$/.test(candidateProjectId)) {
          issue("project_identity", "project_identity_unverifiable");
          issue("privacy_unknown", "privacy_state_unverifiable");
        } else {
          try {
            validateKernelDatabase(db, candidateProjectId, snapshot.briefText, true);
            projectId = candidateProjectId;
            for (const table of ["research_privacy_redactions", "research_agent_runs", "research_agent_records", "research_continuity", "research_literature_register_events", "research_author_matrix_events"]) {
              if (db.get("SELECT name FROM sqlite_schema WHERE type='table' AND name=?", table))
                counts[table] = db.get<{ n: number }>(`SELECT count(*) n FROM ${table}`)?.n ?? 0;
            }
          } catch {
            issue("database", "kernel_state_unverifiable");
            issue("privacy_unknown", "privacy_state_unverifiable");
          }
          try { for (const ref of materialCopyRefs(db)) verifyMaterialCopy(paths.dataRoot, ref); }
          catch { issue("material", "material_closure_unverifiable"); }
        }
      }
      if (snapshot.briefText === undefined) issue("manifest", "brief_binding_unavailable");
    } catch {
      issue("database", "database_integrity_unverifiable");
      issue("privacy_unknown", "privacy_state_unverifiable");
      projectId = undefined;
    } finally { db?.close(); db = undefined; }
    if (options.backupId !== undefined) {
      try {
        const bundle = await validateBundle(paths, options.backupId);
        try { await assertKernelRecoveryTarget(paths, bundle); }
        catch (error) {
          const reason = error instanceof RecoveryFailure ? error.recoveryReason : undefined;
          issue(reason === "execution_history_mismatch" ? "execution_history" : reason === "privacy_history_mismatch" ? "privacy_history" : reason === "project_identity_mismatch" ? "project_identity" : "privacy_unknown", reason ?? "restore_target_unverifiable");
        }
      } catch (error) {
        const reason = error instanceof RecoveryFailure ? error.recoveryReason : undefined;
        issue(reason === "material_closure_unverifiable" ? "material" : reason?.startsWith("backup_database_") ? "database" : reason === "project_identity_mismatch" ? "project_identity" : "manifest", reason ?? "backup_bundle_unverifiable");
      }
    }
    return coreOk({ healthy: issues.length === 0, metadataOnly: true, issues, sourceFiles, counts,
      ...(projectId === undefined ? {} : { projectId }),
      ...(schemaVersion === undefined ? {} : { schemaVersion }),
    });
  } catch (error) { return resultFor(error); }
  finally { db?.close(); if (temporary) await rm(temporary, { recursive: true, force: true }); }
}

export async function rescueProjectMetadata(options: {
  readonly projectRoot: string;
  readonly confirmed: boolean;
}): Promise<CoreResult<ProjectMetadataRescue>> {
  let lease: ReturnType<typeof acquireProjectWriteLease> | undefined;
  let guard: MaintenanceGuard | undefined;
  try {
    if (!options.confirmed) fail("user_confirmation_required");
    const paths = await pathsFor(options.projectRoot);
    const rescueRoot = join(paths.dataRoot, "recovery-rescue");
    const prior = await lstat(rescueRoot).catch(() => undefined);
    if (prior && (!prior.isDirectory() || prior.isSymbolicLink())) fail("invalid_input");
    assertInsideRoot(paths.dataRoot, rescueRoot, "metadata rescue");
    lease = acquireProjectWriteLease(paths.databasePath);
    guard = await MaintenanceGuard.acquire({ databasePath: paths.databasePath, scope: "exports", ownerId: "metadata-rescue" });
    const diagnostic = await inspectRecoveryDiagnostics({ projectRoot: paths.projectRoot });
    if (!diagnostic.ok) return diagnostic;
    await mkdir(rescueRoot, { recursive: true });
    if ((await lstat(rescueRoot)).isSymbolicLink() || await realpath(rescueRoot) !== rescueRoot) fail("invalid_input");
    const rescueId = `rescue_${Date.now()}_${randomBytes(12).toString("hex")}`;
    const outputDirectory = join(rescueRoot, rescueId);
    await mkdir(outputDirectory);
    const manifestPath = join(outputDirectory, "metadata.json");
    const handle = await open(manifestPath, "wx", 0o600);
    try {
      await handle.writeFile(JSON.stringify({ schemaVersion: "1.0.0", rescueId, createdAt: new Date().toISOString(), formalProject: false, ...diagnostic.value }, null, 2) + "\n");
      await handle.sync();
    } finally { await handle.close(); }
    return coreOk({ rescueId, outputDirectory, manifestPath, metadataOnly: true, formalProject: false, issues: diagnostic.value.issues });
  } catch (error) { return resultFor(error); }
  finally { guard?.release(); lease?.release(); }
}

async function inspectCurrent(
  paths: ProjectPaths,
  kernelRecovery = false,
): Promise<
  Pick<
    ProjectRecoveryStatus,
    | "currentState"
    | "databaseIntegrity"
    | "currentBriefBinding"
    | "projectId"
    | "schema"
  >
> {
  const snapshot = await snapshotCurrentToTemporary(paths);
  try {
    if (snapshot.databasePath === undefined)
      return {
        currentState: "recovery_required",
        databaseIntegrity: "missing",
        currentBriefBinding: "unavailable",
        schema: {
          status: "unavailable",
          supportedVersion: SCHEMA_VERSION,
          supportedMinimum: SESTINA_RELEASE_CONTRACT.supportedSchemaMinimum,
        },
      };
    if (!checkDatabaseIntegrity(snapshot.databasePath, "full").ok)
      return {
        currentState: "recovery_required",
        databaseIntegrity: "failed",
        currentBriefBinding: "unavailable",
        schema: {
          status: "unavailable",
          supportedVersion: SCHEMA_VERSION,
          supportedMinimum: SESTINA_RELEASE_CONTRACT.supportedSchemaMinimum,
        },
      };
    const schemaDatabase = await openDatabase({
      path: snapshot.databasePath,
      readOnly: true,
    }).catch(() => undefined);
    const schemaVersion =
      schemaDatabase === undefined
        ? undefined
        : readSchemaVersion(schemaDatabase);
    const failedVersion = schemaDatabase?.get<{ readonly version: number }>(
      "SELECT version FROM migrations WHERE status = 'failed' ORDER BY version LIMIT 1",
    )?.version;
    schemaDatabase?.close();
    if (
      kernelRecovery &&
      [25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58].includes(schemaVersion ?? 0) &&
      snapshot.briefText !== undefined
    ) {
      const binding = await kernelBackupBinding(
        snapshot.databasePath,
        snapshot.briefText,
        false,
      );
      let materialIntact=true;
      const materialDb=await openDatabase({path:snapshot.databasePath,readOnly:true,immutable:true,migrate:false});
      try {for(const ref of materialCopyRefs(materialDb))verifyMaterialCopy(paths.dataRoot,ref);}
      catch {materialIntact=false;}
      finally {materialDb.close();}
      return {
        currentState: materialIntact ? "healthy" : "recovery_required",
        databaseIntegrity: "ok",
        currentBriefBinding: "matched",
        projectId: binding.projectId,
        schema: {
          status: "recognized",
          version: schemaVersion??28,
          supportedVersion: AGENT_SCHEMA_VERSION,
          supportedMinimum: 25,
        },
      };
    }
    const schema =
      schemaVersion === undefined || schemaVersion < 1
        ? {
            status: "unavailable" as const,
            supportedVersion: SCHEMA_VERSION,
            supportedMinimum: SESTINA_RELEASE_CONTRACT.supportedSchemaMinimum,
          }
        : {
            status:
              schemaVersion > SCHEMA_VERSION
                ? ("too_new" as const)
                : schemaVersion <
                    SESTINA_RELEASE_CONTRACT.supportedSchemaMinimum
                  ? ("too_old" as const)
                  : failedVersion !== undefined
                    ? ("migration_failed" as const)
                    : ("recognized" as const),
            version: schemaVersion,
            ...(failedVersion === undefined ? {} : { failedVersion }),
            supportedVersion: SCHEMA_VERSION,
            supportedMinimum: SESTINA_RELEASE_CONTRACT.supportedSchemaMinimum,
          };
    const opened = await openSestina({
      databasePath: snapshot.databasePath,
      readOnly: true,
    });
    if (!opened.ok)
      return {
        currentState: "recovery_required",
        databaseIntegrity: "failed",
        currentBriefBinding: "unavailable",
        schema,
      };
    try {
      const projects = opened.value.listProjects();
      if (
        !projects.ok ||
        projects.value.length !== 1 ||
        projects.value[0] === undefined
      )
        return {
          currentState: "recovery_required",
          databaseIntegrity: "ok",
          currentBriefBinding: "unavailable",
          schema,
        };
      const projectId = projects.value[0].id;
      const projection = opened.value.getActiveBriefProjection(projectId);
      const matched =
        projection.ok &&
        projection.value !== undefined &&
        snapshot.briefText === projection.value.yaml;
      return {
        currentState:
          matched && schema.status === "recognized"
            ? "healthy"
            : "recovery_required",
        databaseIntegrity: "ok",
        currentBriefBinding: matched ? "matched" : "mismatched",
        projectId,
        schema,
      };
    } finally {
      opened.value.close();
    }
  } finally {
    await rm(snapshot.directory, { recursive: true, force: true });
  }
}

async function validBackupSummaries(
  paths: ProjectPaths,
): Promise<readonly RecoveryBackupSummary[]> {
  const root = await lstat(paths.manualRoot).catch(() => undefined);
  if (root === undefined) return [];
  if (!root.isDirectory() || root.isSymbolicLink()) return [];
  const names = await readdir(paths.manualRoot);
  const summaries: RecoveryBackupSummary[] = [];
  for (const name of names.filter((item) => MANAGED_ID.test(item)).sort()) {
    try {
      const bundle = await validateBundle(paths, name);
      summaries.push({
        backupId: name,
        kind: bundle.manifest.kind,
        createdAt: bundle.manifest.createdAt,
        projectId: bundle.manifest.projectId,
        databaseSchemaVersion: bundle.manifest.databaseSchemaVersion,
        databaseSizeBytes: bundle.manifest.database.sizeBytes,
        briefSizeBytes: bundle.manifest.brief.sizeBytes,
        verification: "verified",
        valid: true,
      });
    } catch {
      summaries.push({
        backupId: name,
        kind: MANUAL_ID.test(name)
          ? "manual"
          : PRE_UPGRADE_ID.test(name)
            ? "pre_upgrade"
            : "pre_restore",
        verification: "failed",
        valid: false,
      });
    }
  }
  return summaries.sort(
    (left, right) =>
      (right.createdAt ?? "").localeCompare(left.createdAt ?? "") ||
      right.backupId.localeCompare(left.backupId),
  );
}

export async function inspectProjectRecovery(
  options: ProjectRecoveryOptions,
): Promise<CoreResult<ProjectRecoveryStatus>> {
  try {
    const paths = await pathsFor(options.projectRoot);
    if (
      await lstat(join(paths.dataRoot, RESTORE_JOURNAL)).catch(() => undefined)
    ) {
      return coreOk({
        currentState: "recovery_required",
        databaseIntegrity: "failed",
        currentBriefBinding: "unavailable",
        schema: {
          status: "unavailable",
          supportedVersion: options.kernelRecovery ? AGENT_SCHEMA_VERSION : SCHEMA_VERSION,
          supportedMinimum: 16,
        },
        restoreAvailable: false,
        interruptedRestore: true,
        backups: await validBackupSummaries(paths),
        networkUsed: false,
      });
    }
    const current = await inspectCurrent(paths, options.kernelRecovery);
    const backups = await validBackupSummaries(paths);
    return coreOk(
      Object.freeze({
        ...current,
        restoreAvailable: backups.some((backup) => backup.valid),
        backups: Object.freeze(backups),
        networkUsed: false as const,
      }),
    );
  } catch (error) {
    return resultFor(error);
  }
}

async function createProjectStateBackupOfKind(
  options: ProjectRecoveryOptions,
  kind: "manual" | "pre_upgrade",
): Promise<CoreResult<ProjectStateBackupResult>> {
  let guard: MaintenanceGuard | undefined;
  try {
    const paths = await pathsFor(options.projectRoot);
    guard = await MaintenanceGuard.acquire({
      databasePath: paths.databasePath,
      ownerId: `core-backup-${process.pid}`,
      scope: "manual_backup",
      busyTimeoutMs: options.maintenanceBusyTimeoutMs,
    });
    if (
      await lstat(join(paths.dataRoot, RESTORE_JOURNAL)).catch(() => undefined)
    )
      fail("state_conflict");
    const bundle = await buildBundle(paths, kind, options.faultInjection);
    return coreOk(
      Object.freeze({
        backupId: bundle.manifest.backupId,
        kind: bundle.manifest.kind,
        projectId: bundle.manifest.projectId,
        integrity: "ok" as const,
        briefBinding: "matched" as const,
        databaseHash: bundle.manifest.database.sha256,
        briefHash: bundle.manifest.brief.sha256,
        bindingHash: bundle.manifest.bindingHash,
        databaseSchemaVersion: bundle.manifest.databaseSchemaVersion,
        databaseSizeBytes: bundle.manifest.database.sizeBytes,
        briefSizeBytes: bundle.manifest.brief.sizeBytes,
        networkUsed: false as const,
      }),
    );
  } catch (error) {
    return resultFor(error);
  } finally {
    guard?.release();
  }
}

export async function createProjectStateBackup(
  options: ProjectRecoveryOptions,
): Promise<CoreResult<ProjectStateBackupResult>> {
  return createProjectStateBackupOfKind(options, "manual");
}

export async function createPreUpgradeProjectStateBackup(
  options: ProjectRecoveryOptions,
): Promise<CoreResult<ProjectStateBackupResult>> {
  return createProjectStateBackupOfKind(options, "pre_upgrade");
}

export async function previewProjectStateRestore(
  options: PreviewProjectStateRestoreOptions,
): Promise<CoreResult<ProjectStateRestorePreview>> {
  try {
    const paths = await pathsFor(options.projectRoot);
    if (
      await lstat(join(paths.dataRoot, RESTORE_JOURNAL)).catch(() => undefined)
    )
      fail("state_conflict");
    const bundle = await validateBundle(paths, options.backupId);
    if (options.kernelRecovery) await assertKernelRecoveryTarget(paths, bundle);
    else await assertLegacyRecoveryTarget(paths);
    return coreOk(
      Object.freeze({
        backupId: bundle.manifest.backupId,
        kind: bundle.manifest.kind,
        projectId: bundle.manifest.projectId,
        createdAt: bundle.manifest.createdAt,
        databaseIntegrity: "ok" as const,
        briefBinding: "matched" as const,
        databaseSchemaVersion: bundle.manifest.databaseSchemaVersion,
        databaseSizeBytes: bundle.manifest.database.sizeBytes,
        briefSizeBytes: bundle.manifest.brief.sizeBytes,
        runtimeVersion: bundle.manifest.runtimeVersion,
        manifestHash: sha256(bundle.manifestBytes),
        bindingHash: bundle.manifest.bindingHash,
        compatibility: "supported" as const,
        currentStatePreservation: "complete_bundle_or_forensic_copy" as const,
        confirmationRequired: true as const,
        networkUsed: false as const,
        ...(options.kernelRecovery
          ? { currentStateHash: await currentProjectStateHash(paths) }
          : {}),
      }),
    );
  } catch (error) {
    return resultFor(error);
  }
}

/** Read-only reuse of the existing strict bundle validator for controlled-copy cleanup. */
export async function verifyManagedRecoveryBundle(
  projectRoot: string,
  backupId: string,
) {
  const bundle = await validateBundle(await pathsFor(projectRoot), backupId);
  return {
    projectId: bundle.manifest.projectId,
    backupId: bundle.manifest.backupId,
  };
}

async function assertLegacyRecoveryTarget(paths: ProjectPaths): Promise<void> {
  // A corrupt target must not bypass the post-migration privacy ledger by being
  // treated as an ordinary legacy recovery case. Use Kernel recovery instead.
  try {
    const journalPath = join(paths.dataRoot, ".kernel-migration.json");
    const stat = await lstat(journalPath);
    if (
      !stat.isFile() ||
      stat.isSymbolicLink() ||
      stat.size > MAX_MANIFEST_BYTES
    )
      fail("state_conflict");
    const journal = JSON.parse(await readFile(journalPath, "utf8")) as {
      stage?: string;
    };
    if (journal.stage !== "rolled_back") fail("state_conflict");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  if ((await inspectCurrent(paths)).schema.status === "too_new")
    fail("state_conflict");
}

async function assertKernelRecoveryTarget(
  paths: ProjectPaths,
  bundle: ValidBundle,
): Promise<void> {
  if (
    !bundle.manifest.kernelIdentity ||
    ![25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58].includes(bundle.manifest.databaseSchemaVersion)
  )
    fail("state_conflict");
  const snapshot = await snapshotCurrentToTemporary(paths);
  try {
    if (!snapshot.databasePath || snapshot.briefText === undefined)
      fail("state_conflict");
    const binding = await kernelBackupBinding(
      snapshot.databasePath,
      snapshot.briefText,
      false,
    ).catch(() => fail("state_conflict", "privacy_state_unverifiable"));
    // Unverified/corrupt privacy state cannot authorize resurrecting an old copy.
    if (binding.projectId !== bundle.manifest.projectId)
      fail("state_conflict", "project_identity_mismatch");
    if (binding.kernelIdentity.privacyHash !== bundle.manifest.kernelIdentity.privacyHash)
      fail("state_conflict", "privacy_history_mismatch");
    const db = await openDatabase({
      path: snapshot.databasePath,
      readOnly: true,
      migrate: false,
    });
    try {
      // Restoring research objects must never rewind external execution facts,
      // consumed/unknown budget, direction receipts or revoked permissions.
      // Compare the already validated local ledgers; no new backup format or
      // parallel authority store is introduced.
      const saved=await openDatabase({path:bundle.databasePath,readOnly:true,immutable:true,migrate:false});
      try {if(agentRecoveryHash(db)!==agentRecoveryHash(saved))fail("state_conflict", "execution_history_mismatch");}
      finally {saved.close();}
      const cleanup = db.get<{ status: string; data: string }>(
        "SELECT status,data FROM research_copy_inventory WHERE project_id=? AND copy_id='kernel-privacy-cleanup'",
        binding.projectId,
      );
      if (cleanup) {
        const saved: unknown = JSON.parse(cleanup.data);
        if (
          !isRecord(saved) ||
          !isRecord(saved.plan) ||
          !Array.isArray(saved.plan.files)
        )
          fail("state_conflict");
        if (
          cleanup.status === "pending" ||
          saved.plan.files.some(
            (file) =>
              !isRecord(file) ||
              typeof file.locationToken !== "string" ||
              file.locationToken.startsWith(
                `backups/manual/${bundle.manifest.backupId}/`,
              ),
          )
        )
          fail("state_conflict");
      }
    } finally {
      db.close();
    }
  } finally {
    await rm(snapshot.directory, { recursive: true, force: true });
  }
}

function agentRecoveryHash(db:StorageDatabase){
  const content=[];
  for(const [table,order] of [["research_agent_runs","run_id"],["research_agent_grants","run_id,revision"],["research_agent_records","run_id,sequence"],["research_continuity","project_id,kind,record_id"],["research_literature_register_events","project_id,sequence"],["research_author_matrix_events","project_id,matrix_id,sequence"]] as const){
    if(!db.get("SELECT name FROM sqlite_schema WHERE type='table' AND name=?",table)){content.push([]);continue;}
    content.push(db.all(`SELECT * FROM ${table} ORDER BY ${order}`));
  }
  return kernelHash(content);
}

async function preserveForensic(paths: ProjectPaths, verifiedProjectId?: string): Promise<string> {
  const forensicId = timestampId("forensic");
  if (!FORENSIC_ID.test(forensicId)) fail("infrastructure_failure");
  await mkdir(paths.forensicRoot, { recursive: true });
  try {
    assertInsideRoot(
      paths.dataRoot,
      paths.forensicRoot,
      "forensic recovery directory",
    );
  } catch {
    fail("invalid_input");
  }
  const temporary = join(paths.forensicRoot, `.tmp-${forensicId}`);
  const destination = join(paths.forensicRoot, forensicId);
  await mkdir(temporary, { recursive: false });
  try {
    const files: { name: string; sha256: string; sizeBytes: number }[] = [];
    for (const [source, name, maximum] of [
      [paths.databasePath, DATABASE_FILE, MAX_DATABASE_BYTES],
      [`${paths.databasePath}-wal`, `${DATABASE_FILE}-wal`, MAX_DATABASE_BYTES],
      [`${paths.databasePath}-shm`, `${DATABASE_FILE}-shm`, MAX_DATABASE_BYTES],
      [paths.briefPath, BRIEF_FILE, MAX_BRIEF_BYTES],
    ] as const) {
      const info = await lstat(source).catch(() => undefined);
      if (info === undefined) continue;
      if (!info.isFile() || info.isSymbolicLink() || info.size > maximum)
        fail("infrastructure_failure");
      const target = join(temporary, name);
      await copyFile(source, target);
      files.push({
        name,
        sha256: await hashFile(target),
        sizeBytes: info.size,
      });
    }
    if (files.length === 0) fail("infrastructure_failure");
    await writeFile(
      join(temporary, MANIFEST_FILE),
      `${JSON.stringify({ schemaVersion: MANIFEST_SCHEMA_VERSION, forensicId, kind: "forensic_pre_restore", createdAt: new Date().toISOString(), ...(verifiedProjectId ? { projectId: verifiedProjectId } : {}), files }, null, 2)}\n`,
      { encoding: "utf8", flag: "wx" },
    );
    await rename(temporary, destination);
    return forensicId;
  } catch (error) {
    await rm(temporary, { recursive: true, force: true }).catch(
      () => undefined,
    );
    throw error;
  }
}

async function validateStagedPair(
  databasePath: string,
  briefPath: string,
  manifest: BundleManifest,
): Promise<void> {
  const databaseInfo = await regularFile(databasePath, MAX_DATABASE_BYTES);
  const briefInfo = await regularFile(briefPath, MAX_BRIEF_BYTES);
  const databaseDigest = await hashFile(databasePath);
  const briefBuffer = await readFile(briefPath);
  const briefDigest = sha256(briefBuffer);
  if (
    databaseInfo.size !== manifest.database.sizeBytes ||
    databaseDigest !== manifest.database.sha256 ||
    briefInfo.size !== manifest.brief.sizeBytes ||
    briefDigest !== manifest.brief.sha256
  )
    fail("state_conflict");
  await validateDatabaseBriefBinding(
    databasePath,
    briefBuffer.toString("utf8"),
    manifest,
  );
}

export async function restoreProjectState(
  options: RestoreProjectStateOptions,
): Promise<CoreResult<ProjectStateRestoreResult>> {
  if (!options.confirmed) return coreErr("user_confirmation_required");
  let guard: MaintenanceGuard | undefined;
  let lease: ReturnType<typeof acquireProjectWriteLease> | undefined;
  let stageDatabase: string | undefined;
  let stageBrief: string | undefined;
  const rollback: { source: string; saved: string; moved: boolean }[] = [];
  let databaseInstalled = false;
  let briefInstalled = false;
  let committedAndVerified = false;
  let journalPath: string | undefined;
  try {
    const paths = await pathsFor(options.projectRoot);
    const initial = await validateBundle(paths, options.backupId);
    if (options.kernelRecovery)
      lease = acquireProjectWriteLease(paths.databasePath);
    guard = await MaintenanceGuard.acquire({
      databasePath: paths.databasePath,
      ownerId: `core-restore-${process.pid}`,
      scope: "restore",
      busyTimeoutMs: options.maintenanceBusyTimeoutMs,
    });
    if (
      await lstat(join(paths.dataRoot, RESTORE_JOURNAL)).catch(() => undefined)
    )
      fail("state_conflict");
    const locked = await validateBundle(paths, options.backupId);
    if (locked.manifestBytes !== initial.manifestBytes) fail("state_conflict");
    if (options.kernelRecovery) {
      if (
        !isHash(options.expectedStateHash) ||
        (await currentProjectStateHash(paths)) !== options.expectedStateHash
      )
        fail("confirmation_binding_mismatch");
      if (
        !isHash(options.expectedManifestHash) ||
        sha256(locked.manifestBytes) !== options.expectedManifestHash
      )
        fail("confirmation_binding_mismatch");
      await assertKernelRecoveryTarget(paths, locked);
    } else await assertLegacyRecoveryTarget(paths);

    let preRestoreBackupId: string;
    let forensicCopyPreserved = false;
    const current = await inspectCurrent(paths, options.kernelRecovery);
    if (current.currentState === "healthy") {
      preRestoreBackupId = (await buildBundle(paths, "pre_restore")).manifest
        .backupId;
    } else {
      preRestoreBackupId = await preserveForensic(paths, current.projectId);
      forensicCopyPreserved = true;
    }

    const nonce = randomBytes(6).toString("hex");
    stageDatabase = join(
      paths.dataRoot,
      `.restore-${nonce}-${DATABASE_FILE}.stage`,
    );
    stageBrief = join(paths.dataRoot, `.restore-${nonce}-${BRIEF_FILE}.stage`);
    await copyFile(locked.databasePath, stageDatabase);
    await copyFile(locked.briefPath, stageBrief);
    await validateStagedPair(stageDatabase, stageBrief, locked.manifest);
    await options.faultInjection?.afterSourceValidation?.();
    const finalSource = await validateBundle(paths, options.backupId);
    if (
      finalSource.manifestBytes !== locked.manifestBytes ||
      finalSource.manifest.bindingHash !== locked.manifest.bindingHash
    )
      fail("state_conflict");
    if (
      options.kernelRecovery &&
      (await currentProjectStateHash(paths)) !== options.expectedStateHash
    )
      fail("confirmation_binding_mismatch");

    if (options.kernelRecovery) {
      const files = [];
      for (const name of RESTORE_FILES)
        files.push({
          name,
          original: await optionalFileFingerprint(
            join(paths.dataRoot, name),
            MAX_DATABASE_BYTES,
          ),
        });
      const path = join(paths.dataRoot, RESTORE_JOURNAL);
      const file = await open(path, "wx", 0o600);
      journalPath = path;
      try {
        await file.writeFile(
          JSON.stringify({
            schemaVersion: "1.0.0",
            nonce,
            backupId: locked.manifest.backupId,
            preRestoreBackupId,
            files,
          }) + "\n",
        );
        await file.sync();
      } finally {
        await file.close();
      }
    }

    if (locked.manifest.materialFiles) copyMaterialClosure(locked.directory, paths.dataRoot, locked.manifest.materialFiles);
    for (const source of [
      paths.databasePath,
      `${paths.databasePath}-wal`,
      `${paths.databasePath}-shm`,
      paths.briefPath,
    ]) {
      const exists = await lstat(source).catch(() => undefined);
      const saved = join(
        paths.dataRoot,
        `.rollback-${nonce}-${basename(source)}`,
      );
      rollback.push({ source, saved, moved: exists !== undefined });
      if (exists !== undefined) await rename(source, saved);
    }
    await rename(stageDatabase, paths.databasePath);
    stageDatabase = undefined;
    databaseInstalled = true;
    await options.faultInjection?.beforeBriefCommit?.();
    await rename(stageBrief, paths.briefPath);
    stageBrief = undefined;
    briefInstalled = true;
    await rm(`${paths.databasePath}-wal`, { force: true });
    await rm(`${paths.databasePath}-shm`, { force: true });
    await validateStagedPair(
      paths.databasePath,
      paths.briefPath,
      locked.manifest,
    );
    committedAndVerified = true;
    if (journalPath) {
      const previous: unknown = JSON.parse(await readFile(journalPath, "utf8"));
      if (!isRecord(previous)) fail("state_conflict");
      const pending = `${journalPath}.${nonce}.pending`;
      const file = await open(pending, "wx", 0o600);
      try {
        await file.writeFile(JSON.stringify({ ...previous, completed: true }));
        await file.sync();
      } finally {
        await file.close();
      }
      await rename(pending, journalPath);
    }
    await options.faultInjection?.beforeRollbackCleanup?.();
    const cleanup = await Promise.allSettled(
      rollback
        .filter((item) => item.moved)
        .map(async (item) => {
          await rm(item.saved, { force: true });
        }),
    );
    if (cleanup.some((result) => result.status === "rejected"))
      fail("infrastructure_failure");
    if (journalPath) {
      await rm(journalPath);
      journalPath = undefined;
    }
    return coreOk(
      Object.freeze({
        restored: true as const,
        backupId: locked.manifest.backupId,
        projectId: locked.manifest.projectId,
        preRestoreBackupId,
        forensicCopyPreserved,
        databaseIntegrity: "ok" as const,
        briefBinding: "matched" as const,
        sourceManifestHash: sha256(locked.manifestBytes),
        sourceBindingHash: locked.manifest.bindingHash,
        rollback: Object.freeze({
          performed: false as const,
          currentStatePreserved: true as const,
        }),
        networkUsed: false as const,
      }),
    );
  } catch (error) {
    if (committedAndVerified) return coreErr("infrastructure_failure");
    try {
      if (rollback.length > 0) await options.faultInjection?.beforeRollback?.();
      const paths = await pathsFor(options.projectRoot);
      if (databaseInstalled) await rm(paths.databasePath, { force: true });
      if (briefInstalled) await rm(paths.briefPath, { force: true });
      for (const item of [...rollback].reverse())
        if (item.moved) await rename(item.saved, item.source);
      if (journalPath) {
        await rm(journalPath);
        journalPath = undefined;
      }
    } catch {
      return coreErr("infrastructure_failure");
    }
    return resultFor(error);
  } finally {
    if (!journalPath && stageDatabase !== undefined)
      await rm(stageDatabase, { force: true }).catch(() => undefined);
    if (!journalPath && stageBrief !== undefined)
      await rm(stageBrief, { force: true }).catch(() => undefined);
    guard?.release();
    lease?.release();
  }
}

/** Explicitly undo an interrupted managed swap, using only the recorded files. */
export async function recoverInterruptedProjectStateRestore(
  options: ProjectRecoveryOptions & { confirmed: boolean },
): Promise<CoreResult<{ recovered: true; networkUsed: false }>> {
  if (!options.confirmed) return coreErr("user_confirmation_required");
  let guard: MaintenanceGuard | undefined;
  let lease: ReturnType<typeof acquireProjectWriteLease> | undefined;
  try {
    const paths = await pathsFor(options.projectRoot);
    lease = acquireProjectWriteLease(paths.databasePath);
    guard = await MaintenanceGuard.acquire({
      databasePath: paths.databasePath,
      ownerId: `core-restore-recovery-${process.pid}`,
      scope: "restore",
      busyTimeoutMs: options.maintenanceBusyTimeoutMs,
    });
    const journalPath = join(paths.dataRoot, RESTORE_JOURNAL);
    await regularFile(journalPath, MAX_MANIFEST_BYTES);
    const record: unknown = JSON.parse(await readFile(journalPath, "utf8"));
    if (
      !isRecord(record) ||
      !sameKeys(record, [
        "schemaVersion",
        "nonce",
        "backupId",
        "preRestoreBackupId",
        "files",
        ...(record.completed === true ? ["completed"] : []),
      ]) ||
      record.schemaVersion !== "1.0.0" ||
      typeof record.nonce !== "string" ||
      !/^[0-9a-f]{12}$/.test(record.nonce) ||
      typeof record.backupId !== "string" ||
      typeof record.preRestoreBackupId !== "string" ||
      !Array.isArray(record.files) ||
      record.files.length !== 4
    )
      fail("state_conflict");
    const target = await validateBundle(paths, record.backupId);
    const preserved = await validateBundle(paths, record.preRestoreBackupId);
    if (
      !preserved.manifest.kernelIdentity ||
      preserved.manifest.projectId !== target.manifest.projectId
    )
      fail("state_conflict");
    if (record.completed === true) {
      await validateStagedPair(
        paths.databasePath,
        paths.briefPath,
        target.manifest,
      );
      const cleanup: string[] = [];
      for (let index = 0; index < RESTORE_FILES.length; index++) {
        const name = RESTORE_FILES[index],
          item: unknown = record.files[index];
        if (
          !name ||
          !isRecord(item) ||
          !sameKeys(item, ["name", "original"]) ||
          item.name !== name
        )
          fail("state_conflict");
        const original = item.original;
        if (
          original !== null &&
          (!isRecord(original) ||
            !sameKeys(original, ["sha256", "sizeBytes"]) ||
            !isHash(original.sha256) ||
            !isSafeSize(original.sizeBytes, MAX_DATABASE_BYTES))
        )
          fail("state_conflict");
        const saved = join(paths.dataRoot, `.rollback-${record.nonce}-${name}`);
        const found = await optionalFileFingerprint(saved, MAX_DATABASE_BYTES);
        if (
          found &&
          (!isRecord(original) ||
            found.sha256 !== original.sha256 ||
            found.sizeBytes !== original.sizeBytes)
        )
          fail("state_conflict");
        if (found) cleanup.push(saved);
      }
      for (const path of cleanup) await rm(path);
      await rm(journalPath);
      return coreOk({ recovered: true, networkUsed: false });
    }
    const selections: {
      name: string;
      source: string | null;
      hash: string | null;
    }[] = [];
    for (let index = 0; index < RESTORE_FILES.length; index++) {
      const item: unknown = record.files[index];
      const name = RESTORE_FILES[index];
      if (!name) fail("state_conflict");
      if (
        !isRecord(item) ||
        !sameKeys(item, ["name", "original"]) ||
        item.name !== name
      )
        fail("state_conflict");
      const original = item.original;
      if (
        original !== null &&
        (!isRecord(original) ||
          !sameKeys(original, ["sha256", "sizeBytes"]) ||
          !isHash(original.sha256) ||
          !isSafeSize(original.sizeBytes, MAX_DATABASE_BYTES))
      )
        fail("state_conflict");
      const saved = join(paths.dataRoot, `.rollback-${record.nonce}-${name}`);
      const savedHash = await optionalFileFingerprint(
        saved,
        MAX_DATABASE_BYTES,
      );
      const current = join(paths.dataRoot, name);
      const currentHash = await optionalFileFingerprint(
        current,
        MAX_DATABASE_BYTES,
      );
      const targetHash =
        name === DATABASE_FILE
          ? target.manifest.database.sha256
          : name === BRIEF_FILE
            ? target.manifest.brief.sha256
            : undefined;
      if (
        currentHash &&
        currentHash.sha256 !== targetHash &&
        (!isRecord(original) || currentHash.sha256 !== original.sha256)
      )
        fail("state_conflict");
      if (original === null) {
        if (savedHash) fail("state_conflict");
        selections.push({ name, source: null, hash: null });
        continue;
      }
      const expected = original as { sha256: string; sizeBytes: number };
      const source =
        savedHash?.sha256 === expected.sha256 &&
        savedHash.sizeBytes === expected.sizeBytes
          ? saved
          : currentHash?.sha256 === expected.sha256 &&
              currentHash.sizeBytes === expected.sizeBytes
            ? current
            : undefined;
      if (!source) fail("state_conflict");
      selections.push({ name, source, hash: expected.sha256 });
    }
    // Validate the original pair in isolation before touching the interrupted target.
    const directory = await mkdtemp(join(tmpdir(), "sestina-restore-recover-"));
    try {
      for (const item of selections)
        if (item.source)
          await copyFile(item.source, join(directory, item.name));
      const binding = await kernelBackupBinding(
        join(directory, DATABASE_FILE),
        await readFile(join(directory, BRIEF_FILE), "utf8"),
        false,
      );
      if (
        binding.projectId !== preserved.manifest.projectId ||
        kernelHash(binding.kernelIdentity) !==
          kernelHash(preserved.manifest.kernelIdentity)
      )
        fail("state_conflict");
      for (const item of selections) {
        const destination = join(paths.dataRoot, item.name);
        if (item.source && (await hashFile(item.source)) !== item.hash)
          fail("state_conflict");
        if (item.source !== destination) {
          await rm(destination, { force: true });
          if (item.source) await copyFile(item.source, destination);
        }
      }
      for (const item of selections)
        if (
          item.hash &&
          (await hashFile(join(paths.dataRoot, item.name))) !== item.hash
        )
          fail("state_conflict");
      await rm(journalPath);
      for (const name of RESTORE_FILES)
        await rm(join(paths.dataRoot, `.rollback-${record.nonce}-${name}`), {
          force: true,
        });
      for (const name of [DATABASE_FILE, BRIEF_FILE])
        await rm(
          join(paths.dataRoot, `.restore-${record.nonce}-${name}.stage`),
          { force: true },
        );
      return coreOk({ recovered: true, networkUsed: false });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  } catch (error) {
    return resultFor(error);
  } finally {
    guard?.release();
    lease?.release();
  }
}

interface PendingRestoreConfirmation {
  readonly kernelRecovery: boolean;
  readonly canonicalProjectRoot: string;
  readonly backupId: string;
  readonly sessionHash: string;
  readonly manifestHash: string;
  readonly stateBinding: string;
  readonly expiresAtMs: number;
}

async function optionalFileFingerprint(
  path: string,
  maximum: number,
): Promise<{ readonly sizeBytes: number; readonly sha256: string } | null> {
  const info = await lstat(path).catch(() => undefined);
  if (info === undefined) return null;
  if (!info.isFile() || info.isSymbolicLink() || info.size > maximum)
    fail("state_conflict");
  return Object.freeze({
    sizeBytes: info.size,
    sha256: await hashFile(path).catch(() => fail("state_conflict")),
  });
}

async function currentProjectStateHash(paths: ProjectPaths): Promise<string> {
  const [database, wal, shm, brief] = await Promise.all([
    optionalFileFingerprint(paths.databasePath, MAX_DATABASE_BYTES),
    optionalFileFingerprint(`${paths.databasePath}-wal`, MAX_DATABASE_BYTES),
    optionalFileFingerprint(`${paths.databasePath}-shm`, MAX_DATABASE_BYTES),
    optionalFileFingerprint(paths.briefPath, MAX_BRIEF_BYTES),
  ]);
  return sha256(JSON.stringify({ database, wal, shm, brief }));
}

function validBindingText(value: string): boolean {
  return typeof value === "string" && value.length >= 16 && value.length <= 512;
}

/**
 * Session-bound, one-shot confirmation coordinator for destructive restore.
 * It deliberately keeps nonces in memory: restart invalidates every pending
 * confirmation instead of silently carrying destructive authority forward.
 */
export class ProjectRecoveryConfirmationService {
  readonly #ttlMs: number;
  readonly #now: () => number;
  readonly #random: (size: number) => Buffer;
  readonly #pending = new Map<string, PendingRestoreConfirmation>();
  readonly #used = new Map<string, number>();

  constructor(options: ProjectRecoveryConfirmationServiceOptions = {}) {
    this.#ttlMs = options.ttlMs ?? 5 * 60_000;
    if (
      !Number.isSafeInteger(this.#ttlMs) ||
      this.#ttlMs < 1_000 ||
      this.#ttlMs > 30 * 60_000
    )
      throw new TypeError("invalid_recovery_confirmation_ttl");
    this.#now = options.now ?? Date.now;
    this.#random = options.random ?? randomBytes;
  }

  #prune(now: number): void {
    for (const [nonce, expiresAt] of this.#used)
      if (expiresAt <= now) this.#used.delete(nonce);
    for (const [nonce, record] of this.#pending)
      if (record.expiresAtMs + this.#ttlMs <= now) this.#pending.delete(nonce);
  }

  async prepare(
    input: PrepareProjectStateRestoreInput,
  ): Promise<CoreResult<PreparedProjectStateRestore>> {
    try {
      if (!validBindingText(input.sessionBinding)) fail("invalid_input");
      const paths = await pathsFor(input.projectRoot);
      const bundle = await validateBundle(paths, input.backupId);
      if (input.kernelRecovery) await assertKernelRecoveryTarget(paths, bundle);
      const currentState = await inspectCurrent(paths, input.kernelRecovery);
      const manifestHash = sha256(bundle.manifestBytes);
      const projectStateHash = await currentProjectStateHash(paths);
      const stateBinding = sha256(
        JSON.stringify({
          canonicalProjectRoot: paths.projectRoot,
          backupId: bundle.manifest.backupId,
          manifestHash,
          projectStateHash,
        }),
      );
      const now = this.#now();
      this.#prune(now);
      const confirmationNonce = this.#random(32).toString("hex");
      if (
        !/^[0-9a-f]{64}$/u.test(confirmationNonce) ||
        this.#pending.has(confirmationNonce) ||
        this.#used.has(confirmationNonce)
      )
        fail("infrastructure_failure");
      const expiresAtMs = now + this.#ttlMs;
      this.#pending.set(
        confirmationNonce,
        Object.freeze({
          kernelRecovery: input.kernelRecovery === true,
          canonicalProjectRoot: paths.projectRoot,
          backupId: bundle.manifest.backupId,
          sessionHash: sha256(input.sessionBinding),
          manifestHash,
          stateBinding,
          expiresAtMs,
        }),
      );
      return coreOk(
        Object.freeze({
          backupId: bundle.manifest.backupId,
          kind: bundle.manifest.kind,
          projectId: bundle.manifest.projectId,
          createdAt: bundle.manifest.createdAt,
          databaseIntegrity: "ok" as const,
          briefBinding: "matched" as const,
          databaseSchemaVersion: bundle.manifest.databaseSchemaVersion,
          databaseSizeBytes: bundle.manifest.database.sizeBytes,
          briefSizeBytes: bundle.manifest.brief.sizeBytes,
          runtimeVersion: bundle.manifest.runtimeVersion,
          manifestHash,
          bindingHash: bundle.manifest.bindingHash,
          compatibility: "supported" as const,
          currentStatePreservation: "complete_bundle_or_forensic_copy" as const,
          confirmationRequired: true as const,
          confirmationNonce,
          stateBinding,
          expiresAt: new Date(expiresAtMs).toISOString(),
          currentState: Object.freeze(currentState),
          networkUsed: false as const,
        }),
      );
    } catch (error) {
      return resultFor(error);
    }
  }

  async execute(
    input: ExecuteProjectStateRestoreInput,
  ): Promise<CoreResult<ExecutedProjectStateRestore>> {
    if (!input.confirmed) return coreErr("user_confirmation_required");
    try {
      if (
        !validBindingText(input.sessionBinding) ||
        !/^[0-9a-f]{64}$/u.test(input.confirmationNonce) ||
        !/^[0-9a-f]{64}$/u.test(input.expectedStateBinding)
      )
        fail("invalid_input");
      const now = this.#now();
      this.#prune(now);
      if (this.#used.has(input.confirmationNonce))
        fail("confirmation_replayed");
      const record = this.#pending.get(input.confirmationNonce);
      if (record === undefined) fail("user_confirmation_required");
      this.#pending.delete(input.confirmationNonce);
      this.#used.set(input.confirmationNonce, now + this.#ttlMs);
      if (now > record.expiresAtMs) fail("confirmation_expired");
      const paths = await pathsFor(input.projectRoot);
      if (
        paths.projectRoot !== record.canonicalProjectRoot ||
        input.backupId !== record.backupId ||
        sha256(input.sessionBinding) !== record.sessionHash ||
        input.expectedStateBinding !== record.stateBinding
      )
        fail("confirmation_binding_mismatch");
      const bundle = await validateBundle(paths, input.backupId);
      const projectStateHash = await currentProjectStateHash(paths);
      const currentBinding = sha256(
        JSON.stringify({
          canonicalProjectRoot: paths.projectRoot,
          backupId: bundle.manifest.backupId,
          manifestHash: sha256(bundle.manifestBytes),
          projectStateHash,
        }),
      );
      if (
        sha256(bundle.manifestBytes) !== record.manifestHash ||
        currentBinding !== record.stateBinding
      )
        fail("confirmation_binding_mismatch");
      if ((input.kernelRecovery === true) !== record.kernelRecovery)
        fail("confirmation_binding_mismatch");
      const restored = await restoreProjectState({
        projectRoot: paths.projectRoot,
        backupId: input.backupId,
        confirmed: true,
        kernelRecovery: record.kernelRecovery,
        expectedStateHash: projectStateHash,
        expectedManifestHash: record.manifestHash,
      });
      if (!restored.ok) return restored;
      return coreOk(
        Object.freeze({
          ...restored.value,
          confirmationConsumed: true as const,
          postRestoreStateBinding: await currentProjectStateHash(paths),
        }),
      );
    } catch (error) {
      return resultFor(error);
    }
  }
}
