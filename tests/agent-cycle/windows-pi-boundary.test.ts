import { expect, it } from "vitest";
import { cp, mkdir, mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { homedir } from "node:os";
import { createServer } from "node:net";
import { once } from "node:events";
import { executeWindows } from "../../packages/application/src/execution/windows-execution.js";
import { WindowsFetchBroker } from "../../packages/application/src/agent/hosts/windows-fetch-broker.js";
import { WINDOWS_PI_SYSTEM_PROMPT } from "../../packages/application/src/agent/hosts/windows-isolation.js";

it("real LPAC Node cannot bypass the pipe, read HOME/outside input, write, inherit secrets, or spawn", async () => {
  if (process.platform !== "win32") return;
  const area = await mkdtemp(resolve(".tmp/pi-boundary-")), root = join(area, "allowed");
  const canary = join(area, "unapproved.txt"), previous = process.env.SESTINA_TEST_SECRET;
  const server = createServer(socket => { reached++; socket.destroy(); }); let reached = 0;
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  try {
    await mkdir(root); await cp(resolve("runtimes/pi-windows/node.exe"), join(root, "node.exe"));
    await writeFile(canary, "synthetic-canary"); process.env.SESTINA_TEST_SECRET = "synthetic-secret";
    const result = await executeWindows({ launcherDirectory: resolve(".tmp/windows-execution"), root,
      executable: join(root, "node.exe"), timeoutMs: 8000, memoryBytes: 536870912, cpuSeconds: 4, maxOutputBytes: 65536,
      args: ["-e", `const fs=require('fs'),net=require('net'),cp=require('child_process');
        const check=fn=>{try{fn();return 'ALLOWED'}catch(e){return e.code}};
        const result={secret:!('SESTINA_TEST_SECRET' in process.env),home:process.env.USERPROFILE===process.cwd(),
          read:check(()=>fs.readFileSync(${JSON.stringify(canary)})),homeRead:check(()=>fs.readdirSync(${JSON.stringify(homedir())})),
          write:check(()=>fs.writeFileSync('unapproved.txt','x')),
          spawn:cp.spawnSync(process.execPath,['-e','process.exit(0)'],{stdio:'ignore'}).error?.code};
        Promise.all([['127.0.0.1',${(server.address() as {port:number}).port}],['198.51.100.1',443]].map(([host,port])=>new Promise(resolve=>{
          const s=net.connect({host,port});s.on('connect',()=>{s.destroy();resolve('CONNECTED')});s.on('error',e=>resolve(e.code));s.setTimeout(1500,()=>{s.destroy();resolve('TIMEOUT')});
        }))).then(network=>{result.network=network;process.stdout.write(JSON.stringify(result))});`],
      interactive: { onStarted: control => control.end() },
    });
    expect(result).toMatchObject({ started: true, exitCode: 0, reason: null });
    const facts = JSON.parse(result.stdout.toString());
    expect(facts).toMatchObject({ secret: true, home: true });
    for (const denied of [facts.read, facts.homeRead, facts.write, facts.spawn, ...facts.network])
      expect(["EACCES", "EPERM"]).toContain(denied);
    expect(reached).toBe(0); expect(await readFile(canary, "utf8")).toBe("synthetic-canary");
  } finally {
    if (previous === undefined) delete process.env.SESTINA_TEST_SECRET; else process.env.SESTINA_TEST_SECRET = previous;
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(area, { recursive: true, force: true, maxRetries: 3 });
  }
});

it("final broker recheck rejects changed destination, body, model, extra headers, or revoked grant before send", async () => {
  const root = "C:\\synthetic", prompt = "approved";
  const execution = { schemaVersion: "2.0.0" as const, boundary: "windows_lpac_brokered_v1" as const,
    runtimeDigest: "a".repeat(64), configurationId: "synthetic", requestedModel: "synthetic",
    network: { origin: "http://127.0.0.1:9", maxConnections: 1, maxBytes: 65536, maxDurationMs: 1000 },
    authentication: { kind: "broker" as const, variable: "OPENAI_API_KEY" as const, credentialId: "synthetic", generation: 1 } };
  const original = { model: "synthetic", stream: true, max_tokens: 4096,
    messages: [{ role: "system", content: `${WINDOWS_PI_SYSTEM_PROMPT}\n\n<model>\nYou are powered by the model synthetic (provider: sestina).\n</model>\n\n<cwd>\nC:/synthetic\n</cwd>` }, { role: "user", content: prompt }] };
  for (const mutation of ["recipient", "body", "model", "headers", "revocation", "pipe_closed"]) {
    const frames: unknown[] = []; let sent = 0;
    const broker = new WindowsFetchBroker({ execution, prompt, root, credential: () => "synthetic",
      assertCurrent() {}, beforeSend: async () => { throw Error("grant_revoked"); },
      onSent: () => sent++, reply: frame => { frames.push(frame); if (mutation === "pipe_closed") throw Error("host_disconnected"); } });
    const body = structuredClone(original);
    if (mutation === "body") body.messages[1]!.content = "changed";
    if (mutation === "model") body.model = "unapproved";
    const frame = { sestinaTransport: "request-v1", id: 1, method: "POST", body: JSON.stringify(body),
      url: `${execution.network.origin}/v1/chat/completions`, ...(mutation === "headers" ? { headers: { foo: "bar" } } : {}) };
    if (mutation === "recipient") frame.url = "http://127.0.0.2:9/v1/chat/completions";
    broker.receive(frame);
    await expect.poll(() => frames.length).toBe(1);
    expect(frames[0]).toMatchObject({ phase: "error" }); expect(sent).toBe(0); expect(broker.unknown).toBe(false);
    expect(() => broker.receive(frame)).toThrow("host_egress_rejected");
    await broker.dispose();
  }
});
