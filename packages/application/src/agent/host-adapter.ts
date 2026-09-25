import { agentFail, agentId, kernelRecord, kernelText } from "@sestina/core";
import type { AgentCapability } from "./runtime-port.js";
export type HostCapabilities = Record<
  | "readContext"
  | "submitCandidate"
  | "start"
  | "events"
  | "steer"
  | "cancel"
  | "resume"
  | "usage"
  | "permissions",
  AgentCapability
>;
export function handoffCapabilities(): HostCapabilities {
  const c = (support: AgentCapability["support"]): AgentCapability => ({
    support,
    evidence: "probed_synthetic",
    version: "handoff-1",
    testEvidence: "tests/agent-cycle/host-protocol.test.ts",
  });
  return {
    readContext: c("supported"),
    submitCandidate: c("supported"),
    start: c("unsupported"),
    events: c("unsupported"),
    steer: c("unsupported"),
    cancel: c("unsupported"),
    resume: c("unsupported"),
    usage: c("unknown"),
    permissions: c("unsupported"),
  };
}
export function assertExactHostSession(expected: string, actual: unknown) {
  agentId(expected);
  if (actual !== expected || actual === "latest")
    agentFail("host_session_mismatch");
}
export class BoundedHostStream {
  private buffer = Buffer.alloc(0);
  private final = false;
  private ended = false;
  constructor(
    readonly hostSessionId: string,
    private readonly maxFrameBytes = 1048576,
    private readonly maxQueue = 64,
  ) {
    agentId(hostSessionId);
    if (
      !Number.isSafeInteger(maxFrameBytes) ||
      maxFrameBytes < 1 ||
      maxFrameBytes > 1048576 ||
      !Number.isSafeInteger(maxQueue) ||
      maxQueue < 1 ||
      maxQueue > 256
    )
      agentFail("invalid_record");
  }
  stderr(_bytes: Uint8Array) {
    void _bytes;
    return { code: "host_stderr" };
  }
  push(bytes: Uint8Array): Record<string, unknown>[] {
    if (this.ended) agentFail("stream_closed");
    if (bytes.byteLength > this.maxFrameBytes * this.maxQueue)
      agentFail("queue_limit_exceeded");
    this.buffer = Buffer.concat([this.buffer, bytes]);
    const events: Record<string, unknown>[] = [];
    for (;;) {
      const newline = this.buffer.indexOf(10);
      if (newline < 0) break;
      if (newline > this.maxFrameBytes) agentFail("frame_too_large");
      if (events.length >= this.maxQueue) agentFail("queue_limit_exceeded");
      const line = this.buffer.subarray(0, newline);
      this.buffer = this.buffer.subarray(newline + 1);
      if (!line.length) continue;
      let value: unknown;
      try {
        value = JSON.parse(
          new TextDecoder("utf-8", { fatal: true }).decode(line),
        );
      } catch {
        agentFail("adapter_protocol_error");
      }
      const v = kernelRecord(value, [
        "schemaVersion",
        "type",
        "text",
        "tokens",
        "hostSessionId",
      ]);
      if (v.schemaVersion !== "1.0.0") agentFail("unsupported_schema");
      if (v.hostSessionId !== undefined)
        assertExactHostSession(this.hostSessionId, v.hostSessionId);
      if (this.final) agentFail("event_after_final");
      if (v.type === "final") this.final = true;
      else if (v.type === "text") kernelText(v.text, this.maxFrameBytes, true);
      else if (v.type === "usage") {
        if (
          v.tokens !== null &&
          (!Number.isSafeInteger(v.tokens) || Number(v.tokens) < 0)
        )
          agentFail("adapter_protocol_error");
      } else if (v.type !== "error") {
        events.push({ schemaVersion: "1.0.0", type: "unknown_event" });
        continue;
      }
      events.push({ ...v, hostSessionId: this.hostSessionId });
    }
    if (this.buffer.byteLength > this.maxFrameBytes)
      agentFail("frame_too_large");
    return events;
  }
  end() {
    this.ended = true;
    if (this.buffer.length) agentFail("incomplete_frame");
    if (!this.final) agentFail("missing_final");
    return { status: "final_observed" };
  }
}
