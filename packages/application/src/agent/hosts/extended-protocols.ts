import { randomUUID } from "node:crypto";
import { isAbsolute } from "node:path";
import { agentFail, agentId, agentInt, kernelText } from "@sestina/core";
import { HostJsonLines, type HostObservation, type Wire } from "./protocol.js";

type State = "idle" | "running" | "cancel_requested" | "settled" | "unknown";
type Terminal = "completed" | "cancelled" | "failed";

function object(value: unknown): Wire {
  if (!value || typeof value !== "object" || Array.isArray(value))
    agentFail("adapter_protocol_error");
  return value as Wire;
}
function identifier(value: unknown): string {
  agentId(value);
  if (value === "latest") agentFail("host_session_mismatch");
  return value;
}
function workingDirectory(value: unknown): string {
  kernelText(value, 4096);
  if (!isAbsolute(value) || value.includes("\0"))
    agentFail("adapter_protocol_error");
  return value;
}
function count(value: unknown): number | null {
  if (value === undefined || value === null) return null;
  agentInt(value);
  return value;
}

/** Protocol parsing only. This is not an execution sandbox or an authority grant. */
abstract class JsonLinesProtocol {
  state: State = "idle";
  sessionId: string | null = null;
  protected readonly frames = new HostJsonLines();
  protected closed = false;
  protected terminal: Terminal | null = null;
  protected sequence = 0;

  protected assertOpen() {
    if (this.closed || this.state === "unknown")
      agentFail("illegal_transition");
  }
  protected correlateSession(value: unknown) {
    const id = identifier(value);
    if (!this.sessionId || id !== this.sessionId)
      agentFail("host_session_mismatch");
    return id;
  }
  protected bindSession(value: unknown) {
    const id = identifier(value);
    if (this.sessionId && id !== this.sessionId)
      agentFail("host_session_mismatch");
    this.sessionId = id;
  }
  protected abstract parse(raw: unknown): HostObservation[];
  receive(raw: unknown): HostObservation[] {
    this.assertOpen();
    try {
      return this.parse(raw);
    } catch (error) {
      this.state = "unknown";
      throw error;
    }
  }
  receiveBytes(bytes: Uint8Array): HostObservation[] {
    this.assertOpen();
    try {
      const observations: HostObservation[] = [];
      for (const frame of this.frames.read(bytes))
        observations.push(...this.receive(frame));
      return observations;
    } catch (error) {
      this.state = "unknown";
      throw error;
    }
  }
  disconnected(): HostObservation {
    this.closed = true;
    try {
      this.frames.end();
    } catch {
      this.state = "unknown";
    }
    if (this.state !== "settled") this.state = "unknown";
    return {
      type: this.state === "settled" ? "settled" : "unknown",
      code:
        this.state === "settled"
          ? (this.terminal ?? "completed")
          : "host_disconnected",
      sessionId: this.sessionId ?? undefined,
    };
  }
}

/**
 * Claude Code 2.1.285 stream-json/control protocol.
 * Sources: code.claude.com/docs/en/{headless,cli-reference,agent-sdk/permissions}
 * and anthropics/claude-agent-sdk-python _internal/query.py (2026-09-30).
 * One submitted prompt per managed process. A result ends a turn, not a process.
 */
export class ClaudeCodeProtocol extends JsonLinesProtocol {
  private serial = 0;
  private readonly pending = new Map<string, string>();
  private initialized = false;
  private submitted = false;
  private turnId: string | null = null;
  private resultSeen = false;
  private readonly backgroundTasks = new Set<string>();

  constructor(readonly version: string) {
    super();
    if (version !== "2.1.285") agentFail("host_version_unsupported");
  }
  /** The caller must provide isolated cwd/config and verified execution limits. */
  launchArgs(): string[] {
    return [
      "-p",
      "--input-format",
      "stream-json",
      "--output-format",
      "stream-json",
      "--verbose",
      "--include-partial-messages",
      "--tools",
      "",
      "--disallowedTools",
      "*",
      "--strict-mcp-config",
      "--mcp-config",
      '{"mcpServers":{}}',
      "--setting-sources=",
      "--disable-slash-commands",
      "--permission-mode",
      "dontAsk",
      "--permission-prompts",
      "none",
    ];
  }
  private control(subtype: string, fields: Wire = {}): Wire {
    const request_id = `claude-${++this.serial}`;
    this.pending.set(request_id, subtype);
    return {
      type: "control_request",
      request_id,
      request: { ...fields, subtype },
    };
  }
  initialize(): Wire {
    this.assertOpen();
    if (this.initialized || this.pending.size) agentFail("illegal_transition");
    return this.control("initialize", { hooks: null });
  }
  start(cwd: string): undefined {
    this.assertOpen();
    workingDirectory(cwd);
    return undefined;
  }
  prompt(text: string): Wire {
    this.assertOpen();
    kernelText(text, 262144);
    if (!this.initialized || this.submitted) agentFail("illegal_transition");
    this.submitted = true;
    this.turnId = randomUUID();
    this.state = "running";
    return {
      type: "user",
      uuid: this.turnId,
      parent_tool_use_id: null,
      ...(this.sessionId ? { session_id: this.sessionId } : {}),
      message: { role: "user", content: text },
    };
  }
  interrupt(): Wire {
    this.assertOpen();
    if (this.state !== "running" || !this.submitted)
      agentFail("illegal_transition");
    this.state = "cancel_requested";
    return this.control("interrupt");
  }
  cancel(): Wire {
    return this.interrupt();
  }
  /** Startup metadata only: never write this object to the child's stdin. */
  resume(sessionId: string, ownedSessionId: string): Wire {
    this.assertOpen();
    if (this.submitted || sessionId !== ownedSessionId)
      agentFail("host_session_mismatch");
    this.bindSession(sessionId);
    return { resumeArgs: ["--resume", sessionId] };
  }
  protected parse(raw: unknown): HostObservation[] {
    const value = object(raw);
    if (value.type === "control_response") {
      const response = object(value.response);
      const id = identifier(response.request_id);
      const method = this.pending.get(id);
      if (!method || !["success", "error"].includes(String(response.subtype)))
        agentFail("adapter_protocol_error");
      this.pending.delete(id);
      if (response.subtype === "error") {
        this.state = "unknown";
        return [{ type: "error", code: "host_command_rejected" }];
      }
      if (method === "initialize") this.initialized = true;
      return [{ type: "accepted", sessionId: this.sessionId ?? undefined }];
    }
    if (value.type === "control_request") {
      const requestId = identifier(value.request_id);
      const request = object(value.request);
      const response: Wire =
        request.subtype === "can_use_tool"
          ? {
              subtype: "success",
              request_id: requestId,
              response: {
                behavior: "deny",
                message: "Outside this task's authority",
              },
            }
          : {
              subtype: "error",
              request_id: requestId,
              error: "Unsupported authority request",
            };
      return [
        {
          type: "approval_denied",
          reply: { type: "control_response", response },
        },
      ];
    }
    if (value.type === "control_cancel_request") return [];
    if (value.type === "system" && value.subtype === "init") {
      this.bindSession(value.session_id);
      return [{ type: "accepted", sessionId: this.sessionId ?? undefined }];
    }
    if (value.session_id !== undefined) this.correlateSession(value.session_id);
    if (value.type === "system") {
      if (value.subtype === "task_started") {
        this.backgroundTasks.add(identifier(value.task_id));
      } else if (
        value.subtype === "task_notification" ||
        value.subtype === "task_updated"
      ) {
        if (
          ["completed", "failed", "stopped", "cancelled"].includes(
            String(value.status),
          )
        )
          this.backgroundTasks.delete(identifier(value.task_id));
      }
      return [];
    }
    // Nested agent, thinking, tool payloads, and unknown event content never escape.
    if (
      value.parent_tool_use_id !== undefined &&
      value.parent_tool_use_id !== null
    )
      return [];
    if (value.type === "stream_event") {
      this.correlateSession(value.session_id);
      if (!this.submitted || this.resultSeen) agentFail("illegal_transition");
      const event = object(value.event);
      if (event.type !== "content_block_delta") return [];
      const delta = object(event.delta);
      if (delta.type !== "text_delta") return [];
      kernelText(delta.text, 262144, true);
      return [
        {
          type: "text",
          text: delta.text,
          sessionId: this.sessionId ?? undefined,
          turnId: this.turnId ?? undefined,
        },
      ];
    }
    if (value.type === "result") {
      this.correlateSession(value.session_id);
      if (!this.submitted || this.resultSeen) agentFail("illegal_transition");
      if (
        ![
          "success",
          "error_during_execution",
          "error_max_turns",
          "error_max_budget_usd",
          "error_max_structured_output_retries",
        ].includes(String(value.subtype))
      )
        agentFail("adapter_protocol_error");
      if (value.subtype === "success") kernelText(value.result, 262144, true);
      else if (value.result !== undefined && typeof value.result !== "string")
        agentFail("adapter_protocol_error");
      if (value.is_error !== undefined && typeof value.is_error !== "boolean")
        agentFail("adapter_protocol_error");
      this.resultSeen = true;
      this.terminal =
        value.subtype === "success" && value.is_error !== true
          ? "completed"
          : "failed";
      const observations: HostObservation[] = [];
      if (typeof value.result === "string") {
        kernelText(value.result, 262144, true);
        observations.push({
          type: "text",
          text: value.result,
          replace: true,
          sessionId: this.sessionId ?? undefined,
          turnId: this.turnId ?? undefined,
        });
      }
      let total: number | null = null;
      if (value.usage !== undefined) {
        const usage = object(value.usage);
        const input = count(usage.input_tokens),
          output = count(usage.output_tokens);
        const cacheRead = count(usage.cache_read_input_tokens),
          cacheCreate = count(usage.cache_creation_input_tokens);
        if (input !== null && output !== null) {
          total = input + output + (cacheRead ?? 0) + (cacheCreate ?? 0);
          agentInt(total);
        }
      }
      observations.push({
        type: "usage",
        tokens: total,
        mode: "cumulative",
        sequence: ++this.sequence,
        sessionId: this.sessionId ?? undefined,
      });
      observations.push({
        type: "turn_completed",
        code: this.terminal,
        sessionId: this.sessionId ?? undefined,
        turnId: this.turnId ?? undefined,
      });
      return observations;
    }
    if (
      ["assistant", "user", "rate_limit_event", "auth_status"].includes(
        String(value.type),
      )
    )
      return [];
    // Unknown notification metadata is ignored, never treated as terminal proof.
    if (typeof value.type !== "string") agentFail("adapter_protocol_error");
    return [];
  }
  /** Call only after clean stdout EOF and the owned process's exit event. */
  finished(exitCode: number | null): HostObservation {
    this.closed = true;
    let completeFrame = true;
    try {
      this.frames.end();
    } catch {
      completeFrame = false;
    }
    if (
      exitCode === 0 &&
      completeFrame &&
      this.resultSeen &&
      this.terminal &&
      !this.backgroundTasks.size &&
      this.state !== "unknown"
    ) {
      this.state = "settled";
      return {
        type: "settled",
        code: this.terminal,
        sessionId: this.sessionId ?? undefined,
      };
    }
    this.state = "unknown";
    return {
      type: "unknown",
      code: "host_exit_unconfirmed",
      sessionId: this.sessionId ?? undefined,
    };
  }
}

/** Grok Build 1.0.44, ACP v1. Authentication remains owned by the external host. */
export class GrokBuildProtocol extends JsonLinesProtocol {
  private serial = 0;
  private readonly pending = new Map<number, string>();
  private initialized = false;
  private readonly authMethods = new Set<string>();
  private loadSession = false;
  private loading = false;
  private cwd: string | null = null;
  private promptId: number | null = null;
  constructor(readonly version: string) {
    super();
    if (version !== "1.0.44") agentFail("host_version_unsupported");
  }
  private request(method: string, params: Wire): Wire {
    const id = ++this.serial;
    this.pending.set(id, method);
    return { jsonrpc: "2.0", id, method, params };
  }
  initialize(): Wire {
    this.assertOpen();
    if (this.initialized || this.pending.size) agentFail("illegal_transition");
    return this.request("initialize", {
      protocolVersion: 1,
      clientCapabilities: { fs: {}, terminal: false },
      clientInfo: { name: "sestina", version: "0.2.0" },
    });
  }
  authenticateApiKey(): Wire {
    this.assertOpen();
    if(!this.initialized||this.sessionId||this.pending.size||!this.authMethods.has("xai.api_key"))agentFail("host_authentication_unavailable");
    return this.request("authenticate",{methodId:"xai.api_key",_meta:{headless:true}});
  }
  start(cwd: string): Wire {
    this.assertOpen();
    if (!this.initialized || this.sessionId || this.pending.size)
      agentFail("illegal_transition");
    this.cwd = workingDirectory(cwd);
    return this.request("session/new", { cwd: this.cwd, mcpServers: [] });
  }
  prompt(text: string): Wire {
    this.assertOpen();
    kernelText(text, 262144);
    if (
      !this.initialized ||
      !this.sessionId ||
      this.loading ||
      this.pending.size ||
      this.state === "running" ||
      this.state === "cancel_requested"
    )
      agentFail("illegal_transition");
    this.state = "running";
    this.terminal = null;
    const request = this.request("session/prompt", {
      sessionId: this.sessionId,
      prompt: [{ type: "text", text }],
    });
    this.promptId = request.id as number;
    return request;
  }
  interrupt(): Wire {
    this.assertOpen();
    if (!this.sessionId || this.state !== "running" || this.promptId === null)
      agentFail("illegal_transition");
    this.state = "cancel_requested";
    // ACP cancellation is a notification. Only the prompt response confirms it.
    return {
      jsonrpc: "2.0",
      method: "session/cancel",
      params: { sessionId: this.sessionId },
    };
  }
  cancel(): Wire {
    return this.interrupt();
  }
  resume(sessionId: string, ownedSessionId: string, cwd?: string): Wire {
    this.assertOpen();
    if (cwd !== undefined) {
      const directory = workingDirectory(cwd);
      if (this.cwd !== null && this.cwd !== directory)
        agentFail("host_session_mismatch");
      this.cwd = directory;
    }
    if (
      sessionId !== ownedSessionId ||
      !this.initialized ||
      !this.loadSession ||
      !this.cwd ||
      this.pending.size ||
      this.state === "running" ||
      this.state === "cancel_requested"
    )
      agentFail("host_capability_missing");
    this.bindSession(sessionId);
    this.loading = true;
    return this.request("session/load", {
      sessionId,
      cwd: this.cwd,
      mcpServers: [],
    });
  }
  protected parse(raw: unknown): HostObservation[] {
    const value = object(raw);
    if (value.jsonrpc !== "2.0") agentFail("adapter_protocol_error");
    if (value.method !== undefined) {
      kernelText(value.method, 256);
      const params = object(value.params ?? {});
      if (params.sessionId !== undefined)
        this.correlateSession(params.sessionId);
      if (value.id !== undefined) {
        if (!(
          typeof value.id === "string" ||
          (typeof value.id === "number" && Number.isSafeInteger(value.id))
        ))
          agentFail("adapter_protocol_error");
        const reply =
          value.method === "session/request_permission"
            ? {
                jsonrpc: "2.0",
                id: value.id,
                result: { outcome: { outcome: "cancelled" } },
              }
            : {
                jsonrpc: "2.0",
                id: value.id,
                error: {
                  code: -32601,
                  message: "Unsupported authority request",
                },
              };
        return [{ type: "approval_denied", reply }];
      }
      if (value.method !== "session/update") return [];
      this.correlateSession(params.sessionId);
      const update = object(params.update);
      // Loading replays history; do not feed it into this task's new candidate.
      if (this.loading || this.promptId === null) return [];
      if (update.sessionUpdate === "agent_message_chunk") {
        const content = object(update.content);
        if (content.type !== "text") return [];
        kernelText(content.text, 262144, true);
        return [
          {
            type: "text",
            text: content.text,
            sessionId: this.sessionId ?? undefined,
          },
        ];
      }
      if (update.sessionUpdate === "usage_update") {
        // ACP 'used' is current context size, not billable cumulative token usage.
        count(update.used);
        count(update.size);
        return [
          {
            type: "usage",
            tokens: null,
            mode: "cumulative",
            sequence: ++this.sequence,
            sessionId: this.sessionId ?? undefined,
          },
        ];
      }
      return [];
    }
    if (typeof value.id !== "number" || !Number.isSafeInteger(value.id))
      agentFail("adapter_protocol_error");
    const method = this.pending.get(value.id);
    if (!method || (value.error !== undefined) === (value.result !== undefined))
      agentFail("adapter_protocol_error");
    this.pending.delete(value.id);
    if (value.error !== undefined) {
      object(value.error);
      this.state = "unknown";
      return [{ type: "error", code: "host_command_rejected" }];
    }
    const result = object(value.result);
    if (method === "initialize") {
      if (result.protocolVersion !== 1) agentFail("host_version_unsupported");
      this.loadSession =
        object(result.agentCapabilities ?? {}).loadSession === true;
      if(result.authMethods!==undefined){
        if(!Array.isArray(result.authMethods)||result.authMethods.length>16)agentFail("adapter_protocol_error");
        for(const method of result.authMethods){const auth=object(method);kernelText(auth.id,128);this.authMethods.add(auth.id);}
      }
      this.initialized = true;
    } else if (method === "session/new") {
      this.bindSession(result.sessionId);
    } else if (method === "session/load") {
      this.loading = false;
    } else if (method === "session/prompt") {
      if (value.id !== this.promptId) agentFail("host_session_mismatch");
      if (
        ![
          "end_turn",
          "max_tokens",
          "max_turn_requests",
          "refusal",
          "cancelled",
        ].includes(String(result.stopReason))
      )
        agentFail("adapter_protocol_error");
      this.promptId = null;
      this.terminal =
        result.stopReason === "end_turn"
          ? "completed"
          : result.stopReason === "cancelled"
            ? "cancelled"
            : "failed";
      this.state = "settled";
      return [
        {
          type: "settled",
          code: this.terminal,
          sessionId: this.sessionId ?? undefined,
        },
      ];
    }
    return [{ type: "accepted", sessionId: this.sessionId ?? undefined }];
  }
}
