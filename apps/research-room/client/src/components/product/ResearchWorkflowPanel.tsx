import { useEffect, useRef, useState } from "react";
import { researchRoomApi } from "../../api/client.js";
import {
  decodeAgentRun,
  type AgentBudgetDto,
  type AgentRunDto,
  type AgentScopeDto,
} from "../../api/agent-dto.js";
import {
  decodeMaterialSource,
  type MaterialListDto,
  type MaterialSourceDto,
} from "../../api/material-dto.js";
import {
  extractClaimMappings,
  type AnalysisMethodDto,
  type AnalysisMethodV2Dto,
  type AnalysisPreparationPreviewDto,
  decodeAnalysisPreparationPreview,
  type ClaimMappingDto,
  type ScreeningRulesDto,
  type WorkflowInputDto,
} from "../../api/workflow-dto.js";
import { Button } from "../primitives/Button.js";
import { BibliographyPanel } from "./BibliographyPanel.js";
import type { LiteratureInputDto } from "../../api/literature-dto.js";
import type { ResearchDesignStepPrefillDto } from "../../api/research-design-dto.js";
import { AnalysisPreparationReview } from "./AnalysisPreparationReview.js";

type ResearchWorkflowKind = Extract<WorkflowInputDto["kind"], "claim_check" | "screening" | "analysis">;

interface LoadedMaterial {
  artifactId: string;
  revisionId: string;
  title: string;
  source: MaterialSourceDto;
}

const blankAnalysisMethod = (): AnalysisMethodV2Dto => ({
  schemaVersion: "1.0.0",
  id: "descriptive-statistics",
  version: "2.0.0",
  variables: { subject: null, group: null, value: "" },
  missing: "exclude_value_keep_record",
  duplicates: "keep_all",
  seed: 0,
  preparation: {
    version: "1.0.0",
    missingMarkers: {},
    numericConversion: "strict_decimal",
    dictionary: {
      valueMeaning: null,
      unit: null,
      observationUnit: null,
      sampleUnit: null,
    },
  },
});
const v2AnalysisMethod = (method: AnalysisMethodDto): AnalysisMethodV2Dto =>
  method.version === "2.0.0"
    ? method
    : {
        ...blankAnalysisMethod(),
        variables: { ...method.variables },
        duplicates: method.duplicates,
        seed: method.seed,
      };

export function ResearchWorkflowPanel({
  projectId,
  en,
  readOnly,
  materials,
  provider,
  executionHost = "",
  managedPi,
  runs = [],
  designStepPrefill,
  onCreated,
}: {
  projectId: string;
  en: boolean;
  readOnly: boolean;
  materials: MaterialListDto;
  provider: AgentScopeDto["provider"] | null;
  executionHost?: string;
  managedPi?: AgentScopeDto["managedPi"];
  runs?: AgentRunDto[];
  designStepPrefill?: ResearchDesignStepPrefillDto;
  onCreated: (run: AgentRunDto) => void;
}) {
  const say = (zh: string, english: string) => (en ? english : zh);
  const panelRef = useRef<HTMLDetailsElement>(null);
  const [kind, setKind] = useState<ResearchWorkflowKind>("claim_check");
  const [selected, setSelected] = useState<string[]>([]),
    [document, setDocument] = useState("");
  const [loaded, setLoaded] = useState<LoadedMaterial[]>([]),
    [mappings, setMappings] = useState<ClaimMappingDto[]>([]);
  const [included, setIncluded] = useState<string[]>([]),
    [mappingPage, setMappingPage] = useState(0);
  const [goal, setGoal] = useState(""),
    [outbound, setOutbound] = useState(false),
    [briefContextOutbound, setBriefContextOutbound] = useState(false),
    [independent, setIndependent] = useState(false);
  const [confirmed, setConfirmed] = useState(false),
    [previousRunId, setPreviousRunId] = useState("");
  const [rules, setRules] = useState<Omit<ScreeningRulesDto, "confirmed">>({
    revision: 1,
    object: "",
    time: "",
    region: "",
    materialTypes: "",
    include: "",
    exclude: "",
  });
  const [format, setFormat] = useState<"json" | "csv">("json"),
    [backend, setBackend] = useState<"trusted_statistics" | "export_only" | "isolated_python">(
      "isolated_python",
    );
  const [executionKind,setExecutionKind] = useState<"python"|"notebook">("python");
  const [executionOutput,setExecutionOutput] = useState("result.txt");
  const [executionSource,setExecutionSource] = useState("");
  const [method, setMethod] = useState<AnalysisMethodDto>(blankAnalysisMethod);
  const [legacyDictionary, setLegacyDictionary] = useState<Record<string, string>>({});
  const [datasetInspection, setDatasetInspection] = useState<AnalysisPreparationPreviewDto>();
  const [datasetInspectionKey, setDatasetInspectionKey] = useState("");
  const [preparationInspection, setPreparationInspection] = useState<AnalysisPreparationPreviewDto>();
  const [preparationInspectionKey, setPreparationInspectionKey] = useState("");
  const [duplicateRuleError, setDuplicateRuleError] = useState("");
  const [budget, setBudget] = useState<AgentBudgetDto>({
    requests: 12,
    tools: 60,
    outputTokens: 1024,
    candidateBytes: 2097152,
    concurrency: 1,
  });
  const [hours, setHours] = useState(2),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const dirty = useRef(false),
    alive = useRef(true);
  const pendingCreation = useRef<{
    key: string;
    requestId: string;
    validUntil: string;
  } | null>(null);
  dirty.current = Boolean(
    goal ||
    document ||
    confirmed ||
    selected.length ||
    mappings.length ||
    Object.values(rules).some((v) => typeof v === "string" && v),
  );
  useEffect(()=>{
    if (designStepPrefill) {
      const workflow = designStepPrefill.prefill.workflow;
      if (["claim_check", "screening", "analysis"].includes(workflow.kind)) {
        const stepKind = workflow.kind as ResearchWorkflowKind;
        setKind(stepKind);
        setGoal(designStepPrefill.prefill.goal);
        setSelected([...new Set(designStepPrefill.prefill.materials.map((material) => material.revisionId))]);
        setOutbound(false);
        setBriefContextOutbound(false);
        setConfirmed(false);
        if (stepKind === "screening") {
          const config = workflow.config as Extract<WorkflowInputDto, {kind:"screening"}>["config"];
          const { revision, object, time, region, materialTypes, include, exclude } = config.rules;
          setRules({ revision, object, time, region, materialTypes, include, exclude });
          setPreviousRunId(config.previousRunId ?? "");
        } else if (stepKind === "claim_check") {
          const config = workflow.config as Extract<WorkflowInputDto, {kind:"claim_check"}>["config"];
          setDocument(config.document.split(":")[1] ?? "");
          setMappings(config.mappings);
          setIncluded(config.mappings.map((mapping) => mapping.id));
        } else {
          const config = workflow.config as Extract<WorkflowInputDto, {kind:"analysis"}>["config"];
          setDocument(config.sourceKey.split(":")[1] ?? "");
          setFormat(config.format);
          setMethod(v2AnalysisMethod(config.method));
          setBackend(config.backend);
          setLegacyDictionary(config.dataDictionary);
          setDatasetInspection(undefined);
          setPreparationInspection(undefined);
        }
        if (panelRef.current) { panelRef.current.open = true; panelRef.current.scrollIntoView({block:"start"}); }
      }
    }
    const prefill=(event:Event)=>{void (async()=>{
      const p=(event as CustomEvent<LiteratureInputDto>).detail;
      if(p.workflow.kind!=="claim_check")throw Error("invalid_workflow_projection");
      const sources:LoadedMaterial[]=[];
      for(const material of p.materials){const source=await researchRoomApi.kernel(projectId,"material_source",{input:{artifactId:material.artifactId,revisionId:material.revisionId}},decodeMaterialSource);sources.push({artifactId:material.artifactId,revisionId:material.revisionId,title:source.material.name,source});}
      setKind("claim_check");setGoal(p.question??"");setDocument(p.workflow.config.document.split(":")[1]??"");setSelected(p.materials.slice(1).map(m=>m.revisionId));setLoaded(sources);setMappings(p.workflow.config.mappings);setIncluded(p.workflow.config.mappings.map(m=>m.id));setOutbound(false);setConfirmed(false);setMappingPage(0);
      if(panelRef.current){panelRef.current.open=true;panelRef.current.scrollIntoView({block:"start"});}
    })().catch((e:unknown)=>{ setError(`${say("预填核查未完成，请检查来源依赖。","Claim prefill failed; check source dependencies.")} (${e instanceof Error?e.message:"operation_failed"})`); });};
    const opinionAnalysis=(event:Event)=>{const detail=(event as CustomEvent<{artifactId?:string;revisionId?:string;format?:"json"|"csv";goal?:string}>).detail;if(!detail.artifactId||!detail.revisionId||!detail.format)return;const exists=materials.artifacts.some(a=>a.id===detail.artifactId&&a.revisions.some(r=>r.id===detail.revisionId&&r.managedMaterial));if(!exists){setError(say("所选分析数据版本已不可用，请重新选择。","The selected analysis data revision is unavailable; choose it again."));return;}setKind("analysis");setSelected([]);setDocument(detail.revisionId);setGoal(detail.goal??"");setFormat(detail.format);setMethod(blankAnalysisMethod());setLegacyDictionary({});setDatasetInspection(undefined);setPreparationInspection(undefined);setConfirmed(false);setExecutionSource("");if(panelRef.current){panelRef.current.open=true;panelRef.current.scrollIntoView({block:"start"});}};
    window.addEventListener("sestina-workflow-prefill",prefill);
    window.addEventListener("sestina-opinion-analysis-prefill",opinionAnalysis);
    return()=>{window.removeEventListener("sestina-workflow-prefill",prefill);window.removeEventListener("sestina-opinion-analysis-prefill",opinionAnalysis);};
  },[projectId,materials,designStepPrefill]);
  useEffect(() => {
    alive.current = true;
    const leave = (event: Event) => {
      if (!dirty.current) return;
      event.preventDefault();
      const detail = (
        event as CustomEvent<{ discard?: () => void } | undefined>
      ).detail;
      if (detail)
        detail.discard = () => {
          dirty.current = false;
        };
    };
    window.addEventListener("sestina-before-navigate", leave);
    return () => {
      alive.current = false;
      window.removeEventListener("sestina-before-navigate", leave);
    };
  }, []);
  const choices = materials.artifacts
    .filter((a) => !a.tombstone)
    .flatMap((a) =>
      a.revisions
        .filter((r) => r.managedMaterial)
        .map((r) => ({
          id: r.id,
          artifactId: a.id,
          title: a.title,
          current: r.id === a.activeRevisionId,
        })),
    );
  const analysisChoice = choices.find((choice) => choice.id === document);
  const analysisDatasetKey = analysisChoice
    ? JSON.stringify({ artifactId: analysisChoice.artifactId, revisionId: analysisChoice.id, format })
    : "";
  const currentDatasetInspection = datasetInspectionKey === analysisDatasetKey
    ? datasetInspection
    : undefined;
  const currentAnalysisMethod = v2AnalysisMethod(method);
  const currentPreparationKey = analysisDatasetKey
    ? JSON.stringify({ dataset: analysisDatasetKey, method: currentAnalysisMethod })
    : "";
  const currentPreparationInspection = preparationInspectionKey === currentPreparationKey
    ? preparationInspection
    : undefined;
  const prepared = currentPreparationInspection?.prepared;
  const preparationReady = Boolean(
    prepared?.status === "ready" &&
    typeof prepared.counts?.retainedRecords === "number" &&
    currentPreparationInspection?.preview.status === "ready" &&
    currentPreparationInspection.preview.readStatus === "complete" &&
    currentPreparationInspection.preview.inputRows === prepared.counts.originalRecords &&
    prepared.counts.retainedRecords + prepared.counts.excludedDuplicateRecords === prepared.counts.originalRecords &&
    prepared.counts.retainedValidValues + prepared.counts.retainedMissingValues === prepared.counts.retainedRecords &&
    currentPreparationInspection.confirmationDigest &&
    currentPreparationInspection.preparedSnapshotDigest,
  );
  const preparationConfirmed = confirmed && preparationReady;
  const analysisPreview = currentPreparationInspection?.preview ?? currentDatasetInspection?.preview;
  const analysisSourceFingerprint = currentPreparationInspection?.source ?? currentDatasetInspection?.source;
  const updateAnalysisMethod = (update: (current: AnalysisMethodV2Dto) => AnalysisMethodV2Dto) => {
    setMethod((old) => update(v2AnalysisMethod(old)));
    setPreparationInspection(undefined);
    setPreparationInspectionKey("");
    setConfirmed(false);
  };
  const inspectAnalysisDataset = () => run(async () => {
    const choice = choices.find((item) => item.id === document);
    if (!choice) throw Error("analysis_source_required");
    const requestKey = JSON.stringify({ artifactId: choice.artifactId, revisionId: choice.id, format });
    const result = await researchRoomApi.kernel(
      projectId,
      "workflow_analysis_preview",
      { input: { artifactId: choice.artifactId, revisionId: choice.id, format } },
      decodeAnalysisPreparationPreview,
    );
    setDatasetInspection(result);
    setDatasetInspectionKey(requestKey);
    setPreparationInspection(undefined);
    setPreparationInspectionKey("");
    setConfirmed(false);
  });
  const inspectAnalysisPreparation = () => run(async () => {
    const choice = choices.find((item) => item.id === document);
    if (!choice) throw Error("analysis_source_required");
    const selectedMethod = v2AnalysisMethod(method),
      requestKey = JSON.stringify({
        dataset: JSON.stringify({ artifactId: choice.artifactId, revisionId: choice.id, format }),
        method: selectedMethod,
      });
    const result = await researchRoomApi.kernel(
      projectId,
      "workflow_analysis_preview",
      {
        input: {
          artifactId: choice.artifactId,
          revisionId: choice.id,
          format,
          method: selectedMethod,
        },
      },
      decodeAnalysisPreparationPreview,
    );
    setPreparationInspection(result);
    setPreparationInspectionKey(requestKey);
    setConfirmed(false);
  });
  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (e) {
      if (alive.current)
        setError(
          `${say("操作未完成；已输入内容保留。请检查材料、映射或方法。", "The operation did not complete. Your entries are preserved; check materials, mappings or method.")} (${e && typeof e === "object" && "code" in e ? String(e.code) : e instanceof Error ? e.message : "operation_failed"})`,
        );
    } finally {
      if (alive.current) setBusy(false);
    }
  };
  const readSelection = async () => {
    const ids = [
      ...new Set([
        ...(kind === "analysis" ? [] : selected),
        ...(document && kind !== "screening" ? [document] : []),
      ]),
    ];
    const sources: LoadedMaterial[] = [];
    for (const revisionId of ids) {
      const item = choices.find((c) => c.id === revisionId);
      if (!item) throw Error("source_missing");
      const source = await researchRoomApi.kernel(
        projectId,
        "material_source",
        { input: { artifactId: item.artifactId, revisionId } },
        decodeMaterialSource,
      );
      sources.push({ ...item, revisionId, source });
    }
    setLoaded(sources);
    return sources;
  };
  const prepareClaims = () =>
    run(async () => {
      const sources = await readSelection();
      const body = sources.find((s) => s.revisionId === document);
      if (!body) throw Error("document_missing");
      const rows = extractClaimMappings(
        body.artifactId,
        body.revisionId,
        body.source.text,
        body.source.fragments,
      );
      setMappings(rows);
      setIncluded(rows.map((row) => row.id));
      setMappingPage(0);
    });
  const create = () =>
    run(async () => {
      const sources = await readSelection();
      const primary = sources.find((s) => s.revisionId === document);
      const key = primary?.source.fragments[0]
        ? `${primary.artifactId}:${primary.revisionId}:${primary.source.fragments[0].id}`
        : "";
      let workflow: WorkflowInputDto;
      if (kind === "analysis") {
        const inspection = currentPreparationInspection,
          methodV2 = currentAnalysisMethod,
          preparedWorkflow = designStepPrefill?.prefill.workflow;
        if (!primary || !key || !preparationConfirmed || inspection?.prepared?.status !== "ready" ||
          inspection.source.artifactId !== primary.artifactId ||
          inspection.source.revisionId !== primary.revisionId ||
          inspection.source.digest !== primary.source.material.parsed.digest ||
          inspection.source.originalDigest !== primary.source.material.original.digest ||
          inspection.source.parser !== primary.source.material.parser ||
          !inspection.confirmationDigest || !inspection.preparedSnapshotDigest ||
          methodV2.variables.value === "" ||
          !inspection.preview.columns.some((column) => column.name === methodV2.variables.value))
          throw Error("preparation_confirmation_required");
        if (preparedWorkflow && preparedWorkflow.kind !== "analysis")
          throw Error("design_workflow_changed");
        const oldConfig = preparedWorkflow?.kind === "analysis" ? preparedWorkflow.config : null;
        workflow = {
          schemaVersion: "1.0.0",
          kind: "analysis",
          revision: preparedWorkflow?.kind === "analysis" ? preparedWorkflow.revision + 1 : 1,
          config: {
            sourceKey: key,
            format,
            method: methodV2,
            backend,
            preparation: {
              version: "1.0.0",
              confirmationDigest: inspection.confirmationDigest,
              sourceDigest: inspection.source.digest,
              snapshotDigest: inspection.preparedSnapshotDigest,
            },
            ...((backend === "isolated_python" && executionSource.trim())
              ? {execution:{kind:executionKind,source:executionSource,expectedArtifacts:[executionOutput],digest:Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(executionSource)))).map(byte=>byte.toString(16).padStart(2,"0")).join("")}}
              : oldConfig?.execution ? { execution: oldConfig.execution } : {}),
            dataDictionary: oldConfig?.dataDictionary ?? legacyDictionary,
          },
        };
      } else if (designStepPrefill) {
        const prepared = designStepPrefill.prefill.workflow;
        if (prepared.kind !== kind) throw Error("design_workflow_changed");
        if (prepared.kind === "screening") {
          const config = prepared.config;
          workflow = { ...prepared, config: { ...config, rules: { ...rules, confirmed: true } } };
        } else workflow = prepared;
      } else if (kind === "claim_check") {
        if (!key || !included.length) throw Error("mapping_required");
        workflow = {
          schemaVersion: "1.0.0",
          kind,
          revision: 1,
          config: {
            document: key,
            mappings: mappings.filter((m) => included.includes(m.id)),
          },
        };
      } else {
        if (!confirmed) throw Error("rules_confirmation_required");
        workflow = {
          schemaVersion: "1.0.0",
          kind,
          revision: rules.revision,
          config: {
            rules: { ...rules, confirmed: true },
            previousRunId: previousRunId.trim() || null,
          },
        };
      }
      const input = {
        goal: designStepPrefill?.prefill.goal ?? (
          goal.trim() ||
          say(
            kind === "claim_check"
              ? "论断与引用核查"
              : kind === "screening"
                ? "资料预筛与人工裁定"
                : "可复核数据分析",
            kind === "claim_check"
              ? "Claim and citation check"
              : kind === "screening"
                ? "Material screening"
                : "Reproducible data analysis",
          )),
        materials: designStepPrefill ? designStepPrefill.prefill.materials.map((material) => ({
          ...material,
          outbound: kind === "analysis" ? false : outbound,
        })) : sources.map((s) => ({
          artifactId: s.artifactId,
          revisionId: s.revisionId,
          fragmentIds: s.source.fragments.map((f) => f.id),
          contentHash: s.source.material.parsed.digest,
          permissionVersion: s.source.material.privacyVersion,
          outbound: kind === "analysis" ? false : outbound,
        })),
        ...(designStepPrefill ? {
          context: {
            ...designStepPrefill.prefill.context,
            constraints: designStepPrefill.prefill.context.constraints.map((constraint) => ({
              ...constraint,
              outbound: constraint.kind === "brief" ? briefContextOutbound : constraint.outbound,
            })),
          },
        } : {}),
        workflow,
        budget: {
          ...budget,
          outputTokens: Math.min(
            budget.outputTokens,
            provider?.maxOutputTokens ?? budget.outputTokens,
          ),
        },
        ...(kind === "claim_check" && independent
          ? {
              collaboration: {
                schemaVersion: "1.0.0",
                mode: "independent",
                participants: 3,
                depth: 1,
              },
            }
          : {}),
      };
      const scopedInput = addWorkflowExecutionSelection(
        input,
        kind,
        executionHost,
        managedPi,
        independent,
      );
      const creationKey = JSON.stringify({ input: scopedInput, hours });
      if (!designStepPrefill && pendingCreation.current?.key !== creationKey)
        pendingCreation.current = {
          key: creationKey,
          requestId: crypto.randomUUID(),
          validUntil: new Date(Date.now() + hours * 3600000).toISOString(),
        };
      const request = designStepPrefill
        ? { requestId: designStepPrefill.requestId, validUntil: new Date(Date.now() + hours * 3600000).toISOString() }
        : pendingCreation.current;
      if (!request) throw Error("task_request_missing");
      const created = await researchRoomApi.kernel(
        projectId,
        "agent_create",
        {
          input: {
            ...scopedInput,
                        ...(designStepPrefill ? { designOrigin: designStepPrefill.origin } : {}),
                        requestId: request.requestId,
                        validUntil: request.validUntil,
          },
        },
        decodeAgentRun,
      );
      pendingCreation.current = null;
      setGoal("");
      setSelected([]);
      setDocument("");
      setLoaded([]);
      setMappings([]);
      setIncluded([]);
      setConfirmed(false);
      setRules({
        revision: 1,
        object: "",
        time: "",
        region: "",
        materialTypes: "",
        include: "",
        exclude: "",
      });
      setPreviousRunId("");
      dirty.current = false;
      onCreated(created);
    });
  const sourceOptions = loaded
    .filter((s) => s.revisionId !== document)
    .flatMap((s) =>
      s.source.fragments.map((f, index) => ({
        key: `${s.artifactId}:${s.revisionId}:${f.id}`,
        label: `${s.title} · ${say("片段", "Passage")} ${index + 1}`,
      })),
    );
  const needsProvider = kind !== "analysis";
  const managedPiWorkflow = executionHost === "pi-cli" && Boolean(managedPi);
  const workflowReady = isWorkflowExecutionAvailable(
    kind,
    provider,
    executionHost,
    managedPi,
    independent,
  );
  const executionIdentity = kind === "analysis"
    ? say("现有离线分析执行路径", "Existing offline analysis path")
    : managedPiWorkflow
      ? say("Windows 独立 Pi 0.99.1 · 受管多步", "Windows standalone Pi 0.99.1 · managed multi-step")
      : executionHost === "pi-cli"
        ? say("已选择 Windows 独立 Pi；需要受管多步授权", "Windows standalone Pi selected; managed multi-step approval is required")
        : executionHost
          ? `${executionHost} · ${say("不支持科研工作流执行", "not supported for research workflows")}`
          : `${say("内嵌 Pi 0.87.0", "Pi embedded 0.87.0")}${provider ? ` · ${provider.model}` : ` · ${say("未配置模型连接", "no model connection configured")}`}`;
  const executionScope = kind === "claim_check" && independent
    ? say("两位 Agent 独立首轮", "two independent first-round Agents")
    : say("单 Agent", "single Agent");
  const passageFor = (mapping: ClaimMappingDto) => {
    const source = loaded.find((item) =>
      mapping.sourceKey.startsWith(`${item.artifactId}:${item.revisionId}:`),
    );
    const fragment = source?.source.fragments.find((item) =>
      mapping.sourceKey.endsWith(`:${item.id}`),
    );
    return source && fragment
      ? source.source.text.slice(
          Number(fragment.locator.start),
          Number(fragment.locator.end),
        )
      : "";
  };
  const mappingValid = (mapping: ClaimMappingDto) =>
    Boolean(mapping.claim.trim()) &&
    passageFor(mapping).slice(mapping.start, mapping.end) === mapping.claim;
  return (
    <details id="research-workflow-inputs" className="kernel-workflow-panel" ref={panelRef}>
      <summary>
        {say(
          "科研工作流：引用核查、资料筛选与数据分析",
          "Research workflows: citation checking, screening and analysis",
        )}
      </summary>
      <p>
        {say(
          "先核对输入和规则，保存后在任务中批准范围并开始。结果先作为候选，研究判断由您作出。",
          "Check inputs and rules, then save, approve and start the task. Outputs remain candidates for your research judgment.",
        )}
      </p>
      <p role="status">
        {say("执行身份：", "Execution identity: ")}{executionIdentity} · {say("范围：", "Scope: ")}{executionScope}
      </p>
      {needsProvider && executionHost === "pi-cli" && !managedPiWorkflow && <p>
        {say("在上方“Windows Pi 执行方式”中选择受管多步并设置任务上限。此工作流不会回退到内嵌 Provider。", "Choose managed multi-step and set its task limits in Windows Pi execution settings above. This workflow will not fall back to the embedded Provider.")}
      </p>}
      {needsProvider && executionHost && executionHost !== "pi-cli" && <p>
        {say("当前外部 Host 未接入这两个科研工作流；不会自动切换到内嵌执行。", "The selected external Host is not connected to these research workflows; execution will not switch to the embedded runner.")}
      </p>}
      {needsProvider && managedPiWorkflow && kind === "claim_check" && independent && <p>
        {say("独立首轮协作与受管 Pi 的单 Agent 范围不兼容。请手动关闭独立核查后继续。", "Independent first-round collaboration is outside the managed Pi single-agent scope. Turn it off explicitly to continue.")}
      </p>}
      {error && (
        <p role="alert" className="error-message">
          {error}
        </p>
      )}
      <fieldset disabled={busy || readOnly}>
        <legend>{say("工作流输入", "Workflow inputs")}</legend>
        {designStepPrefill && (
          <p role="status">
            {say(
              kind === "analysis"
                ? "此步骤沿用采纳设计的目标与数据版本。分析字段和准备规则仍须在执行前检查；修改后会形成新的工作流版本。"
                : "此步骤的目标、方法、材料版本和规则已绑定到采纳的设计。要修改它们，请返回“选题与研究设计”编辑候选；此处仍可单独确认外发和任务授权范围。",
              kind === "analysis"
                ? "This step retains the adopted design goal and data revision. Analysis fields and preparation rules still require review before execution; changes create a new workflow revision."
                : "This step's goal, method, material revisions and rules are bound to the adopted design. Return to Topic and research design to edit the candidate; you can still confirm outbound use and task authorization here.",
            )}
          </p>
        )}
        <label>
          {say("工作流", "Workflow")}
          <select
            aria-label={say("工作流", "Workflow")}
            disabled={Boolean(designStepPrefill)}
            value={kind}
            onChange={(e) => {
              setKind(e.target.value as typeof kind);
              setConfirmed(false);
              setMappings([]);
              setLoaded([]);
            }}
          >
            <option value="claim_check">
              {say("论断与引用核查", "Claim and citation check")}
            </option>
            <option value="screening">
              {say("资料筛选与人工裁定", "Screening and human decisions")}
            </option>
            <option value="analysis">
              {say("可复核数据分析", "Reproducible data analysis")}
            </option>
          </select>
        </label>
        <label>
          {say("研究目的（可选）", "Research purpose (optional)")}
          <textarea
            aria-label={say("研究目的（可选）", "Research purpose (optional)")}
            disabled={Boolean(designStepPrefill)}
            value={goal}
            onChange={(e) => {
              setGoal(e.target.value);
            }}
            rows={2}
          />
        </label>
        {kind !== "screening" && (
          <label>
            {say(
              kind === "analysis" ? "输入数据版本" : "正文版本",
              kind === "analysis" ? "Input data revision" : "Document revision",
            )}
            <select
              aria-label={say(
                kind === "analysis" ? "输入数据版本" : "正文版本",
                kind === "analysis"
                  ? "Input data revision"
                  : "Document revision",
              )}
              disabled={Boolean(designStepPrefill && kind !== "analysis")}
              value={document}
              onChange={(e) => {
                setDocument(e.target.value);
                setMappings([]);
                setLoaded([]);
                setDatasetInspection(undefined);
                setDatasetInspectionKey("");
                setPreparationInspection(undefined);
                setPreparationInspectionKey("");
                setConfirmed(false);
              }}
            >
              <option value="">
                {say(
                  "选择已采纳的材料版本",
                  "Choose an adopted material revision",
                )}
              </option>
              {choices.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title} ·{" "}
                  {c.current
                    ? say("当前版本", "Current revision")
                    : say("历史版本", "Historical revision")}
                </option>
              ))}
            </select>
          </label>
        )}
        {kind !== "analysis" && (
          <fieldset>
            <legend>
              {say(
                "允许读取的来源版本",
                "Source revisions allowed for reading",
              )}
            </legend>
            {choices
              .filter((c) => c.id !== document || kind === "screening")
              .map((c) => (
                <label key={c.id}>
                  <input
                    type="checkbox"
                    disabled={Boolean(designStepPrefill)}
                    checked={selected.includes(c.id)}
                    onChange={(e) => {
                      setSelected((old) =>
                        e.target.checked
                          ? [...old, c.id]
                          : old.filter((id) => id !== c.id),
                      );
                      setMappings([]);
                      setLoaded([]);
                    }}
                  />
                  {c.title} ·{" "}
                  {c.current
                    ? say("当前版本", "Current revision")
                    : say("历史版本", "Historical revision")}
                </label>
              ))}
            {!choices.length && (
              <p>
                {say(
                  "请先在“材料与来源”中加入并采纳材料。",
                  "First add and adopt materials in Materials and sources.",
                )}
              </p>
            )}
          </fieldset>
        )}
        {kind === "claim_check" && (
          <fieldset disabled={Boolean(designStepPrefill)}>
            <legend>{say("论断核查配置", "Claim check configuration")}</legend>
            {included.length > 256 && (
              <p role="alert">
                {say(
                  "每个任务最多核查 256 条。所有段落仍保留，请缩小已选范围后保存。",
                  "A task can check up to 256 claims. All passages remain listed; reduce the selected scope before saving.",
                )}
              </p>
            )}
            <Button disabled={!document} onClick={() => void prepareClaims()}>
              {say(
                "从正文抽取待核对的论断映射",
                "Extract claim mappings from the document",
              )}
            </Button>
            <p>
              {say(
                "逐段提取原文，不推断引用对应关系。请选择核查范围，并纠正每条来源映射；缺页或未提供原文保持缺失。",
                "Passages are extracted verbatim without inferring citation links. Select the scope and correct each mapping; missing pages or text remain unavailable.",
              )}
            </p>
            {mappings.length > 0 && (
              <>
                <p>
                  {say("候选段落总量", "Total candidate passages")}:{" "}
                  {mappings.length} · {say("已选", "Selected")}:{" "}
                  {included.length} · {say("本页", "This page")}:{" "}
                  {Math.min(10, mappings.length - mappingPage)}
                </p>
                {mappings.slice(mappingPage, mappingPage + 10).map((row) => (
                  <fieldset key={row.id}>
                    <legend>
                      <label>
                        <input
                          type="checkbox"
                          checked={included.includes(row.id)}
                          onChange={(e) => {
                            setIncluded((old) =>
                              e.target.checked
                                ? [...old, row.id]
                                : old.filter((id) => id !== row.id),
                            );
                          }}
                        />
                        {say("核查段落", "Check passage")}{" "}
                        {mappings.indexOf(row) + 1}
                      </label>
                    </legend>
                    <label>
                      {say(
                        "待核查原文（可缩小到连续的论断原句）",
                        "Claim text (you may narrow it to an exact continuous passage)",
                      )}
                      <textarea
                        aria-label={say(
                          "待核查原文（可缩小到连续的论断原句）",
                          "Claim text (you may narrow it to an exact continuous passage)",
                        )}
                        value={row.claim}
                        rows={3}
                        onChange={(event) => {
                          const claim = event.target.value;
                          const passage = passageFor(row);
                          const position = passage.indexOf(claim);
                          const unique =
                            claim.trim() &&
                            position >= 0 &&
                            position === passage.lastIndexOf(claim);
                          setMappings((old) =>
                            old.map((mapping) =>
                              mapping.id === row.id
                                ? {
                                    ...mapping,
                                    claim,
                                    ...(unique
                                      ? {
                                          start: position,
                                          end: position + claim.length,
                                        }
                                      : {}),
                                  }
                                : mapping,
                            ),
                          );
                        }}
                      />
                    </label>
                    {!mappingValid(row) && (
                      <p role="alert">
                        {say(
                          "该文字不能定位到此正文片段。请保留实际原句或重新提取；尚未保存。",
                          "This text cannot be located in this document passage. Keep the original wording or extract again; it has not been saved.",
                        )}
                      </p>
                    )}
                    <p>
                      {say(
                        "正文片段内字符位置",
                        "Character range within document passage",
                      )}
                      : {row.start}–{row.end}
                    </p>
                    <label>
                      {say(
                        "对应来源片段（可多选）",
                        "Mapped source passages (multiple selection)",
                      )}
                      <select
                        aria-label={say(
                          "对应来源片段（可多选）",
                          "Mapped source passages (multiple selection)",
                        )}
                        multiple
                        size={Math.min(4, Math.max(2, sourceOptions.length))}
                        value={row.sourceKeys}
                        onChange={(e) => {
                          const keys = Array.from(
                            e.target.selectedOptions,
                            (o) => o.value,
                          );
                          setMappings((old) =>
                            old.map((m) =>
                              m.id === row.id ? { ...m, sourceKeys: keys } : m,
                            ),
                          );
                        }}
                      >
                        {sourceOptions.map((source) => (
                          <option key={source.key} value={source.key}>
                            {source.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      {say("映射核对状态", "Mapping status")}
                      <select
                        aria-label={say("映射核对状态", "Mapping status")}
                        value={row.mappingStatus}
                        onChange={(e) => {
                          const status = e.target
                            .value as ClaimMappingDto["mappingStatus"];
                          setMappings((old) =>
                            old.map((m) =>
                              m.id === row.id
                                ? { ...m, mappingStatus: status }
                                : m,
                            ),
                          );
                        }}
                      >
                        <option value="uncertain">
                          {say("对应关系不确定", "Mapping uncertain")}
                        </option>
                        <option value="confirmed">
                          {say("已确认对应关系", "Mapping confirmed")}
                        </option>
                        <option value="unavailable">
                          {say(
                            "来源未提供或缺页",
                            "Source or pages unavailable",
                          )}
                        </option>
                      </select>
                    </label>
                  </fieldset>
                ))}
                <div className="kernel-actions">
                  <Button
                    disabled={!mappingPage}
                    onClick={() => {
                      setMappingPage((p) => Math.max(0, p - 10));
                    }}
                  >
                    {say("上一页论断", "Previous claims")}
                  </Button>
                  <Button
                    disabled={mappingPage + 10 >= mappings.length}
                    onClick={() => {
                      setMappingPage((p) => p + 10);
                    }}
                  >
                    {say("下一页论断", "Next claims")}
                  </Button>
                </div>
              </>
            )}
            <label>
              <input
                type="checkbox"
                checked={independent}
                onChange={(e) => {
                  setIndependent(e.target.checked);
                }}
              />
              {say(
                "使用两位 Agent 独立首轮核查，随后共同复核",
                "Use two independent first-round checks, then discuss",
              )}
            </label>
          </fieldset>
        )}
        {kind === "screening" && (
          <>
            <p>
              {say(
                "请填写所有规则维度；没有限制的维度请明确写“不限”，没有排除条件请写“无”。",
                "Complete every rule dimension. Explicitly enter ‘unrestricted’ or ‘none’ where applicable.",
              )}
            </p>
            <div className="kernel-form-grid">
              {(
                [
                  ["object", "研究对象", "Research objects"],
                  ["time", "时间范围", "Time range"],
                  ["region", "地域范围", "Geographic scope"],
                  ["materialTypes", "材料类型", "Material types"],
                  ["include", "纳入条件", "Inclusion criteria"],
                  ["exclude", "排除条件", "Exclusion criteria"],
                ] as const
              ).map(([key, zh, english]) => (
                <label key={key}>
                  {say(zh, english)}
                  <textarea
                    aria-label={say(zh, english)}
                    disabled={Boolean(designStepPrefill)}
                    value={rules[key]}
                    onChange={(e) => {
                      setRules((old) => ({ ...old, [key]: e.target.value }));
                      setConfirmed(false);
                    }}
                    rows={2}
                  />
                </label>
              ))}
            </div>
            <label>
              {say("规则版本", "Rules revision")}
              <input
                type="number"
                min={1}
                disabled={Boolean(designStepPrefill)}
                value={rules.revision}
                onChange={(e) => {
                  setRules((old) => ({
                    ...old,
                    revision: Number(e.target.value),
                  }));
                  setConfirmed(false);
                }}
              />
            </label>
            <label>
              {say(
                "此前筛选任务（可选，用于检查受影响项）",
                "Previous screening task (optional, to check affected items)",
              )}
              <select
                aria-label={say(
                  "此前筛选任务（可选，用于检查受影响项）",
                  "Previous screening task (optional, to check affected items)",
                )}
                disabled={Boolean(designStepPrefill)}
                value={previousRunId}
                onChange={(e) => {
                  setPreviousRunId(e.target.value);
                  setConfirmed(false);
                  const previous = runs.find(
                    (run) => run.id === e.target.value,
                  );
                  const workflow = previous?.scope.workflow;
                  if (previous && workflow?.kind === "screening") {
                    const rules = workflow.config.rules;
                    setRules({
                      revision: rules.revision + 1,
                      object: rules.object,
                      time: rules.time,
                      region: rules.region,
                      materialTypes: rules.materialTypes,
                      include: rules.include,
                      exclude: rules.exclude,
                    });
                    setSelected(
                      previous.scope.materials.map(
                        (material) => material.revisionId,
                      ),
                    );
                  }
                }}
              >
                <option value="">
                  {say(
                    "建立独立筛选任务",
                    "Create an independent screening task",
                  )}
                </option>
                {runs
                  .filter((run) => run.scope.workflow?.kind === "screening")
                  .map((run) => (
                    <option key={run.id} value={run.id}>
                      {run.goal} · {say("规则版本", "Rules revision")}{" "}
                      {run.scope.workflow?.revision}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(e) => {
                  setConfirmed(e.target.checked);
                }}
              />
              {say(
                "我已核对并确认以上规则；解析失败不等同于排除，原件始终保留。",
                "I confirm these rules. Parse failures are distinct from exclusions, and originals remain preserved.",
              )}
            </label>
          </>
        )}
        {kind === "analysis" && (
          <>
            <p>
              {say(
                "描述统计 v2 在均值、总和与计数外，提供最小值、最大值、中位数和按 n−1 定义的样本标准差。先完整预览所选数据版本，再映射实际字段、查看准备影响并确认。预览仅在本机进行；正式运行仍由既有 Run、Grant 与批准流程控制。",
                "Descriptive statistics v2 adds minimum, maximum, median and sample standard deviation using n−1 to counts, sum and mean. Fully preview the selected data revision, map its actual columns, review preparation impact and confirm. Preview stays local; execution still follows the existing Run, Grant and approval flow.",
              )}
            </p>
            <label>
              {say("数据格式", "Data format")}
              <select
                aria-label={say("数据格式", "Data format")}
                value={format}
                onChange={(e) => {
                  setFormat(e.target.value as typeof format);
                  setDatasetInspection(undefined);
                  setDatasetInspectionKey("");
                  setPreparationInspection(undefined);
                  setPreparationInspectionKey("");
                  setConfirmed(false);
                }}
              >
                <option value="json">JSON</option>
                <option value="csv">CSV</option>
              </select>
            </label>
            <div className="kernel-actions">
              <Button
                data-testid="analysis-preview-source"
                disabled={!analysisChoice || busy}
                onClick={() => void inspectAnalysisDataset()}
              >
                {say("预览完整数据", "Preview complete data")}
              </Button>
              {analysisChoice && (
                <span>
                  {analysisChoice.title} · {analysisChoice.id} · {format.toUpperCase()}
                </span>
              )}
            </div>
            {analysisSourceFingerprint && (
              <details data-testid="analysis-source-fingerprint">
                <summary>{say("查看确切来源与准备摘要", "Inspect exact source and preparation fingerprints")}</summary>
                <dl>
                  <div><dt>{say("数据版本", "Data revision")}</dt><dd>{analysisSourceFingerprint.artifactId} · {analysisSourceFingerprint.revisionId}</dd></div>
                  <div><dt>{say("解析器", "Parser")}</dt><dd>{analysisSourceFingerprint.parser}</dd></div>
                  <div><dt>{say("解析数据摘要", "Parsed data digest")}</dt><dd><code>{analysisSourceFingerprint.digest}</code></dd></div>
                  <div><dt>{say("原件摘要", "Original file digest")}</dt><dd><code>{analysisSourceFingerprint.originalDigest}</code></dd></div>
                  {currentPreparationInspection?.preparedSnapshotDigest && <div><dt>{say("准备快照摘要", "Prepared snapshot digest")}</dt><dd><code>{currentPreparationInspection.preparedSnapshotDigest}</code></dd></div>}
                  {currentPreparationInspection?.confirmationDigest && <div><dt>{say("准备确认摘要", "Preparation confirmation digest")}</dt><dd><code>{currentPreparationInspection.confirmationDigest}</code></dd></div>}
                </dl>
              </details>
            )}
            {analysisPreview && (
              <AnalysisPreparationReview
                preview={analysisPreview}
                prepared={currentPreparationInspection?.prepared}
                groupingSelected={currentAnalysisMethod.variables.group !== null}
                en={en}
              />
            )}
            <div className="kernel-form-grid">
              {currentDatasetInspection?.preview.status === "ready" &&
                currentDatasetInspection.preview.readStatus === "complete" && (
                  <>
                    {(
                      [
                        ["value", "数值变量", "Value variable"],
                        ["subject", "主体标识（可选）", "Subject identifier (optional)"],
                        ["group", "分组变量（可选）", "Group variable (optional)"],
                      ] as const
                    ).map(([key, zh, english]) => (
                      <label key={key}>
                        {say(zh, english)}
                        <select
                          aria-label={say(zh, english)}
                          value={currentAnalysisMethod.variables[key] ?? ""}
                          onChange={(event) => {
                            const value = event.target.value || null;
                            if (key === "subject" && value === null && currentAnalysisMethod.duplicates !== "keep_all") {
                              setDuplicateRuleError(say("无主体标识时不能按主体去重。请先将重复处理改为“保留全部记录”。", "Without a subject identifier, subject-based deduplication is unavailable. Choose “Keep all records” first."));
                              return;
                            }
                            setDuplicateRuleError("");
                            updateAnalysisMethod((current) => ({
                              ...current,
                              variables: { ...current.variables, [key]: value },
                            }));
                          }}
                        >
                          {key !== "value" && (
                            <option value="">
                              {key === "subject"
                                ? say("无主体标识", "No subject identifier")
                                : say("无分组", "No group")}
                            </option>
                          )}
                          {currentDatasetInspection.preview.columns.map((column) => (
                            <option
                              key={column.name}
                              value={column.name}
                              disabled={column.name !== currentAnalysisMethod.variables[key] &&
                                Object.entries(currentAnalysisMethod.variables).some(([otherKey, otherValue]) => otherKey !== key && otherValue === column.name)}
                            >
                              {column.name} · {column.observedType} · {say("数值", "numeric")} {column.numericRows}/{currentDatasetInspection.preview.inputRows ?? 0}
                            </option>
                          ))}
                        </select>
                        {key === "subject" && (
                          <span>{say("原始记录号只用于追踪，不能证明主体身份或观察独立。", "Source row numbers locate records; they do not establish subject identity or independent observations.")}</span>
                        )}
                      </label>
                    ))}
                    <label>
                      {say("变量含义（未知可留空）", "Variable meaning (leave blank if unknown)")}
                      <input
                        aria-label={say("数值变量含义", "Value variable meaning")}
                        value={currentAnalysisMethod.preparation.dictionary.valueMeaning ?? ""}
                        onChange={(event) => { updateAnalysisMethod((current) => ({
                          ...current,
                          preparation: { ...current.preparation, dictionary: { ...current.preparation.dictionary, valueMeaning: event.target.value || null } },
                        })); }}
                      />
                    </label>
                    <label>
                      {say("数值单位（未知可留空）", "Value unit (leave blank if unknown)")}
                      <input
                        aria-label={say("数值单位", "Value unit")}
                        value={currentAnalysisMethod.preparation.dictionary.unit ?? ""}
                        onChange={(event) => { updateAnalysisMethod((current) => ({
                          ...current,
                          preparation: { ...current.preparation, dictionary: { ...current.preparation.dictionary, unit: event.target.value || null } },
                        })); }}
                      />
                    </label>
                    <label>
                      {say("观察单位（未知可留空）", "Observation unit (leave blank if unknown)")}
                      <input
                        aria-label={say("观察单位", "Observation unit")}
                        value={currentAnalysisMethod.preparation.dictionary.observationUnit ?? ""}
                        onChange={(event) => { updateAnalysisMethod((current) => ({
                          ...current,
                          preparation: { ...current.preparation, dictionary: { ...current.preparation.dictionary, observationUnit: event.target.value || null } },
                        })); }}
                      />
                    </label>
                    <label>
                      {say("样本单位（未知可留空）", "Sample unit (leave blank if unknown)")}
                      <input
                        aria-label={say("样本单位", "Sample unit")}
                        value={currentAnalysisMethod.preparation.dictionary.sampleUnit ?? ""}
                        onChange={(event) => { updateAnalysisMethod((current) => ({
                          ...current,
                          preparation: { ...current.preparation, dictionary: { ...current.preparation.dictionary, sampleUnit: event.target.value || null } },
                        })); }}
                      />
                    </label>
                  </>
                )}
            </div>
            {Object.keys(legacyDictionary).length > 0 && (
              <details>
                <summary>{say("查看旧数据字典文本（保留原文，未确认单位）", "Review legacy data dictionary text (preserved, units not inferred)")}</summary>
                <dl>{Object.entries(legacyDictionary).map(([field, definition]) => <div key={field}><dt>{field}</dt><dd>{definition}</dd></div>)}</dl>
              </details>
            )}
            {currentDatasetInspection?.preview.status === "ready" && currentDatasetInspection.preview.readStatus === "complete" && (
              <fieldset>
                <legend>{say("按实际字段指定缺失标记（每行一个精确标记）", "Specify missing markers by actual field (one exact marker per line)")}</legend>
                <p>{say("未列入某字段的值不视为缺失。未被明确标记的非法数值会使准备失败并定位记录，不会静默丢弃。", "Values are missing only when listed for that field. Unmarked invalid numbers fail preparation with record locations; they are never silently discarded.")}</p>
                {currentDatasetInspection.preview.columns.map((column) => (
                  <label key={column.name}>
                    {column.name} · {say("已观察到空缺", "observed missing")}: {column.missingRows}
                    <textarea
                      aria-label={say(`${column.name} 缺失标记`, `${column.name} missing markers`)}
                      value={currentAnalysisMethod.preparation.missingMarkers[column.name]?.join("\n") ?? ""}
                      onChange={(event) => { updateAnalysisMethod((current) => {
                        const markers = { ...current.preparation.missingMarkers }, values = event.target.value.split(/\r?\n/).filter((value) => value.length > 0);
                        if (values.length) markers[column.name] = values;
                        else if (Object.hasOwn(markers, column.name)) {
                          return { ...current, preparation: { ...current.preparation, missingMarkers: Object.fromEntries(Object.entries(markers).filter(([name]) => name !== column.name)) } };
                        }
                        return { ...current, preparation: { ...current.preparation, missingMarkers: markers } };
                      }); }}
                      rows={2}
                    />
                  </label>
                ))}
              </fieldset>
            )}
            <label>
              {say("重复记录处理", "Duplicate handling")}
              <select
                aria-label={say("重复记录处理", "Duplicate handling")}
                value={currentAnalysisMethod.duplicates}
                onChange={(event) => {
                  updateAnalysisMethod((current) => ({
                    ...current,
                    duplicates: event.target.value as AnalysisMethodV2Dto["duplicates"],
                  }));
                  setDuplicateRuleError("");
                }}
              >
                <option value="keep_all">{say("保留全部记录", "Keep all records")}</option>
                <option value="subject_group_value_keep_first" disabled={!currentAnalysisMethod.variables.subject}>
                  {say("主体、分组、数值相同：保留第一条", "Same subject, group and value: keep first")}
                </option>
              </select>
            </label>
            {duplicateRuleError && <p role="alert">{duplicateRuleError}</p>}
            <p>
              {say(
                "普通缺失保留在记录数中，但不参与数值统计。严格转换无法解析的值会定位并阻止准备；本方法不进行插补、因果推断或显著性检验。",
                "Ordinary missing values remain in record counts but do not enter numeric statistics. Unparseable values block preparation with locations; this method does not impute, infer causality or perform significance tests.",
              )}
            </p>
            <div className="kernel-actions">
              <Button
                data-testid="analysis-preview-preparation"
                disabled={!analysisChoice || currentDatasetInspection?.preview.status !== "ready" || currentDatasetInspection.preview.readStatus !== "complete" || !currentAnalysisMethod.variables.value || busy}
                onClick={() => void inspectAnalysisPreparation()}
              >
                {say("预览准备影响", "Preview preparation impact")}
              </Button>
              {preparationReady && (
                <span role="status">
                  {say("源版本与准备快照摘要已绑定。", "Source revision and prepared snapshot digests are bound.")}
                </span>
              )}
            </div>
            {preparationReady && (
              <label data-testid="analysis-confirm-preparation">
                <input
                  type="checkbox"
                  checked={preparationConfirmed}
                  onChange={(event) => { setConfirmed(event.target.checked); }}
                />
                {say(
                  `我已核对实际数据、字段映射、缺失与重复处理，并确认保留 ${prepared?.counts?.retainedRecords ?? 0} 条、排除 ${prepared?.counts?.excludedDuplicateRecords ?? 0} 条。`,
                  `I reviewed the actual data, field mapping, missing-value and duplicate rules, and confirm retaining ${prepared?.counts?.retainedRecords ?? 0} records and excluding ${prepared?.counts?.excludedDuplicateRecords ?? 0}.`,
                )}
              </label>
            )}
            <label>
              {say("执行方式", "Execution mode")}
              <select
                aria-label={say("执行方式", "Execution mode")}
                value={backend}
                onChange={(e) => {
                  setBackend(e.target.value as typeof backend);
                  setConfirmed(false);
                }}
              >
                <option value="trusted_statistics">
                  {say(
                    "运行固定统计算子（本机，无网络）",
                    "Run fixed statistics (local, no network)",
                  )}
                </option>
                <option value="isolated_python">{say("受限 Python / Notebook（执行前验证隔离）", "Isolated Python / Notebook (preflight required)")}</option>
                <option value="export_only">
                  {say(
                    "仅准备脚本与 Notebook，保持未执行",
                    "Prepare script and Notebook only; not executed",
                  )}
                </option>
              </select>
            </label>
            {backend === "isolated_python" && <section aria-label={say("已选执行代码", "Selected execution code")}>
              <p>{say("执行前实测 Windows / Linux x64 单进程隔离；禁止网络、子进程和临时文件，仅提供 Python 标准库。输出限于 /output 下 statistics.json、result.json、result.csv、result.txt 四个槽。Windows 使用 open、io.open 或 pathlib 写入内存输出槽，不支持直接文件系统写入。隔离不可用时拒绝执行。留空则运行上方方法的生成代码。", "Windows / Linux x64 isolation is verified before execution. No network, subprocesses or temporary files; Python standard library only. Output slots under /output: statistics.json, result.json, result.csv, result.txt. On Windows, use open, io.open or pathlib for memory output slots; direct filesystem writes are unavailable. Unavailable isolation refuses execution. Leave blank for the generated method code.")}</p>
              <label>{say("必需输出文件", "Required output file")}<select value={executionOutput} onChange={e=>{setExecutionOutput(e.target.value);setConfirmed(false);}}>{["result.txt","result.json","result.csv","statistics.json"].map(name=><option key={name} value={name}>{name}</option>)}</select></label>
              <label>{say("代码类型", "Code type")}<select value={executionKind} onChange={e=>{setExecutionKind(e.target.value as typeof executionKind);setConfirmed(false);}}><option value="python">Python</option><option value="notebook">Notebook JSON</option></select></label>
              <label>{say("明确选择的完整代码或 Notebook JSON", "Explicit full code or Notebook JSON")}<textarea aria-label={say("明确选择的完整代码或 Notebook JSON", "Explicit full code or Notebook JSON")} value={executionSource} maxLength={131072} onChange={e=>{setExecutionSource(e.target.value);setConfirmed(false);}} /></label>
              <p>{say("Notebook 旧输出不作为执行证据；隐藏代码单元会被拒绝。执行成功不代表科研方法正确。", "Prior Notebook output is not execution evidence; hidden code cells are rejected. Successful execution does not establish scientific validity.")}</p>
            </section>}
          </>
        )}
        {needsProvider && (
          <>
            <label>
              <input
                type="checkbox"
                checked={outbound}
                onChange={(e) => {
                  setOutbound(e.target.checked);
                }}
              />
              {say(
                "允许所选片段发送至此模型连接",
                "Allow selected passages to be sent to this model connection",
              )}
            </label>
            <p>
              {managedPiWorkflow
                ? provider
                  ? say(
                      "将使用上方已配置的受管独立 Pi 连接；内嵌 Provider 不参与此工作流。",
                      "Using the managed standalone Pi connection configured above; the embedded Provider will not be used for this workflow.",
                    )
                  : say(
                      "未配置内嵌 Provider；将使用上方已配置的受管独立 Pi 连接。",
                      "No embedded Provider is configured; using the managed standalone Pi connection configured above.",
                    )
                : executionHost
                  ? say(
                      "所选外部 Host 不可用于此工作流。",
                      "The selected external Host cannot execute this workflow.",
                    )
                  : provider
                    ? `${provider.model} · ${provider.endpoint}`
                    : say(
                        "尚未配置模型连接；可继续整理输入。",
                        "No model connection configured; you can still prepare inputs.",
                      )}
            </p>
          </>
        )}
        {designStepPrefill?.prefill.context.constraints.some((constraint) => constraint.kind === "brief") && (
          <label>
            <input
              type="checkbox"
              checked={briefContextOutbound}
              onChange={(event) => {
                setBriefContextOutbound(event.target.checked);
              }}
            />
            {say(
              "允许将已采纳的 Brief 版本发送给本次执行器",
              "Allow sending the adopted Brief revision to this executor",
            )}
          </label>
        )}
        <details>
          <summary>
            {say("任务总上限与期限", "Total task limits and expiry")}
          </summary>
          <div className="kernel-form-grid">
            {(
              [
                ["requests", "模型请求总次数", "Model requests"],
                ["tools", "工具调用总次数", "Tool calls"],
                [
                  "outputTokens",
                  "每次输出 token 上限",
                  "Output tokens per request",
                ],
                ["candidateBytes", "候选总字节上限", "Total candidate bytes"],
              ] as const
            ).map(([key, zh, english]) => (
              <label key={key}>
                {say(zh, english)}
                <input
                  type="number"
                  min={1}
                  value={budget[key]}
                  onChange={(e) => {
                    setBudget((old) => ({
                      ...old,
                      [key]: Number(e.target.value),
                    }));
                  }}
                />
              </label>
            ))}
            <label>
              {say("有效小时数", "Valid hours")}
              <input
                type="number"
                min={0.1}
                max={24}
                step={0.1}
                value={hours}
                onChange={(e) => {
                  setHours(Number(e.target.value));
                }}
              />
            </label>
          </div>
        </details>
        <Button
          disabled={
            !workflowReady ||
            (kind === "claim_check" &&
              (!mappings.length ||
                !included.length ||
                included.length > 256 ||
                mappings.some(
                  (mapping) =>
                    included.includes(mapping.id) && !mappingValid(mapping),
                ))) ||
            (kind === "screening" &&
              (!confirmed ||
                !selected.length ||
                Object.values(rules).some(
                  (value) => typeof value === "string" && !value.trim(),
                ))) ||
            (kind === "analysis" &&
              (!document ||
                !preparationConfirmed ||
                !currentAnalysisMethod.variables.value ||
                currentDatasetInspection?.preview.status !== "ready" ||
                currentDatasetInspection.preview.readStatus !== "complete"))
          }
          data-testid={kind === "analysis" ? "analysis-create-run" : undefined}
          onClick={() => void create()}
        >
          {say("保存工作流草稿", "Save workflow draft")}
        </Button>
      </fieldset>
      <BibliographyPanel
        projectId={projectId}
        en={en}
        readOnly={readOnly || busy}
        materials={materials}
      />
    </details>
  );
}

export function isWorkflowExecutionAvailable(
  kind: WorkflowInputDto["kind"],
  provider: AgentScopeDto["provider"] | null,
  executionHost: string,
  managedPi: AgentScopeDto["managedPi"] | undefined,
  independent = false,
): boolean {
  if (kind === "analysis") return true;
  if (executionHost === "pi-cli")
    return Boolean(managedPi) && !(kind === "claim_check" && independent);
  if (executionHost) return false;
  return provider !== null;
}

export function addWorkflowExecutionSelection<T extends Record<string, unknown>>(
  input: T,
  kind: WorkflowInputDto["kind"],
  executionHost: string,
  managedPi: AgentScopeDto["managedPi"] | undefined,
  independent = false,
): T | (T & { hostProduct: string; managedPi: NonNullable<AgentScopeDto["managedPi"]> }) {
  if (kind === "analysis" || !executionHost) return input;
  if (executionHost !== "pi-cli" || !managedPi)
    throw Error("workflow_executor_unavailable");
  if (kind === "claim_check" && independent)
    throw Error("workflow_requires_single_agent");
  return { ...input, hostProduct: executionHost, managedPi };
}
