import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { resolve } from "node:path";
import {
  configureWindowsAnalysisRuntime,
  probeWindowsAnalysis,
  runWindowsIsolatedCode,
} from "../../packages/application/src/research-workflows/analysis-isolation-windows.js";

describe("actual Windows analysis", () => {
  beforeAll(() =>
    configureWindowsAnalysisRuntime(resolve(".tmp/windows-execution")),
  );
  afterAll(() => configureWindowsAnalysisRuntime(undefined));
  it("uses actual read-only input, denied file/process/network controls and bounded output", async () => {
    if (process.platform !== "win32") {
      expect(
        (
          await runWindowsIsolatedCode({
            code: "pass",
            text: "[]",
            format: "json",
          })
        ).status,
      ).toBe("not_executed");
      return;
    }
    const probe = await probeWindowsAnalysis();
    expect(probe, JSON.stringify(probe)).toMatchObject({
      support: "supported",
      evidence: "verified_local",
    });
    const result = await runWindowsIsolatedCode({
      text: "[2,4,10,20]",
      format: "json",
      code: "import json,sys\nx=json.load(open(sys.argv[1]))\nwith open(sys.argv[2],'w') as out: json.dump({'sum':sum(x),'mean':sum(x)/len(x)},out)\n",
    });
    expect(result, JSON.stringify(result)).toMatchObject({
      status: "completed",
      exitCode: 0,
    });
    expect(JSON.parse(result.artifacts[0]!.text)).toEqual({ sum: 36, mean: 9 });
    expect(result.executionEvidence?.codeDigest).toMatch(/^[a-f0-9]{64}$/);
  });
  it("retains partial output on failure and rejects malformed or over-limit output", async () => {
    if (process.platform !== "win32") return;
    const partial = await runWindowsIsolatedCode({
      text: "[]",
      format: "json",
      code: "from pathlib import Path\nPath('/output/result.txt').write_text('partial')\nraise ValueError('synthetic failure')\n",
    });
    expect(partial).toMatchObject({
      status: "failed",
      reason: "analysis_process_failed",
      exitCode: 1,
    });
    expect(partial.artifacts[0]?.text).toBe("partial");
    const malformed = await runWindowsIsolatedCode({
      text: "[]",
      format: "json",
      code: "print('SESTINA_ANALYSIS_RESULT:not-json')",
    });
    expect(malformed.status).toBe("failed");
    expect(malformed.executionEvidence).toBeDefined();
    const overflow = await runWindowsIsolatedCode({
      text: "[]",
      format: "json",
      code: "open('/output/result.txt','w').write('x'*1025)",
      maxOutputBytes: 1024,
    });
    expect(overflow).toMatchObject({
      status: "failed",
      reason: "output_limit_exceeded",
    });
    const rejected = await runWindowsIsolatedCode({
      text: "[]",
      format: "json",
      code: "pass",
      timeoutMs: 0,
    });
    expect(rejected).toMatchObject({
      status: "not_executed",
      reason: "invalid_resource_limits",
    });
    expect(rejected.executionEvidence).toBeUndefined();
  });
});
