import { createServer, type Server } from "node:http";
import { connect, type Socket } from "node:net";
import type { Duplex } from "node:stream";
import {
  assertProviderEndpoint,
  resolveProviderEndpoint,
} from "../../provider-transport.js";
import type { HostExecutionMetadata } from "./execution-config.js";

/** Reject unencrypted protocols and CONNECT/SNI destination mismatches before upstream I/O. */
export function hostTlsServerName(bytes: Buffer): string | null {
  if (bytes.length < 5) return null;
  if (bytes[0] !== 22 || bytes[1] !== 3 || ![1, 2, 3].includes(bytes[2] ?? 0))
    throw Error("host_egress_rejected");
  const recordLength = bytes.readUInt16BE(3);
  if (recordLength > 16384) throw Error("host_egress_rejected");
  if (bytes.length < recordLength + 5) return null;
  const data = bytes.subarray(5, 5 + recordLength);
  if (data[0] !== 1 || data.length < 42) throw Error("host_egress_rejected");
  const size = data.readUIntBE(1, 3);
  if (size + 4 !== data.length) throw Error("host_egress_rejected");
  let offset = 38;
  const take = (length: number) => {
    if (
      !Number.isSafeInteger(length) ||
      length < 0 ||
      offset + length > data.length
    )
      throw Error("host_egress_rejected");
    const old = offset;
    offset += length;
    return old;
  };
  const byte = () =>
    data[take(1)] ??
    (() => {
      throw Error("host_egress_rejected");
    })();
  const short = () => data.readUInt16BE(take(2));
  take(byte());
  take(short());
  take(byte());
  const extensionEnd = offset + 2 + short();
  if (extensionEnd !== data.length) throw Error("host_egress_rejected");
  let serverName: string | undefined;
  while (offset < extensionEnd) {
    const type = short(),
      length = short(),
      end = offset + length;
    if (end > extensionEnd) throw Error("host_egress_rejected");
    if (type === 0) {
      if (serverName !== undefined || short() !== length - 2)
        throw Error("host_egress_rejected");
      if (byte() !== 0) throw Error("host_egress_rejected");
      const nameLength = short();
      const nameBytes = data.subarray(take(nameLength), offset);
      if (nameBytes.some((byte) => byte > 127 || byte < 33))
        throw Error("host_egress_rejected");
      serverName = nameBytes.toString("ascii");
      if (
        offset !== end ||
        !/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(serverName)
      )
        throw Error("host_egress_rejected");
    } else take(length);
  }
  if (!serverName) throw Error("host_egress_rejected");
  return serverName;
}

/** Bounded CONNECT parser over owned Run channels; no listening service, persistence, retries or raw logging. */
export class HostConnectBroker {
  private server: Server | undefined;
  private readonly sockets = new Set<Duplex>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private attempts = 0;
  private bytes = 0;
  private stopped = false;
  private enabled = false;
  private readonly origin: URL;
  constructor(
    private readonly grant: NonNullable<HostExecutionMetadata["network"]>,
    private readonly assertCurrent: () => void,
    private readonly beforeConnect: () => Promise<void>,
  ) {
    this.origin = assertProviderEndpoint(grant.origin, "external").url;
    if (
      this.origin.origin !== grant.origin ||
      !Number.isSafeInteger(grant.maxConnections) ||
      grant.maxConnections < 1 ||
      grant.maxConnections > 8 ||
      !Number.isSafeInteger(grant.maxBytes) ||
      grant.maxBytes < 1 ||
      grant.maxBytes > 16777216 ||
      !Number.isSafeInteger(grant.maxDurationMs) ||
      grant.maxDurationMs < 1 ||
      grant.maxDurationMs > 300000
    )
      throw Error("host_egress_rejected");
  }
  enable() {
    this.assertLive();
    this.enabled = true;
  }
  private assertLive() {
    if (this.stopped) throw Error("host_egress_closed");
    this.assertCurrent();
  }
  attach(channels: Socket[]) {
    if (
      !Array.isArray(channels) ||
      channels.length < 1 ||
      channels.length > this.grant.maxConnections
    )
      throw Error("host_egress_rejected");
    if (this.server || this.stopped) throw Error("illegal_transition");
    const server = createServer(
      { maxHeaderSize: 4096, requestTimeout: 5000, headersTimeout: 5000 },
      (_req, res) => {
        res.writeHead(403);
        res.end();
      },
    );
    this.server = server;
    server.on("connection", (socket) => {
      this.track(socket);
      socket.setTimeout(this.grant.maxDurationMs, () => socket.destroy());
      if (this.sockets.size > 16) socket.destroy();
    });
    server.on("clientError", (_error, socket) => socket.destroy());
    server.on("connect", (request, client, head) => {
      void this.tunnel(request.url ?? "", client, head).catch(() =>
        client.destroy(),
      );
    });
    server.on("error", () => {
      void this.close();
    });
    for (const channel of channels) server.emit("connection", channel);
    this.timer = setTimeout(() => {
      void this.close();
    }, this.grant.maxDurationMs);
  }
  private track(socket: Duplex) {
    this.sockets.add(socket);
    socket.once("close", () => this.sockets.delete(socket));
    socket.on("error", () => {
      /* Socket failure is observed by the owning connection. */
    });
  }
  private account(data: Buffer) {
    this.assertLive();
    this.bytes += data.length;
    if (this.bytes > this.grant.maxBytes)
      throw Error("host_egress_budget_exceeded");
  }
  private async tunnel(authority: string, client: Duplex, head: Buffer) {
    this.assertLive();
    const clientClosed = () => client.destroyed;
    if (
      !this.enabled ||
      ++this.attempts > this.grant.maxConnections ||
      authority !== `${this.origin.hostname}:${this.origin.port || "443"}`
    ) {
      client.destroy();
      return;
    }
    // No early CONNECT body, request smuggling, cleartext, or arbitrary raw TCP.
    if (head.length) {
      client.destroy();
      return;
    }
    client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    let hello = Buffer.alloc(0);
    const queue = (data: Buffer) => {
      try {
        this.assertLive();
        if (hello.length + data.length > 65536)
          throw Error("host_egress_rejected");
        hello = Buffer.concat([hello, data]);
      } catch {
        client.destroy();
      }
    };
    client.once("end", () => {
      client.destroy();
    });
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        done(Error("host_egress_rejected"));
      }, 5000);
      const onClose = () => {
        done(Error("host_egress_closed"));
      };
      const done = (error?: Error) => {
        clearTimeout(timer);
        client.off("data", onData);
        client.off("close", onClose);
        if (error) {
          client.pause();
          reject(error);
        } else {
          client.on("data", queue);
          resolve();
        }
      };
      const onData = (data: Buffer) => {
        try {
          this.assertLive();
          hello = Buffer.concat([hello, data]);
          if (hello.length > 65536) throw Error();
          const name = hostTlsServerName(hello);
          if (name === null) return;
          if (name !== this.origin.hostname) throw Error();
          done();
        } catch {
          done(Error("host_egress_rejected"));
        }
      };
      client.on("data", onData);
      client.once("close", onClose);
      client.resume();
    });
    await this.beforeConnect();
    this.assertLive();
    if (clientClosed()) throw Error("host_egress_closed");
    const target = await resolveProviderEndpoint(this.grant.origin, "external");
    await this.beforeConnect();
    this.assertLive();
    if (clientClosed()) throw Error("host_egress_closed");
    if (target.url.origin !== this.origin.origin)
      throw Error("host_egress_rejected");
    // The validated numeric address is the only connect target; never re-resolve via net.connect.
    const upstream = connect({
      host: target.address.address,
      port: Number(this.origin.port || 443),
      family: target.address.family,
    });
    this.track(upstream);
    const stop = () => {
      upstream.destroy();
      client.destroy();
    };
    client.once("close", stop);
    client.once("end", stop);
    if (clientClosed()) {
      stop();
      return;
    }
    upstream.once("close", stop);
    (client as Socket).setTimeout(this.grant.maxDurationMs, stop);
    upstream.setTimeout(Math.min(this.grant.maxDurationMs, 120000), stop);
    const forward = (from: Duplex, to: Duplex, data: Buffer) => {
      try {
        this.account(data);
        if (!to.write(data)) from.pause();
      } catch {
        stop();
      }
    };
    await new Promise<void>((resolve, reject) => {
      upstream.once("connect", resolve);
      upstream.once("error", () => {
        reject(Error("host_egress_failed"));
      });
    });
    client.off("data", queue);
    client.on("data", (data: Buffer) => {
      forward(client, upstream, data);
    });
    upstream.on("data", (data: Buffer) => {
      forward(upstream, client, data);
    });
    client.on("drain", () => upstream.resume());
    upstream.on("drain", () => client.resume());
    this.account(hello);
    upstream.write(hello);
    client.resume();
  }
  async close() {
    this.stopped = true;
    this.enabled = false;
    if (this.timer) clearTimeout(this.timer);
    for (const socket of this.sockets) socket.destroy();
    this.sockets.clear();
    const server = this.server;
    this.server = undefined;
    if (server)
      await new Promise<void>((resolve) =>
        server.close(() => {
          resolve();
        }),
      );
  }
}
