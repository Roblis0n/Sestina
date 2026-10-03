import { agentFail, kernelText } from "@sestina/core";
import {
  CodexProtocol,
  PiRpcProtocol,
  AntigravityProtocol,
  hostProfile,
  type HostProduct,
  type HostObservation,
  type Wire,
} from "./protocol.js";
import { ClaudeCodeProtocol, GrokBuildProtocol } from "./extended-protocols.js";

export interface HostWireTransport {
  onMessage(listener: (message: Wire) => void): void;
  onClose(listener: (exitCode?: number | null) => void): void;
  write(message: Wire): void;
  end(): void;
  /** Terminate only the process handle owned by this transport, never by name. */
  terminate(): void;
}
export interface HostTurnResult {
  text: string;
  sessionId: string;
  status: "completed" | "cancelled" | "failed" | "unknown";
  usage: HostObservation[];
}
type Protocol =
  | CodexProtocol
  | PiRpcProtocol
  | AntigravityProtocol
  | ClaudeCodeProtocol
  | GrokBuildProtocol;

/** A lifecycle owner over vendor frames. Its transport performs no tool requests. */
export class HostLifecycleSession {
  private readonly protocol: Protocol;
  private pending = new Map<
    string,
    {
      resolve: () => void;
      reject: (error: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  private active:
    | {
        resolve: (result: HostTurnResult) => void;
        text: string;
        usage: HostObservation[];
        timer: ReturnType<typeof setTimeout>;
      }
    | undefined;
  private initialized = false;
  private ended = false;
  private cancelling = false;
  private stopTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly observations: HostObservation[] = [];
  get state() {
    return this.cancelling && this.active
      ? "cancel_requested"
      : this.protocol.state;
  }
  get sessionId() {
    return this.protocol.sessionId;
  }
  constructor(
    readonly product: HostProduct,
    readonly version: string,
    private readonly transport: HostWireTransport,
    private readonly timeoutMs = 300000,
  ) {
    if (
      hostProfile(product, version).capabilities.start.support !== "supported"
    )
      agentFail("host_version_unsupported");
    this.protocol =
      product === "codex-cli"
        ? new CodexProtocol(version)
        : product === "pi-cli"
          ? new PiRpcProtocol(version)
          : product === "antigravity"
            ? new AntigravityProtocol()
            : product === "claude-code-cli"
              ? new ClaudeCodeProtocol(version)
              : product === "grok-build"
                ? new GrokBuildProtocol(version)
                : agentFail("host_capability_missing");
    transport.onMessage((message) => {
      this.receive(message);
    });
    transport.onClose((exitCode) => {
      this.ended = true;
      const final =
        this.protocol instanceof ClaudeCodeProtocol
          ? this.protocol.finished(exitCode ?? null)
          : this.protocol.disconnected();
      this.finish(
        final.type === "settled" ? this.resultStatus(final.code) : "unknown",
      );
      this.rejectPending("host_disconnected");
    });
  }
  async initialize(cwd: string, authentication: {requestedModel?:string|null;codexApiKey?:string;grokApiKey?:boolean} = {}) {
    if (this.initialized || this.ended) agentFail("illegal_transition");
    kernelText(cwd, 4096);
    if (this.protocol instanceof CodexProtocol) {
      await this.request(this.protocol.initialize());
      this.transport.write({ method: "initialized", params: {} });
      if(authentication.codexApiKey)await this.request(this.protocol.authenticateApiKey(authentication.codexApiKey));
      await this.request(this.protocol.start(cwd,authentication.requestedModel??undefined));
    } else if (this.protocol instanceof PiRpcProtocol) {
      await this.request(this.protocol.command("get_state"));
    } else if (this.protocol instanceof GrokBuildProtocol) {
      await this.request(this.protocol.initialize());
      if(authentication.grokApiKey)await this.request(this.protocol.authenticateApiKey());
      await this.request(this.protocol.start(cwd));
    } else if (this.protocol instanceof ClaudeCodeProtocol) {
      this.protocol.start(cwd);
      await this.request(this.protocol.initialize());
    }
    this.initialized = true;
  }
  turn(
    text: string,
    beforeWrite: () => void = () => {
      /* Optional dispatch observer. */
    },
    onSent: () => void = () => {
      /* Optional transport observer. */
    },
  ): Promise<HostTurnResult> {
    kernelText(text, 262144);
    if (!this.initialized || this.active || this.ended || this.cancelling)
      agentFail("illegal_transition");
    const message =
      this.protocol instanceof PiRpcProtocol
        ? this.protocol.command("prompt", { message: text })
        : this.protocol.prompt(text);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.protocol.disconnected();
        this.finish("unknown");
        this.transport.terminate();
      }, this.timeoutMs);
      this.active = { resolve, text: "", usage: [], timer };
      try {
        beforeWrite();
        this.transport.write(message);
        onSent();
        if (this.protocol instanceof ClaudeCodeProtocol) this.transport.end();
      } catch (error) {
        clearTimeout(timer);
        this.active = undefined;
        reject(error instanceof Error ? error : Error("host_io_failed"));
      }
    });
  }
  steer(text: string) {
    if (!this.active || this.cancelling) agentFail("illegal_transition");
    if (
      !(this.protocol instanceof CodexProtocol) &&
      !(this.protocol instanceof PiRpcProtocol)
    )
      return { status: "unsupported" as const };
    const message =
      this.protocol instanceof CodexProtocol
        ? this.protocol.steer(text)
        : this.protocol.command("steer", { message: text });
    this.transport.write(message);
    return { status: "requested" as const };
  }
  cancel() {
    if (!this.active || this.cancelling)
      return { status: "requested" as const };
    this.cancelling = true;
    try {
      if (this.protocol instanceof PiRpcProtocol)
        for (const message of this.protocol.cancel())
          this.transport.write(message);
      else if (this.protocol instanceof CodexProtocol)
        this.transport.write(this.protocol.interrupt());
      else if (
        this.protocol instanceof ClaudeCodeProtocol ||
        this.protocol instanceof GrokBuildProtocol
      )
        this.transport.write(this.protocol.interrupt());
      // Antigravity has no control-response protocol. EOF waits for current work.
      else this.transport.end();
    } catch {
      /* Missing turn identity cannot be substituted with a guessed id. */
    }
    this.stopTimer = setTimeout(() => {
      this.finish("unknown");
      this.transport.terminate();
    }, 3000);
    return { status: "requested" as const };
  }
  events() {
    return [...this.observations];
  }
  dispose() {
    if (this.stopTimer) clearTimeout(this.stopTimer);
    this.finish("unknown");
    this.rejectPending("host_disconnected");
    if (!this.ended) {
      this.ended = true;
      this.transport.end();
      this.transport.terminate();
    }
  }
  private receive(wire: Wire) {
    if (this.ended) return;
    try {
      const observations = this.protocol.receive(wire);
      for (const observation of observations) {
        if (observation.reply) this.transport.write(observation.reply);
        // A bounded in-memory projection only: no raw event or reasoning storage.
        if (this.observations.length === 128) this.observations.shift();
        this.observations.push(observation);
        if (observation.type === "text" && this.active) {
          this.active.text = observation.replace
            ? (observation.text ?? "")
            : this.active.text + (observation.text ?? "");
          if (Buffer.byteLength(this.active.text) > 262144)
            agentFail("output_limit_exceeded");
        }
        if (observation.type === "usage" && this.active) {
          if (this.active.usage.length >= 256)
            agentFail("queue_limit_exceeded");
          this.active.usage.push(observation);
        }
        if (observation.type === "error") this.finish("failed");
        if (
          observation.type === "settled" ||
          observation.type === "turn_completed"
        ) {
          if (!(
            this.protocol instanceof ClaudeCodeProtocol &&
            observation.type === "turn_completed"
          ))
            this.finish(this.resultStatus(observation.code));
        }
      }
      const response =
        wire.type === "control_response" &&
        wire.response &&
        typeof wire.response === "object"
          ? (wire.response as Wire)
          : undefined;
      const responseId = response?.request_id ?? wire.id;
      if (responseId !== undefined && wire.method === undefined) {
        if (typeof responseId !== "string" && typeof responseId !== "number")
          agentFail("adapter_protocol_error");
        const pending = this.pending.get(String(responseId));
        if (pending) {
          clearTimeout(pending.timer);
          this.pending.delete(String(responseId));
          if (
            wire.error ||
            wire.success === false ||
            response?.subtype === "error"
          )
            pending.reject(Error("host_command_rejected"));
          else pending.resolve();
        }
      }
    } catch {
      this.finish("unknown");
      this.rejectPending("adapter_protocol_error");
      this.ended = true;
      this.transport.terminate();
    }
  }
  private request(message: Wire): Promise<void> {
    return new Promise((resolve, reject) => {
      const key = String(message.request_id ?? message.id);
      const timer = setTimeout(() => {
        this.pending.delete(key);
        reject(Error("host_probe_timeout"));
      }, 15000);
      this.pending.set(key, { resolve, reject, timer });
      try {
        this.transport.write(message);
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(key);
        reject(error instanceof Error ? error : Error("host_io_failed"));
      }
    });
  }
  private rejectPending(code: string) {
    for (const item of this.pending.values()) {
      clearTimeout(item.timer);
      item.reject(Error(code));
    }
    this.pending.clear();
  }
  private resultStatus(code = "completed"): HostTurnResult["status"] {
    return ["completed", "SUCCESS"].includes(code)
      ? this.cancelling
        ? "cancelled"
        : "completed"
      : ["interrupted", "cancelled", "CANCELED", "INTERRUPTED"].includes(code)
        ? "cancelled"
        : ["failed", "ERROR", "INVALID"].includes(code)
          ? "failed"
          : "unknown";
  }
  private finish(status: HostTurnResult["status"]) {
    const active = this.active;
    if (!active) return;
    this.active = undefined;
    if (status === "unknown" || status === "failed" || status === "cancelled") {
      this.ended = true;
      this.transport.terminate();
    }
    clearTimeout(active.timer);
    if (this.stopTimer) clearTimeout(this.stopTimer);
    active.resolve({
      text: active.text,
      sessionId: this.sessionId ?? "unknown",
      status,
      usage: active.usage,
    });
  }
}
