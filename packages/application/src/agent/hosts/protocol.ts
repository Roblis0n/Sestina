import { agentFail, agentId, agentInt, kernelText } from "@sestina/core";
import { handoffCapabilities, type HostCapabilities } from "../host-adapter.js";
export type HostProduct =
  | "chatgpt-desktop"
  | "codex-app"
  | "codex-cli"
  | "antigravity"
  | "pi-cli"
  | "claude-code-cli"
  | "grok-build";
export type Wire = Record<string, unknown>;
export interface HostObservation {
  type:
    | "accepted"
    | "started"
    | "text"
    | "usage"
    | "turn_completed"
    | "settled"
    | "approval_denied"
    | "error"
    | "unknown";
  text?: string;
  code?: string;
  sessionId?: string;
  turnId?: string;
  tokens?: number | null;
  mode?: "delta" | "cumulative";
  sequence?: number;
  reply?: Wire;
  /** Whole current-turn public response, replacing previously streamed fragments. */
  replace?: boolean;
}
function object(v: unknown): Wire {
  if (!v || typeof v !== "object" || Array.isArray(v))
    agentFail("adapter_protocol_error");
  return v as Wire;
}
function tokens(v: unknown): number | null {
  if (v === undefined || v === null) return null;
  agentInt(v);
  return v;
}
/** LF byte framing only. Vendor schemas are deliberately parsed separately. */
export class HostJsonLines {
  private pending = Buffer.alloc(0);
  private closed = false;
  constructor(
    private readonly maxBytes = 1048576,
    private readonly maxFrames = 64,
  ) {
    if (
      !Number.isSafeInteger(maxBytes) ||
      maxBytes < 1 ||
      maxBytes > 1048576 ||
      !Number.isSafeInteger(maxFrames) ||
      maxFrames < 1 ||
      maxFrames > 256
    )
      agentFail("invalid_record");
  }
  /** Consume all complete input, using bounded batches independent of OS chunks. */
  *read(bytes: Uint8Array): Generator<Wire> {
    let batch = this.push(bytes);
    while (batch.length) {
      yield* batch;
      batch = this.push(new Uint8Array(0));
    }
  }
  /** One bounded batch; callers must drain complete buffered frames (or use read). */
  push(bytes: Uint8Array): Wire[] {
    if (this.closed) agentFail("stream_closed");
    if (this.pending.length + bytes.byteLength > this.maxBytes * this.maxFrames)
      agentFail("queue_limit_exceeded");
    this.pending = Buffer.concat([this.pending, bytes]);
    const result: Wire[] = [];
    for (;;) {
      const lf = this.pending.indexOf(10);
      if (lf < 0) break;
      if (lf > this.maxBytes) agentFail("frame_too_large");
      if (result.length >= this.maxFrames) break;
      const line = this.pending.subarray(0, lf);
      this.pending = this.pending.subarray(lf + 1);
      if (!line.length) continue;
      try {
        result.push(
          object(
            JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(line)),
          ),
        );
      } catch {
        agentFail("adapter_protocol_error");
      }
    }
    if (this.pending.length > this.maxBytes && this.pending.indexOf(10) < 0)
      agentFail("frame_too_large");
    return result;
  }
  end() {
    this.closed = true;
    if (this.pending.length) agentFail("incomplete_frame");
  }
}
export const HOST_PROTOCOL_VERSIONS: Partial<
  Record<HostProduct, readonly string[]>
> = {
  "codex-cli": ["0.155.0-alpha.16.4", "0.159.0-alpha.7"],
  "pi-cli": ["0.84.4", "0.87.0", "0.99.1", "1.12.0"],
  antigravity: ["1.2.11"],
  "claude-code-cli": ["2.1.285"],
  "grok-build": ["1.0.44"],
};
export function hostProfile(product: HostProduct, version: string | null) {
  const capabilities = handoffCapabilities();
  const desktop = product === "chatgpt-desktop" || product === "codex-app";
  const known =
    HOST_PROTOCOL_VERSIONS[product]?.includes(version ?? "") ?? false;
  if (!desktop) {
    for (const key of [
      "start",
      "events",
      "steer",
      "cancel",
      "resume",
      "usage",
    ] as const)
      capabilities[key] = {
        support: known ? "supported" : "unknown",
        evidence: known ? "probed_synthetic" : "documented",
        version: version ?? "unknown",
        testEvidence: "tests/agent-cycle/host-managed-lifecycle.test.ts",
      };
  }
  if (product === "antigravity") {
    capabilities.steer.support = "unsupported";
    capabilities.cancel.support = "unsupported";
  }
  if (product === "claude-code-cli") capabilities.steer.support = "unsupported";
  return {
    product,
    version,
    platform: process.platform,
    observedAt: "2026-09-30",
    mode: known ? ("supervised_host" as const) : ("handoff" as const),
    capabilities,
    modelValidation: "not_run" as const,
    controlledExecution: false,
    credentialOwner: "external_host" as const,
    recipient: "host_managed_unknown" as const,
    executionEvidence: "not_run" as const,
  };
}
export class CodexProtocol {
  state: "idle" | "running" | "cancel_requested" | "settled" | "unknown" =
    "idle";
  private serial = 0;
  private pending = new Map<number, string>();
  private session: string | null = null;
  private turn: string | null = null;
  get sessionId() {
    return this.session;
  }
  constructor(readonly version: string) {
    if (
      hostProfile("codex-cli", version).capabilities.start.support !==
      "supported"
    )
      agentFail("host_version_unsupported");
  }
  request(method: string, params: Wire = {}) {
    const id = ++this.serial;
    this.pending.set(id, method);
    return { id, method, params };
  }
  initialize() {
    return this.request("initialize", {
      clientInfo: { name: "sestina", version: "0.2.0" },
      capabilities: { experimentalApi: false },
    });
  }
  bindSession(sessionId: string) {
    agentId(sessionId);
    if (sessionId === "latest") agentFail("host_session_mismatch");
    this.session = sessionId;
  }
  authenticateApiKey(apiKey: string) {
    kernelText(apiKey, 16384);
    return this.request("account/login/start", { type: "apiKey", apiKey });
  }
  start(cwd: string, model?: string) {
    return this.request("thread/start", {
      ...(model ? { model } : {}),
      cwd,
      approvalPolicy: "untrusted",
      sandbox: "read-only",
      ephemeral: true,
    });
  }
  prompt(text: string) {
    kernelText(text, 262144);
    if (
      !this.session ||
      this.state === "cancel_requested" ||
      this.state === "unknown"
    )
      agentFail("host_session_mismatch");
    this.state = "running";
    return this.request("turn/start", {
      threadId: this.session,
      input: [{ type: "text", text }],
    });
  }
  steer(text: string) {
    kernelText(text, 262144);
    if (!this.turn || this.state !== "running") agentFail("illegal_transition");
    return this.request("turn/steer", {
      threadId: this.session,
      expectedTurnId: this.turn,
      input: [{ type: "text", text }],
    });
  }
  interrupt() {
    if (!this.turn) agentFail("illegal_transition");
    this.state = "cancel_requested";
    return this.request("turn/interrupt", {
      threadId: this.session,
      turnId: this.turn,
    });
  }
  resume(sessionId: string, ownedSessionId: string) {
    if (sessionId !== ownedSessionId || sessionId === "latest")
      agentFail("host_session_mismatch");
    this.bindSession(sessionId);
    return this.request("thread/resume", { threadId: sessionId });
  }
  receive(raw: unknown): HostObservation[] {
    const v = object(raw);
    if (v.id !== undefined && v.method === undefined) {
      const method = this.pending.get(Number(v.id));
      if (!method) agentFail("adapter_protocol_error");
      this.pending.delete(Number(v.id));
      if (v.error) return [{ type: "error", code: "host_command_rejected" }];
      if (
        method === "account/login/start" &&
        object(v.result).type !== "apiKey"
      )
        agentFail("host_authentication_unavailable");
      if (method === "thread/start" || method === "thread/resume")
        this.bindSession(String(object(object(v.result).thread).id));
      if (method === "turn/start" && object(v.result).turn) {
        const turn = object(object(v.result).turn);
        agentId(turn.id);
        this.turn = turn.id;
      }
      return [{ type: "accepted", sessionId: this.session ?? undefined }];
    }
    const method = String(v.method),
      p = object(v.params ?? {});
    if (p.threadId !== undefined && p.threadId !== this.session)
      agentFail("host_session_mismatch");
    if (p.turnId !== undefined && this.turn && p.turnId !== this.turn)
      agentFail("host_session_mismatch");
    if (v.id !== undefined) {
      // TaskGrant exposes no arbitrary shell/file/network tool. Every such request
      // is outside its tool set; session-wide approvals are never returned.
      const reply =
        method === "item/commandExecution/requestApproval" ||
        method === "item/fileChange/requestApproval"
          ? { id: v.id, result: { decision: "decline" } }
          : {
              id: v.id,
              error: { code: -32601, message: "Unsupported authority request" },
            };
      return [{ type: "approval_denied", reply }];
    }
    if (method === "turn/started") {
      this.turn = String(object(p.turn).id);
      agentId(this.turn);
      if (this.state !== "cancel_requested") this.state = "running";
      return [{ type: "started", turnId: this.turn }];
    }
    if (method === "turn/completed") {
      const turn = object(p.turn);
      if (turn.id !== this.turn) agentFail("host_session_mismatch");
      if (!["completed", "interrupted", "failed"].includes(String(turn.status)))
        agentFail("adapter_protocol_error");
      this.state = "settled";
      return [{ type: "settled", code: String(turn.status) }];
    }
    if (method === "item/agentMessage/delta") {
      kernelText(p.delta, 262144, true);
      return [{ type: "text", text: p.delta }];
    }
    if (method === "item/completed") {
      const item = object(p.item);
      if (item.type !== "agentMessage") return [];
      if (item.phase !== undefined && item.phase !== "final_answer") return [];
      kernelText(item.text, 262144, true);
      return [{ type: "text", text: item.text, replace: true }];
    }
    if (method === "thread/tokenUsage/updated") {
      const usage = object(p.tokenUsage);
      return [
        {
          type: "usage",
          sessionId: this.session ?? undefined,
          mode: "cumulative",
          tokens: tokens(object(usage.total).totalTokens),
          sequence: ++this.usageSequence,
        },
      ];
    }
    if (method === "error")
      return [{ type: "error", code: "host_execution_error" }];
    // Reasoning, raw tool output and all unrelated notifications are discarded.
    return [];
  }
  private usageSequence = 0;
  disconnected(): HostObservation {
    if (this.state !== "settled") this.state = "unknown";
    return {
      type: this.state === "settled" ? "settled" : "unknown",
      code: "host_disconnected",
    };
  }
}
export class PiRpcProtocol {
  state: "idle" | "running" | "cancel_requested" | "settled" | "unknown" =
    "idle";
  private serial = 0;
  private outcome: "completed" | "failed" | "cancelled" | "unknown" = "unknown";
  private pending = new Map<string, string>();
  sessionId: string | null = null;
  constructor(readonly version: string) {
    if (
      hostProfile("pi-cli", version).capabilities.start.support !== "supported"
    )
      agentFail("host_version_unsupported");
  }
  command(
    type:
      | "get_state"
      | "get_session_stats"
      | "prompt"
      | "steer"
      | "follow_up"
      | "clear_queue"
      | "switch_session"
      | "abort",
    fields: Wire = {},
  ) {
    if (["prompt", "steer", "follow_up"].includes(type)) {
      kernelText(fields.message, 262144);
      if (this.state === "cancel_requested" || this.state === "unknown")
        agentFail("illegal_transition");
      this.state = "running";
      if (type === "prompt") this.outcome = "unknown";
    }
    const id = `rpc-${++this.serial}`;
    this.pending.set(id, type);
    return { ...fields, id, type };
  }
  cancel() {
    this.state = "cancel_requested";
    return [this.command("clear_queue"), this.command("abort")];
  }
  resume(sessionPath: string, ownedPath: string, sessionId: string) {
    kernelText(sessionPath, 4096);
    agentId(sessionId);
    if (
      sessionPath !== ownedPath ||
      sessionPath === "latest" ||
      this.state === "running" ||
      this.state === "cancel_requested"
    )
      agentFail("host_session_mismatch");
    this.sessionId = sessionId;
    return this.command("switch_session", { sessionPath });
  }
  receive(raw: unknown): HostObservation[] {
    const v = object(raw);
    if (v.type === "response") {
      const command = this.pending.get(String(v.id));
      if (!command || command !== v.command)
        agentFail("adapter_protocol_error");
      this.pending.delete(String(v.id));
      if (v.success !== true)
        return [{ type: "error", code: "host_command_rejected" }];
      if (command === "switch_session" && object(v.data).cancelled !== false)
        return [{ type: "error", code: "host_session_switch_cancelled" }];
      if (command === "get_state") {
        const d = object(v.data);
        agentId(d.sessionId);
        if (this.sessionId && this.sessionId !== d.sessionId)
          agentFail("host_session_mismatch");
        this.sessionId = d.sessionId;
      }
      return [{ type: "accepted" }];
    }
    if (v.type === "agent_start") {
      if (this.state !== "cancel_requested") this.state = "running";
      this.outcome = "unknown";
      return [{ type: "started" }, { type: "text", text: "", replace: true }];
    }
    if (v.type === "message_start" && object(v.message).role === "assistant") {
      this.outcome = "unknown";
      return [{ type: "text", text: "", replace: true }];
    }
    if (v.type === "agent_settled") {
      const code =
        this.state === "cancel_requested" ? "cancelled" : this.outcome;
      this.state = "settled";
      return [{ type: "settled", code }];
    }
    if (v.type === "message_update") {
      const e = object(v.assistantMessageEvent);
      if (e.type === "text_delta") {
        kernelText(e.delta, 262144, true);
        return [{ type: "text", text: e.delta }];
      }
    }
    if (v.type === "message_end") {
      const m = object(v.message);
      if (m.role === "assistant") {
        this.outcome =
          m.stopReason === "stop"
            ? "completed"
            : m.stopReason === "aborted"
              ? "cancelled"
              : ["error", "length"].includes(String(m.stopReason))
                ? "failed"
                : "unknown";
        const observations: HostObservation[] = [];
        if (Array.isArray(m.content)) {
          const text = m.content
            .map((raw) => object(raw))
            .filter((part) => part.type === "text")
            .map((part) => {
              kernelText(part.text, 262144, true);
              return part.text;
            })
            .join("");
          kernelText(text, 262144, true);
          observations.push({ type: "text", text, replace: true });
        }
        observations.push({
          type: "usage",
          mode: "delta",
          sessionId: this.sessionId ?? undefined,
          sequence: ++this.usageSequence,
          tokens: tokens(m.usage ? object(m.usage).totalTokens : null),
        });
        return observations;
      }
    }
    return [];
  }
  private usageSequence = 0;
  disconnected(): HostObservation {
    if (this.state !== "settled") this.state = "unknown";
    return {
      type: this.state === "settled" ? "settled" : "unknown",
      code: "host_disconnected",
    };
  }
}
export class AntigravityProtocol {
  private session: string | null = null;
  private running = false;
  state: "idle" | "running" | "cancel_requested" | "settled" | "unknown" =
    "idle";
  get sessionId() {
    return this.session;
  }
  prompt(text: string) {
    kernelText(text, 262144);
    if (this.running) agentFail("waiting_execution_boundary");
    this.running = true;
    this.state = "running";
    return { event: "user", message: { content: text } };
  }
  receive(raw: unknown): HostObservation[] {
    const v = object(raw);
    if (v.event === "init") {
      agentId(v.conversation_id);
      if (this.session && this.session !== v.conversation_id)
        agentFail("host_session_mismatch");
      this.session = v.conversation_id;
      return [{ type: "accepted", sessionId: this.session }];
    }
    if (!["step_update", "result"].includes(String(v.event)))
      agentFail("adapter_protocol_error");
    const p = object(v[String(v.event)]);
    if (!this.session || p.conversation_id !== this.session)
      agentFail("host_session_mismatch");
    if (v.event === "step_update") {
      if (p.step_type !== "agent_response" || p.text_delta === undefined)
        return [];
      kernelText(p.text_delta, 262144, true);
      return [{ type: "text", text: p.text_delta }];
    }
    agentInt(p.num_turns);
    kernelText(p.response, 262144, true);
    if (
      ![
        "SUCCESS",
        "ERROR",
        "CANCELED",
        "INTERRUPTED",
        "INVALID",
        "WAITING",
        "RUNNING",
      ].includes(String(p.status))
    )
      agentFail("adapter_protocol_error");
    this.running = false;
    this.state = [
      "SUCCESS",
      "ERROR",
      "CANCELED",
      "INTERRUPTED",
      "INVALID",
    ].includes(String(p.status))
      ? "settled"
      : "unknown";
    return [
      { type: "text", text: p.response, replace: true },
      {
        type: "usage",
        mode: "cumulative",
        sessionId: this.session,
        sequence: p.num_turns,
        tokens: tokens(p.usage ? object(p.usage).total_tokens : null),
      },
      { type: "turn_completed", code: String(p.status) },
    ];
  }
  disconnected(): HostObservation {
    return { type: "unknown", code: "cancel_unconfirmed" };
  }
}
export type HostCapabilityMap = HostCapabilities;

export { ClaudeCodeProtocol, GrokBuildProtocol } from "./extended-protocols.js";
