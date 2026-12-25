import { Worker } from "node:worker_threads";
import { createRequire } from "node:module";
import { randomBytes, createHash } from "node:crypto";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  existsSync,
  lstatSync,
  readFileSync,
  mkdirSync,
  writeFileSync,
  linkSync,
  unlinkSync,
  realpathSync,
  openSync,
  closeSync,
  fsyncSync,
} from "node:fs";
import {
  backupDatabase,
  migration026,
  withTransaction,
  type StorageDatabase,
} from "@sestina/storage";
import {
  KernelFault,
  kernelRecord,
  kernelText,
  kernelTime,
  kernelHash,
  parseManagedMaterial,
  parseMaterialLocator,
  parseResearchArtifact,
  validateManagedOutput,
  inspectAnalysisNotebook,
  importBibliography,
  type ManagedMaterial,
  type AnalysisTableJoinProvenance,
  type MaterialFragment,
  type ResearchArtifact,
} from "@sestina/research";
import { requireKernelValue } from "./kernel-effects.js";
import type { ParsedMaterial, StructuredMaterialValidation } from "./material-parser.js";

const FILE_LIMIT = 32 * 1024 * 1024,
  OUTPUT_LIMIT = 2 * 1024 * 1024;
const intakeQueues = new Map<string, Promise<unknown>>();
interface MaterialVerificationScope {
  readonly projectId: string;
  readonly candidates: Map<string, MaterialCandidate>;
  readonly blobs: Map<string, Buffer>;
  readonly projections: Map<string, unknown>;
  blobBytes: number;
}
const verificationScopes = new WeakMap<StorageDatabase, MaterialVerificationScope>();

/** Reuse exact-byte integrity checks only inside one synchronous Kernel read operation. */
export function withMaterialVerificationScope<T>(db: StorageDatabase, projectId: string, read: () => T): T {
  const existing = verificationScopes.get(db);
  if (existing) {
    if (existing.projectId !== projectId) throw new KernelFault("relation_mismatch");
    const value = read();
    if (value !== null && typeof value === "object" && "then" in value)
      throw new KernelFault("invalid_record");
    return value;
  }
  const scope: MaterialVerificationScope = { projectId, candidates: new Map(), blobs: new Map(), projections: new Map(), blobBytes: 0 };
  verificationScopes.set(db, scope);
  try {
    const value = read();
    if (value !== null && typeof value === "object" && "then" in value)
      throw new KernelFault("invalid_record");
    return value;
  } finally {
    verificationScopes.delete(db);
    scope.blobs.clear();
    scope.candidates.clear();
    scope.projections.clear();
  }
}

/** Reuse an exact read projection only inside the active synchronous verification scope. */
export function withMaterialVerificationMemo<T>(db: StorageDatabase, projectId: string, key: string, derive: () => T): T {
  const scope = verificationScopes.get(db);
  if (!scope) return derive();
  if (scope.projectId !== projectId) throw new KernelFault("relation_mismatch");
  if (scope.projections.has(key)) return scope.projections.get(key) as T;
  const value = derive();
  if (value !== null && typeof value === "object" && "then" in value) throw new KernelFault("invalid_record");
  scope.projections.set(key, value);
  return value;
}
export class MaterialFault extends KernelFault {
  constructor(readonly reasons: readonly string[]) {
    super("invalid_record");
  }
}
export interface MaterialCandidate {
  readonly id: string;
  readonly projectId: string;
  readonly material: ManagedMaterial;
  readonly createdAt: string;
}
function internalRevisionRecord(requestId: string) {
  return requestId.startsWith("revision-delivery:") || requestId.startsWith("revision-word:") ||
    requestId.startsWith("analysis-subject-means:") || requestId.startsWith("observation-correction:draft:");
}
function parseCandidate(input: unknown): MaterialCandidate {
  const c = kernelRecord(input, ["id", "projectId", "material", "createdAt"]);
  kernelText(c.id, 80);
  kernelText(c.projectId, 160);
  kernelText(c.createdAt, 64);
  const material = parseManagedMaterial(c.material);
  if (c.id !== material.candidateId) throw new KernelFault("corrupt_state");
  return { id: c.id, projectId: c.projectId, createdAt: c.createdAt, material };
}
function digestBytes(bytes: Uint8Array) {
  return createHash("sha256").update(bytes).digest("hex");
}
function fault(reason: string): never {
  throw new MaterialFault([reason]);
}
function safeChild(root: string, ...parts: string[]) {
  let current = root;
  for (const part of parts) {
    if (!/^[a-zA-Z0-9_.-]+$/.test(part) || part === "." || part === "..")
      fault("material_path_invalid");
    current = join(current, part);
    if (existsSync(current) && lstatSync(current).isSymbolicLink())
      fault("material_path_invalid");
  }
  return current;
}
function durableNew(path: string, bytes: Uint8Array) {
  const fd = openSync(path, "wx", 0o600);
  try {
    writeFileSync(fd, bytes);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}
function parseInWorker(
  name: string,
  bytes: Uint8Array,
): Promise<ParsedMaterial> {
  let structuredValidation: StructuredMaterialValidation | undefined;
  const extension = name.split(".").at(-1)?.toLowerCase();
  if (extension === "json" || extension === "bib" || extension === "ris" || extension === "ipynb") {
    // Validators are public Kernel contracts. Keep runtime package imports out of
    // the source-only native worker, which uses Node's strip-types entry in dev.
    const encoding = bytes[0] === 255 && bytes[1] === 254 ? "utf-16le" : bytes[0] === 254 && bytes[1] === 255 ? "utf-16be" : "utf-8";
    let text: string;
    try { text = new TextDecoder(encoding, { fatal: true }).decode(bytes); }
    catch { return Promise.reject(new MaterialFault(["material_encoding_unsupported"])); }
    if (Buffer.byteLength(text, "utf8") > OUTPUT_LIMIT) return Promise.reject(new MaterialFault(["material_output_limit"]));
    try {
      if (extension === "bib" || extension === "ris") importBibliography(extension === "bib" ? "bibtex" : "ris", text);
      else validateManagedOutput(`input.${extension}`, text);
      structuredValidation = { format: extension, bytesDigest: digestBytes(bytes) };
      if (extension === "ipynb") {
        const { cellCount, hiddenCellCount, outputCount, activeMimeCount } = inspectAnalysisNotebook(text);
        structuredValidation.notebook = { cellCount, hiddenCellCount, outputCount, activeMimeCount };
      }
    } catch { return Promise.reject(new MaterialFault(["material_invalid_format"])); }
  }
  const source =
    typeof __dirname === "undefined"
      ? fileURLToPath(new URL("./material-parser.ts", import.meta.url))
      : join(__dirname, "material-parser.ts");
  const path = existsSync(source)
    ? source
    : join(
        typeof __dirname === "undefined"
          ? dirname(fileURLToPath(import.meta.url))
          : __dirname,
        "material-parser-worker.cjs",
      );
  return new Promise((resolve, reject) => {
    const resources = (process as NodeJS.Process & { resourcesPath?: string })
      .resourcesPath;
    const nativeRequireBase =
      resources && existsSync(join(resources, "native", "node_modules"))
        ? join(resources, "native", "resolver.cjs")
        : path;
    const standardFontDataUrl = path.endsWith(".ts")
      ? join(
          dirname(createRequire(path).resolve("pdfjs-dist/package.json")),
          "standard_fonts",
        ) + "/"
      : join(dirname(path), "standard_fonts") + "/";
    const worker = new Worker(path, {
      workerData: { name, bytes, nativeRequireBase, standardFontDataUrl, structuredValidation },
      resourceLimits: {
        maxOldGenerationSizeMb: 256,
        maxYoungGenerationSizeMb: 32,
        stackSizeMb: 4,
      },
      execArgv: path.endsWith(".ts") ? ["--experimental-strip-types"] : [],
    });
    let done = false;
    const finish = (
      result?: ParsedMaterial,
      reason = "material_parser_failed",
    ) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      void worker.terminate();
      if (result) resolve(result);
      else reject(new MaterialFault([reason]));
    };
    const timer = setTimeout(() => {
      finish(undefined, "material_parse_timeout");
    }, 15000);
    worker.once("message", (value: unknown) => {
      try {
        const reply = kernelRecord(value, ["ok", "result", "code"]);
        if (reply.ok !== true) {
          finish(
            undefined,
            typeof reply.code === "string"
              ? reply.code
              : "material_parser_failed",
          );
          return;
        }
        const result = kernelRecord(reply.result, [
          "text",
          "fragments",
          "parser",
          "encoding",
          "availability",
          "gaps",
        ]);
        if (
          typeof result.text !== "string" ||
          !Array.isArray(result.fragments) ||
          result.fragments.length > 20000 ||
          !Array.isArray(result.gaps)
        )
          throw new KernelFault("invalid_record");
        for (const item of result.fragments) {
          const f = kernelRecord(item, ["id", "locator"]);
          kernelText(f.id, 80);
          if (parseMaterialLocator(f.locator).end > result.text.length)
            throw new KernelFault("invalid_record");
        }
        finish(result as unknown as ParsedMaterial);
      } catch {
        finish();
      }
    });
    worker.once("error", () => {
      finish();
    });
    worker.once("exit", () => {
      if (!done) finish();
    });
  });
}
/** One database and one user authority. This service only prepares local candidates. */
export class KernelMaterials {
  readonly root: string;
  constructor(
    readonly db: StorageDatabase,
    readonly projectId: string,
    readonly faultInjection?: (
      point: "blob_published" | "candidate_saved",
    ) => void,
  ) {
    this.root = realpathSync(dirname(db.path));
  }
  async ensureSchema() {
    if (
      this.db.get(
        "SELECT name FROM sqlite_schema WHERE name='research_material_candidates'",
      )
    )
      return;
    const backup = await backupDatabase(this.db, {
      backupDirectory: join(this.root, "backups"),
      dataRoot: this.root,
    });
    withTransaction(this.db, () => {
      this.db.withKernelWrite("migration", () => {
        if (
          this.db.get(
            "SELECT name FROM sqlite_schema WHERE name='research_material_candidates'",
          )
        )
          return;
        const row = this.db.get<{ v: number }>(
          "SELECT max(version) v FROM migrations WHERE status='completed'",
        );
        if (row?.v !== 25) throw new KernelFault("future_schema");
        migration026.up(this.db);
        this.db.run(
          "INSERT INTO migrations(version,name,status,runtime_version,backup_path,backup_hash,started_at,finished_at) VALUES(26,?,'completed','agent-cycle-1',?,?,?,?)",
          migration026.name,
          backup.path,
          backup.hash,
          Date.now(),
          Date.now(),
        );
        this.db.run(
          "INSERT INTO research_copy_inventory(copy_id,project_id,copy_kind,location_token,source_revision,content_hash,status,created_at,data) VALUES(?,?,'managed_backup',?,0,?,'retained',datetime('now'),?)",
          "material-schema-" + backup.hash,
          this.projectId,
          "backups/" + basename(backup.path),
          backup.hash,
          JSON.stringify({ schema: 25, purpose: "pre_material_migration" }),
        );
      });
    });
  }
  private directory(...parts: string[]) {
    const path = safeChild(this.root, "materials", ...parts);
    mkdirSync(path, { recursive: true });
    return safeChild(this.root, "materials", ...parts);
  }
  blob(digest: string, size: number): Buffer {
    if (
      !/^[a-f0-9]{64}$/.test(digest) ||
      !Number.isSafeInteger(size) ||
      size < 0 ||
      size > FILE_LIMIT
    )
      fault("material_path_invalid");
    const scope = verificationScopes.get(this.db), key = `${this.projectId}:${digest}:${size}`;
    if (scope?.projectId === this.projectId) {
      const cached = scope.blobs.get(key);
      if (cached) return Buffer.from(cached);
    }
    const path = safeChild(this.root, "materials", "blobs", digest);
    if (
      !existsSync(path) ||
      !lstatSync(path).isFile() ||
      lstatSync(path).size !== size
    )
      fault("material_blob_missing");
    const bytes = readFileSync(path);
    if (digestBytes(bytes) !== digest) fault("material_blob_changed");
    if (scope?.projectId === this.projectId && bytes.byteLength <= 64 * 1024 * 1024 - scope.blobBytes) {
      scope.blobs.set(key, Buffer.from(bytes));
      scope.blobBytes += bytes.byteLength;
    }
    return bytes;
  }
  private publish(bytes: Uint8Array) {
    const digest = digestBytes(bytes),
      directory = this.directory("blobs");
    const target = safeChild(directory, digest);
    if (!existsSync(target)) {
      const temporary = safeChild(
        this.directory("staging"),
        randomBytes(16).toString("hex"),
      );
      durableNew(temporary, bytes);
      try {
        try {
          linkSync(temporary, target);
        } catch (error) {
          if (!(
            error instanceof Error &&
            "code" in error &&
            error.code === "EEXIST"
          ))
            throw error;
        }
      } finally {
        unlinkSync(temporary);
      }
    }
    this.blob(digest, bytes.byteLength);
    this.faultInjection?.("blob_published");
    return { digest, bytes: bytes.byteLength };
  }
  /** Agent candidates share the verified immutable material blob mechanism. */
  publishCandidate(bytes: Uint8Array) { if(bytes.byteLength>2_097_152)fault("material_output_limit"); return this.publish(bytes); }
  async intakeAnalysisTableJoin(
    text: string,
    tableJoin: AnalysisTableJoinProvenance,
    confirmationDigest: string,
    commitGuard: () => void,
  ) {
    const format = this.db.get<{ version: number }>("SELECT max(version) AS version FROM migrations WHERE status='completed'");
    if ((format?.version ?? 0) < 59) throw new KernelFault("future_schema");
    const candidate = await this.intake({
      requestId: "analysis-table-join:" + confirmationDigest,
      name: "joined-data-" + confirmationDigest.slice(0, 12) + ".csv",
      mode: "text",
      text,
      derivedFromCandidateIds: [tableJoin.observation.candidateId, tableJoin.reference.candidateId],
    }, undefined, undefined, undefined, undefined, undefined, undefined, undefined, commitGuard, undefined, tableJoin);
    const saved = this.db.get<{ status: string }>(
      "SELECT status FROM research_material_candidates WHERE project_id=? AND candidate_id=?",
      this.projectId, candidate.id,
    );
    const status = saved?.status;
    if (status !== "pending" && status !== "adopted") fault("material_unavailable");
    return { candidateId: candidate.id, status };
  }
  async intake(
    input: unknown,
    trustedBytes?: Uint8Array,
    textRevision?: ManagedMaterial["textRevision"],
    literature?: ManagedMaterial["literature"],
    results?: ManagedMaterial["results"],
    opinions?: ManagedMaterial["opinions"],
    manuscript?: ManagedMaterial["manuscript"],
    figure?: ManagedMaterial["figure"],
    commitGuard?: (candidate: MaterialCandidate) => void,
    authorMatrix?: ManagedMaterial["authorMatrix"],
    tableJoin?: AnalysisTableJoinProvenance,
    createdAt?: string,
  ): Promise<MaterialCandidate> {
    const immutable = structuredClone(input),
      bytes = trustedBytes ? new Uint8Array(trustedBytes) : undefined;
    const previous = intakeQueues.get(this.root) ?? Promise.resolve();
    const pending = previous
      .catch(() => undefined)
      .then(() => this.prepare(immutable, bytes, textRevision, literature, results, opinions, manuscript, figure, commitGuard, authorMatrix, tableJoin, createdAt));
    intakeQueues.set(this.root, pending);
    try {
      return await pending;
    } finally {
      if (intakeQueues.get(this.root) === pending)
        intakeQueues.delete(this.root);
    }
  }
  private async prepare(
    input: unknown,
    trustedBytes?: Uint8Array,
    textRevision?: ManagedMaterial["textRevision"],
    literature?: ManagedMaterial["literature"],
    results?: ManagedMaterial["results"],
    opinions?: ManagedMaterial["opinions"],
    manuscript?: ManagedMaterial["manuscript"],
    figure?: ManagedMaterial["figure"],
    commitGuard?: (candidate: MaterialCandidate) => void,
    authorMatrix?: ManagedMaterial["authorMatrix"],
    tableJoin?: AnalysisTableJoinProvenance,
    createdAt?: string,
  ): Promise<MaterialCandidate> {
    if (createdAt !== undefined) kernelTime(createdAt);
    const v = kernelRecord(input, ["requestId", "name", "mode", "text", "url", "derivedFromCandidateIds"]);
    kernelText(v.requestId, 160);
    kernelText(v.name, 200);
    let derivedFromCandidateIds: string[] | undefined;
    if (v.derivedFromCandidateIds !== undefined) {
      if (!Array.isArray(v.derivedFromCandidateIds) || v.derivedFromCandidateIds.length > 128 ||
        new Set(v.derivedFromCandidateIds).size !== v.derivedFromCandidateIds.length ||
        v.derivedFromCandidateIds.some((id: unknown) => typeof id !== "string" || !/^mat_[a-f0-9]{32}$/.test(id)))
        throw new KernelFault("invalid_record");
      derivedFromCandidateIds = v.derivedFromCandidateIds as string[];
    }
    if (
      /[\\/]/.test(v.name) ||
      Array.from(v.name).some((c) => c.charCodeAt(0) < 32) ||
      !["text", "url", "copy"].includes(String(v.mode))
    )
      fault("material_path_invalid");
    if (
      v.mode === "copy"
        ? !trustedBytes || v.text !== undefined || v.url !== undefined
        : trustedBytes !== undefined
    )
      fault("material_path_invalid");
    let bytes: Uint8Array, parsed: ParsedMaterial | undefined;
    if (v.mode === "url") {
      kernelText(v.url, 2048);
      if (v.text !== undefined) fault("material_invalid_format");
      let url: URL;
      try {
        url = new URL(v.url);
      } catch {
        return fault("material_invalid_format");
      }
      if (
        !["http:", "https:"].includes(url.protocol) ||
        url.username ||
        url.password
      )
        fault("material_invalid_format");
      bytes = Buffer.from(v.url);
      parsed = {
        text: "",
        fragments: [],
        parser: "sestina-url-registration/1",
        encoding: "utf-8",
        availability: "metadata_only",
        gaps: [
          "External source registered only. Full text has not been retrieved; no network request was made.",
        ],
      };
    } else {
      if (v.mode === "text") {
        if (
          typeof v.text !== "string" ||
          v.text.length > FILE_LIMIT ||
          v.url !== undefined
        )
          fault("material_too_large");
        bytes = Buffer.from(v.text);
      } else bytes = requireKernelValue(trustedBytes);
      if (bytes.byteLength > FILE_LIMIT) fault("material_too_large");
      // Copy the selected input once; no external path survives into a candidate.
    }
    await this.ensureSchema();
    const checkSources = () => {
      for (const sourceId of derivedFromCandidateIds ?? []) this.candidate(sourceId);
    };
    checkSources();
    const inputHash = kernelHash({
      name: v.name,
      mode: v.mode,
      digest: digestBytes(bytes),
      url: v.url ?? null,
      ...(derivedFromCandidateIds === undefined ? {} : { derivedFromCandidateIds }),
      ...(textRevision ? { textRevision } : {}),
      ...(literature ? { literature } : {}),
      ...(authorMatrix ? { authorMatrix } : {}),
      ...(results ? { results } : {}),
      ...(opinions ? { opinions } : {}),
      ...(manuscript ? { manuscript } : {}),
      ...(figure ? { figure } : {}),
      ...(tableJoin ? { tableJoin } : {}),
    });
    const prior = this.db.get<{ candidate_id: string; input_hash: string }>(
      "SELECT candidate_id,input_hash FROM research_material_candidates WHERE project_id=? AND request_id=?",
      this.projectId,
      v.requestId,
    );
    if (prior) {
      if (prior.input_hash !== inputHash)
        throw new KernelFault("idempotency_conflict");
      return this.candidate(prior.candidate_id);
    }
    if (v.mode !== "url")
      parsed = await parseInWorker(v.name, new Uint8Array(bytes));
    // The worker yields: source permissions may have changed while it was parsing.
    checkSources();
    if (Buffer.byteLength(requireKernelValue(parsed).text) > OUTPUT_LIMIT)
      fault("material_output_limit");
    const intentPath = safeChild(
      this.directory("publications"),
      kernelHash({ projectId: this.projectId, requestId: v.requestId }) +
        ".json",
    );
    const id = "mat_" + randomBytes(16).toString("hex");
    const original = { digest: digestBytes(bytes), bytes: bytes.byteLength },
      textBytes = Buffer.from(requireKernelValue(parsed).text),
      indexBytes = Buffer.from(
        JSON.stringify(requireKernelValue(parsed).fragments),
      );
    if (indexBytes.length > OUTPUT_LIMIT) fault("material_output_limit");
    const material = parseManagedMaterial({
      schemaVersion: "1.0.0",
      candidateId: id,
      name: v.name,
      mode: v.mode,
      ...(v.mode === "url" ? { sourceUrl: v.url } : {}),
      ...(derivedFromCandidateIds === undefined ? {} : { derivedFromCandidateIds }),
      ...(textRevision ? { textRevision } : {}),
      ...(literature ? { literature } : {}),
      ...(authorMatrix ? { authorMatrix } : {}),
      ...(results ? { results } : {}),
      ...(opinions ? { opinions } : {}),
      ...(manuscript ? { manuscript } : {}),
      ...(figure ? { figure } : {}),
      ...(tableJoin ? { tableJoin } : {}),
      original,
      parsed: { digest: digestBytes(textBytes), bytes: textBytes.length },
      index: { digest: digestBytes(indexBytes), bytes: indexBytes.length },
      parser: requireKernelValue(parsed).parser,
      encoding: requireKernelValue(parsed).encoding,
      offsetConvention: "utf-16-code-units-end-exclusive",
      availability: requireKernelValue(parsed).availability,
      gaps: requireKernelValue(parsed).gaps,
      privacyVersion: 1,
    });
    let candidate: MaterialCandidate = {
      id,
      projectId: this.projectId,
      material,
      createdAt: createdAt ?? new Date().toISOString(),
    };
    if (existsSync(intentPath)) {
      const intent = kernelRecord(
        JSON.parse(readFileSync(intentPath, "utf8")) as unknown,
        ["inputHash", "candidate"],
      );
      const persisted = parseCandidate(intent.candidate);
      if (
        intent.inputHash !== inputHash ||
        persisted.projectId !== this.projectId
      )
        throw new KernelFault("idempotency_conflict");
      candidate = persisted;
      if (
        kernelHash({ ...candidate.material, candidateId: id }) !==
        kernelHash(material)
      )
        fault("material_parser_changed");
    } else
      durableNew(
        intentPath,
        Buffer.from(JSON.stringify({ inputHash, candidate })),
      );
    this.publish(bytes);
    this.publish(textBytes);
    this.publish(indexBytes);
    withTransaction(this.db, () => {
      // The caller may bind the candidate to a draft in the same transaction.
      commitGuard?.(candidate);
      this.db.withKernelWrite("workflow", () => {
        // Recheck within the write transaction against concurrent forgetting.
        checkSources();
        this.db.run(
          "INSERT INTO research_material_candidates(candidate_id,project_id,request_id,input_hash,status,data) VALUES(?,?,?,?,'pending',?)",
          candidate.id,
          this.projectId,
          v.requestId,
          inputHash,
          JSON.stringify(candidate),
        );
        this.faultInjection?.("candidate_saved");
      });
    });
    return candidate;
  }
  byRequest(requestId: string): MaterialCandidate | null {
    kernelText(requestId, 160);
    if (!this.db.get("SELECT name FROM sqlite_schema WHERE name='research_material_candidates'"))
      return null;
    const row = this.db.get<{ candidate_id: string }>(
      "SELECT candidate_id FROM research_material_candidates WHERE project_id=? AND request_id=?",
      this.projectId,
      requestId,
    );
    // Forgotten, corrupt, or unavailable candidates must never become cache misses.
    return row ? this.candidate(row.candidate_id) : null;
  }
  intakeIntentCreatedAt(requestId: string): string | undefined {
    kernelText(requestId, 160);
    const path = safeChild(this.directory("publications"), kernelHash({ projectId: this.projectId, requestId }) + ".json");
    if (!existsSync(path)) return undefined;
    const intent = kernelRecord(JSON.parse(readFileSync(path, "utf8")) as unknown, ["inputHash", "candidate"]);
    const candidate = parseCandidate(intent.candidate);
    if (candidate.projectId !== this.projectId) throw new KernelFault("corrupt_state");
    kernelTime(candidate.createdAt);
    return candidate.createdAt;
  }
  candidate(id: string, requirePending = false): MaterialCandidate {
    const scope = verificationScopes.get(this.db);
    if (scope?.projectId === this.projectId)
      return this.candidateWithSources(id, requirePending, new Set(), scope.candidates, new Set());
    return this.candidateWithSources(id, requirePending, new Set(), new Map(), new Set());
  }
  candidates(ids: readonly string[]): MaterialCandidate[] {
    const scope = verificationScopes.get(this.db),
      checked = scope?.projectId === this.projectId ? scope.candidates : new Map<string, MaterialCandidate>();
    return ids.map(id => this.candidateWithSources(id, false, new Set(), checked, new Set()));
  }
  private candidateWithSources(id: string, requirePending: boolean, visiting: Set<string>, checked: Map<string, MaterialCandidate>, accounted: Set<string>): MaterialCandidate {
    if (visiting.has(id))
      throw new KernelFault("corrupt_state");
    const cached = checked.get(id);
    if (cached && !requirePending) {
      if (visiting.size >= 32 || (!accounted.has(id) && accounted.size >= 4096)) throw new KernelFault("corrupt_state");
      if (accounted.has(id)) return cached;
      visiting.add(id);
      accounted.add(id);
      try {
        for (const sourceId of cached.material.derivedFromCandidateIds ?? [])
          this.candidateWithSources(sourceId, false, visiting, checked, accounted);
      } finally { visiting.delete(id); }
      return cached;
    }
    if (visiting.size >= 32 || (!accounted.has(id) && accounted.size >= 4096))
      throw new KernelFault("corrupt_state");
    if (!/^mat_[a-f0-9]{32}$/.test(id)) fault("material_path_invalid");
    const row = this.db.get<{ data: string; status: string; request_id: string }>(
      "SELECT data,status,request_id FROM research_material_candidates WHERE project_id=? AND candidate_id=?",
      this.projectId,
      id,
    );
    if (!row || row.status === "forgotten") fault("material_unavailable");
    if (requirePending && internalRevisionRecord(row.request_id)) throw new KernelFault("authority_required");
    if (requirePending && row.status !== "pending")
      throw new KernelFault("idempotency_conflict");
    const c = parseCandidate(JSON.parse(row.data) as unknown);
    if (c.id !== id || c.projectId !== this.projectId)
      throw new KernelFault("corrupt_state");
    const m = parseManagedMaterial(c.material);
    visiting.add(id);
    accounted.add(id);
    try {
      for (const sourceId of m.derivedFromCandidateIds ?? [])
        this.candidateWithSources(sourceId, false, visiting, checked, accounted);
    } finally { visiting.delete(id); }
    for (const ref of [m.original, m.parsed, m.index])
      this.blob(ref.digest, ref.bytes);
    if (m.tableJoin) {
      for (const origin of [m.tableJoin.observation, m.tableJoin.reference]) {
        const source = checked.get(origin.candidateId)?.material;
        const binding = this.db.get<{ artifact_id: string; revision_id: string }>(
          "SELECT artifact_id,revision_id FROM research_material_candidates WHERE project_id=? AND candidate_id=? AND status='adopted'",
          this.projectId, origin.candidateId,
        );
        if (!source || binding?.artifact_id !== origin.artifactId || binding.revision_id !== origin.revisionId ||
            source.original.digest !== origin.originalDigest || source.parsed.digest !== origin.parsedDigest ||
            source.index.digest !== origin.indexDigest || source.parser !== origin.parser ||
            source.privacyVersion !== origin.privacyVersion)
          throw new KernelFault("corrupt_state");
      }
    }
    if(m.textRevision){
      const draft=checked.get(m.textRevision.draftCandidateId)??fault("material_unavailable");
      const text=this.blob(draft.material.parsed.digest,draft.material.parsed.bytes).toString("utf8");
      const binding=JSON.parse(text) as {projectId:string;artifactId:string;revisionId:string};
      if(binding.projectId!==this.projectId||binding.artifactId!==m.textRevision.artifactId||binding.revisionId!==m.textRevision.baseRevisionId||kernelHash({draftDigest:digestBytes(Buffer.from(text)),outputDigest:m.original.digest})!==m.textRevision.previewHash)throw new KernelFault("corrupt_state");
    }
    checked.set(id, c);
    return c;
  }
  adopt(id: string, artifactId: string, revisionId: string) {
    this.candidate(id, true);
    const result = this.db.run(
      "UPDATE research_material_candidates SET status='adopted',artifact_id=?,revision_id=? WHERE project_id=? AND candidate_id=? AND status='pending'",
      artifactId,
      revisionId,
      this.projectId,
      id,
    );
    if (Number(result.changes) !== 1)
      throw new KernelFault("idempotency_conflict");
  }
  /** Only records in the reserved, content-checked metadata-selection namespace are internal. */
  isBibliographySelectionRecord(id: string): boolean {
    const row = this.db.get<{ request_id: string; data: string }>(
      "SELECT request_id,data FROM research_material_candidates WHERE project_id=? AND candidate_id=?", this.projectId, id,
    );
    if (!row) return false;
    const match = /^metadata-selection:(request|provenance):([a-f0-9]{64})$/u.exec(row.request_id);
    if (!match) return false;
    const candidate = parseCandidate(JSON.parse(row.data) as unknown), material = candidate.material;
    if (candidate.id !== id || candidate.projectId !== this.projectId || material.mode !== "text" ||
        material.name !== (match[1] === "request" ? "文献查询选择请求.json" : "文献元数据转换记录.json")) throw new KernelFault("corrupt_state");
    const original = this.blob(material.original.digest, material.original.bytes).toString("utf8"),
      parsed = this.blob(material.parsed.digest, material.parsed.bytes).toString("utf8");
    if (original !== parsed) throw new KernelFault("corrupt_state");
    const record = JSON.parse(parsed) as unknown;
    if (match[1] === "request") {
      const value = kernelRecord(record, ["schemaVersion", "kind", "stableKey"]);
      if (value.schemaVersion !== "1.0.0" || value.kind !== "crossref_selection_request" ||
          typeof value.stableKey !== "string" || !/^[a-f0-9]{64}$/u.test(value.stableKey)) throw new KernelFault("corrupt_state");
    } else {
      const value = kernelRecord(record, ["schemaVersion", "kind", "source", "sourceIdentity", "previousIdentity", "result", "selected", "previewHash"]);
      if (value.schemaVersion !== "1.0.0" || value.kind !== "crossref_bibliography_selection" || kernelHash(value) !== match[2]) throw new KernelFault("corrupt_state");
    }
    return true;
  }
  list() {
    return withMaterialVerificationMemo(this.db, this.projectId, "material-list", () => this.listForVerification());
  }
  registeredArtifacts(): ResearchArtifact[] {
    return withMaterialVerificationMemo(this.db, this.projectId, "registered-materials", () => this.db
      .all<{ data: string }>(
        "SELECT data FROM research_artifacts WHERE project_id=? ORDER BY created_at,artifact_id",
        this.projectId,
      )
      .map((row) => {
        const result = parseResearchArtifact(JSON.parse(row.data));
        if (!result.ok || result.value.projectId !== this.projectId) throw new KernelFault("corrupt_state");
        return result.value;
      }));
  }
  private listForVerification() {
    const artifacts = this.registeredArtifacts();
    const exists = this.db.get(
      "SELECT name FROM sqlite_schema WHERE name='research_material_candidates'",
    );
    const candidates: MaterialCandidate[] = [], unavailableCandidates: { id: string; kind: "candidate" | "metadata_support"; reason: string }[] = [];
    const rows = exists ? this.db.all<{ candidate_id: string; request_id: string }>(
      "SELECT candidate_id,request_id FROM research_material_candidates WHERE project_id=? AND status='pending' ORDER BY rowid", this.projectId,
    ) : [];
    for (const row of rows) {
      if (internalRevisionRecord(row.request_id)) continue;
      const internalIdentity = /^metadata-selection:(?:request|provenance):[a-f0-9]{64}$/u.test(row.request_id);
      let internal = false;
      try {
        internal = internalIdentity && this.isBibliographySelectionRecord(row.candidate_id);
        const candidate = this.candidate(row.candidate_id);
        if (!internal) candidates.push(candidate);
      } catch (error) {
        // Isolate only the failed pending candidate. Canonical artifact decoding
        // above still fails closed; unavailable evidence is never made adoptable.
        const reason = error instanceof MaterialFault ? (error.reasons[0] ?? "material_unavailable") :
          error instanceof KernelFault ? error.code : "corrupt_state";
        unavailableCandidates.push({ id: row.candidate_id, kind: internal ? "metadata_support" : "candidate", reason });
      }
    }
    return { artifacts, candidates, unavailableCandidates };
  }
  registeredArtifact(artifactId: string): ResearchArtifact {
    return withMaterialVerificationMemo(this.db, this.projectId, "registered-material:" + artifactId, () => this.readArtifact(artifactId));
  }
  private readArtifact(artifactId: string): ResearchArtifact {
    const row = this.db.get<{ data: string }>(
      "SELECT data FROM research_artifacts WHERE project_id=? AND artifact_id=?",
      this.projectId,
      artifactId,
    );
    if (!row) return fault("material_unavailable");
    const parsed = parseResearchArtifact(JSON.parse(row.data));
    if (!parsed.ok || parsed.value.id !== artifactId || parsed.value.projectId !== this.projectId)
      throw new KernelFault("corrupt_state");
    if (parsed.value.tombstone) return fault("material_unavailable");
    return parsed.value;
  }
  read(input: unknown) {
    const v = kernelRecord(input, [
      "artifactId",
      "revisionId",
      "candidateId",
      "fragmentId",
    ]);
    let m: ManagedMaterial,
      newerRevisionId: string | null = null;
    if (v.candidateId !== undefined) {
      if (v.artifactId !== undefined || v.revisionId !== undefined)
        throw new KernelFault("invalid_record");
      kernelText(v.candidateId, 80);
      m = this.candidate(v.candidateId).material;
    } else {
      kernelText(v.artifactId, 160);
      kernelText(v.revisionId, 160);
      // Resolve this registered artifact and validate its complete candidate
      // ancestry below. Listing every pending draft on each source read makes
      // chained matrix/manuscript reads depend on unrelated pending products.
      const artifact = this.registeredArtifact(v.artifactId);
      const revision = artifact.revisions.find((r) => r.id === v.revisionId);
      if (!revision?.managedMaterial) return fault("material_unavailable");
      m = revision.managedMaterial;
      const candidate = this.candidate(m.candidateId).material;
      if (m.tableJoin || candidate.tableJoin) {
        if (!m.tableJoin || !candidate.tableJoin ||
            kernelHash(m) !== kernelHash(candidate) ||
            JSON.stringify(m.tableJoin.rule) !== JSON.stringify(candidate.tableJoin.rule))
          throw new KernelFault("corrupt_state");
      }
      if (artifact.activeRevisionId !== revision.id)
        newerRevisionId = artifact.activeRevisionId ?? null;
    }
    const text = this.blob(m.parsed.digest, m.parsed.bytes).toString("utf8");
    const fragments = JSON.parse(
      this.blob(m.index.digest, m.index.bytes).toString("utf8"),
    ) as MaterialFragment[];
    if (!Array.isArray(fragments) || fragments.length > 20000)
      throw new KernelFault("corrupt_state");
    for (const f of fragments) {
      kernelRecord(f, ["id", "locator"]);
      kernelText(f.id, 80);
      const locator = parseMaterialLocator(f.locator);
      if (locator.end > text.length) throw new KernelFault("corrupt_state");
    }
    const fragment =
      v.fragmentId === undefined
        ? undefined
        : fragments.find((f) => f.id === v.fragmentId);
    if (v.fragmentId !== undefined && !fragment)
      fault("material_locator_invalid");
    return {
      material: m,
      text: fragment
        ? text.slice(fragment.locator.start, fragment.locator.end)
        : text,
      fragments,
      newerRevisionId,
      ...(fragment &&
      v.artifactId &&
      ["parsed", "partial"].includes(m.availability)
        ? {
            sourceRef: {
              schemaVersion: "1.0.0" as const,
              projectId: this.projectId,
              artifactId: v.artifactId,
              revisionId: v.revisionId,
              digest: m.parsed.digest,
              originalDigest: m.original.digest,
              fragmentId: fragment.id,
              locator: fragment.locator,
              availability: m.availability as "parsed" | "partial",
              permissionVersion: m.privacyVersion,
            },
          }
        : {}),
    };
  }
  export(input: unknown) {
    const v = kernelRecord(input, ["artifactId", "revisionId", "candidateId", "part"]);
    if (!["original", "parsed", "index"].includes(String(v.part)))
      throw new KernelFault("invalid_record");
    const source = this.read(v.candidateId !== undefined
      ? { candidateId: v.candidateId, ...(v.artifactId !== undefined ? { artifactId: v.artifactId } : {}), ...(v.revisionId !== undefined ? { revisionId: v.revisionId } : {}) }
      : { artifactId: v.artifactId, revisionId: v.revisionId });
    const part = v.part as "original" | "parsed" | "index",
      ref = source.material[part];
    return {
      name:
        part === "original"
          ? source.material.name
          : source.material.name +
            (part === "parsed" ? ".parsed.txt" : ".sources.json"),
      digest: ref.digest,
      bytes: this.blob(ref.digest, ref.bytes),
    };
  }
}
