import { useEffect, useState } from "react";
import { researchRoomApi } from "../../api/client.js";
import { decodeLocalJson } from "../../api/kernel-dto.js";
import type { AgentRunDto } from "../../api/agent-dto.js";
import { Button } from "../primitives/Button.js";

interface PlanProjection {
  current: boolean; approved: boolean; planDigest: string;
  plan: { planId: string; code: string; codeDigest: string; backend: string;
    binding: { goalRevision: number }; input: { digest: string; outbound: boolean };
    request: { artifactId: string; revisionId: string; format: string; method: unknown; dataDictionary: unknown; expectedArtifacts: string[]; notebook?: string };
    environment: unknown; resources: unknown; };
}
function decodePlans(input: unknown): PlanProjection[] {
  decodeLocalJson(input);
  if (!Array.isArray(input)) throw Error("invalid_payload");
  for (const value of input as unknown[]) {
    if (!value || typeof value !== "object") throw Error("invalid_payload");
    const row = value as Partial<PlanProjection>;
    if (!row.plan?.planId || typeof row.plan.code !== "string" || typeof row.current !== "boolean" || typeof row.approved !== "boolean") throw Error("invalid_payload");
  }
  return input as PlanProjection[];
}
export function AgentAnalysisPanel({ projectId, run, en, busy, onChange }: { projectId: string; run: AgentRunDto; en: boolean; busy: boolean; onChange: () => void }) {
  const [plans, setPlans] = useState<PlanProjection[]>([]), [error, setError] = useState(""), [pending, setPending] = useState(false);
  const say = (zh: string, english: string) => en ? english : zh;
  useEffect(() => {
    let live = true;
    const load = async () => { try { const rows = await researchRoomApi.kernel(projectId, "agent_analysis_plans", { input: { runId: run.id } }, decodePlans); if (live) { setPlans(rows); setError(""); } } catch { if (live) setError(say("无法读取分析方案", "Analysis plans could not be read")); } };
    void load(); const timer = setInterval(() => { void load(); }, 1500);
    return () => { live = false; clearInterval(timer); };
  }, [projectId, run.id, en]);
  const approve = async (row: PlanProjection) => {
    setPending(true); setError("");
    try {
      await researchRoomApi.kernel(projectId, "agent_analysis_approve", { input: { runId: run.id, planId: row.plan.planId, planDigest: row.planDigest } }, decodeLocalJson);
      await researchRoomApi.kernel(projectId, "agent_start", { input: { runId: run.id } }, decodeLocalJson);
      onChange();
    } catch (e) { setError(e instanceof Error ? e.message : say("分析未启动", "Analysis was not started")); }
    finally { setPending(false); }
  };
  return <section aria-label={say("任务内分析", "Task analysis")}>
    <h3>{say("任务内分析", "Task analysis")}</h3>
    <p>{say("Pi 提出方案后暂停，您确认具体方法与范围后继续。Windows 受限 Python 仅使用标准库和固定输出槽；本地执行许可与数据／结果外发许可分别核验。", "Pi pauses after proposing a plan and continues after you approve its method and scope. Confined Windows Python uses the standard library and fixed output slots. Local execution and outbound data / result permissions are checked separately.")}</p>
    {!plans.length && <p>{say("等待 Pi 提出分析方案。", "Waiting for Pi to propose an analysis plan.")}</p>}
    {plans.map((row, index) => <details key={row.plan.planId} open={row.current && !row.approved}>
      <summary>{say("分析方案", "Analysis plan")} {index + 1} · {row.current ? row.approved ? say("已批准", "Approved") : say("待确认", "Awaiting approval") : say("旧版本，已失效", "Previous version, invalidated")}</summary>
      <dl style={{ overflowWrap: "anywhere" }}>
        <div><dt>{say("输入版本及摘要", "Input revision and digest")}</dt><dd>{row.plan.request.artifactId} / {row.plan.request.revisionId} / {row.plan.input.digest}</dd></div>
        <div><dt>{say("处理规则与变量", "Processing rules and variables")}</dt><dd><pre className="kernel-json">{JSON.stringify(row.plan.request.method, null, 2)}</pre></dd></div>
        <div><dt>{say("数据字典", "Data dictionary")}</dt><dd><pre className="kernel-json">{JSON.stringify(row.plan.request.dataDictionary, null, 2)}</pre></dd></div>
        <div><dt>{say("环境与资源上限", "Environment and resource limits")}</dt><dd><pre className="kernel-json">{JSON.stringify({ backend: row.plan.backend, environment: row.plan.environment, resources: row.plan.resources }, null, 2)}</pre></dd></div>
        <div><dt>{say("预期产物", "Expected artifacts")}</dt><dd>{row.plan.request.expectedArtifacts.join(", ")} · analysis.py · analysis.ipynb · execution-manifest.json · reproduction.json</dd></div>
        <div><dt>{say("代码摘要", "Code digest")}</dt><dd>{row.plan.codeDigest}</dd></div>
      </dl>
      {index > 0 && <p>{say("与上一方案比较：", "Compared with the previous plan: ")}{JSON.stringify({ inputChanged: plans[index - 1]?.plan.input.digest !== row.plan.input.digest, codeChanged: plans[index - 1]?.plan.codeDigest !== row.plan.codeDigest, methodChanged: JSON.stringify(plans[index - 1]?.plan.request.method) !== JSON.stringify(row.plan.request.method) })}</p>}
      <p>{row.plan.input.outbound ? say("结果继承父任务的外发许可。", "Results inherit the parent task's outbound permission.") : say("输入与结果仅留本地；后续模型请求未获此内容外发许可。", "Input and results remain local; subsequent model requests cannot send this content.")}</p>
      <pre className="kernel-json" aria-label={say("待批准分析代码", "Analysis code for approval")}>{row.plan.code}</pre>
      {row.plan.request.notebook && <details><summary>{say("选定的可见 Notebook 原件", "Selected visible notebook source")}</summary><pre className="kernel-json">{row.plan.request.notebook}</pre></details>}
      {row.current && !row.approved && <Button disabled={busy || pending || run.status === "running"} onClick={() => { void approve(row); }}>{say("确认分析方案并继续", "Approve analysis plan and continue")}</Button>}
    </details>)}
    {error && <p role="alert">{error}</p>}
  </section>;
}
