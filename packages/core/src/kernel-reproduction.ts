import {
  agentFail,
  agentId,
  agentInt,
  kernelRecord,
  kernelText,
  kernelHash,
  kernelSha,
  kernelBytesHash,
  parseReproductionContract,
  parseReproductionOrigin,
  compareReproductionTarget,
  createAnalysisExecutionManifest,
  parseResearchArtifact,
  parseAnalysisMethod,
  approvedAnalysisCode,
  ANALYSIS_LIMITS,
  type ReproductionContract,
  type ReproductionRule,
  type ReproductionOrigin,
  type AgentScope,
  type ResultsSourceRef,
} from "@sestina/research";
import type { StorageDatabase } from "@sestina/storage";
import { KernelMaterials } from "./kernel-materials.js";
import { KernelRuns } from "./kernel-runs.js";
import { KernelResults, resolveResultsSource } from "./kernel-results.js";

interface ContractRecord {
  format: "sestina-reproduction-contract";
  schemaVersion: "1.0.0";
  projectId: string;
  groupId: string | null;
  parentId: string | null;
  contract: ReproductionContract;
}
export interface ReportRecord {
  format: "sestina-reproduction-report";
  schemaVersion: "1.0.0";
  /** Absent on historical reports, whose original rendering must be preserved. */
  presentationVersion?: "welch-readable/1";
  projectId: string;
  contractId: string;
  parentId: string | null;
  runId: string | null;
  timing: "prospective" | "post_hoc";
  sourceRef: ResultsSourceRef | null;
  comparison: ReturnType<KernelReproduction["compare"]>;
  author: ReproductionAuthor;
}

function readableRule(rule: ReproductionRule): string {
  if (rule.kind === "unconfirmed") return "待确认 / Unconfirmed";
  if (rule.kind === "absolute") return `absolute ≤ ${rule.absolute}; ${rule.reason}`;
  if (rule.kind === "relative") return `relative ≤ ${rule.relative}; near zero ≤ ${rule.nearZero}; zero policy: ${rule.zeroPolicy}; ${rule.reason}`;
  if (rule.kind === "combined") return `absolute ≤ ${rule.absolute}; relative ≤ ${rule.relative}; combination: ${rule.combine}; near zero ≤ ${rule.nearZero}; zero policy: ${rule.zeroPolicy}; ${rule.reason}`;
  return `interval ${rule.lowerInclusive ? "[" : "("}${rule.lower}, ${rule.upper}${rule.upperInclusive ? "]" : ")"}; ${rule.reason}`;
}

function readableWelchReport(r: ReportRecord, c: ReproductionContract): string {
  if (c.schemaVersion !== "1.1.0") agentFail("relation_mismatch");
  const text = (v: string | number | null | undefined) => String(v ?? "未提供 / Not provided")
    .replaceAll("\\", "\\\\").replace(/([`*[\]~$<>|])/g, "\\$1")
    .replace(/(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu, "\\_").replace(/\r\n|\r|\n/g, "<br>");
  const table = (rows: readonly (readonly [string, string | number | null | undefined])[]) =>
    `| 项目 / Field | 内容 / Value |\n| --- | --- |\n${rows.map(([key,value]) => `| ${text(key)} | ${text(value)} |`).join("\n")}`;
  const method = c.workflow ? parseAnalysisMethod(c.workflow.config.method) : null;
  if (method && method.id !== "welch-two-sample") agentFail("relation_mismatch");
  const methodText = method ? `${method.id}/${method.version}; ${method.algorithm}; two-sided; confidence 0.95; comparison minus reference` : null;
  const groups = method ? `${method.comparison.comparisonGroup} − ${method.comparison.referenceGroup}` : null;
  const preparation = method ? `numeric conversion: ${method.preparation.numericConversion}; missing: ${method.missing}; duplicates: ${method.duplicates}; markers: ${Object.entries(method.preparation.missingMarkers).map(([field, markers]) => `${field}: ${markers.join(", ")}`).join("; ") || "none"}` : null;
  const dictionary = method ? `value: ${method.variables.value} (${method.preparation.dictionary.valueMeaning}); unit: ${method.preparation.dictionary.unit}; group: ${method.variables.group}; observation: ${method.preparation.dictionary.observationUnit}; sample: ${method.preparation.dictionary.sampleUnit}` : null;
  const inputRef = r.sourceRef?.input;
  const outputRef = r.sourceRef?.output;
  const commitment = c.workflow?.config.preparation as { confirmationDigest?: string; sourceDigest?: string; snapshotDigest?: string } | undefined;
  const overview = table([
    ["合同 / Contract", `${r.contractId}; ${r.comparison.contractDigest}`],
    ["报告设定 / Timing", r.timing], ["运行 / Run", r.runId],
    ["实际执行 / Execution", `${r.comparison.executionStatus}${r.comparison.executionError ? `; ${r.comparison.executionError}` : ""}`],
    ["实际结果 / Results", outputRef ? `${outputRef.name}; ${outputRef.candidateId}; SHA-256 ${outputRef.digest}` : null],
    ["任务与执行身份 / Job and execution", r.sourceRef ? `${r.sourceRef.jobAttemptId}; ${r.sourceRef.executionIdentity}; manifest ${r.sourceRef.manifestDigest}` : null],
    ["实际输入 / Input", inputRef ? `${inputRef.artifactId}@${inputRef.revisionId}; SHA-256 ${inputRef.digest}` : null],
    ["所选输入 / Selected input", c.workflow ? String(c.workflow.config.sourceKey) : null],
    ["方法 / Method", methodText], ["方法分组 / Ordered groups", groups], ["变量与单位 / Variables and units", dictionary],
    ["数据准备 / Preparation", preparation],
    ["准备承诺 / Preparation commitment", commitment ? `confirmation ${commitment.confirmationDigest}; source ${commitment.sourceDigest}; snapshot ${commitment.snapshotDigest}` : null],
    ["独立性说明 / Independence", method?.independence.rationale ?? null],
    ["代码身份 / Code identity", `${"codeDigestKind" in r.comparison ? r.comparison.codeDigestKind : "unknown"}: ${r.comparison.codeDigest ?? "not provided"}`],
    ["对照结果 / Compared", `${r.comparison.counts.compared}/${r.comparison.counts.total}; within tolerance: ${r.comparison.counts.withinTolerance}; not compared: ${r.comparison.counts.notCompared}`],
    ["数据来源声明 / Data origin", `${c.dataOrigin}; ${c.dataOriginNote}`], ["作者声明的条件 / Conditions", c.conditions],
  ]);
  const targets = r.comparison.rows.map((row) => {
    const t = c.targets.find((target) => target.id === row.targetId) ?? agentFail("relation_mismatch"), m = t.mapping;
    const paperSource = t.source ? `${t.source.ref.artifactId}@${t.source.ref.revisionId}#${t.source.ref.fragmentId}; fragment-relative UTF-16 ${t.source.start}–${t.source.end}; SHA-256 ${t.source.ref.digest}` : null;
    const direction = m?.contrast ? `${m.contrast.comparisonGroup} − ${m.contrast.referenceGroup}` : m?.group ?? null;
    const methodClaim = t.reportedMethod ? `${t.reportedMethod.id}; ${t.reportedMethod.tails}; confidence ${t.reportedMethod.confidenceLevel ?? "unknown"}` : null;
    const conversion = m?.conversion ? `scale ${m.conversion.scale}; offset ${m.conversion.offset}; ${m.conversion.reason}` : "无 / None";
    const reason = "comparisonReason" in row ? row.comparisonReason : null;
    const undefinedReason = "undefinedReason" in row ? row.undefinedReason : null;
    return `### ${text(t.id)} · ${text(t.metric)}\n\n${table([
      ["论文报告 / Reported text", t.reportedText], ["报告方式与精度 / Kind and precision", `${t.reportedValueKind ?? "unknown"}; ${t.precision ?? "unknown"}`],
      ["目标值与单位 / Target value and unit", `${t.value ?? "未提供 / Not provided"}; ${t.unit ?? "unknown"}`],
      ["论文方法 / Paper method", methodClaim], ["对应指标 / Mapped metric", m?.metric ?? null], ["方向或组 / Direction or group", direction],
      ["论文位置 / Paper location", t.manualLocator], ["原文来源 / Quotation source", paperSource], ["原文引文 / Quotation", t.source?.quote ?? null],
      ["定义 / Definition", t.definition], ["样本 / Sample", t.sample], ["口径对应依据 / Scope basis", m?.scopeBasis ?? null],
      ["实际原值与单位 / Raw result and unit", `${row.rawActual ?? "未提供 / Not provided"}; ${m?.outputUnit ?? "unknown"}`],
      ["换算值与单位 / Converted result and unit", `${row.actual ?? "未提供 / Not provided"}; ${t.unit ?? "unknown"}`],
      ["绝对差 / Absolute difference", row.absoluteDifference], ["相对差 / Relative difference", row.relativeDifference],
      ["单位换算 / Conversion", conversion], ["比较规则 / Comparison rule", readableRule(t.rule)],
      ["判断 / Judgment", row.judgment], ["未比较原因 / Reason", reason], ["不可估计原因 / Undefined reason", undefinedReason],
      ["缺少资料 / Missing", t.missing.length ? t.missing.join("; ") : "无 / None"],
      ["所需数据 / Required data", t.requiredData.length ? t.requiredData.join("; ") : "无 / None"],
      ["所需代码 / Required code", t.requiredCode.length ? t.requiredCode.join("; ") : "无 / None"],
    ])}`;
  });
  const authors = table([
    ["作者说明 / Author statement", r.author.summary], ["局限 / Limitations", r.author.limitations], ["再运行条件 / Rerun conditions", r.author.rerunConditions],
    ...r.author.explanations.map((entry): [string,string] => [`${entry.targetId} / ${entry.category}`, entry.text]),
  ]);
  return `# ${text(c.title)}\n\n${c.dataOrigin === "synthetic_demo" ? "合成工程技术演示 / Synthetic engineering demonstration. 不是原论文结果复现。" : "数值复现记录 / Numerical reproduction record."}\n\n科学解释未确立；数值符合容差不证明独立性、设计或科学结论。 / Scientific validity, independence and conclusions are not established by numerical agreement.\n\n## 报告与执行来源 / Report and execution provenance\n\n${overview}\n\n## 逐项比较 / Target comparisons\n\n${targets.join("\n\n")}\n\n## 作者说明、解释与局限 / Author statements, hypotheses and limitations\n\n作者说明与差异解释是作者陈述或待检验假设，不是已核验的执行事实。 / Author statements and explanations are not verified execution facts.\n\n${authors}\n`;
}
export interface ReproductionAuthor {
  summary: string;
  explanations: {
    targetId: string;
    category:
      | "reporting"
      | "data"
      | "implementation"
      | "environment"
      | "randomness"
      | "unknown";
    text: string;
  }[];
  limitations: string;
  rerunConditions: string;
}
function sourceExecutionCodeDigest(ref: ResultsSourceRef, observation: unknown) {
  if (observation === null || typeof observation !== "object")
    agentFail("result_unproven");
  const result = kernelRecord(observation, ["outcome", "manifest", "elapsedMs"]),
    manifest = kernelRecord(result.manifest, [
      "schemaVersion",
      "executionIdentity",
      "identity",
      "status",
      "exitCode",
      "artifacts",
      "safeLog",
      "unfinishedSteps",
    ]);
  if (
    manifest.schemaVersion !== "1.0.0" ||
    manifest.executionIdentity !== ref.executionIdentity ||
    kernelHash(manifest) !== ref.manifestDigest
  )
    agentFail("source_changed");
  const identity = kernelRecord(manifest.identity, [
    "schemaVersion",
    "projectId",
    "runId",
    "taskId",
    "agentId",
    "goalRevision",
    "inputs",
    "method",
    "codeDigest",
    "backend",
    "environment",
    "limits",
    "dataDictionary",
    "preparation",
    "inputSnapshotDigest",
    "permissions",
    "expectedArtifacts",
  ]);
  if (typeof identity.codeDigest !== "string") agentFail("result_unproven");
  kernelSha(identity.codeDigest);
  return identity.codeDigest;
}

/** A finished Run can contain an explicitly refused or failed analysis job.
 * Without a selected verified Results source, do not conflate those states. */
function executionWithoutSource(runs: KernelRuns, run: ReturnType<KernelRuns["read"]>) {
  const fallback = { status: run.status === "completed" ? "failed_or_unknown" : run.status, reason: run.lastError };
  try {
    const jobs = runs.repository.records(run.id, "attempt").filter((item) =>
      item.goalRevision === run.goalRevision && item.payload.type === "tool" &&
      (item.payload.input as { name?: string } | null)?.name === "analysis_job");
    if (jobs.length === 0) return fallback;
    if (jobs.length !== 1) return { status: "failed_or_unknown", reason: "execution_record_ambiguous" };
    const job = jobs[0] ?? agentFail("result_unproven");
    if (job.payload.state !== "settled") return { status: run.status === "uncertain" ? "uncertain" : "running", reason: run.lastError };
    if (job.actorKind !== "runtime" || job.projectId !== run.projectId || job.runId !== run.id || job.runEpoch !== run.runEpoch || job.grantRevision !== run.grantRevision) agentFail("result_unproven");
    const input = kernelRecord(job.payload.input, ["name", "arguments"]), args = kernelRecord(input.arguments, ["manifest"]),
      observation = kernelRecord(job.payload.result, ["outcome", "manifest", "elapsedMs"]);
    const decodeManifest = (raw: unknown) => {
      const value = kernelRecord(raw, ["schemaVersion", "executionIdentity", "identity", "status", "exitCode", "artifacts", "safeLog", "unfinishedSteps"]);
      const m = createAnalysisExecutionManifest({
        identity: value.identity as Parameters<typeof createAnalysisExecutionManifest>[0]["identity"],
        status: value.status as Parameters<typeof createAnalysisExecutionManifest>[0]["status"],
        exitCode: value.exitCode as number | null,
        artifacts: value.artifacts as Parameters<typeof createAnalysisExecutionManifest>[0]["artifacts"],
        safeLog: value.safeLog as string[], unfinishedSteps: value.unfinishedSteps as string[],
      });
      if (value.schemaVersion !== "1.0.0" || value.executionIdentity !== m.executionIdentity) agentFail("result_unproven");
      return m;
    };
    const prepared = decodeManifest(args.manifest), observed = decodeManifest(observation.manifest), identity = observed.identity;
    if (run.scope.workflow?.kind !== "analysis") agentFail("result_unproven");
    const workflow = run.scope.workflow, key = String(workflow.config.sourceKey).split(":"), firstInput = identity.inputs.at(0),
      inputMaterial = run.scope.materials.find((item) => item.artifactId === key[0] && item.revisionId === key[1]);
    if (prepared.status !== "prepared" || prepared.executionIdentity !== observed.executionIdentity ||
        kernelHash(prepared.identity) !== kernelHash(identity) || identity.projectId !== run.projectId || identity.runId !== run.id ||
        identity.goalRevision !== job.goalRevision || identity.taskId !== "task" || identity.agentId !== "coordinator" ||
        !inputMaterial || identity.inputs.length !== 1 || firstInput?.materialId !== inputMaterial.artifactId ||
        firstInput.revision !== inputMaterial.revisionId || firstInput.digest !== inputMaterial.contentHash ||
        kernelHash(identity.method) !== kernelHash(workflow.config.method) ||
        kernelHash(identity.dataDictionary) !== kernelHash(workflow.config.dataDictionary) ||
        kernelHash(identity.preparation ?? null) !== kernelHash(workflow.config.preparation ?? null)) agentFail("result_unproven");
    const outcome = kernelRecord(observation.outcome, ["status", "reason", "statistics", "outputText", "outputDigest", "exitCode", "backend", "environment", "artifacts", "isolationEvidence", "executionEvidence", "processedRows", "inputRows", "unprocessedRows", "safeLog"]);
    if (outcome.status !== observed.status || outcome.backend !== identity.backend || outcome.exitCode !== observed.exitCode) agentFail("result_unproven");
    if (outcome.reason !== null) kernelText(outcome.reason, 2048);
    return { status: observed.status === "completed" ? "executed_result_unselected" : observed.status, reason: outcome.reason };
  } catch {
    return { status: "failed_or_unknown", reason: "execution_record_unverifiable" };
  }
}
function parseAuthor(input: unknown): ReproductionAuthor {
  const v = kernelRecord(input, [
    "summary",
    "explanations",
    "limitations",
    "rerunConditions",
  ]);
  for (const key of ["summary", "limitations", "rerunConditions"])
    kernelText(v[key], 16384, true);
  if (!Array.isArray(v.explanations) || v.explanations.length > 128)
    agentFail("invalid_record");
  const explanations = v.explanations.map((raw) => {
    const x = kernelRecord(raw, ["targetId", "category", "text"]);
    agentId(x.targetId);
    kernelText(x.text, 8192, true);
    if (
      ![
        "reporting",
        "data",
        "implementation",
        "environment",
        "randomness",
        "unknown",
      ].includes(String(x.category))
    )
      agentFail("invalid_record");
    return {
      targetId: x.targetId,
      category:
        x.category as ReproductionAuthor["explanations"][number]["category"],
      text: x.text,
    };
  });
  return {
    summary: String(v.summary),
    explanations,
    limitations: String(v.limitations),
    rerunConditions: String(v.rerunConditions),
  };
}
export class KernelReproduction {
  readonly materials: KernelMaterials;
  readonly runs: KernelRuns;
  constructor(
    readonly db: StorageDatabase,
    readonly projectId: string,
  ) {
    this.materials = new KernelMaterials(db, projectId);
    this.runs = new KernelRuns(db, projectId);
  }
  private stored(id: string) {
    agentId(id);
    const row = this.db.get<{ request_id: string }>(
      "SELECT request_id FROM research_material_candidates WHERE project_id=? AND candidate_id=?",
      this.projectId,
      id,
    );
    if (!row?.request_id.startsWith("reproduction:"))
      agentFail("relation_mismatch");
    const candidate = this.materials.candidate(id),
      blob = candidate.material.parsed;
    const value = JSON.parse(
      this.materials.blob(blob.digest, blob.bytes).toString("utf8"),
    ) as Record<string, unknown>;
    if (value.projectId !== this.projectId || value.schemaVersion !== "1.0.0")
      agentFail("relation_mismatch");
    return { candidate, value };
  }
  private contracts() {
    return this.db
      .all<{ candidate_id: string }>(
        "SELECT candidate_id FROM research_material_candidates WHERE project_id=? AND request_id LIKE 'reproduction:contract:%' ORDER BY rowid",
        this.projectId,
      )
      .map((r) => this.contract(r.candidate_id));
  }
  contract(id: string) {
    const { candidate, value } = this.stored(id);
    const v = kernelRecord(value, [
      "format",
      "schemaVersion",
      "projectId",
      "groupId",
      "parentId",
      "contract",
    ]);
    if (v.format !== "sestina-reproduction-contract")
      agentFail("invalid_record");
    if (v.groupId !== null) agentId(v.groupId);
    if (v.parentId !== null) agentId(v.parentId);
    const contract = parseReproductionContract(v.contract);
    return {
      id,
      groupId: v.groupId ?? id,
      parentId: v.parentId,
      createdAt: candidate.createdAt,
      digest: kernelHash(contract),
      contract,
    };
  }
  private validateSources(contract: ReproductionContract, current: boolean) {
    const parents = new Set<string>();
    for (const target of contract.targets) {
      if (!target.source) continue;
      const { ref, start, end, quote } = target.source;
      const actual = this.materials.read({
        artifactId: ref.artifactId,
        revisionId: ref.revisionId,
        fragmentId: ref.fragmentId,
      });
      if (
        kernelHash(actual.sourceRef) !== kernelHash(ref) ||
        actual.text.slice(start, end) !== quote ||
        (current && actual.newerRevisionId)
      )
        agentFail("source_changed");
      parents.add(actual.material.candidateId);
    }
    if (contract.workflow) {
      const key = String(contract.workflow.config.sourceKey).split(":"),
        actual = this.materials.read({
          artifactId: key[0],
          revisionId: key[1],
        });
      if (
        !actual.fragments.some((f) => f.id === key[2]) ||
        (current && actual.newerRevisionId)
      )
        agentFail("source_changed");
      parents.add(actual.material.candidateId);
    }
    return [...parents];
  }
  private readiness(contract: ReproductionContract): {
    status: string;
    reasons: string[];
  } {
    const reasons: string[] = [];
    if (!contract.confirmed) reasons.push("contract_confirmation_required");
    if (!contract.workflow) reasons.push("data_or_analysis_missing");
    else if (contract.workflow.config.backend !== "isolated_python")
      reasons.push("isolated_python_required");
    if (contract.schemaVersion === "1.0.0" && contract.workflow && parseAnalysisMethod(contract.workflow.config.method).id === "welch-two-sample") reasons.push("welch_reproduction_unsupported");
    const execution = contract.workflow?.config.execution as
      { expectedArtifacts?: string[] } | undefined;
    if (
      execution &&
      !execution.expectedArtifacts?.some((name) =>
        ["statistics.json", "result.json"].includes(name),
      )
    )
      reasons.push("descriptive_statistics_output_required");
    if (
      !contract.targets.some(
        (target) =>
          target.kind === "numeric" && target.source && !target.missing.length,
      )
    )
      reasons.push("no_runnable_target");
    try {
      this.validateSources(contract, true);
    } catch {
      reasons.push("source_changed_or_unavailable");
    }
    return { status: reasons.length ? "waiting" : "ready", reasons };
  }
  read(input: unknown) {
    const v = kernelRecord(input, ["contractId"]);
    agentId(v.contractId);
    const record = this.contract(v.contractId),
      versions = this.contracts().filter((r) => r.groupId === record.groupId);
    const runs = this.runs
      .list()
      .filter((r) => r.scope.reproductionOrigin?.contractId === record.id)
      .map((r) => ({
        id: r.id,
        requestId: r.requestId,
        status: r.status,
        lastError: r.lastError,
        grantRevision: r.grantRevision,
      }));
    const reports = this.db
      .all<{ candidate_id: string }>(
        "SELECT candidate_id FROM research_material_candidates WHERE project_id=? AND request_id LIKE 'reproduction:report:%' ORDER BY rowid",
        this.projectId,
      )
      .map((r) => this.report(r.candidate_id))
      .filter((r) => r.value.contractId === record.id)
      .map((r) => ({
        id: r.id,
        parentId: r.value.parentId,
        runId: r.value.runId,
        timing: r.value.timing,
        createdAt: r.createdAt,
      }));
    return {
      ...record,
      latestId: versions.at(-1)?.id ?? record.id,
      versions: versions.map(({ id, createdAt }) => ({ id, createdAt })),
      readiness: this.readiness(record.contract),
      sourceChecks: record.contract.targets.map((target) => {
        if (!target.source) return { targetId: target.id, status: "unbound" };
        try {
          const { ref, start, end, quote } = target.source;
          const source = this.materials.read({
            artifactId: ref.artifactId,
            revisionId: ref.revisionId,
            fragmentId: ref.fragmentId,
          });
          return {
            targetId: target.id,
            status: source.newerRevisionId
              ? "changed"
              : kernelHash(source.sourceRef) === kernelHash(ref) &&
                  source.text.slice(start, end) === quote
                ? "current"
                : "unavailable",
          };
        } catch {
          return { targetId: target.id, status: "unavailable" };
        }
      }),
      runs,
      reports,
    };
  }
  list() {
    const latest = new Map<
      string,
      ReturnType<KernelReproduction["contract"]>
    >();
    for (const record of this.contracts()) latest.set(record.groupId, record);
    return {
      groups: [...latest.values()].map((r) => this.read({ contractId: r.id })),
    };
  }
  async save(input: unknown) {
    const v = kernelRecord(input, ["requestId", "parentId", "contract"]);
    agentId(v.requestId);
    const contract = parseReproductionContract(v.contract),
      parents = this.validateSources(contract, false);
    let parent: ReturnType<KernelReproduction["contract"]> | null = null;
    if (v.parentId !== null) {
      agentId(v.parentId);
      parent = this.contract(v.parentId);
      parents.push(parent.id);
    }
    const requestId = `reproduction:contract:${v.requestId}`,
      existing = this.materials.byRequest(requestId);
    const value: ContractRecord = {
      format: "sestina-reproduction-contract",
      schemaVersion: "1.0.0",
      projectId: this.projectId,
      groupId: parent?.groupId ?? null,
      parentId: parent?.id ?? null,
      contract,
    };
    if (existing) {
      if (kernelHash(this.stored(existing.id).value) !== kernelHash(value))
        agentFail("idempotency_conflict");
      return this.read({ contractId: existing.id });
    }
    if (
      parent &&
      this.contracts()
        .filter((r) => r.groupId === parent.groupId)
        .at(-1)?.id !== parent.id
    )
      agentFail("stale_revision");
    const candidate = await this.materials.intake({
      requestId,
      name: "reproduction-targets.json",
      mode: "text",
      text: JSON.stringify(value),
      derivedFromCandidateIds: [...new Set(parents)],
    });
    return this.read({ contractId: candidate.id });
  }
  prefill(input: unknown, historical = false) {
    const v = kernelRecord(input, ["contractId", "generation"]);
    agentId(v.contractId);
    agentInt(v.generation, 1_000_000);
    if (v.generation < 1) agentFail("invalid_record");
    const record = this.contract(v.contractId),
      c = record.contract;
    if (!historical) {
      if (
        this.contracts()
          .filter((r) => r.groupId === record.groupId)
          .at(-1)?.id !== record.id
      )
        agentFail("direction_stale");
      if (this.readiness(c).status !== "ready") agentFail("source_missing");
    }
    const workflow = c.workflow ?? agentFail("source_missing"),
      key = String(workflow.config.sourceKey).split(":"),
      actual = this.materials.read({ artifactId: key[0], revisionId: key[1] });
    const requestId = `reproduction-run:${record.id}:${v.generation}`;
    const origin: ReproductionOrigin = {
      schemaVersion: "1.0.0",
      contractId: record.id,
      contractDigest: record.digest,
      requestId,
    };
    return {
      requestId,
      reproductionOrigin: origin,
      goal: `论文结果复现 / Paper result reproduction: ${c.title}`,
      workflow,
      materials: [
        {
          artifactId: String(key[0]),
          revisionId: String(key[1]),
          contentHash: actual.material.parsed.digest,
          permissionVersion: actual.material.privacyVersion,
          fragmentIds: actual.fragments.map((f) => f.id),
          outbound: false,
        },
      ],
      resourceLimits: ANALYSIS_LIMITS,
    };
  }
  compare(input: unknown) {
    const v = kernelRecord(input, [
      "contractId",
      "runId",
      "timing",
      "sourceRef",
    ]);
    agentId(v.contractId);
    if (!["prospective", "post_hoc"].includes(String(v.timing)))
      agentFail("invalid_record");
    const record = this.contract(v.contractId),
      c = record.contract;
    this.validateSources(c, false);
    if (v.runId !== null) agentId(v.runId);
    const run = v.runId === null ? null : this.runs.read(v.runId);
    if (run) {
      if (kernelHash(run.scope.workflow) !== kernelHash(c.workflow))
        agentFail("relation_mismatch");
      if (v.timing === "prospective") {
        const o = parseReproductionOrigin(run.scope.reproductionOrigin);
        if (
          o.contractId !== record.id ||
          o.contractDigest !== record.digest ||
          o.requestId !== run.requestId
        )
          agentFail("relation_mismatch");
      }
    }
    const source =
      v.sourceRef === null
        ? null
        : resolveResultsSource(this.runs, v.sourceRef);
    if (source && source.ref.runId !== run?.id) agentFail("relation_mismatch");
    const rows = c.targets.map((target) => ({
      targetId: target.id,
      ...compareReproductionTarget(target, source),
    }));
    const manifest =
      source && run
        ? this.runs.repository.record(
            run.id,
            "attempt",
            source.ref.jobAttemptId,
          )?.payload.result
        : null;
    const compared = rows.filter((r) =>
      ["within_tolerance", "outside_tolerance"].includes(r.judgment),
    );
    const code = c.workflow
      ? approvedAnalysisCode(
          parseAnalysisMethod(c.workflow.config.method),
          c.workflow.config.execution as Parameters<
            typeof approvedAnalysisCode
          >[1],
        )
      : null;
    const candidateCodeDigest = code === null ? null : kernelBytesHash(code),
      codeDigest = source
        ? sourceExecutionCodeDigest(source.ref, manifest)
        : candidateCodeDigest;
    const execution = c.schemaVersion === "1.1.0" && run && !source ? executionWithoutSource(this.runs, run) : null;
    return {
      contractId: record.id,
      contractDigest: record.digest,
      runId: run?.id ?? null,
      timing: v.timing as "prospective" | "post_hoc",
      executionStatus: source && c.schemaVersion === "1.1.0" ? source.status : execution?.status ?? run?.status ?? "not_started",
      executionError: execution?.reason ?? run?.lastError ?? null,
      ...(c.schemaVersion === "1.1.0" ? { runStatus: run?.status ?? "not_started" } : {}),
      sourceRef: source?.ref ?? null,
      coverage: source?.coverage ?? null,
      rows,
      counts: {
        total: rows.length,
        compared: compared.length,
        withinTolerance: compared.filter(
          (r) => r.judgment === "within_tolerance",
        ).length,
        notCompared: rows.length - compared.length,
      },
      scientificValidity: "not_established" as const,
      dataOriginVerification: "user_declaration_only" as const,
      manifest: manifest ?? null,
      codeDigest,
      ...(c.schemaVersion === "1.1.0" ? { codeDigestKind: source ? "executed" as const : code === null ? "none" as const : "candidate" as const } : {}),
      compatibility:
        c.patch && code
          ? {
              ...c.patch,
              candidateCode: code,
              executedCode: source && candidateCodeDigest === codeDigest ? code : null,
              originalDigest: kernelBytesHash(c.patch.originalCode),
              codeDigest: candidateCodeDigest,
              diff: `--- original\n+++ candidate\n${c.patch.originalCode
                .split("\n")
                .map((line) => `-${line}`)
                .join("\n")}\n${code
                .split("\n")
                .map((line) => `+${line}`)
                .join("\n")}`,
              semanticEquivalence: "not_established",
            }
          : null,
    };
  }
  sources(input: unknown) {
    const v = kernelRecord(input, ["contractId", "runId", "timing"]);
    agentId(v.contractId);
    agentId(v.runId);
    this.compare({ ...v, sourceRef: null });
    return {
      sources: new KernelResults(this.db, this.projectId, this.runs)
        .sources({})
        .sources.filter((s) => s.ref.runId === v.runId),
    };
  }
  async saveReport(input: unknown) {
    const v = kernelRecord(input, [
      "requestId",
      "parentId",
      "contractId",
      "runId",
      "timing",
      "sourceRef",
      "author",
    ]);
    agentId(v.requestId);
    const comparison = this.compare({
        contractId: v.contractId,
        runId: v.runId,
        timing: v.timing,
        sourceRef: v.sourceRef,
      }),
      author = parseAuthor(v.author);
    const contract = this.contract(comparison.contractId);
    if (
      author.explanations.some(
        (e) => !contract.contract.targets.some((t) => t.id === e.targetId),
      )
    )
      agentFail("relation_mismatch");
    if (v.parentId !== null) {
      agentId(v.parentId);
      const old = this.report(v.parentId);
      if (old.value.contractId !== comparison.contractId)
        agentFail("relation_mismatch");
    }
    const value: ReportRecord = {
      format: "sestina-reproduction-report",
      schemaVersion: "1.0.0",
      ...(contract.contract.schemaVersion === "1.1.0" ? { presentationVersion: "welch-readable/1" as const } : {}),
      projectId: this.projectId,
      contractId: comparison.contractId,
      parentId: v.parentId,
      runId: comparison.runId,
      timing: comparison.timing,
      sourceRef: comparison.sourceRef,
      comparison,
      author,
    };
    const requestId = `reproduction:report:${v.requestId}`;
    const existing = this.materials.byRequest(requestId);
    if (existing) {
      const previous = this.report(existing.id).value;
      const requested = { ...value };
      // Retrying a request made before the renderer was versioned retains the
      // exact historical report and cannot silently upgrade its presentation.
      if (previous.presentationVersion === undefined) delete requested.presentationVersion;
      if (kernelHash(previous) !== kernelHash(requested)) agentFail("idempotency_conflict");
      return this.reportView({ reportId: existing.id });
    }
    const candidate = await this.materials.intake({
      requestId,
      name: "reproduction-comparison.json",
      mode: "text",
      text: JSON.stringify(value),
      derivedFromCandidateIds: [
        contract.id,
        ...(v.parentId ? [v.parentId] : []),
      ],
    });
    return this.reportView({ reportId: candidate.id });
  }
  private report(id: string) {
    const { candidate, value } = this.stored(id),
      v = kernelRecord(value, [
        "format",
        "schemaVersion",
        "presentationVersion",
        "projectId",
        "contractId",
        "parentId",
        "runId",
        "timing",
        "sourceRef",
        "comparison",
        "author",
      ]);
    if (v.format !== "sestina-reproduction-report") agentFail("invalid_record");
    if (v.presentationVersion !== undefined && v.presentationVersion !== "welch-readable/1") agentFail("unsupported_schema");
    agentId(v.contractId);
    parseAuthor(v.author);
    return {
      id,
      createdAt: candidate.createdAt,
      value: v as unknown as ReportRecord,
    };
  }
  reportView(input: unknown) {
    const v = kernelRecord(input, ["reportId"]);
    agentId(v.reportId);
    const report = this.report(v.reportId),
      contract = this.contract(report.value.contractId);
    if (report.value.presentationVersion && contract.contract.schemaVersion !== "1.1.0") agentFail("relation_mismatch");
    // Retain the original comparison snapshot; revalidation is separately visible.
    let verified = true;
    try {
      const current = this.compare({
        contractId: report.value.contractId,
        runId: report.value.runId,
        timing: report.value.timing,
        sourceRef: report.value.sourceRef,
      });
      if (kernelHash(current) !== kernelHash(report.value.comparison))
        verified = false;
    } catch {
      verified = false;
    }
    return {
      ...report,
      contract,
      verified,
      markdown: this.markdown(report.value, contract.contract),
      adoption: this.adoption(v.reportId),
    };
  }
  private markdown(r: ReportRecord, c: ReproductionContract) {
    if (r.presentationVersion === "welch-readable/1") return readableWelchReport(r, c);
    const cell = (v: string | number | null) =>
      String(v ?? "未知 / Unknown")
        .replaceAll("|", "\\|")
        .replace(/\r?\n/g, "<br>");
    const rows = r.comparison.rows.map((row) => {
      const t =
        c.targets.find((x) => x.id === row.targetId) ??
        agentFail("relation_mismatch");
      if (c.schemaVersion === "1.1.0") {
        const direction = t.mapping?.contrast
          ? `${t.mapping.contrast.comparisonGroup} − ${t.mapping.contrast.referenceGroup}`
          : t.mapping?.group ?? "待确认 / Unconfirmed";
        const reason = "comparisonReason" in row ? row.comparisonReason : null;
        const undefinedReason = "undefinedReason" in row ? row.undefinedReason : null;
        return `| ${[t.id, t.metric, t.reportedText, t.reportedValueKind ?? null, direction, row.rawActual, row.actual, row.absoluteDifference, row.relativeDifference, t.unit, t.sample, JSON.stringify(t.rule), row.judgment, reason, undefinedReason].map(cell).join(" | ")} |`;
      }
      return `| ${[t.metric, t.reportedText, row.rawActual, row.actual, row.absoluteDifference, row.relativeDifference, t.unit, t.sample, t.rule.kind === "unconfirmed" ? "待确认" : t.rule.reason, row.judgment].map(cell).join(" | ")} |`;
    });
    const table = c.schemaVersion === "1.1.0"
      ? "| 项目 ID | 目标 / Target | 报告 / Reported | 报告类型 / Value kind | 方向或组 / Direction or group | 实际原始 / Raw | 换算后 / Converted | 与报告值绝对差 / Absolute vs reported | 与报告值相对差 / Relative vs reported | 目标单位 / Unit | 口径 / Scope | 比较规则 / Rule | 判断 / Judgment | 原因 / Reason | 不可估计原因 / Undefined reason |\n| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |"
      : "| 目标 / Target | 报告 / Reported | 实际原始 / Raw | 换算后 / Converted | 绝对差 / Absolute | 相对差 / Relative | 单位 / Unit | 口径 / Scope | 规则依据 / Basis | 判断 / Judgment |\n| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |";
    return `# ${c.title}\n\n${c.dataOrigin === "synthetic_demo" ? "合成工程技术演示 / Synthetic engineering demonstration. 不是原论文结果复现。" : "数值复现记录 / Numerical reproduction record."}\n\n科学解释未确立 / Scientific validity not established. 数据来源是用户声明，系统仅核验确切本地材料和执行。\n\n合同 / Contract: ${r.contractId}\n运行 / Run: ${r.runId ?? "not_started"}\n设定时点 / Timing: ${r.timing}\n执行状态 / Execution: ${r.comparison.executionStatus}\n比较范围 / Compared: ${r.comparison.counts.compared}/${r.comparison.counts.total}; 符合 / Within tolerance: ${r.comparison.counts.withinTolerance}; 未比较 / Not compared: ${r.comparison.counts.notCompared}\n\n${table}\n${rows.join("\n")}\n\n## 作者说明 / Author statements (not verified execution facts)\n\n${r.author.summary}\n\n${r.author.explanations.map((e) => `- ${e.targetId} / ${e.category} (解释候选 / hypothesis): ${e.text}`).join("\n")}\n\n## 局限 / Limitations\n\n${r.author.limitations}\n\n## 再次运行条件 / Rerun conditions\n\n${r.author.rerunConditions}\n\n## 冻结目标与来源 / Frozen targets and sources\n\n\`\`\`json\n${JSON.stringify(c, null, 2)}\n\`\`\`\n\n## 执行与兼容补丁 / Execution and compatibility evidence\n\n\`\`\`json\n${JSON.stringify(r.comparison, null, 2)}\n\`\`\`\n`;
  }
  async prepare(input: unknown) {
    const v = kernelRecord(input, ["reportId"]);
    agentId(v.reportId);
    const report = this.reportView(v);
    if (!report.verified) agentFail("result_unproven");
    return this.materials.intake({
      requestId: `reproduction:adopt:${v.reportId}`,
      name: "论文结果复现说明.md",
      mode: "text",
      text: report.markdown,
      derivedFromCandidateIds: [v.reportId],
    });
  }
  private adoption(reportId: string) {
    const candidate = this.materials.byRequest(
      `reproduction:adopt:${reportId}`,
    );
    if (!candidate) return null;
    // Adoption is a relationship to registered artifact revisions.  Do not
    // validate every unrelated pending candidate merely to find that relation.
    const artifacts = this.db.all<{ data: string }>(
      "SELECT data FROM research_artifacts WHERE project_id=? ORDER BY created_at,artifact_id",
      this.projectId,
    ).map((row) => {
      const parsed = parseResearchArtifact(JSON.parse(row.data));
      if (!parsed.ok || parsed.value.projectId !== this.projectId) agentFail("corrupt_state");
      return parsed.value;
    });
    const artifact = artifacts.find((a) =>
        a.revisions.some(
          (r) => r.managedMaterial?.candidateId === candidate.id,
        ),
      );
    const revision = artifact?.revisions.find(
      (r) => r.managedMaterial?.candidateId === candidate.id,
    );
    if (!artifact || !revision) return null;
    return {
      artifactId: artifact.id,
      revisionId: revision.id,
      candidateId: candidate.id,
      digest: candidate.material.parsed.digest,
    };
  }
  export(input: unknown) {
    const v = kernelRecord(input, ["reportId", "includeReproduction"]);
    agentId(v.reportId);
    if (typeof v.includeReproduction !== "boolean") agentFail("invalid_record");
    const report = this.reportView({ reportId: v.reportId });
    if (!report.verified || !report.adoption) agentFail("authority_required");
    const adopted = this.materials.read({
      artifactId: report.adoption.artifactId,
      revisionId: report.adoption.revisionId,
    });
    if (adopted.text !== report.markdown) agentFail("result_unproven");
    const files = [
      { name: "论文结果复现说明.md", text: adopted.text },
      {
        name: "目标与比较清单.json",
        text: JSON.stringify(
          {
            schemaVersion: "1.0.0",
            reportId: report.id,
            adoption: report.adoption,
            contract: report.contract,
            report: report.value,
          },
          null,
          2,
        ),
      },
    ];
    if (v.includeReproduction) {
      if (!report.value.sourceRef || !report.value.runId)
        agentFail("source_missing");
      const ref = resolveResultsSource(this.runs, report.value.sourceRef).ref;
      const candidates = this.runs.repository
        .records(ref.runId, "candidate")
        .filter(
          (c) =>
            c.actorKind === "runtime" &&
            c.payload.status === "indexed" &&
            c.goalRevision === ref.goalRevision &&
            c.grantRevision === ref.grantRevision &&
            c.payload.name === "reproduction.json",
        );
      const found = candidates
        .map((c) => ({ c, text: this.runs.candidateText(ref.runId, c.id) }))
        .filter(({ text }) => {
          try {
            const body = JSON.parse(text) as {
              manifest?: { executionIdentity?: string };
            };
            return body.manifest?.executionIdentity === ref.executionIdentity;
          } catch {
            return false;
          }
        });
      if (found.length !== 1) agentFail("result_unproven");
      files.push({
        name: "reproduction.json",
        text: found[0]?.text ?? agentFail("result_unproven"),
      });
    }
    return {
      reportId: report.id,
      files: files.map((f) => ({
        ...f,
        digest: kernelBytesHash(f.text),
        bytes: Buffer.byteLength(f.text),
      })),
      excluded: [
        "完整论文 / full papers",
        "聊天与凭证 / chats and credentials",
        ...(v.includeReproduction
          ? []
          : [
              "原始输入快照与原复现包 / raw input snapshot and original reproduction package",
            ]),
      ],
      inclusion: v.includeReproduction
        ? "Explicitly selected original reproduction.json includes its exact input, code and outputs."
        : "Report and comparison manifest include selected quotations, the frozen contract and any explicit code or compatibility patch.",
    };
  }
}
export function verifyReproductionOrigin(
  db: StorageDatabase,
  projectId: string,
  requestId: string,
  goal: string,
  scope: AgentScope,
  historical = false,
) {
  if (!scope.reproductionOrigin) return;
  const o = parseReproductionOrigin(scope.reproductionOrigin),
    service = new KernelReproduction(db, projectId);
  const prepared = service.prefill(
    {
      contractId: o.contractId,
      generation: Number(requestId.split(":").at(-1)),
    },
    historical,
  );
  if (
    o.requestId !== requestId ||
    goal !== prepared.goal ||
    kernelHash(o) !== kernelHash(prepared.reproductionOrigin) ||
    kernelHash(scope.workflow) !== kernelHash(prepared.workflow) ||
    kernelHash(scope.materials) !== kernelHash(prepared.materials) ||
    scope.host ||
    scope.managedPi ||
    scope.collaboration ||
    scope.context
  )
    agentFail("relation_mismatch");
}
