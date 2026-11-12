import { useEffect, useRef, useState } from "react";
import { researchRoomApi } from "../../api/client.js";
import { decodeReview, type KernelReviewDto } from "../../api/kernel-dto.js";
import {
  decodeAgentRun,
  decodeAgentRuns,
  type AgentRunDto,
} from "../../api/agent-dto.js";
import {
  decodeMaterials,
  decodeMaterialSource,
  type MaterialListDto,
  type MaterialSourceDto,
} from "../../api/material-dto.js";
import {
  decodeResultsSources,
  resultsMetricsForMethod,
  type ResultsSourceDto,
} from "../../api/results-dto.js";
import {
  decodeReproductionList,
  decodeReproductionView,
  decodeReproductionPrefill,
  decodeReproductionComparison,
  decodeReproductionReport,
  decodeReproductionExport,
  type ReproductionContract,
  type ReproductionTarget,
  type ReproductionView,
  type ReproductionPrefill,
  type ReproductionComparison,
  type ReproductionReport,
  type ReproductionAuthor,
  type OlsReproductionSourceChoice,
  type OlsReproductionTableChoice,
  type OlsUnavailableTable,
} from "../../api/reproduction-dto.js";
import type {
  AnalysisMethodDto,
  AnalysisWelchMethodDto,
  WorkflowInputDto,
} from "../../api/workflow-dto.js";
import { Button } from "../primitives/Button.js";
import { emptyOlsReproductionDetails, OlsReproductionEditor } from "./OlsReproductionEditor.js";
import { olsComparisonMetric } from "./OlsComparisonTable.js";
import { OlsReproductionReportView } from "./OlsReproductionReportView.js";

type AnalysisWorkflowInputDto = Extract<WorkflowInputDto, { kind: "analysis" }>;
type ReproductionMethodDto = Exclude<AnalysisMethodDto, { id: "ols-hc3" }>;
type ReproductionResultMapping = NonNullable<ReproductionTarget["mapping"]>;
interface WorkflowSourceRunDto {
  status: string;
  scope: { workflow?: WorkflowInputDto };
}

const methodDefault: ReproductionMethodDto = {
  schemaVersion: "1.0.0",
  id: "descriptive-statistics",
  version: "1.0.0",
  variables: { subject: "subject", group: "group", value: "value" },
  missing: "exclude_value_keep_record",
  duplicates: "subject_group_value_keep_first",
  seed: 0,
};
export function copyExactV2AnalysisWorkflow(
  run: WorkflowSourceRunDto | undefined,
): AnalysisWorkflowInputDto | null {
  const workflow = run?.scope.workflow;
  return run?.status === "completed" && workflow?.kind === "analysis" &&
    workflow.config.method.version === "2.0.0" && workflow.config.preparation
    ? structuredClone(workflow)
    : null;
}
export function exactV2WorkflowForSave(
  workflow: WorkflowInputDto | null,
  method: AnalysisMethodDto,
): AnalysisWorkflowInputDto | null {
  if (method.id !== "welch-two-sample" && method.id !== "ols-hc3" && method.version !== "2.0.0") return null;
  if (
    workflow?.kind !== "analysis" ||
    JSON.stringify(workflow.config.method) !== JSON.stringify(method) ||
    !workflow.config.preparation
  )
    throw Error("exact_analysis_workflow_required");
  return structuredClone(workflow);
}
/** Copy a saved preparation snapshot. This is a local edit and never starts a run. */
export function copyPreparedAnalysisWorkflow(
  run: WorkflowSourceRunDto | undefined,
): AnalysisWorkflowInputDto | null {
  const workflow = run?.scope.workflow;
  return run && ["draft", "ready", "completed"].includes(run.status) &&
    workflow?.kind === "analysis" &&
    (workflow.config.method.id === "welch-two-sample" || workflow.config.method.id === "ols-hc3" || workflow.config.method.version === "2.0.0") &&
    workflow.config.preparation
    ? structuredClone(workflow) : null;
}

const welchContrastMetrics = new Set(["meanDifference", "standardError", "degreesOfFreedom", "tStatistic", "pTwoSided", "ci95Lower", "ci95Upper"]);
const welchMetrics = ["nonmissingRows", "mean", "sampleStandardDeviation", "meanDifference", "standardError", "degreesOfFreedom", "tStatistic", "pTwoSided", "ci95Lower", "ci95Upper"];
export function reproductionMetricsForWorkflow(method: AnalysisMethodDto): string[] {
  if (method.id === "ols-hc3") return [...resultsMetricsForMethod(method)];
  return method.id === "welch-two-sample" ? welchMetrics : [...resultsMetricsForMethod(method)];
}
export function newWelchReproductionMapping(metric: string, method: AnalysisWelchMethodDto): ReproductionResultMapping {
  const outputUnit = metric === "nonmissingRows" ? "records" :
    ["degreesOfFreedom", "tStatistic", "pTwoSided"].includes(metric) ? "dimensionless" : method.preparation.dictionary.unit;
  return {
    ...newReproductionMapping(metric), outputUnit,
    ...(welchContrastMetrics.has(metric) ? { contrast: { referenceGroup: "", comparisonGroup: "" } } : {}),
  };
}
export function reproductionWorkflowEditorState(
  workflow: WorkflowInputDto | null | undefined,
): {
  dataKey: string;
  method: ReproductionMethodDto;
  format: "json" | "csv";
  dictionary: { subject: string; group: string; value: string };
  code: string;
  codeKind: "python" | "notebook";
  output: string;
} {
  if (workflow?.kind !== "analysis")
    return {
      dataKey: "",
      method: structuredClone(methodDefault),
      format: "json",
      dictionary: { subject: "", group: "", value: "" },
      code: "",
      codeKind: "python",
      output: "statistics.json",
    };
  const config = workflow.config;
  if (config.method.id === "ols-hc3") return {
    dataKey: config.sourceKey.split(":").slice(0, 2).join(":"), method: structuredClone(methodDefault), format: config.format,
    dictionary: { subject: "", group: "", value: "" }, code: config.execution?.source ?? "", codeKind: config.execution?.kind ?? "python", output: config.execution?.expectedArtifacts[0] ?? "statistics.json",
  };
  return {
    dataKey: config.sourceKey.split(":").slice(0, 2).join(":"),
    method: config.method,
    format: config.format,
    dictionary: {
      subject: config.method.variables.subject
        ? config.dataDictionary[config.method.variables.subject] ?? ""
        : "",
      group: config.method.variables.group
        ? config.dataDictionary[config.method.variables.group] ?? ""
        : "",
      value: config.dataDictionary[config.method.variables.value] ?? "",
    },
    code: config.execution?.source ?? "",
    codeKind: config.execution?.kind ?? "python",
    output: config.execution?.expectedArtifacts[0] ?? "statistics.json",
  };
}

export function reproductionMappingWithGroup(
  mapping: ReproductionResultMapping,
  group: string | null,
): ReproductionResultMapping {
  const next = { ...mapping, group };
  delete next.groupKind;
  return next;
}

export function newReproductionMapping(
  metric: string,
): ReproductionResultMapping {
  return {
    metric,
    group: null,
    outputUnit: null,
    scopeBasis: null,
    conversion: null,
  };
}

export function reproductionMappingWithMissingGroup(
  mapping: ReproductionResultMapping,
  enabled: boolean,
): ReproductionResultMapping {
  const next = { ...mapping, group: null };
  if (enabled) next.groupKind = "missing";
  else delete next.groupKind;
  return next;
}

export function pendingSavedReproductionMetric(
  metrics: string[],
  mapping: ReproductionResultMapping | null,
): string | null {
  return mapping && !metrics.includes(mapping.metric) ? mapping.metric : null;
}
const emptyTarget = (): ReproductionTarget => ({
  id: `target-${crypto.randomUUID()}`,
  kind: "numeric",
  source: null,
  manualLocator: null,
  metric: "",
  definition: null,
  sample: null,
  reportedText: "",
  value: null,
  unit: null,
  precision: null,
  requiredData: [],
  requiredCode: [],
  missing: [],
  mapping: null,
  rule: { kind: "unconfirmed" },
});
const targetWithReportedConditions = (target: ReproductionTarget): ReproductionTarget => ({
  ...target,
  reportedMethod: target.reportedMethod ?? { id: "unknown", tails: "unknown", confidenceLevel: null },
  reportedValueKind: target.reportedValueKind ?? "unknown",
});
const olsTarget = (target: ReproductionTarget): ReproductionTarget => {
  const { reportedMethod: _reportedMethod, ...rest } = target;
  void _reportedMethod;
  return { ...rest, mapping: null, olsMapping: null, reportedValueKind: target.reportedValueKind ?? "unknown" };
};
const emptyContract = (): ReproductionContract => ({
  schemaVersion: "1.0.0",
  title: "",
  dataOrigin: "unknown",
  dataOriginNote: "",
  targets: [emptyTarget()],
  workflow: null,
  patch: null,
  conditions: "",
  confirmed: false,
});
const emptyAuthor = (): ReproductionAuthor => ({
  summary: "",
  explanations: [],
  limitations: "",
  rerunConditions: "",
});
const lines = (text: string) =>
  text
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
const optional = (text: string) => (text.trim() ? text : null);
const digest = async (text: string) =>
  Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)),
    ),
  )
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
const judgments: Record<string, [string, string]> = {
  within_tolerance: ["符合已声明标准", "Within declared tolerance"],
  outside_tolerance: ["超出容差", "Outside tolerance"],
  rule_unconfirmed: ["标准待确认", "Rule unconfirmed"],
  mapping_uncertain: ["待确认映射", "Mapping uncertain"],
  unit_uncertain: ["单位不可比", "Units uncertain"],
  scope_uncertain: ["定义或口径待确认", "Definition or scope uncertain"],
  missing_material: ["缺资料", "Missing material"],
  missing_result: ["缺少实际数值", "Missing actual value"],
  not_estimable: ["不可估计", "Not estimable"],
  unsupported: ["本次数值比较不支持", "Unsupported numerical comparison"],
  partial: ["部分覆盖，未判定符合", "Partial coverage, no pass judgment"],
  failed_or_unknown: [
    "未执行、失败或结果未知",
    "Not executed, failed or unknown",
  ],
};

export function ReproductionPanel({
  projectId,
  en,
  readOnly,
  onReview,
  onNavigate,
}: {
  projectId: string;
  en: boolean;
  readOnly: boolean;
  onReview: (review: KernelReviewDto) => void;
  onNavigate: (href: string) => void;
}) {
  const say = (zh: string, english: string) => (en ? english : zh);
  const [groups, setGroups] = useState<ReproductionView[]>([]),
    [view, setView] = useState<ReproductionView>();
  const [contract, setContract] = useState<ReproductionContract>(emptyContract),
    [targetIndex, setTargetIndex] = useState(0);
  const [materials, setMaterials] = useState<MaterialListDto>({
    artifacts: [],
    candidates: [],
  });
  const [paperKey, setPaperKey] = useState(""),
    [paper, setPaper] = useState<MaterialSourceDto>();
  const [dataKey, setDataKey] = useState(""),
    [method, setMethod] = useState<ReproductionMethodDto>(methodDefault),
    [format, setFormat] = useState<"json" | "csv">("json");
  const [dictionary, setDictionary] = useState({
      subject: "",
      group: "",
      value: "",
    }),
    [code, setCode] = useState(""),
    [codeKind, setCodeKind] = useState<"python" | "notebook">("python"),
    [output, setOutput] = useState("statistics.json");
  const [prefill, setPrefill] = useState<ReproductionPrefill>(),
    [runId, setRunId] = useState(""),
    [allRuns, setAllRuns] = useState<AgentRunDto[]>([]),
    [timing, setTiming] = useState<"prospective" | "post_hoc">("prospective");
  const [workflowSourceRunId, setWorkflowSourceRunId] = useState<string | null>(null);
  const [preparedRunId, setPreparedRunId] = useState("");
  const [sources, setSources] = useState<ResultsSourceDto[]>([]),
    [sourceId, setSourceId] = useState("");
  const [olsSources, setOlsSources] = useState<OlsReproductionSourceChoice[]>([]),
    [olsTables, setOlsTables] = useState<OlsReproductionTableChoice[]>([]),
    [olsUnavailableTables, setOlsUnavailableTables] = useState<OlsUnavailableTable[]>([]);
  const [comparison, setComparison] = useState<ReproductionComparison>(),
    [author, setAuthor] = useState<ReproductionAuthor>(emptyAuthor),
    [report, setReport] = useState<ReproductionReport>();
  const [includeReproduction, setIncludeReproduction] = useState(false),
    [exported, setExported] =
      useState<ReturnType<typeof decodeReproductionExport>>();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [dirty, setDirty] = useState(false);
  const target =
    contract.targets[targetIndex] ?? contract.targets[0] ?? emptyTarget();
  const metricSource = sources.find((source) => source.sourceId === sourceId);
  const mappingMethod = metricSource?.method ?? (contract.workflow?.kind === "analysis" ? contract.workflow.config.method : null);
  const reproductionMetrics = mappingMethod ? reproductionMetricsForWorkflow(mappingMethod) : [];
  const pendingSavedMetric = pendingSavedReproductionMetric(
    reproductionMetrics,
    target.mapping,
  );
  const metricSourceHasMissingGroup =
    metricSource?.method.version === "2.0.0" &&
    metricSource.method.variables.group !== null &&
    metricSource.statistics.groups?.some((group) => group.group === null);
  const selectedPostHocRun = allRuns.find((run) => run.id === runId);
  const selectedPostHocWorkflow = selectedPostHocRun?.status === "completed" ? copyPreparedAnalysisWorkflow(selectedPostHocRun) : null;
  const frozenV2Workflow =
    contract.workflow?.kind === "analysis" &&
    (contract.workflow.config.method.id === "welch-two-sample" || contract.workflow.config.method.id === "ols-hc3" || contract.workflow.config.method.version === "2.0.0")
      ? contract.workflow
      : null;
  const requests = useRef(new Map<string, { key: string; id: string }>()),
    validUntil = useRef(new Map<string, string>()),
    alive = useRef(true);
  const request = (kind: string, value: unknown) => {
    const key = JSON.stringify(value),
      old = requests.current.get(kind);
    if (old?.key === key) return old.id;
    const id = crypto.randomUUID();
    requests.current.set(kind, { key, id });
    return id;
  };
  const perform = (work: () => Promise<void>) => {
    setBusy(true);
    setError("");
    void work()
      .catch((e: unknown) => {
        if (alive.current) setError(e instanceof Error ? e.message : String(e));
      })
      .finally(() => {
        if (alive.current) setBusy(false);
      });
  };
  const refresh = async () => {
    const [g, m, runs] = await Promise.all([
      researchRoomApi.kernel(
        projectId,
        "reproduction_list",
        {},
        decodeReproductionList,
      ),
      researchRoomApi.kernel(projectId, "materials", {}, decodeMaterials),
      researchRoomApi.kernel(projectId, "agent_list", {}, decodeAgentRuns),
    ]);
    if (alive.current) {
      setGroups(g.groups);
      setOlsSources(g.olsSources);
      setOlsTables(g.olsTables);
      setOlsUnavailableTables(g.olsUnavailableTables);
      setMaterials(m);
      setAllRuns(runs);
    }
    return g.groups;
  };
  const load = (v: ReproductionView) => {
    setView(v);
    setContract(structuredClone(v.contract));
    setTargetIndex(0);
    setDirty(false);
    setPrefill(undefined);
    setReport(undefined);
    setComparison(undefined);
    setSources([]);
    setSourceId("");
    setRunId(v.contract.ols?.selection.kind === "result" ? v.contract.ols.selection.sourceRef.runId : v.runs.at(-1)?.id ?? "");
    setTiming(v.contract.ols?.selection.kind === "result" ? "post_hoc" : "prospective");
    setAuthor(emptyAuthor());
    setExported(undefined);
    setWorkflowSourceRunId(null);
    setPreparedRunId("");
    const editor = reproductionWorkflowEditorState(v.contract.workflow);
    setDataKey(editor.dataKey);
    setMethod(editor.method);
    setFormat(editor.format);
    setDictionary(editor.dictionary);
    setCode(editor.code);
    setCodeKind(editor.codeKind);
    setOutput(editor.output);
  };
  useEffect(() => {
    alive.current = true;
    perform(async () => {
      const g = await refresh();
      if (alive.current && g[0]) load(g[0]);
    });
    return () => {
      alive.current = false;
    };
  }, [projectId]);
  const change = (patch: Partial<ReproductionContract>) => {
    setContract((c) => ({ ...c, ...patch, confirmed: false }));
    setDirty(true);
    setPrefill(undefined);
  };
  const adoptPreparedWorkflow = (selectedRun: WorkflowSourceRunDto & { id: string }) => {
    const workflow = copyPreparedAnalysisWorkflow(selectedRun);
    if (!workflow) throw Error("prepared_analysis_workflow_required");
    if (workflow.config.method.id === "ols-hc3" && selectedRun.status !== "draft") throw Error("unexecuted_ols_settings_required");
    const editor = reproductionWorkflowEditorState(workflow);
    change({ workflow, ...(workflow.config.method.id === "ols-hc3" ? {
      schemaVersion: "ols-reproduction/1.0.0" as const,
      ols: { ...(contract.ols ?? emptyOlsReproductionDetails()), selection: { kind: "prospective" as const } },
      targets: contract.schemaVersion === "ols-reproduction/1.0.0" ? contract.targets : contract.targets.map(olsTarget),
    } : workflow.config.method.id === "welch-two-sample" ? {
      schemaVersion: "1.1.0" as const,
      targets: contract.targets.map(targetWithReportedConditions),
    } : {}) });
    setWorkflowSourceRunId(selectedRun.id);
    if (workflow.config.method.id === "ols-hc3") { setTiming("prospective"); setRunId(""); }
    setMethod(editor.method);
    setDataKey(editor.dataKey);
    setFormat(editor.format);
    setDictionary(editor.dictionary);
    setCode(editor.code);
    setCodeKind(editor.codeKind);
    setOutput(editor.output);
    setSources([]);
    setSourceId("");
    setComparison(undefined);
    setReport(undefined);
    setPrefill(undefined);
    setExported(undefined);
  };
  const adoptSelectedRunWorkflow = () => {
    if (timing !== "post_hoc" || !selectedPostHocRun || !selectedPostHocWorkflow)
      throw Error("completed_analysis_run_required");
    adoptPreparedWorkflow(selectedPostHocRun);
  };
  const sourceStatus = !dirty
    ? view?.sourceChecks.find((s) => s.targetId === target.id)?.status
    : undefined;
  const reportDirty =
    !!report && JSON.stringify(author) !== JSON.stringify(report.value.author);
  const comparedContract =
    report?.contract.contract ?? view?.contract ?? contract;
  const changeTarget = (patch: Partial<ReproductionTarget>) => {
    change({
      targets: contract.targets.map((t, i) =>
        i === targetIndex ? { ...t, ...patch } : t,
      ),
    });
  };
  const executionChange = (work: () => void) => {
    work();
    change({});
  };
  const options = materials.artifacts.flatMap((a) =>
    a.revisions
      .filter((r) => r.managedMaterial)
      .map((r) => ({
        key: `${a.id}:${r.id}`,
        label: `${a.title} · ${r.id}${r.id === a.activeRevisionId ? say(" · 当前", " · current") : ""}`,
      })),
  );
  const selectPaper = async (key: string) => {
    setPaperKey(key);
    const [artifactId, revisionId] = key.split(":");
    if (!key) {
      setPaper(undefined);
      return;
    }
    setPaper(
      await researchRoomApi.kernel(
        projectId,
        "material_source",
        { input: { artifactId, revisionId } },
        decodeMaterialSource,
      ),
    );
  };
  const bindFragment = async (fragmentId: string) => {
    const [artifactId, revisionId] = paperKey.split(":");
    const s = await researchRoomApi.kernel(
      projectId,
      "material_source",
      { input: { artifactId, revisionId, fragmentId } },
      decodeMaterialSource,
    );
    if (!s.sourceRef) throw Error("source_unavailable");
    changeTarget({
      source: { ref: s.sourceRef, start: 0, end: s.text.length, quote: s.text },
    });
  };
  const save = async () => {
    let workflow: WorkflowInputDto | null = null;
    if (contract.schemaVersion === "ols-reproduction/1.0.0") {
      if (contract.workflow?.kind !== "analysis" || contract.workflow.config.method.id !== "ols-hc3" || !contract.workflow.config.preparation) throw Error("prepared_ols_workflow_required");
      workflow = structuredClone(contract.workflow);
    } else if (method.id === "welch-two-sample" || method.version === "2.0.0") {
      workflow = exactV2WorkflowForSave(contract.workflow, method);
    } else if (dataKey) {
      const [artifactId, revisionId] = dataKey.split(":"),
        data = await researchRoomApi.kernel(
          projectId,
          "material_source",
          { input: { artifactId, revisionId } },
          decodeMaterialSource,
        );
      if (!data.fragments[0]) throw Error("data_unparsed");
      const previousAnalysis = contract.workflow?.kind === "analysis" ? contract.workflow : null;
      workflow = {
        schemaVersion: "1.0.0",
        kind: "analysis",
        revision: 1,
        config: {
          sourceKey: `${dataKey}:${data.fragments[0].id}`,
          format,
          backend: "isolated_python",
          method,
          dataDictionary: {
            ...(previousAnalysis?.config.dataDictionary ?? {}),
            ...Object.fromEntries(
              Object.entries(dictionary).flatMap(([k, value]) => {
                const field = method.variables[k as keyof typeof dictionary];
                return field ? [[field, value]] : [];
              }),
            ),
          },
          ...(code.trim()
            ? {
                execution: {
                  kind: codeKind,
                  source: code,
                  digest: await digest(code),
                  expectedArtifacts: [output],
                },
              }
            : {}),
        },
      };
    }
    const body = {
      parentId: view?.id ?? null,
      contract: { ...contract, workflow },
    };
    const saved = await researchRoomApi.kernel(
      projectId,
      "reproduction_save",
      { input: { ...body, requestId: request("contract", body) } },
      decodeReproductionView,
    );
    load(saved);
    await refresh();
  };
  const prepare = async (again: boolean) => {
    if (!view || dirty) throw Error("save_contract_first");
    const current = await researchRoomApi.kernel(
      projectId,
      "reproduction_read",
      { input: { contractId: view.id } },
      decodeReproductionView,
    );
    setView(current);
    const max = Math.max(
      0,
      ...current.runs.map((r) => Number(r.requestId.split(":").at(-1))),
    );
    setPrefill(
      await researchRoomApi.kernel(
        projectId,
        "reproduction_prefill",
        {
          input: {
            contractId: view.id,
            generation: again ? max + 1 : Math.max(1, max),
          },
        },
        decodeReproductionPrefill,
      ),
    );
  };
  const createRun = async () => {
    if (!prefill) return;
    const old = view?.runs.find((r) => r.requestId === prefill.requestId);
    if (old) {
      onNavigate(`/project/tasks?run=${encodeURIComponent(old.id)}`);
      return;
    }
    const expiry =
      validUntil.current.get(prefill.requestId) ??
      new Date(Date.now() + 7200000).toISOString();
    validUntil.current.set(prefill.requestId, expiry);
    const run = await researchRoomApi.kernel(
      projectId,
      "agent_create",
      {
        input: {
          requestId: prefill.requestId,
          goal: prefill.goal,
          workflow: prefill.workflow,
          materials: prefill.materials,
          reproductionOrigin: prefill.reproductionOrigin,
          budget: {
            requests: 1,
            tools: 60,
            outputTokens: 1024,
            candidateBytes: 4194304,
            concurrency: 1,
          },
          validUntil: expiry,
        },
      },
      decodeAgentRun,
    );
    onNavigate(`/project/tasks?run=${encodeURIComponent(run.id)}`);
  };
  const readSources = async () => {
    if (!view) return;
    setSources([]);
    setSourceId("");
    setComparison(undefined);
    setReport(undefined);
    if (!runId) return;
    const result = await researchRoomApi.kernel(
      projectId,
      "reproduction_sources",
      { input: { contractId: view.id, runId, timing } },
      decodeResultsSources,
    );
    setSources(result.sources);
    if (result.sources.length === 1 && result.sources[0])
      setSourceId(result.sources[0].sourceId);
  };
  const compare = async () => {
    if (!view || dirty) throw Error("save_contract_first");
    const c = await researchRoomApi.kernel(
      projectId,
      "reproduction_compare",
      {
        input: {
          contractId: view.id,
          runId: runId || null,
          timing,
          sourceRef: contract.ols?.selection.kind === "result" ? contract.ols.selection.sourceRef : sources.find((s) => s.sourceId === sourceId)?.ref ?? null,
        },
      },
      decodeReproductionComparison,
    );
    setComparison(c);
    setReport(undefined);
  };
  const saveReport = async () => {
    if (!comparison) return;
    const body = {
      parentId: report?.id ?? null,
      contractId: comparison.contractId,
      runId: comparison.runId,
      timing: comparison.timing,
      sourceRef: comparison.sourceRef,
      author,
    };
    const r = await researchRoomApi.kernel(
      projectId,
      "reproduction_save_report",
      { input: { ...body, requestId: request("report", body) } },
      decodeReproductionReport,
    );
    setReport(r);
    setExported(undefined);
    const updated = await researchRoomApi.kernel(
      projectId,
      "reproduction_read",
      { input: { contractId: r.value.contractId } },
      decodeReproductionView,
    );
    setView(updated);
    await refresh();
  };
  const readReport = async (id: string) => {
    const r = await researchRoomApi.kernel(
      projectId,
      "reproduction_report",
      { input: { reportId: id } },
      decodeReproductionReport,
    );
    setReport(r);
    setComparison(r.value.comparison);
    setAuthor(r.value.author);
    setExported(undefined);
    setRunId(r.value.runId ?? "");
    setTiming(r.value.timing);
  };
  const exportFiles = async () => {
    if (!report) return;
    setExported(
      await researchRoomApi.kernel(
        projectId,
        "reproduction_export",
        { input: { reportId: report.id, includeReproduction } },
        decodeReproductionExport,
      ),
    );
  };
  const download = (name: string, text: string) => {
    const url = URL.createObjectURL(
        new Blob([text], { type: "application/octet-stream" }),
      ),
      a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => {
      URL.revokeObjectURL(url);
    }, 1000);
  };
  const textInput = (
    label: string,
    value: string | null,
    onChange: (text: string) => void,
    multiline = false,
  ) => (
    <label>
      {label}
      {multiline ? (
        <textarea
          aria-label={label}
          value={value ?? ""}
          onChange={(e) => {
            onChange(e.target.value);
          }}
          rows={3}
        />
      ) : (
        <input
          aria-label={label}
          value={value ?? ""}
          onChange={(e) => {
            onChange(e.target.value);
          }}
        />
      )}
    </label>
  );
  const numberInput = (
    label: string,
    value: number | null,
    onChange: (n: number | null) => void,
  ) => (
    <label>
      {label}
      <input
        aria-label={label}
        type="number"
        step="any"
        value={value ?? ""}
        onChange={(e) => {
          onChange(e.target.value === "" ? null : Number(e.target.value));
        }}
      />
    </label>
  );
  const rule = target.rule;
  const ruleText = (id: string) => {
    const r = comparedContract.targets.find((t) => t.id === id)?.rule;
    if (!r || r.kind === "unconfirmed")
      return say("标准待确认", "Rule unconfirmed");
    const criterion =
      r.kind === "absolute"
        ? `${say("绝对差 ≤", "Absolute difference ≤")} ${r.absolute}`
        : r.kind === "relative"
          ? `${say("相对差 ≤", "Relative difference ≤")} ${r.relative}`
          : r.kind === "interval"
            ? `${r.lowerInclusive ? "[" : "("}${r.lower}, ${r.upper}${r.upperInclusive ? "]" : ")"}`
            : `${say("绝对差 ≤", "Absolute difference ≤")} ${r.absolute} ${r.combine === "all" ? say("且", "AND") : say("或", "OR")} ${say("相对差 ≤", "Relative difference ≤")} ${r.relative}`;
    const zero =
      "nearZero" in r
        ? `\n${say("目标绝对值 ≤", "When |target| ≤")} ${r.nearZero}: ${r.zeroPolicy === "absolute" ? say("仅按绝对差判断", "use absolute difference only") : say("不作符合判断", "no pass judgment")}`
        : "";
    return `${criterion}${zero}\n${r.reason}`;
  };
  const updateRule = (patch: Record<string, unknown>) => {
    changeTarget({ rule: { ...rule, ...patch } });
  };
  const judgment = (code: string) => judgments[code]?.[en ? 1 : 0] ?? code;
  const comparisonReason = (code: string) => ({
    contrast_direction_or_groups_unconfirmed: say("对比方向或组别不一致，待确认", "Contrast direction or groups do not match; confirmation required"),
    group_unconfirmed: say("具体组别待确认", "Specific group not confirmed"),
    selected_group_not_observed: say("结果中未找到所选组", "Selected group is absent from the result"),
    reported_method_mismatch_or_unknown: say("论文方法不同或未知", "Paper method differs or is unknown"),
    reported_test_tail_mismatch_or_unknown: say("论文检验方向不同或未知", "Paper test tails differ or are unknown"),
    reported_confidence_mismatch_or_unknown: say("论文置信水平不同或未知", "Paper confidence level differs or is unknown"),
    sample_or_definition_unconfirmed: say("样本或指标定义待确认", "Sample or metric definition is unconfirmed"),
    reported_precision_or_threshold_unconfirmed: say("报告精度或阈值待确认", "Reported precision or threshold is unconfirmed"),
    threshold_interval_mismatch: say("阈值与区间规则不一致", "Threshold and interval rule differ"),
    output_or_target_unit_unconfirmed: say("目标或结果单位待确认", "Target or output unit is unconfirmed"),
    unsupported_unit_conversion: say("不支持此单位换算", "This unit conversion is unsupported"),
    target_material_missing: say("缺少目标来源或所需资料", "Target source or required material is missing"),
    verified_result_unavailable: say("没有可核验的实际结果", "No verified actual result is available"),
    result_not_available: say("实际数值缺失或不可估计", "Actual value is missing or not estimable"),
    insufficient_sample: say("有效样本不足", "Insufficient valid sample"),
    both_zero_variance: say("两组样本方差均为零", "Both sample variances are zero"),
    numerical_failure: say("数值无法可靠估计", "Numerical estimation failed"),
    available: say("数值可用", "Value available"),
    not_in_model: say("未纳入该变量", "Term not included in this model"),
    not_estimable: say("不可估计", "Not estimable"),
    probability_underflow: say("概率下溢；保留对数概率", "Probability underflow; logarithm retained"),
    representation_unavailable: say("数值表示不可用", "Numeric representation unavailable"),
    missing_result: say("实际数值缺失", "Actual value missing"),
    not_executed: say("尚未执行", "Not executed"),
    failed: say("执行失败", "Execution failed"),
    cancelled: say("执行已取消", "Execution cancelled"),
    execution_unknown: say("执行状态未知", "Execution status unknown"),
    running: say("正在执行", "Running"),
  } as Record<string, string>)[code] ?? code;
  return (
    <section
      className="kernel-panel reproduction-panel"
      aria-label={say("论文结果复现", "Paper result reproduction")}
      aria-busy={busy}
    >
      <h1>{say("论文结果复现", "Paper result reproduction")}</h1>
      <p>
        {say(
          "明确目标来源、事前标准和确切输入，再批准本地分析。执行完成、数值符合与科学解释分别记录。",
          "Record the target source, criteria and exact inputs before approving local analysis. Execution, numerical agreement and scientific interpretation are separate.",
        )}
      </p>
      {error && <p role="alert">{error}</p>}
      <div className="kernel-actions">
        <Button
          disabled={busy}
          onClick={() => {
            perform(async () => {
              const g = await refresh();
              if (view && !dirty) {
                const current = g.find((x) => x.groupId === view.groupId);
                if (current) load(current);
              }
            });
          }}
        >
          {say("刷新实际记录", "Refresh records")}
        </Button>
        <Button
          disabled={readOnly || busy}
          onClick={() => {
            setView(undefined);
            setContract(emptyContract());
            setDataKey("");
            setCode("");
            setTargetIndex(0);
            setDirty(true);
            setComparison(undefined);
            setReport(undefined);
            setPrefill(undefined);
          }}
        >
          {say("新建目标组", "New target group")}
        </Button>
        <Button disabled={readOnly || busy} onClick={() => {
          setView(undefined); setContract({ ...emptyContract(), schemaVersion: "ols-reproduction/1.0.0", ols: emptyOlsReproductionDetails(), targets: [olsTarget(emptyTarget())] });
          setDataKey(""); setCode(""); setTargetIndex(0); setDirty(true); setComparison(undefined); setReport(undefined); setPrefill(undefined); setTiming("prospective"); setRunId("");
        }}>{say("新建 OLS 复现合同", "New OLS reproduction contract")}</Button>
      </div>
      <label>
        {say("目标组", "Target group")}
        <select
          aria-label={say("目标组", "Target group")}
          value={view?.groupId ?? ""}
          onChange={(e) => {
            const v = groups.find((g) => g.groupId === e.target.value);
            if (v) load(v);
          }}
        >
          <option value="">{say("新目标组", "New group")}</option>
          {groups.map((g) => (
            <option key={g.id} value={g.groupId}>
              {g.contract.title}
            </option>
          ))}
        </select>
      </label>
      {view && (
        <>
          <label>
            {say("合同版本", "Contract version")}
            <select
              aria-label={say("合同版本", "Contract version")}
              value={view.id}
              onChange={(e) => {
                const id = e.target.value;
                perform(async () => {
                  load(
                    await researchRoomApi.kernel(
                      projectId,
                      "reproduction_read",
                      { input: { contractId: id } },
                      decodeReproductionView,
                    ),
                  );
                });
              }}
            >
              {view.versions.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.createdAt} · {v.id}
                </option>
              ))}
            </select>
          </label>
          <p>
            {view.readiness.status} · {view.readiness.reasons.join(" / ")}
          </p>
          <p>
            {say("确切合同", "Exact contract")}: {view.id} · {view.digest}
          </p>
          {view.latestId !== view.id && (
            <p role="status">
              {say(
                "历史版本；不能作为新的事前任务启动。",
                "Historical version; unavailable for a new prospective run.",
              )}
            </p>
          )}
        </>
      )}
      <fieldset disabled={readOnly || busy}>
        <legend>{say("目标来源与输入", "Targets, sources and inputs")}</legend>
        {textInput(
          say("目标组名称", "Group title"),
          contract.title,
          (title) => {
            change({ title });
          },
        )}
        <label>
          {say("数据来源声明", "Data origin declaration")}
          <select
            aria-label={say("数据来源声明", "Data origin declaration")}
            value={contract.dataOrigin}
            onChange={(e) => {
              change({
                dataOrigin: e.target
                  .value as ReproductionContract["dataOrigin"],
              });
            }}
          >
            {[
              ["unknown", "未知", "Unknown"],
              [
                "original_declared",
                "原始数据（用户声明）",
                "Original (user declaration)",
              ],
              [
                "reconstructed_declared",
                "重建数据（用户声明）",
                "Reconstructed (user declaration)",
              ],
              [
                "synthetic_demo",
                "合成技术演示",
                "Synthetic technical demonstration",
              ],
            ].map(([id, zh, english]) => (
              <option key={id} value={id}>
                {en ? english : zh}
              </option>
            ))}
          </select>
        </label>
        {textInput(
          say("来源声明依据", "Data origin basis"),
          contract.dataOriginNote,
          (dataOriginNote) => {
            change({ dataOriginNote });
          },
          true,
        )}
        <p>
          {say(
            "系统核验本地版本、摘要和执行，不证明它就是论文原始数据。显示小数位不等于原始精度。",
            "The system verifies local versions, digests and execution, not that data are the paper's original data. Displayed decimals do not establish original precision.",
          )}
        </p>
        {contract.schemaVersion === "ols-reproduction/1.0.0" && contract.ols && <OlsReproductionEditor
          en={en} value={contract.ols} workflow={contract.workflow} targetSource={target.source} sources={olsSources} tables={olsTables} unavailableTables={olsUnavailableTables}
          onChange={ols => { change({ ols }); }}
          onSelect={selected => {
            if (!contract.ols) return;
            change({ workflow: selected.workflow, ols: { ...contract.ols, selection: selected.selection } });
            setTiming("post_hoc"); setRunId(selected.selection.sourceRef.runId); setWorkflowSourceRunId(null); setSources([]); setSourceId(""); setComparison(undefined); setReport(undefined); setPrefill(undefined); setExported(undefined);
          }}
        />}
        <label>
          {say("编辑目标项", "Edit target")}
          <select
            aria-label={say("编辑目标项", "Edit target")}
            value={targetIndex}
            onChange={(e) => {
              setTargetIndex(Number(e.target.value));
            }}
          >
            {contract.targets.map((t, i) => (
              <option key={t.id} value={i}>
                {i + 1}. {t.metric || say("未命名", "Unnamed")}
              </option>
            ))}
          </select>
        </label>
        <div className="kernel-actions">
          <Button
            onClick={() => {
              change({ targets: [...contract.targets, contract.schemaVersion === "ols-reproduction/1.0.0" ? olsTarget(emptyTarget()) : contract.schemaVersion === "1.1.0" ? targetWithReportedConditions(emptyTarget()) : emptyTarget()] });
              setTargetIndex(contract.targets.length);
            }}
          >
            {say("添加目标项", "Add target")}
          </Button>
          <Button
            onClick={() => {
              change({
                targets: [
                  ...contract.targets,
                  {
                    ...structuredClone(target),
                    id: `target-${crypto.randomUUID()}`,
                  },
                ],
              });
              setTargetIndex(contract.targets.length);
            }}
          >
            {say("复制为另一目标", "Duplicate target")}
          </Button>
        </div>
        <label>
          {say("目标类型", "Target kind")}
          <select
            value={target.kind}
            aria-label={say("目标类型", "Target kind")}
            onChange={(e) => {
              changeTarget({
                kind: e.target.value as ReproductionTarget["kind"],
              });
            }}
          >
            <option value="numeric">{say("数值", "Numerical")}</option>
            <option value="qualitative">
              {say("定性（本次不适用）", "Qualitative (not applicable)")}
            </option>
            <option value="proof">
              {say("形式证明（本次不适用）", "Proof (not applicable)")}
            </option>
          </select>
        </label>
        <label>
          {say("论文材料确切版本", "Exact paper revision")}
          <select
            aria-label={say("论文材料确切版本", "Exact paper revision")}
            value={paperKey}
            onChange={(e) => {
              const key = e.target.value;
              perform(() => selectPaper(key));
            }}
          >
            <option value="">
              {say("选择已登记材料", "Choose registered material")}
            </option>
            {options.map((o) => (
              <option key={o.key} value={o.key}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        {paper && (
          <>
            <pre aria-label={say("解析原文", "Parsed source")}>
              {paper.text}
            </pre>
            <label>
              {say("绑定原文片段", "Bind source fragment")}
              <select
                aria-label={say("绑定原文片段", "Bind source fragment")}
                value={target.source?.ref.fragmentId ?? ""}
                onChange={(e) => {
                  const id = e.target.value;
                  perform(() => bindFragment(id));
                }}
              >
                <option value="">
                  {say("选择准确片段", "Choose exact fragment")}
                </option>
                {paper.fragments.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.id} · {JSON.stringify(f.locator)}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
        {target.source && (
          <>
            {sourceStatus && (
              <p>
                {sourceStatus === "changed"
                  ? say(
                      "此目标的来源已有新版本，当前目标需复核；旧引文和结果保持原版本。",
                      "This target's source has a newer revision and needs review; prior quotations and results retain their original version.",
                    )
                  : sourceStatus === "current"
                    ? say(
                        "此目标绑定当前来源版本。",
                        "This target is bound to the current source revision.",
                      )
                    : say(
                        "此目标来源目前不可核验。",
                        "This target's source is currently unverifiable.",
                      )}
              </p>
            )}
            <p>
              {say(
                "解析定位（系统可核验）",
                "Parsed location (system verified)",
              )}
              : {JSON.stringify(target.source.ref)}
            </p>
            {numberInput(
              say("片段内起始位置", "Start within fragment"),
              target.source.start,
              (start) => {
                if (start !== null && target.source)
                  changeTarget({
                    source: {
                      ...target.source,
                      start,
                      end: start + target.source.quote.length,
                    },
                  });
              },
            )}
            {textInput(
              say("原文引文", "Source quotation"),
              target.source.quote,
              (quote) => {
                if (target.source)
                  changeTarget({
                    source: {
                      ...target.source,
                      quote,
                      end: target.source.start + quote.length,
                    },
                  });
              },
              true,
            )}
            <a
              href={`/project/materials?artifact=${encodeURIComponent(target.source.ref.artifactId)}&revision=${encodeURIComponent(target.source.ref.revisionId)}&fragment=${encodeURIComponent(target.source.ref.fragmentId)}`}
            >
              {say("返回确切来源", "Open exact source")}
            </a>
          </>
        )}
        {textInput(
          say(
            "人工定位：页码、表图、行列",
            "Manual locator: page, table, row and column",
          ),
          target.manualLocator,
          (s) => {
            changeTarget({ manualLocator: optional(s) });
          },
        )}
        <p>
          {say(
            "人工定位是作者标注；未经解析验证的页码、表号不会标为系统事实。",
            "Manual locations are author annotations. Unverified page and table labels are not system facts.",
          )}
        </p>
        {textInput(say("指标名称", "Metric label"), target.metric, (metric) => {
          changeTarget({ metric });
        })}
        {textInput(
          say(
            "指标定义（空白为未知）",
            "Metric definition (blank means unknown)",
          ),
          target.definition,
          (s) => {
            changeTarget({ definition: optional(s) });
          },
          true,
        )}
        {textInput(
          contract.schemaVersion === "ols-reproduction/1.0.0" ? say("该目标的样本口径", "Target sample definition") : say("分组与样本口径", "Group and sample definition"),
          target.sample,
          (s) => {
            changeTarget({ sample: optional(s) });
          },
          true,
        )}
        {textInput(
          say("原报告数值文本", "Originally reported value text"),
          target.reportedText,
          (reportedText) => {
            changeTarget({ reportedText });
          },
        )}
        {contract.schemaVersion === "1.1.0" && target.reportedMethod && <>
          <label>{say("论文报告的方法", "Method reported in the paper")}
            <select aria-label={say("论文报告的方法", "Method reported in the paper")} value={target.reportedMethod.id} onChange={(event) => {
              if (target.reportedMethod) changeTarget({ reportedMethod: { ...target.reportedMethod, id: event.target.value as NonNullable<ReproductionTarget["reportedMethod"]>["id"] } });
            }}>
              <option value="unknown">{say("未知／待确认", "Unknown / unconfirmed")}</option>
              <option value="welch-two-sample">{say("Welch 两独立组", "Welch two independent groups")}</option>
              <option value="other">{say("其他方法", "Other method")}</option>
            </select>
          </label>
          <label>{say("论文报告的检验方向", "Test tails reported in the paper")}
            <select aria-label={say("论文报告的检验方向", "Test tails reported in the paper")} value={target.reportedMethod.tails} onChange={(event) => {
              if (target.reportedMethod) changeTarget({ reportedMethod: { ...target.reportedMethod, tails: event.target.value as NonNullable<ReproductionTarget["reportedMethod"]>["tails"] } });
            }}>
              <option value="unknown">{say("未知／待确认", "Unknown / unconfirmed")}</option>
              <option value="two-sided">{say("双侧", "Two-sided")}</option>
              <option value="one-sided">{say("单侧", "One-sided")}</option>
            </select>
          </label>
          {numberInput(say("论文报告的置信水平（例如 0.95；空白为未知）", "Reported confidence level (e.g. 0.95; blank if unknown)"), target.reportedMethod.confidenceLevel, (confidenceLevel) => {
            if (target.reportedMethod) changeTarget({ reportedMethod: { ...target.reportedMethod, confidenceLevel } });
          })}
          <label>{say("论文数值的报告方式", "How the paper reports this value")}
            <select aria-label={say("论文数值的报告方式", "How the paper reports this value")} value={target.reportedValueKind ?? "unknown"} onChange={(event) => {
              const reportedValueKind = event.target.value as NonNullable<ReproductionTarget["reportedValueKind"]>;
              changeTarget({ reportedValueKind, ...(reportedValueKind === "threshold" || reportedValueKind === "unknown" ? { value: null } : {}) });
            }}>
              <option value="unknown">{say("未知／待确认", "Unknown / unconfirmed")}</option>
              <option value="exact">{say("明确精确值", "Explicit exact value")}</option>
              <option value="rounded">{say("舍入显示值", "Rounded displayed value")}</option>
              <option value="threshold">{say("仅阈值，例如 p < 0.05", "Threshold only, e.g. p < 0.05")}</option>
            </select>
          </label>
          <p>{say("阈值不是精确数值：保留原文并使用明确区间规则。舍入值须保留报告精度和作者选择的比较规则。", "A threshold is not an exact value: preserve the text and specify an interval rule. For rounded values, record reported precision and the author's comparison rule.")}</p>
        </>}
        {contract.schemaVersion === "ols-reproduction/1.0.0" && <label>{say("论文数值的报告方式", "How the paper reports this value")}
          <select aria-label={say("论文数值的报告方式", "How the paper reports this value")} value={target.reportedValueKind ?? "unknown"} onChange={event => {
            const reportedValueKind = event.target.value as NonNullable<ReproductionTarget["reportedValueKind"]>;
            changeTarget({ reportedValueKind, ...(reportedValueKind === "threshold" || reportedValueKind === "unknown" ? { value: null } : {}) });
          }}>
            <option value="unknown">{say("未知／待确认", "Unknown / unconfirmed")}</option><option value="exact">{say("明确精确值", "Explicit exact value")}</option><option value="rounded">{say("舍入显示值", "Rounded display")}</option><option value="threshold">{say("仅阈值，例如 p < 0.05", "Threshold only, e.g. p < 0.05")}</option>
          </select></label>}
        {target.reportedValueKind !== "threshold" && numberInput(
          say(
            "可计算目标值（空白为未知）",
            "Computable target (blank means unknown)",
          ),
          target.value,
          (value) => {
            changeTarget({ value });
          },
        )}
        {textInput(say("目标单位", "Target unit"), target.unit, (s) => {
          changeTarget({ unit: optional(s) });
        })}
        {textInput(
          say("显示精度与舍入声明", "Reported precision and rounding"),
          target.precision,
          (s) => {
            changeTarget({ precision: optional(s) });
          },
        )}
        {(
          [
            ["requiredData", "所需数据", "Required data"],
            ["requiredCode", "所需代码", "Required code"],
            [
              "missing",
              "缺失资料或条件（每行一项）",
              "Missing materials or conditions (one per line)",
            ],
          ] as const
        ).map(([key, zh, english]) => (
          <div key={key}>
            {textInput(
              say(zh, english),
              target[key].join("\n"),
              (s) => {
                changeTarget({ [key]: lines(s) });
              },
              true,
            )}
          </div>
        ))}
        {contract.schemaVersion === "ols-reproduction/1.0.0" ? <>
          <label>{say("OLS 结果指标", "OLS result metric")}<select aria-label={say("OLS 结果指标", "OLS result metric")} value={target.olsMapping?.metric ?? ""} onChange={event => {
            const metric = event.target.value;
            changeTarget({ olsMapping: metric ? { metric, termId: null } : null });
          }}><option value="">{say("待映射", "Unmapped")}</option>{reproductionMetrics.map(metric => <option key={metric} value={metric}>{olsComparisonMetric(metric, en)}</option>)}</select></label>
          {target.olsMapping && !["effectiveRows", "rSquared", "adjustedRSquared"].includes(target.olsMapping.metric) && <label>{say("确切回归项", "Exact regression term")}<select aria-label={say("确切回归项", "Exact regression term")} value={target.olsMapping.termId ?? ""} onChange={event => { if (target.olsMapping) changeTarget({ olsMapping: { ...target.olsMapping, termId: optional(event.target.value) } }); }}><option value="">{say("明确选择项", "Select a term explicitly")}</option><option value="intercept">{say("截距", "Intercept")}</option>{mappingMethod?.id === "ols-hc3" && mappingMethod.variables.predictors.map(field => <option key={field} value={`field:${field}`}>{field}</option>)}</select></label>}
          {target.olsMapping && !["effectiveRows", "rSquared", "adjustedRSquared"].includes(target.olsMapping.metric) && <label>{say("未纳入项的字段身份（可选）", "Field identity for a term not included (optional)")}<input aria-label={say("未纳入项的字段身份（可选）", "Field identity for a term not included (optional)")} value={target.olsMapping.termId?.startsWith("field:") && mappingMethod?.id === "ols-hc3" && !mappingMethod.variables.predictors.includes(target.olsMapping.termId.slice(6)) ? target.olsMapping.termId.slice(6) : ""} onChange={event => { if (target.olsMapping) changeTarget({ olsMapping: { ...target.olsMapping, termId: event.target.value.trim() ? `field:${event.target.value}` : null } }); }} /></label>}
          <p>{say("模型指标不对应回归项；其他指标必须明确选择截距或一个本机变量项。只比较同单位原量纲，不作自动换算。", "Model metrics have no term; other metrics require the intercept or one explicit local variable. Original-scale comparisons require matching units; no automatic conversion is applied.")}</p>
        </> : <><label>
          {say("结果字段映射", "Output metric mapping")}
          <select
            aria-label={say("结果字段映射", "Output metric mapping")}
            value={target.mapping?.metric ?? ""}
            onChange={(e) => {
              changeTarget({
                mapping: e.target.value
                  ? mappingMethod?.id === "welch-two-sample"
                    ? newWelchReproductionMapping(e.target.value, mappingMethod)
                    : newReproductionMapping(e.target.value)
                  : null,
              });
            }}
          >
            <option value="">{say("待映射", "Unmapped")}</option>
            {pendingSavedMetric && (
              <option value={pendingSavedMetric}>
                {pendingSavedMetric}
                {say("（已保存映射待核验）", " (saved mapping; pending verification)")}
              </option>
            )}
            {reproductionMetrics.map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
        </label>
        {target.mapping && (
          <>
            {mappingMethod?.id === "welch-two-sample" && welchContrastMetrics.has(target.mapping.metric) && target.mapping.contrast ? <>
              <p>{say("明确论文对比方向：比较组减参照组。方向不同须复核，系统不会交换或取绝对值。", "Specify the paper's direction: comparison group minus reference group. A different direction needs review; groups and signs are not silently changed.")}</p>
              {(["referenceGroup", "comparisonGroup"] as const).map((key) => <label key={key}>
                {key === "referenceGroup" ? say("论文参照组", "Paper reference group") : say("论文比较组", "Paper comparison group")}
                <select aria-label={key === "referenceGroup" ? say("论文参照组", "Paper reference group") : say("论文比较组", "Paper comparison group")} value={target.mapping?.contrast?.[key] ?? ""} onChange={(event) => {
                  if (target.mapping?.contrast) changeTarget({ mapping: { ...target.mapping, contrast: { ...target.mapping.contrast, [key]: event.target.value } } });
                }}>
                  <option value="">{say("明确选择组", "Choose a group explicitly")}</option>
                  {[mappingMethod.comparison.referenceGroup, mappingMethod.comparison.comparisonGroup].map((group) => <option key={group} value={group}>{group}</option>)}
                </select>
              </label>)}
            </> : mappingMethod?.id === "welch-two-sample" ? <label>{say("论文中的具体组", "Specific group in the paper")}
              <select aria-label={say("论文中的具体组", "Specific group in the paper")} value={target.mapping.group ?? ""} onChange={(event) => {
                if (target.mapping) changeTarget({ mapping: reproductionMappingWithGroup(target.mapping, optional(event.target.value)) });
              }}>
                <option value="">{say("明确选择组", "Choose a group explicitly")}</option>
                {[mappingMethod.comparison.referenceGroup, mappingMethod.comparison.comparisonGroup].map((group) => <option key={group} value={group}>{group}</option>)}
              </select>
            </label> : textInput(
              say(
                "确切分组值（空白为总体；缺失分组单独选择）",
                "Exact group value (blank means overall; select missing group separately)",
              ),
              target.mapping.group,
              (s) => {
                if (target.mapping)
                  changeTarget({
                    mapping: reproductionMappingWithGroup(
                      target.mapping,
                      optional(s),
                    ),
                  });
              },
            )}
            {mappingMethod?.id !== "welch-two-sample" && metricSourceHasMissingGroup && (
              <label data-testid="reproduction-missing-group">
                <input
                  type="checkbox"
                  checked={target.mapping.groupKind === "missing"}
                  onChange={(event) => {
                    if (target.mapping)
                      changeTarget({
                        mapping: reproductionMappingWithMissingGroup(
                          target.mapping,
                          event.target.checked,
                        ),
                      });
                  }}
                />
                {say("比较缺失分组桶（与总体分开）", "Compare the missing-group bucket (separate from overall)")}
              </label>
            )}
            {textInput(
              say("输出单位", "Output unit"),
              target.mapping.outputUnit,
              (s) => {
                if (target.mapping)
                  changeTarget({
                    mapping: { ...target.mapping, outputUnit: optional(s) },
                  });
              },
            )}
            {mappingMethod?.id === "welch-two-sample" && <p>{say("输出单位按冻结方法确定：有效 n 为 records，t、df、p 为 dimensionless；均值、SD、差值、SE 和区间端点使用变量单位。论文单位未知时留空。", "Output units follow the frozen method: valid n uses records; t, df and p use dimensionless; means, SD, differences, SE and interval bounds use the variable unit. Leave the paper's unit blank when unknown.")}</p>}
            {mappingMethod?.id === "welch-two-sample" && <p>{say("差值、SD、SE 和区间端点的换算不允许使用偏移量；计数和无量纲指标不做单位换算。", "Do not apply an offset to a difference, SD, SE or interval bound; count and dimensionless metrics are not unit-converted.")}</p>}
            {textInput(
              say(
                "口径与定义一致的依据",
                "Basis for matching scope and definition",
              ),
              target.mapping.scopeBasis,
              (s) => {
                if (target.mapping)
                  changeTarget({
                    mapping: { ...target.mapping, scopeBasis: optional(s) },
                  });
              },
              true,
            )}
            <label>
              <input
                type="checkbox"
                checked={Boolean(target.mapping.conversion)}
                onChange={(e) => {
                  if (target.mapping)
                    changeTarget({
                      mapping: {
                        ...target.mapping,
                        conversion: e.target.checked
                          ? { scale: 1, offset: 0, reason: "" }
                          : null,
                      },
                    });
                }}
              />
              {say("显式单位换算", "Explicit unit conversion")}
            </label>
            {target.mapping.conversion && (
              <>
                {numberInput(
                  say("换算倍率", "Conversion scale"),
                  target.mapping.conversion.scale,
                  (scale) => {
                    if (scale !== null && target.mapping?.conversion)
                      changeTarget({
                        mapping: {
                          ...target.mapping,
                          conversion: { ...target.mapping.conversion, scale },
                        },
                      });
                  },
                )}
                {numberInput(
                  say("换算偏移", "Conversion offset"),
                  target.mapping.conversion.offset,
                  (offset) => {
                    if (offset !== null && target.mapping?.conversion)
                      changeTarget({
                        mapping: {
                          ...target.mapping,
                          conversion: { ...target.mapping.conversion, offset },
                        },
                      });
                  },
                )}
                {textInput(
                  say("换算依据", "Conversion basis"),
                  target.mapping.conversion.reason,
                  (reason) => {
                    if (target.mapping?.conversion)
                      changeTarget({
                        mapping: {
                          ...target.mapping,
                          conversion: { ...target.mapping.conversion, reason },
                        },
                      });
                  },
                )}
              </>
            )}
          </>
        )}</>}
        <label>
          {say("事前比较规则", "Predeclared comparison rule")}
          <select
            aria-label={say("事前比较规则", "Predeclared comparison rule")}
            value={rule.kind}
            onChange={(e) => {
              const kind = e.target.value;
              changeTarget({
                rule:
                  kind === "absolute"
                    ? { kind, absolute: 0, reason: "" }
                    : kind === "relative"
                      ? {
                          kind,
                          relative: 0,
                          nearZero: 0,
                          zeroPolicy: "uncomparable",
                          reason: "",
                        }
                      : kind === "combined"
                        ? {
                            kind,
                            absolute: 0,
                            relative: 0,
                            nearZero: 0,
                            zeroPolicy: "uncomparable",
                            combine: "all",
                            reason: "",
                          }
                        : kind === "interval"
                          ? {
                              kind,
                              lower: target.value ?? 0,
                              upper: target.value ?? 0,
                              lowerInclusive: true,
                              upperInclusive: true,
                              reason: "",
                            }
                          : { kind: "unconfirmed" },
              });
            }}
          >
            {[
              [
                "unconfirmed",
                "待确认：只显示差值",
                "Unconfirmed: differences only",
              ],
              ["absolute", "绝对误差", "Absolute error"],
              ["relative", "相对误差", "Relative error"],
              ["combined", "组合判据", "Combined criteria"],
              ["interval", contract.schemaVersion !== "1.0.0" ? "明确区间（包括阈值）" : "明确舍入区间", contract.schemaVersion !== "1.0.0" ? "Explicit interval (including thresholds)" : "Explicit rounding interval"],
            ].map(([id, zh, english]) => (
              <option key={id} value={id}>
                {en ? english : zh}
              </option>
            ))}
          </select>
        </label>
        {"absolute" in rule &&
          numberInput(
            say("绝对容差", "Absolute tolerance"),
            rule.absolute,
            (n) => {
              if (n !== null) updateRule({ absolute: n });
            },
          )}
        {"relative" in rule && (
          <>
            {numberInput(
              say(
                "相对容差（比例，非百分数）",
                "Relative tolerance (ratio, not percent)",
              ),
              rule.relative,
              (n) => {
                if (n !== null) updateRule({ relative: n });
              },
            )}
            {numberInput(
              say("近零阈值", "Near-zero threshold"),
              rule.nearZero,
              (n) => {
                if (n !== null) updateRule({ nearZero: n });
              },
            )}
            <p>
              {say(
                "目标绝对值不大于此阈值时不计算相对差异。",
                "Relative differences are not computed when the target magnitude is at or below this threshold.",
              )}
            </p>
          </>
        )}
        {rule.kind === "combined" && (
          <>
            <label>
              {say("组合条件", "Combination")}
              <select
                value={rule.combine}
                aria-label={say("组合条件", "Combination")}
                onChange={(e) => {
                  updateRule({ combine: e.target.value });
                }}
              >
                <option value="all">{say("全部满足", "All")}</option>
                <option value="any">{say("任一满足", "Any")}</option>
              </select>
            </label>
            <label>
              {say("近零处理", "Near-zero policy")}
              <select
                value={rule.zeroPolicy}
                aria-label={say("近零处理", "Near-zero policy")}
                onChange={(e) => {
                  updateRule({ zeroPolicy: e.target.value });
                }}
              >
                <option value="uncomparable">
                  {say("保持待确认", "Unconfirmed")}
                </option>
                <option value="absolute">
                  {say("仅采用绝对容差", "Absolute tolerance only")}
                </option>
              </select>
            </label>
          </>
        )}
        {rule.kind === "interval" && (
          <>
            {numberInput(say("区间下界", "Lower bound"), rule.lower, (n) => {
              if (n !== null) updateRule({ lower: n });
            })}
            {numberInput(say("区间上界", "Upper bound"), rule.upper, (n) => {
              if (n !== null) updateRule({ upper: n });
            })}
            <label>
              <input
                type="checkbox"
                checked={rule.lowerInclusive}
                onChange={(e) => {
                  updateRule({ lowerInclusive: e.target.checked });
                }}
              />
              {say("包含下界", "Include lower bound")}
            </label>
            <label>
              <input
                type="checkbox"
                checked={rule.upperInclusive}
                onChange={(e) => {
                  updateRule({ upperInclusive: e.target.checked });
                }}
              />
              {say("包含上界", "Include upper bound")}
            </label>
          </>
        )}
        {rule.kind !== "unconfirmed" &&
          textInput(
            say(
              "容差或区间依据（必填）",
              "Tolerance or interval basis (required)",
            ),
            rule.reason,
            (reason) => {
              updateRule({ reason });
            },
            true,
          )}
        <details>
          <summary>
            {say("确切数据、方法与代码", "Exact data, method and code")}
          </summary>
          <p>{say("先在分析工作流中准备并保存任务，再在这里复制已确认的准备快照。复制和保存目标不会执行分析；本合同可在事前冻结，之后由研究者明确授权运行。", "First prepare and save an analysis task, then copy its confirmed preparation snapshot here. Copying and saving targets does not execute analysis; freeze this contract in advance and authorize execution separately.")}</p>
          <label>{say("选择已准备的分析任务设置", "Choose prepared analysis task settings")}
            <select aria-label={say("选择已准备的分析任务设置", "Choose prepared analysis task settings")} value={preparedRunId} onChange={(event) => { setPreparedRunId(event.target.value); }}>
              <option value="">{say("选择已准备任务", "Choose a prepared task")}</option>
              {allRuns.filter((run) => {
                const copy = copyPreparedAnalysisWorkflow(run);
                return copy && (contract.schemaVersion === "ols-reproduction/1.0.0" ? copy.config.method.id === "ols-hc3" && run.status === "draft" : copy.config.method.id !== "ols-hc3");
              }).map((run) => <option key={run.id} value={run.id}>{run.id} · {run.status} · {run.scope.workflow?.kind === "analysis" ? run.scope.workflow.config.method.id : ""}</option>)}
            </select>
          </label>
          <Button disabled={busy || readOnly || !preparedRunId} onClick={() => {
            const selected = allRuns.find((run) => run.id === preparedRunId);
            if (selected) perform(() => { adoptPreparedWorkflow(selected); return Promise.resolve(); });
          }}>{say("复制所选任务的确切准备设置", "Copy the selected task's exact preparation settings")}</Button>
          {frozenV2Workflow && (
            <section data-testid="reproduction-exact-analysis-settings">
              <p>
                {workflowSourceRunId
                  ? say(
                      `已从任务 ${workflowSourceRunId} 复制。保存合同只记录新的复现版本，不会采纳稿件、批准任务或执行分析。修改准备规则请回到分析工作流创建新准备版本与新任务。`,
                      `Copied from task ${workflowSourceRunId}. Saving records a new reproduction contract version only; it does not adopt a manuscript, approve a task or execute analysis. To change preparation rules, create a new preparation version and task in the analysis workflow.`,
                    )
                  : say(
                      "本版保留已保存的确切分析设置。修改准备规则请回到分析工作流创建新准备版本与新任务。",
                      "This version retains its exact saved analysis settings. To change preparation rules, create a new preparation version and task in the analysis workflow.",
                    )}
              </p>
              <details>
                <summary>{say("检查冻结的完整分析设置", "Inspect the complete frozen analysis settings")}</summary>
                <pre>{JSON.stringify(frozenV2Workflow, null, 2)}</pre>
              </details>
            </section>
          )}
          {contract.schemaVersion !== "ols-reproduction/1.0.0" && <fieldset disabled={Boolean(frozenV2Workflow) || method.id === "welch-two-sample"} aria-label={say("分析输入与方法设置", "Analysis input and method settings")}>
          <label>
            {say("分析数据版本", "Analysis data revision")}
            <select
              aria-label={say("分析数据版本", "Analysis data revision")}
              value={dataKey}
              onChange={(e) => {
                executionChange(() => {
                  setDataKey(e.target.value);
                });
              }}
            >
              <option value="">
                {say("缺数据，保持等待", "Data missing, keep waiting")}
              </option>
              {options.map((o) => (
                <option key={o.key} value={o.key}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            {say("输入格式", "Input format")}
            <select
              value={format}
              aria-label={say("输入格式", "Input format")}
              onChange={(e) => {
                executionChange(() => {
                  setFormat(e.target.value as "json" | "csv");
                });
              }}
            >
              <option>json</option>
              <option>csv</option>
            </select>
          </label>
          <p>
            {say(
              method.id === "welch-two-sample"
                ? "冻结的 Welch 方法为双侧、95% 置信区间，方向为比较组减参照组。研究者仍须核对论文的方法、组别、样本口径和单位。"
                : method.version === "2.0.0"
                ? "当前精确方法：descriptive-statistics/2.0.0。后验比较沿用所选运行冻结的输入版本、准备规则、字段字典、执行后端与代码；这些设置只读。"
                : "当前可比较方法：descriptive-statistics/1.0.0。隔离 Python / Notebook，网络与子进程禁止；运行时重新探测环境与固定资源上限。其他方法保存为待补条件。",
              method.id === "welch-two-sample"
                ? "The frozen Welch method is two-sided, with a 95% confidence interval and comparison minus reference direction. The researcher must still check the paper's method, groups, sample and units."
                : method.version === "2.0.0"
                ? "Exact method: descriptive-statistics/2.0.0. A post-hoc comparison retains the selected run's frozen input revision, preparation rules, field dictionary, execution backend and code; these settings are read-only."
                : "Comparable output: descriptive-statistics/1.0.0. Isolated Python / Notebook, no network or subprocesses. Environment and fixed resource limits are checked at execution. Record other methods as unmet conditions.",
            )}
          </p>
          {(["subject", "group", "value"] as const).map((key) => (
            <div key={key}>
              {textInput(
                `${say("变量", "Variable")} ${key}`,
                method.variables[key] ?? "",
                (s) => {
                  executionChange(() => {
                    if (method.id === "welch-two-sample") return;
                    setMethod(method.version === "2.0.0"
                      ? { ...method, variables: { ...method.variables, [key]: key !== "value" && !s.trim() ? null : s } }
                      : { ...method, variables: { ...method.variables, [key]: s } });
                  });
                },
              )}
              {textInput(
                `${say("变量定义", "Variable definition")} ${key}`,
                dictionary[key],
                (s) => {
                  executionChange(() => {
                    setDictionary({ ...dictionary, [key]: s });
                  });
                },
              )}
            </div>
          ))}
          <label>
            {say("去重规则", "Duplicate rule")}
            <select
              value={method.duplicates}
              aria-label={say("去重规则", "Duplicate rule")}
              onChange={(e) => {
                executionChange(() => {
                  if (method.id === "welch-two-sample") return;
                  setMethod({
                    ...method,
                    duplicates: e.target
                      .value as AnalysisMethodDto["duplicates"],
                  });
                });
              }}
            >
              <option value="subject_group_value_keep_first">
                subject_group_value_keep_first
              </option>
              <option value="keep_all">keep_all</option>
            </select>
          </label>
          <p>missing: exclude_value_keep_record</p>
          {numberInput(say("随机种子", "Seed"), method.seed, (seed) => {
            if (seed !== null)
              executionChange(() => {
                if (method.id === "welch-two-sample") return;
                setMethod({ ...method, seed });
              });
          })}
          <label>
            {say("执行代码类型", "Execution code kind")}
            <select
              value={codeKind}
              aria-label={say("执行代码类型", "Execution code kind")}
              onChange={(e) => {
                executionChange(() => {
                  setCodeKind(e.target.value as "python" | "notebook");
                });
              }}
            >
              <option value="python">Python</option>
              <option value="notebook">Notebook</option>
            </select>
          </label>
          {textInput(
            say(
              "确切代码或仅选中可见单元的 Notebook（空白采用现有标准脚本）",
              "Exact code or Notebook of selected visible cells (blank uses existing standard script)",
            ),
            code,
            (s) => {
              executionChange(() => {
                setCode(s);
              });
            },
            true,
          )}
          <label>
            {say("统计输出文件", "Statistics output file")}
            <select
              aria-label={say("统计输出文件", "Statistics output file")}
              value={output}
              onChange={(e) => {
                executionChange(() => {
                  setOutput(e.target.value);
                });
              }}
            >
              <option>statistics.json</option>
              <option>result.json</option>
            </select>
          </label>
          </fieldset>}
          <label>
            <input
              type="checkbox"
              checked={Boolean(contract.patch)}
              onChange={(e) => {
                change({
                  patch: e.target.checked
                    ? { originalCode: "", reason: "", semanticImpact: "" }
                    : null,
                });
              }}
            />
            {say(
              "本次包含兼容补丁，保留原代码",
              "Compatibility patch: retain original code",
            )}
          </label>
          {contract.patch && (
            <>
              {textInput(
                say("原代码（不覆盖）", "Original code (preserved)"),
                contract.patch.originalCode,
                (s) => {
                  if (contract.patch)
                    change({ patch: { ...contract.patch, originalCode: s } });
                },
                true,
              )}
              {textInput(
                say("修改原因", "Patch reason"),
                contract.patch.reason,
                (s) => {
                  if (contract.patch)
                    change({ patch: { ...contract.patch, reason: s } });
                },
                true,
              )}
              {textInput(
                say(
                  "是否可能改变分析含义：作者说明",
                  "Possible semantic change: author statement",
                ),
                contract.patch.semanticImpact,
                (s) => {
                  if (contract.patch)
                    change({ patch: { ...contract.patch, semanticImpact: s } });
                },
                true,
              )}
            </>
          )}
        </details>
        {textInput(
          say(
            "运行条件、依赖与限制",
            "Execution conditions, dependencies and limits",
          ),
          contract.conditions,
          (conditions) => {
            change({ conditions });
          },
          true,
        )}
        <label>
          <input
            type="checkbox"
            checked={contract.confirmed}
            onChange={(e) => {
              setContract({ ...contract, confirmed: e.target.checked });
              setDirty(true);
            }}
          />
          {say(
            "确认本版目标、输入与比较规则；结果后修改将保存新版本",
            "Confirm this version's targets, inputs and rules; later changes create a new version",
          )}
        </label>
        <Button
          disabled={readOnly || busy || Boolean(frozenV2Workflow && !contract.confirmed)}
          onClick={() => {
            perform(save);
          }}
        >
          {say("保存目标合同新版本", "Save new contract version")}
        </Button>
      </fieldset>
      {view && (
        <section
          aria-label={say("准备与实际执行", "Preparation and execution")}
        >
          <h2>{say("准备与实际执行", "Preparation and execution")}</h2>
          <p>
            {say(
              "预填、批准和执行是三个独立状态；本地批准不授权外发。",
              "Prefill, approval and execution are separate. Local approval does not authorize outbound data.",
            )}
          </p>
          <div className="kernel-actions">
            <Button
              disabled={
                readOnly || busy || dirty || view.readiness.status !== "ready" || view.contract.ols?.selection.kind === "result"
              }
              onClick={() => {
                perform(() => prepare(false));
              }}
            >
              {say("准备已有分析任务", "Prepare existing analysis workflow")}
            </Button>
            <Button
              disabled={
                readOnly || busy || dirty || view.readiness.status !== "ready" || view.contract.ols?.selection.kind === "result"
              }
              onClick={() => {
                perform(() => prepare(true));
              }}
            >
              {say("明确再次运行（新身份）", "Explicit rerun (new identity)")}
            </Button>
          </div>
          {prefill && (
            <>
              <pre>{JSON.stringify(prefill, null, 2)}</pre>
              <Button
                disabled={readOnly || busy}
                onClick={() => {
                  perform(createRun);
                }}
              >
                {say(
                  "保存分析任务并前往批准",
                  "Save analysis task and open approval",
                )}
              </Button>
            </>
          )}
          {view.runs.map((r) => (
            <p key={r.id}>
              <a href={`/project/tasks?run=${encodeURIComponent(r.id)}`}>
                {r.id}
              </a>{" "}
              · {r.status} · {r.lastError ?? ""}
            </p>
          ))}
        </section>
      )}
      {view && (
        <section
          aria-label={say(
            "逐项对照与复现说明",
            "Comparison and reproduction report",
          )}
        >
          <h2>
            {say("逐项对照与复现说明", "Comparison and reproduction report")}
          </h2>
          <label>
            {say("对照时点", "Comparison timing")}
            <select
              aria-label={say("对照时点", "Comparison timing")}
              disabled={view.contract.schemaVersion === "ols-reproduction/1.0.0"}
              value={timing}
              onChange={(e) => {
                setTiming(e.target.value as "prospective" | "post_hoc");
                setSources([]);
                setSourceId("");
                setComparison(undefined);
              }}
            >
              <option value="prospective">
                {say(
                  "本合同绑定的事前运行",
                  "Prospective run bound to this contract",
                )}
              </option>
              <option value="post_hoc">
                {say("明确后验：历史作业", "Explicit post-hoc historical job")}
              </option>
            </select>
          </label>
          <label>
            {say("实际运行", "Actual run")}
            <select
              aria-label={say("实际运行", "Actual run")}
              disabled={view.contract.ols?.selection.kind === "result"}
              value={runId}
              onChange={(e) => {
                setRunId(e.target.value);
                setSources([]);
                setSourceId("");
                setComparison(undefined);
              }}
            >
              <option value="">{say("尚未运行", "Not run")}</option>
              {(timing === "prospective" ? view.runs : allRuns).map((r) => (
                <option key={r.id} value={r.id}>
                  {r.id} · {r.status}
                </option>
              ))}
            </select>
          </label>
          {timing === "post_hoc" && selectedPostHocWorkflow && view.contract.schemaVersion !== "ols-reproduction/1.0.0" && (
            <div className="inline-warning">
              <p>
                {say(
                  "后验复现需把已完成运行中的确切分析设置明确写入本版目标合同。此操作只创建待确认草稿，不会改动原合同或启动运行。",
                  "Post-hoc reproduction must explicitly copy the completed run's exact analysis settings into this contract version. This creates an unconfirmed draft only; it does not change the saved contract or start a run.",
                )}
              </p>
              <Button
                disabled={busy || readOnly}
                onClick={() => {
                  perform(() => {
                    adoptSelectedRunWorkflow();
                    return Promise.resolve();
                  });
                }}
              >
                {say(
                  "采用所选运行的确切分析设置",
                  "Use this run's exact analysis settings",
                )}
              </Button>
            </div>
          )}
          <Button
            disabled={busy || !runId}
            onClick={() => {
              perform(readSources);
            }}
          >
            {say("核验本次执行产物", "Verify this run's outputs")}
          </Button>
          <label>
            {say("真实统计产物", "Verified statistics artifact")}
            <select
              aria-label={say("真实统计产物", "Verified statistics artifact")}
              disabled={view.contract.ols?.selection.kind === "result"}
              value={sourceId}
              onChange={(e) => {
                setSourceId(e.target.value);
              }}
            >
              <option value="">
                {say("无已核验数值", "No verified numbers")}
              </option>
              {sources.map((s) => (
                <option key={s.sourceId} value={s.sourceId}>
                  {s.ref.output.name} · {s.ref.executionIdentity} · {s.status}
                </option>
              ))}
            </select>
          </label>
          <Button
            disabled={busy || dirty}
            onClick={() => {
              perform(compare);
            }}
          >
            {say("生成确定性对照", "Generate deterministic comparison")}
          </Button>
          {comparison && (
            <>
              {dirty && (
                <p role="status">
                  {say(
                    "目标合同有未保存修改；下列对照仍绑定已保存的冻结版本。请保存新合同后重新比较。",
                    "The contract has unsaved changes; this comparison still uses its saved frozen version. Save the new contract before comparing again.",
                  )}
                </p>
              )}
              <p>
                {say("执行状态", "Execution status")}:{" "}
                {comparison.executionStatus} · {comparison.executionError ?? ""}
              </p>
              <p>
                {say("数值比较", "Numerical comparison")}:{" "}
                {comparison.counts.withinTolerance}/{comparison.counts.compared}{" "}
                {say(
                  "符合已声明规则；未比较",
                  "within declared rules; not compared",
                )}
                : {comparison.counts.notCompared}
              </p>
              <p>{say("科学解释：未确立。数值相符不证明研究设计有效。", "Scientific interpretation: not established. Agreement does not validate the research design.")}</p>
              {comparedContract.schemaVersion === "ols-reproduction/1.0.0" ? <>
                <div className="reproduction-table ols-reproduction-table" role="region" tabIndex={0} aria-label={say("OLS 逐项数值比较", "OLS target comparisons")}>
                  <table><thead><tr><th>{say("变量项与指标", "Term and metric")}</th><th>{say("论文报告", "Paper report")}</th><th>{say("实际值与数值比较", "Actual value and numerical comparison")}</th></tr></thead>
                    <tbody>{comparison.rows.map(row => {
                      const item = comparedContract.targets.find(candidate => candidate.id === row.targetId);
                      const actual = row.valueStatus === "probability_underflow" && row.log10Probability !== null && row.log10Probability !== undefined ? `10^(${row.log10Probability})` : row.actual ?? say("无可用值", "No available value");
                      return <tr key={row.targetId}><th scope="row">{item?.metric}<br />{item?.olsMapping?.termId ?? say("模型级", "Model level")} · {item?.olsMapping ? olsComparisonMetric(item.olsMapping.metric, en) : say("未映射", "Unmapped")}</th><td>{item?.reportedText ?? say("未知", "Unknown")}<br />{item?.unit ?? say("单位未知", "Unit unknown")}</td><td>{actual}<br />{judgment(row.numericJudgment ?? row.judgment)}<br />{row.valueStatus && comparisonReason(row.valueStatus)}</td></tr>;
                    })}</tbody></table>
                </div>
                {comparison.rows.map(row => {
                  const item = comparedContract.targets.find(candidate => candidate.id === row.targetId);
                  const label: Record<string, [string, string]> = { identity: ["执行身份", "Execution identity"], model: ["模型条件", "Model conditions"], variables: ["变量对应", "Variable mapping"], units: ["单位", "Units"], sample: ["论文样本对应", "Paper sample correspondence"], inference: ["推断条件", "Inference conditions"] };
                  const state: Record<string, [string, string]> = { matched: ["已核对", "Matched"], mismatch: ["不一致", "Mismatch"], unproven: ["未证明", "Unproven"], not_required: ["此指标不要求", "Not required for this metric"] };
                  return <section key={row.targetId} aria-label={`${say("比较条件", "Comparison conditions")}: ${item?.metric ?? row.targetId}`}><h4>{item?.metric ?? row.targetId}</h4>
                    <p>{say("综合状态", "Overall status")}: {judgment(row.judgment)}{row.comparisonReason ? ` · ${comparisonReason(row.comparisonReason)}` : ""}{row.undefinedReason ? ` · ${comparisonReason(row.undefinedReason)}` : ""}</p>
                    <p>{say("规则与依据", "Rule and basis")}: {ruleText(row.targetId)}</p>
                    <dl>{Object.entries(row.conditions ?? {}).map(([key, value]) => <div key={key}><dt>{label[key]?.[en ? 1 : 0] ?? key}</dt><dd>{state[String(value)]?.[en ? 1 : 0] ?? String(value)}</dd></div>)}</dl>
                  </section>;
                })}
              </> : <>
              {comparison.coverage && (
                <p>
                  {say("本产物覆盖", "Output coverage")}:{" "}
                  {comparison.coverage.processedRows}/
                  {comparison.coverage.inputRows}
                </p>
              )}
              <p>
                {say(
                  "表格可横向滚动；聚焦后可用左右方向键查看所有列。",
                  "Scroll the table horizontally, or focus it and use arrow keys to inspect every column.",
                )}
              </p>
              <div
                className="reproduction-table"
                role="region"
                tabIndex={0}
                aria-label={say(
                  "完整数值对照表",
                  "Complete numerical comparison table",
                )}
              >
                <table>
                  <thead>
                    <tr>
                      {[
                        say("目标", "Target"),
                        say("报告值", "Reported"),
                        say("实际原值", "Actual raw"),
                        say("换算后", "Converted"),
                        say("绝对差", "Absolute difference"),
                        say("相对差", "Relative difference"),
                        say("单位与口径", "Units and scope"),
                        say("比较规则与依据", "Rule and basis"),
                        say("判断", "Judgment"),
                      ].map((h) => (
                        <th key={h}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {comparison.rows.map((r) => (
                      <tr key={r.targetId}>
                        <th>
                          {
                            comparedContract.targets.find(
                              (t) => t.id === r.targetId,
                            )?.metric
                          }
                        </th>
                        <td>
                          {
                            comparedContract.targets.find(
                              (t) => t.id === r.targetId,
                            )?.reportedText
                          }
                        </td>
                        <td>{r.rawActual ?? say("未知", "Unknown")}</td>
                        <td>{r.actual ?? say("未知", "Unknown")}</td>
                        <td>{r.absoluteDifference ?? "—"}</td>
                        <td>{r.relativeDifference ?? "—"}</td>
                        <td>
                          {comparedContract.targets.find(
                            (t) => t.id === r.targetId,
                          )?.unit ?? say("未知", "Unknown")}
                          <br />
                          {comparedContract.targets.find(
                            (t) => t.id === r.targetId,
                          )?.sample ?? say("未知", "Unknown")}
                          {(() => {
                            const comparedTarget = comparedContract.targets.find((t) => t.id === r.targetId), mapping = comparedTarget?.mapping;
                            return <>
                              {mapping?.contrast && <><br />{mapping.contrast.comparisonGroup} − {mapping.contrast.referenceGroup}</>}
                              {mapping?.group && <><br />{say("组", "Group")}: {mapping.group}</>}
                              {comparedTarget?.reportedMethod && <><br />{say("论文方法", "Paper method")}: {comparedTarget.reportedMethod.id} · {comparedTarget.reportedMethod.tails} · {comparedTarget.reportedMethod.confidenceLevel ?? say("置信水平未知", "confidence level unknown")}</>}
                            </>;
                          })()}
                        </td>
                        <td>{ruleText(r.targetId)}</td>
                        <td>{judgment(r.judgment)}{r.comparisonReason && <><br />{comparisonReason(r.comparisonReason)}</>}{r.undefinedReason && <><br />{comparisonReason(r.undefinedReason)}</>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              </>}
              <details>
                <summary>
                  {say(
                    "真实 Manifest、数据版本与兼容补丁",
                    "Actual manifest, data versions and compatibility patch",
                  )}
                </summary>
                <pre>{JSON.stringify(comparison, null, 2)}</pre>
              </details>
              <fieldset disabled={readOnly || busy}>
                <legend>
                  {say(
                    "作者说明（不替代数值事实）",
                    "Author statements (separate from numerical facts)",
                  )}
                </legend>
                {textInput(
                  say("复现说明", "Reproduction narrative"),
                  author.summary,
                  (summary) => {
                    setAuthor({ ...author, summary });
                  },
                  true,
                )}
                {comparison.rows.map((row) => {
                  const explanation = author.explanations.find(
                    (x) => x.targetId === row.targetId,
                  ) ?? {
                    targetId: row.targetId,
                    category: "unknown" as const,
                    text: "",
                  };
                  const update = (patch: Partial<typeof explanation>) => {
                    setAuthor({
                      ...author,
                      explanations: [
                        ...author.explanations.filter(
                          (x) => x.targetId !== row.targetId,
                        ),
                        { ...explanation, ...patch },
                      ],
                    });
                  };
                  return (
                    <fieldset key={row.targetId}>
                      <legend>
                        {
                          comparedContract.targets.find(
                            (t) => t.id === row.targetId,
                          )?.metric
                        }
                      </legend>
                      <label>
                        {say(
                          "差异解释类别（作者候选）",
                          "Difference category (author hypothesis)",
                        )}
                        <select
                          value={explanation.category}
                          onChange={(e) => {
                            update({
                              category: e.target
                                .value as typeof explanation.category,
                            });
                          }}
                        >
                          {[
                            ["unknown", "原因未知", "Unknown cause"],
                            ["reporting", "报告格式", "Reporting"],
                            ["data", "数据", "Data"],
                            ["implementation", "实现", "Implementation"],
                            ["environment", "环境", "Environment"],
                            ["randomness", "随机性", "Randomness"],
                          ].map(([id, zh, english]) => (
                            <option key={id} value={id}>
                              {en ? english : zh}
                            </option>
                          ))}
                        </select>
                      </label>
                      {textInput(
                        `${say("解释与证据", "Explanation and evidence")} ${row.targetId}`,
                        explanation.text,
                        (text) => {
                          update({ text });
                        },
                        true,
                      )}
                    </fieldset>
                  );
                })}
                {textInput(
                  say("局限与未完成项", "Limitations and unfinished items"),
                  author.limitations,
                  (limitations) => {
                    setAuthor({ ...author, limitations });
                  },
                  true,
                )}
                {textInput(
                  say("再次运行条件", "Rerun conditions"),
                  author.rerunConditions,
                  (rerunConditions) => {
                    setAuthor({ ...author, rerunConditions });
                  },
                  true,
                )}
                <Button
                  onClick={() => {
                    perform(saveReport);
                  }}
                >
                  {say("保存复现说明新版本", "Save report version")}
                </Button>
              </fieldset>
            </>
          )}
          <label>
            {say("已保存复现说明", "Saved reports")}
            <select
              aria-label={say("已保存复现说明", "Saved reports")}
              value={report?.id ?? ""}
              onChange={(e) => {
                const id = e.target.value;
                if (id) perform(() => readReport(id));
              }}
            >
              <option value="">{say("选择报告", "Select report")}</option>
              {view.reports.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.createdAt} · {r.timing} · {r.id}
                </option>
              ))}
            </select>
          </label>
          {report && (
            <>
              {reportDirty && (
                <p role="status">
                  {say(
                    "作者说明有未保存修改。保存新版本后再采纳或导出。",
                    "Author statements have unsaved changes. Save a new version before adoption or export.",
                  )}
                </p>
              )}
              <p>
                {say("执行事实重新核验", "Revalidated execution facts")}:{" "}
                {report.verified
                  ? say("通过", "Verified")
                  : say("不可核验", "Unverified")}
              </p>
              <details>
                <summary>
                  {say("完整复现说明预览", "Full report preview")}
                </summary>
                {(report.value.presentationVersion === "ols-readable/1" || report.value.presentationVersion === "ols-readable/2") ? <OlsReproductionReportView report={report} en={en} /> : <pre>{report.markdown}</pre>}
              </details>
              <Button
                disabled={
                  readOnly || busy || !report.verified || reportDirty || dirty
                }
                onClick={() => {
                  perform(async () => {
                    onReview(
                      await researchRoomApi.kernel(
                        projectId,
                        "reproduction_prepare",
                        {
                          input: {
                            reportId: report.id,
                            reason: say(
                              "采纳确切版本的复现说明；不声明科学有效性",
                              "Adopt this exact reproduction report; scientific validity remains unestablished",
                            ),
                          },
                        },
                        decodeReview,
                      ),
                    );
                  });
                }}
              >
                {say(
                  "进入审议并采纳复现说明",
                  "Review and adopt reproduction report",
                )}
              </Button>
              <p>
                {report.adoption
                  ? `${say("已采纳版本", "Adopted revision")}: ${report.adoption.revisionId}`
                  : say("尚未采纳", "Not adopted")}
              </p>
              <label>
                <input
                  type="checkbox"
                  checked={includeReproduction}
                  onChange={(e) => {
                    setIncludeReproduction(e.target.checked);
                    setExported(undefined);
                  }}
                />
                {say(
                  "明确包含所选运行原有 reproduction.json（含其输入快照、代码和结果）",
                  "Explicitly include the selected run's original reproduction.json (its input snapshot, code and results)",
                )}
              </label>
              <Button
                disabled={busy || !report.adoption || reportDirty || dirty}
                onClick={() => {
                  perform(exportFiles);
                }}
              >
                {say("准备本地导出清单", "Prepare local export manifest")}
              </Button>
              {exported && !reportDirty && !dirty && (
                <>
                  <p>{exported.inclusion}</p>
                  <p>
                    {say("未包含", "Excluded")}: {exported.excluded.join("; ")}
                  </p>
                  {exported.files.map((f) => (
                    <p key={f.name}>
                      <Button
                        onClick={() => {
                          download(f.name, f.text);
                        }}
                      >
                        {say("保存", "Save")} {f.name}
                      </Button>{" "}
                      · {f.bytes} bytes · {f.digest}
                    </p>
                  ))}
                </>
              )}
            </>
          )}
        </section>
      )}
    </section>
  );
}
