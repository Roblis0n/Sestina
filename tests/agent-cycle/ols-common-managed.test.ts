import { resolve } from "node:path";
import { readFileSync, writeFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { AnalysisJobService, configureWindowsAnalysisRuntime, KernelApplicationApi, LOCAL_ANALYSIS_PROVIDER } from "@sestina/application";
import { WORKFLOW_TOOL_LIMITS, kernelHash } from "@sestina/core";
import * as linux from "../../packages/application/src/research-workflows/analysis-isolation-linux.js";
import * as windows from "../../packages/application/src/research-workflows/analysis-isolation-windows.js";
import { verifyOlsSourceSnapshot } from "../../packages/core/src/kernel-analysis-source-proof.js";
import type { AnalysisExecutionIdentityInput } from "@sestina/core";
import { agentFixture } from "./agent-fixture.js";

const first = {schemaVersion:"1.0.0",id:"ols-hc3",version:"1.0.0",algorithm:"sestina-ols-hc3/1.0.0",
  variables:{subject:null,outcome:"y",predictors:["x"]},missing:"complete_cases",duplicates:"keep_all",seed:0,
  preparation:{version:"1.0.0",numericConversion:"strict_decimal",missingMarkers:{y:[],x:["NA"]},dictionary:{y:{meaning:"Outcome",unit:"points"},x:{meaning:"Exposure",unit:"years"}},observationUnit:"person",sampleUnit:"person"},
  independence:{design:"independent",rationale:"Synthetic observations are independent by construction."}};
const second = {...first,variables:{...first.variables,predictors:["x","z"]},preparation:{...first.preparation,missingMarkers:{...first.preparation.missingMarkers,z:["NA"]},dictionary:{...first.preparation.dictionary,z:{meaning:"Control",unit:"points"}}}};
const rows=Array.from({length:24},(_,i)=>({y:3+1.5*i-1.2*(i%4)+(i%3-1)*(.3+i*.04),x:i===2?"NA":i,z:i===4?"NA":i%4}));
// Independent statsmodels 0.14.5 / NumPy 2.3.5 / SciPy 1.16.3 on
// exactly source records 1..24 except 3 and 5; fit(cov_type="HC3", use_t=True).
const reference=[
  {beta:[1.3023058564347334,1.4881824857719845],se:[0.7234966946018994,0.052037609989001705],p:[0.08696204401998948,1.0699443123672047e-17],ci:[[-0.20688180272248258,2.811493515591949],[1.3796339334518515,1.5967310380921176]],rsquared:0.9776203761079508,adjusted:0.9765013949133484},
  {beta:[2.8451194241465734,1.5161969680444973,-1.220759079507034],se:[0.3149872334846049,0.025601693932158668,0.15215317008663995],p:[2.6403870753682595e-08,5.087801627565468e-23,1.6052816339553932e-07],ci:[[2.1858435676317836,3.504395280661363],[1.4626120068108912,1.5697819292781034],[-1.5392193244528432,-0.9022988345612248]],rsquared:0.9955102668045017,adjusted:0.9950376633102388},
];
function assertReference(actual:{ols:{rSquared:number|null;adjustedRSquared:number|null;coefficients:{estimate:number|null;standardError:number|null;pTwoSided:number|null;ci95:{lower:number|null;upper:number|null}}[]}},side:0|1) {
  const expected=reference[side]!;
  const close=(value:number|null,referenceValue:number)=>{expect(value).not.toBeNull();expect(Math.abs(value!-referenceValue)).toBeLessThanOrEqual(Math.abs(referenceValue)*5e-9+(referenceValue===0?5e-12:0));};
  close(actual.ols.rSquared,expected.rsquared);close(actual.ols.adjustedRSquared,expected.adjusted);
  expected.beta.forEach((beta,index)=>{const c=actual.ols.coefficients[index]!;close(c.estimate,beta);close(c.standardError,expected.se[index]!);close(c.pTwoSided,expected.p[index]!);close(c.ci95.lower,expected.ci[index]![0]!);close(c.ci95.upper,expected.ci[index]![1]!);});
}
let oldTemp:string|undefined,oldTmp:string|undefined;
beforeAll(()=>{oldTemp=process.env.TEMP;oldTmp=process.env.TMP;process.env.TEMP=resolve(".tmp/windows-execution/tmp");process.env.TMP=process.env.TEMP;configureWindowsAnalysisRuntime(resolve(".tmp/windows-execution"));});
afterAll(()=>{configureWindowsAnalysisRuntime(undefined);if(oldTemp===undefined)delete process.env.TEMP;else process.env.TEMP=oldTemp;if(oldTmp===undefined)delete process.env.TMP;else process.env.TMP=oldTmp;});

function originalPair(f:Awaited<ReturnType<typeof agentFixture>>) {
  const source=f.scope.materials[0]!;
  const original=(id:string,method:unknown)=>{
    const prep=f.k.previewAnalysisPreparation({artifactId:source.artifactId,revisionId:source.revisionId,format:"json",method},f.cap);
    return f.runs.create({requestId:id,projectSessionId:"origin-fixture",goal:"Synthetic original configuration",scope:{...f.scope,provider:LOCAL_ANALYSIS_PROVIDER,toolLimits:WORKFLOW_TOOL_LIMITS,workflow:{schemaVersion:"1.0.0",kind:"analysis",revision:1,config:{sourceKey:`${source.artifactId}:${source.revisionId}:${source.fragmentIds[0]}`,format:"json",method,backend:"isolated_python",dataDictionary:{},preparation:{version:"1.0.0",confirmationDigest:prep.confirmationDigest,sourceDigest:prep.source.digest,snapshotDigest:prep.preparedSnapshotDigest}}}}});
  };
  const left=original("fixture-left-origin",first),right=original("fixture-right-origin",second);
  const preview=(labels=["Base","Controls"])=>f.k.previewOlsCommonSample({labels,selections:[{kind:"configuration",runId:left.id},{kind:"configuration",runId:right.id}]},f.cap);
  return {source,left,right,preview};
}

it("freezes exact material and both rules without projecting records; rejects forged or stale commitments",async()=>{
  const f=await agentFixture(false,JSON.stringify(rows),"common.json");
  try {
    const {source,preview:prepare}=originalPair(f),preview=prepare();
    expect(preview).toMatchObject({status:"ready",relation:{status:"different",leftCount:23,rightCount:22,commonCount:22,leftOnlyCount:1,rightOnlyCount:0},models:[{originalValidRows:23,ownMissingExcludedRows:1,commonExcludedRows:1,finalRows:22},{originalValidRows:22,ownMissingExcludedRows:2,commonExcludedRows:0,finalRows:22}]});
    expect(JSON.stringify(preview)).not.toContain("sourceRecords");
    expect(JSON.stringify(preview)).not.toContain("completeRows");
    const config=(side:0|1,preparation:unknown)=>({sourceKey:`${source.artifactId}:${source.revisionId}:${source.fragmentIds[0]}`,format:"json",method:[first,second][side],backend:"isolated_python",dataDictionary:{},preparation});
    const scope=(side:0|1,preparation:unknown)=>({...f.scope,provider:LOCAL_ANALYSIS_PROVIDER,toolLimits:WORKFLOW_TOOL_LIMITS,workflow:{schemaVersion:"1.0.0",kind:"analysis",revision:1,config:config(side,preparation)}});
    const good=preview.commitments[0];if(!good||good.version!=="2.0.0")throw Error("missing commitment");
    const forged=structuredClone(good); forged.commonSample.agreement.recordDigests[0]="0".repeat(64); forged.commonSample.agreementDigest=kernelHash(forged.commonSample.agreement);
    expect(()=>f.runs.create({requestId:"forged-common",projectSessionId:"common",goal:"Forged sample",scope:scope(0,forged)})).toThrow();
    expect(()=>f.runs.create({requestId:"wrong-common-side",projectSessionId:"common",goal:"Wrong sample",scope:scope(1,good)})).toThrow();
    expect(()=>f.runs.create({requestId:"valid-common",projectSessionId:"common",goal:"Confirmed sample",scope:scope(0,good)})).not.toThrow();
  } finally {await f.close();}
},60000);

it("restores a frozen pair from its Run without execution, rejecting a forged commitment or damaged source",async()=>{
  const f=await agentFixture(false,JSON.stringify(rows),"common-restore.json");
  try {
    const {source,preview:prepare}=originalPair(f),preview=prepare();
    const run=f.runs.create({requestId:"restore-pair",projectSessionId:"common",goal:"Save confirmed pair",scope:{...f.scope,provider:LOCAL_ANALYSIS_PROVIDER,toolLimits:WORKFLOW_TOOL_LIMITS,workflow:{schemaVersion:"1.0.0",kind:"analysis",revision:1,config:{sourceKey:`${source.artifactId}:${source.revisionId}:${source.fragmentIds[0]}`,format:"json",method:first,backend:"isolated_python",dataDictionary:{},preparation:preview.commitments[0]}}}});
    const count=f.runs.list().length, restored=f.k.previewOlsCommonSample({runId:run.id},f.cap);
    expect(restored).toEqual(preview);
    expect(f.runs.list()).toHaveLength(count);
    expect(f.runs.repository.records(run.id,"attempt")).toHaveLength(0);
    f.runs.approve(run.id,run.revision,"synthetic-user");
    const approved=f.runs.read(run.id);
    expect(f.k.previewOlsCommonSample({runId:run.id},f.cap)).toEqual(preview);
    const alternate=prepare(["Forged","Controls"]);
    const changed=structuredClone(approved);
    changed.scope.workflow!.config.preparation=alternate.commitments[0];
    f.runs.repository.transaction(()=>f.k.database.run("UPDATE research_agent_runs SET data=? WHERE run_id=?",JSON.stringify(changed),run.id));
    expect(()=>f.k.previewOlsCommonSample({runId:run.id},f.cap)).toThrow();
    f.runs.repository.transaction(()=>f.k.database.run("UPDATE research_agent_runs SET data=? WHERE run_id=?",JSON.stringify(approved),run.id));
    const file=resolve(f.root,".sestina","materials","blobs",source.contentHash),original=readFileSync(file);
    try { const damaged=Buffer.from(original); damaged[0]=(damaged[0] ?? 0)^1;writeFileSync(file,damaged);expect(()=>f.k.previewOlsCommonSample({runId:run.id},f.cap)).toThrow(); }
    finally {writeFileSync(file,original);}
  } finally {await f.close();}
},60000);

it("freezes each explicit original Run identity and keeps otherwise identical pairs separate",async()=>{
  const f=await agentFixture(false,JSON.stringify(rows),"common-origins.json");
  try {
    const source=f.scope.materials[0]!;
    const createOriginal=(id:string,method:unknown)=>{
      const prepared=f.k.previewAnalysisPreparation({artifactId:source.artifactId,revisionId:source.revisionId,format:"json",method},f.cap);
      return f.runs.create({requestId:id,projectSessionId:"origins",goal:"Same synthetic model",scope:{...f.scope,provider:LOCAL_ANALYSIS_PROVIDER,toolLimits:WORKFLOW_TOOL_LIMITS,workflow:{schemaVersion:"1.0.0",kind:"analysis",revision:1,config:{sourceKey:`${source.artifactId}:${source.revisionId}:${source.fragmentIds[0]}`,format:"json",method,backend:"isolated_python",dataDictionary:{original:"same dictionary"},preparation:{version:"1.0.0",confirmationDigest:prepared.confirmationDigest,sourceDigest:prepared.source.digest,snapshotDigest:prepared.preparedSnapshotDigest}}}}});
    };
    const leftA=createOriginal("left-original-a",first),leftB=createOriginal("left-original-b",first),right=createOriginal("right-original",second);
    const preview=(leftId:string)=>f.k.previewOlsCommonSample({labels:["Base","Controls"],selections:[{kind:"configuration",runId:leftId},{kind:"configuration",runId:right.id}]},f.cap);
    const a=preview(leftA.id),b=preview(leftB.id);
    expect(a.agreementDigest).not.toBe(b.agreementDigest);
    const leftCommitment=a.commitments[0];if (!leftCommitment || leftCommitment.version!=="2.0.0") throw Error("missing commitment");
    expect(leftCommitment.commonSample.agreement.origins).toMatchObject([{kind:"configuration",runId:leftA.id,inputHash:leftA.inputHash,goalRevision:1,workflow:{config:{dataDictionary:{original:"same dictionary"}}}},{kind:"configuration",runId:right.id}]);
    const run=f.runs.create({requestId:"origins-common",projectSessionId:"origins",goal:"Frozen pair with explicit origins",scope:{...leftA.scope,workflow:{...leftA.scope.workflow!,config:{...leftA.scope.workflow!.config,preparation:a.commitments[0]}}}});
    expect(f.k.previewOlsCommonSample({runId:run.id},f.cap)).toEqual(a);
    expect(f.runs.repository.records(run.id,"attempt")).toHaveLength(0);
    const altered=structuredClone(leftA);altered.scope.workflow!.config.dataDictionary={original:"tampered"};
    f.runs.repository.transaction(()=>f.k.database.run("UPDATE research_agent_runs SET data=? WHERE run_id=?",JSON.stringify(altered),leftA.id));
    expect(()=>f.runs.approve(run.id,run.revision,"synthetic-user")).toThrow();
    expect(()=>f.k.previewOlsCommonSample({runId:run.id},f.cap)).toThrow();
    f.runs.repository.transaction(()=>f.k.database.run("UPDATE research_agent_runs SET data=? WHERE run_id=?",JSON.stringify(leftA),leftA.id));
  } finally {await f.close();}
},60000);

it("only accepts an unexecuted draft for a new configuration choice while preserving already frozen origins",async()=>{
  const f=await agentFixture(false,JSON.stringify(rows),"common-choice-status.json");
  try {
    const {left,right,preview:prepare}=originalPair(f),preview=prepare();
    const group=f.runs.create({requestId:"choice-status-group",projectSessionId:"choice",goal:"Frozen before original execution",scope:{...left.scope,workflow:{...left.scope.workflow!,config:{...left.scope.workflow!.config,preparation:preview.commitments[0]}}}});
    f.runs.approve(left.id,left.revision,"synthetic-user");
    expect(()=>f.k.previewOlsCommonSample({labels:["Base","Controls"],selections:[{kind:"configuration",runId:left.id},{kind:"configuration",runId:right.id}]},f.cap)).toThrow();
    expect(f.k.previewOlsCommonSample({runId:group.id},f.cap)).toEqual(preview);
    expect(f.runs.repository.records(group.id,"attempt")).toHaveLength(0);
  } finally {await f.close();}
},60000);

it("does not create a new Run from a historical origin-less agreement",async()=>{
  const f=await agentFixture(false,JSON.stringify(rows),"common-legacy.json");
  try {
    const source=f.scope.materials[0]!;
    const old=f.k.previewOlsCommonSample({artifactId:source.artifactId,revisionId:source.revisionId,format:"json",methods:[first,second],labels:["Base","Controls"]},f.cap);
    const scope={...f.scope,provider:LOCAL_ANALYSIS_PROVIDER,toolLimits:WORKFLOW_TOOL_LIMITS,workflow:{schemaVersion:"1.0.0",kind:"analysis",revision:1,config:{sourceKey:`${source.artifactId}:${source.revisionId}:${source.fragmentIds[0]}`,format:"json",method:first,backend:"isolated_python",dataDictionary:{},preparation:old.commitments[0]}}};
    const input={requestId:"new-legacy",projectSessionId:"legacy",goal:"New run from historical agreement",scope};
    expect(()=>f.runs.create(input)).toThrow();
    // A synthetic historical record remains readable and an idempotent lookup
    // must not be converted into a new write by the compatibility gate.
    const legacy={...f.run,id:"run_legacy_fixture",requestId:input.requestId,projectSessionId:input.projectSessionId,goal:input.goal,inputHash:kernelHash(input),scope:scope as typeof f.scope};
    f.runs.repository.transaction(()=>f.runs.repository.put(legacy));
    expect(f.k.previewOlsCommonSample({runId:legacy.id},f.cap)).toEqual(old);
    expect(f.runs.create(input).id).toBe(legacy.id);
  } finally {await f.close();}
},60000);

it("creates a separately authorized common model through the application adapter",async()=>{
  const f=await agentFixture(false,JSON.stringify(rows),"common-api.json"),api=new KernelApplicationApi({});
  try {
    const {source,preview:prepare}=originalPair(f),preview=prepare();
    f.k.close();await api.open({projectPath:f.root});
    const workflow={schemaVersion:"1.0.0",kind:"analysis",revision:1,config:{sourceKey:`${source.artifactId}:${source.revisionId}:${source.fragmentIds[0]}`,format:"json",method:first,backend:"isolated_python",dataDictionary:{},preparation:preview.commitments[0]}};
    const run=await api.execute({projectId:api.status().projectId,action:"agent_create",input:{requestId:"common-api-test",goal:"Base common sample",materials:f.scope.materials,workflow,budget:{...f.scope.budget,concurrency:1},validUntil:f.scope.validUntil}});
    expect(run).toMatchObject({status:"draft",scope:{workflow:{config:{preparation:{version:"2.0.0",commonSample:{side:0}}}}}});
  } finally {await api.quiesce();api.close();await f.close();}
},60000);

it.runIf(process.platform === "win32" || process.platform === "linux")("uses the common records in both actual isolated Python jobs and resumes only the failed column",async()=>{
  const f=await agentFixture(false,JSON.stringify(rows),"common-real.json"),service=new AnalysisJobService(f.runs);
  try {
    const {source,preview:prepare}=originalPair(f),preview=prepare();
    const create=(side:0|1,requestId:string)=>f.runs.create({requestId,projectSessionId:"common",goal:`Explicit synthetic model ${side}`,scope:{...f.scope,provider:LOCAL_ANALYSIS_PROVIDER,toolLimits:WORKFLOW_TOOL_LIMITS,workflow:{schemaVersion:"1.0.0",kind:"analysis",revision:1,config:{sourceKey:`${source.artifactId}:${source.revisionId}:${source.fragmentIds[0]}`,format:"json",method:[first,second][side],backend:"isolated_python",dataDictionary:{},preparation:preview.commitments[side]}}}});
    const execute=async(run:ReturnType<typeof create>)=>{f.runs.approve(run.id,run.revision,"synthetic-user");service.start(run.id);return service.wait(run.id);};
    const left=create(0,"common-left"),leftDone=await execute(left);
    expect(leftDone.run.status,leftDone.run.lastError??"").toBe("completed");
    const job=(done:typeof leftDone)=>done.records.find(record=>record.kind==="attempt" && (record.payload.input as {name?:string}|null)?.name==="analysis_job")!;
    const leftResult=(job(leftDone).payload.result as {outcome:{status:string;statistics:Parameters<typeof assertReference>[0] & {excludedRows:number;ols:{n:number}}}}).outcome;
    expect(leftResult,JSON.stringify(leftResult)).toMatchObject({status:"completed",statistics:{excludedRows:2,ols:{n:22}}});
    assertReference(leftResult.statistics,0);
    const evidence = await (process.platform === "win32" ? windows.probeWindowsAnalysis() : linux.probeAnalysisIsolation());
    expect(evidence).toMatchObject({ support: "supported", evidence: "verified_local" });
    const injected = { status: "failed" as const, reason: "synthetic_failure", exitCode: 1, signal: null, artifacts: [], safeLog: [], evidence };
    const failure = process.platform === "win32"
      ? vi.spyOn(windows, "runWindowsIsolatedCode").mockResolvedValueOnce(injected)
      : vi.spyOn(linux, "runLinuxIsolatedCode").mockResolvedValueOnce(injected);
    const failed=create(1,"common-right-failed"),failedDone=await execute(failed); failure.mockRestore();
    expect(failedDone.run).toMatchObject({status:"paused",lastError:"synthetic_failure"});
    expect((job(failedDone).payload.result as {outcome:{status:string}}).outcome.status).toBe("failed");
    expect(f.runs.repository.records(left.id,"attempt").filter(item=>(item.payload.input as {name?:string}|null)?.name==="analysis_job")).toHaveLength(1);
    const retry=create(1,"common-right-retry"),rightDone=await execute(retry);
    expect(rightDone.run.status,rightDone.run.lastError??"").toBe("completed");
    const rightResult=(job(rightDone).payload.result as {outcome:{status:string;statistics:Parameters<typeof assertReference>[0] & {excludedRows:number;ols:{n:number}}}}).outcome;
    expect(rightResult).toMatchObject({status:"completed",statistics:{excludedRows:2,ols:{n:22}}});
    assertReference(rightResult.statistics,1);
    const provenRecords=[leftDone,rightDone].map(done=>{
      const attempt=job(done),identity=(attempt.payload.result as {manifest:{identity:AnalysisExecutionIdentityInput}}).manifest.identity;
      const checked=verifyOlsSourceSnapshot(f.runs,done.run,attempt,identity,done.run.scope);
      return checked.prepared?.ols?.completeRows.map(row=>row.sourceRecord);
    });
    expect(provenRecords[0]).toEqual(provenRecords[1]);
    expect(provenRecords[0]).toHaveLength(22);
    const badJob=structuredClone(job(rightDone)),badResult=badJob.payload.result as {manifest:{artifacts:{name:string;digest:string}[];identity:AnalysisExecutionIdentityInput}};
    badResult.manifest.artifacts.find(item=>item.name==="preparation.json")!.digest="0".repeat(64);
    expect(()=>verifyOlsSourceSnapshot(f.runs,rightDone.run,badJob,badResult.manifest.identity,rightDone.run.scope)).toThrow();
    expect(f.runs.repository.records(left.id,"attempt").filter(item=>(item.payload.input as {name?:string}|null)?.name==="analysis_job")).toHaveLength(1);
    const sources=f.k.resultsSources({},f.cap).sources.filter(item=>[left.id,retry.id].includes(item.ref.runId));
    expect(sources).toHaveLength(2);
  } finally {await service.quiesce();vi.restoreAllMocks();await f.close();}
},180000);
