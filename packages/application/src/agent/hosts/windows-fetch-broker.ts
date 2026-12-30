import { request as httpsRequest } from "node:https";
import { request as httpRequest, type ClientRequest } from "node:http";
import { isIP } from "node:net";
import { StringDecoder } from "node:string_decoder";
import { agentFail, kernelRecord, kernelHash } from "@sestina/core";
import { resolveProviderEndpoint } from "../../provider-transport.js";
import { WINDOWS_PI_SYSTEM_PROMPT } from "./windows-isolation.js";
import type { HostExecutionMetadata } from "./execution-config.js";
import type { Wire } from "./protocol.js";
import type { ManagedPiBridge } from "./managed-pi.js";

export function windowsPiRequest(prompt: string, model: string, maximumOutputTokens = 4096) {
  if (!Number.isSafeInteger(maximumOutputTokens) || maximumOutputTokens < 1) agentFail("budget_exceeded");
  return { model, messages: [{ role: "user", content: prompt }], stream: true,
    max_tokens: Math.min(4096, maximumOutputTokens), stream_options: { include_usage: true } };
}
/** Final parameter recheck precedes the only permitted socket write. The child
 * has no sockets or credential. Pi's generated cwd/system boilerplate is checked
 * and removed; the approved task already contains all public instructions. */
export class WindowsFetchBroker {
  private requested = false;
  private sequence = 0;
  private stopped = false;
  private request: ClientRequest | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private completion: Promise<void> | undefined;
  private sent = false;
  unknown = false;
  usageKnown = false;
  failureCode: string | undefined;
  requestDigest: string | undefined;
  constructor(private readonly input: {
    execution: HostExecutionMetadata; prompt: string; root: string; credential: () => string;
    assertCurrent: () => void; beforeSend: () => Promise<void>; onSent: () => void;
    reply: (frame: Wire) => void;
    maximumOutputTokens?: number;
    managed?: ManagedPiBridge;
  }) {}
  receive(frame: Wire) {
    if (frame.sestinaTransport === "abort-v1" && frame.id === this.sequence) { this.close(); return; }
    if (this.requested || this.stopped) agentFail("host_egress_rejected");
    if (frame.id !== this.sequence + 1 || (!this.input.managed && this.sequence > 0)) agentFail("host_egress_rejected");
    this.sequence++;
    this.requested = true;
    this.sent = false; this.usageKnown = false;
    this.completion = this.send(frame).catch((error: unknown) => {
      if (error && typeof error === "object" && "code" in error) this.failureCode ??= String(error.code);
      this.unknown = this.sent;
      this.input.managed?.failActive();
      this.request?.destroy();
      if (!this.stopped) {
        try { this.input.reply({ sestinaTransport: "response-v1", id: frame.id, phase: "error" }); }
        catch { this.close(); /* The owned pipe is gone; sent facts remain unknown. */ }
      }
      this.stopped = true;
    }).finally(() => { clearTimeout(this.timer); if (this.input.managed) this.requested = false; });
  }
  private async send(frame: Wire) {
    const { execution, prompt, root } = this.input;
    const network = execution.network;
    if (!network || !execution.requestedModel || execution.authentication?.kind !== "broker") agentFail("host_authentication_required");
    kernelRecord(frame, ["sestinaTransport", "id", "url", "method", "body"]);
    if (frame.sestinaTransport !== "request-v1" || frame.id !== this.sequence || frame.method !== "POST" ||
      frame.url !== `${network.origin}/v1/chat/completions` || typeof frame.body !== "string" || Buffer.byteLength(frame.body) > 1048576)
      agentFail("host_egress_rejected");
    let text: string;
    if (this.input.managed) text = this.input.managed.prepare(frame.body);
    else {
    const body = kernelRecord(JSON.parse(frame.body), ["model", "messages", "stream", "max_tokens", "stream_options", "store", "temperature"]);
    if (body.model !== execution.requestedModel || body.stream !== true || body.max_tokens !== 4096 || !Array.isArray(body.messages) || body.messages.length !== 2)
      agentFail("host_request_mismatch");
    const [system, user] = body.messages.map(message => kernelRecord(message, ["role", "content"]));
    const expectedSystem = `${WINDOWS_PI_SYSTEM_PROMPT}\n\n<model>\nYou are powered by the model ${execution.requestedModel} (provider: sestina).\n</model>\n\n<cwd>\n${root.replaceAll("\\", "/")}\n</cwd>`;
    if (system?.role !== "system" || system.content !== expectedSystem || user?.role !== "user") agentFail("host_request_mismatch");
    const part = Array.isArray(user.content) && user.content.length === 1 ? kernelRecord(user.content[0], ["type", "text"]) : null;
    const content = typeof user.content === "string" ? user.content : part?.type === "text" ? part.text : null;
    if (content !== prompt) agentFail("host_request_mismatch");
    // No arbitrary headers, tools, history, cwd, session cache key or retries.
    text = JSON.stringify(windowsPiRequest(prompt, execution.requestedModel, this.input.maximumOutputTokens));
    }
    this.requestDigest = kernelHash(JSON.parse(text));
    let bytes = Buffer.byteLength(text);
    const decoder = new StringDecoder("utf8");
    let usageLine = "";
    let eventData: string[] = [];
    let streamComplete = false;
    if (bytes > network.maxBytes) agentFail("host_egress_rejected");
    this.input.assertCurrent();
    const local = /^http:\/\/127\.0\.0\.1:\d+$/.test(network.origin);
    if (!local && network.origin !== "https://api.openai.com") agentFail("host_egress_rejected");
    const target = await resolveProviderEndpoint(frame.url, local ? "local" : "external");
    await this.input.beforeSend();
    this.input.managed?.beforeSend();
    this.input.assertCurrent();
    if (this.stopped) agentFail("cancel_unconfirmed");
    const key = this.input.credential();
    if (!key || /[\0\r\n]/.test(key) || key.length > 16384) agentFail("credential_binding_mismatch");
    await new Promise<void>((resolve, reject) => {
      const request = (local ? httpRequest : httpsRequest)(target.url, {
        method: "POST", agent: false, maxHeaderSize: 16384, rejectUnauthorized: true,
        servername: isIP(target.host) ? undefined : target.host,
        headers: { "content-type": "application/json", accept: "text/event-stream", authorization: `Bearer ${key}`,
          "content-length": Buffer.byteLength(text), connection: "close" },
        lookup: (_hostname, options, callback) => {
          if (options.all) callback(null, [target.address]); else callback(null, target.address.address, target.address.family);
        },
      }, response => {
        let responseSettled = false;
        const rejectResponse = (error: Error) => {
          if (responseSettled) return;
          responseSettled = true;
          response.destroy();
          reject(error);
        };
        response.once("error", rejectResponse);
        response.once("aborted", () => { rejectResponse(Error("host_response_incomplete")); });
        if (response.statusCode !== 200 || !response.headers["content-type"]?.startsWith("text/event-stream")) {
          // Only a bounded category crosses into the ledger/UI. Provider error
          // bodies and headers may contain account details and remain unread.
          this.failureCode = response.statusCode === 401 || response.statusCode === 403
            ? "host_authentication_rejected" : "host_response_rejected";
          rejectResponse(Error("host_response_rejected")); return;
        }
        try { this.input.reply({ sestinaTransport: "response-v1", id: frame.id, phase: "headers", status: 200,
          headers: { "content-type": "text/event-stream" } }); }
        catch (error) { rejectResponse(error instanceof Error ? error : Error("host_disconnected")); return; }
        response.on("data", (chunk: Buffer) => {
          if (responseSettled) return;
          try {
            this.input.assertCurrent();
            if (this.stopped || (bytes += chunk.length) > network.maxBytes) throw Error("host_egress_rejected");
            this.input.managed?.accountNetwork(bytes);
            usageLine += decoder.write(chunk);
            if (usageLine.length > 1048576) throw Error("host_response_rejected");
            let lf: number;
            while ((lf = usageLine.indexOf("\n")) >= 0) {
              const line = usageLine.slice(0, lf).replace(/\r$/, ""); usageLine = usageLine.slice(lf + 1);
              if (line === "") {
                if (eventData.length === 0) continue;
                if (streamComplete) throw Error("host_response_rejected");
                const data = eventData.join("\n");
                eventData = [];
                if (data === "[DONE]") {
                  streamComplete = true;
                } else {
                  const value = JSON.parse(data) as { error?: unknown; usage?: Record<string, unknown> } | null;
                  // Some endpoints signal failure inside an otherwise successful
                  // HTTP stream and still append the normal terminator.
                  if (!value || typeof value !== "object" || Array.isArray(value) || value.error != null)
                    throw Error("host_response_rejected");
                  if (value.usage && ["prompt_tokens", "completion_tokens", "total_tokens"].every(key =>
                    Number.isSafeInteger(value.usage?.[key]) && Number(value.usage?.[key]) >= 0)) this.usageKnown = true;
                }
              } else if (line === "data" || line.startsWith("data:")) {
                if (streamComplete) throw Error("host_response_rejected");
                const value = line === "data" ? "" : line.slice(5);
                eventData.push(value.startsWith(" ") ? value.slice(1) : value);
              }
            }
            for (let offset = 0; offset < chunk.length; offset += 16384)
              this.input.reply({ sestinaTransport: "response-v1", id: frame.id, phase: "data", base64: chunk.subarray(offset, offset + 16384).toString("base64") });
          } catch (error) { rejectResponse(error instanceof Error ? error : Error("host_response_rejected")); }
        });
        response.once("end", () => {
          if (responseSettled) return;
          try {
            if (!streamComplete || eventData.length || usageLine.trim() || decoder.end()) throw Error("host_response_incomplete");
            if (this.input.managed) { this.input.managed.responseComplete = true; this.input.managed.usageKnown = this.usageKnown; }
            if (!this.stopped) this.input.reply({ sestinaTransport: "response-v1", id: frame.id, phase: "end" });
            responseSettled = true;
            resolve();
          } catch (error) { rejectResponse(error instanceof Error ? error : Error("host_disconnected")); }
        });
      });
      this.request = request;
      request.once("error", reject);
      this.timer = setTimeout(() => request.destroy(Error("host_request_timeout")), network.maxDurationMs);
      try {
        this.input.assertCurrent();
        if (this.stopped) agentFail("cancel_unconfirmed");
        this.sent = true;
        request.end(text);
        this.input.onSent();
        this.input.managed?.sent();
      } catch (error) { request.destroy(); reject(error instanceof Error ? error : Error("host_request_failed")); }
    });
  }
  close() { this.stopped = true; clearTimeout(this.timer); this.request?.destroy(Error("host_cancelled")); }
  async dispose() { this.close(); await this.completion; }
}
