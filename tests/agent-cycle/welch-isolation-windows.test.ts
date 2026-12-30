import { afterAll, beforeAll, expect, it } from "vitest";
import { resolve } from "node:path";
import { configureWindowsAnalysisRuntime, runIsolatedAnalysis } from "@sestina/application";
import { parseAnalysisMethod } from "@sestina/core";

beforeAll(() => { configureWindowsAnalysisRuntime(resolve(".tmp/windows-execution")); });
afterAll(() => { configureWindowsAnalysisRuntime(undefined); });
it("executes the fixed Welch implementation in the actual isolated Python runtime", async () => {
  const method = parseAnalysisMethod({schemaVersion:"1.0.0",id:"welch-two-sample",version:"1.0.0",variables:{subject:null,group:"arm",value:"score"},missing:"exclude_value_keep_record",duplicates:"keep_all",seed:0,preparation:{version:"1.0.0",numericConversion:"strict_decimal",missingMarkers:{},dictionary:{valueMeaning:"synthetic score",unit:"points",observationUnit:"person",sampleUnit:"person"}},comparison:{referenceGroup:"R",comparisonGroup:"C"},independence:{design:"independent",rationale:"Synthetic distinct observations"},algorithm:"sestina-welch/1.0.0"});
  const text = JSON.stringify([...([3,4,5].map(score=>({arm:"R",score}))),...([6,7,8,11,12].map(score=>({arm:"C",score})))]);
  const result = await runIsolatedAnalysis({text,format:"json",method});
  if (process.platform !== "win32" && process.platform !== "linux") { expect(result.status).toBe("not_executed"); return; }
  expect(result.status,JSON.stringify({reason:result.reason,log:result.safeLog,evidence:result.isolationEvidence})).toBe("completed");
  expect(result.isolationEvidence).toMatchObject({support:"supported",evidence:"verified_local"});
  expect(result.executionEvidence?.inputDigest).toMatch(/^[a-f0-9]{64}$/);
  expect(result.outputText).toBe(result.artifacts?.find(artifact=>artifact.name==="statistics.json")?.text);
  if (!result.statistics || "ols" in result.statistics) throw Error("expected_welch_statistics");
  expect(result.statistics.welch?.t).toBeCloseTo(3.7106501186165275,10);
  expect(result.statistics.welch?.pTwoSided).toBeCloseTo(0.011465997258064102,10);
});
it("preserves a near-one p value for near-zero t in isolated Python", async () => {
  const method = parseAnalysisMethod({schemaVersion:"1.0.0",id:"welch-two-sample",version:"1.0.0",variables:{subject:null,group:"arm",value:"score"},missing:"exclude_value_keep_record",duplicates:"keep_all",seed:0,preparation:{version:"1.0.0",numericConversion:"strict_decimal",missingMarkers:{},dictionary:{valueMeaning:"synthetic score",unit:"points",observationUnit:"person",sampleUnit:"person"}},comparison:{referenceGroup:"R",comparisonGroup:"C"},independence:{design:"independent",rationale:"Synthetic distinct observations"},algorithm:"sestina-welch/1.0.0"});
  const text=JSON.stringify([{arm:"R",score:0},{arm:"R",score:2},{arm:"C",score:1e-8},{arm:"C",score:2.00000001}]);
  const result=await runIsolatedAnalysis({text,format:"json",method});
  if (process.platform !== "win32" && process.platform !== "linux") { expect(result.status).toBe("not_executed"); return; }
  expect(result.status,JSON.stringify({reason:result.reason,log:result.safeLog})).toBe("completed");
  if (!result.statistics || "ols" in result.statistics) throw Error("expected_welch_statistics");
  expect(result.statistics.welch?.pTwoSided).toBeCloseTo(0.999999995,12);
});
