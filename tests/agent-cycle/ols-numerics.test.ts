import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { computeOlsStatistics, createLegacyOlsPythonScript, createOlsPythonScript } from "../../packages/research/src/kernel/ols-analysis.js";
import { analysisGeneratedCodeDigestMatches, analysisStatisticsMatch, computeOlsAnalysisResult, kernelBytesHash, kernelHash, parseAnalysisMethod, prepareAnalysisData } from "@sestina/research";

// Frozen independently with statsmodels 0.14.5, NumPy 2.3.5, SciPy 1.16.3:
// sm.OLS(y, sm.add_constant(X, has_constant="add")).fit(cov_type="HC3", use_t=True).
// Relative tolerance 5e-9 for nonzero numbers, absolute 5e-12 for zero;
// this explicitly accommodates LAPACK/QR and JS/Python libm differences.
const reference = {
  estimate: [5.584659326146193, 2.758280734760616, -4.402497935064532e-5, 1.6127717471209124],
  se: [0.7676973319926385, 0.06762073235554321, 4.220582911396044e-6, 0.4996103389545543],
  t: [7.274558727005899, 40.7904593558355, -10.431018718237468, 3.2280591920809183],
  p: [1.437202884722417e-8, 9.79885861290106e-32, 1.9879800595725483e-12, 0.002658212641935775],
  low: [4.027696972563226, 2.621139533128434, -5.258471823388824e-5, 0.5995150158593714],
  high: [7.14162167972916, 2.8954219363927978, -3.5465240467402406e-5, 2.6260284783824535],
  covariance: [[0.5893591935486153,-0.005771581416922156,-3.084016289758792e-6,-0.021111272817594506],[-0.005771581416922159,0.004572563444300007,4.0891738979278146e-8,0.0005637713886955781],[-3.084016289758792e-6,4.089173897927813e-8,1.781332011196831e-11,-1.905344225161841e-7],[-0.021111272817594513,0.0005637713886955789,-1.905344225161841e-7,0.24961049079028466]],
};
const terms = ["intercept", "field:x1", "field:x2", "field:indicator"];
const rows = Array.from({ length: 40 }, (_, index) => {
  const i = index + 1, x1 = i % 13 - 6, x2 = 100000 + (i * 17 % 47) * 3250, indicator = i % 4 === 0 ? 1 : 0;
  return { y: 5 + 2.7 * x1 - 0.00004 * x2 + 1.2 * indicator + (i * 11 % 19 - 9) * (0.1 + 0.035 * Math.abs(x1)), x: [x1, x2, indicator] };
});
const method = {
  schemaVersion: "1.0.0", id: "ols-hc3", version: "1.0.0", algorithm: "sestina-ols-hc3/1.0.0",
  variables: { subject: null, outcome: "outcome", predictors: ["x1", "x2", "indicator"] },
  missing: "complete_cases", duplicates: "keep_all", seed: 0,
  preparation: { version: "1.0.0", numericConversion: "strict_decimal", missingMarkers: { outcome: ["NA"], x1: ["NA"], x2: ["NA"], indicator: ["NA"] }, dictionary: {}, observationUnit: null, sampleUnit: null },
  independence: { design: "independent", rationale: "Synthetic observations" },
} as const;
function close(actual: number | null, expected: number): void {
  expect(actual).not.toBeNull();
  expect(Math.abs((actual ?? 0) - expected)).toBeLessThanOrEqual(5e-9 * Math.abs(expected) + 5e-12 * (expected === 0 ? 1 : 0));
}
function assertReference(result: ReturnType<typeof computeOlsStatistics>): void {
  expect(result).toMatchObject({ status: "estimable", reason: null, n: 40, k: 4, degreesOfFreedom: 36, fitUndefinedReason: null });
  close(result.rSquared, 0.9875066301668205); close(result.adjustedRSquared, 0.9864655160140555);
  expect(result.covarianceUndefinedReason).toBeNull();
  for (let i = 0; i < terms.length; i++) for (let j = 0; j < terms.length; j++) close(result.covariance?.[i]?.[j] ?? null, reference.covariance[i]?.[j] ?? 0);
  for (let i = 0; i < terms.length; i++) {
    const coefficient = result.coefficients[i];
    expect(coefficient).toMatchObject({ termId: terms[i], estimateReason: null, inferenceReason: null, pValueStatus: "available" });
    if (!coefficient) throw new Error("coefficient missing");
    close(coefficient.estimate, reference.estimate[i] ?? 0); close(coefficient.standardError, reference.se[i] ?? 0);
    close(coefficient.t, reference.t[i] ?? 0); close(coefficient.pTwoSided, reference.p[i] ?? 0);
    close(coefficient.ci95.lower, reference.low[i] ?? 0); close(coefficient.ci95.upper, reference.high[i] ?? 0);
  }
}
describe("OLS with HC3 and Student-t inference", () => {
  it("matches the independent statsmodels HC3 reference, including differently scaled predictors", () => {
    assertReference(computeOlsStatistics(rows, terms));
  });
  it("matches an independent small-sample, one-predictor reference", () => {
    // statsmodels 0.14.5: explicit constant; fit(cov_type="HC3", use_t=True).
    const xs=[-5,-3,-1,0,2,4,5,8], ys=[3,2,3,5,7,9,8,15];
    const result=computeOlsStatistics(xs.map((x,i)=>({x:[x],y:ys[i] ?? NaN})),["intercept","field:x"]);
    expect(result).toMatchObject({status:"estimable",n:8,k:2,degreesOfFreedom:6});
    close(result.rSquared,0.8698312737642585); close(result.adjustedRSquared,0.8481364860583016);
    const expected=[{estimate:5.349809885931558,se:0.848871437482339,t:6.302261626093247,p:0.0007441400818437237,low:3.272696305457557,high:7.426923466405559},{estimate:0.9201520912547525,se:0.3007854923514654,t:3.059163804946956,p:0.022248842660376404,low:0.1841565053674773,high:1.6561476771420276}];
    for (let i=0;i<2;i++) {
      const actual=result.coefficients[i], wanted=expected[i]; if (!actual || !wanted) throw new Error("missing coefficient");
      close(actual.estimate,wanted.estimate); close(actual.standardError,wanted.se); close(actual.t,wanted.t); close(actual.pTwoSided,wanted.p);
      close(actual.ci95.lower,wanted.low); close(actual.ci95.upper,wanted.high);
    }
    close(result.covariance?.[0]?.[0] ?? null,0.7205827173733325); close(result.covariance?.[0]?.[1] ?? null,-0.0688516510234);
    close(result.covariance?.[1]?.[1] ?? null,0.09047191240911345);
  });
  it("executes generated standard-library Python and preserves complete-case flow", () => {
    const dir = mkdtempSync(join(tmpdir(), "sestina-ols-reference-"));
    try {
      const input = join(dir,"input.json"), output = join(dir,"output.json"), script = join(dir,"analysis.py");
      const records = rows.map(({ y,x }) => ({outcome:y,x1:x[0],x2:x[1],indicator:x[2]}));
      records.push({outcome:null as never,x1:null as never,x2:1,indicator:0});
      writeFileSync(input,JSON.stringify(records)); writeFileSync(script,createOlsPythonScript(method));
      execFileSync("python",[script,input,output],{timeout:10_000});
      const observed = JSON.parse(readFileSync(output,"utf8")) as {inputRows:number;processedRows:number;unprocessedRows:number;excludedRows:number;ols:ReturnType<typeof computeOlsStatistics>};
      expect(observed).toMatchObject({methodId:"ols-hc3",inputRows:41,processedRows:41,unprocessedRows:0,excludedRows:1});
      assertReference(observed.ols);
    } finally { rmSync(dir,{recursive:true,force:true}); }
  });
  it("retains prior OLS code identity and validates its original safe-range result", () => {
    const dir=mkdtempSync(join(tmpdir(),"sestina-ols-legacy-"));
    try {
      const candidate={...method,preparation:{...method.preparation,dictionary:{outcome:{meaning:"outcome",unit:null},x1:{meaning:"x",unit:null},x2:{meaning:"z",unit:null},indicator:{meaning:"indicator",unit:null}}}};
      const parsed=parseAnalysisMethod(candidate);
      if (parsed.id!=="ols-hc3") throw Error("OLS method expected");
      const legacy=createLegacyOlsPythonScript(parsed), isolated=legacy.replace('open(sys.argv[2], "x",','open(sys.argv[2], "w",');
      expect(analysisGeneratedCodeDigestMatches(parsed,kernelBytesHash(legacy),false)).toBe(true);
      expect(analysisGeneratedCodeDigestMatches(parsed,kernelBytesHash(isolated),true)).toBe(true);
      expect(analysisGeneratedCodeDigestMatches(parsed,kernelBytesHash(`${isolated}\n# altered`),true)).toBe(false);
      const input=join(dir,"input.json"), output=join(dir,"output.json"), script=join(dir,"analysis.py");
      const text=JSON.stringify(rows.map(({y,x})=>({outcome:y,x1:x[0],x2:x[1],indicator:x[2]})));
      writeFileSync(input,text); writeFileSync(script,legacy); execFileSync("python",[script,input,output],{timeout:10_000});
      const actual=JSON.parse(readFileSync(output,"utf8")) as unknown, expected=computeOlsAnalysisResult(text,"json",parsed);
      expect(analysisStatisticsMatch(actual,expected,parsed)).toBe(true);
    } finally { rmSync(dir,{recursive:true,force:true}); }
  });
  it("retains estimable coefficients when residual degrees of freedom are absent", () => {
    const result = computeOlsStatistics([{y:2,x:[0]},{y:5,x:[1]}],["intercept","field:x"]);
    expect(result).toMatchObject({status:"estimable",n:2,k:2,degreesOfFreedom:0,fitUndefinedReason:"insufficient_residual_degrees_of_freedom"});
    expect(result.coefficients).toMatchObject([{estimate:2,inferenceReason:"insufficient_residual_degrees_of_freedom"},{estimate:3,inferenceReason:"insufficient_residual_degrees_of_freedom"}]);
  });
  it("distinguishes insufficient, constant, rank-deficient and seriously ill-conditioned designs", () => {
    const names = ["intercept","field:a","field:b"];
    expect(computeOlsStatistics([{y:1,x:[1,2]}],names)).toMatchObject({status:"not_estimable",reason:"insufficient_sample"});
    expect(computeOlsStatistics([{y:1,x:[1,2]},{y:2,x:[1,3]},{y:4,x:[1,5]},{y:5,x:[1,7]}],names)).toMatchObject({status:"not_estimable",reason:"constant_predictor"});
    const base = Array.from({length:12},(_,i)=>({y:i%3,x:[i,i*2]}));
    expect(computeOlsStatistics(base,names)).toMatchObject({status:"not_estimable",reason:"rank_deficient"});
    const near = Array.from({length:12},(_,i)=>({y:i%3,x:[i,i*2 + (i%2)*1e-10]}));
    expect(computeOlsStatistics(near,names)).toMatchObject({status:"not_estimable",reason:"ill_conditioned"});
    expect(computeOlsStatistics([{y:Infinity,x:[1]}],["intercept","field:x"])).toMatchObject({status:"not_estimable",reason:"non_finite_input"});
  });
  it("reports constant outcome, numerical perfect fit and near-unit leverage without inventing inference", () => {
    const names = ["intercept","field:x"];
    const constant = computeOlsStatistics(Array.from({length:8},(_,i)=>({y:7,x:[i]})),names);
    expect(constant).toMatchObject({status:"estimable",rSquared:null,adjustedRSquared:null,fitUndefinedReason:"constant_outcome"});
    expect(constant.coefficients[0]).toMatchObject({estimate:7,inferenceReason:"perfect_fit",pTwoSided:null});
    const perfect = computeOlsStatistics(Array.from({length:8},(_,i)=>({y:3+2*i,x:[i]})),names);
    expect(perfect).toMatchObject({status:"estimable",rSquared:1});
    expect(perfect.coefficients[1]).toMatchObject({inferenceReason:"perfect_fit",pTwoSided:null});
    close(perfect.coefficients[1]?.estimate ?? null,2);
    const leverage = computeOlsStatistics([{y:1,x:[0]},{y:3,x:[0]},{y:2,x:[0]},{y:7,x:[1]}],names);
    expect(leverage).toMatchObject({status:"estimable"});
    expect(leverage.coefficients[0]).toMatchObject({inferenceReason:"near_unit_leverage",pTwoSided:null});
  });
  it("preserves the logarithm of an underflowed probability instead of presenting zero as exact", () => {
    const extreme = Array.from({length:120},(_,i)=>{const x=(i*7)%31-15; return {x:[x],y:1000+7*x+(((i*11)%17)-8)*1e-6};});
    const result = computeOlsStatistics(extreme,["intercept","field:x"]), slope = result.coefficients[1];
    expect(result.status).toBe("estimable");
    expect(slope).toMatchObject({pTwoSided:null,pValueStatus:"underflow",inferenceReason:null});
    expect(slope?.log10PTwoSided).toBeLessThan(-323);
    expect(Number.isFinite(slope?.log10PTwoSided)).toBe(true);
    // statsmodels 0.14.5 t/df, with mpmath 1.3.0 incomplete beta at 100 digits:
    // log10(p)=-838.20072617462067. Different floating-point residuals in this
    // deliberately extreme fit lead to a slightly wider absolute tolerance.
    expect(Math.abs((slope?.log10PTwoSided ?? 0)-(-838.200726174621))).toBeLessThan(1e-5);
  });
  it("restores slope inference when both original variables use very small units", () => {
    const scale=1e-320;
    const tiny=Array.from({length:20},(_,i)=>({x:[(i-10)*scale],y:(2*(i-10)+(i*7%5-2))*scale}));
    const normalized=tiny.map(row=>({x:[(row.x[0] ?? 0)/scale],y:row.y/scale}));
    const a=computeOlsStatistics(tiny,["intercept","field:x"]).coefficients[1], b=computeOlsStatistics(normalized,["intercept","field:x"]).coefficients[1];
    expect(a?.inferenceReason).toBeNull();
    if (!a || !b) throw new Error("missing slope");
    if (b.estimate===null || b.standardError===null || b.t===null || b.pTwoSided===null) throw new Error("missing slope inference");
    close(a.estimate,b.estimate); close(a.standardError,b.standardError); close(a.t,b.t); close(a.pTwoSided,b.pTwoSided);
  });
  it("preserves representable inference when a coefficient exceeds the Kernel numeric contract", () => {
    // Independent reference: statsmodels 0.14.5 on x/1e-16, then transform
    // coefficient, SE, confidence bounds and covariance back to original units.
    const small=Array.from({length:20},(_,i)=>({x:[(i-10)*1e-16],y:5+2*(i-10)+(i*7%5-2)}));
    const result=computeOlsStatistics(small,["intercept","field:x"]), intercept=result.coefficients[0], slope=result.coefficients[1];
    expect(result).toMatchObject({status:"estimable",reason:null,covarianceUndefinedReason:"representation_unavailable"});
    expect(slope).toMatchObject({estimate:null,estimateReason:"representation_unavailable",inferenceReason:"representation_unavailable",representationUnavailable:["estimate","ci95.lower","ci95.upper"]});
    close(intercept?.estimate ?? null,5.015037593984962);
    close(slope?.standardError ?? null,0.061724552520290264/1e-16);
    close(slope?.t ?? null,32.889265374626945); close(slope?.pTwoSided ?? null,1.5756840523933318e-17);
    close(result.covariance?.[0]?.[0] ?? null,0.12065349320568508);
    close(result.covariance?.[0]?.[1] ?? null,-0.00024168253311684625/1e-16);
    expect(result.covariance?.[1]?.[1]).toBeNull();
  });
  it("writes a usable standard-library result when derived values exceed the Kernel numeric contract", () => {
    const dir=mkdtempSync(join(tmpdir(),"sestina-ols-representation-"));
    try {
      const small=Array.from({length:20},(_,i)=>({x1:(i-10)*1e-16,outcome:5+2*(i-10)+(i*7%5-2)}));
      const candidate={...method,variables:{subject:null,outcome:"outcome",predictors:["x1"]},preparation:{...method.preparation,missingMarkers:{outcome:[],x1:[]},dictionary:{outcome:{meaning:"outcome",unit:null},x1:{meaning:"x",unit:null}}}};
      const parsed=parseAnalysisMethod(candidate), text=JSON.stringify(small);
      const input=join(dir,"input.json"), output=join(dir,"output.json"), script=join(dir,"analysis.py");
      writeFileSync(input,text); writeFileSync(script,createOlsPythonScript(candidate));
      execFileSync("python",[script,input,output],{timeout:10_000});
      const actual=JSON.parse(readFileSync(output,"utf8")) as ReturnType<typeof computeOlsAnalysisResult>, expected=computeOlsAnalysisResult(text,"json",parsed);
      expect(actual.ols.coefficients[1]).toMatchObject({estimate:null,estimateReason:"representation_unavailable",representationUnavailable:["estimate","ci95.lower","ci95.upper"]});
      expect(actual.ols.covariance?.[1]?.[1]).toBeNull();
      expect(()=>kernelHash(actual)).not.toThrow();
      expect(analysisStatisticsMatch(actual,expected,parsed)).toBe(true);
    } finally { rmSync(dir,{recursive:true,force:true}); }
  });
  it("preserves a representable interval endpoint when only the other exceeds the numeric contract", () => {
    const base=Number.MAX_SAFE_INTEGER-100;
    const input=Array.from({length:24},(_,i)=>({x:[(i*7)%11-5],y:base+(i%4<2 ? 900 : -900)}));
    const model=computeOlsStatistics(input,["intercept","field:x"]), intercept=model.coefficients[0];
    expect(model.status).toBe("estimable");
    expect(intercept?.estimate).not.toBeNull();
    expect(intercept?.ci95.lower).not.toBeNull();
    expect(intercept).toMatchObject({ci95:{upper:null},inferenceReason:"representation_unavailable",representationUnavailable:["ci95.upper"]});
    expect(intercept?.standardError).not.toBeNull();
    expect(intercept?.pValueStatus).not.toBe("not_estimable");
  });
  it("keeps a constant-outcome reason and other coefficients if the intercept cannot be encoded", () => {
    const model=computeOlsStatistics(Array.from({length:8},(_,i)=>({x:[i],y:1e16})),["intercept","field:x"]);
    expect(model).toMatchObject({status:"estimable",fitUndefinedReason:"constant_outcome",covariance:null,covarianceUndefinedReason:"perfect_fit"});
    expect(model.coefficients[0]).toMatchObject({estimate:null,estimateReason:"representation_unavailable",representationUnavailable:["estimate"],inferenceReason:"perfect_fit"});
    expect(model.coefficients[1]).toMatchObject({estimate:0,inferenceReason:"perfect_fit"});
    expect(()=>kernelHash(model)).not.toThrow();
  });
  it("keeps Python and the verifier aligned on boundary cases and extreme probabilities", () => {
    const dir=mkdtempSync(join(tmpdir(),"sestina-ols-boundaries-"));
    try {
      const input=join(dir,"input.json"), output=join(dir,"output.json"), script=join(dir,"analysis.py");
      const one={...method,variables:{subject:null,outcome:"outcome",predictors:["x1"]}};
      writeFileSync(script,createOlsPythonScript(one));
      const tiny=1e-320;
      const cases = [
        [{x:[0],y:2},{x:[1],y:5}],
        Array.from({length:8},(_,i)=>({x:[i],y:7})),
        [{x:[0],y:1},{x:[0],y:3},{x:[0],y:2},{x:[1],y:7}],
        Array.from({length:20},(_,i)=>({x:[(i-10)*tiny],y:(2*(i-10)+(i*7%5-2))*tiny})),
        Array.from({length:120},(_,i)=>{const x=(i*7)%31-15; return {x:[x],y:1000+7*x+(((i*11)%17)-8)*1e-6};}),
      ];
      for (const inputRows of cases) {
        writeFileSync(input,JSON.stringify(inputRows.map(row=>({outcome:row.y,x1:row.x[0]}))));
        execFileSync("python",[script,input,output],{timeout:10_000});
        const actual=(JSON.parse(readFileSync(output,"utf8")) as {ols:ReturnType<typeof computeOlsStatistics>}).ols;
        const expected=computeOlsStatistics(inputRows,["intercept","field:x1"]);
        expect(actual).toMatchObject({status:expected.status,reason:expected.reason,n:expected.n,k:expected.k,degreesOfFreedom:expected.degreesOfFreedom,fitUndefinedReason:expected.fitUndefinedReason,covarianceUndefinedReason:expected.covarianceUndefinedReason});
        for (let j=0;j<2;j++) {
          const actualCoefficient=actual.coefficients[j], expectedCoefficient=expected.coefficients[j];
          expect(actualCoefficient).toMatchObject({termId:expectedCoefficient?.termId,estimateReason:expectedCoefficient?.estimateReason,inferenceReason:expectedCoefficient?.inferenceReason,pValueStatus:expectedCoefficient?.pValueStatus});
          for (const key of ["estimate","standardError","t","pTwoSided","log10PTwoSided"] as const) {
            const value=expectedCoefficient?.[key];
            if (value===null || value===undefined) expect(actualCoefficient?.[key]).toBeNull();
            else close(actualCoefficient?.[key] ?? null,value);
          }
        }
        rmSync(output);
      }
    } finally { rmSync(dir,{recursive:true,force:true}); }
  });
  it("accepts the actual isolated artifact for a symmetric full-rank design", () => {
    const dir=mkdtempSync(join(tmpdir(),"sestina-ols-symmetric-"));
    try {
      const input=join(dir,"input.json"), output=join(dir,"output.json"), script=join(dir,"analysis.py");
      const pairs=[[-2,-2],[-2,2],[-1,-1],[-1,1],[1,-1],[1,1],[2,-2],[2,2]];
      const records=pairs.map(([x,z],i)=>({outcome:7+2*(x ?? 0)+3*(z ?? 0)+(i%4<2 ? 1 : -1),x1:x,x2:z}));
      const candidate={...method,variables:{subject:null,outcome:"outcome",predictors:["x1","x2"]},preparation:{...method.preparation,missingMarkers:{outcome:[],x1:[],x2:[]},dictionary:{outcome:{meaning:"outcome",unit:null},x1:{meaning:"x",unit:null},x2:{meaning:"z",unit:null}}}};
      const parsed=parseAnalysisMethod(candidate);
      const text=JSON.stringify(records);
      writeFileSync(input,text); writeFileSync(script,createOlsPythonScript(candidate));
      execFileSync("python",[script,input,output],{timeout:10_000});
      const actual=JSON.parse(readFileSync(output,"utf8")) as unknown, expected=computeOlsAnalysisResult(text,"json",parsed);
      expect(analysisStatisticsMatch(actual,expected,parsed),JSON.stringify({actual,expected})).toBe(true);
    } finally { rmSync(dir,{recursive:true,force:true}); }
  });
  it("accepts an independently recomputed near-zero slope without losing zero protection", () => {
    const dir=mkdtempSync(join(tmpdir(),"sestina-ols-zero-slope-"));
    try {
      const input=join(dir,"input.json"), output=join(dir,"output.json"), script=join(dir,"analysis.py");
      const xs=[-2,-1,1,2,-2,-1,1,2], ys=[1,3,3,1,4,2,2,4];
      const records=xs.map((x,i)=>({outcome:ys[i],x1:x}));
      const candidate={...method,variables:{subject:null,outcome:"outcome",predictors:["x1"]},preparation:{...method.preparation,missingMarkers:{outcome:[],x1:[]},dictionary:{outcome:{meaning:"outcome",unit:null},x1:{meaning:"x",unit:null}}}};
      const parsed=parseAnalysisMethod(candidate), text=JSON.stringify(records);
      writeFileSync(input,text); writeFileSync(script,createOlsPythonScript(candidate));
      execFileSync("python",[script,input,output],{timeout:10_000});
      const actual=JSON.parse(readFileSync(output,"utf8")) as unknown, expected=computeOlsAnalysisResult(text,"json",parsed);
      expect(analysisStatisticsMatch(actual,expected,parsed),JSON.stringify({actual,expected})).toBe(true);
      const tampered=structuredClone(expected), tamperedCoefficient=tampered.ols.coefficients[1];
      if (!tamperedCoefficient) throw new Error("missing coefficient");
      tamperedCoefficient.estimate=0.1;
      expect(analysisStatisticsMatch(tampered,expected,parsed)).toBe(false);
    } finally { rmSync(dir,{recursive:true,force:true}); }
  });
  it("executes the maximum row and predictor counts with a complete finite result", () => {
    const dir=mkdtempSync(join(tmpdir(),"sestina-ols-bounded-"));
    try {
      const input=join(dir,"input.json"), output=join(dir,"output.json"), script=join(dir,"analysis.py");
      const predictors=Array.from({length:8},(_,i)=>`x${i+1}`), primes=[37,41,43,47,53,59,61,67], multipliers=[7,11,13,17,19,23,29,31];
      const inputRows=Array.from({length:10000},(_,i)=>{
        const x=predictors.map((_,j)=>(i*(multipliers[j] ?? 1))%(primes[j] ?? 1)-Math.floor((primes[j] ?? 1)/2));
        const y=100+x.reduce((sum,value,j)=>sum+value*(j+1),0)+(i*11%13-6);
        return {x,y};
      });
      const records=inputRows.map(({x,y})=>{
        const record:Record<string,number>={outcome:y};
        for (const [j,field] of predictors.entries()) record[field]=x[j] ?? 0;
        return record;
      });
      const maxMethod={...method,variables:{subject:null,outcome:"outcome",predictors}};
      writeFileSync(input,JSON.stringify(records)); writeFileSync(script,createOlsPythonScript(maxMethod));
      execFileSync("python",[script,input,output],{timeout:10_000});
      const actual=(JSON.parse(readFileSync(output,"utf8")) as {ols:ReturnType<typeof computeOlsStatistics>}).ols;
      const expected=computeOlsStatistics(inputRows,["intercept",...predictors.map(field=>`field:${field}`)]);
      expect(actual).toMatchObject({status:"estimable",n:10000,k:9,degreesOfFreedom:9991,covarianceUndefinedReason:null});
      // Independently generated from the same explicit synthetic inputs using
      // statsmodels 0.14.5 (including its t-based HC3 confidence intervals).
      const referenceEstimate=[100.00020045779175,0.9999478705230782,1.999551476428937,3.0000205504352198,4.000101612651351,4.9997196208601045,6.000212570869747,7.000055281976147,8.000921916146718];
      const referenceSe=[0.03745350653255156,0.003508314064379609,0.0031658051554242592,0.003018275170825174,0.002761578546415909,0.0024488555772797117,0.002199554826174266,0.002127435464789531,0.001935664041069999];
      const referenceT=[2669.9823251764064,285.0223361345226,631.6091415174194,993.9519694670637,1448.4837368985388,2041.6555664805664,2727.9213500242904,3290.3725625673296,4133.424884890643];
      const referenceLow=[99.92678403984279,0.9930708681942618,1.993345860561339,2.994104123057888,3.99468836237033,4.994919370597771,5.995901000302124,6.995885079885545,7.997127624679657];
      const referenceHigh=[100.07361687574071,1.0068248728518947,2.0057570922965353,3.0059369778125515,4.005514862932372,5.004519871122438,6.004524141437371,7.004225484066749,8.004716207613779];
      close(actual.rSquared,0.9997686631835067); close(actual.adjustedRSquared,0.9997684779473409);
      for (let j=0;j<9;j++) {
        const actualCoefficient=actual.coefficients[j], expectedCoefficient=expected.coefficients[j];
        expect(actualCoefficient?.inferenceReason).toBeNull();
        expect(actualCoefficient).toMatchObject({pTwoSided:null,pValueStatus:"underflow"});
        if (expectedCoefficient?.estimate===null || expectedCoefficient?.estimate===undefined || expectedCoefficient.standardError===null) throw new Error("missing coefficient");
        close(actualCoefficient?.estimate ?? null,expectedCoefficient.estimate); close(actualCoefficient?.standardError ?? null,expectedCoefficient.standardError);
        close(actualCoefficient?.estimate ?? null,referenceEstimate[j] ?? 0); close(actualCoefficient?.standardError ?? null,referenceSe[j] ?? 0); close(actualCoefficient?.t ?? null,referenceT[j] ?? 0);
        close(actualCoefficient?.ci95.lower ?? null,referenceLow[j] ?? 0); close(actualCoefficient?.ci95.upper ?? null,referenceHigh[j] ?? 0);
      }
    } finally { rmSync(dir,{recursive:true,force:true}); }
  }, 20000);
  it("rejects a malformed numeric value even when another selected field is missing", () => {
    const dir = mkdtempSync(join(tmpdir(),"sestina-ols-invalid-"));
    try {
      const input=join(dir,"input.json"), output=join(dir,"output.json"), script=join(dir,"analysis.py");
      writeFileSync(input,JSON.stringify([{outcome:null,x1:"bad",x2:2,indicator:0}])); writeFileSync(script,createOlsPythonScript(method));
      expect(()=>execFileSync("python",[script,input,output],{timeout:10_000,stdio:"pipe"})).toThrow();
    } finally { rmSync(dir,{recursive:true,force:true}); }
  });
  it("rejects a nonzero decimal that underflows instead of silently using zero", () => {
    const dir=mkdtempSync(join(tmpdir(),"sestina-ols-decimal-underflow-"));
    try {
      const input=join(dir,"input.json"), output=join(dir,"output.json"), script=join(dir,"analysis.py");
      writeFileSync(script,createOlsPythonScript(method));
      for (const text of ['[{"outcome":1,"x1":"1e-999","x2":1,"indicator":0}]','[{"outcome":1,"x1":1e-999,"x2":1,"indicator":0}]']) {
        writeFileSync(input,text);
        expect(()=>execFileSync("python",[script,input,output],{timeout:10_000,stdio:"pipe"})).toThrow();
      }
      writeFileSync(input,'[{"outcome":1,"x1":0e-999,"x2":1,"indicator":0}]');
      execFileSync("python",[script,input,output],{timeout:10_000});
      expect((JSON.parse(readFileSync(output,"utf8")) as {ols:{n:number}}).ols.n).toBe(1);
    } finally { rmSync(dir,{recursive:true,force:true}); }
  });
  it("preparation identifies underflowed selected decimals and their source locations", () => {
    const candidate={...method,variables:{subject:null,outcome:"outcome",predictors:["x1"]},preparation:{...method.preparation,missingMarkers:{outcome:[],x1:[]},dictionary:{outcome:{meaning:"outcome",unit:null},x1:{meaning:"x",unit:null}}}};
    const parsed=parseAnalysisMethod(candidate);
    for (const [format,text] of [["json",'[{"outcome":1,"x1":"1e-999"}]'],["json",'[{"outcome":1,"x1":1e-999}]'],["csv","outcome,x1\n1,1e-999\n"]] as const) {
      const prepared=prepareAnalysisData(text,format,parsed);
      expect(prepared.status).toBe("invalid");
      expect(prepared.failureLocations).toContainEqual({sourceRecord:1,field:"x1",reason:"numeric_underflow"});
    }
    const unrelated=prepareAnalysisData('[{"outcome":1,"x1":2,"other":1e-999}]',"json",parsed);
    expect(unrelated.status).toBe("ready");
  });
  it("rejects duplicate JSON field names rather than silently taking the last value", () => {
    const dir=mkdtempSync(join(tmpdir(),"sestina-ols-duplicate-key-"));
    try {
      const candidate={...method,variables:{subject:null,outcome:"outcome",predictors:["x1"]},preparation:{...method.preparation,missingMarkers:{outcome:[],x1:[]},dictionary:{outcome:{meaning:"outcome",unit:null},x1:{meaning:"x",unit:null}}}};
      const parsed=parseAnalysisMethod(candidate), text='[{"outcome":1,"x1":2,"x\\u0031":3}]';
      const input=join(dir,"input.json"), output=join(dir,"output.json"), script=join(dir,"analysis.py");
      writeFileSync(input,text); writeFileSync(script,createOlsPythonScript(candidate));
      expect(()=>execFileSync("python",[script,input,output],{timeout:10_000,stdio:"pipe"})).toThrow();
      expect(prepareAnalysisData(text,"json",parsed).status).toBe("invalid");
    } finally { rmSync(dir,{recursive:true,force:true}); }
  });
});
