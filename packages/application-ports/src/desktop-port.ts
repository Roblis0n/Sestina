import type { KernelCommandName, KernelCommandRequest } from "./index.js";
export interface DesktopReply {
  readonly ok: boolean;
  readonly value?: unknown;
  readonly error?: {
    readonly code: string;
    readonly reasons: readonly string[];
  };
}
export const DESKTOP_METHODS = [
  "status",
  "language",
  "preferences",
  "settingsMigration",
  "integration",
  "pickDirectory",
  "pickMaterial",
  "importManuscriptExternal",
  "revisionArchive",
  "exportMaterial",
  "exportAgentCandidate",
  "exportManuscriptHandoff",
  "prepareManuscriptExport",
  "saveManuscriptExport",
  "releaseManuscriptExport",
  "exportFigureAsset",
  "open",
  "createProject",
  "closeProject",
  "kernelStatus",
  "maintenance",
  "repairBrief",
  "showBackupDirectory",
  "hostExecutionSettings",
  "providerStatus",
  "providerSave",
  "providerDeleteConfig",
  "providerDeleteSecret",
  "about",
  "checkUpdate",
  "update",
  "closeWindow",
] as const;
export type DesktopMethod = (typeof DESKTOP_METHODS)[number];

export type ManuscriptExportFormat = "docx" | "pdf";
export type ManuscriptExportAttachment =
  | { readonly kind: "run_candidate"; readonly runId: string; readonly candidateId: string }
  | { readonly kind: "material"; readonly artifactId: string; readonly revisionId: string }
  | { readonly kind: "bibliography"; readonly artifactId: string; readonly revisionId: string; readonly entryIds: readonly string[]; readonly format: "bibtex" | "ris" | "csl-json" };
export interface TrackedManuscriptSelection {
  readonly baseRevisionId: string;
  readonly author: string;
  readonly includeChanges: boolean;
  readonly includeEvidence: boolean;
}
export interface PrepareManuscriptExportInput {
  readonly projectId: string;
  readonly sessionGeneration: number;
  readonly manuscriptId: string;
  readonly draftId: string;
  readonly artifactId: string;
  readonly revisionId: string;
  readonly projectionHash: string;
  readonly requestId: string;
  readonly attachments: readonly ManuscriptExportAttachment[];
  readonly formats: readonly ManuscriptExportFormat[];
  readonly handoffHash?: string;
  readonly tracked?: TrackedManuscriptSelection;
  readonly revisionDelivery?: {
    readonly tracked?: TrackedManuscriptSelection;
    readonly wordReplies?: {
      readonly mode?: "append" | "selected_manuscript"; readonly author?: string; readonly replyRevisionId?: string;
      readonly sourceCandidateId?: string; readonly indexCandidateId?: string; readonly indexDigest?: string; readonly historyId?: string;
      readonly relocations?: readonly { readonly itemId: string; readonly sourceRevisionId: string; readonly targetRevisionId: string;
        readonly blockId: string; readonly start: number; readonly end: number; readonly quote: string; readonly confirmed: true }[];
    };
    readonly entries: readonly {
      readonly replies: { readonly artifactId: string; readonly revisionId: string; readonly receiptId: string };
      readonly matrix: { readonly artifactId: string; readonly revisionId: string; readonly receiptId: string };
      readonly reportIds: readonly string[];
    }[];
    readonly document: {
      readonly name: string; readonly description: string; readonly title: string; readonly preface: string;
      readonly groupBy: "none" | "round" | "source";
      readonly includeLocation: boolean; readonly includeEvidence: boolean; readonly includeAttachments: boolean;
      readonly docx: boolean; readonly pdf: boolean;
    };
    readonly baseHistoryId?: string;
  } | {
    readonly replies: { readonly artifactId: string; readonly revisionId: string; readonly receiptId: string };
    readonly matrix: { readonly artifactId: string; readonly revisionId: string; readonly receiptId: string };
    readonly reportIds: readonly string[];
    readonly figureGroupObservations?: {
      readonly blockId: string;
      readonly group: { readonly kind: "group"; readonly group: string } | { readonly kind: "missing"; readonly group: null };
    };
  };
}
export interface SaveManuscriptExportInput {
  readonly projectId: string;
  readonly sessionGeneration: number;
  readonly exportId: string;
  readonly previewHash: string;
  readonly format: ManuscriptExportFormat | "annotated_docx" | "zip" | "clean_docx" | "tracked_docx" | "tracked_discussion_docx";
}
export interface ReleaseManuscriptExportInput {
  readonly projectId: string;
  readonly sessionGeneration: number;
  readonly requestId?: string;
  readonly exportId?: string;
}
export interface DesktopUpdateProjection {
  stage:
    | "not_checked"
    | "source_unavailable"
    | "checking"
    | "available"
    | "downloading"
    | "verified"
    | "preparing_install"
    | "installing"
    | "installed"
    | "cancelled"
    | "failed"
    | "interrupted";
  currentVersion: string;
  version?: string;
  received: number;
  size?: number;
  code?: string;
  backupId?: string;
  rollbackAvailable: boolean;
  schema?: number;
  channel?: string;
}
export interface ManagedBackupProjection {
  readonly backupId: string;
  readonly kind: "manual" | "pre_restore" | "pre_upgrade";
  readonly valid: boolean;
  readonly createdAt?: string;
  readonly databaseSchemaVersion?: number;
}
export interface ManagedRecoveryProjection {
  readonly currentState: "healthy" | "recovery_required";
  readonly interruptedRestore?: boolean;
  readonly backups: readonly ManagedBackupProjection[];
  readonly networkUsed: false;
}
export interface ManagedRestoreProjection {
  readonly backupId: string;
  readonly projectId: string;
  readonly createdAt: string;
  readonly databaseSchemaVersion: number;
  readonly databaseSizeBytes: number;
  readonly confirmationNonce: string;
  readonly stateBinding: string;
  readonly expiresAt: string;
}
export interface DesktopBridge {
  readonly methods: Readonly<
    Record<DesktopMethod, (input?: unknown) => Promise<DesktopReply>>
  >;
  readonly commands: Readonly<
    Record<
      KernelCommandName,
      (input: KernelCommandRequest) => Promise<DesktopReply>
    >
  >;
  onCloseRequested(listener: () => void): () => void;
  onSessionClosed(listener: () => void): () => void;
}

/** No credentials or filesystem paths are transported to/from this method. */
export type DesktopHostProduct =
  "codex-cli" | "pi-cli" | "antigravity" | "claude-code-cli" | "grok-build";
export interface DesktopHostNetwork {
  readonly origin: string;
  readonly maxConnections: number;
  readonly maxBytes: number;
  readonly maxDurationMs: number;
}
export interface DesktopHostExecutionStatus {
  readonly product: DesktopHostProduct;
  readonly configured: boolean;
  readonly lifetime: "project_session";
  readonly network: DesktopHostNetwork | null;
  readonly credentialConfigured: boolean;
  readonly credentialVariable: string;
  readonly generation: number | null;
  readonly requestedModel: string | null;
}
export type DesktopHostExecutionRequest = {
  readonly projectId: string;
  readonly sessionGeneration: number;
  readonly product: DesktopHostProduct;
} & (
  | { readonly action: "status" | "clear" }
  | {
      readonly action: "configure";
      readonly network: DesktopHostNetwork | null;
      readonly useCredential: boolean;
      readonly requestedModel: string | null;
    }
);
export function decodeDesktopHostExecutionStatus(
  value: unknown,
): DesktopHostExecutionStatus {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw Error("invalid_payload");
  const v = value as Record<string, unknown>;
  if (
    Object.keys(v).some(
      (k) =>
        ![
          "product",
          "configured",
          "lifetime",
          "network",
          "credentialConfigured",
          "credentialVariable",
          "generation",
          "requestedModel",
        ].includes(k),
    ) ||
    ![
      "codex-cli",
      "pi-cli",
      "antigravity",
      "claude-code-cli",
      "grok-build",
    ].includes(String(v.product)) ||
    typeof v.configured !== "boolean" ||
    typeof v.credentialConfigured !== "boolean" ||
    v.lifetime !== "project_session" ||
    ![
      "OPENAI_API_KEY",
      "ANTHROPIC_API_KEY",
      "GEMINI_API_KEY",
      "XAI_API_KEY",
    ].includes(String(v.credentialVariable)) ||
    (v.generation !== null &&
      (!Number.isSafeInteger(v.generation) || Number(v.generation) < 1))
  )
    throw Error("invalid_payload");
  if (
    v.network === null
      ? v.requestedModel !== null
      : typeof v.requestedModel !== "string" ||
        !/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/.test(v.requestedModel) ||
        /^(?:auto|default|automatic)$/i.test(v.requestedModel)
  )
    throw Error("invalid_payload");
  if (v.network !== null) {
    if (!v.network || typeof v.network !== "object" || Array.isArray(v.network))
      throw Error("invalid_payload");
    const n = v.network as Record<string, unknown>;
    if (
      Object.keys(n).some(
        (k) =>
          !["origin", "maxConnections", "maxBytes", "maxDurationMs"].includes(
            k,
          ),
      ) ||
      typeof n.origin !== "string"
    )
      throw Error("invalid_payload");
    const url = new URL(n.origin);
    if (
      (url.protocol !== "https:" && !(v.product === "pi-cli" && /^http:\/\/127\.0\.0\.1:\d+$/.test(n.origin))) ||
      url.origin !== n.origin ||
      url.username ||
      url.password
    )
      throw Error("invalid_payload");
    for (const [key, max] of [
      ["maxConnections", 8],
      ["maxBytes", 16777216],
      ["maxDurationMs", 300000],
    ] as const)
      if (
        !Number.isSafeInteger(n[key]) ||
        Number(n[key]) < 1 ||
        Number(n[key]) > max
      )
        throw Error("invalid_payload");
  }
  return structuredClone(value) as DesktopHostExecutionStatus;
}
