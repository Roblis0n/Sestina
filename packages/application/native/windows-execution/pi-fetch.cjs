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
let requested = false, pending, buffered = 0;
const lines = createInterface({ input: rawInput, crlfDelay: Infinity });
lines.on('line', line => {
  if (Buffer.byteLength(line) > 1048576) return process.exit(126);
  let message;
  try { message = JSON.parse(line); } catch { return process.exit(126); }
  if (message.sestinaTransport !== 'response-v1') {
    if (input.writableLength > 1048576) return process.exit(126);
    input.write(line + '\n');
    return;
  }
  if (!pending || message.id !== 1) return process.exit(126);
  if (message.phase === 'headers' && !pending.controller) {
    const body = new ReadableStream({ start(controller) { pending.controller = controller; } });
    pending.resolve(new Response(body, { status: message.status, headers: message.headers }));
  } else if (message.phase === 'data' && pending.controller) {
    const bytes = Buffer.from(message.base64, 'base64');
    buffered += bytes.length;
    if (buffered > 16777216) return process.exit(126);
    pending.controller.enqueue(bytes);
  } else if (message.phase === 'end' && pending.controller) {
    pending.controller.close(); pending = undefined;
  } else if (message.phase === 'error') {
    const error = new Error('sestina_transport_failed');
    if (pending.controller) pending.controller.error(error); else pending.reject(error);
    pending = undefined;
  } else process.exit(126);
});
lines.on('close', () => { input.end(); });
const brokerFetch = async (url, init = {}) => {
  if (requested || typeof url !== 'string' || init.method !== 'POST' || typeof init.body !== 'string' ||
      Buffer.byteLength(init.body) > 1048576) throw new Error('sestina_transport_rejected');
  requested = true;
  init.signal?.throwIfAborted();
  const response = new Promise((resolve, reject) => { pending = { resolve, reject }; });
  output({ sestinaTransport: 'request-v1', id: 1, url, method: init.method, body: init.body });
  const abort = () => {
    output({ sestinaTransport: 'abort-v1', id: 1 });
    if (pending) {
      const error = new Error('sestina_transport_aborted');
      if (pending.controller) pending.controller.error(error); else pending.reject(error);
      pending = undefined;
    }
  };
  init.signal?.addEventListener('abort', abort, { once: true });
  return response;
};
// Pi 0.99.1 installs its bundled undici globals at startup. Keep this explicit
// fetch transport while allowing the other Web API classes to be installed.
Object.defineProperty(globalThis, 'fetch', { configurable: false, get: () => brokerFetch, set() {} });
