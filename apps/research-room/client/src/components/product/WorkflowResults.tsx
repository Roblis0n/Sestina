import { useEffect, useRef, useState } from "react";
import { researchRoomApi, ResearchRoomApiError } from "../../api/client.js";
import { desktop } from "../../api/desktop.js";
import {
  decodeLocalJson,
  decodeReview,
  requireLocalValue,
  type KernelReviewDto,
} from "../../api/kernel-dto.js";
import type { AgentRunDto } from "../../api/agent-dto.js";
import type { MaterialListDto } from "../../api/material-dto.js";
import {
  decodeWorkflowResults,
  type WorkflowResultDto,
  type WorkflowResultsDto,
} from "../../api/workflow-dto.js";
import { Button } from "../primitives/Button.js";
import "../../styles/workflows.css";
import { ClaimRevisionPanel } from "./ClaimRevisionPanel.js";
import { LiteratureResultPanel } from "./LiteratureResultPanel.js";
import { ResultsDraftPanel } from "./ResultsDraftPanel.js";
import { decodeManuscriptRead } from "../../api/manuscript-dto.js";

export function WorkflowResults({
  projectId,
  run,
  en,
  readOnly,
  materials,
  onReview,
  onManuscriptCandidateSaved,
}: {
  projectId: string;
  run: AgentRunDto;
  en: boolean;
  readOnly: boolean;
  materials: MaterialListDto;
  onReview: (review: KernelReviewDto) => void;
  onManuscriptCandidateSaved?: (manuscriptId: string) => void;
}) {
  const say = (zh: string, english: string) => (en ? english : zh);
  const materialTitle = (id: string) =>
    materials.artifacts.find((material) => material.id === id)?.title ?? id;
  const [data, setData] = useState<WorkflowResultsDto>(),
    [offset, setOffset] = useState(0);
  const [groupOffset, setGroupOffset] = useState(0);
  const [selections, setSelections] = useState<Record<string, string[]>>({}),
    [reason, setReason] = useState("");
  const [part, setPart] = useState<"metadata" | "text" | "result">("result"),
    [decision, setDecision] = useState<
      "include" | "exclude" | "merge" | "confirm" | "withdraw"
    >("confirm");
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [outcome, setOutcome] = useState<unknown>();
  const alive = useRef(true),
    operation = useRef<{
      key: string;
      requestId: string;
      expectedRevision: number;
    } | null>(null);
  const manuscriptSave = useRef<{ key: string; requestId: string } | null>(null);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    setOffset(0);
    setGroupOffset(0);
    setSelections({});
    setOutcome(undefined);
    operation.current = null;
    manuscriptSave.current = null;
  }, [run.id]);
  const load = async () => {
    const value = await researchRoomApi.kernel(
      projectId,
      "workflow_read",
      { input: { runId: run.id, offset, limit: 20 } },
      decodeWorkflowResults,
    );
    if (alive.current) setData(value);
  };
  useEffect(() => {
    let active = true;
    void researchRoomApi
      .kernel(
        projectId,
        "workflow_read",
        { input: { runId: run.id, offset, limit: 20 } },
        decodeWorkflowResults,
      )
      .then((value) => {
        if (active) {
          setData(value);
          setError("");
        }
      })
      .catch((e: unknown) => {
        if (active) {
          setData(undefined);
          setSelections({});
          setError(message(e));
        }
      });
    return () => {
      active = false;
    };
  }, [projectId, run.id, run.revision, offset]);
  const message = (e: unknown) =>
    `${say("无法读取或提交工作流结果。请查看当前材料与任务状态；不会自动重试。", "The workflow could not be read or submitted. Check its current materials and state; it will not retry automatically.")} (${e && typeof e === "object" && "code" in e ? String(e.code) : "operation_failed"})`;
  const perform = async (work: () => Promise<void>, after?: () => void) => {
    setBusy(true);
    setError("");
    try {
      await work();
      await load();
      after?.();
    } catch (e) {
      if (alive.current) setError(message(e));
    } finally {
      if (alive.current) setBusy(false);
    }
  };
  const label = (value: unknown) => {
    const labels: Record<string, [string, string]> = {
      supported: ["支持", "Supported"],
      partially_supported: ["部分支持", "Partially supported"],
      contradicted: ["存在相反证据", "Contradicted"],
      insufficient_evidence: ["证据不足", "Insufficient evidence"],
      source_unavailable: ["来源不可用", "Source unavailable"],
      mapping_uncertain: ["映射不确定", "Mapping uncertain"],
      include_candidate: ["纳入候选", "Inclusion candidate"],
      exclude_candidate: ["排除候选", "Exclusion candidate"],
      needs_human: ["需要人工判断", "Needs human review"],
      unreadable: ["无法读取", "Unreadable"],
      duplicate_candidate: ["重复关系候选", "Duplicate candidate"],
      prepared: ["计划已准备", "Prepared"],
      running: ["执行中", "Running"],
      completed: ["执行完成", "Execution completed"],
      failed: ["执行失败", "Execution failed"],
      cancelled: ["已取消", "Cancelled"],
      uncertain: ["执行结果未知", "Execution outcome unknown"],
      not_executed: ["未执行", "Not executed"],
      pending: ["尚未人工确认", "Not yet confirmed"],
      not_confirmed: ["尚未人工确认", "Not yet confirmed"],
      confirmed: ["人工已确认", "Confirmed by user"],
      withdrawn: ["人工决定已撤回", "Decision withdrawn"],
      include: ["纳入", "Include"],
      exclude: ["排除", "Exclude"],
      merge: ["合并关系", "Merge relationship"],
      confirm: ["确认", "Confirm"],
      withdraw: ["撤回", "Withdraw"],
      inputRows: ["输入记录数", "Input records"],
      uniqueRows: ["保留记录数", "Retained records"],
      duplicateRows: ["重复记录数", "Duplicate records"],
      missingValueRows: ["缺失数值记录", "Missing-value records"],
      nonmissingRows: ["非缺失记录", "Nonmissing records"],
      sum: ["总和", "Sum"],
      mean: ["均值", "Mean"],
      minimum: ["最小值", "Minimum"],
      maximum: ["最大值", "Maximum"],
      median: ["中位数", "Median"],
      sampleStandardDeviation: ["样本标准差（n−1）", "Sample standard deviation (n−1)"],
      processed: ["已处理", "Processed"],
      unread: ["未读", "Unread"],
      failedAttempts: ["失败尝试数", "Failed attempts"],
      total: ["总量", "Total"],
      needsHuman: ["待人工", "Pending human review"],
      duplicates: ["重复关系", "Duplicate relationships"],
      unprocessed: ["未处理", "Unprocessed"],
      materialCount: ["材料数", "Materials"],
      evidenceCount: ["证据／文本条目数", "Evidence / text entries"],
      partiallyRead: ["部分读取材料", "Partially read materials"],
      newlyChecked: ["本轮新检查", "Newly checked"],
      historicalReused: ["历史复用", "Historical reuse"],
      pendingRecheck: ["待复核", "Pending recheck"],
      notSelected: ["未选择", "Not selected"],
      newly_checked: ["本轮新检查", "Newly checked"],
      historical_reuse: ["历史复用（本轮未执行）", "Historical reuse (not executed this round)"],
      pending_recheck: ["待复核", "Pending recheck"],
      not_selected: ["未处理（未选择）", "Unprocessed (not selected)"],
    };
    const key = typeof value === "string" ? value : "";
    const known = labels[key];
    return known ? say(known[0], known[1]) : key;
  };
  const text = (value: unknown): string =>
    value === undefined || value === null
      ? say("未提供", "Not provided")
      : typeof value === "string" ||
          typeof value === "number" ||
          typeof value === "boolean"
        ? String(value)
        : JSON.stringify(value);
  const rowId = (row: Record<string, unknown>) =>
    typeof row.id === "string" ? row.id : "";
  const decide = (result: WorkflowResultDto) =>
    perform(async () => {
      const rowIds = selections[result.candidateId] ?? [];
      const input = {
        runId: run.id,
        candidateId: result.candidateId,
        rowIds,
        decision,
        reason,
      };
      const key = JSON.stringify(input);
      if (operation.current?.key !== key)
        operation.current = {
          key,
          requestId: crypto.randomUUID(),
          expectedRevision: data?.revision ?? run.revision,
        };
      const value = await researchRoomApi.kernel(
        projectId,
        "workflow_decide",
        {
          input: {
            ...input,
            requestId: operation.current.requestId,
            expectedRevision: operation.current.expectedRevision,
          },
        },
        decodeLocalJson,
      );
      setOutcome(value);
    });
  const exportResult = (result: WorkflowResultDto) =>
    perform(async () => {
      const session = await researchRoomApi.kernelSession();
      const reply = await requireLocalValue(
        desktop(),
      ).methods.exportAgentCandidate({
        projectId,
        sessionGeneration: session.sessionGeneration,
        runId: run.id,
        candidateId: result.candidateId,
      });
      if (!reply.ok)
        throw new ResearchRoomApiError(
          reply.error?.code ?? "operation_failed",
          "",
          true,
          reply.error?.reasons ?? [],
        );
    });
  return (
    <section
      className="workflow-results"
      aria-label={say("工作流结果", "Workflow results")}
    >
      <h3>
        {say("工作流结果与人工选择", "Workflow results and your decisions")}
      </h3>
      <p>
        {say(
          "执行完成、证据是否充分与是否人工采纳分别记录。以下意见为候选，原件不会因筛选而删除。",
          "Execution, evidence sufficiency and human adoption are recorded separately. Findings are candidates; screening does not delete originals.",
        )}
      </p>
      {error && (
        <p role="alert" className="error-message">
          {error}
        </p>
      )}
      {data && (
        <>
          <dl className="workflow-counts">
            {Object.entries(data.counts)
              .filter(([key]) => key !== "byStatus")
              .map(([key, value]) => (
                <div key={key}>
                  <dt>
                    {key === "failed"
                      ? say("失败项目数", "Failed items")
                      : label(key)}
                  </dt>
                  <dd>
                    {value === null
                      ? say(
                          "未知（缺少逐项执行证据）",
                          "Unknown (per-item execution evidence unavailable)",
                        )
                      : text(value)}
                  </dd>
                </div>
              ))}
          </dl>
          {!!data.duplicateRelations?.length && (
            <details>
              <summary>
                {say(
                  "重复候选与版本关系（保留全部原始来源）",
                  "Duplicate candidates and version relationships (all originals preserved)",
                )}
              </summary>
              <ul>
                {data.duplicateRelations.map((relation, index) => (
                  <li key={index}>
                    {relation.kind === "byte_identical"
                      ? say("原始字节相同", "Identical original bytes")
                      : relation.kind === "normalized_content_identical"
                        ? say("规范化正文相同", "Identical normalized content")
                        : say(
                            "题名或语义相近，尚未确认相同",
                            "Similar title or meaning; identity unconfirmed",
                          )}
                    : {materialTitle(relation.left)} ↔{" "}
                    {materialTitle(relation.right)}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {!data.results.length && (
            <p role="status">
              {say(
                "尚无已保存的结构化结果。请批准并开始任务；中断时已保存产物会保留。",
                "No structured results have been saved. Approve and start the task; saved artifacts survive interruption.",
              )}
            </p>
          )}
          {data.claimCoverage && <section aria-label={say("逐论断覆盖", "Per-claim coverage")}>
            <h4>{say("本轮选择与历史结果", "This selection and historical results")}</h4>
            <p>{say("计数仅以本轮所选集合为分母；历史复用没有再次调用模型，未选择项未执行。", "Counts use this selection as the denominator. Historical reuse makes no new model call; unselected claims were not executed.")}</p>
            <ul>{data.claimCoverage.map(c=><li key={c.rowId}><strong>{c.rowId} · {label(c.status)}</strong>{c.runId&&<p>{say("原运行／候选", "Original run / candidate")}: {c.runId} · {c.candidateId}</p>}{c.row&&<details><summary>{say("查看原判断、理由及引用", "Inspect judgment, reasons and citations")}</summary><pre className="kernel-json">{JSON.stringify(c.row,null,2)}</pre></details>}{c.reason&&<p>{c.reason === "complete_observed_context_and_dependencies_match" ? say("完整实际请求上下文及依赖绑定匹配，保留原判断来源。", "Complete observed context and dependency bindings match; the original judgment remains traceable.") : say("历史依赖已变化或无法核实，保留待复核。", "Historical dependencies changed or cannot be verified; recheck pending.")}</p>}</li>)}</ul>
          </section>}
          {data.results.map((result) => {
            if(result.kind === "results_draft") return <ResultsDraftPanel key={result.candidateId} projectId={projectId} runId={run.id} candidateId={result.candidateId} en={en} readOnly={readOnly} materials={materials} onReview={onReview} />;
            if(result.kind === "evidence_matrix" || result.kind === "literature_draft") return <LiteratureResultPanel key={result.candidateId} projectId={projectId} runId={run.id} candidateId={result.candidateId} en={en} readOnly={readOnly} materials={materials} onReview={onReview} />;
            if (result.kind === "manuscript_draft") {
              const config = data.input.config as Record<string, unknown>;
              const allowed = Array.isArray(config.blockIds) ? config.blockIds.filter((item): item is string => typeof item === "string") : [];
              const payload = result.payload ?? {};
              const proposed = Array.isArray(payload.blocks) ? payload.blocks.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object" && !Array.isArray(item))) : [];
              const chosenBlocks = selections[result.candidateId] ?? [];
              const manuscriptId = typeof config.manuscriptId === "string" ? config.manuscriptId : "";
              const draftId = typeof config.draftId === "string" ? config.draftId : "";
              const saveSelected = () => perform(async () => {
                const blockIds = chosenBlocks.filter((id) => allowed.includes(id) && proposed.some((block) => block.id === id));
                if (!manuscriptId || !draftId || !blockIds.length || blockIds.length !== chosenBlocks.length) throw Error("manuscript_candidate_scope_invalid");
                const input = { runId: run.id, agentCandidateId: result.candidateId, manuscriptId, draftId, blockIds };
                const key = JSON.stringify(input);
                if (manuscriptSave.current?.key !== key) manuscriptSave.current = { key, requestId: crypto.randomUUID() };
                await researchRoomApi.kernel(projectId, "manuscript_save_candidate", { input: { ...input, requestId: manuscriptSave.current.requestId } }, decodeManuscriptRead);
                setOutcome({ kind: "manuscript_candidate_saved", manuscriptId, blockIds });
              }, () => onManuscriptCandidateSaved?.(manuscriptId));
              return <article key={result.candidateId} className="manuscript-candidate-result" aria-label={say("研究稿件模型候选", "Research manuscript model proposal")}>
                <h4>{say("研究稿件写作候选", "Manuscript writing proposal")}</h4>
                <p>{say("候选仅包含模型为你选定的写作块生成的文字；原引用、结果绑定与来源身份由 Kernel 沿袭。选块后保存为可编辑稿件草稿，不会正式采纳。", "This proposal contains text for the writing blocks you selected. The Kernel inherits the original citations, Results bindings and source identity. Choose blocks to save into an editable draft; this does not formally adopt them.")}</p>
                <p>{say("冻结稿件草稿", "Frozen manuscript draft")}: {draftId} · {say("候选摘要", "Candidate digest")}: {result.digest}</p>
                {proposed.map((block) => {
                  const blockId = typeof block.id === "string" ? block.id : "";
                  if (!blockId || !allowed.includes(blockId) || typeof block.text !== "string") return null;
                  return <fieldset key={blockId} disabled={busy || readOnly}>
                    <legend><label><input type="checkbox" checked={chosenBlocks.includes(blockId)} onChange={(event) => { setSelections((old) => ({ ...old, [result.candidateId]: event.target.checked ? [...new Set([...(old[result.candidateId] ?? []), blockId])] : (old[result.candidateId] ?? []).filter((item) => item !== blockId) })); }} />{say("选择此块", "Select this block")} · {blockId} · {String(block.editKind)}</label></legend>
                    <pre>{block.text}</pre>
                  </fieldset>;
                })}
                {!proposed.length && <p role="status">{say("此候选没有可保存的选定块。", "This proposal has no selected blocks to save.")}</p>}
                <Button disabled={busy || readOnly || !chosenBlocks.length} onClick={() => void saveSelected()}>{say("保存所选块为可编辑稿件草稿", "Save selected blocks as an editable manuscript draft")}</Button>
              </article>;
            }
            const chosen = selections[result.candidateId] ?? [];
            return (
              <article key={result.candidateId}>
                <h4>{result.name}</h4>
                {result.kind === "analysis" && <Button onClick={()=>window.dispatchEvent(new CustomEvent("sestina-results-select",{detail:{runId:run.id}}))}>{say("用实际输出写 Results", "Write Results from actual output")}</Button>}
                <p>
                  {say("执行状态", "Execution state")}:{" "}
                  {label(result.executionStatus)} ·{" "}
                  {say(
                    "研究采纳需另行审议",
                    "Research adoption requires Review",
                  )}
                </p>
                <p>
                  {say("完整结果", "Complete result")}: {result.total} ·{" "}
                  {say("当前显示", "Showing")}:{" "}
                  {result.rows.length ? offset + 1 : 0}–
                  {offset + result.rows.length} · {say("已选", "Selected")}:{" "}
                  {chosen.length}
                </p>
                <details>
                  <summary>
                    {say(
                      "输入版本、方法与产物身份",
                      "Input revisions, method and artifact identity",
                    )}
                  </summary>
                  <pre className="kernel-json">
                    {JSON.stringify(
                      { identity: result.identity, digest: result.digest },
                      null,
                      2,
                    )}
                  </pre>
                </details>
                {result.rows.map((row, index) => {
                  const id = rowId(row);
                  const userDecision = data.decisions
                    .filter(
                      (entry) =>
                        entry.candidateId === result.candidateId &&
                        entry.rowId === id,
                    )
                    .sort((a, b) => Number(b.version) - Number(a.version))[0];
                  const doc =
                    row.document && typeof row.document === "object"
                      ? (row.document as Record<string, unknown>)
                      : undefined;
                  const statistics =
                    row.statistics &&
                    typeof row.statistics === "object" &&
                    !Array.isArray(row.statistics)
                      ? (row.statistics as Record<string, unknown>)
                      : undefined;
                  const groups =
                    statistics && Array.isArray(statistics.groups)
                      ? (statistics.groups as Record<string, unknown>[])
                      : [];
                  return (
                    <fieldset key={id || index} disabled={busy || readOnly}>
                      <legend>
                        <label>
                          <input
                            type="checkbox"
                            disabled={!id}
                            checked={chosen.includes(id)}
                            onChange={(e) => {
                              setSelections((old) => ({
                                ...old,
                                [result.candidateId]: e.target.checked
                                  ? [...(old[result.candidateId] ?? []), id]
                                  : (old[result.candidateId] ?? []).filter(
                                      (value) => value !== id,
                                    ),
                              }));
                            }}
                          />
                          {say("选择结果", "Select result")}{" "}
                          {offset + index + 1}
                        </label>
                      </legend>
                      <p>
                        <strong>
                          {text(
                            row.claim ??
                              doc?.claim ??
                              row.title ??
                              row.name ??
                              row.group ??
                              materialTitle(id),
                          )}
                        </strong>
                      </p>
                      <p>
                        {say(
                          "候选判断／执行状态",
                          "Candidate judgment / execution state",
                        )}
                        :{" "}
                        {label(
                          row.verdict ??
                            row.status ??
                            row.classification ??
                            "not_executed",
                        )}
                      </p>
                      <p>
                        {say("人工状态", "Human status")}:{" "}
                        {label(
                          userDecision?.decision ??
                            row.humanStatus ??
                            "not_confirmed",
                        )}
                        {userDecision ? ` · ${text(userDecision.reason)}` : ""}
                      </p>
                      {(row.reason ?? row.publicReason) !== undefined && (
                        <p>
                          {say("公开理由", "Public reason")}:{" "}
                          {text(row.reason ?? row.publicReason)}
                        </p>
                      )}
                      {row.claimLocation !== undefined && (
                        <p>
                          {say("正文位置", "Document location")}:{" "}
                          {text(row.claimLocation)}
                        </p>
                      )}
                      {row.unverified !== undefined && (
                        <p>
                          {say("未核实范围", "Unverified scope")}:{" "}
                          {text(row.unverified)}
                        </p>
                      )}
                      {row.unverifiedScope !== undefined && (
                        <p>
                          {say("未核实范围", "Unverified scope")}:{" "}
                          {text(row.unverifiedScope)}
                        </p>
                      )}
                      {row.quote !== undefined && (
                        <blockquote>{text(row.quote)}</blockquote>
                      )}
                      {Array.isArray(row.citations) &&
                        row.citations.map((raw, citationIndex) => {
                          const citation = raw as Record<string, unknown>;
                          return (
                            <details key={citationIndex}>
                              <summary>
                                {say("来源证据", "Source evidence")}{" "}
                                {citationIndex + 1}
                              </summary>
                              <blockquote>{text(citation.quote)}</blockquote>
                              <p>
                                {say("实际位置", "Actual location")}:{" "}
                                {text(citation.locator)}
                              </p>
                              <p>
                                {say("来源版本", "Source revision")}:{" "}
                                {text(citation.sourceKey)}
                              </p>
                            </details>
                          );
                        })}
                      {result.kind === "analysis" && statistics && (
                        <dl className="workflow-counts">
                          {[
                            "inputRows",
                            "uniqueRows",
                            "duplicateRows",
                            "missingValueRows",
                            "nonmissingRows",
                            "sum",
                            "mean",
                          ]
                            .filter((key) => statistics[key] !== undefined)
                            .map((key) => (
                              <div key={key}>
                                <dt>{label(key)}</dt>
                                <dd>{text(statistics[key])}</dd>
                              </div>
                            ))}
                        </dl>
                      )}
                      {groups.length > 0 && (
                        <>
                          <p>
                            {say("分组总量", "Total groups")}: {groups.length} ·{" "}
                            {say("当前显示", "Showing")}: {groupOffset + 1}–
                            {Math.min(groupOffset + 20, groups.length)}
                          </p>
                          <div
                            className="workflow-table-scroll"
                            role="region"
                            aria-label={say(
                              "分组统计表",
                              "Grouped statistics table",
                            )}
                            tabIndex={0}
                          >
                            <table>
                              <caption>
                                {say("分组统计", "Grouped statistics")}
                              </caption>
                              <thead>
                                <tr>
                                  {[
                                    say("分组", "Group"),
                                    label("uniqueRows"),
                                    label("nonmissingRows"),
                                    label("sum"),
                                    label("mean"),
                                  ].map((title) => (
                                    <th key={title} scope="col">
                                      {title}
                                    </th>
                                  ))}
                                </tr>
                              </thead>
                              <tbody>
                                {groups
                                  .slice(groupOffset, groupOffset + 20)
                                  .map((group, index) => (
                                    <tr key={index}>
                                      <th scope="row">{group.group === null ? say("分组缺失", "Missing group") : text(group.group)}</th>
                                      {[
                                        "uniqueRows",
                                        "nonmissingRows",
                                        "sum",
                                        "mean",
                                      ].map((key) => (
                                        <td key={key}>{text(group[key])}</td>
                                      ))}
                                    </tr>
                                  ))}
                              </tbody>
                            </table>
                          </div>
                          <div className="kernel-actions">
                            <Button
                              disabled={groupOffset === 0}
                              onClick={() => {
                                setGroupOffset((value) =>
                                  Math.max(0, value - 20),
                                );
                              }}
                            >
                              {say("上一页分组", "Previous groups")}
                            </Button>
                            <Button
                              disabled={groupOffset + 20 >= groups.length}
                              onClick={() => {
                                setGroupOffset((value) => value + 20);
                              }}
                            >
                              {say("下一页分组", "Next groups")}
                            </Button>
                          </div>
                        </>
                      )}
                      <details>
                        <summary>
                          {say(
                            "查看来源、摘录与完整结果字段",
                            "Inspect sources, excerpts and full result fields",
                          )}
                        </summary>
                        <pre className="kernel-json">
                          {JSON.stringify(row, null, 2)}
                        </pre>
                      </details>
                    </fieldset>
                  );
                })}
                <div className="kernel-actions">
                  <Button
                    disabled={busy || offset === 0}
                    onClick={() => {
                      setOffset((n) => Math.max(0, n - 20));
                    }}
                  >
                    {say("上一页结果", "Previous results")}
                  </Button>
                  <Button
                    disabled={
                      busy || offset + result.rows.length >= result.total
                    }
                    onClick={() => {
                      setOffset((n) => n + 20);
                    }}
                  >
                    {say("下一页结果", "Next results")}
                  </Button>
                  <Button
                    disabled={busy || !desktop()}
                    onClick={() => void exportResult(result)}
                  >
                    {say(
                      "导出完整结果及来源",
                      "Export complete results and sources",
                    )}
                  </Button>
                </div>
                {result.kind === "claim_check" && <ClaimRevisionPanel projectId={projectId} runId={run.id} candidateId={result.candidateId} en={en} readOnly={readOnly} onReview={onReview} />}
                <fieldset disabled={busy || readOnly}>
                  <legend>
                    {say("处理选中的结果", "Process selected results")}
                  </legend>
                  <p>
                    {say("当前选择", "Current selection")}: {chosen.length} ·{" "}
                    {chosen.map(materialTitle).join(", ") || say("无", "None")}
                  </p>
                  <label>
                    {say("人工裁定", "Human decision")}
                    <select
                      aria-label={say("人工裁定", "Human decision")}
                      value={decision}
                      onChange={(e) => {
                        setDecision(e.target.value as typeof decision);
                      }}
                    >
                      <option value="confirm">
                        {say("确认候选判断", "Confirm candidate finding")}
                      </option>
                      {result.kind === "screening" && (
                        <>
                          <option value="include">
                            {say("纳入", "Include")}
                          </option>
                          <option value="exclude">
                            {say("排除", "Exclude")}
                          </option>
                          <option value="merge">
                            {say(
                              "建立可撤回的合并关系",
                              "Record a reversible merge",
                            )}
                          </option>
                        </>
                      )}
                      <option value="withdraw">
                        {say(
                          "撤回此前人工裁定",
                          "Withdraw a previous decision",
                        )}
                      </option>
                    </select>
                  </label>
                  <label>
                    {say("人工理由", "Your reason")}
                    <textarea
                      aria-label={say("人工理由", "Your reason")}
                      value={reason}
                      onChange={(e) => {
                        setReason(e.target.value);
                      }}
                      rows={2}
                    />
                  </label>
                  <p>
                    {say(
                      "将对上述真实选择逐项记录裁定；下一步可信确认会显示数量、例外和后果。此操作不删除资料。",
                      "Decisions are recorded for the exact selection above. The trusted confirmation shows counts, exceptions and consequences. Materials are preserved.",
                    )}
                  </p>
                  <Button
                    disabled={!chosen.length || !reason.trim()}
                    onClick={() => void decide(result)}
                  >
                    {say("预览并确认人工裁定", "Preview and confirm decisions")}
                  </Button>
                  <label>
                    {say("送入审议的部分", "Part to send to Review")}
                    <select
                      aria-label={say(
                        "送入审议的部分",
                        "Part to send to Review",
                      )}
                      value={part}
                      onChange={(e) => {
                        setPart(e.target.value as typeof part);
                      }}
                    >
                      <option value="result">
                        {say("选中的结果／证据", "Selected results / evidence")}
                      </option>
                      {result.kind === "claim_check" && (
                        <>
                          <option value="metadata">
                            {say(
                              "仅文献元数据修正",
                              "Bibliographic metadata corrections only",
                            )}
                          </option>
                          <option value="text">
                            {say(
                              "仅正文修改建议",
                              "Text revision proposals only",
                            )}
                          </option>
                        </>
                      )}
                    </select>
                  </label>
                  <Button
                    disabled={!chosen.length}
                    onClick={() =>
                      void perform(async () => {
                        const review = await researchRoomApi.kernel(
                          projectId,
                          "workflow_review",
                          {
                            input: {
                              runId: run.id,
                              candidateId: result.candidateId,
                              rowIds: chosen,
                              part,
                            },
                          },
                          decodeReview,
                        );
                        onReview(review);
                      })
                    }
                  >
                    {say(
                      "仅将选中部分送入审议",
                      "Send only selected parts to Review",
                    )}
                  </Button>
                </fieldset>
              </article>
            );
          })}
          {data.decisions.length > 0 && (
            <details>
              <summary>
                {say(
                  "人工裁定历史与撤回理由",
                  "Decision history and withdrawal reasons",
                )}
              </summary>
              <ul>
                {data.decisions.map((entry, i) => (
                  <li key={i}>
                    {label(entry.decision)} · {text(entry.reason)} ·{" "}
                    {text(entry.rowId ?? entry.rowIds)}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}
      {outcome !== undefined && (
        <details open>
          <summary>
            {say("本次逐项提交结果", "Per-item submission results")}
          </summary>
          <pre className="kernel-json">{JSON.stringify(outcome, null, 2)}</pre>
        </details>
      )}
    </section>
  );
}
