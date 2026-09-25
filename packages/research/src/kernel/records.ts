import { createHash } from "node:crypto";
import { BRIEF_SECTIONS } from "../brief/brief-sections.js";
import {parseReviewIntake,type ReviewIntake} from "./review-intake.js";
import {
  parseResearchIdFor,
  type ResearchIdPrefix,
} from "../identity/research-id.js";

export type KernelFaultCode =
  | "invalid_record"
  | "corrupt_state"
  | "future_schema"
  | "stale_revision"
  | "stale_object"
  | "idempotency_conflict"
  | "authority_required"
  | "legacy_readonly"
  | "illegal_transition"
  | "relation_mismatch"
  | "storage_unavailable"
  | "commit_uncertain"
  | "already_resolved";
export class KernelFault extends Error {
  constructor(
    readonly code: KernelFaultCode,
    readonly changedObjects: readonly KernelObjectRef[] = [],
  ) {
    super(code);
    this.name = "KernelFault";
  }
}
export type KernelResult<T> =
  | { readonly ok: true; readonly value: T }
  | {
      readonly ok: false;
      readonly error: {
        readonly code: KernelFaultCode;
        readonly changedObjects: readonly KernelObjectRef[];
      };
    };
export type KernelJson =
  | null
  | boolean
  | number
  | string
  | readonly KernelJson[]
  | { readonly [key: string]: KernelJson };
interface NormalizedKernelJson {
  value: KernelJson;
  height: number;
  weight: number;
}
// Only JSON-cloned objects deeply frozen by this module qualify. A caller's
// Object.freeze, getter or Proxy is not proof of immutable JSON ownership.
const ownedFrozenJson = new WeakSet<object>();
const ownedFrozenRoots = new WeakSet<object>();
let normalizedJson = new WeakMap<object, NormalizedKernelJson>();
let normalizedWeight = 0;
let normalizedCount = 0;
export function clearKernelSerializationCache(): void {
  normalizedJson = new WeakMap();
  normalizedWeight = 0;
  normalizedCount = 0;
}
export function kernelCanonicalJson(value: unknown): string {
  const seen = new Set<object>();
  function normalize(input: unknown, depth: number): NormalizedKernelJson {
    if (depth > 64) throw new KernelFault("invalid_record");
    if (input === null || typeof input === "boolean")
      return { value: input, height: 0, weight: 16 };
    if (typeof input === "string")
      return { value: input.normalize("NFC"), height: 0, weight: input.length * 2 + 16 };
    if (
      typeof input === "number" &&
      Number.isFinite(input) &&
      (!Number.isInteger(input) || Number.isSafeInteger(input))
    )
      return { value: input, height: 0, weight: 16 };
    if (typeof input !== "object" || seen.has(input))
      throw new KernelFault("invalid_record");
    const cached = normalizedJson.get(input);
    if (cached) {
      if (depth + cached.height > 64) throw new KernelFault("invalid_record");
      return cached;
    }
    seen.add(input);
    let result: KernelJson;
    let height = 0;
    let weight = 64;
    const child = (value: unknown): KernelJson => {
      const normalized = normalize(value, depth + 1);
      height = Math.max(height, normalized.height + 1);
      weight += normalized.weight + 16;
      return normalized.value;
    };
    if (Array.isArray(input)) {
      if (input.length > 100_000) throw new KernelFault("invalid_record");
      result = input.map(child);
    } else {
      if (
        Object.getPrototypeOf(input) !== Object.prototype &&
        Object.getPrototypeOf(input) !== null
      )
        throw new KernelFault("invalid_record");
      const out: Record<string, KernelJson> = Object.create(null) as Record<
        string,
        KernelJson
      >;
      for (const key of Object.keys(input).sort()) {
        if (
          ["__proto__", "prototype", "constructor"].includes(key) ||
          key !== key.normalize("NFC")
        )
          throw new KernelFault("invalid_record");
        weight += key.length * 2 + 16;
        out[key] = child((input as Record<string, unknown>)[key]);
      }
      result = out;
    }
    seen.delete(input);
    const normalized = { value: result, height, weight };
    if (ownedFrozenRoots.has(input) && weight <= 16 * 1024 * 1024) {
      // Conservative accounting counts shared subtrees again. A full reset is
      // bounded and needs no strong references to research objects or identities.
      if (normalizedCount >= 4096 || normalizedWeight + weight > 16 * 1024 * 1024)
        clearKernelSerializationCache();
      normalizedJson.set(input, normalized);
      normalizedWeight += weight;
      normalizedCount++;
    }
    return normalized;
  }
  const encoded = JSON.stringify(normalize(value, 0).value);
  if (Buffer.byteLength(encoded) > 8_388_608)
    throw new KernelFault("invalid_record");
  return encoded;
}
export function kernelHash(value: unknown): string {
  return createHash("sha256")
    .update(kernelCanonicalJson(value), "utf8")
    .digest("hex");
}
export function kernelBytesHash(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}
export function freezeKernel<T>(value: T): T {
  if (value !== null && typeof value === "object" && ownedFrozenJson.has(value))
    return value;
  kernelCanonicalJson(value);
  const cloned = JSON.parse(JSON.stringify(value)) as T;
  function freeze(x: unknown) {
    if (typeof x === "object" && x !== null) {
      Object.values(x).forEach(freeze);
      Object.freeze(x);
      ownedFrozenJson.add(x);
    }
  }
  freeze(cloned);
  if (cloned !== null && typeof cloned === "object") ownedFrozenRoots.add(cloned);
  // A getter may change between validation and JSON cloning. The private clone
  // must itself pass before it can escape with the trusted immutable marker.
  kernelCanonicalJson(cloned);
  return cloned;
}
export function kernelRecord(
  value: unknown,
  keys: readonly string[],
): Record<string, unknown> {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !keys.includes(key))
  )
    throw new KernelFault("invalid_record");
  return value as Record<string, unknown>;
}
export function kernelText(
  value: unknown,
  max = 4096,
  empty = false,
): asserts value is string {
  if (
    typeof value !== "string" ||
    (!empty && !value.trim()) ||
    Buffer.byteLength(value) > max ||
    value.includes("\u0000")
  )
    throw new KernelFault("invalid_record");
}
export function kernelInteger(
  value: unknown,
  minimum = 1,
): asserts value is number {
  if (!Number.isSafeInteger(value) || Number(value) < minimum)
    throw new KernelFault("invalid_record");
}
export function kernelSha(value: unknown): asserts value is string {
  if (typeof value !== "string" || !/^[0-9a-f]{64}$/.test(value))
    throw new KernelFault("invalid_record");
}
export function kernelId(
  value: unknown,
  prefix: ResearchIdPrefix,
): asserts value is string {
  if (!parseResearchIdFor(value, prefix).ok)
    throw new KernelFault("invalid_record");
}
export function kernelTime(value: unknown): asserts value is string {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value) ||
    !Number.isFinite(Date.parse(value))
  )
    throw new KernelFault("invalid_record");
}
function schema(value: unknown, expected = "2.0.0") {
  if (value !== expected)
    throw new KernelFault(
      typeof value === "string" && value > expected
        ? "future_schema"
        : "invalid_record",
    );
}
function list(value: unknown, max = 1000): asserts value is unknown[] {
  if (!Array.isArray(value) || value.length > max)
    throw new KernelFault("invalid_record");
}
function texts(value: unknown, max = 64) {
  list(value, max);
  value.forEach((x) => {
    kernelText(x);
  });
}

export const KERNEL_EFFECT_KINDS = [
  "record_only",
  "create_decision",
  "add_evidence",
  "create_or_resolve_issue",
  "patch_brief",
  "formal_direction_change",
  "register_material",
  "append_revision",
] as const;
export type KernelEffectKind = (typeof KERNEL_EFFECT_KINDS)[number];
export const KERNEL_CANONICAL_CHANGES = [
  ...KERNEL_EFFECT_KINDS,
  "record_only_outcome",
  "memory_governance_change",
  "privacy_redaction",
  "episode_change",
  "compensation",
] as const;
export type KernelCanonicalChange = (typeof KERNEL_CANONICAL_CHANGES)[number];
export const KERNEL_REVIEW_STATES = [
  "draft",
  "manifest_prepared",
  "manifest_confirmed",
  "provider_attempt_prepared",
  "provider_attempt_running",
  "provider_attempt_uncertain",
  "provider_attempt_failed",
  "assessment_recorded",
  "stale",
  "disposed",
  "committed",
  "cancelled",
] as const;
export type KernelReviewStatus = (typeof KERNEL_REVIEW_STATES)[number];
export const KERNEL_TERMINAL_STATES: readonly KernelReviewStatus[] = [
  "disposed",
  "committed",
  "cancelled",
];
export interface KernelObjectRef {
  readonly kind: string;
  readonly id: string;
  readonly version: number;
}
export function parseKernelObjectRef(value: unknown): KernelObjectRef {
  const v = kernelRecord(value, ["kind", "id", "version"]);
  kernelText(v.kind, 80);
  kernelText(v.id, 160);
  kernelInteger(v.version, 0);
  const prefixes: Readonly<Record<string, ResearchIdPrefix>> = {
    project: "rprj_",
    artifact: "rart_",
    revision: "rrev_",
    brief: "rbrf_",
    brief_version: "rbrf_",
    decision: "rdec_",
    issue: "riss_",
    episode: "repi_",
    snapshot: "rsnp_",
    claim: "rclm_",
    evidence: "revd_",
    mechanism: "rmec_",
    delta: "rdlt_",
    memory: "rmem_",
  };
  if (
    v.kind === "claim_evidence_link" ||
    v.kind === "mechanism_evidence_link"
  ) {
    const parts = v.id.split(":");
    if (parts.length !== 2) throw new KernelFault("invalid_record");
    kernelId(parts[0], v.kind === "claim_evidence_link" ? "rclm_" : "rmec_");
    kernelId(parts[1], "revd_");
  } else {
    const prefix = prefixes[v.kind];
    if (!prefix) throw new KernelFault("invalid_record");
    kernelId(v.id, prefix);
  }
  return freezeKernel(v as unknown as KernelObjectRef);
}
/** Version zero is a creation precondition, never a persisted result. */
function parseSavedObjectRef(value: unknown): KernelObjectRef {
  const ref = parseKernelObjectRef(value);
  kernelInteger(ref.version);
  return ref;
}
export interface KernelEffectDraft {
  readonly effectId: string;
  readonly effectKind: KernelEffectKind;
  readonly previewHash: string;
  readonly baseProjectStateRevision: number;
  readonly objectVersions: readonly KernelObjectRef[];
  /** Absent only in pre-G4 foundation/history records; never executable then. */
  readonly payload?: KernelJson;
  readonly preview?: KernelJson;
  readonly authorityCommandId?: string;
  readonly allocatedIds?: readonly string[];
  readonly preparedAt?: string;
  readonly actorId?: string;
  readonly invalidated?: boolean;
  readonly compensatesReceiptId?: string;
}
export interface KernelReview {
  readonly schemaVersion: "2.0.0";
  readonly id: string;
  readonly projectId: string;
  readonly source: {
    readonly kind: "user" | "host" | "legacy_receipt" | "legacy_workflow" | "review";
    readonly id: string | null;
  };
  readonly intake?:ReviewIntake;
  readonly bodyRedaction?: { readonly redactionId: string; readonly originalRecordHash: string };
  readonly suggestion: string;
  readonly suggestionHash: string;
  readonly requestedTarget: KernelObjectRef | null;
  readonly status: KernelReviewStatus;
  readonly baseProjectStateRevision: number;
  readonly manifestId: string | null;
  readonly attemptIds: readonly string[];
  readonly effectDraft: KernelEffectDraft | null;
  readonly terminalOutcome: {
    readonly receiptId: string | null;
    readonly kind: string;
    readonly resultingObjects: readonly KernelObjectRef[];
  } | null;
  readonly staleReason: string | null;
  readonly version: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}
export function parseKernelReview(value: unknown): KernelReview {
  const v = kernelRecord(value, [
    "schemaVersion",
    "id",
    "projectId",
    "source",
    "intake",
    "bodyRedaction",
    "suggestion",
    "suggestionHash",
    "requestedTarget",
    "status",
    "baseProjectStateRevision",
    "manifestId",
    "attemptIds",
    "effectDraft",
    "terminalOutcome",
    "staleReason",
    "version",
    "createdAt",
    "updatedAt",
  ]);
  schema(v.schemaVersion);
  kernelId(v.id, "rrvw_");
  kernelId(v.projectId, "rprj_");
  kernelText(v.suggestion, 65_536);
  kernelSha(v.suggestionHash);
  if (v.bodyRedaction===undefined&&v.suggestionHash !== kernelBytesHash(v.suggestion.normalize("NFC")))
    throw new KernelFault("invalid_record");
  if(v.bodyRedaction!==undefined){parseBodyRedaction(v.bodyRedaction);if(v.intake!==undefined||v.effectDraft!==null||!["stale","committed","disposed","cancelled"].includes(String(v.status)))throw new KernelFault("invalid_record");}
  const source = kernelRecord(v.source, ["kind", "id"]);
  if(v.intake!==undefined){const intake=parseReviewIntake(v.intake);if(intake.envelope.projectId!==v.projectId||source.kind!=="host")throw new KernelFault("relation_mismatch");}
  if (
    !["user", "host", "legacy_receipt", "legacy_workflow", "review"].includes(String(source.kind))
  )
    throw new KernelFault("invalid_record");
  if (source.id !== null) kernelText(source.id, 160);
  if (!KERNEL_REVIEW_STATES.includes(v.status as KernelReviewStatus))
    throw new KernelFault("invalid_record");
  kernelInteger(v.baseProjectStateRevision);
  kernelInteger(v.version);
  kernelTime(v.createdAt);
  kernelTime(v.updatedAt);
  if (v.updatedAt < v.createdAt) throw new KernelFault("invalid_record");
  if (v.manifestId !== null) kernelId(v.manifestId, "rman_");
  if (v.requestedTarget !== null) parseKernelObjectRef(v.requestedTarget);
  list(v.attemptIds, 128);
  v.attemptIds.forEach((id) => {
    kernelId(id, "rpat_");
  });
  if (new Set(v.attemptIds).size !== v.attemptIds.length)
    throw new KernelFault("invalid_record");
  if (v.effectDraft !== null) {
    const d = kernelRecord(v.effectDraft, [
      "effectId",
      "effectKind",
      "previewHash",
      "baseProjectStateRevision",
      "objectVersions",
      "payload", "preview", "authorityCommandId", "allocatedIds", "preparedAt", "actorId", "invalidated", "compensatesReceiptId",
    ]);
    kernelText(d.effectId, 160);
    kernelSha(d.previewHash);
    kernelInteger(d.baseProjectStateRevision);
    list(d.objectVersions);
    d.objectVersions.forEach(parseKernelObjectRef);
    if (d.invalidated !== undefined && typeof d.invalidated !== "boolean") throw new KernelFault("invalid_record");
    if (d.payload !== undefined || d.preview !== undefined) {
      kernelText(d.authorityCommandId, 160);
      kernelTime(d.preparedAt);
      kernelText(d.actorId, 128);
      list(d.allocatedIds, 128);
      d.allocatedIds.forEach((id) => { kernelText(id, 160); });
      if (!d.payload || typeof d.payload !== "object" || Array.isArray(d.payload)) throw new KernelFault("invalid_record");
      const payload = kernelRecord(d.payload, Object.keys(d.payload));
      if (d.compensatesReceiptId !== undefined) kernelId(d.compensatesReceiptId, "rrcp_");
      const preview = kernelRecord(d.preview, ["objectLabels", "payload", "baseProjectStateRevision", "objects", "unchangedObjects", "compensation", "rollbackMode", "compensatesReceiptId", "affectedReviews", "affectedManifests"]);
      if (preview.objectLabels !== undefined) {
        const labels = kernelRecord(preview.objectLabels, Object.keys(preview.objectLabels as object));
        if (Object.keys(labels).length > 100000) throw new KernelFault("invalid_record");
        for (const [id, text] of Object.entries(labels)) { kernelText(id, 160); kernelText(text, 65536); }
      }
      if (preview.compensatesReceiptId !== (d.compensatesReceiptId ?? undefined)) throw new KernelFault("invalid_record");
      if (payload.kind !== d.effectKind || preview.baseProjectStateRevision !== d.baseProjectStateRevision ||
        kernelHash(preview.payload) !== kernelHash(payload) || kernelHash(preview) !== d.previewHash)
        throw new KernelFault("invalid_record");
    }
    if (
      !KERNEL_EFFECT_KINDS.includes(d.effectKind as KernelEffectKind) ||
      (d.baseProjectStateRevision !== v.baseProjectStateRevision && d.invalidated !== true)
    )
      throw new KernelFault("invalid_record");
  }
  if (v.terminalOutcome !== null) {
    const t = kernelRecord(v.terminalOutcome, [
      "receiptId",
      "kind",
      "resultingObjects",
    ]);
    if (t.receiptId !== null) kernelId(t.receiptId, "rrcp_");
    kernelText(t.kind, 100);
    list(t.resultingObjects);
    t.resultingObjects.forEach(parseSavedObjectRef);
    if (!KERNEL_TERMINAL_STATES.includes(v.status as KernelReviewStatus))
      throw new KernelFault("invalid_record");
  } else if (["disposed", "committed"].includes(String(v.status)))
    throw new KernelFault("invalid_record");
  if (v.staleReason !== null) kernelText(v.staleReason, 1024);
  return freezeKernel(v as unknown as KernelReview);
}

export interface KernelAssessment {
  readonly availability:
    "not_requested" | "unavailable" | "failed" | "received";
  readonly requestBound: boolean;
  readonly schemaValidated: boolean;
  readonly quotesLocated: boolean;
  readonly claimFieldsParsed: boolean;
  readonly semanticCorrectness: "unproven";
  readonly publicSummary: string;
  readonly envelope?: ProviderAssessmentEnvelope;
}
export interface ProviderAssessmentEnvelope {
  readonly schemaVersion: "2.0.0";
  readonly request_binding_valid: boolean;
  readonly response_schema_valid: boolean;
  readonly quoted_span_integrity_valid: boolean;
  readonly provider_assessment_available: boolean;
  readonly assessmentId?: string;
  readonly reviewId?: string;
  readonly manifestId?: string;
  readonly providerIdentity?: NonNullable<KernelManifest["provider"]>;
  readonly receivedAt?: string;
  readonly authorityClass?: "model_proposed_assessment";
  readonly canMutateAuthority?: false;
  readonly assessment?: StructuredProviderAssessment;
}
export interface StructuredProviderAssessment {
  readonly findings: readonly { kind: string; severity: "info" | "warning" | "critical"; publicRationale: string; minimalCorrection: string; unknowns: readonly string[]; sourceSpans: readonly { quote: string }[]; authorityClass: "model_proposed_assessment" }[];
  readonly argumentDelta: { status: "substantive" | "no_substantive_delta" | "unknown"; summary: string; sourceSpans: readonly { quote: string }[] };
}
export function parseStructuredProviderAssessment(input: unknown): StructuredProviderAssessment {
  const v = kernelRecord(input, ["findings", "argumentDelta"]);
  const spans = (input: unknown) => { list(input, 64); for (const item of input) { const s = kernelRecord(item, ["quote"]); kernelText(s.quote, 4096); } };
  list(v.findings, 64);
  for (const item of v.findings) {
    const f = kernelRecord(item, ["kind", "severity", "publicRationale", "minimalCorrection", "unknowns", "sourceSpans", "authorityClass"]);
    kernelText(f.kind, 128); kernelText(f.publicRationale, 8192); kernelText(f.minimalCorrection, 8192);
    if (!["info", "warning", "critical"].includes(String(f.severity)) || f.authorityClass !== "model_proposed_assessment") throw new KernelFault("invalid_record");
    list(f.unknowns, 64); f.unknowns.forEach((x) => { kernelText(x, 4096); }); spans(f.sourceSpans);
  }
  const delta = kernelRecord(v.argumentDelta, ["status", "summary", "sourceSpans"]);
  if (!["substantive", "no_substantive_delta", "unknown"].includes(String(delta.status))) throw new KernelFault("invalid_record");
  kernelText(delta.summary, 8192); spans(delta.sourceSpans);
  return freezeKernel(v as unknown as StructuredProviderAssessment);
}
export function parseKernelAssessment(value: unknown): KernelAssessment {
  const v = kernelRecord(value, [
    "availability",
    "requestBound",
    "schemaValidated",
    "quotesLocated",
    "claimFieldsParsed",
    "semanticCorrectness",
    "publicSummary",
    "envelope",
  ]);
  if (
    !["not_requested", "unavailable", "failed", "received"].includes(
      String(v.availability),
    ) ||
    v.semanticCorrectness !== "unproven"
  )
    throw new KernelFault("invalid_record");
  for (const key of [
    "requestBound",
    "schemaValidated",
    "quotesLocated",
    "claimFieldsParsed",
  ])
    if (
      typeof v[key] !== "boolean" ||
      (v.availability !== "received" && v[key])
    )
      throw new KernelFault("invalid_record");
  kernelText(v.publicSummary, 8192);
  if (v.envelope !== undefined) {
    const e = kernelRecord(v.envelope, ["schemaVersion", "request_binding_valid", "response_schema_valid", "quoted_span_integrity_valid", "provider_assessment_available", "assessmentId", "reviewId", "manifestId", "providerIdentity", "receivedAt", "authorityClass", "canMutateAuthority", "assessment"]);
    if ([e.assessmentId, e.reviewId, e.manifestId, e.providerIdentity, e.receivedAt, e.authorityClass, e.canMutateAuthority].some((x) => x !== undefined)) {
      kernelId(e.assessmentId, "rpat_"); kernelId(e.reviewId, "rrvw_"); kernelId(e.manifestId, "rman_"); kernelTime(e.receivedAt);
      if (e.authorityClass !== "model_proposed_assessment" || e.canMutateAuthority !== false) throw new KernelFault("invalid_record");
      const provider = kernelRecord(e.providerIdentity, ["id", "family", "model", "origin", "locality", "configGeneration", "serializerVersion", "bindingVersion", "endpoint", "credentialBinding", "maxOutputTokens", "timeoutMs"]);
      for (const key of ["id", "family", "model", "origin", "serializerVersion"]) kernelText(provider[key]); kernelInteger(provider.configGeneration); validateProviderBinding(provider);
      if (!["local", "external"].includes(String(provider.locality))) throw new KernelFault("invalid_record");
    }
    if (e.assessment !== undefined) parseStructuredProviderAssessment(e.assessment);
    schema(e.schemaVersion);
    for (const key of ["request_binding_valid", "response_schema_valid", "quoted_span_integrity_valid", "provider_assessment_available"])
      if (typeof e[key] !== "boolean") throw new KernelFault("invalid_record");
    if (e.request_binding_valid !== v.requestBound || e.response_schema_valid !== v.schemaValidated || e.quoted_span_integrity_valid !== v.quotesLocated ||
      (e.provider_assessment_available && (v.availability !== "received" || !v.claimFieldsParsed))) throw new KernelFault("invalid_record");
  }
  return freezeKernel(v as unknown as KernelAssessment);
}
export interface KernelAttempt {
  readonly bodyRedaction?: { readonly redactionId: string; readonly originalRecordHash: string };
  readonly schemaVersion: "2.0.0";
  readonly id: string;
  readonly projectId: string;
  readonly reviewId: string;
  readonly ordinal: number;
  readonly manifestId: string;
  readonly manifestIdentityHash: string;
  readonly status:
    "prepared" | "running" | "completed" | "failed" | "cancelled" | "uncertain";
  readonly assessment: KernelAssessment | null;
  readonly assessmentHash: string | null;
  readonly failureCode: string | null;
  readonly version: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}
export function parseKernelAttempt(value: unknown): KernelAttempt {
  const v = kernelRecord(value, [
    "bodyRedaction",
    "schemaVersion",
    "id",
    "projectId",
    "reviewId",
    "ordinal",
    "manifestId",
    "manifestIdentityHash",
    "status",
    "assessment",
    "assessmentHash",
    "failureCode",
    "version",
    "createdAt",
    "updatedAt",
  ]);
  schema(v.schemaVersion);
  kernelId(v.id, "rpat_");
  kernelId(v.projectId, "rprj_");
  kernelId(v.reviewId, "rrvw_");
  kernelId(v.manifestId, "rman_");
  kernelSha(v.manifestIdentityHash);
  kernelInteger(v.ordinal);
  kernelInteger(v.version);
  kernelTime(v.createdAt);
  kernelTime(v.updatedAt);
  if (
    ![
      "prepared",
      "running",
      "completed",
      "failed",
      "cancelled",
      "uncertain",
    ].includes(String(v.status))
  )
    throw new KernelFault("invalid_record");
  if (v.assessment !== null) {
    const assessment = parseKernelAssessment(v.assessment);
    if (assessment.envelope?.assessmentId !== undefined && (assessment.envelope.assessmentId !== v.id || assessment.envelope.reviewId !== v.reviewId || assessment.envelope.manifestId !== v.manifestId)) throw new KernelFault("relation_mismatch");
    if (
      (v.bodyRedaction === undefined && kernelHash(v.assessment) !== v.assessmentHash) ||
      v.status !== "completed"
    )
      throw new KernelFault("invalid_record");
  } else if (v.assessmentHash !== null || v.status === "completed")
    throw new KernelFault("invalid_record");
  if (
    v.failureCode !== null &&
    (typeof v.failureCode !== "string" ||
      !/^[a-z][a-z0-9_]{0,79}$/.test(v.failureCode))
  )
    throw new KernelFault("invalid_record");
  if (v.bodyRedaction !== undefined) {
    parseBodyRedaction(v.bodyRedaction);
    if (v.assessment !== null && (v.assessment as KernelAssessment).publicSummary !== "Local assessment body removed by user Forget." || (v.assessment as KernelAssessment | null)?.envelope?.assessment !== undefined) throw new KernelFault("invalid_record");
  }
  return freezeKernel(v as unknown as KernelAttempt);
}
function parseBodyRedaction(input: unknown): void {
  const r = kernelRecord(input, ["redactionId", "originalRecordHash"]);
  kernelId(r.redactionId, "rapc_"); kernelSha(r.originalRecordHash);
}
export interface KernelCoverageScope {
  readonly effectKind: KernelEffectKind | null;
  readonly targetKinds: readonly string[];
}
export function parseKernelCoverageScope(value: unknown): KernelCoverageScope {
  const scope = kernelRecord(value, ["effectKind", "targetKinds"]);
  if (scope.effectKind !== null && (typeof scope.effectKind !== "string" || !["record_only", "create_decision", "add_evidence", "create_or_resolve_issue", "patch_brief", "formal_direction_change"].includes(scope.effectKind))) throw new KernelFault("invalid_record");
  list(scope.targetKinds, 5);
  if (scope.targetKinds.some(kind => typeof kind !== "string" || !["artifact", "decision", "evidence", "issue", "brief"].includes(kind)) || new Set(scope.targetKinds).size !== scope.targetKinds.length) throw new KernelFault("invalid_record");
  return freezeKernel(scope as unknown as KernelCoverageScope);
}
/** Optional only for immutable historical manifests. New adapters emit v2. */
function validateProviderBinding(p: Record<string, unknown>): void {
  if (p.bindingVersion === undefined) {
    if ([p.endpoint, p.credentialBinding, p.maxOutputTokens, p.timeoutMs].some(x => x !== undefined)) throw new KernelFault("invalid_record");
    return;
  }
  if (p.bindingVersion !== "2.0.0") throw new KernelFault("invalid_record");
  kernelText(p.endpoint, 2048); kernelText(p.credentialBinding, 64);
  kernelInteger(p.maxOutputTokens); kernelInteger(p.timeoutMs);
  if (p.maxOutputTokens > 16384 || p.timeoutMs < 100 || p.timeoutMs > 120000 || !/^(?:none|[a-f0-9]{32})$/.test(p.credentialBinding)) throw new KernelFault("invalid_record");
  let endpoint: URL; try { endpoint = new URL(p.endpoint); } catch { throw new KernelFault("invalid_record"); }
  if (endpoint.origin !== p.origin || endpoint.username || endpoint.password || endpoint.search || endpoint.hash || !endpoint.pathname.endsWith("/chat/completions")) throw new KernelFault("invalid_record");
}
export interface KernelManifest {
  readonly bodyRedaction?: { readonly redactionId: string; readonly originalRecordHash: string };
  readonly schemaVersion: "2.0.0";
  readonly id: string;
  readonly projectId: string;
  readonly reviewId: string;
  readonly baseProjectStateRevision: number;
  readonly contextProjectionPolicyVersion: string;
  readonly contextProjectionSchemaVersion: string;
  readonly contextProjectionHash: string;
  readonly provider: {
    readonly id: string;
    readonly model: string;
    readonly family: string;
    readonly locality: "local" | "external";
    readonly origin: string;
    readonly configGeneration: number;
    readonly serializerVersion: string;
    readonly bindingVersion?: "2.0.0";
    readonly endpoint?: string;
    readonly credentialBinding?: string;
    readonly maxOutputTokens?: number;
    readonly timeoutMs?: number;
  } | null;
  readonly exactRequestBody: string | null;
  readonly exactRequestHash: string | null;
  readonly exactRequestBytes: number;
  readonly contextSelection: {
    readonly coverageScope?: KernelCoverageScope;
    readonly briefCoverage?: readonly {
      readonly section: string;
      readonly status: "sufficient" | "limited" | "not_applicable";
      readonly reason: string;
      readonly requiredForEffectKinds: readonly KernelEffectKind[];
      readonly canSkip: true;
      readonly authorityBlocked: false;
    }[];
    readonly evidenceIds: readonly string[];
    /** null applies the policy's open-Issue selection; [] selects none. */
    readonly issueIds: readonly string[] | null;
  };
  readonly selectedMemory: readonly (KernelObjectRef & {
    readonly contentHash: string;
  })[];
  readonly excludedFields: readonly string[];
  readonly limitations: readonly string[];
  readonly identityHash: string;
  readonly status: "prepared" | "confirmed" | "sent" | "stale" | "cancelled";
  readonly version: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}
export function manifestIdentity(
  value: Omit<KernelManifest, "identityHash"> | KernelManifest,
): string {
  return kernelHash(
    Object.fromEntries(
      Object.entries(value).filter(
        ([key]) =>
          ![
            "status",
            "version",
            "createdAt",
            "updatedAt",
            "identityHash",
          ].includes(key),
      ),
    ),
  );
}
export function parseKernelManifest(value: unknown): KernelManifest {
  const v = kernelRecord(value, [
    "bodyRedaction",
    "schemaVersion",
    "id",
    "projectId",
    "reviewId",
    "baseProjectStateRevision",
    "contextProjectionPolicyVersion",
    "contextProjectionSchemaVersion",
    "contextProjectionHash",
    "provider",
    "exactRequestBody",
    "exactRequestHash",
    "exactRequestBytes",
    "contextSelection",
    "selectedMemory",
    "excludedFields",
    "limitations",
    "identityHash",
    "status",
    "version",
    "createdAt",
    "updatedAt",
  ]);
  schema(v.schemaVersion);
  kernelId(v.id, "rman_");
  kernelId(v.projectId, "rprj_");
  kernelId(v.reviewId, "rrvw_");
  kernelInteger(v.baseProjectStateRevision);
  kernelSha(v.contextProjectionHash);
  kernelText(v.contextProjectionPolicyVersion, 32);
  kernelText(v.contextProjectionSchemaVersion, 32);
  kernelInteger(v.version);
  kernelTime(v.createdAt);
  kernelTime(v.updatedAt);
  if (v.provider === null) {
    if (
      v.exactRequestBody !== null ||
      v.exactRequestHash !== null ||
      v.exactRequestBytes !== 0
    )
      throw new KernelFault("invalid_record");
  } else {
    const p = kernelRecord(v.provider, [
      "id",
      "model",
      "family",
      "locality",
      "origin",
      "configGeneration",
      "serializerVersion",
      "bindingVersion", "endpoint", "credentialBinding", "maxOutputTokens", "timeoutMs",
    ]);
    kernelText(p.id, 128);
    kernelText(p.model, 256);
    kernelText(p.family, 128);
    if (!["local", "external"].includes(String(p.locality)))
      throw new KernelFault("invalid_record");
    kernelInteger(p.configGeneration);
    kernelText(p.serializerVersion, 32);
    kernelText(p.origin, 2048);
    validateProviderBinding(p);
    let u: URL;
    try {
      u = new URL(p.origin);
    } catch {
      throw new KernelFault("invalid_record");
    }
    if (
      !["https:", "http:"].includes(u.protocol) ||
      u.origin !== p.origin ||
      u.username ||
      u.password
    )
      throw new KernelFault("invalid_record");
    if (v.bodyRedaction === undefined) kernelText(v.exactRequestBody, 2_097_152);
    kernelInteger(v.exactRequestBytes);
    if (
      v.bodyRedaction === undefined && (kernelBytesHash(v.exactRequestBody as string) !== v.exactRequestHash ||
      Buffer.byteLength(v.exactRequestBody as string) !== v.exactRequestBytes)
    )
      throw new KernelFault("invalid_record");
  }
  const selection = kernelRecord(v.contextSelection, [
    "briefCoverage",
    "coverageScope",
    "evidenceIds",
    "issueIds",
  ]);
  if (selection.coverageScope !== undefined) parseKernelCoverageScope(selection.coverageScope);
  if(v.contextProjectionPolicyVersion === "1.1.0" && selection.briefCoverage === undefined) throw new KernelFault("invalid_record");
  if (selection.briefCoverage !== undefined) {
    list(selection.briefCoverage, 13);
    if(selection.briefCoverage.length!==BRIEF_SECTIONS.length) throw new KernelFault("invalid_record");
    const sections = new Set<string>();
    for (const raw of selection.briefCoverage) {
      const row = kernelRecord(raw, ["section", "status", "reason", "requiredForEffectKinds", "canSkip", "authorityBlocked"]);
      kernelText(row.section, 80); kernelText(row.reason, 160);
      if(!(BRIEF_SECTIONS as readonly string[]).includes(row.section)) throw new KernelFault("invalid_record");
      if (sections.has(row.section) || !["sufficient", "limited", "not_applicable"].includes(row.status as string) || row.canSkip !== true || row.authorityBlocked !== false) throw new KernelFault("invalid_record");
      sections.add(row.section);
      list(row.requiredForEffectKinds, 6);
      for (const effectKind of row.requiredForEffectKinds) parseKernelCoverageScope({effectKind, targetKinds:[]});
    }
  }
  for (const [key, prefix] of [
    ["evidenceIds", "revd_"],
    ["issueIds", "riss_"],
  ] as const) {
    const selected = selection[key];
    if (key === "issueIds" && selected === null) continue;
    list(selected, 1000);
    selected.forEach((id) => {
      kernelId(id, prefix);
    });
    if (new Set(selected).size !== selected.length)
      throw new KernelFault("invalid_record");
  }
  list(v.selectedMemory, 64);
  const ids = new Set();
  for (const item of v.selectedMemory) {
    const m = kernelRecord(item, ["kind", "id", "version", "contentHash"]);
    kernelId(m.id, "rmem_");
    kernelInteger(m.version);
    kernelSha(m.contentHash);
    if (m.kind !== "memory" || ids.has(m.id))
      throw new KernelFault("invalid_record");
    ids.add(m.id);
  }
  texts(v.excludedFields);
  texts(v.limitations);
  if (
    !["prepared", "confirmed", "sent", "stale", "cancelled"].includes(
      String(v.status),
    ) ||
    (v.bodyRedaction === undefined && manifestIdentity(v as unknown as KernelManifest) !== v.identityHash)
  )
    throw new KernelFault("invalid_record");
  if (v.bodyRedaction !== undefined) {
    parseBodyRedaction(v.bodyRedaction);
    kernelSha(v.identityHash);
    if (v.exactRequestBody !== null) throw new KernelFault("invalid_record");
    if (v.provider !== null) kernelSha(v.exactRequestHash);
  }
  return freezeKernel(v as unknown as KernelManifest);
}
export interface KernelCorrection {
  readonly schemaVersion: "2.0.0";
  readonly id: string;
  readonly projectId: string;
  readonly reviewId: string;
  readonly attemptId: string;
  readonly originalAssessmentHash: string;
  readonly publicReason: string;
  readonly continuationReviewId?: string;
  readonly requestedCorrection?: "withdraw" | "qualify" | "replace" | "request_more_context";
  readonly findingIndex?: number;
  readonly version: 1;
  readonly createdAt: string;
}
export function parseKernelCorrection(value: unknown): KernelCorrection {
  const v = kernelRecord(value, [
    "schemaVersion",
    "id",
    "projectId",
    "reviewId",
    "attemptId",
    "originalAssessmentHash",
    "publicReason",
    "version",
    "createdAt",
    "continuationReviewId", "requestedCorrection", "findingIndex",
  ]);
  schema(v.schemaVersion);
  kernelId(v.id, "rapc_");
  kernelId(v.projectId, "rprj_");
  kernelId(v.reviewId, "rrvw_");
  kernelId(v.attemptId, "rpat_");
  kernelSha(v.originalAssessmentHash);
  kernelText(v.publicReason, 8192);
  kernelTime(v.createdAt);
  if (v.continuationReviewId !== undefined) {
    kernelId(v.continuationReviewId, "rrvw_");
    if (!["withdraw", "qualify", "replace", "request_more_context"].includes(String(v.requestedCorrection))) throw new KernelFault("invalid_record");
  } else if (v.requestedCorrection !== undefined || v.findingIndex !== undefined) throw new KernelFault("invalid_record");
  if (v.findingIndex !== undefined) kernelInteger(v.findingIndex, 0);
  if (v.version !== 1) throw new KernelFault("invalid_record");
  return freezeKernel(v as unknown as KernelCorrection);
}

export interface KernelHead {
  readonly projectId: string;
  readonly revision: number;
  readonly canonicalHash: string;
  readonly eventId: string;
  readonly updatedAt: string;
}
export interface KernelEvent {
  readonly schemaVersion: "2.0.0";
  readonly id: string;
  readonly projectId: string;
  readonly revision: number;
  readonly transactionId: string;
  readonly effectKind: KernelCanonicalChange | "migration_baseline";
  readonly reviewId: string | null;
  readonly changedObjectRefs: readonly KernelObjectRef[];
  readonly previousCanonicalHash: string;
  readonly nextCanonicalHash: string;
  readonly publicSummary: string;
  readonly createdAt: string;
  readonly compensatesReceiptId: string | null;
}
export interface KernelReceipt {
  readonly schemaVersion: "2.0.0";
  readonly id: string;
  readonly projectId: string;
  readonly reviewId: string | null;
  readonly authorityCommandId: string;
  readonly effectId: string;
  readonly effectKind: KernelCanonicalChange;
  readonly previewHash: string;
  readonly actorId: string;
  readonly publicReason: string;
  readonly beforeProjectStateRevision: number;
  readonly afterProjectStateRevision: number;
  readonly revisionEventId: string;
  readonly resultingObjects: readonly KernelObjectRef[];
  readonly assessmentAvailability: KernelAssessment["availability"];
  readonly manifestId: string | null;
  readonly manifestIdentityHash: string | null;
  readonly assessmentAttemptId: string | null;
  readonly recordOnlyOutcome?: string;
  readonly assessmentFacts?: {
    readonly assessmentRequested: boolean;
    readonly availability: "available" | "not_requested" | "failed" | "timeout" | "invalid_response" | "cancelled" | "uncertain";
    readonly request_binding_valid: boolean;
    readonly response_schema_valid: boolean;
    readonly quoted_span_integrity_valid: boolean;
    readonly provider_assessment_available: boolean;
    readonly networkUsed: boolean;
    readonly exactRequestHash: string | null;
    readonly providerIdentity: KernelManifest["provider"];
  };
  readonly receiptHash: string;
  readonly createdAt: string;
}
export function receiptHash(
  value: Omit<KernelReceipt, "receiptHash"> | KernelReceipt,
): string {
  return kernelHash(
    Object.fromEntries(
      Object.entries(value).filter(([key]) => key !== "receiptHash"),
    ),
  );
}
export function parseKernelReceipt(value: unknown): KernelReceipt {
  const v = kernelRecord(value, [
    "schemaVersion",
    "id",
    "projectId",
    "reviewId",
    "authorityCommandId",
    "effectId",
    "effectKind",
    "previewHash",
    "actorId",
    "publicReason",
    "beforeProjectStateRevision",
    "afterProjectStateRevision",
    "revisionEventId",
    "resultingObjects",
    "assessmentAvailability",
    "manifestId",
    "manifestIdentityHash",
    "assessmentAttemptId",
    "recordOnlyOutcome",
    "assessmentFacts",
    "receiptHash",
    "createdAt",
  ]);
  schema(v.schemaVersion);
  kernelId(v.id, "rrcp_");
  kernelId(v.projectId, "rprj_");
  if (v.reviewId !== null) kernelId(v.reviewId, "rrvw_");
  kernelId(v.revisionEventId, "rpev_");
  kernelText(v.authorityCommandId, 160);
  kernelText(v.effectId, 160);
  kernelSha(v.previewHash);
  kernelText(v.actorId, 128);
  kernelText(v.publicReason);
  kernelInteger(v.beforeProjectStateRevision);
  kernelInteger(v.afterProjectStateRevision);
  kernelTime(v.createdAt);
  list(v.resultingObjects);
  v.resultingObjects.forEach(parseSavedObjectRef);
  if (v.manifestId === null) {
    if (v.manifestIdentityHash !== null)
      throw new KernelFault("invalid_record");
  } else {
    kernelId(v.manifestId, "rman_");
    kernelSha(v.manifestIdentityHash);
  }
  if (v.assessmentAttemptId !== null) kernelId(v.assessmentAttemptId, "rpat_");
  if (v.recordOnlyOutcome !== undefined && (v.effectKind !== "record_only" || typeof v.recordOnlyOutcome !== "string" || !["rejected", "deferred", "reference_only", "assessment_disputed"].includes(v.recordOnlyOutcome))) throw new KernelFault("invalid_record");
  if (v.assessmentFacts !== undefined) {
    const facts = kernelRecord(v.assessmentFacts, ["assessmentRequested", "availability", "request_binding_valid", "response_schema_valid", "quoted_span_integrity_valid", "provider_assessment_available", "networkUsed", "exactRequestHash", "providerIdentity"]);
    for (const key of ["assessmentRequested", "request_binding_valid", "response_schema_valid", "quoted_span_integrity_valid", "provider_assessment_available", "networkUsed"]) if (typeof facts[key] !== "boolean") throw new KernelFault("invalid_record");
    if (!["available", "not_requested", "failed", "timeout", "invalid_response", "cancelled", "uncertain"].includes(String(facts.availability))) throw new KernelFault("invalid_record");
    if (facts.exactRequestHash !== null) kernelSha(facts.exactRequestHash);
    if (facts.providerIdentity !== null) { const provider = kernelRecord(facts.providerIdentity, ["id", "family", "model", "origin", "locality", "configGeneration", "serializerVersion", "bindingVersion", "endpoint", "credentialBinding", "maxOutputTokens", "timeoutMs"]); for (const key of ["id", "family", "model", "origin", "serializerVersion"]) kernelText(provider[key]); kernelInteger(provider.configGeneration); validateProviderBinding(provider); }
  }
  if (
    v.reviewId === null &&
    (v.manifestId !== null || v.assessmentAttemptId !== null)
  )
    throw new KernelFault("invalid_record");
  if (
    v.afterProjectStateRevision !== v.beforeProjectStateRevision + 1 ||
    !KERNEL_CANONICAL_CHANGES.includes(v.effectKind as KernelCanonicalChange) ||
    !["not_requested", "unavailable", "failed", "received"].includes(
      String(v.assessmentAvailability),
    ) ||
    receiptHash(v as unknown as KernelReceipt) !== v.receiptHash
  )
    throw new KernelFault("invalid_record");
  return freezeKernel(v as unknown as KernelReceipt);
}
export function parseKernelEvent(value: unknown): KernelEvent {
  const v = kernelRecord(value, [
    "schemaVersion",
    "id",
    "projectId",
    "revision",
    "transactionId",
    "effectKind",
    "reviewId",
    "changedObjectRefs",
    "previousCanonicalHash",
    "nextCanonicalHash",
    "publicSummary",
    "createdAt",
    "compensatesReceiptId",
  ]);
  schema(v.schemaVersion);
  kernelId(v.id, "rpev_");
  kernelId(v.projectId, "rprj_");
  kernelInteger(v.revision);
  kernelText(v.transactionId, 160);
  kernelSha(v.previousCanonicalHash);
  kernelSha(v.nextCanonicalHash);
  kernelText(v.publicSummary);
  kernelTime(v.createdAt);
  // A baseline binds the complete preserved project; command previews remain
  // bounded separately. The canonical JSON byte cap still limits this event.
  list(
    v.changedObjectRefs,
    v.effectKind === "migration_baseline" ? 100_000 : 1000,
  );
  v.changedObjectRefs.forEach(parseSavedObjectRef);
  if (v.reviewId !== null) kernelId(v.reviewId, "rrvw_");
  if (v.compensatesReceiptId !== null)
    kernelId(v.compensatesReceiptId, "rrcp_");
  if (
    ![...KERNEL_CANONICAL_CHANGES, "migration_baseline"].includes(
      v.effectKind as KernelCanonicalChange,
    )
  )
    throw new KernelFault("invalid_record");
  if ((v.effectKind === "migration_baseline") !== (v.revision === 1))
    throw new KernelFault("invalid_record");
  return freezeKernel(v as unknown as KernelEvent);
}
