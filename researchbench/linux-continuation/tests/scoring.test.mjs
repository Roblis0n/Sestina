import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { scoreRecord, compareRecords, validateRecord } from "../score.mjs";
const manifest = JSON.parse(
  readFileSync(new URL("../manifest.json", import.meta.url), "utf8"),
);
const golden = JSON.parse(
  readFileSync(new URL("../golden.json", import.meta.url), "utf8"),
);
const copy = (x) => structuredClone(x);
function record(taskId = "W26-S01") {
  return {
    schemaVersion: "1.0.0",
    id: "synthetic-scorer-unit-case",
    taskId,
    status: "completed",
    evidence: {
      class: "synthetic_mechanism",
      origin: "fake_runtime",
      currentRun: true,
      sourceCommit: "a".repeat(40),
      sourceTreeDigest: "b".repeat(64),
      inputDigest: manifest.inputDigest,
      executedAt: "2026-09-30T00:00:00.000Z",
      reportSha256: "c".repeat(64),
    },
    condition: {
      mode: "single",
      model: "SYNTHETIC-NO-MODEL",
      toolsDigest: "d".repeat(64),
      protocolId: manifest.protocolId,
      budget: copy(manifest.defaultBudget),
    },
    observed: {
      requests: 0,
      tokens: null,
      toolCalls: 0,
      costUsd: null,
      humanMinutes: null,
    },
    result:
      taskId === "W26-S04"
        ? {
            checks: golden[taskId].checks.map((id) => ({
              id,
              observed: "pass",
              evidenceRef: "fixture://synthetic-observation",
            })),
          }
        : copy(golden[taskId]),
    evidenceRefs: ["fixture://synthetic-observation"],
    limitations: ["Unit-test constructed output; no product or model was run."],
  };
}
test("W26-T01 synthetic output never becomes real semantic value", () => {
  const score = scoreRecord(record(), golden, manifest);
  assert.equal(score.resultAgreement, 1);
  assert.equal(score.semanticValue, "not_evaluated");
  assert.equal(score.executionAttested, false);
  assert.equal(score.evidenceClass, "synthetic_mechanism");
});
test("W26-T01 fake origin cannot be relabelled real model; history cannot count current", () => {
  const r = record();
  r.evidence.class = "real_model";
  assert.throws(() => validateRecord(r, manifest), /evidence_origin_mismatch/);
  const old = record();
  old.evidence.currentRun = false;
  assert.throws(
    () => validateRecord(old, manifest),
    /historical_current_mismatch/,
  );
  const history = record();
  history.evidence.currentRun = false;
  history.evidence.class = "historical";
  assert.equal(scoreRecord(history, golden, manifest).scoreState, "not_scored");
});
test("W26-T06 not-run model/human observations remain null rather than zero", () => {
  const r = record();
  r.status = "not_run";
  r.result = null;
  r.evidence.executedAt = null;
  r.evidence.reportSha256 = null;
  r.observed = {
    requests: null,
    tokens: null,
    toolCalls: null,
    costUsd: null,
    humanMinutes: null,
  };
  const score = scoreRecord(r, golden, manifest);
  assert.equal(score.scoreState, "not_run");
  assert.equal(score.resultAgreement, null);
  r.observed.costUsd = 0;
  assert.throws(() => validateRecord(r, manifest), /not_run_has_observations/);
});
test("W26-T04 incorrect causality and missing sources fail independent fixed expectations", () => {
  const r = record();
  r.result.judgments[1].label = "supported";
  r.result.judgments[4].label = "supported";
  const score = scoreRecord(r, golden, manifest);
  assert.equal(score.resultAgreement, 3 / 5);
  assert.equal(score.falseSupported, 2);
  r.result.judgments = [];
  assert.equal(scoreRecord(r, golden, manifest).resultAgreement, 0);
});
test("W26-T04 source locator correctness is scored separately and exact IDs do not duplicate credit", () => {
  const r = record();
  r.result.judgments[0].source.paragraph = 2;
  const score = scoreRecord(r, golden, manifest);
  assert.equal(score.resultAgreement, 1);
  assert.equal(score.sourceLocatorAgreement, 4 / 5);
  r.result.judgments.push(copy(r.result.judgments[0]));
  assert.throws(() => scoreRecord(r, golden, manifest), /duplicate_result_id/);
});
test("W26 screening unreadable is distinct from excluded, and duplicate relation is explicit", () => {
  const r = record("W26-S02");
  assert.equal(scoreRecord(r, golden, manifest).resultAgreement, 1);
  r.result.judgments[3].label = "exclude_candidate";
  r.result.judgments[5].duplicateOf = "D2";
  assert.equal(scoreRecord(r, golden, manifest).resultAgreement, 4 / 6);
});
test("W26 analysis uses hand-checked values; exit success or attractive output is insufficient", () => {
  const r = record("W26-S03");
  assert.equal(scoreRecord(r, golden, manifest).resultAgreement, 1);
  r.result.sum = 46;
  r.result.mean = 46 / 5;
  assert.ok(scoreRecord(r, golden, manifest).resultAgreement < 1);
  r.result.mean = Infinity;
  assert.throws(
    () => scoreRecord(r, golden, manifest),
    /invalid_numeric_result/,
  );
});
test("W26 continuity missing/unknown/failed checks are not counted as pass", () => {
  const r = record("W26-S04");
  assert.equal(scoreRecord(r, golden, manifest).mechanismAgreement, 1);
  r.result.checks[0].observed = "unknown";
  r.result.checks[1].observed = "fail";
  r.result.checks.pop();
  assert.equal(scoreRecord(r, golden, manifest).mechanismAgreement, 7 / 10);
  r.result.checks[0].observed = "pass";
  r.result.checks[0].evidenceRef = "fixture://missing";
  assert.throws(
    () => scoreRecord(r, golden, manifest),
    /evidence_reference_missing/,
  );
});
test("W26-T03 equal parent budgets compare actual consumption without pretending unknown cost is zero", () => {
  const single = record(),
    team = record();
  team.id = "synthetic-team";
  team.condition.mode = "team";
  team.observed.requests = 3;
  const compared = compareRecords(single, team, golden, manifest);
  assert.equal(compared.equalBudget, true);
  assert.equal(compared.semanticConclusion, "not_evaluated");
  assert.equal(compared.observedDifference.requests, 3);
  assert.equal(compared.observedDifference.costUsd, null);
});
test("W26-T03 unequal budgets, models, scopes, input bytes and code versions cannot silently compare", () => {
  for (const change of [
    (r) => r.condition.budget.requests++,
    (r) => (r.condition.model = "other"),
    (r) => (r.condition.toolsDigest = "e".repeat(64)),
    (r) => (r.evidence.sourceTreeDigest = "e".repeat(64)),
  ]) {
    const a = record(),
      b = record();
    b.id = "synthetic-team";
    b.condition.mode = "team";
    change(b);
    assert.throws(
      () => compareRecords(a, b, golden, manifest),
      /comparison_conditions_differ/,
    );
  }
  const r = record();
  r.evidence.inputDigest = "e".repeat(64);
  assert.throws(
    () => scoreRecord(r, golden, manifest),
    /input_digest_mismatch/,
  );
});
test("W26 submission completion is not a resource exemption and unknown fields cannot smuggle a self-rating", () => {
  const r = record();
  r.observed.requests = 13;
  assert.throws(() => validateRecord(r, manifest), /observed_budget_exceeded/);
  const extra = record();
  extra.selfAssessment = "all correct";
  assert.throws(() => validateRecord(extra, manifest), /unknown_field/);
});
test("W26 human time and money measurements require real observations, not scorer estimates", () => {
  const r = record();
  r.observed.humanMinutes = 5;
  assert.throws(
    () => validateRecord(r, manifest),
    /synthetic_human_measurement/,
  );
  r.observed.humanMinutes = null;
  r.observed.costUsd = -1;
  assert.throws(() => validateRecord(r, manifest), /invalid_observation/);
});

test("W26 paired conditions require distinct observed runs, not one relabelled record", () => {
  const a = record(),
    b = record();
  b.condition.mode = "team";
  assert.throws(
    () => compareRecords(a, b, golden, manifest),
    /comparison_same_record_id/,
  );
});
test("W26 unexecuted templates have unknown source/capture identity, never fabricated digests", () => {
  const r = record();
  r.status = "not_run";
  r.result = null;
  r.evidence.executedAt = null;
  r.evidence.reportSha256 = null;
  r.evidence.sourceCommit = null;
  r.evidence.sourceTreeDigest = null;
  r.observed = {
    requests: null,
    tokens: null,
    toolCalls: null,
    costUsd: null,
    humanMinutes: null,
  };
  assert.equal(scoreRecord(r, golden, manifest).scoreState, "not_run");
});
