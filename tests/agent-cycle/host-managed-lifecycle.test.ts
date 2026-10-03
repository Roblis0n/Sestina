import { describe, expect, it } from "vitest";
import {
  hostProfile,
  createHostLaunchPlan,
  HostLifecycleSession,
  CodexProtocol,
  HostJsonLines,
  type HostWireTransport,
} from "@sestina/application";

class SyntheticWire implements HostWireTransport {
  writes: Record<string, unknown>[] = [];
  listener: ((value: Record<string, unknown>) => void) | undefined;
  closed: (() => void) | undefined;
  terminated = 0;
  onMessage(listener: (value: Record<string, unknown>) => void) {
    this.listener = listener;
  }
  onClose(listener: () => void) {
    this.closed = listener;
  }
  write(value: Record<string, unknown>) {
    this.writes.push(value);
  }
  end() {}
  terminate() {
    this.terminated++;
    this.closed?.();
  }
  emit(value: Record<string, unknown>) {
    this.listener?.(value);
  }
}

describe("owned external host lifecycle without accounts or model calls", () => {
  it("Codex completed public items replace deltas without exposing reasoning or commentary", () => {
    const protocol = new CodexProtocol("0.159.0-alpha.7");
    protocol.bindSession("owned");
    protocol.receive({
      method: "turn/started",
      params: { threadId: "owned", turn: { id: "turn-1" } },
    });
    expect(
      protocol.receive({
        method: "item/completed",
        params: {
          threadId: "owned",
          turnId: "turn-1",
          item: {
            type: "agentMessage",
            id: "reply",
            text: "final candidate",
            phase: "final_answer",
          },
        },
      }),
    ).toEqual([{ type: "text", text: "final candidate", replace: true }]);
    expect(
      protocol.receive({
        method: "item/completed",
        params: {
          threadId: "owned",
          turnId: "turn-1",
          item: { type: "reasoning", id: "hidden", text: "private" },
        },
      }),
    ).toEqual([]);
    expect(
      protocol.receive({
        method: "item/completed",
        params: {
          threadId: "owned",
          turnId: "turn-1",
          item: {
            type: "agentMessage",
            id: "comment",
            text: "working",
            phase: "commentary",
          },
        },
      }),
    ).toEqual([]);
  });
  it("pins current versions without upgrading desktop aliases into CLI", () => {
    expect(
      hostProfile("codex-cli", "0.159.0-alpha.7").capabilities.start.support,
    ).toBe("supported");
    expect(hostProfile("pi-cli", "0.99.1").capabilities.start.support).toBe(
      "supported",
    );
    expect(
      hostProfile("antigravity", "1.2.11").capabilities.start.support,
    ).toBe("supported");
    expect(
      hostProfile("chatgpt-desktop", "0.159.0-alpha.7").capabilities.start
        .support,
    ).toBe("unsupported");
    expect(hostProfile("grok-build", "99.0.0").capabilities.start.support).toBe(
      "unknown",
    );
  });
  it("isolates no-tools Pi and records native sandbox requirements rather than pretending", () => {
    const pi = createHostLaunchPlan("pi-cli", "0.99.1", "/synthetic/owned");
    expect(pi.args).toEqual(
      expect.arrayContaining([
        "--mode",
        "rpc",
        "--no-tools",
        "--no-extensions",
        "--no-skills",
      ]),
    );
    expect(pi.executionBoundary).toBe("no_tools");
    expect(pi.mode).toBe("supervised_host");
    expect(
      createHostLaunchPlan("antigravity", "1.2.11", "/synthetic/owned")
        .executionBoundary,
    ).toBe("unverified");
    expect(
      createHostLaunchPlan("codex-cli", "0.159.0-alpha.7", "/synthetic/owned")
        .executionBoundary,
    ).toBe("unverified");
    expect(() =>
      createHostLaunchPlan("pi-cli", "99.0.0", "/synthetic/owned"),
    ).toThrow("host_version_unsupported");
  });
  it("keeps Pi acceptance and agent_end separate from settled, with public text only", async () => {
    const wire = new SyntheticWire();
    const host = new HostLifecycleSession("pi-cli", "0.99.1", wire);
    const initialized = host.initialize("/synthetic/owned");
    const get = wire.writes.at(-1)!;
    wire.emit({
      type: "response",
      id: get.id,
      command: "get_state",
      success: true,
      data: { sessionId: "owned" },
    });
    await initialized;
    const result = host.turn("approved context");
    const prompt = wire.writes.at(-1)!;
    wire.emit({
      type: "response",
      id: prompt.id,
      command: "prompt",
      success: true,
    });
    wire.emit({
      type: "message_update",
      assistantMessageEvent: { type: "thinking_delta", delta: "never expose" },
    });
    wire.emit({
      type: "message_update",
      assistantMessageEvent: { type: "text_delta", delta: "candidate" },
    });
    wire.emit({
      type: "message_end",
      message: {
        role: "assistant",
        content: [{ type: "text", text: "candidate" }],
        stopReason: "stop",
      },
    });
    wire.emit({ type: "agent_end", messages: [] });
    expect(host.state).toBe("running");
    wire.emit({ type: "agent_settled" });
    expect(await result).toMatchObject({
      text: "candidate",
      sessionId: "owned",
      status: "completed",
    });
    host.dispose();
  });
  it("cancellation acknowledgement never proves settlement; disconnect remains unknown", async () => {
    const wire = new SyntheticWire();
    const host = new HostLifecycleSession("pi-cli", "0.99.1", wire);
    const initialized = host.initialize("/synthetic/owned");
    wire.emit({
      type: "response",
      id: wire.writes.at(-1)!.id,
      command: "get_state",
      success: true,
      data: { sessionId: "owned" },
    });
    await initialized;
    const result = host.turn("approved context");
    host.cancel();
    expect(wire.writes.slice(-2).map((x) => x.type)).toEqual([
      "clear_queue",
      "abort",
    ]);
    for (const command of wire.writes.slice(-2))
      wire.emit({
        type: "response",
        id: command.id,
        command: command.type,
        success: true,
      });
    expect(host.state).toBe("cancel_requested");
    wire.closed?.();
    expect(await result).toMatchObject({ status: "unknown" });
    host.dispose();
  });
  it("Antigravity uses its own stream, replaces final text, and retains cumulative usage", async () => {
    const wire = new SyntheticWire();
    const host = new HostLifecycleSession("antigravity", "1.2.11", wire);
    await host.initialize("/synthetic/owned");
    const turn = host.turn("approved context");
    expect(wire.writes[0]).toEqual({
      event: "user",
      message: { content: "approved context" },
    });
    wire.emit({ event: "init", conversation_id: "owned", init: {} });
    wire.emit({
      event: "step_update",
      step_update: {
        conversation_id: "owned",
        step_type: "agent_response",
        text_delta: "answer",
      },
    });
    wire.emit({
      event: "result",
      result: {
        conversation_id: "owned",
        status: "SUCCESS",
        response: "answer",
        num_turns: 1,
        usage: { total_tokens: 100 },
      },
    });
    expect(await turn).toMatchObject({
      text: "answer",
      status: "completed",
      usage: [
        { mode: "cumulative", tokens: 100, sessionId: "owned", sequence: 1 },
      ],
    });
    host.dispose();
  });
  it("an inconclusive turn closes further dispatch instead of accepting new prompts", async () => {
    const wire = new SyntheticWire();
    const host = new HostLifecycleSession("antigravity", "1.2.11", wire);
    await host.initialize("/synthetic/owned");
    const turn = host.turn("approved context");
    wire.emit({ event: "init", conversation_id: "owned", init: {} });
    wire.emit({
      event: "result",
      result: {
        conversation_id: "owned",
        status: "WAITING",
        response: "",
        num_turns: 1,
      },
    });
    expect(await turn).toMatchObject({ status: "unknown" });
    expect(() => host.turn("do not replay uncertain work")).toThrow(
      "illegal_transition",
    );
    host.dispose();
  });
});

for (const reason of ["error", "aborted"] as const)
  it(`Pi settled preserves the final ${reason} outcome`, async () => {
    const wire = new SyntheticWire(),
      host = new HostLifecycleSession("pi-cli", "0.99.1", wire);
    const ready = host.initialize("/synthetic/owned");
    wire.emit({
      type: "response",
      id: wire.writes.at(-1)!.id,
      command: "get_state",
      success: true,
      data: { sessionId: "owned" },
    });
    await ready;
    const done = host.turn("synthetic");
    wire.emit({
      type: "message_end",
      message: {
        role: "assistant",
        content: [{ type: "text", text: "not successful" }],
        stopReason: reason,
        usage: { totalTokens: 12 },
      },
    });
    wire.emit({ type: "agent_settled" });
    expect(await done).toMatchObject({
      status: reason === "error" ? "failed" : "cancelled",
    });
    host.dispose();
  });
it("Pi final assistant content replaces failed retry text", async () => {
  const wire = new SyntheticWire(),
    host = new HostLifecycleSession("pi-cli", "0.99.1", wire);
  const ready = host.initialize("/synthetic/owned");
  wire.emit({
    type: "response",
    id: wire.writes.at(-1)!.id,
    command: "get_state",
    success: true,
    data: { sessionId: "owned" },
  });
  await ready;
  const done = host.turn("synthetic");
  wire.emit({
    type: "message_update",
    assistantMessageEvent: { type: "text_delta", delta: "bad partial" },
  });
  wire.emit({
    type: "message_end",
    message: {
      role: "assistant",
      content: [{ type: "text", text: "bad partial" }],
      stopReason: "error",
      usage: { totalTokens: 4 },
    },
  });
  wire.emit({ type: "agent_start" });
  wire.emit({
    type: "message_start",
    message: { role: "assistant", content: [] },
  });
  wire.emit({
    type: "message_update",
    assistantMessageEvent: { type: "text_delta", delta: "good final" },
  });
  wire.emit({
    type: "message_end",
    message: {
      role: "assistant",
      content: [{ type: "text", text: "good final" }],
      stopReason: "stop",
      usage: { totalTokens: 8 },
    },
  });
  wire.emit({ type: "agent_settled" });
  expect(await done).toMatchObject({ status: "completed", text: "good final" });
  host.dispose();
});

it("drains bounded frame batches identically regardless of OS pipe chunk boundaries", () => {
  const together = new HostJsonLines(),
    split = new HostJsonLines();
  const lines = Array.from(
    { length: 129 },
    (_, sequence) => JSON.stringify({ type: "synthetic", sequence }) + "\n",
  );
  expect([...together.read(Buffer.from(lines.join("")))]).toEqual(
    lines.flatMap((line) => [...split.read(Buffer.from(line))]),
  );
  together.end();
  split.end();
});
