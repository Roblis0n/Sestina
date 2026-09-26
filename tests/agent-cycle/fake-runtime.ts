import type { AgentRuntimeAdapter, RuntimeContext } from "@sestina/application";
import {
  AGENT_SYSTEM,
  AGENT_TOOL_DEFINITIONS,
  PiRuntimeAdapter,
} from "@sestina/application";
type Message = RuntimeContext["messages"][number];
/** Test-only runtime, independently drives the same transport/tool contracts. */
export class FakeRuntime implements AgentRuntimeAdapter {
  private abort = new AbortController();
  describeCapabilities() {
    return new PiRuntimeAdapter().describeCapabilities();
  }
  steer() {
    return { status: "unsupported" as const };
  }
  pause() {
    this.abort.abort();
    return { status: "requested" as const };
  }
  cancel() {
    return this.pause();
  }
  dispose() {
    this.abort.abort();
  }
  resume(c: RuntimeContext) {
    return this.start(c);
  }
  async start(c: RuntimeContext) {
    const messages: Message[] = c.messages.length
      ? [...c.messages]
      : [
          {
            role: "system",
            content: AGENT_SYSTEM,
            toolsAdded: AGENT_TOOL_DEFINITIONS.filter(t=>c.tools.scope().tools.includes(t.name as never)),
            timestamp: Date.now(),
          },
          {
            role: "user",
            content: JSON.stringify({
              goal: c.goal,
              materials: c.materials,
              candidateRootHandle: c.candidateRootHandle,
            }),
            timestamp: Date.now(),
          },
        ];
    for (;;) {
      this.abort.signal.throwIfAborted();
      const reply = await c.requests.request({ messages }, this.abort.signal);
      messages.push(reply);
      const calls = reply.content.filter((b) => b.type === "toolCall");
      if (reply.stopReason === "length") break;
      for (const call of calls) {
        const result = await c.tools.call(call.id, call.name, call.arguments);
        messages.push({
          role: "toolResult",
          toolCallId: call.id,
          toolName: call.name,
          content: [{ type: "text", text: result.text }],
          isError: false,
          timestamp: Date.now(),
        });
      }
      c.checkpoint(messages);
      if (!calls.length) break;
    }
  }
}
