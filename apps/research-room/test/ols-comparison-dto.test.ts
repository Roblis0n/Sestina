import { describe, expect, it } from "vitest";
import { KERNEL_COMMANDS, KERNEL_READ_ONLY_COMMANDS } from "@sestina/application-ports";
import { decodeOlsSampleRelation } from "../client/src/api/results-dto.js";
import { commonSampleExecutionState } from "../client/src/components/product/ols-comparison-ui-model.js";
import type { AgentRunDto } from "../client/src/api/agent-dto.js";
import type { ResultsSourceDto } from "../client/src/api/results-dto.js";

describe("bounded OLS comparison transport", () => {
  it("exposes preview without granting a write or execution operation", () => {
    for (const action of ["workflow_ols_comparison_preview", "workflow_ols_common_preview"]) {
      expect(KERNEL_COMMANDS).toContain(action);
      expect(KERNEL_READ_ONLY_COMMANDS).toContain(action);
    }
    expect(KERNEL_COMMANDS).toContain("workflow_ols_comparison_local");
    expect(KERNEL_READ_ONLY_COMMANDS).not.toContain("workflow_ols_comparison_local");
  });
  it("requires a verified actual output before a completed Run counts as a successful column", () => {
    const run = { id: "run-left", status: "completed", lastError: null } as AgentRunDto;
    expect(commonSampleExecutionState(run, [])).toBe("verification_required");
    const other = { ref: { runId: "run-right" } } as ResultsSourceDto;
    expect(commonSampleExecutionState(run, [other])).toBe("verification_required");
    const actual = { ref: { runId: run.id } } as ResultsSourceDto;
    expect(commonSampleExecutionState(run, [actual])).toBe("verified_result");
    expect(commonSampleExecutionState({ ...run, status: "running" }, [])).toBe("pending");
    for (const status of ["uncertain","pause_requested","cancel_requested"]) expect(commonSampleExecutionState({ ...run,status }, [])).toBe("pending");
    expect(commonSampleExecutionState({ ...run, status: "paused", lastError: "execution_failed" }, [])).toBe("no_verified_result");
  });
  it("does not turn equal counts or unknown record correspondence into the same sample", () => {
    const different = { version: "1.0.0", status: "different", reason: "verified_source_records", leftN: 8, rightN: 8, commonN: 6, leftOnlyN: 2, rightOnlyN: 2 };
    expect(decodeOlsSampleRelation(different).status).toBe("different");
    expect(() => decodeOlsSampleRelation({ ...different, status: "same" })).toThrow();
    const unknown = { ...different, status: "unproven", reason: "record_identity_unavailable", commonN: null, leftOnlyN: null, rightOnlyN: null };
    expect(decodeOlsSampleRelation(unknown).commonN).toBeNull();
    expect(() => decodeOlsSampleRelation({ ...unknown, commonN: 8 })).toThrow();
    expect(() => decodeOlsSampleRelation({ ...different, rightOnlyN: 0 })).toThrow();
  });
});
