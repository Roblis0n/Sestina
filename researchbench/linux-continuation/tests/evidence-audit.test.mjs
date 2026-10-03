import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { auditAdoptionRegister, auditEvidenceRecord } from "../audit-evidence.mjs";
const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url)));
const template = JSON.parse(readFileSync(new URL("../record-template.json", import.meta.url)));
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const clone = (value) => structuredClone(value);
const now = "2026-09-30";
function adoption(product, changes = {}) {
  return { product, metric: "survey_usage_percent", value: 20, bound: "exact", publishedAt: "2026-09-10", measurementPeriod: "2026-08-01/2026-08-31", population: "same synthetic developer survey sample", geography: "global", paidOnly: false, publisher: "SYNTHETIC survey publisher", method: "same questionnaire and denominator", source: "https://example.invalid/synthetic-survey", comparability: "Do not trust this free-text label", ...changes };
}
function fixture(kind = "synthetic_mechanism", origin = "fake_runtime", historical = false) {
  const bytes = Buffer.from(JSON.stringify({ synthetic: true, content: "Fixed local audit fixture", origin }));
  const r = clone(template);
  r.id = "synthetic-audit-case";
  r.status = "completed";
  r.evidence = { class: historical ? "historical" : kind, origin, currentRun: !historical, sourceCommit: (historical ? "1" : "a").repeat(40), sourceTreeDigest: "b".repeat(64), inputDigest: manifest.inputDigest, executedAt: "2026-09-30T00:00:00.000Z", reportSha256: hash(bytes) };
  r.observed = { requests: 0, tokens: null, toolCalls: 0, costUsd: null, humanMinutes: null };
  r.result = { syntheticOnly: true };
  r.evidenceRefs = ["fixture://local-audit-no-model"];
  const environment = { platform: "linux", architecture: "x64", node: process.version };
  const entry = { ...r.evidence, environment };
  return { r, bytes, context: { knownReports: [entry], currentSourceCommit: "a".repeat(40), currentSourceTreeDigest: "b".repeat(64), environment } };
}
test("W25-T01 mixed MAU, companies and stars never enter the comparable survey subset", () => {
  const rows = [adoption("ChatGPT overall", { metric: "monthly_active_users", value: 1000000, population: "all ChatGPT users" }), adoption("Claude enterprise", { metric: "enterprise_customers", value: 500, population: "paid companies", paidOnly: true }), adoption("Pi stars", { metric: "github_stars", value: 5000, population: "repository stars" }), adoption("Survey Host A", { value: 31 }), adoption("Survey Host B", { value: 19 }), adoption("Unknown Host", { value: null, bound: "unknown" })];
  const result = auditAdoptionRegister({ schemaVersion: "1.0.0", observedAt: now, ranking: null, records: rows });
  assert.equal(result.ranking, null);
  assert.equal(result.comparableGroups.length, 1);
  assert.deepEqual(result.comparableGroups[0].ranking.map((r) => r.product), ["Survey Host A", "Survey Host B"]);
  assert.deepEqual(result.records.slice(0, 3).map((r) => r.rank), [null, null, null]);
  assert.equal(result.records[5].value, null);
  assert.equal(result.records[5].rank, null);
  assert.equal(result.records[5].comparisonStatus, "unknown");
  assert.equal(result.sourceAuthentication, "not_established_by_this_audit");
});
test("W25-T01 unknown is never zero, approximate bounds and differing denominators cannot rank", () => {
  const result = auditAdoptionRegister({ schemaVersion: "1.0.0", observedAt: now, records: [adoption("A", { value: null }), adoption("B", { bound: "greater_than" }), adoption("C", { population: "different denominator" })] });
  assert.equal(result.comparableGroups.length, 0);
  assert.ok(result.records.every((r) => r.rank === null));
  assert.equal(result.records[0].value, null);
  assert.throws(() => auditAdoptionRegister({ schemaVersion: "1.0.0", observedAt: now, records: [adoption("bad", { value: -1 })] }), /invalid_adoption_value/);
});
test("W25-T02 new publication cannot upgrade an older measurement period or join a current ranking", () => {
  const result = auditAdoptionRegister({ schemaVersion: "1.0.0", observedAt: now, records: [adoption("Old survey", { publishedAt: "2026-09-29", measurementPeriod: "2025" }), adoption("Current official", { metric: "weekly_active_users", population: "actual weekly users", measurementPeriod: "2026-09-01/2026-09-07" })] });
  assert.equal(result.ranking, null);
  assert.equal(result.comparableGroups.length, 0);
  assert.equal(result.records[0].measurementPeriod, "2025");
  assert.equal(result.records[0].publishedAt, "2026-09-29");
  assert.equal(result.records[0].measurementStatus, "historical_period");
  assert.equal(result.records[0].recentPublicationOlderMeasurement, true);
  assert.equal(result.records[1].measurementStatus, "current_year_period");
});
test("W25-T01/T02 actual adoption register remains incomparable and unknown counts remain null", () => {
  const current = JSON.parse(readFileSync(new URL("../../../docs/agent-cycle/one-shot/host-adoption-register.json", import.meta.url)));
  const result = auditAdoptionRegister(current);
  assert.equal(result.ranking, null);
  assert.equal(result.comparableGroups.length, 0);
  for (const row of current.records.filter((r) => r.value === null)) assert.equal(result.records.find((r) => r.product === row.product).value, null);
});
test("W26-T01 old, static, FakeRuntime and unexecuted real-Host records remain separate", () => {
  for (const [kind, origin, old] of [["static", "static_source", false], ["synthetic_mechanism", "fake_runtime", false], ["synthetic_mechanism", "fake_runtime", true]]) {
    const f = fixture(kind, origin, old);
    const result = auditEvidenceRecord(f.r, manifest, f.bytes, f.context);
    assert.equal(result.evidenceClass, old ? "historical" : kind);
    assert.equal(result.executionAttested, false);
    assert.equal(result.semanticValue, "not_evaluated");
    assert.equal(result.countsAsCurrent, !old);
  }
  const unrun = clone(template);
  unrun.evidence.origin = "real_host_model";
  const result = auditEvidenceRecord(unrun, manifest, null, {});
  assert.equal(result.status, "not_run");
  assert.equal(result.executionAttested, false);
});
test("W26-T01 copied old log with a new title/source/date cannot become a current run", () => {
  const f = fixture("synthetic_mechanism", "fake_runtime", true);
  f.r.id = "NEW LIVE RUN SUCCESS renamed copied old log";
  f.r.evidence.class = "synthetic_mechanism";
  f.r.evidence.currentRun = true;
  f.r.evidence.sourceCommit = "a".repeat(40);
  f.r.evidence.executedAt = "2026-09-30T01:00:00.000Z";
  assert.throws(() => auditEvidenceRecord(f.r, manifest, f.bytes, f.context), /evidence_provenance_mismatch/);
});
test("W26-T01 changing fake origin and class together cannot promote a registered synthetic report", () => {
  const f = fixture();
  f.r.evidence.class = "real_model";
  f.r.evidence.origin = "real_host_model";
  assert.throws(() => auditEvidenceRecord(f.r, manifest, f.bytes, f.context), /evidence_provenance_mismatch/);
});
test("W26-T01 populated fake live proof is never execution authentication", () => {
  const f = fixture("real_model", "real_host_model");
  const result = auditEvidenceRecord(f.r, manifest, f.bytes, f.context);
  assert.equal(result.status, "unverified_live_claim");
  assert.equal(result.localBytesAndProvenanceMatched, true);
  assert.equal(result.executionAttested, false);
  assert.equal(result.countsAsCurrent, false);
  assert.equal(result.semanticValue, "not_evaluated");
  assert.throws(() => auditEvidenceRecord(f.r, manifest, f.bytes, { ...f.context, knownReports: [] }), /unregistered_report/);
});
test("W26-T01 actual byte hash, source tree and environment mismatches fail closed", () => {
  const f = fixture();
  assert.throws(() => auditEvidenceRecord(f.r, manifest, Buffer.from("changed bytes"), f.context), /report_hash_mismatch/);
  assert.throws(() => auditEvidenceRecord(f.r, manifest, f.bytes, { ...f.context, currentSourceTreeDigest: "c".repeat(64) }), /current_source_mismatch/);
  assert.throws(() => auditEvidenceRecord(f.r, manifest, f.bytes, { ...f.context, environment: { ...f.context.environment, platform: "win32" } }), /environment_mismatch/);
  assert.throws(() => auditEvidenceRecord(f.r, manifest, f.bytes, { ...f.context, knownReports: [f.context.knownReports[0], { ...f.context.knownReports[0], origin: "synthetic_process" }] }), /ambiguous_report_provenance/);
});
test("W25-T02 future or undated measurements cannot enter an observed adoption ranking", () => {
  for (const changes of [{ measurementPeriod: "2027-01-01/2027-01-31" }, { publishedAt: null }, { publishedAt: "2026-09-01", measurementPeriod: "2026-09-01/2026-09-07" }]) {
    const result = auditAdoptionRegister({ schemaVersion: "1.0.0", observedAt: now, records: [adoption("A", changes), adoption("B", changes)] });
    assert.equal(result.ranking, null);
    assert.equal(result.comparableGroups.length, 0);
  }
});
