/** Offline audit of declared adoption records and local evidence bytes.
 * No network, Host, model, credential or product authority port.
 * A hash/ledger match never authenticates a real model execution.
 */
import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { validateRecord } from "./score.mjs";
const fail = (code) => { throw new Error(code); };
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const text = (value) => typeof value === "string" && value.length > 0 && value.length <= 4096;
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
  return value;
}
const same = (a, b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
function date(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const time = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value ? value : null;
}
function period(value) {
  if (typeof value !== "string") return null;
  if (/^\d{4}$/.test(value)) return { start: `${value}-01-01`, end: `${value}-12-31` };
  const pieces = value.split("/");
  return pieces.length === 2 && date(pieces[0]) && date(pieces[1]) && pieces[0] <= pieces[1] ? { start: pieces[0], end: pieces[1] } : null;
}
/** Uses the existing host-adoption-register record field names. Free text claiming
 * comparability is displayed but never authorizes ranking. Source facts are not
 * fetched or authenticated here; this checks only the provided record structure.
 */
export function auditAdoptionRegister(input) {
  if (!input || input.schemaVersion !== "1.0.0" || !date(input.observedAt) || !Array.isArray(input.records) || input.records.length > 128) fail("invalid_adoption_register");
  const ids = new Set();
  const groups = new Map();
  const records = input.records.map((r) => {
    if (!r || !text(r.product) || !text(r.metric) || ids.has(r.product)) fail("invalid_adoption_record");
    ids.add(r.product);
    if (r.value !== null && (typeof r.value !== "number" || !Number.isFinite(r.value) || r.value < 0)) fail("invalid_adoption_value");
    if (r.paidOnly !== true && r.paidOnly !== false && r.paidOnly !== null) fail("invalid_adoption_population");
    for (const key of ["measurementPeriod", "population", "geography", "publisher", "method", "source"])
      if (r[key] !== null && !text(r[key])) fail("invalid_adoption_record");
    if (r.publishedAt !== null && !date(r.publishedAt)) fail("invalid_adoption_date");
    const measurement = period(r.measurementPeriod);
    const eligible = r.value !== null && r.bound === "exact" && ["weekly_active_users", "monthly_active_users", "survey_usage_percent"].includes(r.metric) && measurement && r.publishedAt !== null && measurement.end <= r.publishedAt && r.publishedAt <= input.observedAt && [r.population, r.geography, r.publisher, r.method, r.source].every(text) && r.paidOnly !== null;
    if (r.metric === "survey_usage_percent" && r.value !== null && r.value > 100) fail("invalid_adoption_value");
    const row = { ...r, value: r.value, rank: null, comparisonStatus: r.value === null ? "unknown" : "incomparable", measurementStatus: !measurement ? "unknown_period" : measurement.end.slice(0, 4) < input.observedAt.slice(0, 4) ? "historical_period" : measurement.start.slice(0, 4) === input.observedAt.slice(0, 4) && measurement.end <= input.observedAt ? "current_year_period" : "not_current_verified_period", recentPublicationOlderMeasurement: Boolean(measurement && r.publishedAt && r.publishedAt.slice(0, 4) === input.observedAt.slice(0, 4) && measurement.end.slice(0, 4) < input.observedAt.slice(0, 4)) };
    if (eligible) {
      const key = JSON.stringify([r.metric, measurement.start, measurement.end, r.population, r.geography, r.paidOnly, r.publisher, r.method]);
      const group = groups.get(key) ?? [];
      group.push(row);
      groups.set(key, group);
    }
    return row;
  });
  const comparableGroups = [];
  for (const [key, group] of groups) {
    if (group.length < 2) continue;
    group.sort((a, b) => b.value - a.value || a.product.localeCompare(b.product, "en"));
    group.forEach((row, index) => { row.rank = index && row.value === group[index - 1].value ? group[index - 1].rank : index + 1; row.comparisonStatus = "comparable_within_declared_group"; });
    comparableGroups.push({ comparisonKeySha256: hash(key), metric: group[0].metric, measurementPeriod: group[0].measurementPeriod, ranking: group.map((row) => ({ product: row.product, value: row.value, rank: row.rank })) });
  }
  return { schemaVersion: "1.0.0", observedAt: input.observedAt, sourceAuthentication: "not_established_by_this_audit", ranking: comparableGroups.length === 1 && comparableGroups[0].ranking.length === records.length ? comparableGroups[0].ranking : null, comparableGroups, records };
}
function environment(value) {
  if (!value || Array.isArray(value) || Object.keys(value).sort().join() !== "architecture,node,platform" || ![value.platform, value.architecture, value.node].every(text)) fail("invalid_evidence_environment");
  return value;
}
/** record is the existing W26 validateRecord schema. context.knownReports is an
 * independently maintained local provenance ledger, keyed by actual raw-byte
 * hash, NOT a proof supplied inside the scored record. Even a caller-fabricated
 * ledger cannot produce executionAttested=true or a real-model value claim.
 */
export function auditEvidenceRecord(record, manifest, reportBytes, context) {
  const r = validateRecord(record, manifest);
  const base = { recordId: r.id, evidenceClass: r.evidence.class, executionAttested: false, semanticValue: "not_evaluated", countsAsCurrent: false };
  if (r.status === "not_run") return { ...base, status: "not_run", localBytesAndProvenanceMatched: false };
  if (!(reportBytes instanceof Uint8Array) || reportBytes.byteLength > 1048576) fail("invalid_report_bytes");
  const actualHash = hash(reportBytes);
  if (actualHash !== r.evidence.reportSha256) fail("report_hash_mismatch");
  if (!Array.isArray(context?.knownReports) || context.knownReports.length > 128) fail("invalid_report_ledger");
  const entries = context.knownReports.filter((entry) => entry.reportSha256 === actualHash);
  if (!entries.length) fail("unregistered_report");
  if (entries.some((entry) => !same(entry, entries[0]))) fail("ambiguous_report_provenance");
  const registered = entries[0];
  for (const key of ["class", "origin", "currentRun", "sourceCommit", "sourceTreeDigest", "inputDigest", "executedAt", "reportSha256"])
    if (registered[key] !== r.evidence[key]) fail("evidence_provenance_mismatch");
  environment(registered.environment);
  if (r.evidence.currentRun) {
    if (r.evidence.sourceCommit !== context.currentSourceCommit || r.evidence.sourceTreeDigest !== context.currentSourceTreeDigest) fail("current_source_mismatch");
    if (!same(registered.environment, environment(context.environment))) fail("environment_mismatch");
  }
  const realClaim = r.evidence.class === "real_model";
  return { ...base, status: realClaim ? "unverified_live_claim" : "matched_local_record", localBytesAndProvenanceMatched: true, countsAsCurrent: !realClaim && r.evidence.currentRun, observedEnvironment: registered.environment, limit: "Byte hash and separately supplied provenance checks detect mismatches; they are not execution authentication, semantic evaluation, or human authority." };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args.length !== 2 || args[0] !== "--adoption") fail("Usage: node audit-evidence.mjs --adoption <host-adoption-register.json>");
  if (statSync(args[1]).size > 1048576) fail("audit_input_too_large");
  process.stdout.write(JSON.stringify(auditAdoptionRegister(JSON.parse(readFileSync(args[1], "utf8"))), null, 2) + "\n");
}
