import { useEffect, useRef, useState } from "react";
import { researchRoomApi } from "../../api/client.js";
import {
  createRefreshCoordinator,
  type RefreshCoordinator,
} from "../../api/refresh-coordinator.js";
import { decodeLocalJson } from "../../api/kernel-dto.js";
import type { AgentRunDto, AgentDetailDto } from "../../api/agent-dto.js";
import { Button } from "../primitives/Button.js";

interface AnalysisArtifactProjection {
  name: string;
  candidateId: string;
  digest: string;
  bytes: number;
  referencedByCandidateIds: string[];
}
interface TeamExecutionProjection {
  status: "not_started" | "running" | "completed" | "failed" | "unknown";
  jobAttemptId: string | null;
  executionIdentity: string | null;
}
interface TeamPlanProjection {
  ownerTaskId: string;
  ownerAgentId: string;
  directionRevision: number;
  approvalMessageId: string | null;
  execution: TeamExecutionProjection;
  artifacts: AnalysisArtifactProjection[];
}
interface PlanProjection {
  current: boolean;
  approved: boolean;
  planDigest: string;
  plan: {
    planId: string;
    code: string;
    codeDigest: string;
    backend: string;
    binding: { goalRevision: number };
    input: { digest: string; snapshotDigest: string; outbound: boolean };
    request: {
      artifactId: string;
      revisionId: string;
      format: string;
      method: unknown;
      dataDictionary: unknown;
      expectedArtifacts: string[];
      notebook?: string;
    };
    environment: unknown;
    resources: unknown;
  };
  team?: TeamPlanProjection;
}
interface CandidatePage {
  text: string;
  offset: number;
  totalCharacters: number;
  nextOffset: number | null;
}
interface ArtifactView {
  candidateId: string;
  name: string;
  digest: string;
  bytes: number;
  offset: number;
  totalCharacters: number;
  nextOffset: number | null;
  text: string;
  fullText: string;
}

const analysisArtifactNames = [
  "analysis.py",
  "analysis.ipynb",
  "execution-manifest.json",
  "reproduction.json",
  "statistics.json",
  "result.json",
  "result.csv",
  "result.txt",
] as const;
const shortIdentity = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= 256 &&
  value.split("").every((character) => {
    const code = character.charCodeAt(0);
    return code >= 0x20 && code !== 0x7f;
  });
const sha256Digest = (value: unknown): value is string =>
  typeof value === "string" && /^[a-f0-9]{64}$/.test(value);

function decodePlans(input: unknown, teamMode: boolean): PlanProjection[] {
  decodeLocalJson(input);
  if (!Array.isArray(input)) throw Error("invalid_payload");
  for (const value of input as unknown[]) {
    if (!value || typeof value !== "object") throw Error("invalid_payload");
    const row = value as {
      current?: unknown;
      approved?: unknown;
      planDigest?: unknown;
      plan?: Partial<PlanProjection["plan"]> & {
        binding?: Partial<PlanProjection["plan"]["binding"]>;
        input?: Partial<PlanProjection["plan"]["input"]>;
        request?: Partial<PlanProjection["plan"]["request"]>;
      };
      team?: unknown;
    };
    if (
      !row.plan ||
      !shortIdentity(row.plan.planId) ||
      typeof row.plan.code !== "string" ||
      !sha256Digest(row.plan.codeDigest) ||
      !row.plan.binding ||
      !Number.isSafeInteger(row.plan.binding.goalRevision) ||
      !row.plan.input ||
      !sha256Digest(row.plan.input.digest) ||
      !sha256Digest(row.plan.input.snapshotDigest) ||
      typeof row.plan.input.outbound !== "boolean" ||
      !row.plan.request ||
      !shortIdentity(row.plan.request.artifactId) ||
      !shortIdentity(row.plan.request.revisionId) ||
      typeof row.plan.request.format !== "string" ||
      !Array.isArray(row.plan.request.expectedArtifacts) ||
      row.plan.request.expectedArtifacts.length > 64 ||
      row.plan.request.expectedArtifacts.some((name) => typeof name !== "string" || name.length > 256) ||
      !sha256Digest(row.planDigest) ||
      typeof row.current !== "boolean" ||
      typeof row.approved !== "boolean"
    )
      throw Error("invalid_payload");
    if (teamMode && row.team === undefined) throw Error("invalid_payload");
    if (row.team !== undefined) {
      if (!row.team || typeof row.team !== "object" || Array.isArray(row.team))
        throw Error("invalid_payload");
      const team = row.team as Record<string, unknown>;
      const executionValue = team.execution;
      const artifactValues = team.artifacts;
      if (
        !shortIdentity(team.ownerTaskId) ||
        !shortIdentity(team.ownerAgentId) ||
        typeof team.directionRevision !== "number" || !Number.isSafeInteger(team.directionRevision) || team.directionRevision < 0 ||
        !(team.approvalMessageId === null || shortIdentity(team.approvalMessageId)) ||
        !executionValue || typeof executionValue !== "object" || Array.isArray(executionValue) ||
        !Array.isArray(artifactValues) || artifactValues.length > analysisArtifactNames.length
      )
        throw Error("invalid_payload");
      const execution = executionValue as Record<string, unknown>;
      if (
        typeof execution.status !== "string" ||
        !["not_started", "running", "completed", "failed", "unknown"].includes(execution.status) ||
        !(execution.jobAttemptId === null || shortIdentity(execution.jobAttemptId)) ||
        !(execution.executionIdentity === null || shortIdentity(execution.executionIdentity))
      )
        throw Error("invalid_payload");
      const names = new Set<string>();
      const candidateIds = new Set<string>();
      for (const rawArtifact of artifactValues as unknown[]) {
        if (!rawArtifact || typeof rawArtifact !== "object" || Array.isArray(rawArtifact))
          throw Error("invalid_payload");
        const artifact = rawArtifact as Record<string, unknown>;
        if (
          typeof artifact.name !== "string" || !analysisArtifactNames.includes(artifact.name as typeof analysisArtifactNames[number]) ||
          !shortIdentity(artifact.candidateId) ||
          !sha256Digest(artifact.digest) ||
          typeof artifact.bytes !== "number" || !Number.isSafeInteger(artifact.bytes) ||
          artifact.bytes < 0 ||
          artifact.bytes > 2_097_152 ||
          !Array.isArray(artifact.referencedByCandidateIds) ||
          artifact.referencedByCandidateIds.length > 256 ||
          artifact.referencedByCandidateIds.some((id: unknown) => !shortIdentity(id)) ||
          names.has(artifact.name) || candidateIds.has(artifact.candidateId)
        )
          throw Error("invalid_payload");
        names.add(artifact.name);
        candidateIds.add(artifact.candidateId);
      }
    }
  }
  return input as PlanProjection[];
}

function decodeCandidatePage(input: unknown): CandidatePage {
  decodeLocalJson(input);
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw Error("invalid_payload");
  const value = input as Partial<CandidatePage>;
  if (
    typeof value.text !== "string" ||
    !Number.isSafeInteger(value.offset) || Number(value.offset) < 0 ||
    !Number.isSafeInteger(value.totalCharacters) ||
    Number(value.totalCharacters) < 0 ||
    Number(value.totalCharacters) > 2_097_152 ||
    value.text.length > Number(value.totalCharacters) - Number(value.offset) ||
    !(value.nextOffset === null || Number.isSafeInteger(value.nextOffset) && Number(value.nextOffset) > Number(value.offset) && Number(value.nextOffset) <= Number(value.totalCharacters))
  )
    throw Error("invalid_payload");
  return value as CandidatePage;
}

async function sha256(text: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function AgentAnalysisPanel({
  projectId,
  run,
  detail,
  en,
  busy,
  onChange,
}: {
  projectId: string;
  run: AgentRunDto;
  detail: AgentDetailDto;
  en: boolean;
  busy: boolean;
  onChange: () => void;
}) {
  const [plans, setPlans] = useState<PlanProjection[]>([]);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [artifactView, setArtifactView] = useState<ArtifactView>();
  const [loadingArtifact, setLoadingArtifact] = useState("");
  const refreshCoordinator = useRef<RefreshCoordinator | undefined>(undefined);
  const pendingRef = useRef(false);
  const busyRef = useRef(busy);
  pendingRef.current = pending;
  busyRef.current = busy;
  const say = (zh: string, english: string) => en ? english : zh;
  const teamMode = run.scope.collaboration?.mode !== undefined && run.scope.collaboration.mode !== "single";

  useEffect(() => {
    let live = true;
    const coordinator = createRefreshCoordinator(async (isCurrent) => {
      try {
        const rows = await researchRoomApi.kernel(
          projectId,
          "agent_analysis_plans",
          { input: { runId: run.id } },
          (value) => decodePlans(value, teamMode),
        );
        if (live && isCurrent()) {
          setPlans(rows);
          setError("");
        }
      } catch {
        if (live && isCurrent())
          setError(say("无法读取分析方案", "Analysis plans could not be read"));
      }
    });
    refreshCoordinator.current = coordinator;
    void coordinator.request();
    const timer = setInterval(() => {
      if (!pendingRef.current && !busyRef.current)
        void coordinator.request();
    }, 1500);
    return () => {
      live = false;
      coordinator.dispose();
      if (refreshCoordinator.current === coordinator)
        refreshCoordinator.current = undefined;
      clearInterval(timer);
    };
  }, [projectId, run.id, en, teamMode]);

  const approve = async (row: PlanProjection) => {
    const coordinator = refreshCoordinator.current;
    pendingRef.current = true;
    coordinator?.invalidate();
    setPending(true);
    setError("");
    try {
      await researchRoomApi.kernel(
        projectId,
        "agent_analysis_approve",
        { input: { runId: run.id, planId: row.plan.planId, planDigest: row.planDigest } },
        decodeLocalJson,
      );
      await researchRoomApi.kernel(projectId, "agent_start", { input: { runId: run.id } }, decodeLocalJson);
      await coordinator?.refreshAfterCurrent();
      onChange();
    } catch (e) {
      try {
        await coordinator?.refreshAfterCurrent();
      } catch {
        // Keep the operation error visible when its status refresh also fails.
      }
      setError(e instanceof Error ? e.message : say("分析未启动", "Analysis was not started"));
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  };

  const loadArtifact = async (artifact: AnalysisArtifactProjection, offset = 0) => {
    setLoadingArtifact(artifact.candidateId);
    setError("");
    try {
      const readPage = async (pageOffset: number) => decodeCandidatePage(await researchRoomApi.kernel(projectId, "agent_candidate", { input: { runId: run.id, candidateId: artifact.candidateId, offset: pageOffset, limit: 12000 } }, decodeLocalJson));
      // Verify the whole task-owned candidate before showing any page. The
      // projection digest is checked again at this boundary so a stale or
      // cross-plan link cannot silently render bytes under another identity.
      let complete = artifactView?.candidateId === artifact.candidateId && artifactView.digest === artifact.digest
        ? artifactView.fullText
        : "";
      if (!complete) {
        let page = await readPage(0);
        if (page.offset !== 0 || page.totalCharacters > 2_097_152)
          throw Error("invalid_candidate_page");
        complete = page.text;
        while (page.nextOffset !== null) {
          const next = await readPage(page.nextOffset);
          if (next.offset !== page.nextOffset || next.totalCharacters !== page.totalCharacters || next.text.length === 0 || next.offset <= page.offset)
            throw Error("invalid_candidate_page");
          complete += next.text;
          page = next;
        }
        if (complete.length !== page.totalCharacters)
          throw Error("invalid_candidate_page");
        const bytes = new TextEncoder().encode(complete).length;
        if (bytes !== artifact.bytes || await sha256(complete) !== artifact.digest)
          throw Error("analysis_artifact_digest_mismatch");
      }
      if (offset < 0 || offset > complete.length) throw Error("invalid_candidate_page");
      const shown = complete.slice(offset, offset + 12000);
      setArtifactView({
        candidateId: artifact.candidateId,
        name: artifact.name,
        digest: artifact.digest,
        bytes: new TextEncoder().encode(complete).length,
        offset,
        totalCharacters: complete.length,
        nextOffset: offset + 12000 < complete.length ? offset + 12000 : null,
        text: shown,
        fullText: complete,
      });
    } catch (e) {
      setArtifactView(undefined);
      setError(e instanceof Error ? e.message : say("分析产物无法读取", "The analysis artifact could not be read"));
    } finally {
      setLoadingArtifact("");
    }
  };

  const executionLabel = (status: TeamExecutionProjection["status"]) => ({
    not_started: say("等待分析负责人执行", "Waiting for analysis owner to execute"),
    running: say("正在分析", "Analysis running"),
    completed: say("分析作业已完成，等待团队复核", "Analysis job complete; team review is pending"),
    failed: say("分析执行失败", "Analysis execution failed"),
    unknown: say("分析结果未知；不会自动重发或重算", "Analysis result is unknown; it will not be resent or recomputed automatically"),
  } as const)[status];

  const teamTasks = detail.tasks ?? [];
  const candidates = (detail.highlights ?? detail.records).filter((record) => record.kind === "candidate");
  return (
    <section aria-label={say("任务内分析", "Task analysis")}>
      <h3>{say("任务内分析", "Task analysis")}</h3>
      <p>{teamMode
        ? say("团队成员共享已批准计划、代码和已发布产物。只有计划绑定的负责人执行一次；其他参与者读取同一作业结果并提出核查，不因等待或重开而重复执行。", "Team members share the approved plan, code and published outputs. Only the bound owner executes the plan once; other participants read the same job and review it without repeating execution on wait or reopen.")
        : say("Pi 提出方案后暂停，您确认具体方法与范围后继续。Windows 受限 Python 仅使用标准库和固定输出槽；本地执行许可与数据／结果外发许可分别核验。", "Pi pauses after proposing a plan and continues after you approve its method and scope. Confined Windows Python uses the standard library and fixed output slots. Local execution and outbound data / result permissions are checked separately.")}</p>
      {!plans.length && <p role="status">{say("等待 Pi 提出分析方案。", "Waiting for Pi to propose an analysis plan.")}</p>}
      {plans.map((row, index) => {
        const previousRow = plans[index - 1];
        const previousPlan = plans[index - 1]?.plan;
        const sourceChanged = previousPlan
          ? previousPlan.input.digest !== row.plan.input.digest ||
            previousPlan.request.artifactId !== row.plan.request.artifactId ||
            previousPlan.request.revisionId !== row.plan.request.revisionId
          : false;
        const snapshotChanged = previousPlan ? previousPlan.input.snapshotDigest !== row.plan.input.snapshotDigest : false;
        const methodChanged = previousPlan ? JSON.stringify(previousPlan.request.method) !== JSON.stringify(row.plan.request.method) : false;
        const codeChanged = previousPlan ? previousPlan.codeDigest !== row.plan.codeDigest : false;
        const coordinator = teamTasks.find((task) => task.agentId === "coordinator");
        const ownerTask = teamTasks.find((task) => task.id === row.team?.ownerTaskId);
        const ownerVerified = Boolean(ownerTask && ownerTask.agentId === row.team?.ownerAgentId && ownerTask.payload.analysisOwner === true);
        const teamExecutionStatus = row.team?.execution.status;
        const ownerState = ownerTask?.payload.state;
        const coordinatorState = coordinator?.payload.state;
        const viewedArtifact = row.team?.artifacts.find((artifact) => artifact.candidateId === artifactView?.candidateId);
        const referencedCandidates = (artifact: AnalysisArtifactProjection) => artifact.referencedByCandidateIds.filter((candidateId) => candidates.some((record) => {
          if (record.id !== candidateId || record.goalRevision !== run.goalRevision || !Array.isArray(record.payload.analysisRefs)) return false;
          return record.payload.analysisRefs.some((rawRef) => {
            if (!rawRef || typeof rawRef !== "object" || Array.isArray(rawRef)) return false;
            const ref = rawRef as Record<string, unknown>;
            return ref.planId === row.plan.planId && ref.artifactName === artifact.name && ref.candidateId === artifact.candidateId &&
              ref.digest === artifact.digest && ref.bytes === artifact.bytes;
          });
        }));
        const reviewers = teamTasks
          .filter((task) => task.payload.analysisOwner !== true && task.agentId !== "coordinator")
          .map((task) => {
            const agentId = typeof task.agentId === "string" ? task.agentId : typeof task.payload.agentId === "string" ? task.payload.agentId : "";
            const hasPlanFinding = candidates.some((candidate) => {
              if (candidate.taskId !== task.id || candidate.agentId !== agentId || candidate.goalRevision !== run.goalRevision || !Array.isArray(candidate.payload.analysisRefs))
                return false;
              return candidate.payload.analysisRefs.some((rawRef) => {
                if (!rawRef || typeof rawRef !== "object" || Array.isArray(rawRef)) return false;
                return (rawRef as Record<string, unknown>).planId === row.plan.planId;
              });
            });
            return { taskId: task.id, agentId, state: typeof task.payload.state === "string" ? task.payload.state : "unknown", waiting: typeof task.payload.waiting === "string" ? task.payload.waiting : null, hasPlanFinding };
          });
        return <details key={row.plan.planId} open={row.current && !row.approved}>
          <summary>{say("分析方案", "Analysis plan")} {index + 1} · {row.current ? row.approved ? say("已批准", "Approved") : say("待确认", "Awaiting approval") : say("旧版本，已失效", "Previous version, invalidated")}</summary>
          {row.team && <section aria-label={say("团队分析状态", "Team analysis status")}>
            <p role="status">{executionLabel(row.team.execution.status)}</p>
            <dl style={{ overflowWrap: "anywhere" }}>
              <div><dt>{say("分析负责人", "Analysis owner")}</dt><dd>{ownerVerified
                ? `${row.team.ownerAgentId} · ${say("任务", "task")} ${row.team.ownerTaskId} · ${typeof ownerState === "string" ? ownerState : "unknown"}`
                : say("负责人身份与任务分配尚未核对", "Owner identity has not been verified against the task assignment")}</dd></div>
              <div><dt>{say("方向版本", "Direction revision")}</dt><dd>{row.team.directionRevision}{row.current ? "" : ` · ${say("已过期", "stale")}`}</dd></div>
              <div><dt>{say("具体方案确认身份", "Plan approval identity")}</dt><dd>{row.approved ? row.team.approvalMessageId ?? say("已批准", "Approved") : say("尚未确认", "Not approved")}</dd></div>
              {coordinator && <div><dt>{say("协调者任务状态", "Coordinator task status")}</dt><dd>{typeof coordinatorState === "string" ? coordinatorState : "unknown"}</dd></div>}
              {row.team.execution.jobAttemptId && <div><dt>{say("作业身份", "Job identity")}</dt><dd>{row.team.execution.jobAttemptId} · {row.team.execution.executionIdentity ?? say("执行身份待验证", "Execution identity pending")}</dd></div>}
            </dl>
            <h4>{say("检查者状态", "Reviewer status")}</h4>
            {!reviewers.length && <p>{say("等待分配检查者。", "Waiting for reviewers to be assigned.")}</p>}
            <ul>{reviewers.map((reviewer) => <li key={reviewer.taskId}>
              <strong>{reviewer.agentId}</strong> · {reviewer.hasPlanFinding && row.approved && teamExecutionStatus === "completed"
                ? say("复核候选已交付", "Review candidate delivered")
                : ["failed", "cancelled", "superseded"].includes(reviewer.state)
                  ? ({ failed: say("复核失败", "Review failed"), cancelled: say("已取消", "Cancelled"), superseded: say("方向已更新", "Superseded by a new direction") }[reviewer.state] ?? reviewer.state)
                  : say("等待分析结果", "Waiting for analysis results")}
              {reviewer.waiting && <span> · {reviewer.hasPlanFinding
                ? reviewer.waiting === "messages" ? say("等待定向消息", "Waiting for a directed message") : reviewer.waiting
                : say("等待分析结果后复核", "Waiting to review after the analysis result")}</span>}
            </li>)}</ul>
            <h4>{say("已发布的分析产物", "Published analysis artifacts")}</h4>
            {!row.team.artifacts.length && <p>{say("作业尚未发布可读取的产物。", "The job has not published readable artifacts yet.")}</p>}
            <ul style={{ overflowWrap: "anywhere" }}>{row.team.artifacts.map((artifact) => <li id={`analysis-artifact-${encodeURIComponent(artifact.candidateId)}`} key={artifact.candidateId}>
              <span>{artifact.name} · {artifact.bytes} bytes · SHA-256 {artifact.digest}</span>{" "}
              <Button type="button" variant="quiet" disabled={Boolean(loadingArtifact) || busy} onClick={() => void loadArtifact(artifact)}>
                {loadingArtifact === artifact.candidateId ? say("正在核验并读取…", "Verifying and reading…") : say(`查看 ${artifact.name}`, `View ${artifact.name}`)}
              </Button>
              {referencedCandidates(artifact).length > 0 && <span> · {say("被汇总候选引用", "Referenced by summary candidates")}: {referencedCandidates(artifact).map((candidateId) => {
                const candidate = candidates.find((record) => record.id === candidateId);
                const candidateName = candidate?.payload.name;
                const label = typeof candidateName === "string" ? candidateName : candidateId;
                return <span key={candidateId}><a href={`#agent-candidate-${encodeURIComponent(candidateId)}`}>{label}</a>{" "}</span>;
              })}</span>}
            </li>)}</ul>
            {artifactView && viewedArtifact && <section aria-label={say("分析产物预览", "Analysis artifact preview")}>
              <h4>{artifactView.name}</h4>
              <p>{say("已核对候选字节与摘要", "Candidate bytes and digest verified")}: {artifactView.bytes} · {artifactView.digest}</p>
              <pre className="kernel-json" style={{ maxHeight: "28rem", overflow: "auto", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{artifactView.text}</pre>
              <div className="kernel-actions">
                <Button type="button" variant="quiet" disabled={artifactView.offset === 0 || Boolean(loadingArtifact)} onClick={() => void loadArtifact(viewedArtifact, Math.max(0, artifactView.offset - 12000))}>{say("上一页", "Previous page")}</Button>
                <span>{say("字符", "Characters")} {artifactView.offset + 1}–{artifactView.offset + artifactView.text.length} / {artifactView.totalCharacters}</span>
                <Button type="button" variant="quiet" disabled={artifactView.nextOffset === null || Boolean(loadingArtifact)} onClick={() => void loadArtifact(viewedArtifact, artifactView.nextOffset ?? 0)}>{say("下一页", "Next page")}</Button>
              </div>
            </section>}
          </section>}
          <dl style={{ overflowWrap: "anywhere" }}>
            <div><dt>{say("源材料摘要", "Source material digest")}</dt><dd>
              <a href={`/project/materials?artifact=${encodeURIComponent(row.plan.request.artifactId)}&revision=${encodeURIComponent(row.plan.request.revisionId)}`}>
                {row.plan.request.artifactId} / {row.plan.request.revisionId}
              </a> / {row.plan.input.digest} · {say("定位到本次计划绑定的材料版本。", "The linked material version is the source bound to this plan.")}
            </dd></div>
            <div><dt>{say("执行输入快照摘要", "Execution input snapshot digest")}</dt><dd>{row.plan.input.snapshotDigest} · {say("由受控输入快照计算。", "Calculated from the controlled execution input snapshot.")}</dd></div>
            <div><dt>{say("处理规则与变量", "Processing rules and variables")}</dt><dd><pre className="kernel-json">{JSON.stringify(row.plan.request.method, null, 2)}</pre></dd></div>
            <div><dt>{say("数据字典", "Data dictionary")}</dt><dd><pre className="kernel-json">{JSON.stringify(row.plan.request.dataDictionary, null, 2)}</pre></dd></div>
            <div><dt>{say("环境与资源上限", "Environment and resource limits")}</dt><dd><pre className="kernel-json">{JSON.stringify({ backend: row.plan.backend, environment: row.plan.environment, resources: row.plan.resources }, null, 2)}</pre></dd></div>
            <div><dt>{say("预期产物", "Expected artifacts")}</dt><dd>{row.plan.request.expectedArtifacts.join(", ")} · analysis.py · analysis.ipynb · execution-manifest.json · reproduction.json</dd></div>
            <div><dt>{say("代码摘要", "Code digest")}</dt><dd>{row.plan.codeDigest}</dd></div>
          </dl>
          {previousPlan && <details>
            <summary>{say("与上一方案的差异", "Changes from the previous plan")}</summary>
            <ul>
              <li>{say("源材料版本与摘要", "Source material version and digest")}: {sourceChanged ? say("已变化", "changed") : say("未变化", "unchanged")} · {previousPlan.request.artifactId} / {previousPlan.request.revisionId} / {previousPlan.input.digest} → {row.plan.request.artifactId} / {row.plan.request.revisionId} / {row.plan.input.digest}</li>
              <li>{say("执行输入快照摘要", "Execution input snapshot digest")}: {snapshotChanged ? say("已变化", "changed") : say("未变化", "unchanged")} · {previousPlan.input.snapshotDigest} → {row.plan.input.snapshotDigest}</li>
              {previousRow?.team && row.team && <>
                <li>{say("方向版本", "Direction revision")}: {previousRow.team.directionRevision} → {row.team.directionRevision}</li>
                <li>{say("分析负责人任务", "Analysis-owner task")}: {previousRow.team.ownerTaskId} → {row.team.ownerTaskId}</li>
              </>}
              <li>{say("处理方法", "Processing method")}: {methodChanged ? say("已变化", "changed") : say("未变化", "unchanged")}</li>
              <li>{say("分析代码摘要", "Analysis code digest")}: {codeChanged ? say("已变化", "changed") : say("未变化", "unchanged")} · {previousPlan.codeDigest} → {row.plan.codeDigest}</li>
            </ul>
            {methodChanged && <details><summary>{say("查看方法差异", "Inspect method change")}</summary>
              <p>{say("上一方案", "Previous plan")}</p><pre className="kernel-json">{JSON.stringify(previousPlan.request.method, null, 2)}</pre>
              <p>{say("当前方案", "Current plan")}</p><pre className="kernel-json">{JSON.stringify(row.plan.request.method, null, 2)}</pre>
            </details>}
            {codeChanged && <details><summary>{say("查看代码差异", "Inspect code change")}</summary>
              <p>{say("上一方案代码", "Previous plan code")}</p><pre className="kernel-json">{previousPlan.code}</pre>
              <p>{say("当前方案代码", "Current plan code")}</p><pre className="kernel-json">{row.plan.code}</pre>
            </details>}
          </details>}
          <p>{row.plan.input.outbound ? say("结果继承父任务的外发许可。", "Results inherit the parent task's outbound permission.") : say("输入与结果仅留本地；后续模型请求未获此内容外发许可。", "Input and results remain local; subsequent model requests cannot send this content.")}</p>
          {row.approved && <Button onClick={() => { window.dispatchEvent(new CustomEvent("sestina-results-select", { detail: { runId: run.id, planId: row.plan.planId } })); }}>{say("为此分析选择 Results 输出", "Select a Results output for this analysis")}</Button>}
          <pre className="kernel-json" aria-label={say("待批准分析代码", "Analysis code for approval")}>{row.plan.code}</pre>
          {row.plan.request.notebook && <details><summary>{say("选定的可见 Notebook 原件", "Selected visible notebook source")}</summary><pre className="kernel-json">{row.plan.request.notebook}</pre></details>}
          {row.current && !row.approved && teamMode && <p>{say("未确认的方案不会执行。您可以使用任务控件暂停、取消或调整方向。", "An unapproved plan will not run. Use the task controls to pause, cancel or adjust direction.")}</p>}
          {row.current && !row.approved && <Button disabled={busy || pending || run.status === "running"} onClick={() => { void approve(row); }}>{say("确认分析方案并继续", "Approve analysis plan and continue")}</Button>}
        </details>;
      })}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
