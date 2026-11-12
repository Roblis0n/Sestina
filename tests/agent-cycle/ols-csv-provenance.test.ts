import { expect, it, vi } from "vitest";
import { AnalysisJobService, LOCAL_ANALYSIS_PROVIDER } from "@sestina/application";
import { WORKFLOW_TOOL_LIMITS, executionSnapshot, kernelBytesHash, type AnalysisExecutionIdentityInput } from "@sestina/core";
import * as windows from "../../packages/application/src/research-workflows/analysis-isolation-windows.js";
import * as linux from "../../packages/application/src/research-workflows/analysis-isolation-linux.js";
import { verifyOlsSourceSnapshot } from "../../packages/core/src/kernel-analysis-source-proof.js";
import { agentFixture } from "./agent-fixture.js";

const method = {
  schemaVersion:"1.0.0",id:"ols-hc3",version:"1.0.0",algorithm:"sestina-ols-hc3/1.0.0",
  variables:{subject:null,outcome:"y",predictors:["x","z"]},missing:"complete_cases",duplicates:"keep_all",seed:0,
  preparation:{version:"1.0.0",numericConversion:"strict_decimal",missingMarkers:{y:[],x:[],z:[]},dictionary:{y:{meaning:"Outcome",unit:"points"},x:{meaning:"Predictor",unit:"years"},z:{meaning:"Second predictor",unit:null}},observationUnit:"person",sampleUnit:"person"},
  independence:{design:"independent",rationale:"Synthetic observations"},
} as const;

it("processes a complete approved CSV with over 60 fragments using its bound input snapshot", async () => {
  const rows=Array.from({length:32},(_,i)=>`${5+2*i+(i%3)},${i},${i%4},${i+100}`);
  const f=await agentFixture(false,`y,x,z,other\n${rows.join("\n")}\n`,"ols-many-cells.csv");
  const service=new AnalysisJobService(f.runs);
  const evidence:linux.IsolationEvidence={support:"unsupported",evidence:"documented",reason:"synthetic_unavailable",profileDigest:linux.ANALYSIS_ISOLATION_DIGEST,platform:"synthetic/unavailable",backend:"sestina-linux-single-process/1.0.0",environment:{runtime:"python",version:"unverified",dependencies:"standard_library_only"}};
  const probe=(process.platform==="win32" ? vi.spyOn(windows,"probeWindowsAnalysis") : vi.spyOn(linux,"probeAnalysisIsolation")).mockResolvedValue(evidence);
  const launch=(process.platform==="win32" ? vi.spyOn(windows,"runWindowsIsolatedCode") : vi.spyOn(linux,"runLinuxIsolatedCode")).mockResolvedValue({status:"not_executed",reason:"synthetic_unavailable",exitCode:null,signal:null,artifacts:[],safeLog:["Synthetic nonexecution; no Python run was attempted."],evidence});
  try {
    const source=f.scope.materials[0]; if (!source) throw Error("missing source");
    expect(source.fragmentIds.length).toBeGreaterThan(60);
    const preview=f.k.previewAnalysisPreparation({artifactId:source.artifactId,revisionId:source.revisionId,format:"csv",method},f.cap);
    if (!preview.confirmationDigest || !preview.preparedSnapshotDigest) throw Error("preparation missing");
    const run=f.runs.create({requestId:"ols-csv-large-source",projectSessionId:"ols-test",goal:"Explicit synthetic OLS",scope:{...f.scope,provider:LOCAL_ANALYSIS_PROVIDER,toolLimits:WORKFLOW_TOOL_LIMITS,workflow:{schemaVersion:"1.0.0",kind:"analysis",revision:1,config:{sourceKey:`${source.artifactId}:${source.revisionId}:${source.fragmentIds[0]}`,format:"csv",method,backend:"isolated_python",dataDictionary:{},preparation:{version:"1.0.0",confirmationDigest:preview.confirmationDigest,sourceDigest:preview.source.digest,snapshotDigest:preview.preparedSnapshotDigest}}}}});
    f.runs.approve(run.id,run.revision,"synthetic-user");
    service.start(run.id);
    const done=await service.wait(run.id);
    expect(done.run.status,done.run.lastError ?? "").toBe("completed");
    const attempts=done.records.filter(record=>record.kind==="attempt");
    const job=attempts.find(record=>(record.payload.input as {name?:string}|null)?.name==="analysis_job");
    if (!job) throw Error("analysis job missing");
    const outcome=(job.payload.result as {outcome?:{status:string};manifest?:{identity:AnalysisExecutionIdentityInput}}|null);
    expect(outcome?.outcome?.status).toBe("not_executed");
    const actualSource=f.runs.workflowMaterial(run.id,source.artifactId);
    expect(outcome?.manifest?.identity.inputSnapshotDigest).toBe(kernelBytesHash(executionSnapshot(actualSource,"csv")));
    const identity=outcome?.manifest?.identity; if (!identity) throw Error("identity missing");
    expect(()=>{verifyOlsSourceSnapshot(f.runs,done.run,job,identity,done.run.scope);}).not.toThrow();
    expect(()=>{verifyOlsSourceSnapshot(f.runs,done.run,job,{...identity,inputSnapshotDigest:"0".repeat(64)},done.run.scope);}).toThrow();
    const incomplete={...done.run.scope,materials:[{...source,fragmentIds:source.fragmentIds.slice(1)}]};
    expect(()=>{verifyOlsSourceSnapshot(f.runs,done.run,job,identity,incomplete);}).toThrow();
    expect(()=>{verifyOlsSourceSnapshot(f.runs,done.run,{...job,payload:{...job.payload,sources:[]}},identity,done.run.scope);}).toThrow();
    expect(done.budget.tools).toBeLessThan(20);
    expect(launch).toHaveBeenCalledOnce();
  } finally { await service.quiesce(); launch.mockRestore(); probe.mockRestore(); await f.close(); }
}, 60000);
