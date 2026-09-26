import { describe, it, expect } from "vitest";
import {
  HostJsonLines,
  CodexProtocol,
  PiRpcProtocol,
  AntigravityProtocol,
  hostProfile,
} from "@sestina/application";

describe("versioned external Host protocols (W12–W14)", () => {
  it("separates desktop identities and fails closed for unknown versions", () => {
    expect(hostProfile("chatgpt-desktop", "1").capabilities.start.support).toBe(
      "unsupported",
    );
    expect(hostProfile("codex-app", "1").capabilities.start.support).toBe(
      "unsupported",
    );
    expect(hostProfile("codex-cli", "99.1").capabilities.start.support).toBe(
      "unknown",
    );
    expect(hostProfile("pi-cli", "0.84.4").capabilities.start.support).toBe(
      "supported",
    );
    expect(
      hostProfile("pi-cli", "0.84.4").capabilities.permissions.support,
    ).toBe("unsupported");
  });
  it("frames vendor JSONL independently, including split UTF8 and unicode separators", () => {
    const stream = new HostJsonLines();
    const bytes = Buffer.from('{"event":"init","text":"甲\u2028乙"}\n');
    expect(stream.push(bytes.subarray(0, 25))).toEqual([]);
    expect(stream.push(bytes.subarray(25))[0]?.text).toBe("甲\u2028乙");
    expect(() => new HostJsonLines(4).push(Buffer.from("12345"))).toThrow();
    stream.push(Buffer.from('{"partial":'));
    expect(() => stream.end()).toThrow();
  });
  it("correlates Codex ack, rejects approvals and does not equate interrupt ack with stopped", () => {
    const p = new CodexProtocol("0.155.0-alpha.16.4");
    const init = p.initialize();
    expect(
      p.receive({ id: init.id, result: { userAgent: "codex" } })[0]?.type,
    ).toBe("accepted");
    p.bindSession("thread-owned");
    p.receive({
      method: "turn/started",
      params: { threadId: "thread-owned", turn: { id: "turn-1" } },
    });
    const stop = p.interrupt();
    p.receive({ id: stop.id, result: {} });
    expect(p.state).toBe("cancel_requested");
    expect(
      p.receive({
        id: 77,
        method: "item/commandExecution/requestApproval",
        params: { threadId: "thread-owned", turnId: "turn-1" },
      })[0]?.reply,
    ).toEqual({ id: 77, result: { decision: "decline" } });
    expect(p.disconnected().type).toBe("unknown");
    expect(() =>
      p.receive({
        method: "turn/completed",
        params: {
          threadId: "other",
          turn: { id: "turn-1", status: "completed" },
        },
      }),
    ).toThrow();
  });
  it("waits for Pi settled, correlates IDs, and clears queued work before abort", () => {
    const p = new PiRpcProtocol("0.84.4");
    const request = p.command("prompt", { message: "synthetic" });
    p.receive({
      type: "response",
      id: request.id,
      command: "prompt",
      success: true,
    });
    p.receive({ type: "agent_end", willRetry: false, messages: [] });
    expect(p.state).toBe("running");
    expect(p.cancel().map((c) => c.type)).toEqual(["clear_queue", "abort"]);
    expect(p.receive({ type: "agent_settled" })[0]?.type).toBe("settled");
    expect(() =>
      p.receive({
        type: "response",
        id: "foreign",
        command: "prompt",
        success: true,
      }),
    ).toThrow();
  });
  it("Pi resumes only the explicitly owned session and reports a cancelled switch", () => {
    const p = new PiRpcProtocol("0.84.4");
    expect(() => p.resume("latest", "owned.jsonl", "owned-id")).toThrow();
    const request = p.resume("owned.jsonl", "owned.jsonl", "owned-id");
    expect(
      p.receive({
        type: "response",
        id: request.id,
        command: "switch_session",
        success: true,
        data: { cancelled: true },
      }),
    ).toEqual([{ type: "error", code: "host_session_switch_cancelled" }]);
  });
  it("Antigravity result is a round boundary, cumulative usage retains session identity", () => {
    const p = new AntigravityProtocol();
    p.receive({ event: "init", conversation_id: "owned", init: {} });
    const a = p.receive({
      event: "result",
      result: {
        conversation_id: "owned",
        status: "SUCCESS",
        response: "A",
        num_turns: 1,
        usage: { total_tokens: 100 },
      },
    });
    const b = p.receive({
      event: "result",
      result: {
        conversation_id: "owned",
        status: "SUCCESS",
        response: "B",
        num_turns: 2,
        usage: { total_tokens: 160 },
      },
    });
    expect(a.find((e) => e.type === "usage")).toMatchObject({
      mode: "cumulative",
      tokens: 100,
      sessionId: "owned",
      sequence: 1,
    });
    expect(b.find((e) => e.type === "usage")).toMatchObject({
      mode: "cumulative",
      tokens: 160,
      sequence: 2,
    });
    expect(p.prompt("next")).toEqual({
      event: "user",
      message: { content: "next" },
    });
    expect(p.disconnected().type).toBe("unknown");
    expect(() => p.receive({ type: "control_response" })).toThrow();
  });
});
