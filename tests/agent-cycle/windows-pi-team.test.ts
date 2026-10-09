import { beforeAll, afterAll, expect, it } from "vitest";
import { createServer } from "node:http";
import { once } from "node:events";
import { resolve } from "node:path";
import { TEAM_TOOLS, kernelHash, openResearchDeliberationKernel, type AgentScope } from "@sestina/core";
import { AgentRunService, HostRuntimeAdapter, ProcessHostRunConnection, configureWindowsHostRuntime, probeHost, releaseHostProbe, installationIdentity, type HostInstallation, type HostExecutionConfigurationProvider } from "@sestina/application";
import { agentFixture } from "./agent-fixture.js";
import { syntheticTeamTransport } from "./synthetic-team.js";
const required = <T>(value: T | undefined | null): T => { if (value === undefined || value === null) throw Error("fixture_value_missing"); return value; };
let installation: HostInstallation;
beforeAll(async () => {
  if (process.platform !== "win32") return;
  configureWindowsHostRuntime(resolve(".tmp/windows-execution"));
  const probe = await probeHost("pi-cli", resolve("runtimes/pi-windows/node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js"));
  installation = probe.installation; await releaseHostProbe(probe.root);
}, 60000);
afterAll(() => { configureWindowsHostRuntime(undefined); });
for (const scenario of ["parallel", "independent", "open", "budget", "member_failure", "cancel", "pause", "direction", "resume"] as const) it(`Windows standalone Pi team: ${scenario}`, async () => {
  if (process.platform !== "win32") return;
  const mode = scenario === "independent" || scenario === "open" ? scenario : "parallel";
  const f = await agentFixture(); let service: AgentRunService | undefined;
  let scope: AgentScope, fixtureError: unknown, runId = "", intervention = false;
  const observed: string[] = [], identities: string[] = [];
  const server = createServer((req, res) => { void (async () => {
    let body = ""; for await (const part of req) body += String(part);
    expect(req.headers.authorization).toBe("Bearer synthetic-team-key");
    const answer = await syntheticTeamTransport(scope, observed).send(body, scope.provider, new AbortController().signal, () => { /* Production bridge owns before-send checks. */ }, () => { /* Production bridge records actual send. */ });
    const request=JSON.parse(body) as {messages:{role:string;content:string}[]}, projection=request.messages.filter((m: {role:string})=>m.role==="user").map((m: {content:string})=>JSON.parse(m.content) as {execution?:{agentId?:string}}).findLast((m: {execution?:unknown})=>m.execution);
    if(scenario === "member_failure" && projection?.execution?.agentId === "worker:a") answer.calls=[{id:"forbidden",name:"bash",arguments:{command:"must not execute"}}];
    if((scenario === "cancel" || scenario === "pause") && projection?.execution?.agentId === "worker:a" && request.messages.some((m: {role:string})=>m.role==="tool")) { intervention=true; required(service).stop(runId,scenario === "cancel" ? "cancel" : "pause"); res.destroy(); return; }
    res.writeHead(200, {"content-type":"text/event-stream"});
    const chunk = (delta: unknown, finish: string | null) => `data: ${JSON.stringify({id:"synthetic-team",object:"chat.completion.chunk",model:"synthetic-model",created:1,choices:[{index:0,delta,finish_reason:finish}]})}\n\n`;
    res.write(chunk({tool_calls: answer.calls.map((c, index) => ({index,id:c.id,type:"function",function:{name:c.name,arguments:JSON.stringify(c.arguments)}}))},null));
    res.end(chunk({},"tool_calls")+`data: ${JSON.stringify({choices:[],usage:{prompt_tokens:6,completion_tokens:6,total_tokens:12}})}\n\ndata: [DONE]\n\n`);
  })().catch((error: unknown) => { fixtureError = error; res.destroy(); }); });
  server.listen(0,"127.0.0.1"); await once(server,"listening");
  const controller = new AbortController(), origin = `http://127.0.0.1:${(server.address() as {port:number}).port}`;
  const configuration: HostExecutionConfigurationProvider = {
    describe: () => Promise.resolve({ configurationId:"synthetic-team",requestedModel:"synthetic-model",runtimeReadPaths:[],network:{origin,maxConnections:1,maxBytes:8388608,maxDurationMs:300000},authentication:{kind:"broker",variable:"OPENAI_API_KEY",credentialId:"synthetic-team",generation:1}}),
    assertCurrent() { controller.signal.throwIfAborted(); },
    acquire: () => Promise.resolve({value:"synthetic-team-key",signal:controller.signal,release(){ /* Synthetic in-memory lease needs no disposal. */ }}),
  };
  try {
    const intake = await f.k.intakeMaterial({requestId:"source-b",name:"Source-B.md",mode:"text",text:"A synthetic comparison suggests a different interpretation. Selection bias remains unresolved and causal inference is not established."},f.cap);
    let review = f.k.createReview("Register source B",f.cap); review = await f.k.skipAssessment(review.id,review.version,f.cap);
    review = f.k.prepareEffect(review.id,review.version,{kind:"register_material",candidateId:intake.id,reason:"Synthetic source B"},f.cap);
    f.k.commitEffect(review.id,review.version,required(review.effectDraft).previewHash,required(required(review.effectDraft).authorityCommandId),f.cap);
    const b = required(f.k.materials(f.cap).artifacts.find(a => a.id !== required(f.scope.materials[0]).artifactId));
    const source = f.k.readMaterialSource({artifactId:b.id,revisionId:required(b.activeRevisionId),fragmentId:"fragment-1"},f.cap);
    const host = await installationIdentity(installation,configuration);
    scope = {...f.scope,host,provider:{...f.scope.provider,locality:"external"},materials:[...f.scope.materials,{artifactId:b.id,revisionId:required(b.activeRevisionId),fragmentIds:["fragment-1"],contentHash:source.material.parsed.digest,permissionVersion:source.material.privacyVersion,outbound:true}],tools:[...f.scope.tools,...TEAM_TOOLS],collaboration:{schemaVersion:"1.0.0",mode,participants:3,depth:1},budget:{...f.scope.budget,requests:scenario === "budget" ? 4 : 80,tools:120,concurrency:scenario === "resume" ? 1 : 2},managedPi:{schemaVersion:"1.0.0",maxTokens:10000000,maxDurationMs:300000}};
    const run = f.runs.create({requestId:`pi-team-${mode}`,projectSessionId:"synthetic",goal:"Check both synthetic sources, exchange located evidence and retain unresolved disagreement.",scope}); runId=run.id; f.runs.approve(run.id,run.revision,"synthetic-user");
    const runtimeFactory = () => { identities.push(kernelHash(host)); class DirectedHost extends HostRuntimeAdapter { override start(context: Parameters<HostRuntimeAdapter["start"]>[0]) { return super.start({...context,afterTool:(id,name,error)=>{ if(scenario === "direction" && !intervention && context.tools.fence.agentId === "coordinator" && name === "read_candidate") { intervention=true; f.runs.direction(runId,1,"Narrow direction to source A",{...scope,materials:scope.materials.slice(0,1)},"synthetic-user","direction-1"); required(service).interruptForDirection(runId); return "pause"; } if(scenario === "resume" && !intervention && context.tools.fence.agentId === "worker:a" && name === "read_source") { intervention=true; required(service).stop(runId,"pause"); return "pause"; } return context.afterTool?.(id,name,error) ?? "continue"; }}); } } return new DirectedHost(()=>Promise.resolve(new ProcessHostRunConnection(installation,host,configuration)),host); };
    service = new AgentRunService(f.runs,{identity:()=>Promise.resolve(scope.provider),send:()=>Promise.reject(Error("embedded_fallback_forbidden"))},runtimeFactory);
    service.start(run.id); let result = await service.wait(run.id);
    if(scenario === "resume") { expect(result.run.status).toBe("paused"); expect(result.budget.usageUnknown).toBe(false); const requestsBefore=observed.length; f.k.close(); f.k=await openResearchDeliberationKernel(f.root,f.options); f.runs=await f.k.agentRuns(f.cap); f.runs.recover(true); expect(observed.length).toBe(requestsBefore); service=new AgentRunService(f.runs,{identity:()=>Promise.resolve(scope.provider),send:()=>Promise.reject(Error("embedded_fallback_forbidden"))},runtimeFactory); service.start(runId); result=await service.wait(runId); }
    expect(fixtureError).toBeUndefined();
    if(["budget","member_failure","cancel","pause","direction"].includes(scenario)) {
      expect(result.run.status).not.toBe("completed");
      expect(f.runs.teamTasks(run.id).some(t => t.payload.state === "running")).toBe(false);
      if(scenario === "budget") { expect(observed.length).toBeLessThanOrEqual(4); expect(result.run.lastError).toBe("budget_exhausted"); }
      if(scenario === "member_failure") expect(f.runs.teamTasks(run.id).some(t=>t.agentId==="worker:a"&&t.payload.state==="failed")).toBe(true);
      if(scenario === "cancel" || scenario === "pause") { expect(intervention).toBe(true); expect(result.budget.usageUnknown).toBe(true); }
      if(scenario === "direction") { expect(intervention, JSON.stringify({run:result.run.status,error:result.run.lastError,tasks:f.runs.teamTasks(runId).map(t=>({agent:t.agentId,state:t.payload.state})),attempts:f.runs.repository.records(runId,"attempt").filter(a=>a.payload.errorCode).map(a=>({agent:a.agentId,input:a.payload.input,state:a.payload.state,error:a.payload.errorCode}))})).toBe(true); expect(result.run.goalRevision).toBe(2); expect(result.run.status).toBe("paused"); expect(result.run.scope.materials).toHaveLength(1); expect(required(result.grant).derivedFromGrantRevision).toBe(1); const old=f.runs.repository.records(runId,"candidate"); expect(old.length).toBeGreaterThan(0); expect(old.every(c=>c.goalRevision===1)).toBe(true); }
      if(scenario === "direction") { scope = result.run.scope; required(service).start(runId); result = await required(service).wait(runId); expect(result.run.status).toBe("completed"); const current=f.runs.repository.records(runId,"candidate").filter(c=>c.goalRevision===2); expect(current.length).toBeGreaterThan(0); expect(current.every(c=>(c.payload.sources as {artifactId:string}[]).every(source=>source.artifactId===required(scope.materials[0]).artifactId))).toBe(true); expect(f.runs.repository.records(runId,"candidate").some(c=>c.goalRevision===1)).toBe(true); }
      const count=observed.length; f.k.close(); f.k=await openResearchDeliberationKernel(f.root,f.options); f.runs=await f.k.agentRuns(f.cap); f.runs.recover(true); expect(observed.length).toBe(count); expect(f.runs.budget(runId).requests).toBe(result.budget.requests); return;
    }
    expect(result.run, JSON.stringify({status:result.run.status,error:result.run.lastError,tasks:f.runs.teamTasks(run.id).map(t=>({id:t.id,state:t.payload.state})),attempts:f.runs.repository.records(run.id,"attempt").map(a=>({task:a.taskId,state:a.payload.state,error:a.payload.errorCode}))})).toMatchObject({status:"completed",lastError:null});
    expect(f.runs.teamTasks(run.id)).toHaveLength(3);
    expect(f.runs.teamTasks(run.id).filter(t=>t.agentId!=="coordinator").every(t=>Number(t.payload.requestLimit) < scope.budget.requests && !(t.payload.scope as AgentScope).tools.includes("assign_task"))).toBe(true);
    expect(identities.length).toBeGreaterThanOrEqual(3);
    const records=f.runs.repository.records(run.id);
    expect(new Set(records.filter(r=>r.kind==="attempt"&&r.payload.type==="provider").map(r=>r.agentId)).size).toBe(3);
    expect(result.budget.requests).toBe(observed.length); expect(result.budget.usageUnknown).toBe(false);
    expect(records.filter(r=>r.kind==="message"&&r.payload.disputeId)).not.toHaveLength(0);
    const workerVerdicts = new Set(records.filter(r => r.kind === "candidate" && r.agentId !== "coordinator").map(r => (r.payload.opinion as { verdict: string }).verdict));
    expect(workerVerdicts).toEqual(new Set(["partially_supported", "insufficient"]));
    const candidate=required(records.findLast(r=>r.kind==="candidate"&&r.agentId==="coordinator"));
    expect(f.runs.candidateText(run.id,candidate.id)).toContain("unresolved");
    const envelope={schemaVersion:"1.0.0",projectId:f.k.projectId,suggestion:f.runs.candidateText(run.id,candidate.id),source:{kind:"host",hostId:f.runs.candidateHostId(run.id,candidate.id),invocationId:candidate.id},createdAt:candidate.createdAt};
    const draft=f.k.importReviewEnvelope({...envelope,envelopeHash:kernelHash(envelope)},`agent:${run.id}`); f.runs.linkReview(run.id,candidate.id,draft.id);
    const count=observed.length; await service.quiesce(); f.k.close();
    f.k=await openResearchDeliberationKernel(f.root,f.options); f.runs=await f.k.agentRuns(f.cap); f.runs.recover(true);
    expect(f.runs.read(run.id).status).toBe("completed"); expect(f.runs.repository.records(run.id,"candidate").length).toBe(records.filter(r=>r.kind==="candidate").length); expect(observed.length).toBe(count);
  } finally { await service?.quiesce(); f.k.close(); server.closeAllConnections(); await new Promise<void>(done=>server.close(()=>{ done(); })); await f.close(); }
},300000);


it("team cleanup settles running members when the parent budget ends", async () => {
  const f = await agentFixture();
  try {
    const scope: AgentScope = { ...f.scope, tools: [...f.scope.tools, ...TEAM_TOOLS], collaboration: { schemaVersion: "1.0.0", mode: "parallel", participants: 3, depth: 1 } };
    const run = f.runs.create({ requestId: "team-budget-cleanup", projectSessionId: "s", goal: "Check evidence", scope });
    f.runs.approve(run.id, run.revision, "user");
    const parent = f.runs.claim(run.id, "coordinator");
    const coordinator = f.runs.taskFence(parent, "task");
    f.runs.assignTask(coordinator, { taskId: "worker", purpose: "Check evidence", expectedOutput: "opinion", dependsOn: [], materials: scope.materials, tools: f.scope.tools, requestLimit: 4, priority: 0 });
    f.runs.beginTask(f.runs.taskFence(parent, "worker"));
    f.runs.finish(parent, "budget_exhausted");
    expect(f.runs.read(run.id).status).toBe("paused");
    expect(f.runs.teamTasks(run.id).some(t => t.payload.state === "running")).toBe(false);
  } finally { await f.close(); }
});
