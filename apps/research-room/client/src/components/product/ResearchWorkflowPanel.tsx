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
  type ClaimMappingDto,
  type ScreeningRulesDto,
  type WorkflowInputDto,
} from "../../api/workflow-dto.js";
import { Button } from "../primitives/Button.js";
import { BibliographyPanel } from "./BibliographyPanel.js";
import type { LiteratureInputDto } from "../../api/literature-dto.js";
import type { ResearchDesignStepPrefillDto } from "../../api/research-design-dto.js";

type ResearchWorkflowKind = Extract<WorkflowInputDto["kind"], "claim_check" | "screening" | "analysis">;

interface LoadedMaterial {
  artifactId: string;
  revisionId: string;
  title: string;
  source: MaterialSourceDto;
}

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
      "trusted_statistics",
    );
  const [executionKind,setExecutionKind] = useState<"python"|"notebook">("python");
  const [executionOutput,setExecutionOutput] = useState("result.txt");
  const [executionSource,setExecutionSource] = useState("");
  const [method, setMethod] = useState<AnalysisMethodDto>({
    schemaVersion: "1.0.0",
    id: "descriptive-statistics",
    version: "1.0.0",
    variables: { subject: "subject", group: "group", value: "value" },
    missing: "exclude_value_keep_record",
    duplicates: "subject_group_value_keep_first",
    seed: 0,
  });
  const [dictionary, setDictionary] = useState({
    subject: "",
    group: "",
    value: "",
  });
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
          setMethod(config.method);
          setBackend(config.backend);
          setDictionary({
            subject: config.dataDictionary[config.method.variables.subject] ?? "",
            group: config.dataDictionary[config.method.variables.group] ?? "",
            value: config.dataDictionary[config.method.variables.value] ?? "",
          });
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
    const opinionAnalysis=(event:Event)=>{const detail=(event as CustomEvent<{artifactId?:string;revisionId?:string;format?:"json"|"csv";goal?:string}>).detail;if(!detail.artifactId||!detail.revisionId||!detail.format)return;const exists=materials.artifacts.some(a=>a.id===detail.artifactId&&a.revisions.some(r=>r.id===detail.revisionId&&r.managedMaterial));if(!exists){setError(say("所选分析数据版本已不可用，请重新选择。","The selected analysis data revision is unavailable; choose it again."));return;}setKind("analysis");setSelected([]);setDocument(detail.revisionId);setGoal(detail.goal??"");setFormat(detail.format);setConfirmed(false);setExecutionSource("");setDictionary({subject:"",group:"",value:""});if(panelRef.current){panelRef.current.open=true;panelRef.current.scrollIntoView({block:"start"});}};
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
      if (designStepPrefill) {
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
      } else if (kind === "screening") {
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
      } else {
        if (!key || !confirmed) throw Error("method_confirmation_required");
        workflow = {
          schemaVersion: "1.0.0",
          kind,
          revision: 1,
          config: {
            sourceKey: key,
            format,
            method,
            backend,
            ...(backend === "isolated_python" && executionSource.trim() ? {execution:{kind:executionKind,source:executionSource,expectedArtifacts:[executionOutput],digest:Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(executionSource)))).map(byte=>byte.toString(16).padStart(2,"0")).join("")}} : {}),
            dataDictionary: Object.fromEntries(
              Object.entries(dictionary).map(([key, value]) => [
                method.variables[key as keyof typeof dictionary],
                value,
              ]),
            ),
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
              "此步骤的目标、方法、材料版本和规则已绑定到采纳的设计。要修改它们，请返回“选题与研究设计”编辑候选；此处仍可单独确认外发和任务授权范围。",
              "This step's goal, method, material revisions and rules are bound to the adopted design. Return to Topic and research design to edit the candidate; you can still confirm outbound use and task authorization here.",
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
              disabled={Boolean(designStepPrefill)}
              value={document}
              onChange={(e) => {
                setDocument(e.target.value);
                setMappings([]);
                setLoaded([]);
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
                "固定算子提供计数、去重、缺失、总和、均值和分组汇总。受限执行另行检查实际隔离能力，只执行明确选定的 Python 或 Notebook 可见代码单元；导出模式不执行代码。",
                "Fixed operators provide counts, deduplication, missing values, sums, means and groups. Isolated execution separately verifies OS capabilities and runs explicitly selected Python or visible Notebook code cells. Export mode does not execute code.",
              )}
            </p>
            <label>
              {say("数据格式", "Data format")}
              <select
                aria-label={say("数据格式", "Data format")}
                disabled={Boolean(designStepPrefill)}
                value={format}
                onChange={(e) => {
                  setFormat(e.target.value as typeof format);
                  setConfirmed(false);
                }}
              >
                <option value="json">JSON</option>
                <option value="csv">CSV</option>
              </select>
            </label>
            <div className="kernel-form-grid">
              {(
                [
                  ["subject", "记录主体变量", "Subject variable"],
                  ["group", "分组变量", "Group variable"],
                  ["value", "数值变量", "Value variable"],
                ] as const
              ).map(([key, zh, english]) => (
                <label key={key}>
                  {say(zh, english)}
                  <input
                    disabled={Boolean(designStepPrefill)}
                    value={method.variables[key]}
                    onChange={(e) => {
                      setMethod((old) => ({
                        ...old,
                        variables: { ...old.variables, [key]: e.target.value },
                      }));
                      setConfirmed(false);
                    }}
                  />
                  <span>{say("变量含义和单位", "Meaning and unit")}</span>
                  <input
                    aria-label={say(
                      `${zh}含义和单位`,
                      `${english} meaning and unit`,
                    )}
                    disabled={Boolean(designStepPrefill)}
                    value={dictionary[key]}
                    onChange={(e) => {
                      setDictionary((old) => ({
                        ...old,
                        [key]: e.target.value,
                      }));
                      setConfirmed(false);
                    }}
                  />
                </label>
              ))}
            </div>
            <label>
              {say("重复记录处理", "Duplicate handling")}
              <select
                aria-label={say("重复记录处理", "Duplicate handling")}
                disabled={Boolean(designStepPrefill)}
                value={method.duplicates}
                onChange={(e) => {
                  setMethod((old) => ({
                    ...old,
                    duplicates: e.target
                      .value as AnalysisMethodDto["duplicates"],
                  }));
                  setConfirmed(false);
                }}
              >
                <option value="subject_group_value_keep_first">
                  {say(
                    "主体、分组、数值相同：保留第一条",
                    "Same subject, group and value: keep first",
                  )}
                </option>
                <option value="keep_all">
                  {say("保留全部记录", "Keep all records")}
                </option>
              </select>
            </label>
            <p>
              {say(
                "缺失数值保留在记录数中，不进入均值；此方法不进行因果推断或显著性检验。",
                "Missing values count as records but are excluded from means. This method does not infer causality or perform significance tests.",
              )}
            </p>
            <label>
              {say("执行方式", "Execution mode")}
              <select
                aria-label={say("执行方式", "Execution mode")}
                disabled={Boolean(designStepPrefill)}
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
              <label>{say("必需输出文件", "Required output file")}<select disabled={Boolean(designStepPrefill)} value={executionOutput} onChange={e=>{setExecutionOutput(e.target.value);setConfirmed(false);}}>{["result.txt","result.json","result.csv","statistics.json"].map(name=><option key={name} value={name}>{name}</option>)}</select></label>
              <label>{say("代码类型", "Code type")}<select disabled={Boolean(designStepPrefill)} value={executionKind} onChange={e=>{setExecutionKind(e.target.value as typeof executionKind);setConfirmed(false);}}><option value="python">Python</option><option value="notebook">Notebook JSON</option></select></label>
              <label>{say("明确选择的完整代码或 Notebook JSON", "Explicit full code or Notebook JSON")}<textarea disabled={Boolean(designStepPrefill)} aria-label={say("明确选择的完整代码或 Notebook JSON", "Explicit full code or Notebook JSON")} value={executionSource} maxLength={131072} onChange={e=>{setExecutionSource(e.target.value);setConfirmed(false);}} /></label>
              <p>{say("Notebook 旧输出不作为执行证据；隐藏代码单元会被拒绝。执行成功不代表科研方法正确。", "Prior Notebook output is not execution evidence; hidden code cells are rejected. Successful execution does not establish scientific validity.")}</p>
            </section>}
            <label>
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(e) => {
                  setConfirmed(e.target.checked);
                }}
              />
              {say(
                "我已核对输入版本、变量含义、去重、缺失及方法；保存后还需批准执行范围。",
                "I checked the input revision, variable definitions, duplicates, missing values and method. Execution scope still requires approval after saving.",
              )}
            </label>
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
                !confirmed ||
                Object.values(method.variables).some((v) => !v.trim()) ||
                Object.values(dictionary).some((v) => !v.trim())))
          }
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
