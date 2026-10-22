import { expect, it, vi } from "vitest";
import { runIsolatedAnalysis } from "@sestina/application";
import {
  computeAnalysisStatistics,
  parseAnalysisDataset,
  parseAnalysisMethod,
  kernelBytesHash,
  previewAnalysisData,
  parsePiAnalysisRequest,
} from "@sestina/core";
import * as windows from "../../packages/application/src/research-workflows/analysis-isolation-windows.js";
import * as linux from "../../packages/application/src/research-workflows/analysis-isolation-linux.js";

it("preserves the historical v1 parser failure contract", () => {
  const method = parseAnalysisMethod({schemaVersion:"1.0.0",id:"descriptive-statistics",version:"1.0.0",variables:{subject:"s",group:"g",value:"v"},missing:"exclude_value_keep_record",duplicates:"keep_all",seed:0});
  expect(() => parseAnalysisDataset("[", "json", method)).toThrowError("invalid_dataset");
  expect(() => parseAnalysisDataset('s,g,v\n"broken', "csv", method)).toThrowError("invalid_dataset");
});

it("bounds the complete table column union and requires controlled preparation for v2", () => {
  const method = parseAnalysisMethod({schemaVersion:"1.0.0",id:"descriptive-statistics",version:"2.0.0",variables:{subject:null,group:null,value:"score"},missing:"exclude_value_keep_record",duplicates:"keep_all",seed:0,preparation:{version:"1.0.0",numericConversion:"strict_decimal",missingMarkers:{},dictionary:{valueMeaning:null,unit:null,observationUnit:null,sampleUnit:null}}});
  const text = JSON.stringify(Array.from({length:129},(_,i)=>({score:1,[`field${i}`]:"x"})));
  expect(previewAnalysisData(text,"json")).toMatchObject({status:"invalid",reason:"column_limit_exceeded",inputRows:null});
  expect(()=>parseAnalysisDataset(text,"json",method)).toThrowError("column_limit_exceeded");
  expect(()=>parsePiAnalysisRequest({artifactId:"a",revisionId:"r",format:"json",method,dataDictionary:{},code:"pass",expectedArtifacts:["statistics.json"]})).toThrow();
  if (method.version !== "2.0.0") throw Error("v2_fixture_required");
  expect(()=>parseAnalysisMethod({...method,preparation:{...method.preparation,dictionary:{...method.preparation.dictionary,unit:"u".repeat(129)}}})).toThrow();
});

it("independently checks custom v2 claimed statistics rather than trusting an exit-zero output", async () => {
  const method = parseAnalysisMethod({
    schemaVersion: "1.0.0",
    id: "descriptive-statistics",
    version: "2.0.0",
    variables: { subject: null, group: null, value: "score" },
    missing: "exclude_value_keep_record",
    duplicates: "keep_all",
    seed: 0,
    preparation: {
      version: "1.0.0",
      numericConversion: "strict_decimal",
      missingMarkers: {},
      dictionary: {
        valueMeaning: null,
        unit: null,
        observationUnit: null,
        sampleUnit: null,
      },
    },
  });
  const text = JSON.stringify([{ score: 2 }, { score: 4 }]),
    expected = computeAnalysisStatistics(
      parseAnalysisDataset(text, "json", method),
      method,
    ),
    output = JSON.stringify({ ...expected, sum: 999 });
  const result = {
    status: "completed" as const,
    reason: null,
    exitCode: 0,
    signal: null,
    artifacts: [
      {
        name: "statistics.json" as const,
        text: output,
        digest: kernelBytesHash(output),
        bytes: Buffer.byteLength(output),
      },
    ],
    safeLog: [],
    evidence: {
      support: "supported" as const,
      evidence: "verified_local" as const,
      reason: null,
      profileDigest: "a".repeat(64),
      platform: `${process.platform}/${process.arch}`,
      backend:
        process.platform === "win32"
          ? ("sestina-windows-lpac/1.0.0" as const)
          : ("sestina-linux-single-process/1.0.0" as const),
      environment: { runtime: "python", version: "synthetic_unit_boundary" },
    },
  };
  const mock =
    process.platform === "win32"
      ? vi.spyOn(windows, "runWindowsIsolatedCode").mockResolvedValue(result)
      : vi.spyOn(linux, "runLinuxIsolatedCode").mockResolvedValue(result);
  try {
    const observed = await runIsolatedAnalysis({
      text,
      format: "json",
      method,
      code: "# deliberately custom source\npass",
    });
    expect(observed).toMatchObject({
      status: "failed",
      reason: "analysis_result_mismatch",
      statistics: null,
    });
  } finally {
    mock.mockRestore();
  }
});
