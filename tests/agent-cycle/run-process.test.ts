import { it, expect } from "vitest";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { build } from "esbuild";
import { once } from "node:events";
import { agentFixture } from "./agent-fixture.js";
import { openResearchDeliberationKernel } from "@sestina/core";
import { AgentRunService } from "@sestina/application";
import { syntheticTransport } from "./agent-fixture.js";
const source = `
import {openResearchDeliberationKernel} from '@sestina/core';
import {ToolBroker,RequestBroker,AGENT_SYSTEM,AGENT_TOOL_DEFINITIONS} from '@sestina/application';
const [root,runId,mode]=process.argv.slice(2),cap={},k=await openResearchDeliberationKernel(root,{resolveUser:v=>v===cap?{kind:'user',actorId:'process-user'}:undefined}),runs=await k.agentRuns(cap);
function emit(value){process.stdout.write(JSON.stringify(value)+'\\n');}
let fence;try{fence=runs.claim(runId,'process:'+process.pid);}catch(e){emit({error:e.code});k.close();process.exit(0);}
if(mode==='claim'){emit({claimed:fence});process.stdin.once('data',()=>{try{runs.assertFence(fence);emit({valid:true});}catch(e){emit({error:e.code});}k.close();process.exit(0);});}
else if(mode==='published'){
 const broker=new ToolBroker(runs,fence),m=runs.read(runId).scope.materials[0],read=await broker.call('read','read_source',{artifactId:m.artifactId,revisionId:m.revisionId,fragmentId:'fragment-1',offset:0,limit:6000}),update=runs.repository.update.bind(runs.repository);
 runs.repository.update=r=>{if(r.kind==='candidate'&&r.payload.status==='indexed'){emit({point:'published'});process.exit(43);}return update(r);};
 await broker.call('write','submit_opinion',{name:'recovered.md',text:'Candidate after actual source read',rootHandle:runs.read(runId).scope.candidateRootHandle,sources:[read.sourceKey],verdict:'insufficient',publicReason:'Observed correlation only'});
}else if(mode==='received'){
 const broker=new ToolBroker(runs,fence),scope=runs.read(runId).scope,m=scope.materials[0],request=new RequestBroker(broker,{identity:async()=>scope.provider,send:async(_body,_identity,_signal,before,sent)=>{before();sent();return {text:'Read approved excerpt',calls:[{id:'read-1',name:'read_source',arguments:{artifactId:m.artifactId,revisionId:m.revisionId,fragmentId:'fragment-1',offset:0,limit:6000}}],finish:'toolUse',tokens:10};}});
 await request.request({messages:[{role:'system',content:AGENT_SYSTEM,toolsAdded:AGENT_TOOL_DEFINITIONS.filter(t=>broker.scope().tools.includes(t.name)),timestamp:Date.now()},{role:'user',content:'Synthetic task',timestamp:Date.now()}]},new AbortController().signal);emit({point:'received'});process.exit(43);
}else{
 const attempt=runs.reserve(fence,'request-fixed','provider',{body:'{}',identity:runs.read(runId).scope.provider,authorization:'grant_authorized',transcript:[]},[]);
 if(mode==='sent'){runs.dispatch(fence,attempt.id);runs.sent(fence,attempt.id);}
 emit({point:mode});process.exit(43);
}
`;
async function worker() {
  const root = await mkdtemp(join(tmpdir(), "sestina-run-worker-")),
    entry = join(root, "worker.mjs");
  await build({
    stdin: {
      contents: source,
      resolveDir: resolve("packages/application"),
      loader: "ts",
    },
    bundle: true,
    platform: "node",
    format: "esm",
    outfile: entry,
    external: ["@primno/dpapi", "@napi-rs/keyring", "@napi-rs/canvas", "@napi-rs/canvas/*"],
    logLevel: "silent",
  });
  return { entry, close: () => rm(root, { recursive: true, force: true }) };
}
function start(entry: string, root: string, id: string, mode: string) {
  const child = spawn(process.execPath, [entry, root, id, mode], {
    windowsHide: true,
    stdio: "pipe",
  });
  let buffer = "",
    errors = "";
  const messages: unknown[] = [],
    waiters: ((v: any) => void)[] = [];
  child.stdout.on("data", (part) => {
    buffer += String(part);
    for (;;) {
      const end = buffer.indexOf("\n");
      if (end < 0) break;
      const value = JSON.parse(buffer.slice(0, end));
      buffer = buffer.slice(end + 1);
      const waiter = waiters.shift();
      if (waiter) waiter(value);
      else messages.push(value);
    }
  });
  child.stderr.on("data", (p) => (errors += String(p)));
  const exited = once(child, "close");
  return {
    child,
    exited,
    next: () =>
      messages.length
        ? Promise.resolve(messages.shift())
        : new Promise<any>((resolve, reject) => {
            const timer = setTimeout(
              () => reject(Error("worker_timeout:" + errors)),
              15000,
            );
            waiters.push((v) => {
              clearTimeout(timer);
              resolve(v);
            });
          }),
  };
}
async function stop(child: ChildProcessWithoutNullStreams) {
  if (child.exitCode === null) {
    const ended = once(child, "close");
    child.kill();
    await ended;
  }
}
it("W10 independent processes cannot dispatch the same Run; stale owner loses its fence", async () => {
  const f = await agentFixture(),
    w = await worker();
  f.k.close();
  let a: ReturnType<typeof start> | undefined,
    b: ReturnType<typeof start> | undefined;
  try {
    a = start(w.entry, f.root, f.run.id, "claim");
    expect((await a.next()).claimed).toBeTruthy();
    b = start(w.entry, f.root, f.run.id, "claim");
    expect((await b.next()).error).toBe("project_busy");
    await b.exited;
    const k = await openResearchDeliberationKernel(f.root, f.options);
    try {
      const runs = await k.agentRuns(f.cap);
      runs.stop(f.run.id, "pause");
      runs.finishStop(f.run.id);
      runs.claim(f.run.id, "replacement");
    } finally {
      k.close();
    }
    a.child.stdin.write("check");
    expect((await a.next()).error).toBe("direction_stale");
    await a.exited;
  } finally {
    if (a) await stop(a.child);
    if (b) await stop(b.child);
    await w.close();
    await f.close();
  }
});
it("W10 abrupt process exits preserve reserved, dispatched, received and published facts", async () => {
  const w = await worker();
  try {
    for (const mode of ["prepared", "sent", "received", "published"]) {
      const f = await agentFixture();
      f.k.close();
      try {
        const child = start(w.entry, f.root, f.run.id, mode);
        expect((await child.next()).point).toBe(mode);
        await child.exited;
        const k = await openResearchDeliberationKernel(f.root, {
          ...f.options,
          exclusiveLease: true,
        });
        try {
          const runs = await k.agentRuns(f.cap);
          runs.recover(true);
          const d = runs.details(f.run.id);
          expect(d.run.status).toBe(mode === "sent" ? "uncertain" : "paused");
          if (mode === "prepared") expect(d.budget.requests).toBe(0);
          if (mode === "sent") {
            expect(d.budget.unknownRequests).toBe(1);
            expect(() => runs.claim(f.run.id, "retry")).toThrow(
              "operation_unknown",
            );
          }
          if (mode === "received") {
            expect(
              d.records.find((r) => r.kind === "attempt")?.payload.state,
            ).toBe("settled");
            const requests: string[] = [],
              service = new AgentRunService(
                runs,
                syntheticTransport(f.scope, requests),
              );
            try {
              service.start(f.run.id);
              expect((await service.wait(f.run.id)).run.status).toBe(
                "completed",
              );
              expect(requests).toHaveLength(2);
              expect(
                runs
                  .details(f.run.id)
                  .records.filter(
                    (r) =>
                      r.kind === "attempt" &&
                      r.payload.requestId === "tool:read-1",
                  ),
              ).toHaveLength(1);
            } finally {
              service.close();
            }
          }
          if (mode === "published") {
            const c = d.records.find((r) => r.kind === "candidate")!;
            expect(c.payload.status).toBe("indexed");
            expect(runs.candidateText(f.run.id, c.id)).toContain(
              "actual source read",
            );
          }
        } finally {
          k.close();
        }
      } finally {
        await f.close();
      }
    }
  } finally {
    await w.close();
  }
});
