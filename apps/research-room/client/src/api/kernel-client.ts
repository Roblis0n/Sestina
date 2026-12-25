import { ResearchRoomApiError } from "./api-error.js";
import { decodeLocalJson, type LocalJson } from "./kernel-dto.js";
import {
  decodeKernelSession,
  KERNEL_COMMANDS,
  type KernelCommandRequest,
  type KernelSessionProjection,
} from "../../../shared/kernel-port.js";

export interface KernelClientTransport {
  open(input: { projectPath: string; readOnly: boolean }): Promise<LocalJson>;
  status(): Promise<KernelSessionProjection>;
  create(input: { projectPath: string; title: string; confirmed: true }): Promise<LocalJson>;
  close(): Promise<LocalJson>;
  repair(input: { projectPath: string; confirmed: true }): Promise<LocalJson>;
  maintenance(input: Record<string, unknown>): Promise<LocalJson>;
  invoke(request: KernelCommandRequest, signal?: AbortSignal): Promise<unknown>;
}

/** Shared session and request handling for the HTTP and desktop transports. */
export abstract class KernelClient {
  #generation = 0;
  #sessionGeneration: number | undefined;

  protected abstract readonly kernelTransport: KernelClientTransport;

  private assertCurrent(generation: number) {
    if (generation !== this.#generation)
      throw new ResearchRoomApiError("session_changed", "The project session changed.");
  }

  async kernelOpen(projectPath: string, readOnly = false) {
    const generation = ++this.#generation;
    this.#sessionGeneration = undefined;
    const value = await this.kernelTransport.open({ projectPath, readOnly });
    this.assertCurrent(generation);
    this.#sessionGeneration = decodeKernelSession(value).sessionGeneration;
    return value;
  }

  async kernelSession() {
    const generation = this.#generation;
    const value = await this.kernelTransport.status();
    this.assertCurrent(generation);
    this.#sessionGeneration = value.sessionGeneration;
    return value;
  }

  async repairKernelBrief(projectPath: string) {
    return this.kernelTransport.repair({ projectPath, confirmed: true });
  }

  async kernelClose() {
    this.#generation++;
    this.#sessionGeneration = undefined;
    return this.kernelTransport.close();
  }

  async kernelCreate(projectPath: string, title: string) {
    const generation = ++this.#generation;
    this.#sessionGeneration = undefined;
    const value = await this.kernelTransport.create({ projectPath, title, confirmed: true });
    this.assertCurrent(generation);
    const session = decodeKernelSession(value);
    this.#sessionGeneration = session.sessionGeneration;
    return session;
  }

  async kernelMaintenance(body: Record<string, unknown>) {
    return this.kernelTransport.maintenance(body);
  }

  async kernel<T>(
    projectId: string,
    action: string,
    body: Record<string, unknown>,
    decode: (value: unknown) => T,
    signal?: AbortSignal,
  ): Promise<T> {
    const generation = this.#generation;
    if (!(KERNEL_COMMANDS as readonly string[]).includes(action) ||
        this.#sessionGeneration === undefined)
      throw new ResearchRoomApiError("invalid_payload", "Invalid local request.");
    const request = decodeLocalJson({
      action,
      projectId,
      ...body,
      sessionGeneration: this.#sessionGeneration,
    }, 0, action === "manuscript_external_save" ? 2_097_152 : 1_048_576) as unknown as KernelCommandRequest;
    const value = decode(await this.kernelTransport.invoke(request, signal));
    this.assertCurrent(generation);
    return value;
  }
}
