import { useEffect, useState } from "react";
import { researchRoomApi } from "../../api/client.js";
import { decodeLocalJson, type LocalJson } from "../../api/kernel-dto.js";
import { Button } from "../primitives/Button.js";
import { contextReason } from "./AgentContextSelection.js";

interface ImpactItem {
  kind?: string;
  rowId?: string;
  canRecheck?: boolean;
  mapping?: {sourceKey:string;claim:string;mappingStatus:string}|null;
  key: string;
  runId: string;
  candidateId: string;
  name: string;
  status: "stale" | "blocked" | "needs_review" | "reusable" | "unknown";
  reasons: string[];
  sources: LocalJson[];
  reusedFrom: { runId: string; candidateId: string } | null;
  requiredPermissions: string[];
}
interface ImpactPlan {
  planHash: string;
  eventId: string;
  targetRunId: string;
  items: ImpactItem[];
  summary: Partial<Record<ImpactItem["status"], number>>;
  automaticExecution: false;
  cycles: string[][];
  indexStatus: "rebuilt";
}
function impactLabel(status: ImpactItem["status"], en: boolean) {
  return {
    stale: en ? "Needs recheck" : "来源失效，需复核",
    blocked: en ? "Reuse blocked" : "禁止复用",
    needs_review: en ? "Applicability needs review" : "适用性待核",
    reusable: en ? "Reusable with recorded basis" : "有依据可复用",
    unknown: en ? "Unknown dependencies" : "依赖不明，尚无法判断",
  }[status];
}
function impactReason(reason: string, en: boolean) {
  const [code = "", ...identity] = reason.split(":");
  const copy: Record<string, [string, string]> = {
    claim_location_unresolved: ["论断已删除或无法唯一定位，保留待确认", "Claim removed or not uniquely located; confirmation required"],
    claim_text_changed: ["论断文字已修订，需要重核", "Claim text changed; recheck required"],
    claim_context_changed: ["相关上下文发生变化，需要确认适用性", "Relevant context changed; review applicability"],
    citation_relation_unresolved: ["新来源无法验证原片段对应关系，需要重新确认映射", "The citation fragment cannot be verified in the new source; confirm its mapping"],
    mapping_confirmation_required: ["论断或来源映射尚未确认", "Claim or source mapping needs confirmation"],
    shared_document_context_changed: ["原执行实际读取的共同正文上下文已变化", "Document context read by the original execution changed"],
    shared_request_mapping_changed: ["原请求包含的其他论断或上下文已变化，不能假定独立", "Other claims or context in the original request changed; independence is unproven"],
    execution_permission_changed: ["原执行授权已变化，禁止复用", "Original execution permission changed; reuse blocked"],
    method_goal_or_execution_changed: ["目标、工作流配置或执行身份已变化", "Goal, workflow configuration or execution identity changed"],
    execution_identity_unproven: ["原执行请求身份无法核实", "Original request identity cannot be verified"],
    mapping_identity_changed: ["原结果与当前论断绑定不同", "Original result and current claim binding differ"],
    complete_observed_context_and_dependencies_match: ["已核对原请求、完整实际上下文、来源版本、方法、目标与权限；引用原结果，不重新执行", "Original requests, full observed context, source revisions, method, goal and permissions match; cite the historical result without rerunning"],
    source_revision_changed: ["材料版本已更新", "Material revision changed"],
    missing_dependencies: [
      "缺少可核对的依赖记录",
      "Verifiable dependency records are missing",
    ],
    identity_matches: [
      "输入、方法与权限身份已核对",
      "Input, method and permission identities match",
    ],
    material_scope: [
      "需要批准材料读取与外发范围",
      "Material reading and sending scope needs approval",
    ],
    method_changed: ["方法或参数已变化", "Method or parameters changed"],
    goal_changed: [
      "研究目标适用性需要重新核对",
      "Applicability to the research goal needs rechecking",
    ],
    parser_changed: ["解析器版本已变化", "Parser version changed"],
    tool_changed: ["工具版本已变化", "Tool version changed"],
    tool_or_model_identity_changed: [
      "工具或模型身份已变化，需重新核对适用性",
      "Tool or model identity changed; applicability needs rechecking",
    ],
    accepted_constraint_no_longer_current: [
      "已采纳约束不再是当前版本，需重新核对",
      "An accepted constraint is no longer current; recheck required",
    ],
    structural_dependency_cycle: [
      "依赖形成循环，无法确定安全的复核顺序",
      "Dependencies form a cycle; a safe recheck order cannot be determined",
    ],
    privacy_changed: ["隐私权限已变化", "Privacy permissions changed"],
    source_forgotten: [
      "来源已遗忘，不能复用其派生内容",
      "The source was forgotten; derived content cannot be reused",
    ],
    source_missing: ["来源不可核对", "The source cannot be verified"],
    explicit_dependencies_missing: [
      "没有记录可核对的材料依赖",
      "No verifiable material dependencies were recorded",
    ],
    goal_applicability_changed_semantic_review_required: [
      "研究目标已变化，需人工核对结论适用性",
      "The research goal changed; a person must review applicability",
    ],
    accepted_constraints_changed: [
      "所选正式约束已变化",
      "The selected formal constraints changed",
    ],
    independent_first_round_cannot_reuse_conclusions: [
      "独立首轮不能复用其他任务的结论",
      "The independent first round cannot reuse other tasks' conclusions",
    ],
    method_family_changed: [
      "研究方法类型已变化",
      "The research method changed",
    ],
    screening_rules_changed_all_selected_materials_require_rescreening: [
      "筛选规则已变化，所选材料需要重新筛选",
      "Screening rules changed; selected materials need rescreening",
    ],
    method_parameters_or_mapping_changed: [
      "方法参数或论断与来源的映射已变化",
      "Method parameters or claim-to-source mappings changed",
    ],
    source_forgotten_or_missing: [
      "来源已遗忘或不可用，不能复用",
      "The source was forgotten or is unavailable; reuse is blocked",
    ],
    source_identity_unproven: [
      "无法核实来源身份",
      "The source identity cannot be verified",
    ],
    parser_version_changed: ["解析器版本已变化", "The parser version changed"],
    privacy_permission_changed: [
      "材料隐私权限已变化",
      "Material privacy permissions changed",
    ],
    current_source_requires_authorization: [
      "当前材料版本需要重新授权",
      "The current material revision needs approval",
    ],
    target_scope_stale: [
      "目标任务批准的材料范围已过时",
      "The target task's approved material scope is stale",
    ],
    fragment_requires_authorization: [
      "所需材料片段尚未获得授权",
      "A required material fragment is not approved",
    ],
    input_digest_parser_method_goal_and_current_permission_match: [
      "输入内容、解析器、方法、目标和当前权限均匹配",
      "Input content, parser, method, goal and current permissions match",
    ],
    candidate_unavailable: [
      "候选内容不可用",
      "The candidate content is unavailable",
    ],
    origin_direction_changed: [
      "原任务方向已变化，需核对旧候选的适用性",
      "The original task direction changed; review the old candidate's applicability",
    ],
    analysis_execution_not_proven: [
      "尚无证据确认分析已成功执行",
      "Successful analysis execution is not proven",
    ],
    tool_version_changed: ["工具版本已变化", "The tool version changed"],
    memory_forgotten: ["研究记忆已遗忘", "The research memory was forgotten"],
    branch_forgotten: [
      "研究分支内容已遗忘",
      "The research branch content was forgotten",
    ],
    material: ["需要批准当前材料版本", "Approve the current material revision"],
    fragment: ["需要批准材料片段", "Approve the material fragment"],
  };
  const label = copy[code]?.[en ? 1 : 0];
  return label
    ? `${label}${identity.length ? ` · ${identity.join(":")}` : ""}`
    : contextReason(reason, en);
}
export function ImpactResults({
  items,
  selected,
  onSelect,
  en,
  disabled,
}: {
  items: ImpactItem[];
  selected: string[];
  onSelect: (selected: string[]) => void;
  en: boolean;
  disabled: boolean;
}) {
  const say = (zh: string, english: string) => (en ? english : zh);
  return (
    <ul>
      {items.map((item) => (
        <li key={item.key}>
          <h4>
            {item.name} · {impactLabel(item.status, en)}
          </h4>
          <ul>
            {item.reasons.map((reason, index) => (
              <li key={index}>{impactReason(reason, en)}</li>
            ))}
          </ul>
          {item.reusedFrom && (
            <p>
              {say("来源执行", "Source execution")}: {item.reusedFrom.runId} ·{" "}
              {say("原候选", "Original candidate")}:{" "}
              {item.reusedFrom.candidateId}
            </p>
          )}
          {item.kind === "claim" && <p>{say("原论断结果", "Original claim result")}: {item.runId} · {item.candidateId} · {item.rowId}</p>}
          {item.mapping && <p>{say("当前稿件位置", "Current document location")}: {item.mapping.sourceKey} · {item.mapping.claim}</p>}
          {item.requiredPermissions.length > 0 && (
            <>
              <p>
                {say(
                  "复核所需权限与资源",
                  "Permissions and resources needed for recheck",
                )}
              </p>
              <ul>
                {item.requiredPermissions.map((permission, index) => (
                  <li key={index}>{impactReason(permission, en)}</li>
                ))}
              </ul>
            </>
          )}
          {item.sources.length > 0 && (
            <details>
              <summary>
                {say("核对来源与身份", "Inspect sources and identities")}
              </summary>
              <pre className="kernel-json">
                {JSON.stringify(item.sources, null, 2)}
              </pre>
            </details>
          )}
          <label>
            <input
              type="checkbox"
              disabled={
                disabled || (item.kind === "claim" ? !item.canRecheck && item.status !== "reusable" : !["stale", "needs_review"].includes(item.status))
              }
              checked={selected.includes(item.key)}
              onChange={(event) => {
                onSelect(
                  event.target.checked
                    ? [...selected, item.key]
                    : selected.filter((key) => key !== item.key),
                );
              }}
            />
            {item.status === "reusable" ? say("纳入本轮覆盖，复用原结果", "Include in coverage using the historical result") : say("纳入本次增量复核", "Include in this incremental recheck")}
          </label>
        </li>
      ))}
    </ul>
  );
}

export function ImpactReviewPanel({
  projectId,
  runId,
  en,
  readOnly,
  onPrepared,
}: {
  projectId: string;
  runId: string;
  en: boolean;
  readOnly: boolean;
  onPrepared: (runId: string) => void;
}) {
  const [plan, setPlan] = useState<ImpactPlan>(),
    [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const say = (zh: string, english: string) => (en ? english : zh);
  useEffect(() => {
    setPlan(undefined);
    setSelected([]);
    setConfirmed(false);
    setError("");
  }, [projectId, runId]);
  useEffect(() => {
    const invalidate = () => {
      setPlan(undefined);
      setSelected([]);
      setConfirmed(false);
    };
    const channel = new BroadcastChannel("sestina-kernel-context");
    channel.onmessage = invalidate;
    window.addEventListener("sestina-kernel-context", invalidate);
    return () => {
      channel.close();
      window.removeEventListener("sestina-kernel-context", invalidate);
    };
  }, [projectId]);
  async function act(work: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (failure) {
      const code =
        failure && typeof failure === "object" && "code" in failure
          ? String(failure.code)
          : "operation_failed";
      setError(
        `${say("增量计划未能完成。请重新核对当前材料、任务范围与权限；没有自动执行复核。", "The incremental plan could not finish. Recheck current materials, task scope and permissions. No automatic recheck was started.")} (${code})`,
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="impact-review-panel">
      <summary>
        {say("变更影响与增量复核", "Change impact and incremental review")}
      </summary>
      <p>
        {say(
          "按当前任务选择的材料版本、研究目标和方法比较已有候选。结构失效和适用性待核不代表研究结论已经错误；缺少依赖也不代表不受影响。",
          "Compare existing candidates against this task's selected material revisions, goal and method. Structural staleness or uncertain applicability does not prove a research conclusion wrong; missing dependencies do not prove it unaffected.",
        )}
      </p>
      <Button
        disabled={busy}
        onClick={() => {
          void act(async () => {
            const value = (await researchRoomApi.kernel(
              projectId,
              "impact_preview",
              { input: { runId } },
              decodeLocalJson,
            )) as unknown as ImpactPlan;
            if (
              !Array.isArray(value.items) ||
              !Array.isArray(value.cycles) ||
              (value as unknown as { automaticExecution: unknown })
                .automaticExecution !== false
            )
              throw Error("invalid_payload");
            setPlan(value);
            setSelected([]);
            setConfirmed(false);
          });
        }}
      >
        {say("核对影响与可复用结果", "Check impact and reusable results")}
      </Button>
      {error && <p role="alert">{error}</p>}
      {plan && (
        <section aria-label={say("增量复核计划", "Incremental review plan")}>
          <h3>
            {say(
              "有依据的影响范围",
              "Impact supported by recorded dependencies",
            )}
          </h3>
          <ul>
            {(
              [
                "stale",
                "needs_review",
                "reusable",
                "blocked",
                "unknown",
              ] as const
            ).map((status) => (
              <li key={status}>
                {impactLabel(status, en)}: {plan.summary[status] ?? 0}
              </li>
            ))}
          </ul>
          {!plan.items.length && (
            <p>
              {say(
                "当前没有可供比较的候选记录。",
                "There are no candidate records to compare.",
              )}
            </p>
          )}
          <ImpactResults
            items={plan.items}
            selected={selected}
            onSelect={(value) => {
              setSelected(value);
              setConfirmed(false);
            }}
            en={en}
            disabled={busy || readOnly}
          />
          {plan.cycles.length > 0 && (
            <>
              <h4>
                {say(
                  "检测到循环依赖，已抑制自动连锁执行",
                  "Dependency cycles detected; automatic cascades are suppressed",
                )}
              </h4>
              <ul>
                {plan.cycles.map((cycle, index) => (
                  <li key={index}>{cycle.join(" → ")}</li>
                ))}
              </ul>
            </>
          )}
          <p>
            {say(
              "计划只创建一个新的任务草稿，并使用该任务的总预算。随后仍需核对可信范围、批准并启动；新增范围、模型接收方或资源不会自动获准。复核结果继续作为候选。",
              "This plan creates one new task draft under its total budget. Inspect the trusted scope, approve it and start it separately; new scope, model recipients or resources receive no automatic approval. Recheck results remain candidates.",
            )}
          </p>
          <label>
            <input
              type="checkbox"
              disabled={busy || readOnly || !selected.length}
              checked={confirmed}
              onChange={(event) => {
                setConfirmed(event.target.checked);
              }}
            />
            {say(
              "按以上所选项准备增量复核任务",
              "Prepare an incremental task for the selected items",
            )}
          </label>
          <Button
            disabled={busy || readOnly || !selected.length || !confirmed}
            onClick={() => {
              void act(async () => {
                const result = (await researchRoomApi.kernel(
                  projectId,
                  "impact_prepare",
                  {
                    input: {
                      runId,
                      planHash: plan.planHash,
                      selectedKeys: selected,
                      requestId: crypto.randomUUID(),
                    },
                  },
                  decodeLocalJson,
                )) as { runId: string };
                if (typeof result.runId !== "string")
                  throw Error("invalid_payload");
                setPlan(undefined);
                setSelected([]);
                setConfirmed(false);
                onPrepared(result.runId);
              });
            }}
          >
            {say(
              "创建待批准的增量任务",
              "Create incremental task for approval",
            )}
          </Button>
        </section>
      )}
    </details>
  );
}
