import { describe, expect, it } from "vitest";
import { ClaudeCodeProtocol, GrokBuildProtocol } from "@sestina/application";

const session = "11111111-1111-4111-8111-111111111111";
const otherSession = "22222222-2222-4222-8222-222222222222";

function claude() {
  const p = new ClaudeCodeProtocol("2.1.285");
  const init = p.initialize();
  p.receive({
    type: "control_response",
    response: { subtype: "success", request_id: init.request_id, response: {} },
  });
  p.start("/synthetic/work");
  p.prompt("Summarize the approved synthetic context");
  p.receive({
    type: "system",
    subtype: "init",
    session_id: session,
    capabilities: [],
  });
  return p;
}

function grok(loadSession = false) {
  const p = new GrokBuildProtocol("1.0.44");
  const init = p.initialize();
  p.receive({
    jsonrpc: "2.0",
    id: init.id,
    result: { protocolVersion: 1, agentCapabilities: { loadSession } },
  });
  const start = p.start("/synthetic/work");
  p.receive({ jsonrpc: "2.0", id: start.id, result: { sessionId: session } });
  return p;
}

describe("W24/W25 closed external protocol boundaries", () => {
  it("Claude requires clean EOF, valid result, and completed observed background work", () => {
    expect(claude().finished(0)).toMatchObject({ type: "unknown" });
    const a = claude();
    a.receive({
      type: "result",
      subtype: "success",
      session_id: session,
      result: "Public",
    });
    expect(a.finished(1)).toMatchObject({ type: "unknown" });
    const b = claude();
    b.receive({
      type: "system",
      subtype: "task_started",
      session_id: session,
      task_id: "task-1",
    });
    b.receive({
      type: "result",
      subtype: "success",
      session_id: session,
      result: "Public",
    });
    expect(b.finished(0)).toMatchObject({ type: "unknown" });
    const c = claude();
    c.receive({
      type: "result",
      subtype: "success",
      session_id: session,
      result: "Public",
    });
    c.receiveBytes(Buffer.from('{"type":'));
    expect(c.finished(0)).toMatchObject({ type: "unknown" });
  });

  it("Claude rejects malformed successful results and future result subtypes", () => {
    const a = claude();
    expect(() =>
      a.receive({
        type: "result",
        subtype: "success",
        session_id: session,
        result: {},
      }),
    ).toThrow();
    expect(a.finished(0)).toMatchObject({ type: "unknown" });
    const b = claude();
    expect(() =>
      b.receive({
        type: "result",
        subtype: "error_future",
        session_id: session,
        result: "unknown",
      }),
    ).toThrow();
  });

  it("Grok resumes on a fresh initialized process without creating a new session", () => {
    const p = new GrokBuildProtocol("1.0.44");
    const init = p.initialize();
    p.receive({
      jsonrpc: "2.0",
      id: init.id,
      result: { protocolVersion: 1, agentCapabilities: { loadSession: true } },
    });
    expect(p.resume(session, session, "/synthetic/resume")).toMatchObject({
      method: "session/load",
      params: { sessionId: session, cwd: "/synthetic/resume" },
    });
  });

  it("Grok rejects a different session, future stop reason and unmatched response IDs", () => {
    const a = grok();
    a.prompt("Question");
    expect(() =>
      a.receive({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId: otherSession,
          update: {
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: "cross-session" },
          },
        },
      }),
    ).toThrow();
    expect(a.state).toBe("unknown");
    const b = grok();
    const prompt = b.prompt("Question");
    expect(() =>
      b.receive({
        jsonrpc: "2.0",
        id: prompt.id,
        result: { stopReason: "future_success" },
      }),
    ).toThrow();
    expect(b.disconnected()).toMatchObject({ type: "unknown" });
    expect(() =>
      grok().receive({ jsonrpc: "2.0", id: 999, result: {} }),
    ).toThrow();
  });

  it("rejects future versions without silently inheriting capabilities", () => {
    expect(() => new ClaudeCodeProtocol("99.0.0")).toThrow();
    expect(() => new GrokBuildProtocol("99.0.0")).toThrow();
  });

  it("Claude launch configuration disables discovery and tools without bypassing permissions", () => {
    const p = new ClaudeCodeProtocol("2.1.285");
    expect(p.launchArgs()).toEqual(
      expect.arrayContaining([
        "--setting-sources=",
        "--strict-mcp-config",
        "--disallowedTools",
        "*",
        "--permission-mode",
        "dontAsk",
      ]),
    );
    expect(p.launchArgs().join(" ")).not.toContain("bypassPermissions");
    expect(p.start("/synthetic/work")).toBeUndefined();
  });

  it("Claude separates public deltas, final replacement, result and clean process completion", () => {
    const p = claude();
    expect(
      p.receive({
        type: "stream_event",
        session_id: session,
        parent_tool_use_id: null,
        event: {
          type: "content_block_delta",
          delta: { type: "thinking_delta", thinking: "private" },
        },
      }),
    ).toEqual([]);
    expect(
      p.receive({
        type: "stream_event",
        session_id: session,
        parent_tool_use_id: null,
        event: {
          type: "content_block_delta",
          delta: { type: "text_delta", text: "Public" },
        },
      }),
    ).toEqual([expect.objectContaining({ type: "text", text: "Public" })]);
    const result = p.receive({
      type: "result",
      subtype: "success",
      is_error: false,
      session_id: session,
      result: "Public answer",
      usage: {
        input_tokens: 2,
        output_tokens: 3,
        cache_read_input_tokens: 4,
        cache_creation_input_tokens: 1,
      },
    });
    expect(result).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "text",
          text: "Public answer",
          replace: true,
        }),
        expect.objectContaining({ type: "usage", tokens: 10 }),
        expect.objectContaining({ type: "turn_completed", code: "completed" }),
      ]),
    );
    expect(p.state).toBe("running");
    expect(p.finished(0)).toEqual(
      expect.objectContaining({ type: "settled", code: "completed" }),
    );
  });

  it("Claude denies authority requests and treats interrupt acknowledgement as nonterminal", () => {
    const p = claude();
    const denied = p.receive({
      type: "control_request",
      request_id: "permission-1",
      request: {
        subtype: "can_use_tool",
        tool_name: "Bash",
        input: { command: "forbidden" },
      },
    });
    expect(denied[0]).toMatchObject({
      type: "approval_denied",
      reply: {
        type: "control_response",
        response: {
          request_id: "permission-1",
          response: { behavior: "deny" },
        },
      },
    });
    const cancel = p.interrupt();
    p.receive({
      type: "control_response",
      response: {
        subtype: "success",
        request_id: cancel.request_id,
        response: {},
      },
    });
    expect(p.state).toBe("cancel_requested");
    expect(p.disconnected()).toMatchObject({ type: "unknown" });
    expect(() => p.prompt("Retry without approval")).toThrow();
  });

  it("Claude correlates sessions, controls and exact resume identity", () => {
    const p = claude();
    expect(() =>
      p.receive({
        type: "result",
        subtype: "success",
        session_id: otherSession,
        result: "wrong",
      }),
    ).toThrow();
    const fresh = new ClaudeCodeProtocol("2.1.285");
    expect(() => fresh.resume("latest", "latest")).toThrow();
    expect(() => fresh.resume(session, otherSession)).toThrow();
    expect(fresh.resume(session, session)).toEqual({
      resumeArgs: ["--resume", session],
    });
    expect(() =>
      fresh.receive({
        type: "control_response",
        response: { subtype: "success", request_id: "unknown" },
      }),
    ).toThrow();
  });

  it("Grok negotiates ACP without client execution capabilities or automatic authentication", () => {
    const p = new GrokBuildProtocol("1.0.44");
    expect(p.initialize()).toMatchObject({
      jsonrpc: "2.0",
      method: "initialize",
      params: {
        protocolVersion: 1,
        clientCapabilities: { fs: {}, terminal: false },
      },
    });
    expect(() => p.start("/synthetic/work")).toThrow();
  });

  it("Grok confirms cancellation only from the pending prompt response", () => {
    const p = grok();
    const prompt = p.prompt("Public question");
    expect(p.interrupt()).toEqual({
      jsonrpc: "2.0",
      method: "session/cancel",
      params: { sessionId: session },
    });
    expect(p.state).toBe("cancel_requested");
    expect(
      p.receive({
        jsonrpc: "2.0",
        id: prompt.id,
        result: { stopReason: "cancelled" },
      }),
    ).toEqual([
      expect.objectContaining({ type: "settled", code: "cancelled" }),
    ]);
    expect(p.disconnected().type).toBe("settled");
  });

  it("Grok drops thoughts, denies fs/terminal and permissions, and does not equate context with billed usage", () => {
    const p = grok();
    p.prompt("Public question");
    const update = (u: unknown) =>
      p.receive({
        jsonrpc: "2.0",
        method: "session/update",
        params: { sessionId: session, update: u },
      });
    expect(
      update({
        sessionUpdate: "agent_thought_chunk",
        content: { type: "text", text: "private" },
      }),
    ).toEqual([]);
    expect(
      update({
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: "public" },
      }),
    ).toEqual([expect.objectContaining({ type: "text", text: "public" })]);
    expect(
      update({ sessionUpdate: "usage_update", used: 100, size: 2000 }),
    ).toEqual([expect.objectContaining({ type: "usage", tokens: null })]);
    for (const method of [
      "fs/read_text_file",
      "fs/write_text_file",
      "terminal/create",
    ]) {
      expect(
        p.receive({
          jsonrpc: "2.0",
          id: method,
          method,
          params: { sessionId: session, path: "/forbidden" },
        })[0],
      ).toMatchObject({
        type: "approval_denied",
        reply: { error: { code: -32601 } },
      });
    }
    expect(
      p.receive({
        jsonrpc: "2.0",
        id: "permission-2",
        method: "session/request_permission",
        params: {
          sessionId: session,
          options: [{ optionId: "allow", kind: "allow_always" }],
        },
      })[0],
    ).toMatchObject({
      type: "approval_denied",
      reply: { result: { outcome: { outcome: "cancelled" } } },
    });
  });

  it("Grok requires negotiated resume and suppresses history replay from new output", () => {
    const p = grok();
    expect(() => p.resume(session, session)).toThrow();
    const q = grok(true);
    const load = q.resume(session, session);
    expect(load).toMatchObject({
      method: "session/load",
      params: { sessionId: session, cwd: "/synthetic/work", mcpServers: [] },
    });
    expect(
      q.receive({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId: session,
          update: {
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: "old history" },
          },
        },
      }),
    ).toEqual([]);
    q.receive({ jsonrpc: "2.0", id: load.id, result: {} });
    expect(() =>
      q.receive({ jsonrpc: "2.0", id: load.id, result: {} }),
    ).toThrow();
  });

  it("JSONL handles fragmented Unicode and malformed or partial frames fail closed", () => {
    const p = grok();
    p.prompt("Question");
    const bytes = Buffer.from(
      JSON.stringify({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId: session,
          update: {
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: "界\u2028text" },
          },
        },
      }) + "\n",
    );
    expect(p.receiveBytes(bytes.subarray(0, bytes.length - 5))).toEqual([]);
    expect(p.receiveBytes(bytes.subarray(bytes.length - 5))).toEqual([
      expect.objectContaining({ type: "text", text: "界\u2028text" }),
    ]);
    expect(() => p.receiveBytes(Buffer.from("{bad}\n"))).toThrow();
    expect(p.state).toBe("unknown");
    expect(p.disconnected().type).toBe("unknown");
  });
});
