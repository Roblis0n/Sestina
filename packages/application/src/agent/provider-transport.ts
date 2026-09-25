import {
  agentFail,
  kernelHash,
  type AgentProviderIdentity,
} from "@sestina/core";
import type {
  ProviderConfigurationService,
  OpenAICompatibleProviderConfig,
} from "../provider-settings.js";
import type { JsonObject } from "@earendil-works/pi-ai";
import {
  assertProviderEndpoint,
  createPinnedProviderFetch,
} from "../provider-transport.js";
import type { ManagedAgentTransport, AgentResponse } from "./request-broker.js";

export function agentProviderIdentity(
  config: OpenAICompatibleProviderConfig,
): AgentProviderIdentity {
  return {
    endpoint: `${config.baseUrl}/chat/completions`,
    model: config.model,
    configGeneration: config.generation,
    credentialBinding: config.credentialBinding ?? "none",
    locality: config.locality,
    maxOutputTokens: config.maxOutputTokens ?? 1024,
    timeoutMs: config.timeoutMs,
  };
}
/** Credentials are loaded here, after serialization, and never enter the runtime. */
export function createManagedAgentTransport(
  settings: ProviderConfigurationService,
): ManagedAgentTransport {
  return {
    async identity() {
      const config = (await settings.status()).config;
      if (!config) agentFail("provider_unavailable");
      return agentProviderIdentity(config);
    },
    async send(body, identity, signal, beforeWrite, onSent) {
      const snapshot = await settings.loadRuntimeSnapshot();
      if (
        !snapshot ||
        kernelHash(agentProviderIdentity(snapshot.config)) !==
          kernelHash(identity)
      )
        agentFail("configuration_changed");
      if (!snapshot.dispatch) agentFail("transport_required");
      const dispatch = snapshot.dispatch;
      assertProviderEndpoint(identity.endpoint, identity.locality);
      const timeout = AbortSignal.timeout(identity.timeoutMs),
        abort = AbortSignal.any([signal, timeout]);
      const transport = createPinnedProviderFetch(
        identity.locality,
        undefined,
        async (write) => {
          await dispatch(() => {
            abort.throwIfAborted();
            beforeWrite();
            write();
            onSent();
          });
        },
      );
      const response = await transport(identity.endpoint, {
        method: "POST",
        body,
        signal: abort,
        redirect: "error",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
          ...(snapshot.apiKey
            ? { authorization: `Bearer ${snapshot.apiKey}` }
            : {}),
        },
      });
      if (!response.ok) {
        await response.body?.cancel();
        agentFail("provider_http_error");
      }
      if (!response.body) agentFail("adapter_protocol_error");
      const reader =
          response.body.getReader() as ReadableStreamDefaultReader<Uint8Array>,
        chunks: Uint8Array[] = [];
      let size = 0;
      try {
        for (;;) {
          const item = await reader.read();
          if (item.done) break;
          size += item.value.byteLength;
          if (size > 524288) agentFail("output_limit_exceeded");
          chunks.push(item.value);
        }
      } finally {
        await reader.cancel();
      }
      const raw = JSON.parse(
        new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)),
      ) as {
        choices?: {
          finish_reason?: string;
          message?: { content?: unknown; tool_calls?: unknown };
        }[];
        usage?: { total_tokens?: unknown };
      };
      if (raw.choices?.length !== 1) agentFail("adapter_protocol_error");
      const choice = raw.choices[0] ?? agentFail("adapter_protocol_error"),
        message = choice.message;
      if (!message) agentFail("adapter_protocol_error");
      if (
        message.content !== null &&
        message.content !== undefined &&
        typeof message.content !== "string"
      )
        agentFail("adapter_protocol_error");
      if (
        message.tool_calls !== undefined &&
        !Array.isArray(message.tool_calls)
      )
        agentFail("adapter_protocol_error");
      const calls =
        (message.tool_calls as
          | {
              id: string;
              type: string;
              function?: { name: string; arguments: string };
            }[]
          | undefined) ?? [];
      const finish =
        choice.finish_reason === "tool_calls"
          ? "toolUse"
          : choice.finish_reason === "stop"
            ? "stop"
            : choice.finish_reason === "length"
              ? "length"
              : agentFail("adapter_protocol_error");
      return {
        text: message.content ?? "",
        calls:
          finish === "length"
            ? []
            : calls.map((c) => {
                if (
                  c.type !== "function" ||
                  typeof c.function?.arguments !== "string"
                )
                  agentFail("adapter_protocol_error");
                return {
                  id: c.id,
                  name: c.function.name,
                  arguments: JSON.parse(c.function.arguments) as JsonObject,
                };
              }),
        finish,
        tokens:
          Number.isSafeInteger(raw.usage?.total_tokens) &&
          Number(raw.usage?.total_tokens) >= 0
            ? Number(raw.usage?.total_tokens)
            : null,
      } satisfies AgentResponse;
    },
  };
}
