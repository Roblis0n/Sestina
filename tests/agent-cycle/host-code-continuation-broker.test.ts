import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createServer, connect, type Server, type Socket } from "node:net";
import { Server as HttpServer } from "node:http";
import { connect as connectTls } from "node:tls";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  HostConnectBroker,
  ProcessHostRunConnection,
  installationIdentity,
  type HostInstallation,
  type HostExecutionConfigurationProvider,
  hostTlsServerName,
  type HostExecutionMetadata,
  type resolveProviderEndpoint,
} from "@sestina/application";

// Every broker/client/upstream socket is real, bounded, and owned locally.
// The broker-unit fixture uses owned TCP pairs in place of inherited stdio.
// The process test uses real inherited stdio, with synthetic DNS and a narrowly
// scoped numeric loopback port redirect. These tests do not verify public DNS,
// a Provider, real credentials, model quality, or a third-party Host's proxy support.
const dns = vi.hoisted(() => ({
  resolve: vi.fn<typeof resolveProviderEndpoint>(),
  actual: undefined as unknown as typeof resolveProviderEndpoint,
}));
vi.mock(
  "../../packages/application/src/provider-transport.js",
  async (importOriginal) => {
    const actual =
      await importOriginal<typeof import("@sestina/application")>();
    dns.actual = actual.resolveProviderEndpoint;
    return { ...actual, resolveProviderEndpoint: dns.resolve };
  },
);

// The integrated launch recipe pins the official origin's port 443. Redirect
// only its injected numeric loopback address to our owned ephemeral listener.
// No socket, connect event, read, write, or upstream response is mocked.
const fixturePort = vi.hoisted(() => ({
  value: undefined as number | undefined,
}));
vi.mock("node:net", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:net")>();
  return {
    ...actual,
    connect: new Proxy(actual.connect, {
      apply(target, thisArgument: unknown, argumentsList: unknown[]) {
        const options = argumentsList[0];
        if (
          fixturePort.value !== undefined &&
          typeof options === "object" &&
          options !== null &&
          "host" in options &&
          options.host === "127.0.0.1" &&
          "port" in options &&
          options.port === 443
        ) {
          argumentsList[0] = { ...options, port: fixturePort.value };
        }
        return Reflect.apply(target, thisArgument, argumentsList) as Socket;
      },
    }),
  };
});

type Grant = NonNullable<HostExecutionMetadata["network"]>;
const hostname = "synthetic-provider.invalid";
const deadlineMs = 1800;
const cleanups: (() => Promise<void>)[] = [];
function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
async function until(
  check: () => boolean,
  label: string,
  timeout = deadlineMs,
) {
  const end = Date.now() + timeout;
  while (!check()) {
    if (Date.now() >= end) throw Error(`Timed out waiting for ${label}`);
    await new Promise<void>((resolve) => setTimeout(resolve, 5));
  }
}
async function bounded<T>(
  promise: Promise<T>,
  label: string,
  timeout = deadlineMs,
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(Error(`Timed out waiting for ${label}`));
        }, timeout);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
function observe(socket: Socket) {
  const chunks: Buffer[] = [];
  const closed = deferred();
  socket.on("data", (data: Buffer) => chunks.push(Buffer.from(data)));
  socket.on("error", () => {
    /* Closure is asserted by the owning test. */
  });
  socket.once("close", () => {
    closed.resolve();
  });
  return {
    socket,
    closed: closed.promise,
    data: () => Buffer.concat(chunks),
  };
}
type Peer = ReturnType<typeof observe>;
function peer(peers: Peer[], index: number) {
  const value = peers[index];
  if (!value) throw Error(`Missing owned upstream ${index}`);
  return value;
}
async function closeServer(server: Server) {
  if (server.listening)
    await bounded(
      new Promise<void>((resolve) =>
        server.close(() => {
          resolve();
        }),
      ),
      "fixture server cleanup",
    );
}
async function fixture(
  overrides: Partial<Grant> = {},
  options: {
    enabled?: boolean;
    attached?: boolean;
    beforeConnect?: () => Promise<void>;
    onUpstream?: (socket: Socket) => void;
  } = {},
) {
  const upstreams: Peer[] = [];
  const clients: Peer[] = [];
  const channels: Socket[] = [];
  const inbound = createServer((socket) => {
    socket.on("error", () => {
      /* Channel closure is checked by the owning test. */
    });
    channels.push(socket);
  });
  const upstream = createServer((socket) => {
    upstreams.push(observe(socket));
    options.onUpstream?.(socket);
  });
  await new Promise<void>((resolve, reject) => {
    upstream.once("error", reject);
    upstream.listen(0, "127.0.0.1", resolve);
  });
  const address = upstream.address();
  if (!address || typeof address === "string")
    throw Error("missing fixture address");
  const origin = `https://${hostname}:${address.port}`;
  const target = {
    url: new URL(origin),
    host: hostname,
    address: { address: "127.0.0.1", family: 4 },
  };
  dns.resolve.mockResolvedValue(target);
  const grant: Grant = {
    origin,
    maxConnections: 4,
    maxBytes: 4096,
    maxDurationMs: 4000,
    ...overrides,
  };
  let current = true;
  const assertCurrent = vi.fn(() => {
    if (!current) throw Error("configuration_changed");
  });
  const beforeConnect = vi.fn(
    options.beforeConnect ?? (() => Promise.resolve()),
  );
  const broker = new HostConnectBroker(grant, assertCurrent, beforeConnect);
  cleanups.push(async () => {
    for (const client of clients) client.socket.destroy();
    for (const channel of channels) channel.destroy();
    await bounded(broker.close(), "broker cleanup");
    for (const peer of upstreams) peer.socket.destroy();
    await closeServer(upstream);
    await closeServer(inbound);
  });
  await new Promise<void>((resolve, reject) => {
    inbound.once("error", reject);
    inbound.listen(0, "127.0.0.1", resolve);
  });
  const inboundAddress = inbound.address();
  if (!inboundAddress || typeof inboundAddress === "string")
    throw Error("missing channel fixture address");
  // One extra unapproved pair is reserved for reattachment/limit tests. It is
  // never handed to the broker by the fixture or used for an outbound request.
  for (let i = 0; i <= grant.maxConnections; i++) {
    const client = observe(
      connect({ host: "127.0.0.1", port: inboundAddress.port }),
    );
    clients.push(client);
    await bounded(
      new Promise<void>((resolve, reject) => {
        client.socket.once("connect", resolve);
        client.socket.once("error", reject);
      }),
      "owned channel connection",
    );
  }
  await until(
    () => channels.length === clients.length,
    "all owned channels accepted",
  );
  if (options.attached !== false)
    broker.attach(channels.slice(0, grant.maxConnections));
  if (options.enabled !== false) broker.enable();
  const authority = `${hostname}:${address.port}`;
  let nextClient = 0;
  async function open(
    raw = `CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\n\r\n`,
  ) {
    const client = peer(clients, nextClient++);
    client.socket.write(raw);
    await new Promise<void>((resolve) => setImmediate(resolve));
    return client;
  }
  async function handshake(bytes = hello()) {
    const client = await open();
    await until(
      () => client.data().includes(Buffer.from("\r\n\r\n")),
      "CONNECT acknowledgement",
    );
    expect(client.data().toString()).toBe(
      "HTTP/1.1 200 Connection Established\r\n\r\n",
    );
    client.socket.write(bytes);
    return client;
  }
  return {
    broker,
    grant,
    target,
    origin,
    authority,
    channels,
    clients,
    upstreams,
    open,
    handshake,
    assertCurrent,
    beforeConnect,
    revoke: () => {
      current = false;
    },
  };
}
function u16(value: number) {
  const bytes = Buffer.alloc(2);
  bytes.writeUInt16BE(value);
  return bytes;
}
function extension(type: number, bytes: Buffer) {
  return Buffer.concat([u16(type), u16(bytes.length), bytes]);
}
function sni(name: Buffer) {
  const entry = Buffer.concat([Buffer.from([0]), u16(name.length), name]);
  return extension(0, Buffer.concat([u16(entry.length), entry]));
}
function hello(name: string | Buffer = hostname, extensions?: Buffer[]) {
  const names = extensions ?? [
    sni(typeof name === "string" ? Buffer.from(name) : name),
  ];
  const allExtensions = Buffer.concat(names);
  const body = Buffer.concat([
    Buffer.from([3, 3]),
    Buffer.alloc(32, 0x42), // TLS 1.2 client version/random
    Buffer.from([0]), // empty session ID
    u16(2),
    Buffer.from([0x00, 0x2f]), // TLS_RSA_WITH_AES_128_CBC_SHA
    Buffer.from([1, 0]), // null compression
    u16(allExtensions.length),
    allExtensions,
  ]);
  const header = Buffer.alloc(4);
  header[0] = 1;
  header.writeUIntBE(body.length, 1, 3);
  const handshake = Buffer.concat([header, body]);
  return Buffer.concat([
    Buffer.from([22, 3, 1]),
    u16(handshake.length),
    handshake,
  ]);
}

beforeEach(() => {
  dns.resolve.mockReset();
  fixturePort.value = undefined;
});
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

describe("Host TLS ClientHello boundary", () => {
  it("accepts the exact SNI and waits for every fragmented TCP prefix", () => {
    const bytes = hello();
    for (let end = 0; end < bytes.length; end++)
      expect(hostTlsServerName(bytes.subarray(0, end))).toBeNull();
    expect(hostTlsServerName(bytes)).toBe(hostname);
    expect(
      hostTlsServerName(
        hello(hostname, [
          extension(10, Buffer.from([0, 0])),
          sni(Buffer.from(hostname)),
        ]),
      ),
    ).toBe(hostname);
  });
  it.each([
    ["cleartext", Buffer.from("GET / HTTP/1.1\r\n\r\n")],
    ["non-handshake record", Buffer.from([23, 3, 3, 0, 0])],
    ["unsupported record version", Buffer.from([22, 2, 0, 0, 0])],
    ["oversized record", Buffer.from([22, 3, 3, 0x40, 1])],
    ["empty record", Buffer.from([22, 3, 3, 0, 0])],
    ["missing SNI", hello(hostname, [])],
    [
      "duplicate SNI",
      hello(hostname, [sni(Buffer.from(hostname)), sni(Buffer.from(hostname))]),
    ],
    ["empty SNI", hello("")],
    ["embedded NUL", hello(`${hostname}\0.attacker.invalid`)],
  ])("rejects %s without attempting a destination", (_name, bytes) => {
    expect(() => hostTlsServerName(bytes)).toThrow("host_egress_rejected");
  });
  it("rejects non-ASCII SNI rather than masking high bits into an allowed name", () => {
    const name = Buffer.from(hostname);
    name[0] = name.readUInt8(0) | 0x80;
    expect(() => hostTlsServerName(hello(name))).toThrow(
      "host_egress_rejected",
    );
  });
  it("rejects a malformed handshake length and overrun extension", () => {
    const size = hello();
    size.writeUIntBE(1, 6, 3);
    expect(() => hostTlsServerName(size)).toThrow("host_egress_rejected");
    const overrun = hello();
    overrun.writeUInt16BE(0xffff, 54);
    expect(() => hostTlsServerName(overrun)).toThrow("host_egress_rejected");
  });
});

describe("Host public-address resolver policy with synthetic DNS results", () => {
  it.each([
    ["private IPv4", [{ address: "10.0.0.1", family: 4 }]],
    ["metadata", [{ address: "169.254.169.254", family: 4 }]],
    ["loopback IPv6", [{ address: "::1", family: 6 }]],
    [
      "mixed public/private",
      [
        { address: "93.184.216.34", family: 4 },
        { address: "127.0.0.1", family: 4 },
      ],
    ],
    ["empty answer", []],
    [
      "oversized answer",
      Array.from({ length: 33 }, () => ({
        address: "93.184.216.34",
        family: 4,
      })),
    ],
  ])(
    "rejects every synthetic %s answer without opening sockets",
    async (_label, addresses) => {
      const resolver = vi.fn().mockResolvedValue(addresses);
      await expect(
        dns.actual(`https://${hostname}`, "external", resolver),
      ).rejects.toThrow("provider_endpoint_rejected");
      expect(resolver).toHaveBeenCalledExactlyOnceWith(hostname, {
        all: true,
        verbatim: true,
      });
    },
  );
  it("selects a checked numeric public address without resolving it a second time", async () => {
    const resolver = vi.fn().mockResolvedValue([
      { address: "93.184.216.34", family: 4 },
      { address: "2606:4700:4700::1111", family: 6 },
    ]);
    const result = await dns.actual(
      `https://${hostname}`,
      "external",
      resolver,
    );
    expect(result.address).toEqual({ address: "93.184.216.34", family: 4 });
    expect(result.url.origin).toBe(`https://${hostname}`);
    expect(resolver).toHaveBeenCalledTimes(1);
    // No connection to either synthetic answer is attempted in this test.
  });
});

describe("Host CONNECT grant boundary", () => {
  const valid: Grant = {
    origin: `https://${hostname}`,
    maxConnections: 2,
    maxBytes: 4096,
    maxDurationMs: 1000,
  };
  it.each([
    { origin: `http://${hostname}` },
    { origin: "https://127.0.0.1" },
    { origin: "https://[::1]" },
    { origin: `https://${hostname}/path` },
    { origin: `https://user:synthetic@${hostname}` },
    { origin: `https://${hostname}?query=1` },
    { origin: `https://${hostname}#fragment` },
    { maxConnections: 0 },
    { maxConnections: 9 },
    { maxConnections: 1.5 },
    { maxBytes: 0 },
    { maxBytes: 16777217 },
    { maxBytes: NaN },
    { maxDurationMs: 0 },
    { maxDurationMs: 300001 },
    { maxDurationMs: Infinity },
  ])(
    "rejects an invalid standalone grant %j before a listener or DNS exists",
    (invalid) => {
      expect(
        () =>
          new HostConnectBroker(
            { ...valid, ...invalid },
            () => undefined,
            () => Promise.resolve(),
          ),
      ).toThrow();
      expect(dns.resolve).not.toHaveBeenCalled();
    },
  );
  it("does not permit a revoked grant to be enabled", async () => {
    const broker = new HostConnectBroker(
      valid,
      () => {
        throw Error("configuration_changed");
      },
      () => Promise.resolve(),
    );
    expect(() => {
      broker.enable();
    }).toThrow("configuration_changed");
    await broker.close();
    expect(dns.resolve).not.toHaveBeenCalled();
  });
});

describe("Host CONNECT broker with synthetic injected DNS and real owned sockets", () => {
  it("uses only explicitly attached channels and never opens an HTTP listener", async () => {
    const listen = vi.spyOn(HttpServer.prototype, "listen");
    try {
      const f = await fixture();
      const client = await f.handshake();
      await until(
        () => f.upstreams[0]?.data().length === hello().length,
        "attached channel handshake",
      );
      expect(listen).not.toHaveBeenCalled();
      await f.broker.close();
      await bounded(client.closed, "attached channel teardown");
    } finally {
      listen.mockRestore();
    }
  });
  it("rejects empty or excessive channel attachment before any request", async () => {
    const f = await fixture(
      { maxConnections: 1 },
      { attached: false, enabled: false },
    );
    expect(() => {
      f.broker.attach([]);
    }).toThrow();
    expect(() => {
      f.broker.attach(f.channels);
    }).toThrow();
    expect(dns.resolve).not.toHaveBeenCalled();
    expect(f.upstreams).toHaveLength(0);
  });
  it("forwards a legitimate exact-origin TLS hello, pins the numeric target, and transports both directions", async () => {
    const f = await fixture();
    const client = await f.open();
    await until(
      () => client.data().includes(Buffer.from("\r\n\r\n")),
      "CONNECT acknowledgement",
    );
    const bytes = hello();
    client.socket.write(bytes.subarray(0, 4));
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(dns.resolve).not.toHaveBeenCalled();
    client.socket.write(bytes.subarray(4, 31));
    client.socket.write(bytes.subarray(31));
    await until(
      () => f.upstreams[0]?.data().length === bytes.length,
      "complete pinned ClientHello",
    );
    expect(f.upstreams[0]?.data()).toEqual(bytes);
    expect(dns.resolve).toHaveBeenCalledExactlyOnceWith(f.origin, "external");
    expect(f.beforeConnect).toHaveBeenCalledTimes(2);
    // .invalid cannot resolve to this loopback server: receipt proves the broker
    // used the injected numeric address, not a second hostname lookup.
    const outbound = Buffer.from([23, 3, 3, 0, 4, 1, 2, 3, 4]);
    client.socket.write(outbound);
    await until(
      () => f.upstreams[0]?.data().length === bytes.length + outbound.length,
      "outbound tunnel data",
    );
    expect(f.upstreams[0]?.data()).toEqual(Buffer.concat([bytes, outbound]));
    const inbound = Buffer.from([23, 3, 3, 0, 3, 8, 7, 6]);
    peer(f.upstreams, 0).socket.write(inbound);
    await until(() => client.data().includes(inbound), "inbound tunnel data");
    client.socket.destroy();
    await bounded(
      peer(f.upstreams, 0).closed,
      "upstream teardown on client cancellation",
    );
  });
  it("accepts the ClientHello produced by Node TLS on a real attached socket", async () => {
    const f = await fixture();
    const client = await f.open();
    await until(
      () => client.data().includes(Buffer.from("\r\n\r\n")),
      "CONNECT acknowledgement for Node TLS",
    );
    const tls = connectTls({
      socket: client.socket,
      servername: hostname,
      minVersion: "TLSv1.2",
      maxVersion: "TLSv1.3",
    });
    tls.on("error", () => {
      /* No TLS server is claimed by this byte-capture fixture. */
    });
    try {
      await until(
        () => Boolean(f.upstreams[0]?.data().length),
        "Node-generated ClientHello at the pinned upstream",
      );
      expect(hostTlsServerName(peer(f.upstreams, 0).data())).toBe(hostname);
      expect(dns.resolve).toHaveBeenCalledExactlyOnceWith(f.origin, "external");
    } finally {
      tls.destroy();
    }
    await bounded(peer(f.upstreams, 0).closed, "Node TLS client teardown");
  });
  it("cancels while the first authorization checkpoint is pending without resolving DNS", async () => {
    const entered = deferred();
    const release = deferred();
    const f = await fixture(
      {},
      {
        beforeConnect: async () => {
          entered.resolve();
          await release.promise;
        },
      },
    );
    const client = await f.handshake();
    await bounded(entered.promise, "first authorization checkpoint");
    await bounded(f.broker.close(), "cancel first authorization checkpoint");
    release.resolve();
    await bounded(client.closed, "first-checkpoint client teardown");
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(dns.resolve).not.toHaveBeenCalled();
    expect(f.upstreams).toHaveLength(0);
  });
  it("requires explicit enablement before CONNECT", async () => {
    const f = await fixture({}, { enabled: false });
    const client = await f.open();
    await bounded(client.closed, "disabled broker denial");
    expect(dns.resolve).not.toHaveBeenCalled();
    expect(f.upstreams).toHaveLength(0);
  });
  it.each([
    "other.invalid",
    `${hostname}.attacker.invalid`,
    `user@${hostname}`,
    "127.0.0.1",
  ])("rejects wrong authority %s before DNS", async (host) => {
    const f = await fixture();
    const client = await f.open(
      `CONNECT ${host}:${new URL(f.origin).port} HTTP/1.1\r\n\r\n`,
    );
    await bounded(client.closed, "wrong authority denial");
    expect(dns.resolve).not.toHaveBeenCalled();
    expect(f.upstreams).toHaveLength(0);
  });
  it("rejects a changed port, absolute URI, and early CONNECT body", async () => {
    const f = await fixture();
    for (const request of [
      `CONNECT ${hostname}:443 HTTP/1.1\r\n\r\n`,
      `CONNECT ${f.origin} HTTP/1.1\r\n\r\n`,
      `CONNECT ${f.authority} HTTP/1.1\r\n\r\nSMUGGLED`,
    ]) {
      const client = await f.open(request);
      await bounded(client.closed, "malformed CONNECT denial");
    }
    expect(dns.resolve).not.toHaveBeenCalled();
  });
  it("rejects ordinary HTTP, malformed HTTP, and oversized headers without DNS", async () => {
    const f = await fixture();
    const ordinary = await f.open(
      "GET / HTTP/1.1\r\nHost: synthetic.invalid\r\nConnection: close\r\n\r\n",
    );
    await bounded(ordinary.closed, "ordinary HTTP response");
    expect(ordinary.data().toString()).toContain("403");
    for (const request of [
      "NOT HTTP\r\n\r\n",
      `CONNECT ${f.authority} HTTP/1.1\r\nX: ${"x".repeat(8192)}\r\n\r\n`,
    ]) {
      const client = await f.open(request);
      await bounded(client.closed, "malformed HTTP denial");
    }
    expect(dns.resolve).not.toHaveBeenCalled();
  });
  it.each([
    ["wrong SNI", hello("wrong.invalid")],
    ["missing SNI", hello(hostname, [])],
    ["cleartext after CONNECT", Buffer.from("GET / HTTP/1.1\r\n\r\n")],
    ["oversized TLS record", Buffer.from([22, 3, 3, 0x40, 1])],
    [
      "oversized initial frame",
      Buffer.concat([Buffer.from([22, 3, 3, 0xff, 0xff]), Buffer.alloc(65537)]),
    ],
  ])("rejects %s before any upstream connection", async (_label, bytes) => {
    const f = await fixture();
    const client = await f.handshake(bytes);
    await bounded(client.closed, "TLS gate rejection");
    expect(dns.resolve).not.toHaveBeenCalled();
    expect(f.upstreams).toHaveLength(0);
  });
  it.each([
    ["private IPv4", [{ address: "10.0.0.1", family: 4 }]],
    ["metadata", [{ address: "169.254.169.254", family: 4 }]],
    ["loopback IPv6", [{ address: "::1", family: 6 }]],
    [
      "mixed public/private",
      [
        { address: "93.184.216.34", family: 4 },
        { address: "127.0.0.1", family: 4 },
      ],
    ],
    ["no addresses", []],
  ])(
    "uses the real resolver policy to reject synthetic %s DNS results",
    async (_label, addresses) => {
      const f = await fixture();
      // This invokes production all-address validation with a controlled DNS
      // result; it is deliberately not evidence of a real public resolver call.
      dns.resolve.mockImplementation((endpoint, locality) =>
        dns.actual(endpoint, locality, vi.fn().mockResolvedValue(addresses)),
      );
      const client = await f.handshake();
      await bounded(client.closed, "private DNS denial");
      expect(dns.resolve).toHaveBeenCalledExactlyOnceWith(f.origin, "external");
      expect(f.upstreams).toHaveLength(0);
    },
  );
  it("rejects a resolved origin different from the approved destination", async () => {
    const f = await fixture();
    dns.resolve.mockResolvedValue({
      ...f.target,
      url: new URL("https://changed.invalid"),
    });
    const client = await f.handshake();
    await bounded(client.closed, "resolved origin mismatch");
    expect(f.upstreams).toHaveLength(0);
  });
  it("does not retry a DNS failure or fall back to another destination", async () => {
    const f = await fixture();
    dns.resolve.mockRejectedValue(Error("synthetic_dns_unavailable"));
    const client = await f.handshake();
    await bounded(client.closed, "DNS failure closure");
    expect(dns.resolve).toHaveBeenCalledTimes(1);
    expect(f.upstreams).toHaveLength(0);
  });
  it("does not replenish an exhausted channel budget by attaching another connection", async () => {
    const f = await fixture({ maxConnections: 1 });
    const first = await f.handshake();
    await until(
      () => f.upstreams[0]?.data().length === hello().length,
      "first permitted connection",
    );
    first.socket.destroy();
    await bounded(peer(f.upstreams, 0).closed, "first connection close");
    expect(() => {
      f.broker.attach([peer(f.clients, 1).socket]);
    }).toThrow("illegal_transition");
    expect(dns.resolve).toHaveBeenCalledTimes(1);
    expect(f.upstreams).toHaveLength(1);
  });
  it("does not replenish the channel budget after a rejected authority attempt", async () => {
    const f = await fixture({ maxConnections: 1 });
    const invalid = await f.open("CONNECT wrong.invalid:443 HTTP/1.1\r\n\r\n");
    await bounded(invalid.closed, "invalid authority close");
    expect(() => {
      f.broker.attach([peer(f.clients, 1).socket]);
    }).toThrow("illegal_transition");
    expect(dns.resolve).not.toHaveBeenCalled();
  });
  it("enforces aggregate bytes across connections and both directions without forwarding the excess", async () => {
    const bytes = hello();
    const f = await fixture({ maxBytes: bytes.length * 2 + 8 });
    const first = await f.handshake(bytes);
    await until(
      () => f.upstreams[0]?.data().length === bytes.length,
      "first hello",
    );
    const second = await f.handshake(bytes);
    await until(
      () => f.upstreams[1]?.data().length === bytes.length,
      "second hello",
    );
    first.socket.write(Buffer.from("1234"));
    await until(
      () => f.upstreams[0]?.data().length === bytes.length + 4,
      "four outbound budget bytes",
    );
    peer(f.upstreams, 1).socket.write(Buffer.from("5678"));
    await until(
      () => second.data().includes(Buffer.from("5678")),
      "four inbound budget bytes",
    );
    first.socket.write(Buffer.from("EXCESS"));
    await bounded(first.closed, "aggregate byte budget rejection");
    await bounded(peer(f.upstreams, 0).closed, "over-budget upstream closure");
    expect(peer(f.upstreams, 0).data()).toEqual(
      Buffer.concat([bytes, Buffer.from("1234")]),
    );
    peer(f.upstreams, 1).socket.write(Buffer.from("ALSO-EXCESS"));
    await bounded(second.closed, "remaining connection byte rejection");
    expect(second.data().includes(Buffer.from("ALSO-EXCESS"))).toBe(false);
  });
  it("counts the initial ClientHello before forwarding any of it", async () => {
    const f = await fixture({ maxBytes: hello().length - 1 });
    const client = await f.handshake();
    await bounded(client.closed, "oversized first write rejection");
    expect(f.upstreams.every((peer) => peer.data().length === 0)).toBe(true);
  });
  it("expires an idle or partial-handshake client and closes owned channels", async () => {
    const f = await fixture({ maxDurationMs: 80 });
    const client = await f.handshake(hello().subarray(0, 8));
    await bounded(client.closed, "run deadline closes partial TLS");
    expect(dns.resolve).not.toHaveBeenCalled();
    expect(
      f.channels
        .slice(0, f.grant.maxConnections)
        .every((channel) => channel.destroyed),
    ).toBe(true);
    expect(() => {
      f.broker.enable();
    }).toThrow("host_egress_closed");
  });
  it("expires a live tunnel even when its sockets are active", async () => {
    const f = await fixture({ maxDurationMs: 160 });
    const client = await f.handshake();
    await until(
      () => f.upstreams[0]?.data().length === hello().length,
      "live tunnel before deadline",
    );
    const interval = setInterval(() => {
      if (!client.socket.destroyed) client.socket.write(Buffer.from("x"));
    }, 15);
    try {
      await bounded(client.closed, "absolute run deadline");
      await bounded(peer(f.upstreams, 0).closed, "expired upstream close");
    } finally {
      clearInterval(interval);
    }
    expect(dns.resolve).toHaveBeenCalledTimes(1);
  });
  it("rechecks configuration after DNS resolves and before creating an upstream socket", async () => {
    const f = await fixture();
    const pending = deferred<typeof f.target>();
    dns.resolve.mockReturnValue(pending.promise);
    const client = await f.handshake();
    await until(() => dns.resolve.mock.calls.length === 1, "pending DNS");
    f.revoke();
    pending.resolve(f.target);
    await bounded(client.closed, "revoked pending DNS closure");
    expect(f.upstreams).toHaveLength(0);
  });
  it("rejects configuration clear during the final asynchronous before-connect check", async () => {
    const ready = deferred();
    const release = deferred();
    let calls = 0;
    const f = await fixture(
      {},
      {
        beforeConnect: async () => {
          if (++calls === 2) {
            ready.resolve();
            await release.promise;
          }
        },
      },
    );
    const client = await f.handshake();
    await bounded(ready.promise, "final authorization checkpoint");
    f.revoke();
    release.resolve();
    await bounded(client.closed, "cleared configuration closure");
    expect(f.upstreams).toHaveLength(0);
  });
  it("rechecks revocation immediately before the first upstream bytes", async () => {
    let revoke: () => void = () => {
      throw Error("revoke fixture not initialized");
    };
    const f = await fixture(
      {},
      {
        onUpstream: () => {
          revoke();
        },
      },
    );
    revoke = f.revoke;
    const client = await f.handshake();
    await bounded(client.closed, "first-write revocation closure");
    await until(() => f.upstreams.length === 1, "accepted owned upstream");
    await bounded(peer(f.upstreams, 0).closed, "revoked upstream close");
    expect(peer(f.upstreams, 0).data()).toHaveLength(0);
  });
  it.each(["outbound", "inbound"])(
    "rechecks revocation before forwarding %s data on an established tunnel",
    async (direction) => {
      const f = await fixture();
      const client = await f.handshake();
      await until(
        () => f.upstreams[0]?.data().length === hello().length,
        "established tunnel",
      );
      f.revoke();
      const sentinel = Buffer.from("AFTER-CONFIGURATION-CLEAR");
      (direction === "outbound"
        ? client.socket
        : peer(f.upstreams, 0).socket
      ).write(sentinel);
      await bounded(client.closed, "revoked tunnel close");
      await bounded(peer(f.upstreams, 0).closed, "revoked upstream teardown");
      expect(client.data().includes(sentinel)).toBe(false);
      expect(peer(f.upstreams, 0).data().includes(sentinel)).toBe(false);
    },
  );
  it("cancels a pending DNS resolution without a late upstream connection", async () => {
    const f = await fixture();
    const pending = deferred<typeof f.target>();
    dns.resolve.mockReturnValue(pending.promise);
    const client = await f.handshake();
    await until(
      () => dns.resolve.mock.calls.length === 1,
      "pending DNS before cancellation",
    );
    await bounded(f.broker.close(), "cancel broker while DNS pending");
    pending.resolve(f.target);
    await bounded(client.closed, "cancelled local client");
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(f.upstreams).toHaveLength(0);
    expect(
      f.channels
        .slice(0, f.grant.maxConnections)
        .every((channel) => channel.destroyed),
    ).toBe(true);
  });
  it("does not open or write an upstream after its client disconnects during pending DNS", async () => {
    const f = await fixture();
    const pending = deferred<typeof f.target>();
    dns.resolve.mockReturnValue(pending.promise);
    const client = await f.handshake();
    await until(
      () => dns.resolve.mock.calls.length === 1,
      "pending DNS before client close",
    );
    client.socket.destroy();
    await bounded(client.closed, "cancel client while resolving");
    // Allow the server-side close event to arrive before releasing resolution.
    await new Promise<void>((resolve) => setTimeout(resolve, 30));
    pending.resolve(f.target);
    await new Promise<void>((resolve) => setTimeout(resolve, 50));
    expect(f.upstreams).toHaveLength(0);
  });
  it("closes all owned sockets and is idempotent", async () => {
    const f = await fixture();
    const first = await f.handshake();
    await until(
      () => f.upstreams[0]?.data().length === hello().length,
      "owned tunnel",
    );
    const partial = await f.handshake(hello().subarray(0, 3));
    await bounded(f.broker.close(), "explicit cancellation");
    await Promise.all([
      bounded(first.closed, "first client close"),
      bounded(partial.closed, "partial client close"),
      bounded(peer(f.upstreams, 0).closed, "upstream close"),
    ]);
    await bounded(f.broker.close(), "repeat cancellation");
    expect(
      f.channels
        .slice(0, f.grant.maxConnections)
        .every((channel) => channel.destroyed),
    ).toBe(true);
    expect(() => {
      f.broker.enable();
    }).toThrow("host_egress_closed");
    expect(() => {
      f.broker.attach([peer(f.clients, f.grant.maxConnections).socket]);
    }).toThrow("illegal_transition");
  });
});

it("runs a confined synthetic Host through real inherited proxy channels with injected DNS and fixture port", async () => {
  const root = await mkdtemp(join(tmpdir(), "sestina-broker-process-"));
  const script = join(root, "synthetic-pi.cjs");
  const serverPeers: Peer[] = [];
  const expectedHello = hello("api.openai.com");
  const upstream = createServer((socket) => {
    const observed = observe(socket);
    serverPeers.push(observed);
    let replied = false;
    socket.on("data", () => {
      if (!replied && observed.data().length >= expectedHello.length) {
        replied = true;
        socket.write("synthetic-owned-upstream-reply");
      }
    });
  });
  let connection: ProcessHostRunConnection | undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      upstream.once("error", reject);
      upstream.listen(0, "127.0.0.1", resolve);
    });
    const address = upstream.address();
    if (!address || typeof address === "string")
      throw Error("missing process fixture address");
    fixturePort.value = address.port;
    dns.resolve.mockResolvedValue({
      url: new URL("https://api.openai.com"),
      host: "api.openai.com",
      address: { address: "127.0.0.1", family: 4 },
    });
    await writeFile(
      script,
      `
const emit=value=>process.stdout.write(JSON.stringify(value)+'\\n');
require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
 const value=JSON.parse(line);
 if(value.type==='get_state')return emit({type:'response',id:value.id,command:value.type,success:true,data:{sessionId:'synthetic-owned'}});
 if(value.type!=='prompt')return;
 emit({type:'response',id:value.id,command:value.type,success:true});
 const proxy=new URL(process.env.HTTPS_PROXY);
 const socket=require('node:net').connect({host:proxy.hostname,port:Number(proxy.port)});
 let buffer='',phase='connect',finished=false;
 const finish=success=>{
   if(finished)return;finished=true;clearTimeout(timer);socket.destroy();
   emit({type:'message_end',message:{role:'assistant',content:[{type:'text',text:JSON.stringify({tunnelReached:success,credentialSupplied:Boolean(process.env.OPENAI_API_KEY),ephemeralHome:process.env.HOME==='/work'})}],stopReason:'stop'}});
   emit({type:'agent_settled'});
 };
 const timer=setTimeout(()=>finish(false),3000);
 socket.on('error',()=>finish(false));
 socket.on('connect',()=>socket.write('CONNECT api.openai.com:443 HTTP/1.1\\r\\nHost: api.openai.com:443\\r\\n\\r\\n'));
 socket.on('data',data=>{
   buffer+=data.toString();
   if(phase==='connect'&&buffer.includes('\\r\\n\\r\\n')){
     if(!buffer.startsWith('HTTP/1.1 200'))return finish(false);
     phase='reply';buffer='';socket.write(Buffer.from(${JSON.stringify(expectedHello.toString("base64"))},'base64'));
   }else if(phase==='reply'&&buffer.includes('synthetic-owned-upstream-reply'))finish(true);
 });
});`,
    );
    const installation: HostInstallation = {
      product: "pi-cli",
      version: "0.99.1",
      executable: process.execPath,
      args: [script],
    };
    const configuration = {
      configurationId: "synthetic_config",
      requestedModel: "synthetic-model",
      runtimeReadPaths: [],
      network: {
        origin: "https://api.openai.com",
        maxConnections: 2,
        maxBytes: 1048576,
        maxDurationMs: 20000,
      },
      authentication: {
        kind: "environment" as const,
        variable: "OPENAI_API_KEY" as const,
        credentialId: "synthetic_key",
        generation: 1,
      },
    };
    const abort = new AbortController();
    let releases = 0,
      acquisitions = 0;
    const provider: HostExecutionConfigurationProvider = {
      describe: () => Promise.resolve(configuration),
      assertCurrent: () => {
        if (abort.signal.aborted) throw Error("configuration_changed");
      },
      signalFor: () => abort.signal,
      acquire: () => {
        acquisitions++;
        return Promise.resolve({
          value: "SYNTHETIC_NOT_A_REAL_KEY",
          signal: abort.signal,
          release: () => {
            releases++;
          },
        });
      },
    };
    const identity = await installationIdentity(installation, provider);
    connection = new ProcessHostRunConnection(installation, identity, provider);
    if (process.platform !== "linux" || process.arch !== "x64") {
      expect(identity.execution).toBeUndefined();
      const beforeWrite = vi.fn(),
        sent = vi.fn();
      await expect(
        connection.start("must not dispatch", beforeWrite, sent),
      ).rejects.toThrow("host_execution_boundary_unverified");
      expect(beforeWrite).not.toHaveBeenCalled();
      expect(sent).not.toHaveBeenCalled();
      expect(acquisitions).toBe(0);
      expect(releases).toBe(0);
      expect(dns.resolve).not.toHaveBeenCalled();
      expect(serverPeers).toHaveLength(0);
      return;
    }
    expect(identity.execution).toBeDefined();
    const result = await bounded(
      connection.start(
        "synthetic approved input",
        () => undefined,
        () => undefined,
      ),
      "confined Host tunnel",
      10000,
    );
    expect(result.status).toBe("completed");
    expect(acquisitions).toBe(1);
    expect(JSON.parse(result.text)).toEqual({
      tunnelReached: true,
      credentialSupplied: true,
      ephemeralHome: true,
    });
    expect(dns.resolve).toHaveBeenCalledExactlyOnceWith(
      "https://api.openai.com",
      "external",
    );
    expect(serverPeers).toHaveLength(1);
    expect(peer(serverPeers, 0).data()).toEqual(expectedHello);
    await connection.dispose();
    expect(releases).toBe(1);
    await bounded(
      peer(serverPeers, 0).closed,
      "confined Host upstream cleanup",
    );
  } finally {
    await connection?.dispose();
    for (const observed of serverPeers) observed.socket.destroy();
    await closeServer(upstream);
    fixturePort.value = undefined;
    await rm(root, { recursive: true, force: true });
  }
});
