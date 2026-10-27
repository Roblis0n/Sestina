import { describe, expect, it, vi } from "vitest";
import { ANALYSIS_LIMITS, WELCH_EXECUTION_CONTRACT, analysisExecutionIdentity, computeAnalysisStatistics, parseAnalysisDataset, parseAnalysisMethod, prepareAnalysisData, analysisStatisticsMatch, createAnalysisPythonScript, createIsolatedAnalysisCode, kernelBytesHash } from "@sestina/core";
import { runIsolatedAnalysis } from "@sestina/application";
import * as windows from "../../packages/application/src/research-workflows/analysis-isolation-windows.js";
import * as linux from "../../packages/application/src/research-workflows/analysis-isolation-linux.js";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { analysisGeneratedCodeDigestMatches, compareReproductionTarget } from "@sestina/research";

// Independent reference: SciPy 1.18.1, ttest_ind([6,7,8,11,12], [3,4,5],
// equal_var=False, alternative="two-sided").confidence_interval(0.95).
const method = {
  schemaVersion: "1.0.0", id: "welch-two-sample", version: "1.0.0",
  variables: { subject: null, group: "arm", value: "score" },
  missing: "exclude_value_keep_record", duplicates: "keep_all", seed: 0,
  preparation: { version: "1.0.0", numericConversion: "strict_decimal", missingMarkers: {score:["NA"]},
    dictionary: {valueMeaning:"Outcome",unit:"points",observationUnit:"person",sampleUnit:"person"} },
  comparison: { referenceGroup: "R", comparisonGroup: "C" },
  independence: { design: "independent", rationale: "Separate participants." },
  algorithm: "sestina-welch/1.0.0",
};
const rows = [3,4,5].map(score => ({arm:"R",score})).concat([6,7,8,11,12].map(score=>({arm:"C",score})));
const source = JSON.stringify([...rows,{arm:"C",score:"NA"},{arm:"other",score:99}]);
function required<T>(value:T | null | undefined):T { if (value === null || value === undefined) throw new Error("missing_test_value"); return value; }

describe("managed two-sample Welch analysis", () => {
  it("agrees with an independent SciPy reference and preserves selection flow", () => {
    const m = parseAnalysisMethod(method), prepared = prepareAnalysisData(source,"json",m);
    expect(prepared.status).toBe("ready");
    expect(prepared.counts).toMatchObject({originalRecords:10,selectedRows:9,unselectedRows:1,selectedMissingValueRows:1,referenceValidRows:3,comparisonValidRows:5,unitCheck:"not_provided"});
    const result = computeAnalysisStatistics(parseAnalysisDataset(source,"json",m),m), welch = required(result.welch);
    expect(result.welch).toMatchObject({status:"estimable",referenceGroup:"R",comparisonGroup:"C",sampleFlow:{inputRows:10,selectedRows:9,unselectedRows:1,missingValueRows:1,referenceValidRows:3,comparisonValidRows:5,unitCheck:"not_provided"}});
    expect(welch.estimate).toBeCloseTo(4.8,10);
    expect(welch.t).toBeCloseTo(3.7106501186165275, 10);
    expect(welch.degreesOfFreedom).toBeCloseTo(5.550626638179775, 10);
    expect(welch.pTwoSided).toBeCloseTo(0.011465997258064102, 10);
    expect(welch.ci95.lower).toBeCloseTo(1.5715713867354557, 9);
    expect(welch.ci95.upper).toBeCloseTo(8.028428613264545, 9);
    expect(analysisStatisticsMatch({...result,welch:{...result.welch,pTwoSided:0.9}},result,m)).toBe(false);
    const swapped = parseAnalysisMethod({...method,comparison:{referenceGroup:"C",comparisonGroup:"R"}});
    const reverse = required(computeAnalysisStatistics(parseAnalysisDataset(source,"json",swapped),swapped).welch);
    expect(reverse.estimate).toBeCloseTo(-required(welch.estimate),10);
    expect(reverse.t).toBeCloseTo(-required(welch.t),10);
    expect(reverse.pTwoSided).toBeCloseTo(required(welch.pTwoSided),10);
    expect(reverse.ci95.lower).toBeCloseTo(-required(welch.ci95.upper),9);
    expect(reverse.ci95.upper).toBeCloseTo(-required(welch.ci95.lower),9);
  });
  it("blocks missing, repeated and cross-group unit identifiers among included valid rows", () => {
    const m = parseAnalysisMethod({...method,variables:{...method.variables,subject:"person"}});
    const prepare = (input:unknown) => prepareAnalysisData(JSON.stringify(input),"json",m);
    expect(prepare([{arm:"R",score:1,person:"a"},{arm:"R",score:2,person:"a"}])).toMatchObject({status:"invalid",reason:"unit_duplicate"});
    expect(prepare([{arm:"R",score:1,person:"a"},{arm:"C",score:2,person:"a"}])).toMatchObject({status:"invalid",reason:"unit_cross_group"});
    expect(prepare([{arm:"R",score:1,person:null}])).toMatchObject({status:"invalid",reason:"unit_missing"});
  });
  it("freezes the method source, inference parameters and numerical/input/output contracts in the Run identity", () => {
    const m = parseAnalysisMethod(method), hash = "a".repeat(64);
    expect(WELCH_EXECUTION_CONTRACT.numericalImplementation).toContain("stable-near-zero-tail/1");
    const base = {schemaVersion:"1.0.0" as const,projectId:"project",runId:"run",taskId:"task",agentId:"agent",goalRevision:1,inputs:[{materialId:"source",revision:1,digest:hash}],method:m,codeDigest:hash,backend:"sestina-windows-lpac/1.0.0",environment:{runtime:"python",...WELCH_EXECUTION_CONTRACT},limits:{...ANALYSIS_LIMITS},preparation:{version:"1.0.0" as const,confirmationDigest:hash,sourceDigest:hash,snapshotDigest:hash}};
    expect(analysisExecutionIdentity(base)).toMatch(/^[a-f0-9]{64}$/);
    expect(()=>analysisExecutionIdentity({...base,environment:{runtime:"python"}})).toThrow();
    expect(()=>analysisExecutionIdentity({...base,environment:{...base.environment,methodParameters:"one-sided"}})).toThrow();
    const previousCode = createIsolatedAnalysisCode(m).replace(
      "def two_sided(t, df):\n    if abs(t) < 1:\n        square = t*t\n        return 1-beta_i(square/(df+square), 0.5, df/2)\n    return beta_i(df/(df+t*t), df/2, 0.5)",
      "def two_sided(t, df):\n    return beta_i(df/(df+t*t), df/2, 0.5)");
    expect(analysisGeneratedCodeDigestMatches(m,kernelBytesHash(previousCode),true)).toBe(true);
    expect(analysisExecutionIdentity({...base,codeDigest:kernelBytesHash(previousCode)})).toMatch(/^[a-f0-9]{64}$/);
    const previousEnvironment = {...base.environment,numericalImplementation:"sestina-welch/1.0.0+jStat-incomplete-beta/1.9.6+stdlib-lgamma+bounded-bisection/1"};
    expect(analysisExecutionIdentity({...base,codeDigest:kernelBytesHash(previousCode),environment:previousEnvironment})).toMatch(/^[a-f0-9]{64}$/);
    expect(()=>analysisExecutionIdentity({...base,codeDigest:hash,environment:previousEnvironment})).toThrow();
    const oldCode = previousCode.replace(
      "# Sestina welch-two-sample/1.0.0\n# Welch-Satterthwaite two-sided test; comparison minus reference; H0=0; 95% CI.\n# Source: https://www.itl.nist.gov/div898/handbook/eda/section3/eda353.htm\n# Numeric implementation: jStat incomplete beta/1.9.6, stdlib lgamma and bounded bisection.",
      "# Sestina descriptive-statistics/2.0.0\n# Sample standard deviation uses n-1. Median averages the two middle values for even n.");
    const oldDigest = kernelBytesHash(oldCode);
    expect(analysisGeneratedCodeDigestMatches(m,oldDigest,true)).toBe(true);
    expect(analysisExecutionIdentity({...base,codeDigest:oldDigest,environment:{runtime:"python"}})).toMatch(/^[a-f0-9]{64}$/);
    expect(()=>analysisExecutionIdentity({...base,codeDigest:kernelBytesHash(oldCode+"\n# changed"),environment:{runtime:"python"}})).toThrow();
  });
  it("generates a real standard-library Python result that agrees with the reference and the independent checker", () => {
    const dir = mkdtempSync(join(tmpdir(),"sestina-welch-test-")), script=join(dir,"analysis.py"), data=join(dir,"data.json"), output=join(dir,"statistics.json");
    try {
      const m = parseAnalysisMethod(method);
      const program = createAnalysisPythonScript(m);
      expect(program).toContain("Sestina welch-two-sample/1.0.0");
      expect(program).toContain("https://www.itl.nist.gov/div898/handbook/eda/section3/eda353.htm");
      writeFileSync(script,program,"utf8"); writeFileSync(data,source,"utf8");
      execFileSync("python",[script,data,output],{timeout:10_000});
      const actual = JSON.parse(readFileSync(output,"utf8")) as ReturnType<typeof computeAnalysisStatistics>;
      const expected = computeAnalysisStatistics(parseAnalysisDataset(source,"json",m),m);
      expect(analysisStatisticsMatch(actual,expected,m)).toBe(true);
      const welch = required(actual.welch);
      expect(welch.t).toBeCloseTo(3.7106501186165275,10);
      expect(welch.degreesOfFreedom).toBeCloseTo(5.550626638179775,10);
      expect(welch.pTwoSided).toBeCloseTo(0.011465997258064102,10);
      expect(welch.ci95.lower).toBeCloseTo(1.5715713867354557,9);
      expect(welch.ci95.upper).toBeCloseTo(8.028428613264545,9);
    } finally { for (const file of [script,data,output]) {try {unlinkSync(file);} catch { /* not created */ }} rmdirSync(dir); }
  });
  it("distinguishes insufficient samples, one zero variance and both zero variances", () => {
    const m = parseAnalysisMethod(method);
    const compute = (input:unknown) => required(computeAnalysisStatistics(parseAnalysisDataset(JSON.stringify(input),"json",m),m).welch);
    expect(compute([{arm:"R",score:2},{arm:"C",score:3}])).toMatchObject({status:"not_estimable",reason:"insufficient_sample",t:null});
    expect(compute([{arm:"R",score:2},{arm:"R",score:2},{arm:"C",score:3},{arm:"C",score:4}])).toMatchObject({status:"estimable"});
    expect(compute([{arm:"R",score:2},{arm:"R",score:2},{arm:"C",score:3},{arm:"C",score:3}])).toMatchObject({status:"not_estimable",reason:"both_zero_variance",t:null});
    expect(()=>parseAnalysisDataset('[{"arm":"R","score":"1e999"}]',"json",m)).toThrow();
    expect(()=>parseAnalysisMethod({...method,independence:{design:"paired",rationale:"Known matched observations"}})).toThrow();
  });
  it("preserves a very small two-sided p value and handles one zero variance against SciPy 1.18.1", () => {
    const m = parseAnalysisMethod(method);
    const compute = (comparison:number[],reference:number[]) => required(computeAnalysisStatistics(parseAnalysisDataset(JSON.stringify([...reference.map(score=>({arm:"R",score})),...comparison.map(score=>({arm:"C",score}))]),"json",m),m).welch);
    const oneZero = compute([3,3],[1,2,4]);
    expect(oneZero.status).toBe("estimable");
    expect(oneZero.t).toBeCloseTo(0.7559289460184544,10);
    expect(oneZero.degreesOfFreedom).toBeCloseTo(2,10);
    expect(oneZero.pTwoSided).toBeCloseTo(0.5285954792089683,10);
    expect(oneZero.ci95.lower).toBeCloseTo(-3.1279163669300925,9);
    expect(oneZero.ci95.upper).toBeCloseTo(4.4612497002634255,9);
    const tiny = compute(Array.from({length:10},(_,i)=>i),Array.from({length:10},(_,i)=>i+40));
    expect(tiny.t).toBeCloseTo(-29.541957835039852,10);
    expect(tiny.degreesOfFreedom).toBeCloseTo(18,10);
    expect(required(tiny.pTwoSided) / 1.0519887321783006e-16).toBeCloseTo(1,8);
    expect(tiny.ci95.lower).toBeCloseTo(-42.84466189001072,9);
    expect(tiny.ci95.upper).toBeCloseTo(-37.15533810998928,9);
  });
  it("does not silently map a Welch result onto descriptive reproduction targets", () => {
    const source = {method,statistics:{mean:4},status:"completed"} as never;
    const target = {kind:"numeric",missing:[],source:{},mapping:{metric:"mean",group:null}} as never;
    expect(compareReproductionTarget(target,source)).toMatchObject({judgment:"unsupported",rawActual:null});
  });
  it("rejects an altered isolated artifact and a falsely claimed method implementation", async () => {
    const m = parseAnalysisMethod(method), expected = computeAnalysisStatistics(parseAnalysisDataset(source,"json",m),m), welch = required(expected.welch);
    const outcomes = [
      {...expected,welch:{...welch,pTwoSided:0.9}},
      {...expected,welch:{...welch,algorithm:"different/9.0.0"}},
      {...expected,welch:{...welch,sampleFlow:{...welch.sampleFlow,unselectedRows:0}}},
    ];
    for (const outcome of [...outcomes, "{"]) {
      const output = typeof outcome === "string" ? outcome : JSON.stringify(outcome), fake = {status:"completed" as const,reason:null,exitCode:0,signal:null,artifacts:[{name:"statistics.json" as const,text:output,digest:kernelBytesHash(output),bytes:Buffer.byteLength(output)}],safeLog:[],evidence:{support:"supported" as const,evidence:"verified_local" as const,reason:null,profileDigest:"a".repeat(64),platform:`${process.platform}/${process.arch}`,backend:process.platform==="win32" ? "sestina-windows-lpac/1.0.0" as const : "sestina-linux-single-process/1.0.0" as const,environment:{runtime:"python",version:"synthetic_test"}}};
      const mock = process.platform === "win32" ? vi.spyOn(windows,"runWindowsIsolatedCode").mockResolvedValue(fake) : vi.spyOn(linux,"runLinuxIsolatedCode").mockResolvedValue(fake);
      try {
        const result = await runIsolatedAnalysis({text:source,format:"json",method:m});
        expect(result).toMatchObject({status:"failed",reason:typeof outcome === "string" ? "invalid_analysis_output" : "analysis_result_mismatch",statistics:null,outputText:null});
        expect(result.artifacts?.[0]?.text).toBe(output);
      } finally {mock.mockRestore();}
    }
  });
  it("matches frozen SciPy 1.18.1 references across scale, fractional df, df=1, df=9998 and extreme tails", () => {
    type Sample = number[] | {alternating:number[];count:number};
    interface Case {name:string;comparison:Sample;reference:Sample;scale?:number;expected:{estimate:number;t:number;degreesOfFreedom:number;pTwoSided:number;ci95:{lower:number;upper:number}}}
    const fixture = JSON.parse(readFileSync(resolveFixture(),"utf8")) as {scipyVersion:string;cases:Case[]};
    expect(fixture.scipyVersion).toBe("1.18.1");
    const expand = (sample:Sample,scale:number) => (Array.isArray(sample) ? sample : Array.from({length:sample.count},(_,i)=>required(sample.alternating[i % sample.alternating.length]))).map(value=>value*scale);
    const m = parseAnalysisMethod(method), dir = mkdtempSync(join(tmpdir(),"sestina-welch-reference-"));
    const script=join(dir,"analysis.py"), data=join(dir,"data.json"), output=join(dir,"statistics.json");
    try {
      writeFileSync(script,createAnalysisPythonScript(m),"utf8");
      for (const testCase of fixture.cases) {
        const scale = testCase.scale ?? 1, text = JSON.stringify([...expand(testCase.reference,scale).map(score=>({arm:"R",score})),...expand(testCase.comparison,scale).map(score=>({arm:"C",score}))]);
        writeFileSync(data,text,"utf8");
        execFileSync("python",[script,data,output],{timeout:10_000});
        const actual = JSON.parse(readFileSync(output,"utf8")) as ReturnType<typeof computeAnalysisStatistics>;
        const check = computeAnalysisStatistics(parseAnalysisDataset(text,"json",m),m), w=required(actual.welch);
        expect(analysisStatisticsMatch(actual,check,m),testCase.name).toBe(true);
        if (testCase.expected.pTwoSided === 0) {
          expect(w,testCase.name).toMatchObject({status:"not_estimable",reason:"numerical_failure",pTwoSided:null});
        } else {
          expect(w.status,testCase.name).toBe("estimable");
          const close = (actualValue:number|null,reference:number,tolerance:number) => {
            expect(actualValue,testCase.name).not.toBeNull();
            expect(Math.abs(required(actualValue) - reference) / Math.max(Math.abs(reference),Number.MIN_VALUE),testCase.name).toBeLessThan(tolerance);
          };
          close(w.estimate,testCase.expected.estimate,2e-10); close(w.t,testCase.expected.t,2e-10);
          close(w.degreesOfFreedom,testCase.expected.degreesOfFreedom,2e-10); close(w.pTwoSided,testCase.expected.pTwoSided,2e-10);
          close(w.ci95.lower,testCase.expected.ci95.lower,2e-9); close(w.ci95.upper,testCase.expected.ci95.upper,2e-9);
        }
        unlinkSync(output);
      }
    } finally { for (const file of [script,data,output]) {try {unlinkSync(file);} catch { /* not created */ }} rmdirSync(dir); }
  });
});

function resolveFixture() { return join(process.cwd(),"tests/agent-cycle/fixtures/welch-scipy-1.18.1.json"); }
