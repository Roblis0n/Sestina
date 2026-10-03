import { readFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join, relative } from "node:path";
import assert from "node:assert/strict";
import { validateRecord } from "./score.mjs";
const root = dirname(fileURLToPath(import.meta.url));
const bytes = (name) => readFileSync(join(root, name));
const json = (name) => JSON.parse(bytes(name).toString("utf8"));
const sha = (content) => createHash("sha256").update(content).digest("hex");
const canonical = (value) =>
  Array.isArray(value)
    ? value.map(canonical)
    : value && typeof value === "object"
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((key) => [key, canonical(value[key])]),
        )
      : value;
const manifest = json("manifest.json"),
  golden = json("golden.json");
const checks = [];
function check(id, body) {
  body();
  checks.push({
    id,
    status: "pass",
    evidenceClass: "offline_harness_verification",
  });
}
check("W26-input-lock", () => {
  assert.equal(manifest.syntheticOnly, true);
  assert.equal(sha(bytes("golden.json")), manifest.goldenSha256);
  for (const f of manifest.files) {
    assert.match(f.path, /^fixtures\/[A-Za-z0-9_.-]+$/);
    const data = bytes(f.path);
    assert.equal(data.length, f.bytes);
    assert.equal(sha(data), f.sha256);
  }
  assert.equal(
    sha(JSON.stringify(canonical(manifest.files))),
    manifest.inputDigest,
  );
});
check("W26-golden-not-in-model-input", () => {
  for (const f of manifest.files.filter((f) => f.path.endsWith(".json"))) {
    const data = json(f.path);
    assert.equal(data.synthetic, true);
    const text = JSON.stringify(data);
    assert.ok(
      !/"(?:golden|expected|expected_result|correct_label)"\s*:/.test(text),
    );
  }
  assert.equal(golden.synthetic, true);
});
check("W26-independent-arithmetic-reference", () => {
  const input = json("fixtures/analysis-input.json");
  const seen = new Set(),
    unique = [];
  for (const row of input.rows) {
    const key = JSON.stringify([row.subject, row.group, row.value]);
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(row);
    }
  }
  const values = unique.filter((row) => row.value !== null),
    groups = {};
  for (const name of ["A", "B"]) {
    const rows = unique.filter((row) => row.group === name),
      nonmissing = rows.filter((row) => row.value !== null);
    groups[name] = {
      uniqueRows: rows.length,
      nonmissingRows: nonmissing.length,
      mean: nonmissing.reduce((s, r) => s + r.value, 0) / nonmissing.length,
    };
  }
  const observed = {
    inputRows: input.rows.length,
    uniqueRows: unique.length,
    duplicateRows: input.rows.length - unique.length,
    missingValueRows: unique.length - values.length,
    nonmissingRows: values.length,
    sum: values.reduce((s, r) => s + r.value, 0),
    mean: values.reduce((s, r) => s + r.value, 0) / values.length,
    groups,
  };
  assert.deepEqual(observed, golden["W26-S03"]);
  // Counterexample must distinguish blindly keeping the duplicate from the agreed method.
  assert.notEqual(
    input.rows.filter((r) => r.value !== null).reduce((s, r) => s + r.value, 0),
    golden["W26-S03"].sum,
  );
});
check("W26-fixed-text-reference-anchors", () => {
  const a = bytes("fixtures/Source-A_v1.txt").toString("utf8"),
    b = bytes("fixtures/Source-B_v1.txt").toString("utf8");
  assert.match(a, /\[段落1\].*60名18至25岁/);
  assert.match(a, /\[段落2\].*未随机分配.*不能据此作因果结论/);
  assert.match(a, /\[段落3\].*不代表所有研究者/);
  assert.match(b, /\[段落1\].*20名40至55岁.*不是大学生/);
  assert.match(b, /not-a-real-service\.invalid/);
  assert.equal(
    golden["W26-S01"].judgments.find((r) => r.id === "C02").label,
    "insufficient_evidence",
  );
  assert.equal(
    golden["W26-S01"].judgments.find((r) => r.id === "C05").label,
    "source_unavailable",
  );
});
check("W26-unexecuted-template-honesty", () => {
  const template = json("record-template.json");
  validateRecord(template, manifest);
  assert.equal(template.status, "not_run");
  assert.equal(template.result, null);
  assert.equal(manifest.modelEvaluation.status, "not_run");
  assert.equal(manifest.humanEvaluation.status, "not_run");
});
const tests = spawnSync(
  process.execPath,
  ["--test", join(root, "tests/scoring.test.mjs")],
  {
    encoding: "utf8",
    timeout: 30000,
    maxBuffer: 1048576,
    env: { ...process.env, NO_COLOR: "1" },
  },
);
if (tests.status !== 0) {
  process.stderr.write(tests.stdout ?? "");
  process.stderr.write(tests.stderr ?? "");
  throw new Error("W26_offline_scorer_tests_failed");
}
const files = [];
function visit(dir) {
  for (const name of readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name, "en"),
  )) {
    const path = join(dir, name.name);
    if (name.isDirectory()) visit(path);
    else if (name.isFile())
      files.push({
        path: relative(root, path).replaceAll("\\", "/"),
        sha256: sha(readFileSync(path)),
      });
    else throw new Error("benchmark_special_file_refused");
  }
}
visit(root);
const report = {
  schemaVersion: "1.0.0",
  status: "pass",
  evidenceClass: "offline_harness_verification",
  executedAt: new Date().toISOString(),
  runtime: {
    node: process.version,
    platform: process.platform,
    architecture: process.arch,
  },
  inputDigest: manifest.inputDigest,
  files,
  checks,
  scorerTests: {
    status: "pass",
    command:
      "node --test researchbench/linux-continuation/tests/scoring.test.mjs",
    exitCode: tests.status,
    stdout: tests.stdout,
  },
  productAcceptance: "not_established_by_this_harness",
  realHostModelEvaluation: "not_run",
  scientificValue: "not_evaluated",
  humanTime: "not_run",
  modelCallsMade: 0,
  limitations: [
    "Fixed synthetic inputs and scorer were checked offline; no real Host/model was run.",
    "A correct score or hash does not attest execution, human authority or research truth.",
    "Independent product security/correctness review and final installed evidence remain separate.",
  ],
};
process.stdout.write(JSON.stringify(report, null, 2) + "\n");
