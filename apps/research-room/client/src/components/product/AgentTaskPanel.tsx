import { useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { OpinionDeliveryNavigation } from "./opinion-delivery-navigation.js";
import { desktop } from "../../api/desktop.js";
import { researchRoomApi, ResearchRoomApiError } from "../../api/client.js";
import {
  createRefreshCoordinator,
  type RefreshCoordinator,
} from "../../api/refresh-coordinator.js";
import {
  requireLocalValue,
  decodeLocalJson,
  decodeReview,
  decodeReviewView,
  type KernelReviewDto,
  type LocalJson,
} from "../../api/kernel-dto.js";
import {
  decodeMaterials,
  decodeMaterialSource,
  type MaterialListDto,
} from "../../api/material-dto.js";
import {
  decodeResearchDesignView,
  type ResearchDesignDraftInputDto,
  type ResearchDesignStepPrefillDto,
} from "../../api/research-design-dto.js";
import type { ManuscriptDraftInputDto } from "../../api/manuscript-dto.js";
import type { OpinionManuscriptBindingDto } from "../../api/opinions-dto.js";
import {
  decodeAgentRun,
  decodeAgentRuns,
  decodeAgentDetail,
  type AgentRunDto,
  type AgentDetailDto,
  type AgentBudgetDto,
  type AgentScopeDto,
} from "../../api/agent-dto.js";
import { renewedAgentScope } from "../../api/agent-scope-renewal.js";
import { Button } from "../primitives/Button.js";
import { AgentTaskRoom } from "./AgentTaskRoom.js";
import { AgentHostPanel } from "./AgentHostPanel.js";
import { ResearchWorkflowPanel } from "./ResearchWorkflowPanel.js";
import { LiteratureWorkflowPanel } from "./LiteratureWorkflowPanel.js";
import { AuthorEvidenceMatrixPanel } from "./AuthorEvidenceMatrixPanel.js";
import { ResultsWorkflowPanel } from "./ResultsWorkflowPanel.js";
import { WorkflowResults } from "./WorkflowResults.js";
import { OpinionWorkflowPanel } from "./OpinionWorkflowPanel.js";
import { ProjectOpinionFollowUps, type FollowUpTarget } from "./ProjectOpinionFollowUps.js";
import { opinionReviewCandidate, type OpinionReviewOrigin, type OpinionReviewRoute } from "./opinion-review-origin.js";
import { AgentAnalysisPanel } from "./AgentAnalysisPanel.js";
import {
  AgentContextSelection,
  type AgentContextDraft,
} from "./AgentContextSelection.js";
import { AgentMemoryProposal, AgentRunContext } from "./AgentRunContext.js";
import { ResearchBranchCompare } from "./ResearchBranchCompare.js";
import { ImpactReviewPanel } from "./ImpactReviewPanel.js";
import type { OpinionCreatedTask, OpinionTaskPrefill } from "./opinion-task-handoff.js";
import "../../styles/continuity.css";
import "../../styles/agent-task.css";

type TaskView = "list" | "create" | "detail";
type TaskWorkflow = "general" | "research" | "literature" | "matrix" | "results" | "opinion";

function TaskDetailsDisclosure({ collapsed, en, children }: { collapsed: boolean; en: boolean; children: ReactNode }) {
  return collapsed
    ? <details><summary>{en ? "Run details" : "运行详情"}</summary>{children}</details>
    : <>{children}</>;
}

export function AgentHostScopeDisclosure({ host, en, managed = false }: {
  host: NonNullable<AgentScopeDto["host"]>;
  en: boolean;
  managed?: boolean;
}) {
  const execution = host.execution, network = execution?.network, authentication = execution?.authentication;
  const say = (zh: string, english: string) => en ? english : zh;
  return (
    <section aria-label={say("Host 执行授权", "Host execution authorization")}>
      <h3>{say("Host 执行授权", "Host execution authorization")}</h3>
      <dl style={{ overflowWrap: "anywhere" }}>
        <div><dt>{say("所选 Host", "Selected Host")}</dt><dd>{host.product} · {host.version}</dd></div>
        {execution && <>
          <div><dt>{say("执行边界", "Execution boundary")}</dt><dd>{execution.boundary}</dd></div>
          <div><dt>{say("配置引用", "Configuration reference")}</dt><dd>{execution.configurationId}</dd></div>
          <div><dt>{say("请求模型（未经验证）", "Requested model (unverified)")}</dt><dd>{execution.requestedModel ?? say("未配置模型请求", "No model request configured")}</dd></div>
          <div><dt>{say("运行时摘要", "Runtime digest")}</dt><dd>{execution.runtimeDigest}</dd></div>
        </>}
        <div>
          <dt>{say("Host 网络目标", "Host network origin")}</dt>
          <dd>{network?.origin ?? say("未授予网络权限", "No network permission granted")}</dd>
        </div>
        {network && <div>
          <dt>{managed ? say("网络上限（并发连接／任务累计字节／任务时窗毫秒）", "Network limits (concurrent connections / task bytes / task window milliseconds)") : say("网络上限（连接数／字节／毫秒）", "Network limits (connections / bytes / milliseconds)")}</dt>
          <dd>{network.maxConnections} / {network.maxBytes} / {network.maxDurationMs}</dd>
        </div>}
        <div>
          <dt>{say("凭证引用（不是密钥）", "Credential reference (not the key)")}</dt>
          <dd>{authentication?.credentialId ?? say("未授予身份验证权限", "No authentication permission granted")}</dd>
        </div>
        {authentication && <>
          <div><dt>{authentication.kind === "broker" ? say("凭证归属", "Credential ownership") : say("凭证环境变量", "Credential environment variable")}</dt><dd>{authentication.kind === "broker" ? say("Sestina 主进程内存租约；子进程无密钥", "Sestina main-process memory lease; no key in the child") : authentication.variable}</dd></div>
          <div><dt>{say("凭证代次", "Credential generation")}</dt><dd>{authentication.generation}</dd></div>
        </>}
      </dl>
      {execution?.boundary === "windows_lpac_brokered_v1" && <p>{say("独立 Pi：一个受限进程、512 MiB 内存、最多 120 秒 CPU 与 300 秒墙钟上限；无法直接联网、写盘或启动子进程。", "Standalone Pi: one confined process, 512 MiB memory, at most 120 CPU seconds and 300 wall seconds. No direct network, disk writes or child processes.")}{managed
        ? say("受管多步模式可根据获准工具结果继续请求，每次发送均重新复核范围并计入任务总预算。未来正文未逐字预审；无自动重试、压缩或重开重放。", "Managed multi-step mode may continue from approved tool results. Every send is rechecked and charged to the total task budget. Future bodies are not individually pre-approved; no automatic retry, compaction or restart replay.")
        : say("只发送已预览的正文一次，无重试、自动续跑或后台请求。", "Sends the previewed body once, with no retry, automatic continuation or background requests.")}{network?.origin.startsWith("http://127.0.0.1:") && <strong>{say(" 本任务使用本地合成工程服务，未验证真实模型。", " This task uses a local synthetic engineering service; no real model has been validated.")}</strong>}</p>}
      <p>{execution?.boundary === "windows_lpac_brokered_v1" ? say("配置、网络上限或凭证引用变化后需要重新授权。用量按实际响应记录；响应未提供时保持未知。费用与远端留存未核验。", "Configuration, network limits or credential reference changes require fresh approval. Usage is recorded only when supplied by the response; otherwise it remains unknown. Cost and remote retention are unverified.") : say(
        "配置、网络上限或凭证引用变化后需要重新授权。内部模型调用、token、费用与远端留存仍未知。",
        "Configuration, network limits or credential reference changes require fresh approval. Internal model calls, tokens, costs and remote retention remain unknown.",
      )}</p>
    </section>
  );
}

export function AgentTaskPanel({
  projectId,
  en,
  readOnly,
  onReview,
  onOpinionReview,
  returnToOpinion,
  initialRunId,
  designDraftInput,
  designBase,
  designStepPrefill,
  manuscriptDraftInput,
  opinionManuscript,
  initialOpinionCandidateId,
  onOpinionRoundOpened,
  onDesignCandidateSaved,
  onDesignStepRun,
  onManuscriptCandidateSaved,
  onManuscriptRunCreated,
  onDesignRunCreated,
  onDiscardPrefill,
  onReturnDesign,
  onSelectRun,
  guardNavigation,
}: {
  projectId: string;
  en: boolean;
  readOnly: boolean;
  onReview: (r: KernelReviewDto) => void;
  onOpinionReview: (route: OpinionReviewRoute) => void;
  returnToOpinion?: OpinionReviewRoute;
  initialRunId?: string;
  designDraftInput?: ResearchDesignDraftInputDto;
  designBase?: { candidateId: string; draftId: string };
  designStepPrefill?: ResearchDesignStepPrefillDto;
  manuscriptDraftInput?: ManuscriptDraftInputDto;
  opinionManuscript?: OpinionManuscriptBindingDto;
  initialOpinionCandidateId?: string;
  onOpinionRoundOpened?: () => void;
  onDesignCandidateSaved?: () => void;
  onDesignStepRun?: (run: AgentRunDto) => void;
  onManuscriptCandidateSaved?: (manuscriptId: string) => void;
  onManuscriptRunCreated?: () => void;
  onDesignRunCreated?: (runId: string) => void;
  onDiscardPrefill?: () => void;
  onReturnDesign?: () => void;
  onSelectRun?: (runId: string | undefined) => void;
  guardNavigation?: (proceed: () => void) => void;
}) {
  const startingWorkflow: TaskWorkflow | undefined = opinionManuscript || initialOpinionCandidateId
    ? "opinion"
    : designStepPrefill
      ? ["evidence_matrix", "literature_draft"].includes(designStepPrefill.prefill.workflow.kind)
        ? "literature"
        : ["claim_check", "screening", "analysis"].includes(designStepPrefill.prefill.workflow.kind)
          ? "research"
          : designStepPrefill.prefill.workflow.kind === "results_draft"
            ? "results"
            : designStepPrefill.prefill.workflow.kind === "opinion_decompose" ? "opinion" : undefined
      : designDraftInput || manuscriptDraftInput ? "general" : undefined;
  const [taskView, setTaskView] = useState<TaskView>(() => startingWorkflow || designStepPrefill ? "create" : initialRunId ? "detail" : "list");
  const [workflow, setWorkflow] = useState<TaskWorkflow | undefined>(startingWorkflow);
  const deliveryTarget = useContext(OpinionDeliveryNavigation)?.target;
  const [followUp, setFollowUp] = useState<FollowUpTarget | undefined>(() => returnToOpinion?.target ?? (deliveryTarget && {
    roundCandidateId: deliveryTarget.roundCandidateId, itemId: deliveryTarget.itemId,
    label: en ? "Revision delivery · opinion" : "返修交付 · 意见事项",
  }));
  const [scopeRound, setScopeRound] = useState<string>();
  const currentFollowUp = useRef(followUp);
  currentFollowUp.current = followUp;
  const openReplyReview = (origin: OpinionReviewOrigin) => {
    if (!alive.current || currentFollowUp.current !== followUp ||
        (followUp && (followUp.roundCandidateId !== origin.roundCandidateId || followUp.itemId !== origin.itemId))) return;
    const target = followUp ?? { roundCandidateId: origin.roundCandidateId, itemId: origin.itemId, label: say("意见与回复", "Opinions and replies") };
    const open = () => { onOpinionReview({ projectId, target, origin }); };
    if (guardNavigation) guardNavigation(open); else open();
  };
  const resumeReplyReview = async (origin: OpinionReviewOrigin) => {
    const { review: saved } = await researchRoomApi.kernel(projectId, "read", { reviewId: origin.reviewId }, decodeReviewView);
    if (saved.id !== origin.reviewId || saved.terminalOutcome || saved.status === "cancelled")
      throw Error("opinion_review_conflict");
    // Only a local interruption before effect preparation needs the write path.
    const review = saved.effectDraft || readOnly ? saved : await researchRoomApi.kernel(projectId, "workflow_opinions_prepare_replies", { input: {
      resumeReviewId: origin.reviewId, candidateId: origin.roundCandidateId, draftId: origin.draftId,
      preparedMaterialId: origin.candidateId, matrixRevisionId: origin.matrixRevisionId,
      responseId: origin.responseId, itemId: origin.itemId,
    } }, decodeReview);
    if (review.id !== origin.reviewId || opinionReviewCandidate(review) !== origin.candidateId)
      throw Error("opinion_binding_changed");
    openReplyReview(origin);
  };
  const [visitedWorkflows, setVisitedWorkflows] = useState<Set<TaskWorkflow>>(
    () => new Set(startingWorkflow ? [startingWorkflow] : []),
  );
  const [editingScope, setEditingScope] = useState(false);
  const [opinionPrefill, setOpinionPrefill] = useState<OpinionTaskPrefill>();
  const [createdOpinionTask, setCreatedOpinionTask] = useState<OpinionCreatedTask>();
  const appliedOpinionPrefill = useRef<OpinionTaskPrefill | undefined>(undefined);
  const previousRunId = useRef(initialRunId);
  const lastSelectedRun = useRef<string | undefined>(initialRunId);
  const runButtons = useRef<Record<string, HTMLButtonElement | null>>({});
  const newTaskButton = useRef<HTMLButtonElement>(null);
  const taskListHeading = useRef<HTMLHeadingElement>(null);
  const pendingWorkflowEvent = useRef<{ type: string; detail: unknown } | undefined>(undefined);
  const forwardingWorkflowEvent = useRef(false);
  const scopePanel = useRef<HTMLDivElement>(null);
  const taskRoot = useRef<HTMLElement>(null);
  const [runs, setRuns] = useState<AgentRunDto[]>([]),
    [detail, setDetail] = useState<AgentDetailDto>(),
    [materials, setMaterials] = useState<MaterialListDto>({
      artifacts: [],
      candidates: [],
    });
  const [runsLoaded, setRunsLoaded] = useState(false);
  const [materialError, setMaterialError] = useState("");
  const [providerError, setProviderError] = useState("");
  const materialsLoaded = useRef(false);
  const providerLoaded = useRef(false);
  const [goal, setGoal] = useState(""),
    [direction, setDirection] = useState(""),
    [selected, setSelected] = useState<string[]>([]),
    [outbound, setOutbound] = useState(true),
    [hours, setHours] = useState(2);
  const [mode, setMode] = useState<
      "single" | "parallel" | "independent" | "open"
    >("single"),
    [participants, setParticipants] = useState(3),
    [hostProduct, setHostProduct] = useState("chatgpt-desktop");
  const [executionHost,setExecutionHost] = useState("");
  const [piMode, setPiMode] = useState("strict_request");
  const [analysisEnabled, setAnalysisEnabled] = useState(false);
  const [teamAnalysisEnabled, setTeamAnalysisEnabled] = useState(false);
  const [piTokens, setPiTokens] = useState(200000);
  const [piSeconds, setPiSeconds] = useState(300);
  const [budget, setBudget] = useState<AgentBudgetDto>({
      requests: 12,
      tools: 60,
      outputTokens: 1024,
      candidateBytes: 2097152,
      concurrency: 1,
    }),
    [provider, setProvider] = useState<AgentScopeDto["provider"] | null>(null);
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [candidate, setCandidate] = useState(""),
    [full, setFull] = useState(false);
  const [candidatePage, setCandidatePage] = useState<{
    candidateId: string;
    offset: number;
    totalCharacters: number;
    nextOffset: number | null;
  }>();
  const [adjustMaterials, setAdjustMaterials] = useState(false),
    [renewLimits, setRenewLimits] = useState(false),
    [handoff, setHandoff] = useState<LocalJson | null>(null),
    [handoffRunId, setHandoffRunId] = useState<string>(),
    [hostSession, setHostSession] = useState("");
  const [contextExport, setContextExport] = useState(""),
    [proposalImport, setProposalImport] = useState("");
  const [taskContext, setTaskContext] = useState<AgentContextDraft>(),
    [adjustContext, setAdjustContext] = useState(false);
  const alive = useRef(true),
    current = useRef<string | undefined>(undefined),
    dirty = useRef(false),
    before = useRef<number | undefined>(undefined),
    refreshCoordinator = useRef<RefreshCoordinator | undefined>(undefined);
  dirty.current = Boolean(
    goal.trim() ||
    direction.trim() ||
    hostSession.trim() ||
    proposalImport.trim() ||
    selected.length ||
    teamAnalysisEnabled ||
    taskContext !== undefined ||
    adjustContext ||
    adjustMaterials ||
    renewLimits,
  );
  const say = (zh: string, english: string) => (en ? english : zh);
  const workflowNames: Record<TaskWorkflow, string> = {
    general: say("通用研究任务", "General research task"),
    research: say("核查、筛选与分析", "Claim checks, screening and analysis"),
    literature: say("文献研究", "Literature research"),
    matrix: say("作者证据矩阵", "Author evidence matrix"),
    results: say("研究结果", "Research results"),
    opinion: say("意见与回复", "Opinions and replies"),
  };
  const activateWorkflow = (next: TaskWorkflow) => {
    setVisitedWorkflows((visited) => new Set([...visited, next]));
    setWorkflow(next);
    setTaskView("create");
    setEditingScope(false);
  };
  useEffect(() => {
    const targets: Record<string, TaskWorkflow> = {
      "sestina-author-matrix-open": "matrix",
      "sestina-literature-select": "literature",
      "sestina-register-literature-prefill": "literature",
      "sestina-results-select": "results",
      "sestina-workflow-prefill": "research",
    };
    const forward = (event: Event) => {
      if (forwardingWorkflowEvent.current) return;
      const target = targets[event.type];
      if (!target) return;
      setOpinionPrefill(undefined);
      appliedOpinionPrefill.current = undefined;
      if (taskView === "create" && workflow === target) return;
      event.stopImmediatePropagation();
      pendingWorkflowEvent.current = { type: event.type, detail: (event as CustomEvent).detail };
      activateWorkflow(target);
    };
    for (const type of Object.keys(targets)) window.addEventListener(type, forward, true);
    return () => {
      for (const type of Object.keys(targets)) window.removeEventListener(type, forward, true);
    };
  }, [taskView, workflow]);
  useEffect(() => {
    if (taskView !== "create" || !workflow) return;
    const form = taskRoot.current?.querySelector<HTMLDetailsElement>(`[data-task-workflow="${workflow}"] > details`);
    if (form) form.open = true;
  }, [taskView, workflow]);
  useEffect(() => {
    const pending = pendingWorkflowEvent.current;
    if (!pending || taskView !== "create" || !workflow) return;
    pendingWorkflowEvent.current = undefined;
    forwardingWorkflowEvent.current = true;
    try {
      window.dispatchEvent(new CustomEvent(pending.type, { detail: pending.detail }));
    } finally {
      forwardingWorkflowEvent.current = false;
    }
  }, [taskView, workflow]);
  const labels: Record<string, string> = en
    ? {
        draft: "Awaiting approval",
        ready: "Ready",
        running: "Running",
        pause_requested: "Pausing",
        paused: "Paused",
        awaiting_user: "Needs your input",
        cancel_requested: "Cancellation requested",
        cancelled: "Cancelled",
        completed: "Candidates ready",
        failed: "Stopped",
        uncertain: "Execution outcome unknown",
      }
    : {
        draft: "等待授权",
        ready: "可以开始",
        running: "正在执行",
        pause_requested: "正在暂停",
        paused: "已暂停",
        awaiting_user: "需要您处理",
        cancel_requested: "已请求取消",
        cancelled: "已取消",
        completed: "候选已备齐",
        failed: "执行已停止",
        uncertain: "执行结果未知",
      };
  const eventLabel = (type: string) => {
    const events: Record<string, string> = {
      run_created: say("任务草稿已保存", "Task draft saved"),
      grant_approved: say("任务范围已批准", "Task scope approved"),
      direction_changed: say("用户已调整任务目标", "Task goal changed by user"),
      run_started: say("开始执行", "Execution started"),
      request_prepared: say("已预留资源", "Resources reserved"),
      request_started: say("已派发请求", "Request dispatched"),
      tool_started: say("开始工具操作", "Tool action started"),
      tool_result: say("工具结果已保存", "Tool result saved"),
      response_received: say("已收到响应", "Response received"),
      request_failed: say("操作未完成", "Operation did not complete"),
      stale_result: say(
        "已记录原方向的迟到结果",
        "Late result recorded under its original direction",
      ),
      candidate_created: say("候选已保存", "Candidate saved"),
      progress_warning: say(
        "正在检查重复动作",
        "Repeated actions under review",
      ),
      cancel_requested: say("已请求取消", "Cancellation requested"),
      pause_requested: say("已请求暂停", "Pause requested"),
    };
    return (
      events[type] ??
      (type.startsWith("run_") ? labels[type.slice(4)] : undefined) ??
      say("执行状态已更新", "Execution state updated")
    );
  };
  const explain = (e: unknown) => {
    const code =
      e && typeof e === "object" && "code" in e
        ? String(e.code)
        : "operation_failed";
    const text: Record<string, string> = {
      host_authentication_rejected: say("接收方拒绝了认证或账户权限（401/403）。请在外部助手的会话设置中核对接收方与模型，并通过可信窗口重新输入有效 API 密钥。本次不会自动重试；发送记录和未知消费仍保留。", "The recipient rejected authentication or account access (401/403). Check the recipient and model in the assistant session settings, and enter a valid API key in the trusted window. There is no automatic retry; the sent record and unknown consumption remain."),
      host_response_rejected: say("接收方返回了非成功状态或不支持的响应格式。请核对模型、账户权限和服务状态。本次不会自动重试；已发送请求保留在记录中。", "The recipient returned an unsuccessful status or unsupported response format. Check the model, account access, and service status. There is no automatic retry; the sent request remains recorded."),
      host_authentication_required: say("当前项目会话缺少联网配置或凭证。请在外部助手的会话设置中通过可信窗口配置，然后重新准备任务授权。", "This project session needs network settings and a credential. Configure them through the trusted window in the assistant session settings, then prepare task approval again."),
      credential_binding_mismatch: say("会话凭证已失效或归属发生变化。请通过外部助手的可信设置重新配置，并重新批准任务范围。已发送结果仍按原记录处理，不会自动重发。", "The session credential expired or its binding changed. Configure it again through the assistant's trusted settings and approve the task scope again. Sent results keep their original records and are not resent automatically."),
      host_execution_boundary_unavailable: say("Windows 隔离运行时不可用。请在外部助手中重新探测随应用安装的 Pi；若仍失败，请修复或重新安装此本地预览版。任务不会以不受限方式运行。", "Windows isolation is unavailable. Probe the bundled Pi again in External assistants. If it still fails, repair or reinstall this Local Preview. The task will not run without confinement."),
      host_execution_boundary_unverified: say("该 Host 的工具或文件隔离边界尚未验证，未启动模型。可使用候选交接，或完成能力卡所列隔离接入。", "This Host's tool/file boundary is unverified; no model was started. Use candidate handoff or complete the isolation steps in its capability card."),
      host_not_connected: say("请先探测已安装 Host，并重新准备任务授权。", "Probe the installed Host first, then prepare task approval again."),
      host_resume_requires_reconciliation: say("外部会话恢复需要核对原会话，不能自动重发未知请求。", "Reconcile the exact external session before resuming; unknown requests are not resent."),
      host_cleanup_unconfirmed: say("本次 Host 进程停止尚未确认，保留未知状态。", "Stopping this Host process is unconfirmed; its state remains unknown."),
      confirmation_declined: say(
        "已取消批准，任务尚未获准执行。",
        "Approval cancelled. The task has no execution permission.",
      ),
      operation_unknown: say(
        "上次请求可能已执行，不能自动重发。请查看请求记录，保留未知状态或取消任务。",
        "The last request may have executed. It cannot be resent automatically. Inspect its record or cancel the task.",
      ),
      configuration_changed: say(
        "模型连接已更改，请重新建立并批准任务范围。",
        "The model connection changed. Prepare and approve a new task scope.",
      ),
      outbound_permission_denied: say(
        "上下文含仅限本机的材料，已阻止后续发送。可调整材料范围后继续。",
        "Context contains local-only material. Sending was blocked. Adjust the material scope before continuing.",
      ),
      budget_exhausted: say(
        "已达到任务总上限。已保存的候选仍可查看。",
        "The task limit was reached. Saved candidates remain available.",
      ),
      grant_expired: say(
        "任务授权已过期，请调整范围并重新批准。",
        "Task permission expired. Update and approve its scope.",
      ),
      provider_unavailable: say(
        "请先在设置中配置模型连接。手动材料和审议仍可使用。",
        "Configure a model connection in Settings. Manual materials and Review remain available.",
      ),
      stalled: say(
        "重复操作没有新增进展，任务已暂停。请调整目标。",
        "Repeated actions added no progress. The task paused; adjust its goal.",
      ),
    };
    return (
      text[code] ??
      `${say("任务操作未完成，请检查范围或重新打开查看已保存结果。", "The operation did not complete. Check scope or reopen saved results.")} (${code})`
    );
  };
  const load = async (isCurrent: () => boolean) => {
    const selectedRunId = current.current;
    const selectedBefore = before.current;
    const rows = await researchRoomApi.kernel(
      projectId,
      "agent_list",
      {},
      decodeAgentRuns,
    );
    if (!isCurrent()) return;
    setRuns(rows);
    setRunsLoaded(true);
    if (selectedRunId) {
      const d = await researchRoomApi.kernel(
        projectId,
        "agent_read",
        {
          input: {
            runId: selectedRunId,
            ...(selectedBefore === undefined ? {} : { before: selectedBefore }),
          },
        },
        decodeAgentDetail,
      );
      if (
        isCurrent() &&
        current.current === selectedRunId &&
        before.current === selectedBefore
      )
        setDetail(d);
    } else if (isCurrent() && current.current === undefined) {
      setDetail(undefined);
    }
  };
  const refreshNow = () => {
    const coordinator = refreshCoordinator.current;
    return coordinator
      ? coordinator.refreshAfterCurrent()
      : load(() => alive.current);
  };
  const selectReadTarget = (runId: string | undefined, beforeOffset?: number) => {
    current.current = runId;
    before.current = beforeOffset;
    refreshCoordinator.current?.invalidate();
    setDetail(undefined);
  };
  const showRun = (runId: string) => {
    lastSelectedRun.current = runId;
    selectReadTarget(runId);
    setTaskView("detail");
    setCandidate("");
    setCandidatePage(undefined);
    onSelectRun?.(runId);
  };
  const showTaskList = () => {
    const pendingPrefill = taskView === "create" && Boolean(
      designDraftInput ?? designStepPrefill ?? manuscriptDraftInput ?? opinionManuscript ?? initialOpinionCandidateId,
    );
    const proceed = () => {
      if (pendingPrefill && onDiscardPrefill) {
        onDiscardPrefill();
        setGoal("");
        setSelected([]);
        setTaskContext(undefined);
        setVisitedWorkflows(new Set());
        setWorkflow(undefined);
      }
      setDirection("");
      setAdjustMaterials(false);
      setRenewLimits(false);
      setAdjustContext(false);
      setHostSession("");
      setProposalImport("");
      selectReadTarget(undefined);
      setTaskView("list");
      setEditingScope(false);
      onSelectRun?.(undefined);
      requestAnimationFrame(() => {
        const selectedButton = lastSelectedRun.current ? runButtons.current[lastSelectedRun.current] : undefined;
        (selectedButton ?? newTaskButton.current ?? taskListHeading.current)?.focus();
      });
    };
    if ((pendingPrefill || direction.trim() || adjustMaterials || renewLimits || adjustContext || hostSession.trim() || proposalImport.trim()) && guardNavigation)
      guardNavigation(proceed);
    else proceed();
  };
  const perform = async (work?: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    refreshCoordinator.current?.invalidate();
    let workFailed = false;
    try {
      if (work) await work();
    } catch (e) {
      workFailed = true;
      if (alive.current) setError(explain(e));
    }
    try {
      await refreshNow();
    } catch (e) {
      if (!workFailed && alive.current) setError(explain(e));
    } finally {
      if (alive.current) setBusy(false);
    }
  };
  useEffect(() => {
    alive.current = true;
    if (previousRunId.current !== initialRunId) {
      setFollowUp(undefined);
      previousRunId.current = initialRunId;
      setTaskView(initialRunId ? "detail" : "list");
      if (initialRunId) lastSelectedRun.current = initialRunId;
      setDetail(undefined);
    }
    current.current = initialRunId;
    before.current = undefined;
    const coordinator = createRefreshCoordinator(load);
    refreshCoordinator.current = coordinator;
    void coordinator.request().catch((e: unknown) => {
      if (alive.current) setError(explain(e));
    });
    const interval = setInterval(() => {
      if (current.current)
        void coordinator.request().catch((e: unknown) => {
          if (
            e instanceof ResearchRoomApiError &&
            e.code === "confirmation_in_progress"
          )
            return;
          if (alive.current) setError(explain(e));
        });
    }, 1200);
    const leave = (e: Event) => {
      if (dirty.current) {
        e.preventDefault();
        const d = (e as CustomEvent<{ discard?: () => void } | undefined>)
          .detail;
        if (d)
          d.discard = () => {
            dirty.current = false;
          };
      }
    };
    window.addEventListener("sestina-before-navigate", leave);
    const invalidateContext = () => {
      setCandidate("");
      setCandidatePage(undefined);
      coordinator.invalidate();
      void coordinator.refreshAfterCurrent().catch((e: unknown) => {
        if (alive.current) setError(explain(e));
      });
    };
    const contextChannel = new BroadcastChannel("sestina-kernel-context");
    contextChannel.onmessage = invalidateContext;
    window.addEventListener("sestina-kernel-context", invalidateContext);
    return () => {
      alive.current = false;
      coordinator.dispose();
      if (refreshCoordinator.current === coordinator)
        refreshCoordinator.current = undefined;
      clearInterval(interval);
      contextChannel.close();
      window.removeEventListener("sestina-kernel-context", invalidateContext);
      window.removeEventListener("sestina-before-navigate", leave);
    };
  }, [projectId, initialRunId]);
  useEffect(() => {
    if (readOnly) return;
    let active = true;
    const needsMaterials = (taskView === "create" && Boolean(workflow)) || taskView === "detail" || editingScope;
    const needsProvider = editingScope || (taskView === "create" && (workflow === "general" || workflow === "research"));
    if (needsMaterials && !materialsLoaded.current) {
      void researchRoomApi.kernel(projectId, "materials", {}, decodeMaterials).then((value) => {
        if (!active) return;
        setMaterials(value);
        materialsLoaded.current = true;
        setMaterialError("");
      }).catch((failure: unknown) => {
        if (active) setMaterialError(explain(failure));
      });
    }
    if (needsProvider && !providerLoaded.current) {
      void researchRoomApi.kernel(projectId, "agent_options", {}, decodeLocalJson).then((raw) => {
        if (!active) return;
        const value = raw as unknown as { provider: AgentScopeDto["provider"] | null };
        setProvider(value.provider);
        providerLoaded.current = true;
        setProviderError("");
        if (value.provider) setBudget((currentBudget) => ({
          ...currentBudget,
          outputTokens: Math.min(currentBudget.outputTokens, value.provider?.maxOutputTokens ?? currentBudget.outputTokens),
        }));
      }).catch((failure: unknown) => {
        if (active) setProviderError(explain(failure));
      });
    }
    return () => { active = false; };
  }, [projectId, readOnly, taskView, workflow, editingScope]);
  useEffect(() => {
    if (!designDraftInput) return;
    setGoal(designDraftInput.goal);
    setSelected([...new Set(designDraftInput.materials.map((material) => material.revisionId))]);
    setOutbound(designDraftInput.materials.some((material) => material.outbound));
    setExecutionHost("pi-cli");
    setPiMode("delegated_task");
    setMode("single");
  }, [designDraftInput]);
  useEffect(() => {
    if (!manuscriptDraftInput) return;
    setGoal(manuscriptDraftInput.goal);
    setSelected([...new Set(manuscriptDraftInput.materials.map((material) => material.revisionId))]);
    setOutbound(false);
    setExecutionHost("pi-cli");
    setPiMode("delegated_task");
    setMode("single");
  }, [manuscriptDraftInput]);
  const scopeMaterials = async () =>
    Promise.all(
      selected.map(async (revisionId) => {
        const artifact = materials.artifacts.find((a) =>
          a.revisions.some((r) => r.id === revisionId),
        );
        if (!artifact) throw Error("source_missing");
        const source = await researchRoomApi.kernel(
          projectId,
          "material_source",
          { input: { artifactId: artifact.id, revisionId } },
          decodeMaterialSource,
        );
        return {
          artifactId: artifact.id,
          revisionId,
          fragmentIds: source.fragments.map((f) => f.id),
          contentHash: source.material.parsed.digest,
          permissionVersion: source.material.privacyVersion,
          outbound,
        };
      }),
    );
  const create = () =>
    perform(async () => {
      const requestId = manuscriptDraftInput?.requestId ?? designDraftInput?.requestId ?? crypto.randomUUID();
      const run = await researchRoomApi.kernel(
        projectId,
        "agent_create",
        {
          input: {
            requestId,
            goal: manuscriptDraftInput?.goal ?? designDraftInput?.goal ?? goal,
            ...(executionHost ? {hostProduct:executionHost} : {}),
            ...(executionHost === "pi-cli" && piMode === "delegated_task" ? { managedPi: { schemaVersion: "1.0.0", maxTokens: piTokens, maxDurationMs: piSeconds * 1000 } } : {}),
            ...(executionHost === "pi-cli" && piMode === "delegated_task" && mode === "single" && analysisEnabled ? { analysis: true } : {}),
            ...(executionHost === "pi-cli" && piMode === "delegated_task" && mode !== "single" && teamAnalysisEnabled ? { teamAnalysis: true } : {}),
            materials: manuscriptDraftInput
              ? manuscriptDraftInput.materials.map((material) => ({ ...material, outbound: material.outbound && outbound }))
              : designDraftInput
                ? designDraftInput.materials.map((material) => ({ ...material, outbound: material.outbound && outbound }))
                : await scopeMaterials(),
            ...(manuscriptDraftInput ? { workflow: manuscriptDraftInput.workflow } : designDraftInput ? { workflow: designDraftInput.workflow } : {}),
            ...(designStepPrefill ? { designOrigin: designStepPrefill.origin } : {}),
            budget: { ...budget },
            ...(designStepPrefill
              ? { context: designStepPrefill.prefill.context as unknown as LocalJson }
              : taskContext
                ? { context: taskContext as unknown as LocalJson }
                : {}),
            ...(mode !== "single"
              ? {
                  collaboration: {
                    schemaVersion: "1.0.0",
                    mode,
                    participants,
                    depth: 1,
                  },
                }
              : {}),
            validUntil: new Date(Date.now() + hours * 3600000).toISOString(),
          },
        },
        decodeAgentRun,
      );
      showRun(run.id);
      setGoal("");
      setSelected([]);
      setTaskContext(undefined);
      if (designDraftInput) onDesignRunCreated?.(run.id);
      if (manuscriptDraftInput) onManuscriptRunCreated?.();
      if (designStepPrefill) {
        await researchRoomApi.kernel(
          projectId,
          "workflow_research_design_link_run",
          { input: { candidateId: designStepPrefill.origin.candidateId, draftId: designStepPrefill.origin.draftId, stepId: designStepPrefill.origin.stepId, requestId: designStepPrefill.requestId, runId: run.id } },
          decodeLocalJson,
        );
        onDesignStepRun?.(run);
      }
    });
  const workflowCreated = async (run: AgentRunDto) => {
    if (designStepPrefill) {
      try {
        await researchRoomApi.kernel(
          projectId,
          "workflow_research_design_link_run",
          { input: { candidateId: designStepPrefill.origin.candidateId, draftId: designStepPrefill.origin.draftId, stepId: designStepPrefill.origin.stepId, requestId: designStepPrefill.requestId, runId: run.id } },
          decodeLocalJson,
        );
      } catch {
        showRun(run.id);
        await perform();
        if (alive.current) setError(say(
          "任务已保存，但未能确认与设计步骤的关联。请先打开设计核对，再决定是否重试。",
          "The task was saved, but its design-step link could not be confirmed. Check the design before retrying.",
        ));
        return;
      }
      if (onDesignStepRun) {
        onDesignStepRun(run);
        lastSelectedRun.current = run.id;
        selectReadTarget(run.id);
        setTaskView("detail");
        setCandidate("");
        setCandidatePage(undefined);
        await perform();
        return;
      }
    }
    showRun(run.id);
    await perform();
  };
  const completeOpinionPrefill = (run: AgentRunDto, target: "research" | "literature" | "results") => {
    const prefill = opinionPrefill;
    if (!prefill) return false;
    const expectedTarget = prefill.kind === "literature" ? "literature" : prefill.kind === "results" ? "results" : "research";
    if (target !== expectedTarget) return false;
    const kind = run.scope.workflow?.kind;
    const matches = prefill.kind === "literature" ? kind === "evidence_matrix"
      : prefill.kind === "results" ? kind === "results_draft"
        : kind === prefill.kind;
    const linked = appliedOpinionPrefill.current === prefill && matches;
    if (linked) setCreatedOpinionTask({ itemId: prefill.itemId, roundCandidateId: prefill.roundCandidateId, run });
    appliedOpinionPrefill.current = undefined;
    setOpinionPrefill(undefined);
    return !linked;
  };
  const finishWorkflow = (run: AgentRunDto, target: "research" | "literature" | "results") => {
    const unlinked = completeOpinionPrefill(run, target);
    void workflowCreated(run).then(() => {
      if (unlinked && alive.current) setError(say(
        "任务已创建，但原意见预填未应用或任务类型已改变，未自动关联。请返回原意见核对。",
        "The task was created, but the opinion prefill was not applied or its task type changed, so it was not linked. Return to the original opinion and check it.",
      ));
    });
  };
  const action = (
    name:
      | "agent_start"
      | "agent_pause"
      | "agent_cancel"
      | "agent_revoke"
      | "agent_approve",
  ) =>
    perform(() => {
      if (!detail) throw Error("task_missing");
      const workflow = detail.run.scope.workflow;
      const approvesLocalAnalysis = name === "agent_approve" && !desktop() &&
        workflow?.kind === "analysis" && workflow.config.backend === "trusted_statistics";
      return researchRoomApi.kernel(
        projectId,
        name,
        {
          ...(approvesLocalAnalysis ? { confirmed: true } : {}),
          input: {
            runId: detail.run.id,
            ...(name === "agent_approve"
              ? { expectedRevision: detail.run.revision }
              : {}),
          },
        },
        decodeLocalJson,
      );
    });
  const showCandidate = (candidateId: string, offset = 0) =>
    perform(async () => {
      if (!detail) throw Error("task_missing");
      const value = (await researchRoomApi.kernel(
        projectId,
        "agent_candidate",
        { input: { runId: detail.run.id, candidateId, offset, limit: 6000 } },
        decodeLocalJson,
      )) as {
        text: string;
        offset: number;
        totalCharacters: number;
        nextOffset: number | null;
      };
      setCandidate(value.text);
      setCandidatePage({
        candidateId,
        offset: value.offset,
        totalCharacters: value.totalCharacters,
        nextOffset: value.nextOffset,
      });
    });
  const candidates =
    (detail?.highlights ?? detail?.records)
      ?.filter((r) => r.kind === "candidate" && r.payload.status === "indexed")
      .sort(
        (a, b) =>
          Number(b.goalRevision === detail.run.goalRevision) -
            Number(a.goalRevision === detail.run.goalRevision) ||
          Number(b.agentId === "coordinator") -
            Number(a.agentId === "coordinator"),
      ) ?? [];
  const completedWithCandidates = taskView === "detail" && detail?.run.status === "completed" && candidates.length > 0;
  const workflowResults = detail?.run.scope.workflow && !["opinion_decompose", "opinion_reply"].includes(detail.run.scope.workflow.kind) ? (
            <WorkflowResults
              materials={materials}
              key={detail.run.id}
              projectId={projectId}
              run={detail.run}
              en={en}
              readOnly={readOnly}
              onReview={onReview}
              onManuscriptCandidateSaved={onManuscriptCandidateSaved}
            />
          ) : null;
  const candidateResults = detail ? (
    <>
          <h3>{say("候选成果", "Candidates")}</h3>
          {candidates.map((c) => {
            const analysisRefs = Array.isArray(c.payload.analysisRefs)
              ? c.payload.analysisRefs.filter((ref): ref is Record<string, unknown> => {
                  if (!ref || typeof ref !== "object") return false;
                  const value = ref as Record<string, unknown>;
                  return typeof value.candidateId === "string" &&
                    typeof value.planId === "string" &&
                    ["analysis.py", "analysis.ipynb", "execution-manifest.json", "reproduction.json", "statistics.json", "result.json", "result.csv", "result.txt"].includes(String(value.artifactName)) &&
                    typeof value.digest === "string" && /^[a-f0-9]{64}$/.test(value.digest) &&
                    Number.isSafeInteger(value.bytes) && Number(value.bytes) >= 0 && Number(value.bytes) <= 2_097_152;
                })
              : [];
            const sourceRefs = Array.isArray(c.payload.sources)
              ? c.payload.sources.filter((source): source is Record<string, unknown> => {
                  if (!source || typeof source !== "object" || Array.isArray(source)) return false;
                  const value = source as Record<string, unknown>;
                  return typeof value.artifactId === "string" && value.artifactId.length > 0 && value.artifactId.length <= 128 &&
                    typeof value.revisionId === "string" && value.revisionId.length > 0 && value.revisionId.length <= 128 &&
                    (value.fragmentId === undefined || typeof value.fragmentId === "string" && value.fragmentId.length > 0 && value.fragmentId.length <= 128);
                })
              : [];
            return <div key={c.id} id={`agent-candidate-${encodeURIComponent(c.id)}`} role="group" aria-label={String(c.payload.name)}>
              <p>
                {String(c.payload.name).endsWith(".py")
                  ? c.id.startsWith("analysis-file:") ? say(
                      "分析脚本（状态与身份见执行清单） · ",
                      "Analysis script (status and identity in execution manifest) · ",
                    ) : say(
                      "候选脚本（未运行） · ",
                      "Candidate script (not run) · ",
                    )
                  : ""}
                {String(c.payload.name)} ·{" "}
                {c.agentId ? `${c.agentId} · ${c.taskId} · ` : ""}
                {c.goalRevision !== detail.run.goalRevision
                  ? say("来自此前目标", "From an earlier goal")
                  : c.payload.reviewId
                    ? say(
                        "已进入审议，可查看处理结果",
                        "In Review; inspect the saved outcome",
                      )
                    : say("尚未正式采纳", "Not adopted")}
              </p>
              <details>
                <summary>
                  {say(
                    "来源版本与核查状态",
                    "Source versions and check status",
                  )}
                </summary>
                <pre className="kernel-json">
                  {JSON.stringify(
                    { sources: c.payload.sources, opinion: c.payload.opinion },
                    null,
                    2,
                  )}
                </pre>
                {sourceRefs.length > 0 && <ul aria-label={say("返回原材料版本", "Return to source material versions")}>
                  {sourceRefs.map((source) => {
                    const fragmentId = typeof source.fragmentId === "string" ? source.fragmentId : "";
                    return <li key={`${String(source.artifactId)}:${String(source.revisionId)}:${fragmentId}`}>
                    <a href={`/project/materials?artifact=${encodeURIComponent(String(source.artifactId))}&revision=${encodeURIComponent(String(source.revisionId))}${typeof source.fragmentId === "string" ? `&fragment=${encodeURIComponent(source.fragmentId)}` : ""}`}>
                      {say("查看来源材料与版本", "View source material and revision")}
                    </a>
                    <span> · {String(source.artifactId)} / {String(source.revisionId)}{fragmentId ? ` / ${fragmentId}` : ""}</span>
                  </li>;})}
                </ul>}
              </details>
              {analysisRefs.length > 0 && <details>
                <summary>{say("关联的分析计划与产物", "Linked analysis plans and artifacts")}</summary>
                <ul>{analysisRefs.map((ref) => <li key={String(ref.candidateId)}>
                  <a href={`#analysis-artifact-${encodeURIComponent(String(ref.candidateId))}`}>{String(ref.artifactName)}</a>
                  {typeof ref.bytes === "number" ? ` · ${ref.bytes} bytes` : ""}
                  {typeof ref.digest === "string" ? ` · SHA-256 ${ref.digest}` : ""}
                  {typeof ref.planId === "string" ? ` · ${say("方案", "plan")} ${ref.planId}` : ""}
                </li>)}</ul>
              </details>}
              <Button variant="quiet" onClick={() => void showCandidate(c.id)}>
                {say("查看候选", "View candidate")}
              </Button>
              {!readOnly && detail.run.scope.workflow?.kind === "design_draft" ? <Button disabled={busy} onClick={() => void perform(async () => {
                await researchRoomApi.kernel(projectId, "workflow_research_design_save_candidate", { input: { runId: detail.run.id, agentCandidateId: c.id, requestId: `design-candidate:${detail.run.id}:${c.id}`, ...(designBase ?? {}) } }, decodeResearchDesignView);
                onDesignCandidateSaved?.();
              })}>{say("保存为设计候选", "Save as research design candidate")}</Button> : null}
              {desktop() && <Button
                disabled={busy}
                variant="quiet"
                onClick={() =>
                  void perform(async () => {
                    const session = await researchRoomApi.kernelSession();
                    const reply = await requireLocalValue(
                      desktop(),
                    ).methods.exportAgentCandidate({
                      projectId,
                      sessionGeneration: session.sessionGeneration,
                      runId: detail.run.id,
                      candidateId: c.id,
                    });
                    if (!reply.ok)
                      throw new ResearchRoomApiError(
                        reply.error?.code ?? "operation_failed",
                        "",
                        true,
                        reply.error?.reasons ?? [],
                      );
                  })
                }
              >
                {say("导出候选", "Export candidate")}
              </Button>}
              {!readOnly && <Button
                disabled={busy || c.goalRevision !== detail.run.goalRevision}
                onClick={() =>
                  void perform(async () => {
                    const review = await researchRoomApi.kernel(
                      projectId,
                      "agent_review",
                      { input: { runId: detail.run.id, candidateId: c.id } },
                      decodeReview,
                    );
                    onReview(review);
                  })
                }
              >
                {say("进入审议", "Open Review")}
              </Button>}
              {(
                detail.run.scope as AgentScopeDto & {
                  context?: AgentContextDraft;
                }
              ).context?.retention === "memory_proposals" && (
                <AgentMemoryProposal
                  projectId={projectId}
                  runId={detail.run.id}
                  candidateId={c.id}
                  en={en}
                  readOnly={readOnly}
                  disabled={
                    busy ||
                    readOnly ||
                    c.goalRevision !== detail.run.goalRevision
                  }
                />
              )}
            </div>;
          })}
          {candidate && candidatePage && (
            <>
              <p>
                {say("完整候选字符数", "Total candidate characters")}:{" "}
                {candidatePage.totalCharacters} ·{" "}
                {say("本页字符数", "Characters shown")}: {candidate.length} ·{" "}
                {say("当前范围", "Current range")}: {candidatePage.offset}–
                {candidatePage.offset + candidate.length}
              </p>
              <pre className="kernel-json">{candidate}</pre>
              {(candidatePage.offset > 0 || candidatePage.nextOffset !== null) && <div className="kernel-actions">
                {candidatePage.offset > 0 && <Button
                  disabled={busy}
                  onClick={() =>
                    void showCandidate(
                      candidatePage.candidateId,
                      Math.max(0, candidatePage.offset - 6000),
                    )
                  }
                >
                  {say("上一页候选", "Previous candidate page")}
                </Button>}
                {candidatePage.nextOffset !== null && <Button
                  disabled={busy}
                  onClick={() =>
                    void showCandidate(
                      candidatePage.candidateId,
                      candidatePage.nextOffset ?? 0,
                    )
                  }
                >
                  {say("下一页候选", "Next candidate page")}
                </Button>}
              </div>}
            </>
          )}
    </>
  ) : null;
  const researchDesignStepPrefill = designStepPrefill &&
    ["claim_check", "screening", "analysis"].includes(designStepPrefill.prefill.workflow.kind)
    ? designStepPrefill
    : undefined;
  const literatureDesignStepPrefill = designStepPrefill &&
    ["evidence_matrix", "literature_draft"].includes(designStepPrefill.prefill.workflow.kind)
    ? designStepPrefill
    : undefined;
  return (
    <section
      className="kernel-panel agent-task-panel"
      ref={taskRoot}
      aria-label={say("研究任务", "Research tasks")}
    >
      <h1>{say("研究任务", "Research tasks")}</h1>
      {error ? <p role="alert" className="error-message">{error}</p> : null}
      {materialError && (taskView === "create" || editingScope) ? <p role="alert" className="error-message">{materialError}</p> : null}
      {providerError && (editingScope || (taskView === "create" && (workflow === "general" || workflow === "research"))) ? <p role="alert" className="error-message">{providerError}</p> : null}
      <ProjectOpinionFollowUps projectId={projectId} en={en} visible={taskView === "list" && !followUp}
        initialTarget={returnToOpinion?.target}
        onOpen={target => {
          const open = () => { setFollowUp(target); };
          if (guardNavigation) guardNavigation(open); else open();
        }} />
      <div className="task-browser" data-view={followUp ? "follow-up" : taskView}>
      <aside className="task-browser__list" aria-labelledby="task-list-heading">
        {taskView !== "list" && <Button variant="quiet" onClick={showTaskList}>{say("待跟进事项", "Opinion follow-up")}</Button>}
        {!readOnly ? <Button ref={newTaskButton} variant="primary" onClick={() => {
          const pendingPrefill = Boolean(designDraftInput ?? designStepPrefill ?? manuscriptDraftInput ?? opinionManuscript ?? initialOpinionCandidateId);
          const proceed = () => {
            setOpinionPrefill(undefined);
            appliedOpinionPrefill.current = undefined;
            if (pendingPrefill && onDiscardPrefill) {
              onDiscardPrefill();
              setGoal("");
              setSelected([]);
              setTaskContext(undefined);
              setVisitedWorkflows(new Set());
            }
            setTaskView("create");
            setWorkflow(undefined);
            setEditingScope(false);
          };
          if (pendingPrefill && guardNavigation) guardNavigation(proceed);
          else proceed();
        }}>{say("新建任务", "New task")}</Button> : null}
        <h2 id="task-list-heading" ref={taskListHeading} tabIndex={-1}>{say("已保存任务", "Saved tasks")}</h2>
        {runsLoaded && !runs.length ? <p>{say("暂无任务", "No saved tasks")}</p> : null}
        <ul>
          {runs.map((run) => <li key={run.id}>
            <button type="button" aria-pressed={taskView === "detail" && detail?.run.id === run.id} ref={(element) => { runButtons.current[run.id] = element; }} onClick={() => {
              if (taskView === "detail" && detail?.run.id === run.id) return;
              const proceed = () => {
                setDirection("");
                setAdjustMaterials(false);
                setRenewLimits(false);
                setAdjustContext(false);
                setHostSession("");
                setProposalImport("");
                showRun(run.id);
                void perform();
              };
              if ((direction.trim() || adjustMaterials || renewLimits || adjustContext || hostSession.trim() || proposalImport.trim()) && guardNavigation)
                guardNavigation(proceed);
              else proceed();
            }}>
              {run.goal} · {labels[run.status] ?? run.status}
            </button>
          </li>)}
        </ul>
      </aside>
      <div className="task-browser__detail">
      {followUp ? null : taskView === "list" ? <p>{say("选择任务查看详情", "Select a task to view details")}</p> :
        <Button className="task-back" variant="quiet" onClick={showTaskList}>{say("返回任务列表", "Back to tasks")}</Button>}
      {taskView === "create" ? <label>
        {say("工作类型", "Work type")}
        <select aria-label={say("工作类型", "Work type")} value={workflow ?? ""} disabled={Boolean(designDraftInput ?? designStepPrefill ?? manuscriptDraftInput ?? opinionManuscript ?? initialOpinionCandidateId)} onChange={(event) => {
          if (event.target.value) activateWorkflow(event.target.value as TaskWorkflow);
        }}>
          <option value="">{say("选择工作类型", "Choose work type")}</option>
          {Object.entries(workflowNames).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label> : null}
      {taskView === "detail" && visitedWorkflows.size > 0 ? <div className="kernel-actions">
        {[...visitedWorkflows].map((entry) => <Button key={entry} variant="quiet" onClick={() => { activateWorkflow(entry); }}>
          {entry === "opinion" ? say("返回意见处理", "Return to opinions") : en ? `Return to ${workflowNames[entry]}` : `返回${workflowNames[entry]}`}
        </Button>)}
      </div> : null}
      {taskView === "create" && workflow === "general" && designDraftInput ? <section aria-label={say("设计候选生成任务", "Research design proposal task")}>
        <h2>{say("设计候选生成任务", "Research design proposal task")}</h2>
        <p>{say("问题、目标、用户补充设定和确切材料版本已从设计草稿冻结。创建后仍需检查任务范围并单独批准运行。", "The question, goal, user context and exact material revisions are frozen from the design draft. Inspect task scope and approve execution separately after creation.")}</p>
        <p>{say("预期产物", "Expected output")}: {designDraftInput.goal}</p>
        <p>{say("材料版本", "Material revisions")}: {designDraftInput.sources.map((source) => `${source.artifactId}/${source.revisionId}/${source.fragmentId}`).join("; ") || say("无材料；候选不能伪称引用", "No materials; the candidate cannot claim citations")}</p>
      </section> : null}
      {taskView === "create" && workflow === "general" && manuscriptDraftInput ? <section aria-label={say("研究稿件局部写作任务", "Manuscript scoped writing task")}>
        <h2>{say("研究稿件局部写作任务", "Manuscript scoped writing task")}</h2>
        <p>{say("本次冻结了明确的稿件版本、可改写块、只读上下文、所选来源及 Results。只有勾选的写作块可成为候选；仍需检查任务 Grant、预算、外发范围和受限工具权限。", "This run freezes the exact manuscript version, editable blocks, read-only context, selected sources and Results. Only checked writing blocks may become proposals. Review the task Grant, budget, outbound scope and restricted tools before approval.")}</p>
        <p>{say("可编辑块", "Editable blocks")}: {manuscriptDraftInput.blocks.map((block) => `${block.heading} · ${block.id}`).join("；")}</p>
        <p>{say("只读上下文", "Read-only context")}: {manuscriptDraftInput.contextBlocks.map((block) => `${block.heading} · ${block.id}`).join("；") || say("无额外正文上下文", "No additional body context")}</p>
        <p>{say("精确材料版本", "Exact material revisions")}: {manuscriptDraftInput.sources.map((source) => `${source.artifactId}/${source.revisionId}/${source.fragmentId}`).join("；") || say("无材料来源", "No source materials")}</p>
        <p>{say("已选 Results 执行投影", "Selected Results execution projections")}: {manuscriptDraftInput.selectedResults.map((source) => `${source.ref.runId}/${source.ref.jobAttemptId}/${source.projectionDigest}`).join("；") || say("无数值 Results", "No numeric Results")}</p>
        <p>{say("研究稿件写作任务固定使用受限 Windows Pi；普通模型连接、团队协作与自由上下文不会加入此范围。", "Manuscript writing is restricted to Windows Pi; other model connections, team collaboration and free-form context are excluded from this scope.")}</p>
      </section> : null}
      {taskView === "create" && designStepPrefill ? <section aria-label={say("已采纳设计步骤预填", "Adopted design step prefill")}>
        <h2>{say("已采纳设计步骤预填", "Adopted design step prefill")}</h2>
        <p>{say("内容来自已采纳设计的冻结快照。打开工作流不会创建任务；工作流仍需范围核对、外发确认、预算和执行授权。", "This content comes from a frozen snapshot of the adopted design. Opening the workflow does not create a task; scope, outbound use, budget and execution still require their existing confirmations.")}</p>
        <p>{designStepPrefill.prefill.goal}</p>
        <p>{say("确切材料版本", "Exact material revisions")}: {designStepPrefill.prefill.sources.map((source) => `${source.artifactId}/${source.revisionId}/${source.fragmentId}`).join("; ")}</p>
        {!startingWorkflow ? <p role="alert">{say(
          "此设计步骤的工作类型尚无绑定的任务表单。请返回设计查看步骤。",
          "This design step does not yet have a task form that preserves its binding. Return to the design to inspect the step.",
        )}</p> : null}
      </section> : null}
      {!readOnly && !completedWithCandidates && (taskView === "detail" || (taskView === "create" && workflow && workflow !== "matrix")) && <>
      <AgentHostPanel projectId={projectId} en={en} onSelect={setHostProduct} onExecutionSelect={manuscriptDraftInput ? undefined : setExecutionHost} />
      <p>{say("新任务执行身份：", "New task execution identity: ")}{executionHost || "Pi embedded 0.87.0"}</p>
      {executionHost && <><p>{say("Windows 独立 Pi 的受管多步模式支持团队协作。其他外部 Host 保持单参与者；账号、隔离或能力缺失会明确停止。", "Managed multi-step Windows standalone Pi supports team collaboration. Other external Hosts require one participant; missing authentication, isolation or capabilities stops execution.")}</p>{!manuscriptDraftInput && <Button onClick={()=>{setExecutionHost("");}}>{say("改用内嵌 Pi", "Use embedded Pi")}</Button>}</>}
      {executionHost === "pi-cli" && <fieldset disabled={busy || readOnly}>
        <legend>{say("Windows Pi 执行方式", "Windows Pi execution mode")}</legend>
        <label htmlFor="pi-authorization-mode">{say("请求授权方式", "Request authorization mode")}</label><select id="pi-authorization-mode" value={piMode} onChange={e => { setPiMode(e.target.value); }}>
          <option value="strict_request">{say("单请求 · 精确正文预览", "One request · exact body preview")}</option>
          <option value="delegated_task">{say("受管多步 · 任务范围授权", "Managed multi-step · task scope approval")}</option>
        </select>
        {piMode === "delegated_task" && <>
          <p>{say("Pi 可按工具结果继续请求，只能读取获准材料并保存来源候选。后续正文尚未生成；可信窗口批准的是范围，不是逐字预审。", "Pi may continue from tool results, read approved sources and save source-linked candidates. Future request text is not yet generated; the trusted window approves scope, not each future word.")}</p>
          <label>{say("累计 token 保守预留上限", "Cumulative conservative token reservation limit")}<input type="number" min={1} max={10000000} value={piTokens} onChange={e => { setPiTokens(Number(e.target.value)); }} /></label>
          <label>{say("任务时限（秒，首次批准起，含暂停）", "Task time limit (seconds from first approval, including pauses)")}<input type="number" min={1} max={300} value={piSeconds} onChange={e => { setPiSeconds(Number(e.target.value)); }} /></label>
          {mode === "single" && <label><input type="checkbox" checked={analysisEnabled} onChange={e => { setAnalysisEnabled(e.target.checked); }} />{say("允许 Pi 提出任务内分析方案（具体方案另行确认）", "Allow Pi to propose task analysis plans (approve each exact plan separately)")}</label>}
          {mode !== "single" && <>
            <label><input type="checkbox" checked={teamAnalysisEnabled} onChange={e => { setTeamAnalysisEnabled(e.target.checked); }} />{say("允许团队分配一名分析负责人（方案仍须逐项确认）", "Allow the team to assign one analysis owner (approve each exact plan separately)")}</label>
            {teamAnalysisEnabled && <p>{say("获准范围只允许协调者指定一项分析负责人任务；负责人才能提出和执行分析。其他参与者只可读取已批准作业的代码与完成产物。计划、负责人和方向版本均写入任务记录；执行成功本身不证明方法或解释正确。", "The approved scope lets the coordinator assign one analysis-owner task. Only its owner may propose and execute analysis; other participants can read code and completed outputs from an approved job. The plan, owner and direction revision are recorded with the task. Successful execution alone does not validate the method or interpretation.")}</p>}
          </>}
          <p>{say("每次请求按正文 UTF-8 字节数、输出上限和协议余量保守预留；不是远端账单。请求、工具、候选和期限上限同属整个任务，恢复不重置。", "Each request conservatively reserves UTF-8 body bytes, output limit and protocol allowance; this is not a remote bill. Request, tool, candidate and time limits belong to the whole task and survive resume.")}</p>
        </>}
      </fieldset>}
      </>}
      {visitedWorkflows.has("matrix") && <div data-task-workflow="matrix" hidden={taskView !== "create" || workflow !== "matrix"}><AuthorEvidenceMatrixPanel projectId={projectId} en={en} readOnly={readOnly || busy} materials={materials} onReview={onReview} /></div>}
      {visitedWorkflows.has("literature") && <div data-task-workflow="literature" hidden={taskView !== "create" || workflow !== "literature"}><LiteratureWorkflowPanel projectId={projectId} en={en} readOnly={readOnly || busy} materials={materials} executionHost={executionHost}
        managedPi={executionHost === "pi-cli" && piMode === "delegated_task" ? {schemaVersion:"1.0.0",maxTokens:piTokens,maxDurationMs:piSeconds*1000} : undefined}
        runs={runs} designStepPrefill={literatureDesignStepPrefill} opinionPrefill={taskView === "create" && workflow === "literature" && opinionPrefill?.kind === "literature" ? opinionPrefill : undefined} opinionPrefillReady={materialsLoaded.current} onOpinionPrefillApplied={(prefill) => { if (prefill === opinionPrefill) appliedOpinionPrefill.current = prefill; }} onCreated={run=>{finishWorkflow(run, "literature");}} /></div>}
      {visitedWorkflows.has("results") && <div data-task-workflow="results" hidden={taskView !== "create" || workflow !== "results"}><ResultsWorkflowPanel projectId={projectId} en={en} readOnly={readOnly || busy} executionHost={executionHost} materials={materials}
        managedPi={executionHost === "pi-cli" && piMode === "delegated_task" ? {schemaVersion:"1.0.0",maxTokens:piTokens,maxDurationMs:piSeconds*1000} : undefined}
        runs={runs} visible={taskView === "create" && workflow === "results"} designStepPrefill={designStepPrefill?.prefill.workflow.kind === "results_draft" ? designStepPrefill : undefined} opinionPrefill={taskView === "create" && workflow === "results" && opinionPrefill?.kind === "results" ? opinionPrefill : undefined} onOpinionPrefillApplied={(prefill) => { if (prefill === opinionPrefill) appliedOpinionPrefill.current = prefill; }} onUseIndependentResults={onDiscardPrefill} onReturnDesign={onReturnDesign} onCreated={run=>{finishWorkflow(run, "results");}} onAnalysisCreated={run=>{void workflowCreated(run);}} onReview={onReview} /></div>}
      {(followUp !== undefined || visitedWorkflows.has("opinion")) && <div data-task-workflow="opinion" hidden={!followUp && (taskView !== "create" || workflow !== "opinion")}><OpinionWorkflowPanel
        key={followUp ? JSON.stringify([projectId, followUp.roundCandidateId, followUp.itemId]) : `opinions:${projectId}`}
        followUpTarget={followUp}
        returnToReply={followUp && followUp === returnToOpinion?.target ? returnToOpinion.origin : undefined}
        onResumeReplyReview={resumeReplyReview}
        onOpenOpinionScope={roundCandidateId => {
          if (roundCandidateId !== followUp?.roundCandidateId) return;
          const open = () => { setFollowUp(undefined); setScopeRound(roundCandidateId); activateWorkflow("opinion"); };
          if (guardNavigation) guardNavigation(open); else open();
        }}
        guardNavigation={guardNavigation}
        onBackToFollowUps={() => {
          const back = () => { setFollowUp(undefined); };
          if (guardNavigation) guardNavigation(back); else back();
        }}
        projectId={projectId}
        en={en}
        readOnly={readOnly || busy}
        materials={materials}
        executionHost={executionHost}
        managedPi={executionHost === "pi-cli" && piMode === "delegated_task"
          ? { schemaVersion: "1.0.0", maxTokens: piTokens, maxDurationMs: piSeconds * 1000 }
          : undefined}
        runs={runs}
        activeTask={detail}
        onCreated={(run) => { void workflowCreated(run); }}
        onReview={(review, origin) => {
          if (!origin) onReview(review);
          else if (review.id === origin.reviewId) openReplyReview(origin);
        }}
        initialManuscript={opinionManuscript}
        initialCandidateId={scopeRound ?? initialOpinionCandidateId}
        designStepPrefill={designStepPrefill?.prefill.workflow.kind === "opinion_decompose" ? designStepPrefill : undefined}
        createdTask={createdOpinionTask}
        onTaskPrefill={(prefill) => {
          appliedOpinionPrefill.current = undefined;
          setOpinionPrefill(prefill);
          activateWorkflow(prefill.kind === "literature" ? "literature" : prefill.kind === "results" ? "results" : "research");
        }}
        onRoundOpened={() => { setScopeRound(undefined); onOpinionRoundOpened?.(); }}
      /></div>}
      {visitedWorkflows.has("research") && <div data-task-workflow="research" hidden={taskView !== "create" || workflow !== "research"}><ResearchWorkflowPanel
        key={projectId}
        projectId={projectId}
        en={en}
        readOnly={readOnly || busy}
        materials={materials}
        provider={provider}
        executionHost={executionHost}
        managedPi={executionHost === "pi-cli" && piMode === "delegated_task"
          ? { schemaVersion: "1.0.0", maxTokens: piTokens, maxDurationMs: piSeconds * 1000 }
          : undefined}
        runs={runs}
        designStepPrefill={researchDesignStepPrefill}
        opinionPrefill={taskView === "create" && workflow === "research" && (opinionPrefill?.kind === "claim_check" || opinionPrefill?.kind === "analysis") ? opinionPrefill : undefined}
        opinionPrefillReady={materialsLoaded.current}
        onOpinionPrefillApplied={(prefill) => { if (prefill === opinionPrefill) appliedOpinionPrefill.current = prefill; }}
        onReview={onReview}
        onCreated={(run) => {
          finishWorkflow(run, "research");
        }}
      /></div>}
      {(visitedWorkflows.has("general") || editingScope) && !designStepPrefill ? <div ref={scopePanel} data-task-workflow="general" hidden={!((taskView === "create" && workflow === "general") || (taskView === "detail" && editingScope))}><details open>
        <summary>
          {editingScope ? say("材料、上下文与预算", "Materials, context and limits") : say(
            "建立新的研究任务或调整材料选择",
            "Create a research task or adjust material selection",
          )}
        </summary>
        {!editingScope ? <label>
          {say("协作方式", "Collaboration mode")}
          <select
            aria-label={say("协作方式", "Collaboration mode")}
            value={mode}
            disabled={Boolean(manuscriptDraftInput)}
            onChange={(e) => {
              const value = e.target.value as typeof mode;
              setMode(value);
              if (value === "independent")
                setParticipants((n) => Math.max(3, n));
              setBudget((b) => ({
                ...b,
                concurrency:
                  value === "single" ? 1 : Math.max(1, b.concurrency),
              }));
            }}
          >
            <option value="single">
              {say("单 Agent 执行", "Single agent")}
            </option>
            <option value="parallel">
              {say("并行分工", "Parallel tasks")}
            </option>
            <option value="independent">
              {say("独立首轮核查", "Independent first round")}
            </option>
            <option value="open">
              {say("有界开放会话", "Bounded open discussion")}
            </option>
          </select>
        </label> : null}
        {!editingScope && mode !== "single" && (
          <div className="kernel-form-grid">
            <label>
              {say(
                "参与者上限（含协调者）",
                "Participant limit (including coordinator)",
              )}
              <input
                type="number"
                min={mode === "independent" ? 3 : 2}
                max={8}
                value={participants}
                onChange={(e) => {
                  setParticipants(Number(e.target.value));
                }}
              />
            </label>
            <label>
              {say("同时在途模型请求上限", "Concurrent model request limit")}
              <input
                type="number"
                min={1}
                max={8}
                value={budget.concurrency}
                onChange={(e) => {
                  setBudget((b) => ({
                    ...b,
                    concurrency: Number(e.target.value),
                  }));
                }}
              />
            </label>
          </div>
        )}
        <fieldset disabled={busy || readOnly}>
          <legend>{editingScope ? say("调整任务范围", "Adjust task scope") : say("建立任务", "Create a task")}</legend>
          {!editingScope ? <label>
            {say("待核查论断或任务目标", "Claim or task goal")}
            <textarea
              disabled={Boolean(designDraftInput ?? manuscriptDraftInput)}
              value={goal}
              onChange={(e) => {
                setGoal(e.target.value);
              }}
              rows={3}
            />
          </label> : null}
          <fieldset>
            <legend>{say("获准材料版本", "Approved material versions")}</legend>
            {materials.artifacts
              .filter((a) => !a.tombstone)
              .flatMap((a) =>
                a.revisions
                  .filter((r) => r.managedMaterial)
                  .map((r) => (
                    <label key={r.id}>
                      <input
                        type="checkbox"
                        disabled={!editingScope && Boolean(designDraftInput ?? manuscriptDraftInput)}
                        checked={selected.includes(r.id)}
                        onChange={(e) => {
                          setSelected((s) =>
                            e.target.checked
                              ? [...s, r.id]
                              : s.filter((x) => x !== r.id),
                          );
                        }}
                      />
                      {a.title} ·{" "}
                      {r.id === a.activeRevisionId
                        ? say("当前版本", "Current revision")
                        : say("历史版本", "Historical revision")}
                    </label>
                  )),
              )}
            {!materials.artifacts.length && (
              <p>
                {say(
                  "先在“材料与来源”中加入并采纳合成或获准材料。",
                  "First add and adopt approved materials in Materials and sources.",
                )}
              </p>
            )}
          </fieldset>
          <label>
            <input
              type="checkbox"
              checked={outbound}
              onChange={(e) => {
                setOutbound(e.target.checked);
              }}
            />
            {say(
              manuscriptDraftInput ? "允许将本次选定的正文块、Results 投影和材料片段发送给下列模型连接" : "允许选定材料片段发送给下列模型连接",
              manuscriptDraftInput ? "Allow the selected body blocks, Results projections and material fragments to be sent to this model connection" : "Allow selected fragments to be sent to this model connection",
            )}
          </label>
          <p>
            {executionHost ? (executionHost === "pi-cli" && piMode === "delegated_task" ? say("批准窗口将显示材料版本、工具、接收方、模型和任务总预算。后续每次发送由 Sestina 复核并记账。", "The approval window shows source versions, tools, recipient, model and total task budget. Sestina checks and records every subsequent send.") : say("由所选外部 Host 执行；批准窗口将显示确切接收方、模型及完整外发正文。", "The selected external Host will execute this task. The approval window shows the exact recipient, model and complete outbound body.")) : provider
              ? `${provider.model} · ${provider.endpoint}`
              : say("尚未配置模型连接", "No model connection configured")}
          </p>
          <AgentContextSelection
            projectId={projectId}
            en={en}
            disabled={busy || readOnly || (!editingScope && Boolean(designDraftInput ?? manuscriptDraftInput))}
            value={taskContext}
            onChange={setTaskContext}
          />
          <div className="kernel-form-grid">
            {(
              [
                ["requests", "模型请求总次数", "Total model requests"],
                ["tools", "工具调用总次数", "Total tool calls"],
                [
                  "outputTokens",
                  "每次输出 token 上限",
                  "Output tokens per request",
                ],
                ["candidateBytes", "候选总字节上限", "Total candidate bytes"],
              ] as const
            ).map(([key, zh, enLabel]) => (
              <label key={key}>
                {say(zh, enLabel)}
                <input
                  type="number"
                  min={1}
                  max={
                    key === "outputTokens"
                      ? provider?.maxOutputTokens
                      : undefined
                  }
                  value={budget[key]}
                  onChange={(e) => {
                    setBudget((b) => ({ ...b, [key]: Number(e.target.value) }));
                  }}
                />
              </label>
            ))}
            <label>
              {say("有效时长（小时）", "Valid for (hours)")}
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
          <p>
            {say(
              "所有参与者共享下列总上限，增加参与者不会自动增加预算。费用未知。候选脚本不会自动执行。团队分析只在明确开启后由单一负责人按已批准方案执行。",
              "All participants share these total limits; adding participants does not increase the budget. Cost is unknown. Candidate scripts do not run automatically. Team analysis runs only when enabled and follows an approved plan owned by one participant.",
            )}
          </p>
          {!editingScope ? <Button
            disabled={(!provider && !executionHost) || !(manuscriptDraftInput?.goal ?? designDraftInput?.goal ?? goal).trim() || (!manuscriptDraftInput && !designDraftInput && !selected.length) || Boolean(executionHost && mode !== "single" && !(executionHost === "pi-cli" && piMode === "delegated_task"))}
            onClick={() => void create()}
          >
            {say("保存任务草稿", "Save task draft")}
          </Button> : null}
        </fieldset>
      </details></div>
      : null}
      {taskView === "detail" && !detail && !error ? <p role="status">{say("正在读取任务…", "Loading task…")}</p> : null}
      {taskView === "detail" && detail && (
        <article>
          <h2>{detail.run.goal}</h2>
          {(detail.olderBefore !== null || before.current !== undefined) && (
            <p>
              {say(
                "当前只显示一页候选与执行记录，预算始终是任务总额。",
                "Candidates and activity are paged; budgets always cover the whole task.",
              )}
              <Button
                disabled={busy || detail.olderBefore === null}
                onClick={() => {
                  selectReadTarget(current.current, detail.olderBefore ?? undefined);
                  void perform();
                }}
              >
                {say("查看更早记录", "Earlier records")}
              </Button>
              <Button
                disabled={busy || before.current === undefined}
                onClick={() => {
                  selectReadTarget(current.current);
                  void perform();
                }}
              >
                {say("返回最新记录", "Latest records")}
              </Button>
            </p>
          )}
          <p role="status">{labels[detail.run.status] ?? detail.run.status}</p>
          {completedWithCandidates && <>{workflowResults}{candidateResults}</>}
          <TaskDetailsDisclosure collapsed={completedWithCandidates} en={en}>
          <AgentRunContext detail={detail} en={en} />
          {!readOnly && detail.run.scope.tools.includes("propose_analysis") && <AgentAnalysisPanel projectId={projectId} run={detail.run} detail={detail} en={en} busy={busy} onChange={() => { void perform(); }} />}
          <ResearchBranchCompare
            projectId={projectId}
            run={detail.run}
            materials={materials}
            en={en}
            readOnly={readOnly || busy}
            onReview={onReview}
          />
          <ImpactReviewPanel
            projectId={projectId}
            runId={detail.run.id}
            en={en}
            readOnly={busy || readOnly}
            onPrepared={(runId) => {
              selectReadTarget(runId);
              setCandidate("");
              void perform();
            }}
          />
          {!completedWithCandidates && workflowResults}
          <AgentTaskRoom
            detail={detail}
            en={en}
            busy={busy || readOnly}
            onControl={(taskId, operation, priority) =>
              void perform(() =>
                researchRoomApi.kernel(
                  projectId,
                  "agent_task_control",
                  {
                    input: {
                      runId: detail.run.id,
                      taskId,
                      operation,
                      priority: priority ?? 0,
                    },
                  },
                  decodeLocalJson,
                ),
              )
            }
          />
          {detail.run.lastError && (
            <p>{explain({ code: detail.run.lastError })}</p>
          )}
          <p>
            {say("累计请求", "Requests used")}: {detail.budget.requests}/
            {detail.run.scope.budget.requests} · {say("工具调用", "Tools used")}
            : {detail.budget.tools}/{detail.run.scope.budget.tools} ·{" "}
            {say("已知 token", "Known tokens")}: {detail.budget.knownTokens}
            {detail.budget.usageUnknown
              ? say("，另有未知用量", ", with unknown usage")
              : ""}
          </p>
          <p>
            {say("授权有效至", "Permission expires")}:{" "}
            {new Date(detail.run.scope.validUntil).toLocaleString(
              en ? "en" : "zh-CN",
            )}
          </p>
          {detail.budget.analysis && <p>{say("分析累计：作业／产物／已知执行毫秒／未知作业", "Analysis totals: jobs / artifacts / known execution milliseconds / unknown jobs")}: {detail.budget.analysis.jobs}/{detail.budget.analysis.jobLimit} · {detail.budget.analysis.artifacts}/{detail.budget.analysis.artifactLimit} · {detail.budget.analysis.elapsedMsKnown} · {detail.budget.analysis.unknownJobs} · {say("已预留执行毫秒", "Reserved execution milliseconds")}: {detail.budget.analysis.reservedExecutionMs}/{detail.budget.analysis.executionMsLimit}</p>}
          {detail.run.scope.host && <AgentHostScopeDisclosure host={detail.run.scope.host} en={en} managed={Boolean(detail.run.scope.managedPi)} />}
          {detail.run.scope.managedPi && <p>{say("受管多步任务：累计 token 保守预留上限／时限（含暂停，与网络时窗取较短者）", "Managed multi-step: cumulative conservative token reservation / duration including pauses, capped by the network window")}: {detail.run.scope.managedPi.maxTokens} / {detail.run.scope.managedPi.maxDurationMs / 1000}s · {say("已计网络字节", "Accounted network bytes")}: {detail.budget.networkBytes ?? 0}</p>}
          <Button
            variant="quiet"
            onClick={() => {
              setFull(!full);
            }}
          >
            {say("查看完整范围与授权", "Inspect full scope and grant")}
          </Button>
          {full && (
            <pre className="kernel-json">
              {JSON.stringify(
                { scope: detail.run.scope, grant: detail.grant },
                null,
                2,
              )}
            </pre>
          )}
          {detail.run.scope.managedPi && <p>{say("暂停会结束当前 Pi 进程；核验并继续会从已记录结果创建新执行实例。未知请求不能重发。", "Pause ends the current Pi processes. Verify and resume creates new instances from recorded results. Unknown requests cannot be resent.")}</p>}
          {!readOnly && <div className="kernel-actions">
            {["draft", "awaiting_user"].includes(detail.run.status) && (
              <Button
                disabled={busy || readOnly}
                onClick={() => void action("agent_approve")}
              >
                {say("批准任务范围", "Approve task scope")}
              </Button>
            )}
            {(["ready", "paused", "failed"].includes(detail.run.status) ||
              (detail.run.status === "awaiting_user" &&
                detail.run.scope.collaboration &&
                detail.run.scope.collaboration.mode !== "single")) && (
              <Button
                disabled={busy || readOnly}
                onClick={() => void action("agent_start")}
              >
                {say(
                  detail.run.status === "ready" ? "开始任务" : "核验并继续",
                  detail.run.status === "ready"
                    ? "Start task"
                    : "Verify and resume",
                )}
              </Button>
            )}
            {detail.run.status === "running" && (
              <Button
                disabled={busy}
                onClick={() => void action("agent_pause")}
              >
                {say("暂停", "Pause")}
              </Button>
            )}
            {!["completed", "cancelled"].includes(detail.run.status) && (
              <Button
                disabled={busy || readOnly}
                onClick={() => void action("agent_cancel")}
              >
                {say("取消任务", "Cancel task")}
              </Button>
            )}
          </div>}
          {!readOnly && detail.run.grantRevision > 0 &&
            !["completed", "cancelled"].includes(detail.run.status) && (
              <fieldset disabled={busy || readOnly}>
                <legend>{say("调整任务方向", "Adjust task direction")}</legend>
                <Button type="button" onClick={() => {
                  setEditingScope((open) => !open);
                  if (!editingScope) requestAnimationFrame(() => scopePanel.current?.scrollIntoView({ block: "start" }));
                }}>{editingScope ? say("收起范围设置", "Close scope settings") : say("调整材料、上下文与预算", "Adjust materials, context and limits")}</Button>
                <label>
                  {say("新的任务目标", "New task goal")}
                  <textarea
                    value={direction}
                    onChange={(e) => {
                      setDirection(e.target.value);
                    }}
                    rows={2}
                  />
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={adjustMaterials}
                    onChange={(e) => {
                      setAdjustMaterials(e.target.checked);
                    }}
                  />
                  {say(
                    "改用上方选定的材料与外发范围",
                    "Use the material and outbound selection above",
                  )}
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={renewLimits}
                    onChange={(e) => {
                      setRenewLimits(e.target.checked);
                    }}
                  />
                  {say(
                    "使用上方总上限并重新计算期限（扩大权限需另行批准）",
                    "Use the limits above and renew expiry (expansion requires approval)",
                  )}
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={adjustContext}
                    onChange={(event) => {
                      setAdjustContext(event.target.checked);
                    }}
                  />
                  {say(
                    "改用上方研究上下文选择（新增读取、外发或长期保留需批准）",
                    "Use the research context selection above (new reading, sending or retention requires approval)",
                  )}
                </label>
                <p>
                  {say(
                    "未选择的设置沿用原授权。已用预算不会清零；收紧立即生效。此操作不修改正式 Brief，当前执行将暂停。",
                    "Other settings retain the original grant. Used budget is preserved and restrictions take effect immediately. The formal Brief is unchanged; current execution pauses.",
                  )}
                </p>
                <Button
                  disabled={
                    !direction.trim() || (adjustMaterials && !selected.length)
                  }
                  onClick={() =>
                    void perform(async () => {
                      const scope = {
                        ...detail.run.scope,
                        ...(adjustMaterials
                          ? { materials: await scopeMaterials() }
                          : {}),
                        ...(renewLimits
                          ? renewedAgentScope(
                              detail.run.scope,
                              budget,
                              new Date(
                                Date.now() + hours * 3600000,
                              ).toISOString(),
                              piTokens,
                              piSeconds,
                            )
                          : {}),
                      };
                      if (adjustContext) {
                        const editable = scope as typeof scope & {
                          context?: AgentContextDraft;
                        };
                        if (taskContext) editable.context = taskContext;
                        else delete editable.context;
                      }
                      await researchRoomApi.kernel(
                        projectId,
                        "agent_direction",
                        {
                          input: {
                            runId: detail.run.id,
                            expectedGoalRevision: detail.run.goalRevision,
                            goal: direction,
                            scope: scope as unknown as LocalJson,
                            messageId: crypto.randomUUID(),
                          },
                        },
                        decodeLocalJson,
                      );
                      setDirection("");
                      setAdjustMaterials(false);
                      setRenewLimits(false);
                      setAdjustContext(false);
                      setTaskContext(undefined);
                      setSelected([]);
                      setHandoff(null);
                      setHandoffRunId(undefined);
                    })
                  }
                >
                  {say("确认任务调整", "Confirm task direction")}
                </Button>
              </fieldset>
            )}
          {["ready", "paused"].includes(detail.run.status) && (
            <fieldset disabled={busy || readOnly}>
              <legend>{say("候选任务交接", "Candidate task handoff")}</legend>
              <p>
                {say("交接接收方", "Handoff recipient")}: {hostProduct} ·{" "}
                {say(
                  "外部 Host 自己的账号；接收方与留存未知，不继承受管 Provider 身份",
                  "External Host account; recipient and retention unknown, separate from the managed Provider",
                )}
              </p>
              <p>
                {say(
                  "为明确指定的本机会话开放十分钟候选桥。只能读取允许外发的片段、提交候选，不能采纳研究决定。真实 Host 的启动、取消与恢复尚未验证。",
                  "Open a ten-minute draft bridge for an explicitly identified local session. It can read approved outbound excerpts and submit candidates. Research decisions remain yours. Real Host start, cancel and resume are unverified.",
                )}
              </p>
              <label>
                {say("本机会话标识", "Local session ID")}
                <input
                  value={hostSession}
                  onChange={(e) => {
                    setHostSession(e.target.value);
                  }}
                  maxLength={128}
                />
              </label>
              <Button
                disabled={!hostSession.trim()}
                onClick={() =>
                  void perform(async () => {
                    const result = await researchRoomApi.kernel(
                        projectId,
                        "agent_handoff",
                        {
                          input: {
                            runId: detail.run.id,
                            hostSessionId: hostSession,
                            hostProduct,
                          },
                        },
                        decodeLocalJson,
                      );
                    setHandoff(result);
                    setHandoffRunId(detail.run.id);
                  })
                }
              >
                {say("批准本次交接", "Approve this handoff")}
              </Button>
            </fieldset>
          )}
          {handoff && handoffRunId === detail.run.id && (
            <div>
              <Button
                onClick={() =>
                  void perform(async () => {
                    const value = await researchRoomApi.kernel(
                      projectId,
                      "agent_handoff_context",
                      {},
                      decodeLocalJson,
                    );
                    setContextExport(JSON.stringify(value, null, 2));
                  })
                }
              >
                {say("导出本次上下文 JSON", "Export this context as JSON")}
              </Button>
              {contextExport && (
                <label>
                  {say(
                    "已授权上下文（可复制保存）",
                    "Approved context (copy to save)",
                  )}
                  <textarea readOnly rows={8} value={contextExport} />
                </label>
              )}
              <label>
                {say(
                  "导入此会话的候选 JSON",
                  "Import candidate JSON from this session",
                )}
                <textarea
                  rows={4}
                  value={proposalImport}
                  onChange={(e) => {
                    setProposalImport(e.target.value);
                  }}
                />
              </label>
              <Button
                disabled={!proposalImport.trim() || busy}
                onClick={() =>
                  void perform(async () => {
                    await researchRoomApi.kernel(
                      projectId,
                      "agent_handoff_import",
                      { input: JSON.parse(proposalImport) as LocalJson },
                      decodeLocalJson,
                    );
                    setProposalImport("");
                  })
                }
              >
                {say("校验并保存候选", "Validate and save candidate")}
              </Button>
              <p>
                {say(
                  "仅把以下连接信息交给指定会话。关闭桥不会宣称外部 Host 已停止。",
                  "Give this connection only to the designated session. Closing the bridge does not assert the external Host has stopped.",
                )}
              </p>
              <pre className="kernel-json">
                {JSON.stringify(handoff, null, 2)}
              </pre>
              <Button
                onClick={() =>
                  void perform(async () => {
                    await researchRoomApi.kernel(
                      projectId,
                      "revoke_host_bridge",
                      {},
                      decodeLocalJson,
                    );
                    setHandoff(null);
                    setHandoffRunId(undefined);
                    setContextExport("");
                  })
                }
              >
                {say("关闭候选桥", "Close candidate bridge")}
              </Button>
            </div>
          )}
          </TaskDetailsDisclosure>
          {!completedWithCandidates && candidateResults}
          <details>
            <summary>
              {say("执行记录与恢复依据", "Execution and recovery records")}
            </summary>
            <ul>
              {detail.records
                .filter((r) => r.kind === "event")
                .map((r) => (
                  <li key={r.id}>
                    {eventLabel(String(r.payload.type))}
                    {typeof r.payload.code === "string"
                      ? ` · ${explain({ code: r.payload.code })}`
                      : ""}
                  </li>
                ))}
            </ul>
            <p>
              {say(
                "重开不会自动联网。请求结果未知时不能自动重发；取消也不会抹去已经发生的消费。",
                "Reopening never resumes network activity automatically. Unknown requests cannot be resent automatically; cancellation does not erase consumption.",
              )}
            </p>
          </details>
        </article>
      )}
      </div>
      </div>
    </section>
  );
}
