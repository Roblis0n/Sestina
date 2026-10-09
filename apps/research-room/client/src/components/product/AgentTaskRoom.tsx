import { useState } from "react";
import type { AgentDetailDto } from "../../api/agent-dto.js";
import { Button } from "../primitives/Button.js";
export function AgentTaskRoom({
  detail,
  en,
  busy,
  onControl,
}: {
  detail: AgentDetailDto;
  en: boolean;
  busy: boolean;
  onControl: (
    taskId: string,
    operation: "pause" | "resume" | "priority",
    priority?: number,
  ) => void;
}) {
  const [participant, setParticipant] = useState(""),
    [dispute, setDispute] = useState(""),
    [task, setTask] = useState("");
  const say = (zh: string, english: string) => (en ? english : zh);
  const tasks = detail.tasks ?? [];
  if (
    !tasks.length ||
    !detail.run.scope.collaboration ||
    detail.run.scope.collaboration.mode === "single"
  )
    return null;
  const states: Record<string, string> = {
    queued: say("等待派发", "Queued"),
    blocked_dependency: say(
      "等待依赖或消息",
      "Waiting for dependencies or messages",
    ),
    running: say("执行中", "Running"),
    awaiting_user: say("需要用户处理", "Needs user input"),
    completed: say("任务候选已交付", "Task candidates delivered"),
    failed: say("执行受阻", "Execution blocked"),
    superseded: say("此前方向", "Earlier direction"),
    cancelled: say("已取消", "Cancelled"),
  };
  const waiting: Record<string, string> = { messages: say("等待定向回复", "Waiting for a directed reply"), dependencies: say("等待依赖任务交付", "Waiting for dependency outputs"), user: say("等待用户核对后继续", "Waiting for user verification") };
  const messages = (detail.highlights ?? detail.records)
    .filter(
      (r) =>
        r.kind === "message" &&
        r.agentId &&
        (!participant ||
          r.agentId === participant ||
          r.payload.recipientId === participant) &&
        (!dispute || r.payload.disputeId === dispute) &&
        (!task || r.taskId === task),
    )
    .sort(
      (a, b) =>
        Number(b.goalRevision === detail.run.goalRevision) -
        Number(a.goalRevision === detail.run.goalRevision),
    );
  const kinds: Record<string, string> = {
    assignment: say("任务分配", "Assignment"),
    question: say("提问", "Question"),
    evidence: say("证据", "Evidence"),
    critique: say("质疑", "Critique"),
    progress: say("进展", "Progress"),
    result: say("结果", "Result"),
    escalation: say("请求用户处理", "Needs user decision"),
    user_direction: say("用户方向", "User direction"),
  };
  return (
    <section aria-label={say("协作会话室", "Collaboration room")}>
      <h3>{say("任务与参与者", "Tasks and participants")}</h3>
      <p>
        {say(
          "正式 Brief 保持原状。下列任务共享当前目标和总资源上限，公开意见仍是候选。",
          "The formal Brief is unchanged. These tasks share the current goal and total budget; public findings remain candidates.",
        )}
      </p>
      <ul>
        {tasks.map((t) => (
          <li key={t.id}>
            <strong>{t.agentId}</strong> · {String(t.payload.purpose)}
            <p>
              {states[String(t.payload.state)] ?? String(t.payload.state)}
              {t.payload.waiting === "paused"
                ? say(
                    " · 已停止新派发；当前请求停止与消费仍以执行记录为准",
                    " · New dispatch stopped; current request and usage remain subject to execution evidence",
                  )
                : ""}
            </p>
            {typeof t.payload.waiting === "string" && t.payload.waiting !== "paused" ? <p>{waiting[t.payload.waiting] ?? t.payload.waiting}</p> : null}
            {Array.isArray(t.payload.dependsOn) &&
              t.payload.dependsOn.length > 0 && (
                <p>
                  {say("依赖", "Dependencies")}:{" "}
                  {t.payload.dependsOn.join(", ")}
                </p>
              )}
            {!["completed", "cancelled", "superseded"].includes(
              String(t.payload.state),
            ) && (
              <>
                <Button
                  disabled={busy}
                  onClick={() => {
                    onControl(
                      t.id,
                      t.payload.waiting === "paused" ? "resume" : "pause",
                    );
                  }}
                >
                  {t.payload.waiting === "paused"
                    ? say("核验并继续此参与者", "Verify and resume participant")
                    : say("暂停此参与者", "Pause participant")}
                </Button>
                <Button
                  disabled={busy}
                  onClick={() => {
                    onControl(
                      t.id,
                      "priority",
                      Math.min(100, Number(t.payload.priority ?? 0) + 1),
                    );
                  }}
                >
                  {say("优先处理", "Raise priority")}
                </Button>
              </>
            )}
          </li>
        ))}
      </ul>
      <details open={detail.run.status !== "completed"}>
        <summary>{say("定向公开讨论", "Directed public discussion")}</summary>
        <div className="kernel-form-grid">
          <label>
            {say("参与者", "Participant")}
            <select
              aria-label={say("参与者", "Participant")}
              value={participant}
              onChange={(e) => {
                setParticipant(e.target.value);
              }}
            >
              <option value="">{say("全部", "All")}</option>
              {tasks.map((t) => (
                <option key={t.id} value={t.agentId}>
                  {t.agentId}
                </option>
              ))}
            </select>
          </label>
          <label>
            {say("任务", "Task")}
            <select
              aria-label={say("任务", "Task")}
              value={task}
              onChange={(e) => {
                setTask(e.target.value);
              }}
            >
              <option value="">{say("全部", "All")}</option>
              {tasks.map((t) => (
                <option key={t.id} value={t.id}>
                  {String(t.payload.purpose)}
                </option>
              ))}
            </select>
          </label>
          <label>
            {say("争议标识", "Dispute")}
            <input
              value={dispute}
              onChange={(e) => {
                setDispute(e.target.value);
              }}
            />
          </label>
        </div>
        {!messages.length && (
          <p>
            {say(
              "当前页没有匹配的公开消息。独立首轮完成前不会向其他参与者揭示意见。",
              "No matching public messages on this page. Independent first-round opinions are withheld from other participants until the round is complete.",
            )}
          </p>
        )}
        <ol>
          {messages.map((m) => (
            <li key={m.id}>
              <p>
                <strong>
                  {String(m.payload.senderId)} → {String(m.payload.recipientId)}
                </strong>{" "}
                · {kinds[String(m.payload.kind)] ?? String(m.payload.kind)} ·{" "}
                {m.goalRevision === detail.run.goalRevision
                  ? say("当前目标", "Current goal")
                  : say("历史目标，仅供查阅", "Earlier goal, history only")}
              </p>
              <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
                {String(m.payload.body)}
              </p>
              {Array.isArray(m.payload.sourceRefs) &&
                m.payload.sourceRefs.length > 0 && (
                  <details>
                    <summary>
                      {say("来源与版本", "Sources and revisions")}
                    </summary>
                    <pre className="kernel-json">
                      {JSON.stringify(m.payload.sourceRefs, null, 2)}
                    </pre>
                  </details>
                )}
            </li>
          ))}
        </ol>
      </details>
    </section>
  );
}
