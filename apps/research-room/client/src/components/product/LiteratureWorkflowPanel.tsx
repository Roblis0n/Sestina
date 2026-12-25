import { useEffect, useRef, useState } from "react";
import { researchRoomApi } from "../../api/client.js";
import {
  decodeAgentRun,
  type AgentRunDto,
  type AgentScopeDto,
} from "../../api/agent-dto.js";
import {
  decodeBriefView,
  decodeLocalJson,
  requireLocalValue,
} from "../../api/kernel-dto.js";
import {
  decodeMaterialSource,
  type MaterialListDto,
} from "../../api/material-dto.js";
import {
  decodeWorkflowResults,
  type WorkflowResultsDto,
  type WorkflowInputDto,
} from "../../api/workflow-dto.js";
import { decodeMatrixSelection, type MatrixSelectionRowDto, type
  LiteratureInputDto,
} from "../../api/literature-dto.js";
import type { ResearchDesignStepPrefillDto } from "../../api/research-design-dto.js";
import type { OpinionLiteratureTaskPrefill } from "./opinion-task-handoff.js";
import { decodeLiteratureRegister, type RegisterPreparationDto } from "../../api/literature-register-dto.js";
import { LiteraturePreparationSummary } from "./LiteraturePreparationSummary.js";
import { Button } from "../primitives/Button.js";

export function LiteratureWorkflowPanel({
  projectId,
  en,
  readOnly,
  materials,
  executionHost,
  managedPi,
  runs,
  designStepPrefill,
  opinionPrefill,
  opinionPrefillReady = false,
  onOpinionPrefillApplied,
  onCreated,
}: {
  projectId: string;
  en: boolean;
  readOnly: boolean;
  materials: MaterialListDto;
  executionHost: string;
  managedPi: AgentScopeDto["managedPi"] | undefined;
  runs: AgentRunDto[];
  designStepPrefill?: ResearchDesignStepPrefillDto;
  opinionPrefill?: OpinionLiteratureTaskPrefill;
  opinionPrefillReady?: boolean;
  onOpinionPrefillApplied?: (prefill: OpinionLiteratureTaskPrefill) => void;
  onCreated: (r: AgentRunDto) => void;
}) {
  const say = (zh: string, english: string) => (en ? english : zh);
  const [kind, setKind] = useState<"evidence_matrix" | "literature_draft">(
      "evidence_matrix",
    ),
    [question, setQuestion] = useState(""),
    [purpose, setPurpose] = useState(""),
    [selected, setSelected] = useState<string[]>([]),
    [scopes, setScopes] = useState<Record<string, string>>({}),
    [screening, setScreening] = useState(""),
    [screened, setScreened] = useState<WorkflowResultsDto>(),
    [matrix, setMatrix] = useState(""),
    [entries, setEntries] = useState<MatrixSelectionRowDto[]>([]),
    [entryIds, setEntryIds] = useState<string[]>([]),
    [confirmed, setConfirmed] = useState(false),
    [outbound, setOutbound] = useState(false),
    [briefContextOutbound, setBriefContextOutbound] = useState(false),
    [preview, setPreview] = useState<LiteratureInputDto>(),
    [registerPreparation, setRegisterPreparation] = useState<RegisterPreparationDto>(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [requests, setRequests] = useState(16);
  const root = useRef<HTMLDetailsElement>(null),
    pending = useRef<{
      key: string;
      requestId: string;
      validUntil: string;
    } | null>(null),
    dirty = useRef(false),
    userEdited = useRef(false),
    lastOpinionAttempt = useRef<OpinionLiteratureTaskPrefill | undefined>(undefined),
    latestMaterials = useRef(materials),
    appliedOpinion = useRef(onOpinionPrefillApplied);
  latestMaterials.current = materials;
  appliedOpinion.current = onOpinionPrefillApplied;
  dirty.current = Boolean(selected.length || matrix || purpose);
  const choices = materials.artifacts
    .filter((a) => !a.tombstone)
    .flatMap((a) =>
      a.revisions
        .filter((r) => r.managedMaterial)
        .map((r) => ({
          artifactId: a.id,
          revisionId: r.id,
          title: a.title,
          current: a.activeRevisionId === r.id,
          material: requireLocalValue(r.managedMaterial),
        })),
    );
  useEffect(() => {
    let active = true;
    void researchRoomApi
      .kernel(projectId, "brief", {}, decodeBriefView)
      .then((b) => {
        if (active)
          setQuestion((old) => old || (b.active?.projectQuestion ?? ""));
      })
      .catch(() => {
        if (active)
          setError(
            say(
              "当前研究问题未能读取，请手动填写。",
              "The current research question could not be read; enter it manually.",
            ),
          );
      });
    return () => {
      active = false;
    };
  }, [projectId]);
  useEffect(() => {
    if (!designStepPrefill || !["evidence_matrix", "literature_draft"].includes(designStepPrefill.prefill.workflow.kind)) return;
    const workflow = designStepPrefill.prefill.workflow;
    const config = workflow.config as Record<string, unknown>;
    setKind(workflow.kind as "evidence_matrix" | "literature_draft");
    setRegisterPreparation(undefined);
    setQuestion(typeof config.question === "string" ? config.question : "");
    setPurpose(typeof config.extractionGoal === "string" ? config.extractionGoal : designStepPrefill.prefill.goal);
    setSelected([...new Set(designStepPrefill.prefill.materials.map((material) => material.revisionId))]);
    setOutbound(false);
    setBriefContextOutbound(false);
    setConfirmed(false);
    setPreview(undefined);
    if (workflow.kind === "evidence_matrix") {
      const config = workflow.config;
      setScreening(typeof config.screeningRunId === "string" ? config.screeningRunId : "");
      const supplied = Array.isArray(config.materials) ? config.materials : [];
      const nextScopes: Record<string, string> = {};
      for (const raw of supplied) {
        if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
        const item = raw as Record<string, unknown>;
        if (typeof item.revisionId !== "string") continue;
        nextScopes[item.revisionId] = typeof item.providedScope === "string" ? item.providedScope : "unknown";
      }
      setScopes(nextScopes);
    }
    if (root.current) { root.current.open = true; root.current.scrollIntoView({ block: "start" }); }
  }, [designStepPrefill]);
  useEffect(() => {
    if (!opinionPrefill || !opinionPrefillReady || lastOpinionAttempt.current === opinionPrefill) return;
    lastOpinionAttempt.current = opinionPrefill;
    if (root.current) { root.current.open = true; root.current.scrollIntoView({ block: "start" }); }
    if (readOnly || designStepPrefill) {
      setError(en ? "This workflow cannot accept opinion inputs in its current state." : "当前工作流状态无法接收意见预填。");
      return;
    }
    if (userEdited.current) {
      setError(en ? "This workflow has unsaved edits. Save or discard them, then retry from the opinion." : "此工作流有未保存的编辑。请保存或放弃后，从意见重新预填。");
      return;
    }
    const exists = (ref: { artifactId: string; revisionId: string }) => latestMaterials.current.artifacts.some(
      artifact => !artifact.tombstone && artifact.id === ref.artifactId && artifact.revisions.some(
        revision => revision.id === ref.revisionId && revision.managedMaterial,
      ),
    );
    if (!opinionPrefill.evidence.every(exists)) {
      setError(en ? "A selected material revision is unavailable. Check the source and retry from the opinion." : "所选材料版本已不可用。请核对来源后，从意见重新预填。");
      return;
    }
    setRegisterPreparation(undefined); setKind("evidence_matrix"); setQuestion(opinionPrefill.question);
    setPurpose(en ? "Add literature evidence for the author-confirmed opinion; verify scope before starting." : "根据作者确认的意见补充文献证据；开始前核对范围。");
    setSelected([...new Set(opinionPrefill.evidence.map(ref => ref.revisionId))]);
    setScopes({}); setScreening(""); setMatrix(""); setEntries([]); setEntryIds([]);
    setPreview(undefined); setConfirmed(false); setOutbound(false); setBriefContextOutbound(false); setError("");
    appliedOpinion.current?.(opinionPrefill);
  }, [opinionPrefill, opinionPrefillReady, readOnly, designStepPrefill, en]);
  useEffect(() => {
    const choose = (event: Event) => {
      const ref = (
        event as CustomEvent<{ artifactId: string; revisionId: string }>
      ).detail;
      if (designStepPrefill && choices.some((choice) => choice.artifactId === ref.artifactId && choice.revisionId === ref.revisionId && choice.material.authorMatrix)) {
        setError(say("作者矩阵综述仅接收所选行及必要来源；请返回普通文献入口准备，不能附加设计步骤的额外上下文。", "Author-matrix synthesis accepts selected rows and necessary sources only. Use the regular literature entry; additional design-step context cannot be attached."));
        return;
      }
      setKind("literature_draft");
      setRegisterPreparation(undefined);
      setMatrix(ref.revisionId);
      setEntries([]);
      setPreview(undefined);
      setConfirmed(false);
      if (root.current) {
        root.current.open = true;
        root.current.scrollIntoView({ block: "start" });
      }
    };
    const leave = (e: Event) => {
      if (dirty.current || userEdited.current) {
        e.preventDefault();
        const d = (e as CustomEvent<{ discard?: () => void } | undefined>)
          .detail;
        if (d)
          d.discard = () => {
            dirty.current = false;
            userEdited.current = false;
          };
      }
    };
    const registerPrefill = (event: Event) => {
      const id = (event as CustomEvent<{ preparationId?: string }>).detail.preparationId;
      if (!id) return;
      if (designStepPrefill) {
        setError(say("当前为已采纳设计的绑定步骤；请返回普通文献入口后接续清单准备。", "This is a bound step from an adopted design. Return to the regular literature entry to continue a register preparation."));
        return;
      }
      void researchRoomApi.kernel(projectId, "workflow_register_read", { input: { offset: 0, limit: 20 } }, decodeLiteratureRegister).then((view) => {
        const preparation = view.preparations.find((item) => item.id === id);
        if (preparation?.state !== "current") throw Error("register_preparation_stale");
        setRegisterPreparation(preparation);
        setKind("evidence_matrix"); setQuestion(preparation.question); setPurpose(preparation.extractionGoal);
        setSelected(preparation.materials.map((material) => material.revisionId));
        const supplied = (preparation.workflow.config as { materials?: { revisionId: string; providedScope: string }[] }).materials ?? [];
        setScopes(Object.fromEntries(supplied.map((item) => [item.revisionId, item.providedScope])));
        setScreening(""); setMatrix(""); setPreview(undefined); setConfirmed(false); setOutbound(false); setError("");
        if (root.current) { root.current.open = true; root.current.scrollIntoView({ block: "start" }); }
      }).catch((e: unknown) => { setError(`${say("无法接续已保存准备，请重新核对来源。", "Cannot continue the saved preparation; recheck its sources.")} (${e instanceof Error ? e.message : "operation_failed"})`); });
    };
    window.addEventListener("sestina-literature-select", choose);
    window.addEventListener("sestina-register-literature-prefill", registerPrefill);
    window.addEventListener("sestina-before-navigate", leave);
    return () => {
      window.removeEventListener("sestina-literature-select", choose);
      window.removeEventListener("sestina-register-literature-prefill", registerPrefill);
      window.removeEventListener("sestina-before-navigate", leave);
    };
  }, [choices, say, projectId, designStepPrefill]);
  const reset = () => {
    setPreview(undefined);
    setConfirmed(false);
  };
  const act = async (work: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (e) {
      setError(
        `${say("操作未完成，选择与输入已保留。请核对当前来源和范围。", "The operation did not complete; selections and input are retained. Check current sources and scope.")} (${e && typeof e === "object" && "code" in e ? String(e.code) : e instanceof Error ? e.message : "operation_failed"})`,
      );
    } finally {
      setBusy(false);
    }
  };
  const loadScreening = () =>
    act(async () => {
      const data = await researchRoomApi.kernel(
        projectId,
        "workflow_read",
        { input: { runId: screening, offset: 0, limit: 100 } },
        decodeWorkflowResults,
      );
      setScreened(data);
      const decisions = new Map(
        data.decisions.map((d) => [String(d.rowId), String(d.decision)]),
      );
      const run = runs.find((r) => r.id === screening);
      setSelected(
        run?.scope.materials
          .filter((m) => decisions.get(m.artifactId) === "include")
          .map((m) => m.revisionId) ?? [],
      );
      reset();
    });
  const decisionLabel = (artifactId: string) => {
    const decision = screened?.decisions
      .filter((d) => d.rowId === artifactId)
      .at(-1)?.decision;
    return decision === "include"
      ? say("用户已纳入", "User included")
      : decision === "exclude"
        ? say("用户已排除", "User excluded")
        : decision === "withdraw"
          ? say("用户已撤回决定", "Decision withdrawn")
          : say(
              "待用户裁定（模型候选不等于纳入）",
              "Awaiting user decision (a model candidate is not inclusion)",
            );
  };
  const inspect = () =>
    act(async () => {
      if (registerPreparation) {
        const view = await researchRoomApi.kernel(projectId, "workflow_register_read", { input: { offset: 0, limit: 20 } }, decodeLiteratureRegister);
        const current = view.preparations.find((item) => item.id === registerPreparation.id);
        if (current?.state !== "current") throw Error("register_preparation_stale");
        setRegisterPreparation(current);
        setPreview({ workflow: current.workflow, materials: current.materials.map((material) => ({ ...material, outbound })) });
        return;
      }
      if (designStepPrefill) {
        if (designStepPrefill.prefill.workflow.kind !== kind) throw Error("design_workflow_changed");
        setPreview({
          workflow: designStepPrefill.prefill.workflow,
          materials: designStepPrefill.prefill.materials.map((material) => ({ ...material, outbound })),
        });
        return;
      }
      if (kind === "literature_draft") {
        const choice = choices.find((c) => c.revisionId === matrix);
        if (!choice) throw Error("matrix_missing");
        const p = (await researchRoomApi.kernel(
          projectId,
          "workflow_literature_input",
          {
            input: {
              matrix: { artifactId: choice.artifactId, revisionId: matrix },
              entryIds,
              question,
              section: purpose,
              outbound,
            },
          },
          decodeLocalJson,
        )) as unknown as LiteratureInputDto;
        setPreview(p);
      } else {
        const selections = [];
        for (const revisionId of selected) {
          const c = choices.find((c) => c.revisionId === revisionId);
          if (!c) throw Error("source_missing");
          const s = await researchRoomApi.kernel(
            projectId,
            "material_source",
            { input: { artifactId: c.artifactId, revisionId } },
            decodeMaterialSource,
          );
          selections.push({
            artifactId: c.artifactId,
            revisionId,
            fragmentIds: s.fragments.map((f) => f.id),
            contentHash: s.material.parsed.digest,
            permissionVersion: s.material.privacyVersion,
            outbound,
          });
        }
        const workflow: WorkflowInputDto = {
          schemaVersion: "1.0.0",
          kind,
          revision: 1,
          config: {
            question,
            extractionGoal: purpose,
            screeningRunId: screening || null,
            confirmed: true,
            materials: selections.map((m) => ({
              artifactId: m.artifactId,
              revisionId: m.revisionId,
              providedScope: scopes[m.revisionId] ?? "unknown",
            })),
          },
        };
        setPreview({ workflow, materials: selections });
      }
    });
  return (
    <details className="kernel-workflow-panel literature-workflow" ref={root}>
      <summary>
        {say(
          "文献证据矩阵 → 可编辑综述",
          "Literature evidence matrix → editable synthesis",
        )}
      </summary>
      <p>
        {say(
          "使用已采纳材料，沿用当前研究问题。先确认集合和提取目标，再在任务授权中核对真实外发内容。矩阵采纳后可只选部分条目写作。",
          "Use adopted materials and the current research question. Confirm the collection and goal, then inspect the actual outbound content in task approval. After adopting a matrix, select only the entries needed for writing.",
        )}
      </p>
      {error && <p role="alert">{error}</p>}
      <fieldset disabled={busy || readOnly} onChangeCapture={() => { userEdited.current = true; }}>
        <legend>{say("文献工作流输入", "Literature workflow inputs")}</legend>
        {designStepPrefill && (
          <p role="status">
            {say(
              "此步骤的问题、目标、材料版本与矩阵范围已绑定到采纳的设计。要修改它们，请返回“选题与研究设计”编辑候选；此处仍可单独确认外发和任务授权范围。",
              "This step's question, goal, material revisions and matrix scope are bound to the adopted design. Return to Topic and research design to edit the candidate; you can still confirm outbound use and task authorization here.",
            )}
          </p>
        )}
        {registerPreparation && <div role="status"><p>{say("本任务从已保存的文献清单准备接续，材料和范围按确切版本绑定；创建任务前会重新核对。", "This task continues a saved register preparation, bound to exact material revisions and scope; it will be checked again before task creation.")}</p><p>{say("材料版本", "Material revisions")}: {registerPreparation.materials.length} · {say("条目关联", "Entry links")}: {registerPreparation.relations.length} · {say("缺材料条目", "Entries missing material")}: {registerPreparation.missing.length}</p><LiteraturePreparationSummary preparation={registerPreparation} en={en} /><Button onClick={() => { setRegisterPreparation(undefined); setPreview(undefined); setConfirmed(false); setOutbound(false); }}>{say("改为手动选择材料", "Switch to manual material selection")}</Button></div>}
        <label>
          {say("文献阶段", "Literature stage")}
          <select
            aria-label={say("文献阶段", "Literature stage")}
            disabled={Boolean(designStepPrefill ?? registerPreparation)}
            value={kind}
            onChange={(e) => {
              setKind(e.target.value as typeof kind);
              reset();
            }}
          >
            <option value="evidence_matrix">
              {say(
                "A · 已选材料生成证据矩阵",
                "A · Materials to evidence matrix",
              )}
            </option>
            <option value="literature_draft">
              {say("B · 矩阵条目生成综述", "B · Matrix entries to synthesis")}
            </option>
          </select>
        </label>
        <label>
          {say("本次研究问题", "Research question for this task")}
          <textarea
            rows={2}
            disabled={Boolean(designStepPrefill ?? registerPreparation)}
            value={question}
            onChange={(e) => {
              setQuestion(e.target.value);
              reset();
            }}
          />
        </label>
        <label>
          {kind === "evidence_matrix"
            ? say("提取目标", "Extraction goal")
            : say("写作小节目标", "Writing section goal")}
          <textarea
            rows={2}
            disabled={Boolean(designStepPrefill ?? registerPreparation)}
            value={purpose}
            onChange={(e) => {
              setPurpose(e.target.value);
              reset();
            }}
          />
        </label>
        {kind === "evidence_matrix" ? (
          <fieldset disabled={Boolean(designStepPrefill ?? registerPreparation)}>
            <legend>{say("设计步骤材料与筛选范围", "Design-step materials and screening scope")}</legend>
            <label>
              {say(
                "接续筛选结果（可选）",
                "Continue from screening (optional)",
              )}
              <select
                aria-label={say(
                  "接续筛选结果（可选）",
                  "Continue from screening (optional)",
                )}
                value={screening}
                onChange={(e) => {
                  setScreening(e.target.value);
                  setScreened(undefined);
                  setSelected([]);
                  reset();
                }}
              >
                <option value="">
                  {say("直接从已有材料选择", "Select directly from materials")}
                </option>
                {runs
                  .filter(
                    (r) =>
                      r.scope.workflow?.kind === "screening" && !r.forgotten,
                  )
                  .map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.goal}
                    </option>
                  ))}
              </select>
            </label>
            {screening && (
              <Button onClick={() => void loadScreening()}>
                {say("读取实际筛选决定", "Load actual screening decisions")}
              </Button>
            )}
            {screened && (
              <p>
                {say("筛选材料总数", "Screening materials")}:{" "}
                {screened.counts.total} · {say("用户已排除", "User excluded")}:{" "}
                {
                  Array.from(
                    new Map(
                      screened.decisions.map((d) => [
                        String(d.rowId),
                        d.decision,
                      ]),
                    ).values(),
                  ).filter((d) => d === "exclude").length
                }{" "}
                · {say("待处理", "Unprocessed")}: {screened.counts.unprocessed}{" "}
                · {say("未读", "Unread")}: {screened.counts.unread}
              </p>
            )}
            <fieldset>
              <legend>
                {say(
                  "本次选择的材料与提供范围",
                  "Selected materials and supplied scope",
                )}
              </legend>
              {choices
                .filter(
                  (c) =>
                    !c.material.literature &&
                    (!screening ||
                      runs
                        .find((r) => r.id === screening)
                        ?.scope.materials.some(
                          (m) => m.revisionId === c.revisionId,
                        )),
                )
                .map((c) => (
                  <div key={c.revisionId}>
                    <label>
                      <input
                        type="checkbox"
                        checked={selected.includes(c.revisionId)}
                        onChange={(e) => {
                          setSelected((old) =>
                            e.target.checked
                              ? [...old, c.revisionId]
                              : old.filter((id) => id !== c.revisionId),
                          );
                          reset();
                        }}
                      />
                      {c.title} ·{" "}
                      {c.current
                        ? say("当前版本", "Current revision")
                        : say("历史版本", "Historical revision")}
                    </label>
                    {screened && <p>{decisionLabel(c.artifactId)}</p>}
                    {selected.includes(c.revisionId) && (
                      <label>
                        {say("用户提供范围", "Supplied scope")} · {c.title}
                        <select
                          aria-label={`${say("用户提供范围", "Supplied scope")} · ${c.title}`}
                          value={scopes[c.revisionId] ?? "unknown"}
                          onChange={(e) => {
                            setScopes((old) => ({
                              ...old,
                              [c.revisionId]: e.target.value,
                            }));
                            reset();
                          }}
                        >
                          <option value="unknown">
                            {say("范围未知", "Scope unknown")}
                          </option>
                          <option value="abstract">
                            {say("仅摘要", "Abstract only")}
                          </option>
                          <option value="excerpt">
                            {say("节选", "Excerpt")}
                          </option>
                          <option value="full_text">
                            {say(
                              "提供全文（不代表本轮已完整读取）",
                              "Full text supplied (not necessarily read in full)",
                            )}
                          </option>
                        </select>
                      </label>
                    )}
                  </div>
                ))}
            </fieldset>
          </fieldset>
        ) : (
          <fieldset disabled={Boolean(designStepPrefill)}>
            <legend>{say("设计步骤矩阵与条目范围", "Design-step matrix and entry scope")}</legend>
            <label>
              {say("已确认矩阵版本", "Adopted matrix revision")}
              <select
                aria-label={say("已确认矩阵版本", "Adopted matrix revision")}
                value={matrix}
                onChange={(e) => {
                  setMatrix(e.target.value);
                  setEntries([]);
                  setEntryIds([]);
                  reset();
                }}
              >
                <option value="">
                  {say("选择矩阵版本", "Choose a matrix revision")}
                </option>
                {choices
                  .filter(
                    (c) => c.material.literature?.kind === "evidence_matrix" || (!designStepPrefill && c.material.authorMatrix?.sourceType === "local_author"),
                  )
                  .map((c) => (
                    <option key={c.revisionId} value={c.revisionId}>
                      {c.title} ·{" "}
                      {c.current
                        ? say("当前版本", "Current revision")
                        : say("历史版本", "Historical revision")}{" "}
                      · {c.revisionId}
                    </option>
                  ))}
              </select>
            </label>
            {choices.some((c) => c.revisionId === matrix && c.material.authorMatrix) && <p>{say("作者矩阵综述只包括明确选中的证据行、摘录、书目关系及必要范围说明，不附加其他记忆、设计或材料。", "Author-matrix synthesis includes only explicitly selected evidence rows, quotations, bibliography relations and necessary scope limitations. Other memories, designs and materials are excluded.")}</p>}
            <Button
              disabled={!matrix}
              onClick={() =>
                void act(async () => {
                  const c = choices.find((c) => c.revisionId === matrix);
                  if (!c) throw Error("matrix_missing");
                  const source = await researchRoomApi.kernel(
                    projectId,
                    "workflow_literature_matrix",
                    { input: { artifactId: c.artifactId, revisionId: matrix } },
                    decodeMatrixSelection,
                  );
                  setEntries(source.document.rows);
                  setEntryIds([]);
                  reset();
                })
              }
            >
              {say("打开矩阵并选择条目", "Open matrix and select entries")}
            </Button>
            {entries.map((r) => (
              <fieldset key={r.id}>
                <legend>
                  <label>
                    <input
                      type="checkbox"
                      checked={entryIds.includes(r.id)}
                      onChange={(e) => {
                        setEntryIds((old) =>
                          e.target.checked
                            ? [...old, r.id]
                            : old.filter((id) => id !== r.id),
                        );
                        reset();
                      }}
                    />
                    {say("写作条目", "Writing entry")} {r.id} ·{" "}
                    {r.fields.concept}
                  </label>
                </legend>
                <p>{r.fields.finding}</p>
                <p>{r.fields.limitations}</p>
                {r.interpretation && <p>{say("作者解释（未验证，也将外发）", "Author interpretation (unverified, also sent)")}: {r.interpretation}</p>}
                {r.entryId && <p>{say("书目条目", "Bibliography entry")}: {r.entryId}</p>}
                {r.note && (
                  <p>
                    {say("用户笔记（也将外发）", "User note (also sent)")}:{" "}
                    {r.note}
                  </p>
                )}
                {r.citations.map((c, i) => (
                  <blockquote key={i}>{c.quote}</blockquote>
                ))}
              </fieldset>
            ))}
          </fieldset>
        )}
        <label>
          <input
            type="checkbox"
            checked={confirmed}
            onChange={(e) => {
              setConfirmed(e.target.checked);
              setPreview(undefined);
            }}
          />
          {say(
            "我确认本次选择集合、提供范围和目标；模型纳入候选不是我的既有决定",
            "I confirm this selection, supplied scope and goal; model inclusion candidates are not my prior decisions",
          )}
        </label>
        <label>
          <input
            type="checkbox"
            checked={outbound}
            onChange={(e) => {
              setOutbound(e.target.checked);
              setPreview(undefined);
            }}
          />
          {say(
            "允许所选材料、矩阵内容及用户笔记用于本次外发",
            "Allow selected sources, matrix content and user notes in this task's outbound context",
          )}
        </label>
        {designStepPrefill?.prefill.context.constraints.some((constraint) => constraint.kind === "brief") && (
          <label>
            <input
              type="checkbox"
              checked={briefContextOutbound}
              onChange={(event) => {
                setBriefContextOutbound(event.target.checked);
                setPreview(undefined);
              }}
            />
            {say(
              "允许将已采纳的 Brief 版本发送给本次执行器",
              "Allow sending the adopted Brief revision to this executor",
            )}
          </label>
        )}
        <label>
          {say("本次请求上限", "Task request limit")}
          <input
            type="number"
            min={1}
            max={100}
            value={requests}
            onChange={(e) => {
              setRequests(Number(e.target.value));
            }}
          />
        </label>
        <Button
          disabled={
            !confirmed ||
            !outbound ||
            !question.trim() ||
            !purpose.trim() ||
            (kind === "evidence_matrix" ? !selected.length : !entryIds.length)
          }
          onClick={() => void inspect()}
        >
          {say("核对文献任务范围", "Inspect literature task scope")}
        </Button>
        {preview && (
          <>
            <p>
              {say("已选材料", "Selected materials")}:{" "}
              {preview.materials.filter((m) => m.fragmentIds.length).length} ·{" "}
              {say("已选条目", "Selected entries")}:{" "}
              {kind === "literature_draft"
                ? entryIds.length
                : say("待提取", "To extract")}
            </p>
            <details>
              <summary>
                {say(
                  "检查选定矩阵与笔记的准确内容",
                  "Inspect exact selected matrix content and notes",
                )}
              </summary>
              <pre className="kernel-json">
                {JSON.stringify(preview.workflow.config, null, 2)}
              </pre>
            </details>
            <p>
              {say(
                "下一步在任务中预览完整外发内容，原生确认后才执行。",
                "Next, preview the full outbound content in the task. Execution requires native confirmation.",
              )}
            </p>
            <Button
              disabled={executionHost !== "pi-cli" || !managedPi}
              onClick={() =>
                void act(async () => {
                  if (registerPreparation) {
                    const current = await researchRoomApi.kernel(projectId, "workflow_register_read", { input: { offset: 0, limit: 20 } }, decodeLiteratureRegister);
                    if (!current.preparations.some((item) => item.id === registerPreparation.id && item.state === "current")) throw Error("register_preparation_stale");
                  }
                  const input = {
                    ...preview,
                    goal: designStepPrefill?.prefill.goal ?? `${question}\n${purpose}`,
                    ...(designStepPrefill ? {
                      context: {
                        ...designStepPrefill.prefill.context,
                        constraints: designStepPrefill.prefill.context.constraints.map((constraint) => ({
                          ...constraint,
                          outbound: constraint.kind === "brief" ? briefContextOutbound : constraint.outbound,
                        })),
                      },
                    } : {}),
                    budget: {
                      requests,
                      tools: 80,
                      outputTokens: 2048,
                      candidateBytes: 2097152,
                      concurrency: 1,
                    },
                    hostProduct: executionHost,
                    managedPi,
                    ...(designStepPrefill ? { designOrigin: designStepPrefill.origin } : {}),
                  };
                  const key = JSON.stringify(input);
                  if (!designStepPrefill && pending.current?.key !== key)
                    pending.current = {
                      key,
                      requestId: crypto.randomUUID(),
                      validUntil: new Date(Date.now() + 7200000).toISOString(),
                    };
                  const request = designStepPrefill
                    ? { requestId: designStepPrefill.requestId, validUntil: new Date(Date.now() + 7200000).toISOString() }
                    : pending.current;
                  if (!request) throw Error("task_request_missing");
                  const r = await researchRoomApi.kernel(
                    projectId,
                    "agent_create",
                    {
                      input: {
                        ...input,
                        requestId: request.requestId,
                        validUntil: request.validUntil,
                      },
                    },
                    decodeAgentRun,
                  );
                  pending.current = null;
                  dirty.current = false;
                  userEdited.current = false;
                  setSelected([]);
                  setMatrix("");
                  setPurpose("");
                  setPreview(undefined);
                  onCreated(r);
                })
              }
            >
              {say("创建文献研究任务", "Create literature research task")}
            </Button>
          </>
        )}
        {(executionHost !== "pi-cli" || !managedPi) && (
          <p>
            {say(
              "在上方选择 Windows 独立 Pi 与受管多步。此入口使用单 Agent，不自动切换执行器。",
              "Select Windows standalone Pi and managed multi-step above. This entry uses a single Agent and does not switch executors automatically.",
            )}
          </p>
        )}
      </fieldset>
    </details>
  );
}
