import { useEffect, useMemo, useRef, useState } from "react";
import { researchRoomApi } from "../../api/client.js";
import { decodeBriefView, decodeReviewView, type BriefViewDto, type KernelReviewDto } from "../../api/kernel-dto.js";
import { decodeMaterials, decodeMaterialSource, type MaterialListDto, type MaterialSourceRefDto } from "../../api/material-dto.js";
import { Button } from "../primitives/Button.js";
import {
  decodeResearchDesignDraftInput,
  decodeResearchDesignAdoptionPreview,
  decodeResearchDesignList,
  decodeResearchDesignStepPrefill,
  decodeResearchDesignView,
  projectResearchDesignComparison,
  type ResearchDesignCandidateDto,
  type ResearchDesignComparisonRowDto,
  type ResearchDesignAdoptionPreviewDto,
  type ResearchDesignDraftInputDto,
  type ResearchDesignStepPrefillDto,
  type ResearchDesignViewDto,
} from "../../api/research-design-dto.js";

const emptyDesign = (question: string): ResearchDesignCandidateDto => ({
  researchQuestion: question || "待界定的研究问题",
  researchObject: "待界定：研究对象及纳入边界",
  analysisUnit: "待界定：分析单位",
  proposedClaim: "待检验：暂定主张",
  evidenceTests: {
    supports: ["待补：什么观察或论证会支持该主张"],
    contradicts: ["待补：什么反例或论证会削弱该主张"],
    limits: ["待补：什么条件会限制解释范围"],
  },
  materials: { needed: ["待列出所需材料"], available: [], missing: ["尚未确认材料是否可得"] },
  method: { name: "理论／解释性研究（暂定）", rationale: "先保存问题、论证路径和待补证项；目前没有材料或可运行执行步骤。", conditions: ["需由研究者补充论据、反例和解释边界"], unsupportedReason: "当前没有可运行的理论／解释性执行器；此设计可编辑和审议，不能标为应用内可运行。" },
  steps: [{ id: "theory_review", purpose: "补充命题、论据、反例与解释边界", inputs: [], preconditions: ["研究者补充可核查论据"], outputs: ["论证与反例清单"], workflowKind: null, sourceKeys: [], requiredInputs: ["论据材料"], missingInputs: ["论据材料"], userDecisionsRequired: ["确定解释范围"], workflowConfig: null, briefFieldKeys: ["projectQuestion", "currentTask"] }],
  expectedProducts: ["暂定研究设计与待补证项"],
  alternatives: ["待比较：有真实分歧时再补充替代路径"],
  risks: ["当前没有材料，尚不能核验主张"],
  unknowns: ["材料是否可得尚未知"],
  nonGoals: ["不宣称已完成文献调查或创新性判断"],
  bases: [{ kind: "user_setting", statement: "这是可编辑的暂定设计骨架；未提供来源材料。", citations: [] }],
});
const listText = (items: readonly string[]) => items.join("\n");
const parseList = (value: string) => value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
function basisLabel(kind: ResearchDesignCandidateDto["bases"][number]["kind"], en: boolean) {
  const labels: Record<ResearchDesignCandidateDto["bases"][number]["kind"], [string, string]> = {
    source_fact: ["来源事实", "Source fact"],
    user_setting: ["用户设定", "User setting"],
    model_suggestion: ["模型建议", "Model suggestion"],
    testable_hypothesis: ["待检验假设", "Testable hypothesis"],
  };
  return en ? labels[kind][1] : labels[kind][0];
}

export function ResearchDesignPanel({
  projectId,
  en,
  readOnly,
  onReview,
  onPendingAdoption,
  onLaunchGeneration,
  onLaunchStep,
  onNavigate,
}: {
  projectId: string;
  en: boolean;
  readOnly: boolean;
  onReview: (review: KernelReviewDto) => void;
  onPendingAdoption: (candidateId: string, draftId: string, reviewId: string) => void;
  onLaunchGeneration: (input: ResearchDesignDraftInputDto, base?: { candidateId: string; draftId: string }) => void;
  onLaunchStep: (input: ResearchDesignStepPrefillDto) => void;
  onNavigate: (href: string) => void;
}) {
  const say = (zh: string, english: string) => en ? english : zh;
  const [brief, setBrief] = useState<BriefViewDto>();
  const [materials, setMaterials] = useState<MaterialListDto>({ artifacts: [], candidates: [] });
  const [designs, setDesigns] = useState<ResearchDesignViewDto[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [selectedDraftId, setSelectedDraftId] = useState("");
  const [compareDraftId, setCompareDraftId] = useState("");
  const [question, setQuestion] = useState("");
  const [goal, setGoal] = useState("");
  const [userContext, setUserContext] = useState("");
  const [design, setDesign] = useState<ResearchDesignCandidateDto>();
  const [selectedRevisions, setSelectedRevisions] = useState<string[]>([]);
  const [newDraft, setNewDraft] = useState(true);
  const [showAdoptionPreview, setShowAdoptionPreview] = useState(false);
  const [adoptionPreview, setAdoptionPreview] = useState<ResearchDesignAdoptionPreviewDto>();
  const [outboundPreview, setOutboundPreview] = useState<ResearchDesignDraftInputDto>();
  const [outboundConfirmed, setOutboundConfirmed] = useState(false);
  const [allowDirectionChange, setAllowDirectionChange] = useState(false);
  const [adoptionReason, setAdoptionReason] = useState("");
  const [outboundBase, setOutboundBase] = useState<{ candidateId: string; draftId: string }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const active = useRef(true);
  const dirty = useRef(false);
  const selectedView = useMemo(() => designs.find((item) => item.candidateId === selectedId && (!selectedDraftId || item.draftId === selectedDraftId)), [designs, selectedId, selectedDraftId]);
  const compareView = useMemo(() => designs.find((item) => item.draftId === compareDraftId && item.draftId !== selectedDraftId), [designs, compareDraftId, selectedDraftId]);
  const comparisonRows = useMemo(() => design && compareView ? projectResearchDesignComparison(design, compareView.design) : [], [design, compareView]);

  const load = async () => {
    const [briefView, materialList, list] = await Promise.all([
      researchRoomApi.kernel(projectId, "brief", {}, decodeBriefView),
      researchRoomApi.kernel(projectId, "materials", {}, decodeMaterials),
      researchRoomApi.kernel(projectId, "workflow_research_design_list", {}, decodeResearchDesignList),
    ]);
    if (!active.current) return;
    setBrief(briefView);
    setMaterials(materialList);
    setDesigns(list.designs);
    if (selectedId && !dirty.current) {
      const current = list.designs.find((item) => item.candidateId === selectedId && (!selectedDraftId || item.draftId === selectedDraftId));
      if (current) {
        setSelectedDraftId(current.draftId); setQuestion(current.question); setGoal(current.goal); setUserContext(current.userContext); setDesign(structuredClone(current.design));
      }
    } else if (!selectedId) {
      const first = list.designs.at(0);
      if (first) {
        setSelectedId(first.candidateId);
        setSelectedDraftId(first.draftId);
        setQuestion(first.question);
        setGoal(first.goal);
        setUserContext(first.userContext);
        setDesign(structuredClone(first.design));
        setSelectedRevisions([...new Set(first.design.sourceRefs?.map((source) => source.revisionId) ?? [])]);
        setNewDraft(false);
        dirty.current = false;
      } else {
        setQuestion(briefView.active?.projectQuestion ?? "");
        setGoal(briefView.active?.currentTask ?? "");
        setDesign(emptyDesign(briefView.active?.projectQuestion ?? ""));
        dirty.current = false;
      }
    }
  };
  useEffect(() => {
    active.current = true;
    void load().catch(() => { setError(say("读取设计或现有材料失败。重新读取后可继续；本地内容不会因此改写。", "Could not read designs or current materials. Reload to continue; saved content is unchanged.")); });
    const beforeUnload = (event: BeforeUnloadEvent) => { if (dirty.current) event.preventDefault(); };
    const beforeNavigate = (event: Event) => {
      if (!dirty.current) return;
      event.preventDefault();
      const detail = (event as CustomEvent<{ save?: () => Promise<void>; discard?: () => void } | undefined>).detail;
      if (detail) {
        detail.save = async () => { await save(); if (dirty.current) throw Error("unsaved_design"); };
        detail.discard = () => { dirty.current = false; };
      }
    };
    window.addEventListener("beforeunload", beforeUnload);
    window.addEventListener("sestina-before-navigate", beforeNavigate);
    return () => {
      active.current = false;
      window.removeEventListener("beforeunload", beforeUnload);
      window.removeEventListener("sestina-before-navigate", beforeNavigate);
    };
  }, [projectId]);

  const choices = materials.artifacts.filter((item) => !item.tombstone).flatMap((artifact) => artifact.revisions
    .filter((revision) => revision.managedMaterial !== undefined)
    .map((revision) => ({ artifactId: artifact.id, revisionId: revision.id, title: artifact.title, active: artifact.activeRevisionId === revision.id })));
  const sourceRefsFor = async (revisions: string[]): Promise<MaterialSourceRefDto[]> => {
    const refs: MaterialSourceRefDto[] = [];
    for (const revisionId of revisions) {
      const choice = choices.find((item) => item.revisionId === revisionId);
      if (!choice) throw Error("source_missing");
      const full = await researchRoomApi.kernel(projectId, "material_source", { input: { artifactId: choice.artifactId, revisionId } }, decodeMaterialSource);
      for (const fragment of full.fragments) {
        const exact = await researchRoomApi.kernel(projectId, "material_source", { input: { artifactId: choice.artifactId, revisionId, fragmentId: fragment.id } }, decodeMaterialSource);
        if (!exact.sourceRef) throw Error("source_reference_missing");
        refs.push(exact.sourceRef);
      }
    }
    return refs;
  };
  const mark = () => { dirty.current = true; setShowAdoptionPreview(false); setAdoptionPreview(undefined); setOutboundPreview(undefined); };
  const updateDesign = (change: (current: ResearchDesignCandidateDto) => ResearchDesignCandidateDto) => {
    mark();
    setDesign((current) => current ? change(current) : current);
  };
  const setLineField = (key: "alternatives" | "risks" | "unknowns" | "nonGoals" | "expectedProducts", value: string) => { updateDesign((current) => ({ ...current, [key]: parseList(value) })); };
  const setEvidence = (key: "supports" | "contradicts" | "limits", value: string) => { updateDesign((current) => ({ ...current, evidenceTests: { ...current.evidenceTests, [key]: parseList(value) } })); };
  const withBusy = async (work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true); setError("");
    try { await work(); }
    catch (failure) { if (active.current) setError(`${say("操作未完成。你的文字仍保留，请检查当前版本和所选材料。", "The action did not complete. Your text is retained; check the current version and selected materials.")} (${failure && typeof failure === "object" && "code" in failure ? String(failure.code) : failure instanceof Error ? failure.message : "operation_failed"})`); }
    finally { if (active.current) setBusy(false); }
  };
  const save = async () => {
    if (!design) throw Error("design_missing");
    const refs = await sourceRefsFor(selectedRevisions);
    const stored = { ...design, researchQuestion: question.trim() || design.researchQuestion };
    const requestId = crypto.randomUUID();
    const value = selectedView && !newDraft
      ? await researchRoomApi.kernel(projectId, "workflow_research_design_save", { input: { candidateId: selectedView.candidateId, draftId: selectedView.draftId, requestId, question, goal, userContext, selectedSources: refs, design: stored } }, decodeResearchDesignView)
      : await researchRoomApi.kernel(projectId, "workflow_research_design_create", { input: { requestId, question, goal, userContext, selectedSources: refs, design: stored } }, decodeResearchDesignView);
    const remaining = designs.filter((item) => item.candidateId !== value.candidateId);
    setDesigns([value, ...remaining]); setSelectedId(value.candidateId); setSelectedDraftId(value.draftId); setQuestion(value.question); setGoal(value.goal); setUserContext(value.userContext); setDesign(structuredClone(value.design)); setSelectedRevisions([...new Set(value.design.sourceRefs?.map((source) => source.revisionId) ?? [])]); setNewDraft(false); dirty.current = false; setShowAdoptionPreview(false);
    return value;
  };
  const selectDesign = (view: ResearchDesignViewDto) => {
    if (dirty.current) return;
    setSelectedId(view.candidateId); setSelectedDraftId(view.draftId); setQuestion(view.question); setGoal(view.goal); setUserContext(view.userContext); setDesign(structuredClone(view.design)); setSelectedRevisions([...new Set(view.design.sourceRefs?.map((source) => source.revisionId) ?? [])]); setNewDraft(false); setAdoptionReason(say("采纳当前设计候选。", "Adopt the current design candidate.")); setShowAdoptionPreview(false); setAdoptionPreview(undefined); setOutboundPreview(undefined); setError("");
  };
  const startNew = () => {
    if (dirty.current) return;
    setNewDraft(true); setSelectedId(""); setSelectedDraftId(""); setQuestion(brief?.active?.projectQuestion ?? ""); setGoal(brief?.active?.currentTask ?? ""); setUserContext(""); setSelectedRevisions([]); setDesign(emptyDesign(brief?.active?.projectQuestion ?? "")); setAdoptionReason(""); setShowAdoptionPreview(false); setOutboundPreview(undefined); setError(""); dirty.current = true;
  };
  const saveAndWait = () => withBusy(async () => { await save(); });
  const prepareGeneration = () => withBusy(async () => {
    if (!question.trim() || !goal.trim()) throw Error("question_and_goal_required");
    const saved = dirty.current || !selectedView ? await save() : selectedView;
    const refs = saved.design.sourceRefs ?? [];
    const value = await researchRoomApi.kernel(projectId, "workflow_research_design_draft_input", { input: { question: saved.question, goal: saved.goal, userContext: saved.userContext, selectedSources: refs, outbound: true } }, decodeResearchDesignDraftInput);
    setOutboundBase({ candidateId: saved.candidateId, draftId: saved.draftId });
    setOutboundPreview(value); setOutboundConfirmed(false);
  });
  const launchGeneration = () => {
    if (!outboundPreview || !outboundConfirmed) return;
    onLaunchGeneration(outboundPreview, outboundBase);
  };
  const loadAdoptionPreview = () => withBusy(async () => {
    let current = selectedView;
    if (dirty.current || !current) current = await save();
    const snapshot = await researchRoomApi.kernel(projectId, "workflow_research_design_adoption_preview", { input: { candidateId: current.candidateId, draftId: current.draftId, reason: adoptionReason.trim() || say("采纳当前设计候选。", "Adopt the current design candidate.") } }, decodeResearchDesignAdoptionPreview);
    setAdoptionPreview(snapshot); setShowAdoptionPreview(true); setAllowDirectionChange(false);
  });
  const prepareAdoption = () => withBusy(async () => {
    if (!selectedView || !adoptionPreview) throw Error("adoption_preview_missing");
    if (adoptionPreview.action === "formal_direction_change" && !allowDirectionChange) throw Error("direction_change_required");
    const reason = adoptionReason.trim() || say("采纳当前设计候选。", "Adopt the current design candidate.");
    const reviewView = await researchRoomApi.kernel(projectId, "workflow_research_design_prepare_adoption", { input: { candidateId: selectedView.candidateId, draftId: selectedView.draftId, requestId: crypto.randomUUID(), payloadHash: adoptionPreview.payloadHash, reason } }, decodeReviewView);
    const review = reviewView.review;
    onPendingAdoption(selectedView.candidateId, selectedView.draftId, review.id);
    onReview(review);
  });

  return <section className="kernel-panel research-design-panel" aria-label={say("选题与研究设计", "Topic and research design")} aria-busy={busy}>
    <header>
      <h1 tabIndex={-1}>{say("选题与研究设计", "Topic and research design")}</h1>
      <p>{say("从当前研究问题和你明确选定的材料形成可编辑候选。空缺会保留为未知；只有经你确认并通过既有审议后，设计才进入正式研究简报。", "Build an editable candidate from the current question and the materials you select. Gaps stay unknown; the design enters the formal Brief only after your confirmation through the existing Review.")}</p>
      <p>{say("候选草稿与用户编辑稿会单独保存；模型建议不会自动采纳或更改正式研究问题。", "Candidate drafts and your edits are saved separately; model suggestions do not adopt a design or change the formal research question.")}</p>
    </header>
    {error ? <p role="alert">{error}</p> : null}
    <div className="research-design-columns">
      <aside aria-label={say("已保存的设计候选", "Saved design candidates")}>
        <h2>{say("已保存的设计候选", "Saved design candidates")}</h2>
        <Button variant="quiet" disabled={busy} onClick={() => void withBusy(async () => { await load(); })}>{say("重新读取设计候选", "Reload saved design candidates")}</Button>
        {designs.length ? <ul className="kernel-review-list task-list">{designs.map((item) => {
          const pendingReview = item.pendingReview;
          return <li key={`${item.candidateId}:${item.draftId}`}>
            <div><strong>{item.design.researchQuestion}</strong><p>{item.design.proposedClaim}</p><small>{item.adoption ? say("已通过审议采纳", "Adopted through Review") : pendingReview ? say("等待既有 Review", "Awaiting existing Review") : say("候选草稿", "Candidate draft")} · {item.draftId}</small></div>
            <Button variant="quiet" disabled={busy || dirty.current} onClick={() => { selectDesign(item); }}>{say("打开候选", "Open candidate")}</Button>
            {pendingReview && typeof pendingReview.reviewId === "string" ? <Button variant="quiet" onClick={() => { onNavigate(`/project/reviews/${encodeURIComponent(String(pendingReview.reviewId))}`); }}>{say("继续既有 Review", "Continue existing Review")}</Button> : null}
          </li>;
        })}</ul> : <p>{say("还没有保存的设计。可以先保存无材料的暂定理论设计。", "No design has been saved yet. You can begin with a provisional theory design and no materials.")}</p>}
        <Button disabled={busy || dirty.current} onClick={startNew}>{say("新建设计候选", "New design candidate")}</Button>
      </aside>
      <div className="research-design-editor">
        <fieldset disabled={busy || readOnly || !design}>
          <legend>{say("问题、目标与依据", "Question, goal and context")}</legend>
          <label>{say("研究问题", "Research question")}<textarea aria-label={say("研究问题", "Research question")} rows={3} value={question} onChange={(event) => { mark(); setQuestion(event.target.value); updateDesign((value) => ({ ...value, researchQuestion: event.target.value })); }} /></label>
          <label>{say("研究目标", "Research goal")}<textarea aria-label={say("研究目标", "Research goal")} rows={2} value={goal} onChange={(event) => { mark(); setGoal(event.target.value); }} /></label>
          <label>{say("用户补充设定", "Additional user context")}<textarea aria-label={say("用户补充设定", "Additional user context")} rows={3} value={userContext} onChange={(event) => { mark(); setUserContext(event.target.value); }} /></label>
          <fieldset><legend>{say("明确选定的本地材料版本", "Explicitly selected local material versions")}</legend>
            {choices.length ? choices.map((item) => <label key={item.revisionId} className="research-design-source-choice"><input type="checkbox" checked={selectedRevisions.includes(item.revisionId)} onChange={(event) => { mark(); setSelectedRevisions((old) => event.target.checked ? [...new Set([...old, item.revisionId])] : old.filter((id) => id !== item.revisionId)); }} />{item.title} · {say("版本", "Version")} {item.revisionId}{item.active ? ` · ${say("当前", "current")}` : ` · ${say("历史版本", "historical version")}`}</label>) : <p>{say("目前没有已确认的本地材料版本。不会生成引用或伪称完成文献调查。", "There are no confirmed local material versions yet. No citations will be invented and no literature search will be claimed.")}</p>}
            <p>{say("保存候选会固定当前选择的确切版本；生成新候选时也会将这些版本纳入外发预览。", "Saving fixes these exact versions to the candidate; generating a proposal also includes them in the outbound preview.")}</p>
          </fieldset>
        </fieldset>

        {design ? <>
          <fieldset disabled={busy || readOnly}>
            <legend>{say("可编辑的结构化设计", "Editable structured design")}</legend>
            <label>{say("研究对象与范围", "Research object and scope")}<textarea aria-label={say("研究对象与范围", "Research object and scope")} rows={2} value={design.researchObject} onChange={(event) => { updateDesign((old) => ({ ...old, researchObject: event.target.value })); }} /></label>
            <label>{say("分析单位", "Unit of analysis")}<textarea aria-label={say("分析单位", "Unit of analysis")} rows={2} value={design.analysisUnit} onChange={(event) => { updateDesign((old) => ({ ...old, analysisUnit: event.target.value })); }} /></label>
            <label>{say("拟检验的主张", "Proposed claim to test")}<textarea aria-label={say("拟检验的主张", "Proposed claim to test")} rows={3} value={design.proposedClaim} onChange={(event) => { updateDesign((old) => ({ ...old, proposedClaim: event.target.value })); }} /></label>
            <label>{say("成立条件与方法理由", "Method and conditions")}<input aria-label={say("方法名称", "Method name")} value={design.method.name} onChange={(event) => { updateDesign((old) => ({ ...old, method: { ...old.method, name: event.target.value } })); }} /><textarea aria-label={say("方法理由", "Method rationale")} rows={3} value={design.method.rationale} onChange={(event) => { updateDesign((old) => ({ ...old, method: { ...old.method, rationale: event.target.value } })); }} /><textarea aria-label={say("成立条件", "Method conditions")} rows={3} value={listText(design.method.conditions)} onChange={(event) => { updateDesign((old) => ({ ...old, method: { ...old.method, conditions: parseList(event.target.value) } })); }} /></label>
            {design.method.unsupportedReason ? <label>{say("执行条件未满足", "Execution condition not met")}<textarea aria-label={say("执行条件未满足", "Execution condition not met")} rows={2} value={design.method.unsupportedReason} onChange={(event) => { updateDesign((old) => ({ ...old, method: { ...old.method, unsupportedReason: event.target.value } })); }} /></label> : null}
            <label>{say("什么观察会支持主张（每行一项）", "Observations that would support it (one per line)")}<textarea aria-label={say("支持条件", "Support tests")} rows={3} value={listText(design.evidenceTests.supports)} onChange={(event) => { setEvidence("supports", event.target.value); }} /></label>
            <label>{say("什么观察会反驳主张（每行一项）", "Observations that would contradict it (one per line)")}<textarea aria-label={say("反驳条件", "Contradiction tests")} rows={3} value={listText(design.evidenceTests.contradicts)} onChange={(event) => { setEvidence("contradicts", event.target.value); }} /></label>
            <label>{say("什么条件会限制解释（每行一项）", "Conditions that limit interpretation (one per line)")}<textarea aria-label={say("限制条件", "Limits to interpretation")} rows={3} value={listText(design.evidenceTests.limits)} onChange={(event) => { setEvidence("limits", event.target.value); }} /></label>
            <label>{say("所需材料", "Materials needed")}<textarea aria-label={say("所需材料", "Materials needed")} rows={3} value={listText(design.materials.needed)} onChange={(event) => { updateDesign((old) => ({ ...old, materials: { ...old.materials, needed: parseList(event.target.value) } })); }} /></label>
            <label>{say("已有材料", "Available materials")}<textarea aria-label={say("已有材料", "Available materials")} rows={3} value={listText(design.materials.available)} onChange={(event) => { updateDesign((old) => ({ ...old, materials: { ...old.materials, available: parseList(event.target.value) } })); }} /></label>
            <label>{say("缺失材料", "Missing materials")}<textarea aria-label={say("缺失材料", "Missing materials")} rows={3} value={listText(design.materials.missing)} onChange={(event) => { updateDesign((old) => ({ ...old, materials: { ...old.materials, missing: parseList(event.target.value) } })); }} /></label>
            <label>{say("预期产物（每行一项）", "Expected products (one per line)")}<textarea aria-label={say("预期产物", "Expected products")} rows={3} value={listText(design.expectedProducts)} onChange={(event) => { setLineField("expectedProducts", event.target.value); }} /></label>
            <label>{say("真实替代解释／路径（每行一项）", "Real alternative explanations or paths (one per line)")}<textarea aria-label={say("替代解释", "Alternatives")} rows={3} value={listText(design.alternatives)} onChange={(event) => { setLineField("alternatives", event.target.value); }} /></label>
            <label>{say("风险（每行一项）", "Risks (one per line)")}<textarea aria-label={say("研究风险", "Research risks")} rows={3} value={listText(design.risks)} onChange={(event) => { setLineField("risks", event.target.value); }} /></label>
            <label>{say("未知条件（每行一项）", "Unknown conditions (one per line)")}<textarea aria-label={say("未知条件", "Unknowns")} rows={3} value={listText(design.unknowns)} onChange={(event) => { setLineField("unknowns", event.target.value); }} /></label>
            <label>{say("不研究的范围（每行一项）", "Out of scope (one per line)")}<textarea aria-label={say("不研究的范围", "Non-goals")} rows={3} value={listText(design.nonGoals)} onChange={(event) => { setLineField("nonGoals", event.target.value); }} /></label>
            <label>{say("依据类别与陈述", "Basis type and statement")}<select aria-label={say("依据类别", "Basis type")} value={design.bases[0]?.kind ?? "user_setting"} onChange={(event) => { updateDesign((old) => ({ ...old, bases: old.bases.length ? old.bases.map((basis, index) => index ? basis : { ...basis, kind: event.target.value as typeof basis.kind, citations: event.target.value === "user_setting" ? [] : basis.citations }) : [{ kind: event.target.value as "user_setting", statement: "", citations: [] }] })); }}><option value="user_setting">{say("用户设定", "User setting")}</option><option value="model_suggestion">{say("模型建议", "Model suggestion")}</option><option value="testable_hypothesis">{say("待检验假设", "Testable hypothesis")}</option><option value="source_fact">{say("来源事实（需有实际引用）", "Source fact (requires a verified citation)")}</option></select><textarea aria-label={say("依据陈述", "Basis statement")} rows={3} value={design.bases[0]?.statement ?? ""} onChange={(event) => { updateDesign((old) => ({ ...old, bases: old.bases.length ? old.bases.map((basis, index) => index ? basis : { ...basis, statement: event.target.value }) : [{ kind: "user_setting", statement: event.target.value, citations: [] }] })); }} /></label>
          </fieldset>
          {designs.some((item) => item.draftId !== selectedDraftId) ? (
            <section aria-label={say("比较已保存的设计候选", "Compare saved design candidates")}>
              <h2>{say("比较已保存的设计候选", "Compare saved design candidates")}</h2>
              <p>{say("对照当前编辑稿与另一个已保存候选。对照只展示差异，不会替你选择或修改研究方向。", "Compare the current edits with another saved candidate. This view shows differences only; it does not choose or change the research direction.")}</p>
              <label>
                {say("对照候选", "Candidate to compare")}
                <select aria-label={say("对照候选", "Candidate to compare")} value={compareView?.draftId ?? ""} onChange={(event) => { setCompareDraftId(event.target.value); }}>
                  <option value="">{say("选择一个已保存候选", "Choose a saved candidate")}</option>
                  {designs.filter((item) => item.draftId !== selectedDraftId).map((item) => (
                    <option key={item.draftId} value={item.draftId}>{item.design.researchQuestion} · {item.draftId}</option>
                  ))}
                </select>
              </label>
              {compareView && comparisonRows.length ? (
                <div className="design-comparison">
                  {comparisonRows.map((row) => (
                    <article key={row.key}>
                      <h3>{comparisonLabel(row.key, en)}</h3>
                      <div className="brief-diff">
                        <div><strong>{say("当前编辑稿", "Current edits")}</strong><pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{row.current || say("（空）", "(empty)")}</pre></div>
                        <div><strong>{say("所选候选", "Compared candidate")}</strong><pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{row.compared || say("（空）", "(empty)")}</pre></div>
                      </div>
                    </article>
                  ))}
                </div>
              ) : null}
            </section>
          ) : null}
          <section aria-label={say("设计步骤与运行状态", "Design steps and run status")}>
            <h2>{say("设计步骤与运行状态", "Design steps and run status")}</h2>
            {design.steps.map((step) => {
              const state = selectedView?.steps.find((item) => item.step.id === step.id);
              const readiness = state?.status ?? "waiting_user";
              return <article key={step.id} className="research-design-step">
                <h3>{step.purpose}</h3>
                <p>{say("当前准备状态", "Preparation status")}: {readinessLabel(readiness, en)}{state?.reasons.length ? ` · ${state.reasons.map((reason) => readinessReason(reason, en)).join("；")}` : ""}</p>
                <dl><div><dt>{say("输入", "Inputs")}</dt><dd>{[...step.inputs, ...step.requiredInputs].join("；") || say("无", "None")}</dd></div><div><dt>{say("前置条件", "Preconditions")}</dt><dd>{[...step.preconditions, ...step.missingInputs].join("；") || say("无", "None")}</dd></div><div><dt>{say("产物", "Outputs")}</dt><dd>{step.outputs.join("；")}</dd></div></dl>
                {state?.runs.map((run) => <p key={run.runId}>{say("实际任务", "Actual task")}: {readinessLabel(run.status, en)} · {run.runId} <Button variant="quiet" onClick={() => { onNavigate(`/project/tasks?run=${encodeURIComponent(run.runId)}`); }}>{say("打开任务和结果", "Open task and results")}</Button>{run.resultAvailable ? ` · ${say("已有实际候选产物", "recorded candidate result")}` : ""}</p>)}
                {state?.staleFields.length ? <p>{say("发生变化的依赖字段", "Changed dependencies")}: {state.staleFields.join("、")}</p> : null}
                <details><summary>{say("编辑此步骤", "Edit this step")}</summary>
                  <label>{say("步骤目的", "Step purpose")}<textarea aria-label={say("步骤目的", "Step purpose")} rows={2} value={step.purpose} onChange={(event) => { updateDesign((old) => ({ ...old, steps: old.steps.map((item) => item.id === step.id ? { ...item, purpose: event.target.value } : item) })); }} /></label>
                  <label>{say("步骤输入", "Step inputs")}<textarea aria-label={say("步骤输入", "Step inputs")} rows={2} value={listText(step.inputs)} onChange={(event) => { updateDesign((old) => ({ ...old, steps: old.steps.map((item) => item.id === step.id ? { ...item, inputs: parseList(event.target.value) } : item) })); }} /></label>
                  <label>{say("步骤前置条件", "Step preconditions")}<textarea aria-label={say("步骤前置条件", "Step preconditions")} rows={2} value={listText(step.preconditions)} onChange={(event) => { updateDesign((old) => ({ ...old, steps: old.steps.map((item) => item.id === step.id ? { ...item, preconditions: parseList(event.target.value) } : item) })); }} /></label>
                  <label>{say("步骤产物", "Step outputs")}<textarea aria-label={say("步骤产物", "Step outputs")} rows={2} value={listText(step.outputs)} onChange={(event) => { updateDesign((old) => ({ ...old, steps: old.steps.map((item) => item.id === step.id ? { ...item, outputs: parseList(event.target.value) } : item) })); }} /></label>
                  <label>{say("需补齐的输入", "Missing inputs")}<textarea aria-label={say("需补齐的输入", "Missing inputs")} rows={2} value={listText(step.missingInputs)} onChange={(event) => { updateDesign((old) => ({ ...old, steps: old.steps.map((item) => item.id === step.id ? { ...item, requiredInputs: [...new Set([...item.requiredInputs, ...parseList(event.target.value)])], missingInputs: parseList(event.target.value) } : item) })); }} /></label>
                  <label>{say("需用户判断", "User decisions required")}<textarea aria-label={say("需用户判断", "User decisions required")} rows={2} value={listText(step.userDecisionsRequired)} onChange={(event) => { updateDesign((old) => ({ ...old, steps: old.steps.map((item) => item.id === step.id ? { ...item, userDecisionsRequired: parseList(event.target.value) } : item) })); }} /></label>
                  <p>{say("工作流入口", "Workflow entry")}: {step.workflowKind ?? say("当前能力不支持", "not supported by current capabilities")}</p>
                  {step.workflowConfig ? <details><summary>{say("预填参数（由原工作流编辑器继续核对）", "Prefill configuration (review it in the existing workflow editor)")}</summary><pre>{JSON.stringify(step.workflowConfig, null, 2)}</pre></details> : null}
                  {step.dependsOn?.length ? <p>{say("依赖步骤", "Depends on")}: {step.dependsOn.join(", ")}</p> : null}
                  <p>{say("关联简报字段", "Linked Brief fields")}: {step.briefFieldKeys.join(", ")}</p>
                </details>
                <Button disabled={busy || readOnly || !selectedView?.adoption || readiness !== "ready" || !step.workflowKind} onClick={() => void withBusy(async () => {
                  if (!selectedView) throw Error("candidate_missing");
                  const prepared = await researchRoomApi.kernel(projectId, "workflow_research_design_prepare_step", { input: { candidateId: selectedView.candidateId, draftId: selectedView.draftId, stepId: step.id, generation: 1 } }, decodeResearchDesignStepPrefill);
                  onLaunchStep(prepared);
                })}>{say("按此设计准备任务", "Prepare task from this design")}</Button>
                {state?.runs.length && readiness === "ready" && step.workflowKind ? <Button disabled={busy || readOnly || !selectedView?.adoption} onClick={() => void withBusy(async () => {
                  if (!selectedView) throw Error("candidate_missing");
                  const generations = state.runs.flatMap((run) => {
                    const match = /^design-step:[^:]+:[^:]+:[^:]+:([1-9]\d*)$/.exec(run.requestId);
                    if (!match) return [];
                    const generation = Number(match[1]);
                    return Number.isSafeInteger(generation) ? [generation] : [];
                  });
                  const generation = Math.max(0, ...generations) + 1;
                  const prepared = await researchRoomApi.kernel(projectId, "workflow_research_design_prepare_step", { input: { candidateId: selectedView.candidateId, draftId: selectedView.draftId, stepId: step.id, generation } }, decodeResearchDesignStepPrefill);
                  onLaunchStep(prepared);
                })}>{say("再次执行此步骤（创建新运行）", "Run this step again (create a new run)")}</Button> : null}
              </article>;
            })}
          </section>
          <section aria-label={say("来源与引用", "Sources and citations")}>
            <h2>{say("来源与引用", "Sources and citations")}</h2>
            {selectedView?.design.sourceRefs?.length ? <ul>{selectedView.design.sourceRefs.map((source) => <li key={`${source.artifactId}:${source.revisionId}:${source.fragmentId}`}><a href={`/project/materials?artifact=${encodeURIComponent(source.artifactId)}&revision=${encodeURIComponent(source.revisionId)}&fragment=${encodeURIComponent(source.fragmentId)}`} onClick={(event) => { event.preventDefault(); onNavigate(event.currentTarget.href); }}>{source.artifactId} · {source.revisionId} · {source.fragmentId} · {source.locator.kind} {source.locator.start}–{source.locator.end}</a></li>)}</ul> : <p>{say("尚无来源材料；此候选不会伪称引用或完成调查。", "No source material is attached; this candidate does not claim citations or a completed literature search.")}</p>}
            {design.bases.map((basis, index) => <article key={`${basis.kind}-${index}`}><strong>{basisLabel(basis.kind, en)}</strong><p>{basis.statement}</p>{basis.citations.map((citation, citationIndex) => {
              const source = selectedView?.design.sourceRefs?.find((item) => `${item.artifactId}:${item.revisionId}:${item.fragmentId}` === citation.sourceKey);
              return <p key={citationIndex}><q>{citation.quote}</q>{source ? <a href={`/project/materials?artifact=${encodeURIComponent(source.artifactId)}&revision=${encodeURIComponent(source.revisionId)}&fragment=${encodeURIComponent(source.fragmentId)}`} onClick={(event) => { event.preventDefault(); onNavigate(event.currentTarget.href); }}>{say("阅读引用所在的准确来源位置", "Open the exact cited source location")}</a> : null} · UTF-16 {citation.start}–{citation.end}</p>;
            })}</article>)}
          </section>
        </> : null}
        <div className="research-design-actions">
          <Button disabled={busy || readOnly || !question.trim() || !goal.trim()} onClick={() => void saveAndWait()}>{say("保存候选与编辑稿", "Save candidate and edits")}</Button>
          <Button disabled={busy || readOnly || !question.trim() || !goal.trim()} onClick={() => void prepareGeneration()}>{say("生成设计候选", "Generate design candidate")}</Button>
          <Button disabled={busy || readOnly || !selectedView || !brief} onClick={() => void loadAdoptionPreview()}>{say("预览并准备 Brief 审议", "Preview and prepare Brief Review")}</Button>
        </div>
        <label>{say("本次采纳理由", "Reason for this adoption")}<textarea aria-label={say("本次采纳理由", "Reason for this adoption")} rows={3} value={adoptionReason} onChange={(event) => { setAdoptionReason(event.target.value); setShowAdoptionPreview(false); setAdoptionPreview(undefined); }} /></label>
        <p>{say("此理由将随确切 Brief 预览哈希进入既有 Review。", "This reason is included in the exact Brief preview hash and carried into the existing Review.")}</p>
        {outboundPreview ? <section aria-label={say("模型外发确认", "Model outbound confirmation")}>
          <h2>{say("发送给模型前核对确切上下文", "Review the exact context before sending it to the model")}</h2>
          <dl><div><dt>{say("研究问题", "Research question")}</dt><dd>{outboundPreview.workflow.config.question}</dd></div><div><dt>{say("目标", "Goal")}</dt><dd>{outboundPreview.workflow.config.goal}</dd></div><div><dt>{say("简报版本", "Brief version")}</dt><dd>{outboundPreview.workflow.config.briefVersionId ?? say("无正式简报版本", "No formal Brief version")}</dd></div><div><dt>{say("用户补充设定", "User context")}</dt><dd>{outboundPreview.workflow.config.userContext || say("未补充", "None supplied")}</dd></div><div><dt>{say("来源版本", "Source versions")}</dt><dd>{outboundPreview.sources.map((source) => `${source.artifactId}/${source.revisionId}/${source.fragmentId}`).join("\n") || say("无来源材料", "No sources selected")}</dd></div></dl>
          <label><input type="checkbox" checked={outboundConfirmed} onChange={(event) => { setOutboundConfirmed(event.target.checked); }} />{say("我已核对这次将发送的问题、目标、用户设定和确切材料版本。之后仍需在任务中核对权限与执行授权。", "I reviewed the question, goal, user context and exact material versions for this request. Task permissions and execution still require separate review.")}</label>
          <Button disabled={!outboundConfirmed} onClick={launchGeneration}>{say("继续到现有任务授权", "Continue to existing task authorization")}</Button>
        </section> : null}
        {showAdoptionPreview && selectedView && brief && adoptionPreview ? <section className="brief-preview" aria-label={say("研究简报修改预览", "Research Brief change preview")}>
          <h2>{say("对当前研究简报的完整修改预览", "Full preview of changes to the current Research Brief")}</h2>
          <p>{adoptionPreview.action === "formal_direction_change" ? say("研究问题发生变化，将通过 formal_direction_change 在同一 Review 更新关联设计字段。", "The research question changes. formal_direction_change will update its linked design fields in the same Review.") : adoptionPreview.action === "initialize_brief" ? say("当前没有正式简报，将通过现有 Brief 初始化 Review 创建第一版。", "There is no formal Brief yet. The existing initialize Brief Review will create the first version.") : say("将通过 patch_brief 更新设计字段，并保留未涉及的现有决定与边界。", "patch_brief will update design fields while retaining existing decisions and boundaries outside this change.")}</p>
          {adoptionPreview.action === "formal_direction_change" ? <label><input type="checkbox" checked={allowDirectionChange} onChange={(event) => { setAllowDirectionChange(event.target.checked); }} />{say("我确认这是正式研究问题变更。", "I confirm this is a formal research-question change.")}</label> : null}
          {Object.entries({ ...(adoptionPreview.before ?? {}), ...adoptionPreview.after }).map(([key]) => <article key={key}><h3>{key}</h3><div className="brief-diff"><div><strong>{say("修改前", "Before")}</strong><pre>{JSON.stringify(adoptionPreview.before?.[key] ?? null, null, 2)}</pre></div><div><strong>{say("修改后", "After")}</strong><pre>{JSON.stringify(adoptionPreview.after[key] ?? null, null, 2)}</pre></div></div></article>)}
          <p>{say("预览哈希", "Preview hash")}: {adoptionPreview.payloadHash}</p>
          <p>{say("模型不会执行采纳。下一步将打开既有 Review；可信确认和提交回执仍由你完成。", "The model cannot adopt this design. The next step opens the existing Review; you make the trusted confirmation and commit that produces the receipt.")}</p>
          <Button variant="primary" disabled={busy || readOnly || !adoptionReason.trim() || adoptionPreview.action === "formal_direction_change" && !allowDirectionChange} onClick={() => void prepareAdoption()}>{say("保存并打开既有 Review", "Save and open existing Review")}</Button>
        </section> : null}
      </div>
    </div>
  </section>;
}

function readinessLabel(status: string, en: boolean) {
  const labels: Record<string, [string, string]> = {
    ready: ["可准备启动", "Ready to prepare"],
    waiting_material: ["等待材料", "Waiting for materials"],
    waiting_user: ["等待用户判断", "Waiting for your decision"],
    waiting_dependency: ["等待前置任务", "Waiting for a prerequisite"],
    unsupported: ["当前能力不支持", "Unsupported by current capabilities"],
    stale: ["输入已变化，需复核", "Inputs changed; recheck required"],
    completed: ["实际任务已完成", "Actual task completed"],
    running: ["实际任务运行中", "Actual task running"],
    unknown: ["实际执行状态未知", "Actual execution status unknown"],
    failed: ["实际任务失败", "Actual task failed"],
    draft: ["任务草稿", "Task draft"],
    authorized: ["已授权", "Authorized"],
  };
  const pair = labels[status] ?? [status, status];
  return en ? pair[1] : pair[0];
}

function readinessReason(reason: string, en: boolean) {
  const exact: Record<string, [string, string]> = {
    "A newer material revision is active.": ["已有更新的材料版本。", "A newer material revision is active."],
    "The exact selected material revision is unavailable.": ["无法取得所选的确切材料版本。", "The exact selected material revision is unavailable."],
    "A Brief field used by this step changed after adoption.": ["采纳后，此步骤依赖的研究简报字段已变化。", "A Brief field used by this step changed after adoption."],
    "Adopt this design through Review before preparing a task.": ["请先通过 Review 采纳此设计，再准备任务。", "Adopt this design through Review before preparing a task."],
    "No supported in-app workflow is assigned to this step.": ["此步骤没有对应的应用内工作流。", "No supported in-app workflow is assigned to this step."],
    "A required source is not attached to this design.": ["此设计尚未关联必需来源。", "A required source is not attached to this design."],
    "The analysis input and method configuration are not available.": ["分析输入或方法配置尚不可用。", "The analysis input and method configuration are not available."],
    "A directly required step is stale or has no matching completed result for this adopted design.": ["直接依赖的步骤已过期，或没有与此采纳设计匹配的已完成结果。", "A directly required step is stale or has no matching completed result for this adopted design."],
  };
  const translated = exact[reason];
  if (translated) return en ? translated[1] : translated[0];
  const requiredInput = /^Required input is missing: (.*)\.$/.exec(reason);
  if (requiredInput && !en) return "缺少必需输入：" + (requiredInput[1] ?? "") + "。";
  return reason;
}

function comparisonLabel(key: ResearchDesignComparisonRowDto["key"], en: boolean) {
  const labels: Record<ResearchDesignComparisonRowDto["key"], [string, string]> = {
    question: ["研究问题", "Research question"],
    object: ["研究对象", "Research object"],
    analysisUnit: ["分析单位", "Unit of analysis"],
    claim: ["拟检验的主张", "Proposed claim"],
    method: ["方法与成立条件", "Method and conditions"],
    materialGaps: ["材料需求与缺口", "Material needs and gaps"],
    risksAndUnknowns: ["风险与未知", "Risks and unknowns"],
    steps: ["研究步骤", "Research steps"],
    sourceVersions: ["确切来源版本", "Exact source revisions"],
  };
  return en ? labels[key][1] : labels[key][0];
}
