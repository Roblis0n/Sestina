import { expect, it, vi } from "vitest";
import { openResearchDeliberationKernel } from "@sestina/core";
import { KernelMaterials } from "../../packages/core/src/kernel-materials.js";
import { verifyObservationCorrectionPairs } from "../../packages/core/src/kernel-observation-correction.js";
import { required, adopt } from "./analysis-units-fixture.js";
import { observationBase } from "./observation-fixture.js";

it("freezes the two original joins, recovers one side, and compares only the two new proven outputs", async () => {
  const { fixture, call, plan, input, beforeRefs, prepare, create, execute } = await observationBase();
  const { k, cap, materials, runs } = fixture;
  let reopened: typeof k | undefined;
  try {
    expect(await call("list", {})).toMatchObject({ pairs: [{ beforeRefs }], unavailable: [] });
    expect(await plan()).toMatchObject({
      complete: false,
      afterRefs: null,
      sides: [
        { reference: { version: 1 }, preparation: { retainedValidValues: 4, retainedMissingValues: 1 } },
        { reference: { version: 2 }, preparation: { retainedValidValues: 4, retainedMissingValues: 1 } },
      ],
    });
    await expect(call("prepare_join", { ...input, side: 0, confirmationDigest: "0".repeat(64) })).rejects.toThrow();
    await expect(
      call("plan", { candidateId: input.candidateId, beforeRefs: [...beforeRefs].reverse() }),
    ).rejects.toThrow();
    await expect(create(0)).rejects.toThrow();
    await prepare(0);
    const cancelled = await create(0);
    expect(await create(0)).toEqual(cancelled);
    runs.stop(cancelled.id, "cancel");
    runs.finishStop(cancelled.id);
    expect((await plan()).sides[0]).toMatchObject({ runId: cancelled.id, runStatus: "cancelled", canReplace: true });
    expect((await create(0)).id).toBe(cancelled.id);
    const draft = await create(0, { replaceCancelledRunId: cancelled.id });
    await expect(create(0, { replaceCancelledRunId: cancelled.id })).rejects.toThrow();
    expect(draft.status).toBe("draft");
    expect(draft.scope.materials[0]?.outbound).toBe(false);
    await execute(0);
    const first = await plan();
    expect(first.complete).toBe(false);
    expect(first.sides[0]).toMatchObject({ runId: draft.id, runStatus: "completed", beforeSum: 174, afterSum: 144 });
    expect(first.sides[1].runId).toBeNull();
    expect(first.sides[0].rows.find((row) => row.kind === "missing")).toMatchObject({
      before: { effectiveRows: 1, mean: 30 },
      after: { effectiveRows: 0, mean: null, reason: "no_valid_values" },
    });
    expect(first.sides[0].afterUnits[0]).toMatchObject({ effectiveRows: 4, distinctSubjects: 3, recordMean: 36 });
    const summary = required(first.sides[0].afterUnits[0]);
    const equal = await k.runSubjectMeans(
      {
        sourceRef: summary.sourceRef,
        group: summary.group,
        confirmationDigest: summary.confirmationDigest,
        confirmed: true,
      },
      cap,
    );
    expect(equal.supplement).toMatchObject({ subjectMean: 44, difference: 8 });
    await prepare(1);
    await execute(1);
    const complete = await plan(),
      after = required(complete.afterRefs);
    expect(complete.complete).toBe(true);
    expect(complete.sides[0].afterUnits[0]?.supplement).toEqual(equal.supplement);
    expect(complete.sides[1].rows.find((row) => row.group === "甲")).toMatchObject({
      before: { effectiveRows: 2, mean: 40 },
      after: { effectiveRows: 1, mean: 50 },
    });
    expect(complete.sides[1].rows.find((row) => row.kind === "missing")).toBeUndefined();
    const checked = verifyObservationCorrectionPairs(materials, beforeRefs, after);
    expect(checked.after.rows.find((row) => row.kind === "missing")).toMatchObject({
      before: { reason: "no_valid_values" },
      after: { reason: "group_absent" },
    });
    expect(checked.before.rows[0]).toMatchObject({ before: { effectiveRows: 5, mean: 34.8 } });
    expect(
      k.compareAnalysisTableJoinResults({ resultRef: beforeRefs[0], newSourceRef: after[1] }, cap).differences,
    ).toContain("observation");
    expect(() => verifyObservationCorrectionPairs(materials, beforeRefs, [after[1], after[0]])).toThrow();
    expect(() => verifyObservationCorrectionPairs(materials, beforeRefs, [beforeRefs[0], after[1]])).toThrow();
    expect(() =>
      verifyObservationCorrectionPairs(materials, beforeRefs, [after[0], { ...after[1], runId: beforeRefs[1].runId }]),
    ).toThrow();
    k.close();
    reopened = await openResearchDeliberationKernel(fixture.root, fixture.options);
    const stored = await reopened.observationCorrection(
      { action: "plan", candidateId: input.candidateId, beforeRefs },
      cap,
    );
    expect(stored).toEqual(complete);
    expect(
      verifyObservationCorrectionPairs(new KernelMaterials(reopened.database, reopened.projectId), beforeRefs, after),
    ).toEqual(checked);
  } finally {
    reopened?.close();
    await fixture.close();
  }
}, 240000);

it("replaces expired drafts only by explicit request, fences unknown outcomes and refuses a stale successor", async () => {
  const { fixture, plan, prepare, create, input } = await observationBase();
  const { k, cap, runs } = fixture;
  try {
    await prepare(0);
    const expired = await create(0);
    await expect(create(0, { replaceExpiredRunId: expired.id })).rejects.toThrow();
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.parse(expired.scope.validUntil) + 1);
    try {
      expect((await plan()).sides[0]).toMatchObject({ reason: "grant_expired", canReplace: true });
      expect((await create(0)).id).toBe(expired.id);
      await expect(create(0, { replaceExpiredRunId: input.beforeRefs[1].runId })).rejects.toThrow();
      expect((await create(0, { replaceExpiredRunId: expired.id })).id).not.toBe(expired.id);
      expect(runs.read(expired.id).status).toBe("cancelled");
    } finally {
      clock.mockRestore();
    }
    const draft = await create(0);
    await prepare(1);
    const interrupted = await create(1);
    runs.approve(interrupted.id, interrupted.revision, "synthetic-user");
    const fence = runs.claim(interrupted.id, "synthetic-coordinator");
    const attempt = runs.reserve(fence, "analysis:g1", "tool", { name: "analysis_job", arguments: {} }, []);
    runs.dispatch(fence, attempt.id);
    runs.stop(interrupted.id, "cancel");
    expect(runs.finishStop(interrupted.id).status).toBe("uncertain");
    expect((await plan()).sides[1]).toMatchObject({
      runStatus: "uncertain",
      reason: "operation_unknown",
      canReplace: false,
      sourceRef: null,
    });
    expect((await create(1)).id).toBe(interrupted.id);
    await expect(create(1, { replaceCancelledRunId: interrupted.id })).rejects.toThrow("operation_unknown");
    expect(() => runs.claim(interrupted.id, "synthetic-reattach")).toThrow("operation_unknown");
    expect((await plan()).complete).toBe(false);
    const { correction } = await plan();
    const candidate = await k.intakeMaterial(
      {
        requestId: "moved",
        mode: "text",
        name: "measurements.csv",
        text: "site,reading\nA,14\nA,10\nB,NA\nC,50\nD,70\n",
      },
      cap,
    );
    await adopt(fixture, candidate.id, correction.corrected);
    expect((await plan()).correction.current).toBe(false);
    await expect(prepare(1)).rejects.toThrow();
    expect(() => runs.approve(draft.id, draft.revision, "synthetic-user")).toThrow("source_changed");
  } finally {
    await fixture.close();
  }
}, 180000);
