import { afterAll, beforeAll, expect, it } from "vitest";
import { resolve } from "node:path";
import { configureWindowsAnalysisRuntime, runIsolatedAnalysis, analysisPlan, LOCAL_ANALYSIS_PROVIDER } from "@sestina/application";
import { OLS_EXECUTION_CONTRACT, WORKFLOW_TOOL_LIMITS, analysisStatisticsMatch, computeOlsAnalysisResult, parseAnalysisMethod } from "@sestina/core";
import { agentFixture } from "./agent-fixture.js";

const method = {
  schemaVersion:"1.0.0",id:"ols-hc3",version:"1.0.0",algorithm:"sestina-ols-hc3/1.0.0",
  variables:{subject:null,outcome:"y",predictors:["x", "z"]},missing:"complete_cases",duplicates:"keep_all",seed:0,
  preparation:{version:"1.0.0",numericConversion:"strict_decimal",missingMarkers:{y:["NA"],x:["."],z:[]},
    dictionary:{y:{meaning:"Synthetic outcome",unit:"points"},x:{meaning:"Synthetic predictor",unit:"years"},z:{meaning:"Indicator",unit:null}},observationUnit:"measurement",sampleUnit:"person"},
  independence:{design:"independent",rationale:"Synthetic observations are separate by construction."},
};
const records = Array.from({length:16},(_,i)=>({x:i+1,z:i%3,y:10+2*(i+1)-3*(i%3)+(i%2 ? .7 : -.4)}));
const text=JSON.stringify([...records,{x:".",y:"NA",z:1}]);
function required<T>(value:T|null|undefined):T {if (value === null || value === undefined) throw Error("test_fixture_missing"); return value;}

beforeAll(()=>{configureWindowsAnalysisRuntime(resolve(".tmp/windows-execution"));});
afterAll(()=>{configureWindowsAnalysisRuntime(undefined);});

it("rejects stale multi-column confirmation and retains the exact prepared plan", async () => {
  const f=await agentFixture(false,text,"ols-data.json");
  try {
    const material=required(f.scope.materials[0]);
    const ref={artifactId:material.artifactId,revisionId:material.revisionId,format:"json"};
    const preview=f.k.previewAnalysisPreparation({...ref,method},f.cap);
    expect(preview.prepared?.ols).toMatchObject({originalRecords:17,jointExcludedRows:1,validRows:16,missingByField:{y:1,x:1,z:0}});
    const scope={...f.scope,provider:LOCAL_ANALYSIS_PROVIDER,toolLimits:WORKFLOW_TOOL_LIMITS,workflow:{schemaVersion:"1.0.0",kind:"analysis",revision:1,config:{sourceKey:`${ref.artifactId}:${ref.revisionId}:${required(material.fragmentIds[0])}`,format:"json",method,backend:"isolated_python",dataDictionary:{},preparation:{version:"1.0.0",confirmationDigest:required(preview.confirmationDigest),sourceDigest:preview.source.digest,snapshotDigest:required(preview.preparedSnapshotDigest)}}}};
    const run=f.runs.create({projectSessionId:"ols-session",requestId:"ols-confirmed",goal:"OLS synthetic data",scope});
    const plan=analysisPlan(f.runs,run.id);
    expect(plan).toMatchObject({method:{id:"ols-hc3"},preparation:scope.workflow.config.preparation});
    expect(plan?.expectedArtifacts).toContain("preparation.json");
    expect(plan?.expectedArtifacts).toContain("statistics.json");
    const changed=structuredClone(scope); changed.workflow.config.method.variables.predictors.reverse();
    expect(()=>f.runs.create({projectSessionId:"ols-session",requestId:"ols-stale",goal:"Changed model",scope:changed})).toThrow();
    const forbidden=structuredClone(scope); forbidden.workflow.config.backend="trusted_statistics";
    expect(()=>f.runs.create({projectSessionId:"ols-session",requestId:"ols-unmanaged",goal:"Unmanaged",scope:forbidden})).toThrow();
  } finally {await f.close();}
});

it.runIf(process.platform === "win32" || process.platform === "linux")("executes and checks the separate OLS artifact in the actual managed Python boundary", async () => {
  const parsed=parseAnalysisMethod(method), result=await runIsolatedAnalysis({text,format:"json",method:parsed});
  expect(result.status,JSON.stringify({reason:result.reason,log:result.safeLog,evidence:result.isolationEvidence})).toBe("completed");
  expect(result.isolationEvidence).toMatchObject({support:"supported",evidence:"verified_local"});
  expect(result.executionEvidence?.inputDigest).toMatch(/^[a-f0-9]{64}$/);
  expect(result.outputText).toBe(result.artifacts?.find(item=>item.name==="statistics.json")?.text);
  const actual=required(result.statistics), expected=computeOlsAnalysisResult(text,"json",parsed);
  expect(actual).toMatchObject({methodId:"ols-hc3",inputRows:17,processedRows:17,unprocessedRows:0,excludedRows:1,ols:{n:16,k:3,status:"estimable"}});
  expect(analysisStatisticsMatch(actual,expected,parsed)).toBe(true);
  expect(analysisStatisticsMatch({...expected,ols:{...expected.ols,coefficients:expected.ols.coefficients.map((c,i)=>i ? c : {...c,estimate:999})}},expected,parsed)).toBe(false);
  expect(OLS_EXECUTION_CONTRACT.methodParameters).toContain("Student-t");
});
