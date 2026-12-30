import { useEffect, useRef, useState } from "react";
import { researchRoomApi } from "../../api/client.js";
import type { KernelReviewDto } from "../../api/kernel-dto.js";
import type { AnalysisTableJoinOriginalMethodDto } from "../../api/analysis-table-join-dto.js";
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
  analysisDictionaryForSave,
  type AnalysisMethodDto,
  type AnalysisMethodV2Dto,
  type AnalysisWelchMethodDto,
  type AnalysisOlsMethodDto,
  type AnalysisPreparationPreviewDto,
  decodeAnalysisPreparationPreview,
  type ClaimMappingDto,
  type ScreeningRulesDto,
  type WorkflowInputDto,
} from "../../api/workflow-dto.js";
import { Button } from "../primitives/Button.js";
import { BibliographyPanel } from "./BibliographyPanel.js";
import { LiteratureRegisterPanel } from "./LiteratureRegisterPanel.js";
import type { LiteratureInputDto } from "../../api/literature-dto.js";
import type { ResearchDesignStepPrefillDto } from "../../api/research-design-dto.js";
import type { OpinionResearchTaskPrefill } from "./opinion-task-handoff.js";
import { AnalysisPreparationReview } from "./AnalysisPreparationReview.js";
import { AnalysisTableJoinPanel } from "./AnalysisTableJoinPanel.js";
import { OlsMethodEditor, blankOlsMethod, olsConditionsReady } from "./OlsMethodEditor.js";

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
        variables: method.id === "ols-hc3" ? { subject: null, group: null, value: "" } : { ...method.variables },
        duplicates: method.duplicates,
        seed: method.seed,
        ...(method.id === "welch-two-sample" ? { preparation: method.preparation } : {}),
      };

function readAnalysisPreparation(
  projectId: string,
  dataset: { artifactId: string; revisionId: string; format: "csv" | "json" },
  method?: AnalysisMethodDto,
  signal?: AbortSignal,
) {
  return researchRoomApi.kernel(projectId, "workflow_analysis_preview", {
    input: { ...dataset, ...(method ? { method } : {}) },
  }, decodeAnalysisPreparationPreview, signal);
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
  opinionPrefill,
  opinionPrefillReady = false,
  onOpinionPrefillApplied,
  originalAnalysis,
  onCreated,
  onReview,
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
  opinionPrefill?: OpinionResearchTaskPrefill;
  opinionPrefillReady?: boolean;
  onOpinionPrefillApplied?: (prefill: OpinionResearchTaskPrefill) => void;
  originalAnalysis?: {
    runId: string;
    config: AnalysisTableJoinOriginalMethodDto;
    onBack: () => void;
  };
  onCreated: (run: AgentRunDto) => void;
  onReview: (review: KernelReviewDto) => void;
}) {
  const say = (zh: string, english: string) => (en ? english : zh);
  const original = originalAnalysis?.config;
  const panelRef = useRef<HTMLDetailsElement>(null);
  const originalSummary = useRef<HTMLElement>(null);
  const [kind, setKind] = useState<ResearchWorkflowKind>(original ? "analysis" : "claim_check");
  const [selected, setSelected] = useState<string[]>([]),
    [document, setDocument] = useState(original?.table.revisionId ?? "");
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
  const [format, setFormat] = useState<"json" | "csv">(original?.format ?? "json"),
    [backend, setBackend] = useState<"trusted_statistics" | "export_only" | "isolated_python">(
      original?.backend ?? "isolated_python",
    );
  const [executionKind,setExecutionKind] = useState<"python"|"notebook">("python");
  const [executionOutput,setExecutionOutput] = useState("result.txt");
  const [executionSource,setExecutionSource] = useState("");
  const [method, setMethod] = useState<AnalysisMethodDto>(() => original?.method ?? blankAnalysisMethod());
  const [analysisMethodKind, setAnalysisMethodKind] = useState<"descriptive-statistics" | "welch-two-sample" | "ols-hc3">("descriptive-statistics");
  const [olsMethod, setOlsMethod] = useState<AnalysisOlsMethodDto>(blankOlsMethod);
  const [referenceGroup, setReferenceGroup] = useState("");
  const [comparisonGroup, setComparisonGroup] = useState("");
  const [independenceRationale, setIndependenceRationale] = useState("");
  const [groupMeaning, setGroupMeaning] = useState("");
  const [independenceConfirmed, setIndependenceConfirmed] = useState(false);
  const [legacyDictionary, setLegacyDictionary] = useState<Record<string, string>>(original?.dataDictionary ?? {});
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
  const [loadingOriginalPreparation, setLoadingOriginalPreparation] = useState(Boolean(original));
  const [originalPreparationError, setOriginalPreparationError] = useState(false);
  const dirty = useRef(false),
    alive = useRef(true),
    userEdited = useRef(false),
    lastOpinionAttempt = useRef<OpinionResearchTaskPrefill | undefined>(undefined),
    latestMaterials = useRef(materials),
    appliedOpinion = useRef(onOpinionPrefillApplied);
  latestMaterials.current = materials;
  appliedOpinion.current = onOpinionPrefillApplied;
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
    if (original) return;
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
          setAnalysisMethodKind(config.method.id);
          if (config.method.id === "ols-hc3") { setOlsMethod(config.method); setIndependenceConfirmed(true); }
          if (config.method.id === "welch-two-sample") {
            setReferenceGroup(config.method.comparison.referenceGroup);
            setComparisonGroup(config.method.comparison.comparisonGroup);
            setIndependenceRationale(config.method.independence.rationale);
            setGroupMeaning(config.dataDictionary[config.method.variables.group] ?? "");
            setIndependenceConfirmed(true);
          }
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
    window.addEventListener("sestina-workflow-prefill",prefill);
    return()=>{window.removeEventListener("sestina-workflow-prefill",prefill);};
  },[projectId,materials,designStepPrefill,original]);
  useEffect(() => {
    if (!original) return;
    originalSummary.current?.focus();
    const controller = new AbortController();
    const dataset = { artifactId: original.table.artifactId, revisionId: original.table.revisionId, format: original.format };
    const datasetKey = JSON.stringify(dataset);
    setLoadingOriginalPreparation(true);
    void readAnalysisPreparation(projectId, dataset, original.method, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      if (result.source.artifactId !== dataset.artifactId || result.source.revisionId !== dataset.revisionId)
        throw Error("invalid_workflow_projection");
      setDatasetInspection(result);
      setDatasetInspectionKey(datasetKey);
      setPreparationInspection(result);
      setPreparationInspectionKey(JSON.stringify({ dataset: datasetKey, method: original.method }));
    }).catch(() => {
      if (!controller.signal.aborted) setOriginalPreparationError(true);
    }).finally(() => {
      if (!controller.signal.aborted) setLoadingOriginalPreparation(false);
    });
    return () => { controller.abort(); };
  }, [projectId, original]);
  useEffect(() => {
    if (!opinionPrefill || !opinionPrefillReady || lastOpinionAttempt.current === opinionPrefill) return;
    const request = opinionPrefill;
    lastOpinionAttempt.current = request;
    if (panelRef.current) { panelRef.current.open = true; panelRef.current.scrollIntoView({ block: "start" }); }
    let active = true, finished = false;
    const isActive = () => active;
    const fail = (message: string) => { if (active) { finished = true; setError(message); } };
    const draftMessage = en
      ? "This workflow has unsaved edits. Save or discard them, then retry from the opinion."
      : "此工作流有未保存的编辑。请保存或放弃后，从意见重新预填。";
    const unavailableMessage = en
      ? "A selected material revision is unavailable. Check the source and retry from the opinion."
      : "所选材料版本已不可用。请核对来源后，从意见重新预填。";
    const exists = (ref: { artifactId: string; revisionId: string }) => latestMaterials.current.artifacts.some(
      artifact => !artifact.tombstone && artifact.id === ref.artifactId && artifact.revisions.some(
        revision => revision.id === ref.revisionId && revision.managedMaterial,
      ),
    );
    if (readOnly || designStepPrefill) {
      fail(en ? "This workflow cannot accept opinion inputs in its current state." : "当前工作流状态无法接收意见预填。");
    } else if (userEdited.current) {
      fail(draftMessage);
    } else if (request.kind === "analysis") {
      if (!exists(request.material)) fail(unavailableMessage);
      else {
        setKind("analysis"); setSelected([]); setDocument(request.material.revisionId); setGoal(request.goal);
        setFormat(request.material.format); setMethod(blankAnalysisMethod()); setAnalysisMethodKind("descriptive-statistics");
        setLegacyDictionary({}); setDatasetInspection(undefined); setPreparationInspection(undefined);
        setOutbound(false); setBriefContextOutbound(false); setConfirmed(false); setExecutionSource(""); setError("");
        finished = true;
        appliedOpinion.current?.(request);
      }
    } else {
      void (async () => {
        const input = request.input;
        const workflow = input.workflow;
        if (workflow.kind !== "claim_check") throw Error("invalid_workflow_projection");
        if (!input.materials.every(exists)) throw Error("source_missing");
        const document = input.materials.find(material => material.fragmentIds.some(
          fragment => `${material.artifactId}:${material.revisionId}:${fragment}` === workflow.config.document,
        ));
        if (!document) throw Error("invalid_workflow_projection");
        const sources: LoadedMaterial[] = [];
        for (const material of input.materials) {
          const source = await researchRoomApi.kernel(projectId, "material_source", { input: { artifactId: material.artifactId, revisionId: material.revisionId } }, decodeMaterialSource);
          sources.push({ artifactId: material.artifactId, revisionId: material.revisionId, title: source.material.name, source });
        }
        if (!isActive()) return;
        if (userEdited.current) { fail(draftMessage); return; }
        if (!input.materials.every(exists)) { fail(unavailableMessage); return; }
        setKind("claim_check"); setGoal(input.question ?? ""); setDocument(document.revisionId);
        setSelected(input.materials.filter(material => material !== document).map(material => material.revisionId)); setLoaded(sources);
        setMappings(workflow.config.mappings); setIncluded(workflow.config.mappings.map(mapping => mapping.id));
        setOutbound(false); setBriefContextOutbound(false); setConfirmed(false); setMappingPage(0); setError("");
        finished = true;
        appliedOpinion.current?.(request);
      })().catch((error: unknown) => {
        fail(error instanceof Error && error.message === "source_missing"
          ? unavailableMessage
          : `${en ? "Claim prefill failed; check source dependencies and retry from the opinion." : "预填核查未完成；请核对来源后从意见重试。"} (${error instanceof Error ? error.message : "operation_failed"})`);
      });
    }
    return () => {
      active = false;
      if (!finished && lastOpinionAttempt.current === request) lastOpinionAttempt.current = undefined;
    };
  }, [opinionPrefill, opinionPrefillReady, projectId, readOnly, designStepPrefill, en]);
  useEffect(() => {
    alive.current = true;
    const leave = (event: Event) => {
      if (!dirty.current && !userEdited.current) return;
      event.preventDefault();
      const detail = (
        event as CustomEvent<{ discard?: () => void } | undefined>
      ).detail;
      if (detail)
        detail.discard = () => {
          dirty.current = false;
          userEdited.current = false;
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
      a.revisions.flatMap((r, index) => {
        if (!r.managedMaterial) return [];
        return [{
          id: r.id,
          artifactId: a.id,
          title: a.title,
          version: a.revisions.length > 1 ? index + 1 : undefined,
          current: r.id === a.activeRevisionId,
          tableJoin: Boolean(r.managedMaterial.tableJoin),
        }];
      }),
    );
  const analysisChoice = choices.find((choice) => choice.id === document);
  const analysisDatasetKey = analysisChoice
    ? JSON.stringify({ artifactId: analysisChoice.artifactId, revisionId: analysisChoice.id, format })
    : "";
  const currentDatasetInspection = datasetInspectionKey === analysisDatasetKey
    ? datasetInspection
    : undefined;
  const currentAnalysisMethod = v2AnalysisMethod(method);
  const welch = analysisMethodKind === "welch-two-sample";
  const ols = analysisMethodKind === "ols-hc3";
  const dictionary = currentAnalysisMethod.preparation.dictionary;
  const welchConditionsReady = Boolean(
    currentAnalysisMethod.variables.group &&
    referenceGroup.trim() && comparisonGroup.trim() && referenceGroup !== comparisonGroup &&
    dictionary.valueMeaning?.trim() && dictionary.unit?.trim() && dictionary.observationUnit?.trim() && dictionary.sampleUnit?.trim() &&
    groupMeaning.trim() && new TextEncoder().encode(groupMeaning.trim()).byteLength <= 2048 && independenceConfirmed && independenceRationale.trim(),
  );
  const effectiveAnalysisMethod: AnalysisMethodV2Dto | AnalysisWelchMethodDto | AnalysisOlsMethodDto = ols ? olsMethod : welch
    ? {
        ...currentAnalysisMethod,
        id: "welch-two-sample", version: "1.0.0", duplicates: "keep_all", seed: 0,
        variables: { ...currentAnalysisMethod.variables, group: currentAnalysisMethod.variables.group ?? "" },
        preparation: { ...currentAnalysisMethod.preparation, dictionary: {
          valueMeaning: dictionary.valueMeaning ?? "", unit: dictionary.unit ?? "",
          observationUnit: dictionary.observationUnit ?? "", sampleUnit: dictionary.sampleUnit ?? "",
        } },
        comparison: { referenceGroup, comparisonGroup },
        independence: { design: "independent", rationale: independenceRationale },
        algorithm: "sestina-welch/1.0.0",
      }
    : currentAnalysisMethod;
  const currentPreparationKey = analysisDatasetKey
    ? JSON.stringify({ dataset: analysisDatasetKey, method: effectiveAnalysisMethod })
    : "";
  const currentPreparationInspection = preparationInspectionKey === currentPreparationKey
    ? preparationInspection
    : undefined;
  const prepared = currentPreparationInspection?.prepared;
  const preparationCountsMatch = (() => {
    if (!prepared) return false;
    if (ols) {
      const flow = prepared.ols;
      return flow?.originalRecords === currentPreparationInspection.preview.inputRows && flow.validRows + flow.jointExcludedRows === flow.originalRecords;
    }
    const counts = prepared.counts;
    return counts !== null && currentPreparationInspection.preview.inputRows === counts.originalRecords &&
      counts.retainedRecords + counts.excludedDuplicateRecords === counts.originalRecords &&
      counts.retainedValidValues + counts.retainedMissingValues === counts.retainedRecords;
  })();
  const preparationReady = Boolean(
    (!welch || welchConditionsReady) && (!ols || olsConditionsReady(olsMethod, independenceConfirmed)) &&
    prepared?.status === "ready" &&
    currentPreparationInspection?.preview.status === "ready" &&
    currentPreparationInspection.preview.readStatus === "complete" &&
    preparationCountsMatch &&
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
    const dataset = { artifactId: choice.artifactId, revisionId: choice.id, format };
    const result = await readAnalysisPreparation(projectId, dataset);
    setDatasetInspection(result);
    setDatasetInspectionKey(JSON.stringify(dataset));
    setPreparationInspection(undefined);
    setPreparationInspectionKey("");
    setConfirmed(false);
  });
  const inspectAnalysisPreparation = () => run(async () => {
    const choice = choices.find((item) => item.id === document);
    if (!choice) throw Error("analysis_source_required");
    const dataset = { artifactId: choice.artifactId, revisionId: choice.id, format };
    const selectedMethod = effectiveAnalysisMethod,
      requestKey = JSON.stringify({
        dataset: JSON.stringify(dataset),
        method: selectedMethod,
      });
    const result = await readAnalysisPreparation(projectId, dataset, selectedMethod);
    setPreparationInspection(result);
    setPreparationInspectionKey(requestKey);
    setOriginalPreparationError(false);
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
          methodV2 = effectiveAnalysisMethod,
          preparedWorkflow = designStepPrefill?.prefill.workflow;
        if (!primary || !key || !preparationConfirmed || inspection?.prepared?.status !== "ready" ||
          inspection.source.artifactId !== primary.artifactId ||
          inspection.source.revisionId !== primary.revisionId ||
          inspection.source.digest !== primary.source.material.parsed.digest ||
          inspection.source.originalDigest !== primary.source.material.original.digest ||
          inspection.source.parser !== primary.source.material.parser ||
          !inspection.confirmationDigest || !inspection.preparedSnapshotDigest ||
          (methodV2.id === "ols-hc3"
            ? ![methodV2.variables.outcome, ...methodV2.variables.predictors].every(field => inspection.preview.columns.some(column => column.name === field))
            : methodV2.variables.value === "" || !inspection.preview.columns.some((column) => column.name === methodV2.variables.value)))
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
            ...((!welch && !ols && backend === "isolated_python" && executionSource.trim())
              ? {execution:{kind:executionKind,source:executionSource,expectedArtifacts:[executionOutput],digest:Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(executionSource)))).map(byte=>byte.toString(16).padStart(2,"0")).join("")}}
              : !welch && !ols && oldConfig?.execution ? { execution: oldConfig.execution } : {}),
            dataDictionary: analysisDictionaryForSave(methodV2, groupMeaning, oldConfig?.dataDictionary ?? legacyDictionary),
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
      userEdited.current = false;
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
      ? say("Windows 独立 Pi 1.12.0 · 受管多步", "Windows standalone Pi 1.12.0 · managed multi-step")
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
    <details id={original ? undefined : "research-workflow-inputs"} className="kernel-workflow-panel" ref={panelRef}
      open={original ? true : undefined} data-testid={original ? "table-join-analysis-preparation" : undefined}>
      <summary ref={original ? originalSummary : undefined}>
        {original ? say("沿用原方法准备新分析", "Prepare a new analysis using the original method") : say(
          "科研工作流：引用核查、资料筛选与数据分析",
          "Research workflows: citation checking, screening and analysis",
        )}
      </summary>
      {originalAnalysis && (
        <>
          <dl className="table-join-impact-pair">
            <div><dt>{say("原 Run", "Original run")}</dt><dd>{originalAnalysis.runId}</dd></div>
            <div><dt>{say("新派生表版本", "New derived table revision")}</dt><dd>{originalAnalysis.config.table.revisionId}</dd></div>
          </dl>
          <Button variant="quiet" disabled={busy} data-testid="table-join-return-results" onClick={originalAnalysis.onBack}>
            {say("返回原结果", "Return to the original result")}
          </Button>
          {loadingOriginalPreparation && <p role="status">{say("正在为新表生成准备快照…", "Preparing a snapshot for the new table…")}</p>}
          {originalPreparationError && <p className="inline-error" role="alert">{say(
            "无法重新生成准备快照。请检查新派生表，或通过下方的预览重试。",
            "Could not prepare a new snapshot. Check the new derived table or retry using the preview controls below.",
          )}</p>}
        </>
      )}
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
      <fieldset disabled={busy || readOnly || loadingOriginalPreparation} onChangeCapture={() => { userEdited.current = true; }}>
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
            disabled={Boolean(designStepPrefill ?? original)}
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
        {kind === "analysis" && !designStepPrefill && !original && !readOnly && (
          <AnalysisTableJoinPanel projectId={projectId} materials={materials} en={en} onReview={onReview} />
        )}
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
              disabled={Boolean(original) || (Boolean(designStepPrefill) && kind !== "analysis")}
              value={document}
              onChange={(e) => {
                setDocument(e.target.value);
                if (kind === "analysis" && choices.some((choice) => choice.id === e.target.value && choice.tableJoin))
                  setFormat("csv");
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
                  {c.title}{c.version && ` · v${c.version}`} ·{" "}
                  {c.current
                    ? say("当前版本", "Current revision")
                    : say("历史版本", "Historical revision")}
                  {kind === "analysis" && c.tableJoin ? say(" · 派生表", " · Derived table") : ""}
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
                  {c.title}{c.version && ` · v${c.version}`} ·{" "}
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
            <label>
              {say("分析方法", "Analysis method")}
              <select aria-label={say("分析方法", "Analysis method")} value={analysisMethodKind} disabled={Boolean(original)} onChange={(event) => {
                const next = event.target.value as typeof analysisMethodKind;
                setAnalysisMethodKind(next);
                setPreparationInspection(undefined);
                setConfirmed(false);
                if (next === "welch-two-sample" || next === "ols-hc3") {
                  setBackend("isolated_python");
                  setExecutionSource("");
                  setMethod((old) => ({ ...v2AnalysisMethod(old), duplicates: "keep_all" }));
                }
              }}>
                <option value="descriptive-statistics">{say("描述统计", "Descriptive statistics")}</option>
                <option value="welch-two-sample">{say("Welch 两独立组均值差", "Welch independent two-group mean difference")}</option>
                <option value="ols-hc3">{say("多元线性回归 OLS＋HC3", "Multiple linear regression OLS + HC3")}</option>
              </select>
            </label>
            <p>
              {ols ? say("多列完整案例准备后执行固定版本的 OLS＋HC3；每次运行均需确切准备确认及执行批准。", "Prepare complete cases across selected fields, then run the fixed OLS + HC3 method. Every run requires exact preparation confirmation and execution approval.") : welch ? say(
                "本方法固定比较组 − 参照组，双侧检验零差值，报告 95% 置信区间；不加权、不自动切换检验。先预览数据，再明确选择组别与研究适用性。",
                "This method reports comparison minus reference, a two-sided zero-difference test and a 95% confidence interval. It is unweighted and does not switch tests automatically. Inspect the data, then explicitly choose groups and assess suitability.",
              ) : say(
                "描述统计 v2 在均值、总和与计数外，提供最小值、最大值、中位数和按 n−1 定义的样本标准差。先完整预览所选数据版本，再映射实际字段、查看准备影响并确认。预览仅在本机进行；正式运行仍由既有 Run、Grant 与批准流程控制。",
                "Descriptive statistics v2 adds minimum, maximum, median and sample standard deviation using n−1 to counts, sum and mean. Fully preview the selected data revision, map its actual columns, review preparation impact and confirm. Preview stays local; execution still follows the existing Run, Grant and approval flow.",
              )}
            </p>
            <label>
              {say("数据格式", "Data format")}
              <select
                aria-label={say("数据格式", "Data format")}
                value={format}
                disabled={Boolean(original)}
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
            {ols && currentDatasetInspection?.preview.status === "ready" && <OlsMethodEditor method={olsMethod} columns={currentDatasetInspection.preview.columns} en={en} confirmed={independenceConfirmed} onConfirmed={value => { setIndependenceConfirmed(value); setConfirmed(false); }} onChange={value => { setOlsMethod(value); setPreparationInspection(undefined); setPreparationInspectionKey(""); setConfirmed(false); }} />}
            {!ols && <div className="kernel-form-grid">
              {currentDatasetInspection?.preview.status === "ready" &&
                currentDatasetInspection.preview.readStatus === "complete" && (
                  <>
                    {(
                      [
                        ["value", "数值变量", "Value variable"],
                        ["subject", "主体标识（可选）", "Subject identifier (optional)"],
                        ["group", welch ? "分组变量（必选）" : "分组变量（可选）", welch ? "Group variable (required)" : "Group variable (optional)"],
                      ] as const
                    ).map(([key, zh, english]) => (
                      <label key={key}>
                        {say(zh, english)}
                        <select
                          aria-label={say(zh, english)}
                          value={currentAnalysisMethod.variables[key] ?? ""}
                          disabled={Boolean(original)}
                          onChange={(event) => {
                            const value = event.target.value || null;
                            if (key === "subject" && value === null && currentAnalysisMethod.duplicates !== "keep_all") {
                              setDuplicateRuleError(say("无主体标识时不能按主体去重。请先将重复处理改为“保留全部记录”。", "Without a subject identifier, subject-based deduplication is unavailable. Choose “Keep all records” first."));
                              return;
                            }
                            setDuplicateRuleError("");
                            if (welch && key === "group" && value !== currentAnalysisMethod.variables.group) setGroupMeaning("");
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
                                : welch ? say("请选择分组变量", "Select a group variable") : say("无分组", "No group")}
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
                      {welch ? say("变量含义（必填）", "Variable meaning (required)") : say("变量含义（未知可留空）", "Variable meaning (leave blank if unknown)")}
                      <input
                        aria-label={say("数值变量含义", "Value variable meaning")}
                        value={currentAnalysisMethod.preparation.dictionary.valueMeaning ?? ""}
                        readOnly={Boolean(original)}
                        onChange={(event) => { updateAnalysisMethod((current) => ({
                          ...current,
                          preparation: { ...current.preparation, dictionary: { ...current.preparation.dictionary, valueMeaning: event.target.value || null } },
                        })); }}
                      />
                    </label>
                    <label>
                      {welch ? say("数值单位（必填）", "Value unit (required)") : say("数值单位（未知可留空）", "Value unit (leave blank if unknown)")}
                      <input
                        aria-label={say("数值单位", "Value unit")}
                        value={currentAnalysisMethod.preparation.dictionary.unit ?? ""}
                        readOnly={Boolean(original)}
                        onChange={(event) => { updateAnalysisMethod((current) => ({
                          ...current,
                          preparation: { ...current.preparation, dictionary: { ...current.preparation.dictionary, unit: event.target.value || null } },
                        })); }}
                      />
                    </label>
                    <label>
                      {welch ? say("观察单位（必填）", "Observation unit (required)") : say("观察单位（未知可留空）", "Observation unit (leave blank if unknown)")}
                      <input
                        aria-label={say("观察单位", "Observation unit")}
                        value={currentAnalysisMethod.preparation.dictionary.observationUnit ?? ""}
                        readOnly={Boolean(original)}
                        onChange={(event) => { updateAnalysisMethod((current) => ({
                          ...current,
                          preparation: { ...current.preparation, dictionary: { ...current.preparation.dictionary, observationUnit: event.target.value || null } },
                        })); }}
                      />
                    </label>
                    <label>
                      {welch ? say("样本单位（必填）", "Sample unit (required)") : say("样本单位（未知可留空）", "Sample unit (leave blank if unknown)")}
                      <input
                        aria-label={say("样本单位", "Sample unit")}
                        value={currentAnalysisMethod.preparation.dictionary.sampleUnit ?? ""}
                        readOnly={Boolean(original)}
                        onChange={(event) => { updateAnalysisMethod((current) => ({
                          ...current,
                          preparation: { ...current.preparation, dictionary: { ...current.preparation.dictionary, sampleUnit: event.target.value || null } },
                        })); }}
                      />
                    </label>
                  </>
                )}
            </div>}
            {welch && <fieldset>
              <legend>{say("两组方向与适用性", "Two-group direction and suitability")}</legend>
              <label>{say("分组变量含义（必填）", "Group variable meaning (required)")}<textarea aria-label={say("分组变量含义", "Group variable meaning")} value={groupMeaning} maxLength={2048} onChange={(event) => { setGroupMeaning(event.target.value); setConfirmed(false); }} rows={2} /></label>
              {new TextEncoder().encode(groupMeaning.trim()).byteLength > 2048 && <p role="alert">{say("分组变量含义不能超过 2048 个 UTF-8 字节。", "Group variable meaning must fit within 2048 UTF-8 bytes.")}</p>}
              <p>{say("输入数据中的确切组别值；未选择的组将列入排除计数。结果方向固定为比较组减参照组。", "Enter the exact group values from the data. Other groups are counted as excluded. The direction is comparison minus reference.")}</p>
              <label>{say("参照组（确切值）", "Reference group (exact value)")}<input aria-label={say("参照组（确切值）", "Reference group (exact value)")} value={referenceGroup} onChange={(event) => { setReferenceGroup(event.target.value); setConfirmed(false); }} /></label>
              <label>{say("比较组（确切值）", "Comparison group (exact value)")}<input aria-label={say("比较组（确切值）", "Comparison group (exact value)")} value={comparisonGroup} onChange={(event) => { setComparisonGroup(event.target.value); setConfirmed(false); }} /></label>
              <label>{say("独立性判断依据（研究者填写）", "Independence assessment rationale (researcher)")}<textarea aria-label={say("独立性判断依据", "Independence assessment rationale")} value={independenceRationale} onChange={(event) => { setIndependenceRationale(event.target.value); setConfirmed(false); }} rows={3} /></label>
              <label><input type="checkbox" checked={independenceConfirmed} onChange={(event) => { setIndependenceConfirmed(event.target.checked); setConfirmed(false); }} />{say("我判断两个样本相互独立，且没有已知配对、重复测量或聚类设计。", "I judge the two samples independent, with no known pairing, repeated measurements or clustering.")}</label>
              <p>{say("这是研究者判断，不是系统证明。提供主体标识时将检查最终纳入样本中的重复或跨组单位；不提供时无法检查重复单位。完整重复行检查不证明独立性。", "This is a researcher judgment, not a system proof. A supplied subject identifier is checked for repeated or cross-group units among included observations; without one, repeated units cannot be checked. Exact-row checks do not establish independence.")}</p>
            </fieldset>}
            {Object.keys(legacyDictionary).length > 0 && (
              <details>
                <summary>{original ? say("查看沿用的数据字典", "View the inherited data dictionary") : say("查看旧数据字典文本（保留原文，未确认单位）", "Review legacy data dictionary text (preserved, units not inferred)")}</summary>
                <dl>{Object.entries(legacyDictionary).map(([field, definition]) => <div key={field}><dt>{field}</dt><dd>{definition}</dd></div>)}</dl>
              </details>
            )}
            {!ols && currentDatasetInspection?.preview.status === "ready" && currentDatasetInspection.preview.readStatus === "complete" && (
              <fieldset>
                <legend>{say("按实际字段指定缺失标记（每行一个精确标记）", "Specify missing markers by actual field (one exact marker per line)")}</legend>
                <p>{say("未列入某字段的值不视为缺失。未被明确标记的非法数值会使准备失败并定位记录，不会静默丢弃。", "Values are missing only when listed for that field. Unmarked invalid numbers fail preparation with record locations; they are never silently discarded.")}</p>
                {currentDatasetInspection.preview.columns.map((column) => (
                  <label key={column.name}>
                    {column.name} · {say("已观察到空缺", "observed missing")}: {column.missingRows}
                    <textarea
                      aria-label={say(`${column.name} 缺失标记`, `${column.name} missing markers`)}
                      value={currentAnalysisMethod.preparation.missingMarkers[column.name]?.join("\n") ?? ""}
                      readOnly={Boolean(original)}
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
            {!welch && !ols && <label>
              {say("重复记录处理", "Duplicate handling")}
              <select
                aria-label={say("重复记录处理", "Duplicate handling")}
                value={currentAnalysisMethod.duplicates}
                disabled={Boolean(original)}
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
            </label>}
            {duplicateRuleError && <p role="alert">{duplicateRuleError}</p>}
            <p>
              {ols ? say("完整案例样本、逐字段缺失和联合排除将在准备预览中核对。执行固定包含截距；不自动改模型。", "Review the complete-case sample, per-field missingness and joint exclusions in the preparation preview. The model always includes an intercept and never changes automatically.") : welch ? say(
                "所选两组中缺失数值不参与检验；未选组计入准备影响。无法解析的数值会阻断准备。样本独立性和研究解释仍由研究者判断。",
                "Missing values in the selected groups are excluded from the test; other groups are counted in preparation impact. Invalid numbers block preparation. Independence and interpretation remain researcher judgments.",
              ) : say(
                "普通缺失保留在记录数中，但不参与数值统计。严格转换无法解析的值会定位并阻止准备；本方法不进行插补、因果推断或显著性检验。",
                "Ordinary missing values remain in record counts but do not enter numeric statistics. Unparseable values block preparation with locations; this method does not impute, infer causality or perform significance tests.",
              )}
            </p>
            <div className="kernel-actions">
              <Button
                data-testid="analysis-preview-preparation"
                disabled={!analysisChoice || currentDatasetInspection?.preview.status !== "ready" || currentDatasetInspection.preview.readStatus !== "complete" || (ols ? !olsConditionsReady(olsMethod, independenceConfirmed) : !currentAnalysisMethod.variables.value) || (welch && !welchConditionsReady) || busy}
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
                {ols ? say(`我已核对确切 Y／X 映射与顺序、单位、完整案例规则、样本变化及独立观测假设，并确认本次准备快照。`, `I reviewed the exact Y/X mapping and order, units, complete-case rules, sample changes and independence assumption, and confirm this preparation snapshot.`) : welch ? say(
                  `我已核对两组方向、准备规则及排除数量：选择 ${prepared?.counts?.selectedRows ?? 0} 条，其他组 ${prepared?.counts?.unselectedRows ?? 0} 条。`,
                  `I reviewed the group direction, preparation rules and exclusions: ${prepared?.counts?.selectedRows ?? 0} selected records and ${prepared?.counts?.unselectedRows ?? 0} other-group records.`,
                ) : say(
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
                disabled={Boolean(original) || welch || ols}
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
            {(welch || ols) && <p>{say("此受管方法只在验证隔离的 Python 环境中执行固定代码；无法替换为任意代码。", "This managed method runs fixed code only in a verified isolated Python environment; arbitrary code cannot replace it.")}</p>}
            {backend === "isolated_python" && !welch && !ols && <section aria-label={say("已选执行代码", "Selected execution code")}>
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
                (ols ? !olsConditionsReady(olsMethod, independenceConfirmed) : !currentAnalysisMethod.variables.value) ||
                currentDatasetInspection?.preview.status !== "ready" ||
                currentDatasetInspection.preview.readStatus !== "complete"))
          }
          data-testid={kind === "analysis" ? "analysis-create-run" : undefined}
          onClick={() => void create()}
        >
          {say("保存工作流草稿", "Save workflow draft")}
        </Button>
      </fieldset>
      {!original && <><BibliographyPanel
        projectId={projectId}
        en={en}
        readOnly={readOnly || busy}
        materials={materials}
      />
      <LiteratureRegisterPanel projectId={projectId} en={en} readOnly={readOnly || busy} /></>}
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
