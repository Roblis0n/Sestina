import { randomBytes, createHash } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, posix, win32 } from "node:path";
import type { SecretBackend, SecretBackendStatus } from "@sestina/core";
import { withProviderFileLock } from "./provider-config-lock.js";

export const ASSESSMENT_MAX_OUTPUT_TOKENS = 16384;

export const OPENAI_COMPATIBLE_API_KEY_REF =
  "sestina/research-room/openai-compatible/api-key";
export const SECOND_OPINION_OPENAI_COMPATIBLE_API_KEY_REF =
  "sestina/research-room/second-opinion/openai-compatible/api-key";

export type ProviderSettingsErrorCode =
  | "invalid_provider_config"
  | "provider_config_corrupt"
  | "provider_key_required"
  | "configuration_changed"
  | "credential_binding_mismatch"
  | "secure_storage_unavailable";

export class ProviderSettingsError extends Error {
  constructor(
    readonly code: ProviderSettingsErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "ProviderSettingsError";
  }
}

export interface OpenAICompatibleProviderConfig {
  readonly schemaVersion: "1.0.0";
  readonly family: "openai_compatible";
  readonly providerId: string;
  readonly baseUrl: string;
  readonly model: string;
  readonly timeoutMs: number;
  readonly maxOutputTokens?: number;
  readonly locality: "local" | "external";
  readonly generation: number;
  readonly credentialRef?: string;
  readonly credentialBinding?: string;
  readonly bindingVersion?: "2.0.0";
  readonly deletionGeneration?: number;
}

export interface SaveOpenAICompatibleProviderInput {
  readonly providerId: string;
  readonly baseUrl: string;
  readonly model: string;
  readonly timeoutMs: number;
  readonly maxOutputTokens?: number;
  readonly apiKey?: string;
  readonly expectedGeneration?: number;
}

export interface ProviderConfigurationStatus {
  readonly mode: "offline_ledger" | "configured";
  readonly config?: OpenAICompatibleProviderConfig;
  readonly secretConfigured: boolean;
  readonly secureStorage: SecretBackendStatus;
}

export interface ProviderRuntimeSnapshot {
  readonly config: OpenAICompatibleProviderConfig;
  readonly apiKey?: string;
  /** Keeps the cross-process configuration lease through the actual write. */
  readonly dispatch?: (write: () => void) => Promise<void>;
}

export interface ProviderConfigStore {
  transaction?<T>(
    operation: (store: ProviderConfigStore) => Promise<T>,
    intent?: "save",
  ): Promise<T>;
  lastDeletionGeneration?(): Promise<number>;
  recordCredentialIntent?(refs: readonly string[]): Promise<void>;
  credentialIntents?(): Promise<readonly string[]>;
  lastGeneration?(): Promise<number>;
  read(): Promise<OpenAICompatibleProviderConfig | undefined>;
  write(config: OpenAICompatibleProviderConfig): Promise<void>;
  delete(): Promise<void>;
}

export interface DefaultProviderConfigPathOptions {
  readonly platform?: NodeJS.Platform;
  readonly environment?: Readonly<Record<string, string | undefined>>;
  readonly homeDirectory?: string;
}

export interface FileProviderConfigStoreOptions {
  readonly filePath: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isMissing(error: unknown): boolean {
  return isRecord(error) && error.code === "ENOENT";
}

function cleanText(value: unknown, maximum: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const normalized = value.trim();
  if (normalized.length === 0 || normalized.length > maximum) return undefined;
  for (let index = 0; index < normalized.length; index += 1) {
    const code = normalized.charCodeAt(index);
    if (code <= 31 || code === 127) return undefined;
  }
  return normalized;
}

function ipv4Parts(hostname: string): readonly number[] | undefined {
  const parts = hostname.split(".");
  if (parts.length !== 4 || parts.some((part) => !/^\d{1,3}$/u.test(part)))
    return undefined;
  const numbers = parts.map(Number);
  return numbers.every((part) => part >= 0 && part <= 255)
    ? numbers
    : undefined;
}

function isLoopback(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/gu, "").toLowerCase();
  if (host === "localhost" || host === "::1") return true;
  const parts = ipv4Parts(host);
  return parts?.[0] === 127;
}

function configuredDirectory(
  value: string | undefined,
  fallback: string,
): string {
  const normalized = value?.trim();
  if (normalized === undefined || normalized.length === 0) return fallback;
  return normalized;
}

function isForbiddenNetworkLiteral(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/gu, "").toLowerCase();
  if (host === "*" || host === "0.0.0.0" || host === "::" || host === "::0")
    return true;
  if (
    [
      "metadata",
      "metadata.google.internal",
      "instance-data",
      "instance-data.ec2.internal",
    ].includes(host.replace(/\.+$/u, ""))
  )
    return true;
  const parts = ipv4Parts(host);
  if (parts !== undefined) {
    const [a = -1, b = -1] = parts;
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127) ||
      a >= 224
    );
  }
  const compactIpv6 = host.replaceAll(":", "");
  if (/^(?:fc|fd|fe8|fe9|fea|feb|ff)/u.test(compactIpv6)) return true;
  const mappedIpv4 = /^(?:::ffff:)?(\d{1,3}(?:\.\d{1,3}){3})$/u.exec(host)?.[1];
  return mappedIpv4 === undefined
    ? false
    : isForbiddenNetworkLiteral(mappedIpv4);
}

export function validateOpenAICompatibleBaseUrl(input: unknown): {
  readonly baseUrl: string;
  readonly origin: string;
  readonly locality: "local" | "external";
} {
  const raw = cleanText(input, 2_048);
  if (raw === undefined)
    throw new ProviderSettingsError(
      "invalid_provider_config",
      "Enter a valid Provider base URL.",
    );
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new ProviderSettingsError(
      "invalid_provider_config",
      "Enter a valid Provider base URL.",
    );
  }
  if (
    url.username !== "" ||
    url.password !== "" ||
    url.search !== "" ||
    url.hash !== ""
  )
    throw new ProviderSettingsError(
      "invalid_provider_config",
      "Provider URLs cannot contain credentials, query values, or fragments.",
    );
  const local = isLoopback(url.hostname);
  if (url.protocol === "http:" && !local)
    throw new ProviderSettingsError(
      "invalid_provider_config",
      "External Providers require HTTPS.",
    );
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local))
    throw new ProviderSettingsError(
      "invalid_provider_config",
      "Only external HTTPS or explicit loopback HTTP is allowed.",
    );
  if (!local && isForbiddenNetworkLiteral(url.hostname))
    throw new ProviderSettingsError(
      "invalid_provider_config",
      "The Provider target is not allowed.",
    );
  if (url.pathname.includes("//"))
    throw new ProviderSettingsError(
      "invalid_provider_config",
      "The Provider base path is invalid.",
    );
  const pathname =
    url.pathname === "/" ? "" : url.pathname.replace(/\/+$/u, "");
  return Object.freeze({
    baseUrl: `${url.origin}${pathname}`,
    origin: url.origin,
    locality: local ? ("local" as const) : ("external" as const),
  });
}

function parseConfig(
  value: unknown,
): OpenAICompatibleProviderConfig | undefined {
  if (!isRecord(value)) return undefined;
  const allowed = [
    "schemaVersion",
    "family",
    "providerId",
    "baseUrl",
    "model",
    "timeoutMs",
    "maxOutputTokens",
    "locality",
    "generation",
    "credentialRef",
    "credentialBinding",
    "bindingVersion",
    "deletionGeneration",
  ];
  const required = allowed.filter(
    (key) =>
      ![
        "maxOutputTokens",
        "credentialRef",
        "credentialBinding",
        "bindingVersion",
        "deletionGeneration",
      ].includes(key),
  );
  if (
    !required.every((key) => key in value) ||
    Object.keys(value).some((key) => !allowed.includes(key))
  )
    return undefined;
  const providerId = cleanText(value.providerId, 128);
  const model = cleanText(value.model, 256);
  if (
    value.schemaVersion !== "1.0.0" ||
    value.family !== "openai_compatible" ||
    providerId === undefined ||
    model === undefined
  )
    return undefined;
  if (
    !Number.isSafeInteger(value.timeoutMs) ||
    Number(value.timeoutMs) < 100 ||
    Number(value.timeoutMs) > 120_000
  )
    return undefined;
  if (!Number.isSafeInteger(value.generation) || Number(value.generation) < 1)
    return undefined;
  if (
    value.maxOutputTokens !== undefined &&
    (!Number.isSafeInteger(value.maxOutputTokens) ||
      Number(value.maxOutputTokens) < 1 ||
      Number(value.maxOutputTokens) > ASSESSMENT_MAX_OUTPUT_TOKENS)
  )
    return undefined;
  let validated: ReturnType<typeof validateOpenAICompatibleBaseUrl>;
  try {
    validated = validateOpenAICompatibleBaseUrl(value.baseUrl);
  } catch {
    return undefined;
  }
  if (
    validated.baseUrl !== value.baseUrl ||
    validated.locality !== value.locality
  )
    return undefined;
  if (value.bindingVersion !== undefined && value.bindingVersion !== "2.0.0")
    return undefined;
  if (
    value.deletionGeneration !== undefined &&
    (!Number.isSafeInteger(value.deletionGeneration) ||
      Number(value.deletionGeneration) < 0 ||
      Number(value.deletionGeneration) > Number(value.generation))
  )
    return undefined;
  if (
    (value.credentialRef === undefined) !==
    (value.credentialBinding === undefined)
  )
    return undefined;
  if (
    value.credentialRef !== undefined &&
    (typeof value.credentialRef !== "string" ||
      !/^sestina\/[a-z0-9/-]+\/[a-f0-9]{32}$/.test(value.credentialRef) ||
      typeof value.credentialBinding !== "string" ||
      !/^[a-f0-9]{32}$/.test(value.credentialBinding) ||
      value.bindingVersion !== "2.0.0")
  )
    return undefined;
  return Object.freeze({
    ...(value.bindingVersion ? { bindingVersion: "2.0.0" as const } : {}),
    ...(value.deletionGeneration !== undefined
      ? { deletionGeneration: Number(value.deletionGeneration) }
      : {}),
    ...(value.credentialRef
      ? {
          credentialRef: value.credentialRef,
          credentialBinding: value.credentialBinding as string,
        }
      : {}),
    schemaVersion: "1.0.0",
    family: "openai_compatible",
    providerId,
    baseUrl: validated.baseUrl,
    model,
    timeoutMs: Number(value.timeoutMs),
    ...(value.maxOutputTokens === undefined
      ? {}
      : { maxOutputTokens: Number(value.maxOutputTokens) }),
    locality: validated.locality,
    generation: Number(value.generation),
  });
}

export function resolveDefaultProviderConfigPath(
  options: DefaultProviderConfigPathOptions = {},
): string {
  const platform = options.platform ?? process.platform;
  const environment = options.environment ?? process.env;
  const homeDirectory = options.homeDirectory ?? homedir();
  if (platform === "win32") {
    const appData = configuredDirectory(
      environment.LOCALAPPDATA,
      win32.join(homeDirectory, "AppData", "Local"),
    );
    return win32.join(appData, "Sestina", "provider.json");
  }
  if (platform === "darwin")
    return posix.join(
      homeDirectory.replaceAll("\\", "/"),
      "Library",
      "Application Support",
      "Sestina",
      "provider.json",
    );
  const config = configuredDirectory(
    environment.XDG_CONFIG_HOME,
    posix.join(homeDirectory.replaceAll("\\", "/"), ".config"),
  );
  return posix.join(config, "sestina", "provider.json");
}

export function resolveDefaultSecondOpinionProviderConfigPath(
  options: DefaultProviderConfigPathOptions = {},
): string {
  const primary = resolveDefaultProviderConfigPath(options);
  const platform = options.platform ?? process.platform;
  return platform === "win32"
    ? win32.join(win32.dirname(primary), "second-opinion-provider.json")
    : posix.join(posix.dirname(primary), "second-opinion-provider.json");
}

export function createFileProviderConfigStore(
  options: FileProviderConfigStoreOptions,
): ProviderConfigStore {
  const filePath = options.filePath;
  const intentPath = filePath + ".credentials.json";
  const decode = async (): Promise<unknown> => {
    try {
      return JSON.parse(await readFile(filePath, "utf8"));
    } catch (error) {
      if (isMissing(error)) return undefined;
      throw new ProviderSettingsError(
        "provider_config_corrupt",
        "The configuration was preserved; recovery is required.",
      );
    }
  };
  const tombstone = (v: unknown): v is { deleted: true; generation: number } =>
    isRecord(v) &&
    v.schemaVersion === "2.0.0" &&
    v.deleted === true &&
    Number.isSafeInteger(v.generation) &&
    Number(v.generation) > 0 &&
    Object.keys(v).length === 3;
  const atomic = async (path: string, value: unknown) => {
    await mkdir(dirname(path), { recursive: true });
    const staged = path + "." + randomBytes(12).toString("hex") + ".tmp";
    try {
      await writeFile(staged, JSON.stringify(value) + "\n", {
        flag: "wx",
        mode: 0o600,
      });
      await rename(staged, path);
    } finally {
      await rm(staged, { force: true });
    }
  };
  const unlocked: ProviderConfigStore &
    Required<
      Pick<
        ProviderConfigStore,
        | "lastGeneration"
        | "lastDeletionGeneration"
        | "credentialIntents"
        | "recordCredentialIntent"
      >
    > = {
    async lastDeletionGeneration() {
      const value = await decode();
      return tombstone(value)
        ? value.generation
        : isRecord(value)
          ? Number(value.deletionGeneration ?? 0)
          : 0;
    },
    async read() {
      const decoded = await decode();
      if (decoded === undefined || tombstone(decoded)) return undefined;
      const config = parseConfig(decoded);
      if (!config)
        throw new ProviderSettingsError(
          "provider_config_corrupt",
          "The configuration was preserved; recovery is required.",
        );
      return config;
    },
    async lastGeneration() {
      const decoded = await decode();
      if (tombstone(decoded)) return decoded.generation;
      const current = await unlocked.read();
      // Previous releases kept a separate high-water mark. Never lower it.
      let historic = 0;
      try {
        const old: unknown = JSON.parse(
          await readFile(filePath + ".generation.json", "utf8"),
        );
        if (
          !isRecord(old) ||
          old.schemaVersion !== 1 ||
          !Number.isSafeInteger(old.generation) ||
          Number(old.generation) < 0
        )
          throw Error("invalid");
        historic = Number(old.generation);
      } catch (error) {
        if (!isMissing(error))
          throw new ProviderSettingsError(
            "provider_config_corrupt",
            "Configuration history needs recovery.",
          );
      }
      return Math.max(current?.generation ?? 0, historic);
    },
    async write(config) {
      const parsed = parseConfig(config);
      if (!parsed)
        throw new ProviderSettingsError(
          "invalid_provider_config",
          "Assessment output must be between 1 and 16384 tokens.",
        );
      await atomic(filePath, parsed);
    },
    async delete() {
      await atomic(filePath, {
        schemaVersion: "2.0.0",
        deleted: true,
        generation: (await unlocked.lastGeneration()) + 1,
      });
    },
    async credentialIntents() {
      try {
        const refs: unknown = JSON.parse(await readFile(intentPath, "utf8"));
        if (
          !Array.isArray(refs) ||
          refs.some(
            (ref) =>
              typeof ref !== "string" ||
              !/^sestina\/[a-z0-9/-]+\/[a-f0-9]{32}$/.test(ref),
          )
        )
          throw Error("invalid");
        return refs as string[];
      } catch (error) {
        if (isMissing(error)) return [];
        throw new ProviderSettingsError(
          "provider_config_corrupt",
          "Credential recovery record needs inspection.",
        );
      }
    },
    async recordCredentialIntent(refs) {
      await atomic(intentPath, refs);
    },
  };
  // The same lease covers read-current, key preparation, generation allocation,
  // publication, deletion and dispatch. Direct store users also enter it.
  const transact = async <T>(
    fn: (store: ProviderConfigStore) => Promise<T>,
    intent?: "save",
  ) => {
    const admittedDeletion =
      intent === "save"
        ? await withProviderFileLock(filePath, () =>
            unlocked.lastDeletionGeneration(),
          )
        : 0;
    return withProviderFileLock(filePath, async () => {
      if (
        intent === "save" &&
        (await unlocked.lastDeletionGeneration()) !== admittedDeletion
      )
        throw new ProviderSettingsError(
          "configuration_changed",
          "A deletion invalidated this pending save. Reload before saving again.",
        );
      return fn(unlocked);
    });
  };
  return Object.freeze({
    transaction: transact,
    read: () => transact((store) => store.read()),
    lastGeneration: () => transact(() => unlocked.lastGeneration()),
    write: (config: OpenAICompatibleProviderConfig) =>
      transact((store) => store.write(config)),
    delete: () => transact((store) => store.delete()),
  });
}

function safeHealth(status: SecretBackendStatus): SecretBackendStatus {
  return Object.freeze({
    available: status.available,
    backend: status.backend,
    ...(status.reason ? { reason: status.reason } : {}),
  });
}

const memoryQueues = new WeakMap<ProviderConfigStore, Promise<void>>();
export class ProviderConfigurationService {
  readonly #secretRef: string;
  constructor(
    private readonly store: ProviderConfigStore,
    private readonly secrets: SecretBackend,
    options: { readonly secretRef?: string } = {},
  ) {
    this.#secretRef = options.secretRef ?? OPENAI_COMPATIBLE_API_KEY_REF;
  }
  private transaction<T>(
    work: (store: ProviderConfigStore) => Promise<T>,
    intent?: "save",
  ): Promise<T> {
    if (this.store.transaction) return this.store.transaction(work, intent);
    const previous = memoryQueues.get(this.store) ?? Promise.resolve();
    const next = previous.then(() => work(this.store));
    memoryQueues.set(
      this.store,
      next.then(
        () => undefined,
        () => undefined,
      ),
    );
    return next;
  }
  async status(): Promise<ProviderConfigurationStatus> {
    return this.transaction(async (store) => {
      const config = await store.read();
      let secureStorage: SecretBackendStatus;
      let secretConfigured = false;
      try {
        secureStorage = await this.secrets.health();
        const refs = config?.credentialRef
          ? [config.credentialRef]
          : config
            ? []
            : ((await store.credentialIntents?.()) ?? []);
        for (const ref of refs)
          if ((await this.secrets.describe(ref)).configured)
            secretConfigured = true;
      } catch {
        secureStorage = {
          available: false,
          backend: "none",
          reason: "Secure storage is unavailable.",
        };
      }
      return Object.freeze({
        mode: config ? "configured" : "offline_ledger",
        ...(config ? { config } : {}),
        secretConfigured,
        secureStorage: safeHealth(secureStorage),
      });
    });
  }
  /** Main uses this to request a new key after a receiver change. The save
   * transaction rechecks it; this read is only a UI hint, never authority. */
  async requiresCredential(
    input: SaveOpenAICompatibleProviderInput,
  ): Promise<boolean> {
    const destination = validateOpenAICompatibleBaseUrl(input.baseUrl);
    if (destination.locality === "local") return false;
    return this.transaction(async (store) => {
      const old = await store.read();
      return !(
        old?.baseUrl === destination.baseUrl &&
        old.providerId === input.providerId &&
        old.credentialRef &&
        (await this.secrets.describe(old.credentialRef)).configured
      );
    });
  }
  async save(
    input: SaveOpenAICompatibleProviderInput,
  ): Promise<OpenAICompatibleProviderConfig> {
    if (
      !isRecord(input) ||
      Object.keys(input).some(
        (key) =>
          ![
            "providerId",
            "baseUrl",
            "model",
            "timeoutMs",
            "maxOutputTokens",
            "apiKey",
            "expectedGeneration",
          ].includes(key),
      )
    )
      throw new ProviderSettingsError(
        "invalid_provider_config",
        "The Provider configuration is invalid.",
      );
    const providerId = cleanText(input.providerId, 128),
      model = cleanText(input.model, 256);
    const validated = validateOpenAICompatibleBaseUrl(input.baseUrl);
    if (
      !providerId ||
      !model ||
      !Number.isSafeInteger(input.timeoutMs) ||
      input.timeoutMs < 100 ||
      input.timeoutMs > 120000 ||
      (input.maxOutputTokens !== undefined &&
        (!Number.isSafeInteger(input.maxOutputTokens) ||
          input.maxOutputTokens < 1 ||
          input.maxOutputTokens > ASSESSMENT_MAX_OUTPUT_TOKENS))
    )
      throw new ProviderSettingsError(
        "invalid_provider_config",
        "Assessment output must be between 1 and 16384 tokens; timeout between 100 and 120000 ms.",
      );
    if (
      input.expectedGeneration !== undefined &&
      (!Number.isSafeInteger(input.expectedGeneration) ||
        input.expectedGeneration < 0)
    )
      throw new ProviderSettingsError(
        "invalid_provider_config",
        "Invalid configuration revision.",
      );
    const apiKey =
      input.apiKey === undefined ? undefined : cleanText(input.apiKey, 8192);
    if (input.apiKey !== undefined && !apiKey)
      throw new ProviderSettingsError(
        "invalid_provider_config",
        "The API key is invalid.",
      );
    return this.transaction(async (store) => {
      const previous = await store.read();
      const generation = Math.max(
        previous?.generation ?? 0,
        (await store.lastGeneration?.()) ?? 0,
      );
      if (
        input.expectedGeneration !== undefined &&
        input.expectedGeneration !== generation
      )
        throw new ProviderSettingsError(
          "configuration_changed",
          "Reload the current Provider configuration before saving.",
        );
      // Old slot-only credentials have no proof of ownership and remain untouched.
      const sameReceiver =
        previous?.bindingVersion === "2.0.0" &&
        previous.baseUrl === validated.baseUrl &&
        previous.providerId === providerId;
      let credentialRef = sameReceiver ? previous.credentialRef : undefined;
      let credentialBinding = sameReceiver
        ? previous.credentialBinding
        : undefined;
      if (apiKey !== undefined) {
        if (!(await this.secrets.health()).available)
          throw new ProviderSettingsError(
            "secure_storage_unavailable",
            "Secure storage is unavailable; the key was not saved.",
          );
        credentialBinding = randomBytes(16).toString("hex");
        credentialRef = this.#secretRef + "/" + credentialBinding;
        const intents = (await store.credentialIntents?.()) ?? [];
        // Intent precedes vault write. A failed publication leaves an identifiable
        // orphan, never an overwritten current key or a dangling current config.
        await store.recordCredentialIntent?.([...intents, credentialRef]);
        try {
          await this.secrets.set(credentialRef, apiKey);
          if ((await this.secrets.get(credentialRef)) !== apiKey)
            throw Error("verification_failed");
        } catch {
          throw new ProviderSettingsError(
            "secure_storage_unavailable",
            "Credential preparation failed; the previous configuration remains current.",
          );
        }
      }
      if (
        validated.locality === "external" &&
        (!credentialRef ||
          !(await this.secrets.describe(credentialRef)).configured)
      )
        throw new ProviderSettingsError(
          "provider_key_required",
          "Enter a key for this complete Provider endpoint; the previous key cannot be rebound automatically.",
        );
      const config: OpenAICompatibleProviderConfig = Object.freeze({
        schemaVersion: "1.0.0",
        family: "openai_compatible",
        bindingVersion: "2.0.0",
        providerId,
        baseUrl: validated.baseUrl,
        model,
        timeoutMs: input.timeoutMs,
        maxOutputTokens: input.maxOutputTokens ?? 1024,
        locality: validated.locality,
        generation: generation + 1,
        ...(credentialRef ? { credentialRef, credentialBinding } : {}),
      });
      const published = {
        ...config,
        deletionGeneration: (await store.lastDeletionGeneration?.()) ?? 0,
      };
      await store.write(published);
      return published;
    }, "save");
  }
  async deleteConfig(): Promise<void> {
    await this.transaction((store) => store.delete());
  }
  async deleteSecret(): Promise<void> {
    await this.transaction(async (store) => {
      const current = await store.read();
      const refs = new Set([
        this.#secretRef,
        ...((await store.credentialIntents?.()) ?? []),
        ...(current?.credentialRef ? [current.credentialRef] : []),
      ]);
      // Invalidate sending before touching the vault. Failed deletion is recoverable
      // from the intent inventory and cannot leave a usable stale binding.
      if (current) {
        const {
          credentialRef: _ref,
          credentialBinding: _binding,
          ...rest
        } = current;
        void _ref;
        void _binding;
        await store.write({
          ...rest,
          bindingVersion: "2.0.0",
          generation:
            Math.max(
              current.generation,
              (await store.lastGeneration?.()) ?? 0,
            ) + 1,
        });
      }
      try {
        for (const ref of refs) await this.secrets.delete(ref);
      } catch {
        throw new ProviderSettingsError(
          "secure_storage_unavailable",
          "Sending is disabled; retry credential cleanup when secure storage is available.",
        );
      }
      await store.recordCredentialIntent?.([]);
    });
  }
  async loadRuntimeSnapshot(): Promise<ProviderRuntimeSnapshot | undefined> {
    const snapshot = await this.transaction(async (store) => {
      const config = await store.read();
      if (!config) return undefined;
      let apiKey: string | undefined;
      try {
        if (config.credentialRef)
          apiKey = await this.secrets.get(config.credentialRef);
      } catch {
        throw new ProviderSettingsError(
          "secure_storage_unavailable",
          "Secure storage is unavailable; Provider use is blocked.",
        );
      }
      if (config.locality === "external" && apiKey === undefined)
        throw new ProviderSettingsError(
          "provider_key_required",
          "Enter a key bound to this complete endpoint. Legacy credentials have been preserved.",
        );
      return { config, ...(apiKey === undefined ? {} : { apiKey }) };
    });
    if (!snapshot) return undefined;
    return Object.freeze({
      ...snapshot,
      dispatch: (write: () => void) =>
        this.transaction(async (store) => {
          const current = await store.read();
          if (JSON.stringify(current) !== JSON.stringify(snapshot.config))
            throw new ProviderSettingsError(
              "configuration_changed",
              "Prepare and confirm a new request for the current configuration.",
            );
          const key = current?.credentialRef
            ? await this.secrets.get(current.credentialRef)
            : undefined;
          if (key !== snapshot.apiKey)
            throw new ProviderSettingsError(
              "credential_binding_mismatch",
              "Credential binding changed; prepare a new request.",
            );
          write();
        }),
    });
  }
  async currentGeneration(): Promise<number | undefined> {
    return (await this.store.read())?.generation;
  }
}

export interface ProviderMigrationRecord {
  readonly sourceHash: string;
  readonly generation: number;
  readonly stage: "prepared" | "config_migrated" | "complete";
}
/** Configuration generation is renewed; old research or Host authority is never imported. */
export async function migrateProviderConfiguration(options: {
  source: ProviderConfigStore;
  target: ProviderConfigStore;
  sourceSecrets: Pick<SecretBackend, "get">;
  targetSecrets: SecretBackend;
  sourceRef: string;
  targetRef: string;
  readRecord: () => Promise<ProviderMigrationRecord | undefined>;
  writeRecord: (record: ProviderMigrationRecord) => Promise<void>;
}): Promise<{
  status:
    "missing" | "current_config_kept" | "credentials_need_input" | "complete";
  sourcePreserved: true;
  generation?: number;
}> {
  const source = await options.source.read();
  if (!source) return { status: "missing", sourcePreserved: true };
  const sourceHash = createHash("sha256")
    .update(JSON.stringify(source))
    .digest("hex");
  const migrate = async (
    targetStore: ProviderConfigStore,
  ): Promise<{
    status: "current_config_kept" | "credentials_need_input" | "complete";
    sourcePreserved: true;
    generation?: number;
  }> => {
    const record = await options.readRecord(),
      target = await targetStore.read();
    const highWater =
      (await targetStore.lastGeneration?.()) ?? target?.generation ?? 0;
    if (record) {
      if (
        !/^[a-f0-9]{64}$/.test(record.sourceHash) ||
        !Number.isSafeInteger(record.generation) ||
        record.generation <= source.generation ||
        !["prepared", "config_migrated", "complete"].includes(record.stage)
      )
        throw new ProviderSettingsError(
          "provider_config_corrupt",
          "The migration record needs recovery.",
        );
      if (
        record.sourceHash !== sourceHash ||
        target?.generation !== record.generation
      )
        return { status: "current_config_kept", sourcePreserved: true };
      // Never resurrect settings or overwrite an interrupted/current configuration.
      return {
        status:
          target.locality === "external" && !target.credentialRef
            ? "credentials_need_input"
            : "complete",
        sourcePreserved: true,
        generation: target.generation,
      };
    }
    if (target || highWater > 0)
      return { status: "current_config_kept", sourcePreserved: true };
    const generation =
      Math.max(
        source.generation,
        (await options.source.lastGeneration?.()) ?? 0,
        highWater,
      ) + 1;
    await options.writeRecord({ sourceHash, generation, stage: "prepared" });
    const {
      credentialRef: _oldRef,
      credentialBinding: _oldBinding,
      ...settings
    } = source;
    void _oldRef;
    void _oldBinding;
    let candidate: OpenAICompatibleProviderConfig = {
      ...settings,
      bindingVersion: "2.0.0",
      generation,
    };
    if (source.bindingVersion === "2.0.0" && source.credentialRef) {
      try {
        const value = await options.sourceSecrets.get(source.credentialRef);
        if (
          value !== undefined &&
          value.length > 0 &&
          value.length <= 8192 &&
          (await options.targetSecrets.health()).available
        ) {
          const binding = randomBytes(16).toString("hex"),
            ref = options.targetRef + "/" + binding;
          await targetStore.recordCredentialIntent?.([
            ...((await targetStore.credentialIntents?.()) ?? []),
            ref,
          ]);
          await options.targetSecrets.set(ref, value);
          if ((await options.targetSecrets.get(ref)) === value)
            candidate = {
              ...candidate,
              credentialRef: ref,
              credentialBinding: binding,
            };
        }
      } catch {
        /* Preserve source and the target intent. Unproven credentials stay unbound. */
      }
    }
    // Vault preparation precedes configuration publication; its failure publishes
    // an explicitly unbound, editable configuration, never a dangling key reference.
    await targetStore.write(candidate);
    await options.writeRecord({ sourceHash, generation, stage: "complete" });
    return {
      status:
        candidate.locality === "external" && !candidate.credentialRef
          ? "credentials_need_input"
          : "complete",
      sourcePreserved: true,
      generation,
    };
  };
  return options.target.transaction
    ? options.target.transaction(migrate, "save")
    : migrate(options.target);
}
