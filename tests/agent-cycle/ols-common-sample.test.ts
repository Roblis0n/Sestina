import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { analysisStatisticsMatch, createAnalysisPythonScript, computeOlsAnalysisResult, parseAnalysisMethod, prepareOlsCommonSampleData } from "@sestina/research";

const base = {
  schemaVersion: "1.0.0", id: "ols-hc3", version: "1.0.0", algorithm: "sestina-ols-hc3/1.0.0",
  variables: {subject: null, outcome: "y", predictors: ["x"]}, missing: "complete_cases", duplicates: "keep_all", seed: 0,
  preparation: {version: "1.0.0", numericConversion: "strict_decimal", missingMarkers: {y: [], x: ["NA"]},
    dictionary: {y: {meaning: "Outcome", unit: "points"}, x: {meaning: "Age", unit: "years"}}, observationUnit: "record", sampleUnit: "person"},
  independence: {design: "independent", rationale: "Separate synthetic observations."},
};
const alternative = {...base, variables: {...base.variables, predictors: ["z"]}, preparation: {...base.preparation,
  missingMarkers: {y: [], z: ["NA"]}, dictionary: {y: base.preparation.dictionary.y, z: {meaning: "Exposure", unit: "points"}}}};
const records = Array.from({length: 10}, (_, i) => ({y: 8 + 2*i + (i%2 ? 1 : -0.5), x: i === 2 ? "NA" : i, z: i === 1 ? "NA" : (i*i + i%3)}));
const text = JSON.stringify(records);
const methods = [parseAnalysisMethod(base), parseAnalysisMethod(alternative)] as const;

describe("OLS common records preparation", () => {
  it("distinguishes equal n from identical records and retains each original exclusion", () => {
    const preview = prepareOlsCommonSampleData(text, "json", methods);
    expect(preview.status).toBe("ready");
    expect(preview.relation).toEqual({status: "different", leftCount: 9, rightCount: 9, commonCount: 8, leftOnlyCount: 1, rightOnlyCount: 1});
    expect(preview.originalRecords).toEqual([[1,2,4,5,6,7,8,9,10],[1,3,4,5,6,7,8,9,10]]);
    expect(preview.commonRecords).toEqual([1,4,5,6,7,8,9,10]);
    expect(preview.prepared[0].ols).toMatchObject({jointExcludedRows:1, originalValidRows:9, commonExcludedRows:1, validRows:8});
    expect(preview.prepared[1].ols).toMatchObject({jointExcludedRows:1, originalValidRows:9, commonExcludedRows:1, validRows:8});
    expect(preview.prepared[0].ols?.completeRows.map(row => row.sourceRecord)).toEqual(preview.commonRecords);
    expect(preview.prepared[1].ols?.completeRows.map(row => row.sourceRecord)).toEqual(preview.commonRecords);
    const left = computeOlsAnalysisResult(text, "json", methods[0], {methods, side:0});
    const right = computeOlsAnalysisResult(text, "json", methods[1], {methods, side:1});
    expect(left).toMatchObject({inputRows:10,excludedRows:2,ols:{n:8}});
    expect(right).toMatchObject({inputRows:10,excludedRows:2,ols:{n:8}});
    expect(left.ols.coefficients[1]?.estimate).not.toBe(right.ols.coefficients[1]?.estimate);
  });
  it("recognizes identical records even when predictors and preparation digests differ", () => {
    const noMissing = JSON.stringify(records.map((r,i)=>({...r,x:i,z:i*i+i%3})));
    const preview = prepareOlsCommonSampleData(noMissing, "json", methods);
    expect(preview.relation).toEqual({status:"same",leftCount:10,rightCount:10,commonCount:10,leftOnlyCount:0,rightOnlyCount:0});
    expect(preview.originalSnapshotDigests[0]).not.toBe(preview.originalSnapshotDigests[1]);
  });
  it("reports empty and unestimable restricted samples without inventing estimates", () => {
    const empty = prepareOlsCommonSampleData(JSON.stringify([{y:1,x:1,z:"NA"},{y:2,x:"NA",z:3}]),"json",methods);
    expect(empty.status).toBe("empty");
    expect(empty.relation.commonCount).toBe(0);
    const small = prepareOlsCommonSampleData(JSON.stringify([{y:1,x:1,z:2},{y:3,x:"NA",z:3},{y:4,x:4,z:"NA"}]),"json",methods);
    expect(small.estimability).toEqual([{status:"not_estimable",reason:"insufficient_sample"},{status:"not_estimable",reason:"insufficient_sample"}]);
    const controlled={...base,variables:{...base.variables,predictors:["x","z"]},preparation:{...base.preparation,missingMarkers:{...base.preparation.missingMarkers,z:["NA"]},dictionary:{...base.preparation.dictionary,z:{meaning:"Control",unit:"years"}}}};
    const rankDeficient=JSON.stringify(Array.from({length:6},(_,i)=>({y:i*i+(i%2),x:i,z:i<4?i*2:"NA"})));
    const mixed=prepareOlsCommonSampleData(rankDeficient,"json",[methods[0],parseAnalysisMethod(controlled)]);
    expect(mixed.estimability).toEqual([{status:"estimable",reason:null},{status:"not_estimable",reason:"rank_deficient"}]);
    expect(mixed.relation).toMatchObject({leftCount:6,rightCount:4,commonCount:4});
  });
  it("rejects incompatible outcome semantics and never merges different missing rules", () => {
    const inconsistent = structuredClone(alternative); inconsistent.preparation.dictionary.y.unit = "kg";
    expect(() => prepareOlsCommonSampleData(text,"json",[methods[0],parseAnalysisMethod(inconsistent)])).toThrow();
    const right = {...alternative,preparation:{...alternative.preparation,missingMarkers:{...alternative.preparation.missingMarkers,y:["-999"]}}};
    const input = JSON.stringify([{y:1,x:1,z:1},{y:"-999",x:2,z:2},{y:4,x:3,z:4},{y:8,x:4,z:5}]);
    const preview = prepareOlsCommonSampleData(input,"json",[methods[0],parseAnalysisMethod(right)]);
    expect(preview.relation).toMatchObject({leftCount:4,rightCount:3,commonCount:3,leftOnlyCount:1,rightOnlyCount:0});
  });
  it("applies the same intersection inside each separate Python estimation", () => {
    const dir=mkdtempSync(join(tmpdir(),"sestina-ols-common-"));
    try {
      const input=join(dir,"input.json"); writeFileSync(input,text);
      for (const side of [0,1] as const) {
        const code=join(dir,`analysis-${side}.py`),output=join(dir,`output-${side}.json`);
        const rule={methods,side};
        writeFileSync(code,createAnalysisPythonScript(methods[side],rule));
        execFileSync("python",[code,input,output],{timeout:10000});
        const actual=JSON.parse(readFileSync(output,"utf8")) as unknown;
        const expected=computeOlsAnalysisResult(text,"json",methods[side],rule);
        expect(actual).toMatchObject({inputRows:10,excludedRows:2,ols:{n:8}});
        expect(analysisStatisticsMatch(actual,expected,methods[side])).toBe(true);
        expect(analysisStatisticsMatch(actual,computeOlsAnalysisResult(text,"json",methods[side]),methods[side])).toBe(false);
      }
    } finally {rmSync(dir,{recursive:true,force:true});}
  });
});

