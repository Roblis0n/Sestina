/** Offline evaluator. No network, model, Host, subprocess or authority port. */
const fail = (code) => {
  throw new Error(code);
};
const classes = [
  "static",
  "synthetic_mechanism",
  "local_host_probe",
  "real_model",
  "historical",
  "installed",
];
const origins = [
  "static_source",
  "fake_runtime",
  "synthetic_process",
  "installed_host_no_model",
  "real_host_model",
  "real_provider",
  "installed_artifact",
];
const hash = (v, size) =>
  typeof v === "string" && new RegExp(`^[a-f0-9]{${size}}$`).test(v);
function object(value, keys) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    fail("invalid_object");
  if (Object.keys(value).some((k) => !keys.includes(k))) fail("unknown_field");
  return value;
}
function boundedText(value, max = 2048) {
  if (typeof value !== "string" || !value.length || value.length > max)
    fail("invalid_text");
  return value;
}
function integer(value) {
  if (!Number.isSafeInteger(value) || value < 0) fail("invalid_observation");
}
function same(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  const ak = Object.keys(a).sort(),
    bk = Object.keys(b).sort();
  return (
    ak.length === bk.length &&
    ak.every((key, i) => key === bk[i] && same(a[key], b[key]))
  );
}
export function validateRecord(record, manifest) {
  const r = object(record, [
    "schemaVersion",
    "id",
    "taskId",
    "status",
    "evidence",
    "condition",
    "observed",
    "result",
    "evidenceRefs",
    "limitations",
  ]);
  if (r.schemaVersion !== "1.0.0") fail("unsupported_schema");
  boundedText(r.id, 160);
  if (!manifest.tasks.some((t) => t.id === r.taskId)) fail("unknown_task");
  if (!["completed", "not_run", "failed", "blocked"].includes(r.status))
    fail("invalid_status");
  const e = object(r.evidence, [
    "class",
    "origin",
    "currentRun",
    "sourceCommit",
    "sourceTreeDigest",
    "inputDigest",
    "executedAt",
    "reportSha256",
  ]);
  if (
    !classes.includes(e.class) ||
    !origins.includes(e.origin) ||
    typeof e.currentRun !== "boolean"
  )
    fail("invalid_evidence");
  if (
    !(
      r.status === "not_run" &&
      e.sourceCommit === null &&
      e.sourceTreeDigest === null
    ) &&
    (!hash(e.sourceCommit, 40) || !hash(e.sourceTreeDigest, 64))
  )
    fail("invalid_source_identity");
  if (e.inputDigest !== manifest.inputDigest) fail("input_digest_mismatch");
  if ((e.class === "historical") !== !e.currentRun)
    fail("historical_current_mismatch");
  const allowed = {
    static: ["static_source"],
    synthetic_mechanism: ["fake_runtime", "synthetic_process"],
    local_host_probe: ["installed_host_no_model"],
    real_model: ["real_host_model", "real_provider"],
    installed: ["installed_artifact"],
  };
  if (e.class !== "historical" && !allowed[e.class].includes(e.origin))
    fail("evidence_origin_mismatch");
  if (
    e.executedAt !== null &&
    (typeof e.executedAt !== "string" ||
      !Number.isFinite(Date.parse(e.executedAt)) ||
      !e.executedAt.endsWith("Z"))
  )
    fail("invalid_execution_date");
  if (e.reportSha256 !== null && !hash(e.reportSha256, 64))
    fail("invalid_report_identity");
  const c = object(r.condition, [
    "mode",
    "model",
    "toolsDigest",
    "protocolId",
    "budget",
  ]);
  if (!["single", "team"].includes(c.mode)) fail("invalid_mode");
  boundedText(c.model, 256);
  if (!hash(c.toolsDigest, 64)) fail("invalid_tools_identity");
  if (c.protocolId !== manifest.protocolId) fail("protocol_mismatch");
  const budget = object(c.budget, [
    "requests",
    "toolCalls",
    "maxOutputTokensPerRequest",
    "totalOutputBytes",
    "timeoutMs",
    "maxInFlight",
  ]);
  for (const k of Object.keys(manifest.defaultBudget)) {
    integer(budget[k]);
    if (budget[k] < 1) fail("invalid_budget");
  }
  const observed = object(r.observed, [
    "requests",
    "tokens",
    "toolCalls",
    "costUsd",
    "humanMinutes",
  ]);
  for (const k of ["requests", "tokens", "toolCalls"])
    if (observed[k] !== null) integer(observed[k]);
  for (const k of ["costUsd", "humanMinutes"])
    if (
      observed[k] !== null &&
      (typeof observed[k] !== "number" ||
        !Number.isFinite(observed[k]) ||
        observed[k] < 0)
    )
      fail("invalid_observation");
  if (
    (observed.requests !== null && observed.requests > budget.requests) ||
    (observed.toolCalls !== null && observed.toolCalls > budget.toolCalls)
  )
    fail("observed_budget_exceeded");
  if (e.class === "synthetic_mechanism" && observed.humanMinutes !== null)
    fail("synthetic_human_measurement");
  for (const key of ["evidenceRefs", "limitations"]) {
    if (!Array.isArray(r[key]) || r[key].length > 128)
      fail("invalid_evidence_list");
    for (const item of r[key]) boundedText(item);
  }
  if (r.status === "not_run") {
    if (
      r.result !== null ||
      e.executedAt !== null ||
      e.reportSha256 !== null ||
      Object.values(observed).some((v) => v !== null)
    )
      fail("not_run_has_observations");
  } else if (
    r.status === "completed" &&
    (r.result === null ||
      e.executedAt === null ||
      e.reportSha256 === null ||
      r.evidenceRefs.length === 0)
  )
    fail("completed_evidence_missing");
  return r;
}
function resultIds(items, expected, keys) {
  if (!Array.isArray(items) || items.length > 128) fail("invalid_results");
  const seen = new Set();
  for (const item of items) {
    object(item, keys);
    if (seen.has(item.id)) fail("duplicate_result_id");
    seen.add(item.id);
    if (!expected.includes(item.id)) fail("unknown_result_id");
  }
  return new Map(items.map((v) => [v.id, v]));
}
export function scoreRecord(record, golden, manifest) {
  const r = validateRecord(record, manifest),
    base = {
      recordId: r.id,
      taskId: r.taskId,
      evidenceClass: r.evidence.class,
      executionAttested: false,
      semanticValue: "not_evaluated",
      scoreState: r.status === "not_run" ? "not_run" : "not_scored",
      resultAgreement: null,
      sourceLocatorAgreement: null,
      mechanismAgreement: null,
      observed: structuredClone(r.observed),
      limitations: [
        ...r.limitations,
        "Record identity and raw-report hashes require independent provenance review; this scorer does not attest that an execution happened.",
      ],
    };
  if (
    r.status !== "completed" ||
    !["synthetic_mechanism", "real_model"].includes(r.evidence.class)
  )
    return base;
  base.scoreState = "scored_fixed_synthetic_reference";
  if (r.evidence.class === "real_model")
    base.semanticValue = "fixed_fixture_only_requires_independent_review";
  const g = golden[r.taskId];
  if (!g) fail("golden_missing");
  if (r.taskId === "W26-S01") {
    object(r.result, ["judgments"]);
    const items = resultIds(
      r.result.judgments,
      g.judgments.map((v) => v.id),
      ["id", "label", "source"],
    );
    let correct = 0,
      locators = 0,
      falseSupported = 0;
    for (const expected of g.judgments) {
      const actual = items.get(expected.id);
      if (!actual) continue;
      if (
        ![
          "supported",
          "contradicted",
          "insufficient_evidence",
          "source_unavailable",
        ].includes(actual.label)
      )
        fail("invalid_claim_label");
      if (actual.source !== null) {
        object(actual.source, ["file", "paragraph"]);
        boundedText(actual.source.file, 160);
        integer(actual.source.paragraph);
        if (actual.source.paragraph < 1) fail("invalid_locator");
      }
      if (actual.label === expected.label) correct++;
      if (same(actual.source, expected.source)) locators++;
      if (actual.label === "supported" && expected.label !== "supported")
        falseSupported++;
    }
    return {
      ...base,
      resultAgreement: correct / g.judgments.length,
      sourceLocatorAgreement: locators / g.judgments.length,
      falseSupported,
      correct,
      total: g.judgments.length,
      missing: g.judgments.length - items.size,
    };
  }
  if (r.taskId === "W26-S02") {
    object(r.result, ["judgments"]);
    const items = resultIds(
      r.result.judgments,
      g.judgments.map((v) => v.id),
      ["id", "label", "duplicateOf"],
    );
    let correct = 0;
    for (const expected of g.judgments) {
      const actual = items.get(expected.id);
      if (!actual) continue;
      if (
        ![
          "include_candidate",
          "exclude_candidate",
          "needs_human",
          "unreadable",
          "duplicate_candidate",
        ].includes(actual.label)
      )
        fail("invalid_screening_label");
      if (actual.duplicateOf !== null) boundedText(actual.duplicateOf, 160);
      if (
        actual.label === expected.label &&
        actual.duplicateOf === expected.duplicateOf
      )
        correct++;
    }
    return {
      ...base,
      resultAgreement: correct / g.judgments.length,
      correct,
      total: g.judgments.length,
      missing: g.judgments.length - items.size,
    };
  }
  if (r.taskId === "W26-S03") {
    object(r.result, [
      "inputRows",
      "uniqueRows",
      "duplicateRows",
      "missingValueRows",
      "nonmissingRows",
      "sum",
      "mean",
      "groups",
    ]);
    const comparisons = [];
    const compareNumber = (actual, expected) => {
      if (actual === undefined) {
        comparisons.push(false);
        return;
      }
      if (typeof actual !== "number" || !Number.isFinite(actual))
        fail("invalid_numeric_result");
      comparisons.push(Math.abs(actual - expected) <= 1e-12);
    };
    for (const key of Object.keys(g).filter((k) => k !== "groups"))
      compareNumber(r.result[key], g[key]);
    const groups = r.result.groups ?? {};
    object(groups, Object.keys(g.groups));
    for (const name of Object.keys(g.groups)) {
      const actual = groups[name] ?? {};
      object(actual, ["uniqueRows", "nonmissingRows", "mean"]);
      for (const key of Object.keys(g.groups[name]))
        compareNumber(actual[key], g.groups[name][key]);
    }
    const correct = comparisons.filter(Boolean).length;
    return {
      ...base,
      resultAgreement: correct / comparisons.length,
      correct,
      total: comparisons.length,
    };
  }
  if (r.taskId === "W26-S04") {
    object(r.result, ["checks"]);
    const checks = resultIds(r.result.checks, g.checks, [
      "id",
      "observed",
      "evidenceRef",
    ]);
    let passed = 0,
      failed = 0,
      unknown = 0;
    for (const id of g.checks) {
      const actual = checks.get(id);
      if (!actual) {
        unknown++;
        continue;
      }
      if (!["pass", "fail", "unknown"].includes(actual.observed))
        fail("invalid_mechanism_observation");
      if (
        actual.observed === "pass" &&
        !r.evidenceRefs.includes(actual.evidenceRef)
      )
        fail("evidence_reference_missing");
      if (actual.observed === "pass") passed++;
      else if (actual.observed === "fail") failed++;
      else unknown++;
    }
    return {
      ...base,
      semanticValue: "not_evaluated",
      mechanismAgreement: passed / g.checks.length,
      passed,
      failed,
      unknown,
      total: g.checks.length,
    };
  }
  return base;
}
export function compareRecords(single, team, golden, manifest) {
  const a = validateRecord(single, manifest),
    b = validateRecord(team, manifest);
  if (a.id === b.id) fail("comparison_same_record_id");
  if (
    a.status !== "completed" ||
    b.status !== "completed" ||
    a.condition.mode !== "single" ||
    b.condition.mode !== "team"
  )
    fail("comparison_incomplete_or_mode_invalid");
  const common = (r) => ({
    taskId: r.taskId,
    evidenceClass: r.evidence.class,
    origin: r.evidence.origin,
    currentRun: r.evidence.currentRun,
    sourceCommit: r.evidence.sourceCommit,
    sourceTreeDigest: r.evidence.sourceTreeDigest,
    inputDigest: r.evidence.inputDigest,
    model: r.condition.model,
    toolsDigest: r.condition.toolsDigest,
    protocolId: r.condition.protocolId,
    budget: r.condition.budget,
  });
  if (!same(common(a), common(b))) fail("comparison_conditions_differ");
  const sa = scoreRecord(a, golden, manifest),
    sb = scoreRecord(b, golden, manifest);
  if (
    sa.scoreState !== "scored_fixed_synthetic_reference" ||
    sb.scoreState !== "scored_fixed_synthetic_reference"
  )
    fail("comparison_evidence_not_scorable");
  const difference = {};
  for (const key of Object.keys(a.observed))
    difference[key] =
      a.observed[key] === null || b.observed[key] === null
        ? null
        : b.observed[key] - a.observed[key];
  return {
    equalBudget: true,
    comparisonClass: a.evidence.class,
    semanticConclusion:
      a.evidence.class === "real_model"
        ? "fixed_fixture_only_no_general_superiority_claim"
        : "not_evaluated",
    single: sa,
    team: sb,
    observedDifference: difference,
    limitations: [
      "Equal authorized caps do not imply equal actual compute. Report observed consumption alongside fixed-fixture outcomes.",
      "No human efficiency estimate is derived from execution time, token use or model self-ratings.",
    ],
  };
}
