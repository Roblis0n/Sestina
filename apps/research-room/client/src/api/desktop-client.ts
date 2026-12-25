import {
  ApiPayloadError,
  decodeLanguage,
  decodeProviderStatus,
  decodeStatus,
} from "./decoders.js";
import type {
  AppLanguage,
  ProviderSaveInput,
  ProviderStatusDto,
  StatusDto,
} from "./dto.js";
import type { DesktopBridge, DesktopReply } from "@sestina/application-ports";
import { ResearchRoomApiError } from "./api-error.js";
import { desktop } from "./desktop.js";
import { KernelClient, type KernelClientTransport } from "./kernel-client.js";
import { decodeLocalJson } from "./kernel-dto.js";
import { decodeKernelSession } from "../../../shared/kernel-port.js";

export { ResearchRoomApiError } from "./api-error.js";

interface RequestOptions {
  readonly mutation?: boolean;
  readonly signal?: AbortSignal;
}

/** The installed renderer uses only the desktop bridge. */
export class ResearchRoomApi extends KernelClient {
  #sessionToken: string | undefined;

  protected readonly kernelTransport: KernelClientTransport = {
    open: (input) => this.request(
      (bridge) => bridge.methods.open(input), decodeLocalJson, { mutation: true },
    ),
    status: () => this.request(
      (bridge) => bridge.methods.kernelStatus(), decodeKernelSession,
    ),
    create: (input) => this.request(
      (bridge) => bridge.methods.createProject(input), decodeLocalJson, { mutation: true },
    ),
    close: () => this.request(
      (bridge) => bridge.methods.closeProject({}), decodeLocalJson, { mutation: true },
    ),
    repair: (input) => this.request(
      (bridge) => bridge.methods.repairBrief(input), decodeLocalJson, { mutation: true },
    ),
    maintenance: (input) => this.request(
      (bridge) => bridge.methods.maintenance(input), decodeLocalJson, { mutation: true },
    ),
    invoke: (request, signal) => this.request(
      (bridge) => {
        const command = (bridge.commands as Partial<typeof bridge.commands>)[request.action];
        if (!command) throw new Error("invalid_payload");
        return command(request);
      },
      (value) => value,
      { mutation: true, signal },
    ),
  };

  async status(signal?: AbortSignal): Promise<StatusDto> {
    const value = await this.request((bridge) => bridge.methods.status(), decodeStatus, { signal });
    this.#sessionToken = value.sessionToken;
    return value;
  }

  async saveLanguage(language: AppLanguage): Promise<{ readonly language: AppLanguage }> {
    return this.request((bridge) => bridge.methods.language({ language }), decodeLanguage, { mutation: true });
  }

  async provider(): Promise<ProviderStatusDto> {
    return this.request((bridge) => bridge.methods.providerStatus({ second: false }), decodeProviderStatus);
  }

  async saveProvider(input: ProviderSaveInput): Promise<ProviderStatusDto> {
    return this.request((bridge) => bridge.methods.providerSave({ second: false, input }), decodeProviderStatus, { mutation: true });
  }

  async deleteProviderConfig(): Promise<ProviderStatusDto> {
    return this.request((bridge) => bridge.methods.providerDeleteConfig({ second: false }), decodeProviderStatus, { mutation: true });
  }

  async deleteProviderSecret(): Promise<ProviderStatusDto> {
    return this.request((bridge) => bridge.methods.providerDeleteSecret({ second: false }), decodeProviderStatus, { mutation: true });
  }

  async secondOpinionProvider(): Promise<ProviderStatusDto> {
    return this.request((bridge) => bridge.methods.providerStatus({ second: true }), decodeProviderStatus);
  }

  async saveSecondOpinionProvider(input: ProviderSaveInput): Promise<ProviderStatusDto> {
    return this.request((bridge) => bridge.methods.providerSave({ second: true, input }), decodeProviderStatus, { mutation: true });
  }

  async deleteSecondOpinionProviderConfig(): Promise<ProviderStatusDto> {
    return this.request((bridge) => bridge.methods.providerDeleteConfig({ second: true }), decodeProviderStatus, { mutation: true });
  }

  async deleteSecondOpinionProviderSecret(): Promise<ProviderStatusDto> {
    return this.request((bridge) => bridge.methods.providerDeleteSecret({ second: true }), decodeProviderStatus, { mutation: true });
  }

  private async request<T>(
    invoke: (bridge: DesktopBridge) => Promise<DesktopReply>,
    decode: (value: unknown) => T,
    options: RequestOptions = {},
  ): Promise<T> {
    if (options.mutation && !this.#sessionToken)
      throw new ResearchRoomApiError("session_unavailable", "The local session is unavailable.");
    try {
      if (options.signal?.aborted) throw new DOMException("Cancelled", "AbortError");
      const bridge = desktop();
      if (!bridge) throw new Error("desktop_unavailable");
      const reply = await invoke(bridge);
      if (options.signal?.aborted) throw new DOMException("Cancelled", "AbortError");
      if (!reply.ok)
        throw new ResearchRoomApiError(
          reply.error?.code ?? "operation_failed",
          reply.error?.code ?? "operation_failed",
          true,
          reply.error?.reasons,
        );
      return decode(reply.value);
    } catch (error) {
      if (error instanceof ResearchRoomApiError) throw error;
      if (error instanceof ApiPayloadError)
        throw new ResearchRoomApiError(error.code, error.message, false);
      if (error instanceof DOMException && error.name === "AbortError")
        throw new ResearchRoomApiError("request_cancelled", "The request was cancelled.");
      throw new ResearchRoomApiError("offline", "The local Research Room is unavailable.");
    }
  }
}

export const researchRoomApi = new ResearchRoomApi();
