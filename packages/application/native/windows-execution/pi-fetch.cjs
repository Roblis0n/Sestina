// Sestina's pipe-only HTTP transport for the pinned, otherwise unmodified Pi CLI.
// This is not an isolation boundary: LPAC denies sockets/files/process creation.
// Pi itself parses provider SSE and emits every RPC event. No event is fabricated.
const { PassThrough } = require('node:stream');
const { createInterface } = require('node:readline');
const rawInput = process.stdin;
const input = new PassThrough({ highWaterMark: 1048576 });
Object.defineProperty(process, 'stdin', { value: input });
const stdoutWrite = process.stdout.write.bind(process.stdout);
const output = value => stdoutWrite(JSON.stringify(value) + '\n');
let sequence = 0, pending, buffered = 0, managedSequence = 0;
const managedPending = new Map();
Object.defineProperty(globalThis, '__sestinaManagedPi', { value: (operation, value) => {
  if (managedPending.size >= 32 || managedSequence >= 20000) return Promise.reject(Error('sestina_queue_limit'));
  const id = ++managedSequence;
  const result = new Promise((resolve, reject) => managedPending.set(id, { resolve, reject }));
  output({ sestinaTransport: 'managed-v1', id, operation, input: value });
  return result;
} });
const lines = createInterface({ input: rawInput, crlfDelay: Infinity });
lines.on('line', line => {
  if (Buffer.byteLength(line) > 1048576) return process.exit(126);
  let message;
  try { message = JSON.parse(line); } catch { return process.exit(126); }
  if (message.sestinaTransport === 'managed-response-v1') {
    const item = managedPending.get(message.id);
    if (!item) return process.exit(126);
    managedPending.delete(message.id); item.resolve(message.result); return;
  }
  if (message.sestinaTransport !== 'response-v1') {
    if (input.writableLength > 1048576) return process.exit(126);
    input.write(line + '\n');
    return;
  }
  if (!pending || message.id !== pending.id) return process.exit(126);
  if (message.phase === 'headers' && !pending.controller) {
    const body = new ReadableStream({ start(controller) { pending.controller = controller; } });
    pending.resolve(new Response(body, { status: message.status, headers: message.headers }));
  } else if (message.phase === 'data' && pending.controller) {
    const bytes = Buffer.from(message.base64, 'base64');
    buffered += bytes.length;
    if (buffered > 16777216) return process.exit(126);
    // Pi can finish parsing SSE at [DONE] before HTTP EOF. Keep the bounded
    // response until the parent confirms completion, so the next tool turn
    // cannot overlap the previous pipe request or accept a truncated result.
    pending.chunks.push(bytes);
  } else if (message.phase === 'end' && pending.controller) {
    const completed = pending; pending = undefined; completed.cleanup?.();
    for (const bytes of completed.chunks) completed.controller.enqueue(bytes);
    completed.controller.close();
  } else if (message.phase === 'error') {
    const error = new Error('sestina_transport_failed');
    if (pending.controller) pending.controller.error(error); else pending.reject(error);
    pending.cleanup?.(); pending = undefined;
  } else process.exit(126);
});
lines.on('close', () => { input.end(); });
const brokerFetch = async (url, init = {}) => {
  if (pending || sequence >= 1000 || typeof url !== 'string' || init.method !== 'POST' || typeof init.body !== 'string' ||
      Buffer.byteLength(init.body) > 1048576) throw new Error('sestina_transport_rejected');
  const id = ++sequence; buffered = 0;
  init.signal?.throwIfAborted();
  const response = new Promise((resolve, reject) => { pending = { id, resolve, reject, chunks: [] }; });
  output({ sestinaTransport: 'request-v1', id, url, method: init.method, body: init.body });
  const abort = () => {
    output({ sestinaTransport: 'abort-v1', id });
    if (pending?.id === id) {
      const error = new Error('sestina_transport_aborted');
      if (pending.controller) pending.controller.error(error); else pending.reject(error);
      pending = undefined;
    }
  };
  init.signal?.addEventListener('abort', abort, { once: true });
  pending.cleanup = () => init.signal?.removeEventListener('abort', abort);
  return response;
};
// Pi 1.12.0 installs its bundled undici globals at startup. Keep this explicit
// fetch transport while allowing the other Web API classes to be installed.
Object.defineProperty(globalThis, 'fetch', { configurable: false, get: () => brokerFetch, set() {} });
