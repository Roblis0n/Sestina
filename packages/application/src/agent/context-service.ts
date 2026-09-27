import { agentFail, kernelHash } from "@sestina/core";

export interface ContextMessage {
  [key: string]: unknown;
  role: string;
  content?: unknown;
}
/** Loss is explicit: exact decisions stay in the pinned bundle; observed tool
 * results retain their identity, source locator and unknown/execution status. */
export function boundedContext(messages: ContextMessage[], maxBytes: number) {
  const inputHash = kernelHash(messages),
    inputBytes = Buffer.byteLength(JSON.stringify(messages));
  if (inputBytes <= maxBytes)
    return {
      messages,
      inputHash,
      inputBytes,
      outputBytes: inputBytes,
      method: "unchanged" as const,
      omitted: [] as string[],
    };
  const result = structuredClone(messages),
    omitted: string[] = [];
  // The system, current goal/permissions and exact accepted constraints are pinned.
  // Preserve recent complete tool groups; collapse only older public text.
  for (let i = 3; i < result.length - 4; i++) {
    const m = result[i];
    if (!m) continue;
    if (m.role === "tool" && typeof m.content === "string") {
      let value: Record<string, unknown> | null = null;
      try {
        value = JSON.parse(m.content) as Record<string, unknown>;
      } catch {
        /* Public error text remains exact. */
      }
      if (value && typeof value.text === "string" && value.sourceRef) {
        m.content = JSON.stringify({
          ...value,
          text: undefined,
          observedTextDigest: kernelHash(value.text),
          availability: "observed_excerpt_omitted_re_read_with_locator",
        });
        omitted.push(`tool:${String(m.tool_call_id)}`);
      }
    } else if (
      m.role === "assistant" &&
      typeof m.content === "string" &&
      m.content.length > 160
    ) {
      m.content =
        "[Earlier non-authoritative public commentary omitted; tools, source references and unresolved statuses remain.]";
      omitted.push(`message:${i}`);
    }
    if (Buffer.byteLength(JSON.stringify(result)) <= maxBytes) break;
  }
  const outputBytes = Buffer.byteLength(JSON.stringify(result));
  if (outputBytes > maxBytes) agentFail("context_limit_requires_selection");
  return {
    messages: result,
    inputHash,
    inputBytes,
    outputBytes,
    method: "deterministic" as const,
    omitted,
  };
}
