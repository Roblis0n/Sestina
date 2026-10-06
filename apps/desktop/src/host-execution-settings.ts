import { randomUUID } from "node:crypto";
import {
  kernelHash,
  kernelRecord,
  kernelText,
  type SecretBackend,
} from "@sestina/core";
import {
  validateHostExecutionConfiguration,
  hostAuthenticationRecipe,
  type HostExecutionConfiguration,
  type HostExecutionConfigurationProvider,
  type HostCredentialLease,
  type HostInstallation,
} from "@sestina/application";
import type {
  DesktopHostExecutionStatus,
  DesktopHostProduct,
} from "@sestina/application-ports";
import { withSessionSecrets } from "./session-secrets.js";

type HostIdentity = Parameters<
  HostExecutionConfigurationProvider["acquire"]
>[1];
interface SessionBinding {
  projectId: string | null;
  sessionGeneration: number;
  readOnly?: boolean;
  navigation: number;
}
interface Target {
  installation: HostInstallation;
  hostIdentity: HostIdentity;
}
export interface HostExecutionConfirmation {
  action: "configure" | "clear";
  product: DesktopHostProduct;
  version: string;
  executableDigest: string;
  network: HostExecutionConfiguration["network"];
  credentialVariable: string | null;
  requestedModel: string | null;
}
interface SettingsPorts {
  /** Trusted runtime identity for deterministic configuration tests; not OS isolation proof. */
  runtime?: Pick<NodeJS.Process, "platform" | "arch">;
  session(): SessionBinding;
  target(input: {
    projectId: string;
    sessionGeneration: number;
    product: DesktopHostProduct;
  }): Promise<Target>;
  confirm(
    detail: HostExecutionConfirmation,
    signal: AbortSignal,
  ): Promise<boolean>;
  credential(signal: AbortSignal): Promise<string | undefined>;
  beforeChange(): Promise<void>;
}
const variables: Record<
  DesktopHostProduct,
  NonNullable<HostExecutionConfiguration["authentication"]>["variable"]
> = {
  "codex-cli": "OPENAI_API_KEY",
  "pi-cli": "OPENAI_API_KEY",
  antigravity: "GEMINI_API_KEY",
  "claude-code-cli": "ANTHROPIC_API_KEY",
  "grok-build": "XAI_API_KEY",
};
function credentialVariableFor(
  product: DesktopHostProduct,
  network: HostExecutionConfiguration["network"],
): NonNullable<HostExecutionConfiguration["authentication"]>["variable"] {
  if (product === "pi-cli" && network) {
    const origins: Record<
      string,
      NonNullable<HostExecutionConfiguration["authentication"]>["variable"]
    > = {
      "https://api.openai.com": "OPENAI_API_KEY",
      "https://api.anthropic.com": "ANTHROPIC_API_KEY",
      "https://api.x.ai": "XAI_API_KEY",
      "https://generativelanguage.googleapis.com": "GEMINI_API_KEY",
    };
    return origins[network.origin] ?? variables[product];
  }
  return variables[product];
}
// The existing session-secret wrapper is reused, but no persistent backend can
// ever be selected for this feature. Existing Provider credentials are not read.
const unavailable: SecretBackend = {
  health: () => Promise.resolve({ available: false, backend: "none" }),
  get: () => Promise.reject(Error("native_credential_entry_required")),
  set: () => Promise.reject(Error("native_credential_entry_required")),
  delete: () => Promise.reject(Error("native_credential_entry_required")),
  describe: () => Promise.resolve({ configured: false }),
};
interface Entry {
  installation: HostInstallation;
  hostIdentity: HostIdentity;
  configuration: HostExecutionConfiguration;
  cancellation: AbortController;
  generation: number;
  project: SessionBinding;
}
/** Main-process, project-session settings; never a renderer secret/config store. */
export class DesktopHostExecutionSettings implements HostExecutionConfigurationProvider {
  private readonly entries = new Map<DesktopHostProduct, Entry>();
  private readonly secrets = withSessionSecrets(unavailable);
  private pending: AbortController | undefined;
  private generation = 0;
  private readonly unconfigured = new Map<
    DesktopHostProduct,
    {
      configuration: HostExecutionConfiguration;
      cancellation: AbortController;
      project: SessionBinding;
    }
  >();
  constructor(private readonly ports: SettingsPorts) {
    this.secrets.enable();
  }
  private current(
    projectId: unknown,
    sessionGeneration: unknown,
  ): SessionBinding & { projectId: string } {
    const current = this.ports.session();
    if (
      !current.projectId ||
      current.readOnly ||
      projectId !== current.projectId ||
      sessionGeneration !== current.sessionGeneration
    )
      throw Error("session_changed");
    return { ...current, projectId: current.projectId };
  }
  private assertSession(expected: SessionBinding, signal?: AbortSignal) {
    if (
      signal?.aborted ||
      kernelHash(this.ports.session()) !== kernelHash(expected)
    )
      throw Error("session_changed");
  }
  private product(value: unknown): DesktopHostProduct {
    if (typeof value !== "string" || !Object.hasOwn(variables, value))
      throw Error("host_capability_missing");
    return value as DesktopHostProduct;
  }
  private matching(
    installation: Readonly<HostInstallation>,
  ): Entry | undefined {
    const entry = this.entries.get(installation.product as DesktopHostProduct);
    if (!entry) return undefined;
    this.assertSession(entry.project);
    if (
      kernelHash(installation) !== kernelHash(entry.installation) ||
      entry.cancellation.signal.aborted
    )
      throw Error("configuration_changed");
    return entry;
  }
  private offline(installation: Readonly<HostInstallation>) {
    const product = this.product(installation.product);
    const project = this.ports.session();
    let state = this.unconfigured.get(product);
    if (state && kernelHash(state.project) !== kernelHash(project)) {
      state.cancellation.abort();
      this.unconfigured.delete(product);
      state = undefined;
    }
    if (!state) {
      state = {
        configuration: {
          configurationId: `hcfg_${randomUUID().replaceAll("-", "")}`,
          requestedModel: null,
          network: null,
          authentication: null,
          runtimeReadPaths: [],
        },
        cancellation: new AbortController(),
        project: { ...project },
      };
      this.unconfigured.set(product, state);
    }
    return state;
  }
  describe(
    installation: Readonly<HostInstallation>,
  ): Promise<HostExecutionConfiguration | undefined> {
    const entry = this.matching(installation);
    return Promise.resolve(
      structuredClone(
        entry?.configuration ?? this.offline(installation).configuration,
      ),
    );
  }
  assertCurrent(
    installation: Readonly<HostInstallation>,
    configuration: Readonly<HostExecutionConfiguration>,
  ): void {
    const entry = this.matching(installation);
    if (
      kernelHash(
        entry?.configuration ?? this.offline(installation).configuration,
      ) !== kernelHash(configuration)
    )
      throw Error("configuration_changed");
  }
  signalFor(
    installation: Readonly<HostInstallation>,
    configuration: Readonly<HostExecutionConfiguration>,
  ): AbortSignal {
    this.assertCurrent(installation, configuration);
    const entry = this.matching(installation);
    return (
      entry?.cancellation.signal ??
      this.offline(installation).cancellation.signal
    );
  }
  async acquire(
    authentication: NonNullable<HostExecutionConfiguration["authentication"]>,
    expectedHostIdentity: HostIdentity,
  ): Promise<HostCredentialLease> {
    const entry = this.entries.get(expectedHostIdentity.product);
    if (!entry || entry.cancellation.signal.aborted)
      throw Error("credential_binding_mismatch");
    this.assertSession(entry.project);
    if (
      entry.hostIdentity.product !== expectedHostIdentity.product ||
      entry.hostIdentity.version !== expectedHostIdentity.version ||
      entry.hostIdentity.executableDigest !==
        expectedHostIdentity.executableDigest ||
      entry.configuration.configurationId !==
        expectedHostIdentity.execution?.configurationId ||
      entry.configuration.requestedModel !==
        expectedHostIdentity.execution.requestedModel ||
      kernelHash(entry.configuration.authentication) !==
        kernelHash(authentication) ||
      kernelHash(expectedHostIdentity.execution.authentication) !==
        kernelHash(authentication) ||
      kernelHash(expectedHostIdentity.execution.network) !==
        kernelHash(entry.configuration.network)
    )
      throw Error("credential_binding_mismatch");
    const value = await this.secrets.backend.get(authentication.credentialId);
    this.assertSession(entry.project, entry.cancellation.signal);
    if (!value || this.entries.get(expectedHostIdentity.product) !== entry)
      throw Error("credential_binding_mismatch");
    const lease: HostCredentialLease = {
      value,
      signal: entry.cancellation.signal,
      release: () => {
        lease.value = "";
        entry.cancellation.signal.removeEventListener("abort", released);
      },
    };
    const released = () => {
      void lease.release();
    };
    entry.cancellation.signal.addEventListener("abort", released, {
      once: true,
    });
    return lease;
  }
  private status(product: DesktopHostProduct): DesktopHostExecutionStatus {
    const entry = this.entries.get(product);
    if (entry) this.assertSession(entry.project);
    return {
      product,
      configured: Boolean(entry),
      lifetime: "project_session",
      network: entry ? structuredClone(entry.configuration.network) : null,
      credentialConfigured: Boolean(entry?.configuration.authentication),
      credentialVariable:
        entry?.configuration.authentication?.variable ?? variables[product],
      generation: entry?.generation ?? null,
      requestedModel: entry?.configuration.requestedModel ?? null,
    };
  }
  private remove(product: DesktopHostProduct) {
    this.unconfigured.get(product)?.cancellation.abort();
    this.unconfigured.delete(product);
    const old = this.entries.get(product);
    if (!old) return;
    this.entries.delete(product);
    old.cancellation.abort();
    if (old.configuration.authentication)
      void this.secrets.backend.delete(
        old.configuration.authentication.credentialId,
      );
  }
  /** Called by the existing close/navigation/suspend/exit lifecycle, before API close. */
  clear() {
    this.pending?.abort();
    for (const state of this.unconfigured.values()) state.cancellation.abort();
    this.unconfigured.clear();
    for (const product of this.entries.keys()) this.remove(product);
    this.secrets.clear();
    this.secrets.enable();
    this.generation++;
  }
  async execute(input: unknown): Promise<DesktopHostExecutionStatus> {
    const body = kernelRecord(input, [
      "action",
      "projectId",
      "sessionGeneration",
      "product",
      "network",
      "useCredential",
      "requestedModel",
    ]);
    const project = this.current(body.projectId, body.sessionGeneration);
    const product = this.product(body.product);
    if (!["status", "configure", "clear"].includes(String(body.action)))
      throw Error("invalid_payload");
    if (
      body.action !== "configure" &&
      (body.network !== undefined ||
        body.useCredential !== undefined ||
        body.requestedModel !== undefined)
    )
      throw Error("invalid_payload");
    if (body.action === "status") return this.status(product);
    if (this.pending) throw Error("confirmation_in_progress");
    const runtime = this.ports.runtime ?? process;
    if (runtime.arch !== "x64" || (runtime.platform !== "linux" && !(runtime.platform === "win32" && product === "pi-cli")))
      throw Error("host_execution_boundary_unverified");
    let draft: HostExecutionConfiguration | undefined;
    if (body.action === "configure") {
      if (typeof body.useCredential !== "boolean" || body.network === undefined)
        throw Error("invalid_payload");
      draft = validateHostExecutionConfiguration({
        configurationId: `hcfg_${randomUUID().replaceAll("-", "")}`,
        network: body.network as HostExecutionConfiguration["network"],
        requestedModel: body.requestedModel as string | null,
        authentication: body.useCredential
          ? {
              kind: runtime.platform === "win32" ? "broker" : "environment",
              variable: credentialVariableFor(
                product,
                body.network as HostExecutionConfiguration["network"],
              ),
              credentialId: `hc_${randomUUID().replaceAll("-", "")}`,
              generation: this.generation + 1,
            }
          : null,
        runtimeReadPaths: [],
      });
    }
    const cancellation = new AbortController();
    this.pending = cancellation;
    const expires = Date.now() + 180000;
    const check = () => {
      this.assertSession(project, cancellation.signal);
      if (Date.now() >= expires) throw Error("confirmation_expired");
    };
    let newSecret: string | undefined;
    try {
      const existing = this.entries.get(product);
      const target =
        body.action === "clear" && existing
          ? {
              installation: existing.installation,
              hostIdentity: existing.hostIdentity,
            }
          : await this.ports.target({
              projectId: project.projectId,
              sessionGeneration: project.sessionGeneration,
              product,
            });
      check();
      if (runtime.platform === "win32" && target.hostIdentity.execution?.boundary !== "windows_lpac_brokered_v1")
        throw Error("host_execution_boundary_unverified");
      if (
        target.installation.product !== product ||
        target.hostIdentity.product !== product
      )
        throw Error("configuration_changed");
      if (draft)
        hostAuthenticationRecipe(product, target.hostIdentity.version, draft);
      const confirmation: HostExecutionConfirmation = {
        action: body.action as "configure" | "clear",
        product,
        version: target.hostIdentity.version,
        executableDigest: target.hostIdentity.executableDigest,
        network: draft
          ? draft.network
          : (existing?.configuration.network ?? null),
        credentialVariable: draft
          ? (draft.authentication?.variable ?? null)
          : (existing?.configuration.authentication?.variable ?? null),
        requestedModel: draft
          ? draft.requestedModel
          : (existing?.configuration.requestedModel ?? null),
      };
      if (!(await this.ports.confirm(confirmation, cancellation.signal)))
        throw Error("confirmation_declined");
      check();
      if (draft?.authentication) {
        newSecret = await this.ports.credential(cancellation.signal);
        check();
        if (!newSecret) throw Error("confirmation_declined");
        kernelText(newSecret, 8192);
        if (
          Array.from(newSecret).some(
            (character) =>
              character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
          )
        )
          throw Error("invalid_payload");
      }
      const latest =
        body.action === "clear" && existing
          ? target
          : await this.ports.target({
              projectId: project.projectId,
              sessionGeneration: project.sessionGeneration,
              product,
            });
      check();
      if (kernelHash(latest) !== kernelHash(target))
        throw Error("configuration_changed");
      // Invalidate the old live broker/credential before waiting for process cleanup.
      this.remove(product);
      await this.ports.beforeChange();
      check();
      this.generation++;
      if (draft) {
        if (draft.authentication) {
          draft.authentication.generation = this.generation;
          if (!newSecret) throw Error("native_credential_entry_required");
          await this.secrets.backend.set(
            draft.authentication.credentialId,
            newSecret,
          );
          check();
        }
        this.entries.set(product, {
          installation: structuredClone(target.installation),
          hostIdentity: structuredClone(target.hostIdentity),
          configuration: draft,
          cancellation: new AbortController(),
          generation: this.generation,
          project,
        });
      }
      return this.status(product);
    } finally {
      // JS strings cannot be guaranteed zeroized; drop owned references promptly.
      if (
        draft?.authentication &&
        this.entries.get(product)?.configuration !== draft
      )
        await this.secrets.backend.delete(draft.authentication.credentialId);
      if (this.pending === cancellation) this.pending = undefined;
    }
  }
}

export function hostExecutionConfirmationText(
  detail: HostExecutionConfirmation,
  en: boolean,
): { message: string; detail: string } {
  const network = detail.network;
  return {
    message:
      detail.action === "clear"
        ? en
          ? "Clear this Host’s session configuration?"
          : "清除此 Host 的会话配置？"
        : en
          ? "Use this Host configuration for this project session?"
          : "在本次项目会话中使用此 Host 配置？",
    detail: [
      `${detail.product} ${detail.version}`,
      `${en ? "Executable digest" : "可执行文件摘要"}: ${detail.executableDigest}`,
      network
        ? `${en ? "Only recipient origin" : "仅此接收方来源"}: ${network.origin}\n${network.maxConnections} ${en ? "connections" : "连接"}; ${network.maxBytes} ${en ? "bytes" : "字节"}; ${network.maxDurationMs} ms${network.origin.startsWith("http://127.0.0.1:") ? (en ? "\nLOCAL SYNTHETIC ENGINEERING SERVICE — no real model validation" : "\n本地合成工程服务——不代表真实模型验证") : ""}`
        : en
          ? "Network disabled"
          : "网络已禁用",
      `${en ? "Requested model (actual model unverified)" : "请求模型（实际模型未经核验）"}: ${detail.requestedModel ?? "—"}`,
      ...(detail.product === "antigravity" && network
        ? [
            en
              ? "Antigravity proxy compatibility is unverified. This is an experimental recipe; the mandatory filesystem/network boundary remains enforced. An incompatible client fails without direct-network fallback."
              : "Antigravity 代理兼容性尚未验证。此配方为实验性；文件与网络强制边界保持启用，不兼容时失败，不回退直接联网。",
          ]
        : []),
      detail.credentialVariable && detail.action === "clear"
        ? en
          ? `The in-memory API credential (${detail.credentialVariable}) will be cleared.`
          : `将清除内存中的 API 凭证（${detail.credentialVariable}）。`
        : detail.credentialVariable
          ? en
            ? `You will enter your own API key in the separate native dialog (${detail.credentialVariable}). It is passed only to this exact Host under separately approved task scope.`
            : `请在独立原生窗口输入自己的 API 密钥（${detail.credentialVariable}）。密钥仅用于此准确 Host，任务范围仍须单独批准。`
          : en
            ? "No API credential will be supplied."
            : "不提供 API 凭证。",
      en
        ? "Configuration and key stay in memory only, until replacement, clearing, project close, navigation, suspension, or app exit. Existing running tasks will be paused. This Host’s previous approvals will no longer authorize execution. No account tokens are copied. Saving makes no model call; the task still needs its own approval. External retention remains unknown."
        : "配置和密钥仅保留在内存中，替换、清除、关闭项目、页面导航、系统挂起或退出程序时清除。现有运行任务将暂停，此 Host 的旧授权将不再允许执行。不复制账户令牌。保存不会调用模型，任务仍需单独批准。外部留存规则仍未知。",
    ].join("\n\n"),
  };
}
