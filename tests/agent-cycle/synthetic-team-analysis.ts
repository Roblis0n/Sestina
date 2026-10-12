import type { AgentResponse } from "@sestina/application";
import type { AgentScope } from "@sestina/core";

export type SyntheticTeamAnalysisMode = "parallel" | "independent" | "open";
export type SyntheticTeamAnalysisScenario = "correct" | "method_error";

export interface SyntheticTeamAnalysisOptions {
  mode: SyntheticTeamAnalysisMode;
  scenario: SyntheticTeamAnalysisScenario;
  format?: "json" | "csv";
  executionDelayMs?: number;
  ownerTaskId?: string;
  reviewerTaskId?: string;
}

export type SyntheticTeamAnalysisEvent =
  | { kind: "provider_request"; agentId: string; taskId: string }
  | { kind: "tool_call"; agentId: string; taskId: string; toolName: string; arguments: Record<string, unknown> }
  | {
      kind: "task_assigned";
      taskId: string;
      agentId: string;
      analysisOwner: boolean;
      tools: string[];
      dependsOn: string[];
    }
  | {
      kind: "tool_result";
      agentId: string;
      taskId: string;
      toolName: string;
      callId: string;
      value: unknown;
    }
  | {
      kind: "plan_proposed";
      planId: string;
      planDigest: string;
      ownerTaskId: string;
      ownerAgentId: string;
      directionRevision: number;
    }
  | {
      kind: "analysis_read";
      callId: string;
      agentId: string;
      taskId: string;
      planId: string;
      artifactName: string;
      offset: number;
      nextOffset: number | null;
      candidateId: string | null;
      digest: string;
      bytes: number;
      text: string;
    }
  | {
      kind: "candidate_saved";
      agentId: string;
      taskId: string;
      candidateId: string;
      name: string;
      analysisRefs: { planId: string; artifactName: string }[];
      text: string;
    }
  | {
      kind: "message_sent";
      agentId: string;
      recipientId: string;
      body: string;
    }
  | {
      kind: "review_finding";
      scenario: SyntheticTeamAnalysisScenario;
      methodMatches: boolean;
      statsMatch: boolean;
      actualStats: Record<string, unknown>;
      issueCandidateId: string | null;
    }
  | {
      kind: "summary";
      candidateId: string;
      analysisRefs: { planId: string; artifactName: string }[];
      text: string;
    };

export interface SyntheticTeamAnalysisService {
  respond(body: string): Promise<AgentResponse>;
  readonly requests: string[];
  readonly events: SyntheticTeamAnalysisEvent[];
  readonly ownerTaskId: string;
  readonly reviewerTaskId: string;
}

interface TeamTaskView {
  taskId: string;
  agentId: string;
  state: string;
  outputs: string[];
  analysisOwner?: boolean;
  waiting?: string | null;
  round?: number;
}
interface TeamProjection {
  goal?: string;
  execution: { taskId: string; agentId: string; mode: SyntheticTeamAnalysisMode };
  tasks: TeamTaskView[];
  pendingMessageIds?: string[];
}
interface MessageView {
  id: string;
  from: string;
  kind?: string;
  body: string;
}
interface ReadSourceResult {
  sourceKey: string;
  text: string;
  sourceRef?: unknown;
}
interface CandidateResult {
  candidateId: string;
  digest: string;
}
interface AnalysisReadResult {
  planId: string;
  jobAttemptId: string;
  executionIdentity: string;
  codeDigest: string;
  status: string;
  artifact: {
    name: string;
    candidateId?: string;
    digest: string;
    bytes: number;
  };
  text: string;
  nextOffset: number | null;
}
interface ToolResultRecord {
  callId: string;
  name: string;
  args: Record<string, unknown>;
  value: unknown;
}

const method = {
  schemaVersion: "1.0.0",
  id: "descriptive-statistics",
  version: "1.0.0",
  variables: { subject: "subject", group: "group", value: "value" },
  missing: "exclude_value_keep_record",
  duplicates: "subject_group_value_keep_first",
  seed: 0,
};

/** Small real Python program used only by the local synthetic service. */
export function syntheticAnalysisCode(
  scenario: SyntheticTeamAnalysisScenario = "correct",
  executionDelayMs = 0,
) {
  const duplicateRule =
    scenario === "method_error"
      ? "        if False and key in seen:\n            result['duplicateRows'] += 1\n            continue"
      : "        if METHOD['duplicates'] != 'keep_all' and key in seen:\n            result['duplicateRows'] += 1\n            continue";
  const delay =
    executionDelayMs > 0
      ? `\n    import time\n    time.sleep(${Math.min(executionDelayMs, 60000) / 1000})`
      : "";
  return `import csv, io, json, math, pathlib, sys
METHOD = json.loads(${JSON.stringify(JSON.stringify(method))})
def analyze(path):
    text = pathlib.Path(path).read_text(encoding='utf-8-sig')
    if str(path).lower().endswith('.csv'):
        reader = csv.DictReader(io.StringIO(text), strict=True)
        if not reader.fieldnames or len(set(reader.fieldnames)) != len(reader.fieldnames):
            raise ValueError('invalid_dataset')
        records = list(reader)
    else:
        records = json.loads(text)
        if isinstance(records, dict):
            if set(records) != {'rows'}:
                raise ValueError('invalid_dataset')
            records = records['rows']
    if not isinstance(records, list) or len(records) > 10000:
        raise ValueError('row_limit_exceeded')
    result = dict(schemaVersion='1.0.0', methodVersion='1.0.0', inputRows=len(records), uniqueRows=0, duplicateRows=0, missingValueRows=0, nonmissingRows=0, sum=0.0, mean=None, groups=[], processedRows=len(records), unprocessedRows=0)
    seen, groups = set(), {}
    for record in records:
        subject, group, value = [record[METHOD['variables'][key]] for key in ('subject', 'group', 'value')]
        if not isinstance(subject, str) or not subject or not isinstance(group, str) or not group:
            raise ValueError('invalid_dataset')
        if value is None or value == '':
            value = None
        else:
            if isinstance(value, bool):
                raise ValueError('invalid_dataset')
            value = float(value)
            if not math.isfinite(value) or abs(value) > 1000000000:
                raise ValueError('invalid_dataset')
        key = (subject, group, value)
${duplicateRule}
        seen.add(key)
        if group not in groups:
            groups[group] = dict(group=group, uniqueRows=0, nonmissingRows=0, missingValueRows=0, sum=0.0, mean=None)
        for target in (result, groups[group]):
            target['uniqueRows'] += 1
            if value is None:
                target['missingValueRows'] += 1
            else:
                target['nonmissingRows'] += 1
                target['sum'] += value
    for target in [result, *groups.values()]:
        target['mean'] = target['sum'] / target['nonmissingRows'] if target['nonmissingRows'] else None
    result['groups'] = list(groups.values())
    return result
if __name__ == '__main__':${delay}
    if len(sys.argv) != 3:
        raise SystemExit('Usage: python analysis.py input.json|input.csv result.json')
    output = json.dumps(analyze(sys.argv[1]), ensure_ascii=False, indent=2, allow_nan=False)
    if len(output.encode('utf-8')) > 1048576:
        raise ValueError('output_limit_exceeded')
    with open(sys.argv[2], 'x', encoding='utf-8') as destination:
        destination.write(output + '\\n')
`;
}

function valueOf(record: ToolResultRecord | undefined): unknown {
  return record?.value;
}

function parseMessage(content: string): unknown {
  try {
    return JSON.parse(content) as unknown;
  } catch {
    return content;
  }
}

function toolRecords(messages: Record<string, unknown>[]): ToolResultRecord[] {
  const calls = new Map<string, { name: string; args: Record<string, unknown> }>();
  for (const message of messages) {
    if (message.role !== "assistant" || !Array.isArray(message.tool_calls)) continue;
    for (const raw of message.tool_calls) {
      if (!raw || typeof raw !== "object") continue;
      const call = raw as { id?: string; function?: { name?: string; arguments?: string } };
      if (!call.id || !call.function?.name) continue;
      let args: Record<string, unknown>;
      try {
        args = JSON.parse(call.function.arguments ?? "{}") as Record<string, unknown>;
      } catch {
        throw Error("synthetic_team_analysis_bad_tool_arguments");
      }
      calls.set(call.id, { name: call.function.name, args });
    }
  }
  return messages.flatMap((message) => {
    if (message.role !== "tool" || typeof message.tool_call_id !== "string") return [];
    const call = calls.get(message.tool_call_id);
    if (typeof message.content !== "string") throw Error("synthetic_team_analysis_tool_content_invalid");
    return call
      ? [{ callId: message.tool_call_id, name: call.name, args: call.args, value: parseMessage(message.content) }]
      : [];
  });
}

function teamProjection(messages: Record<string, unknown>[]): TeamProjection {
  for (const message of [...messages].reverse()) {
    if (message.role !== "user" || typeof message.content !== "string") continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(message.content) as unknown;
    } catch {
      continue;
    }
    if (!parsed || typeof parsed !== "object") continue;
    const candidate = parsed as Partial<TeamProjection>;
    if (candidate.execution && Array.isArray(candidate.tasks)) return candidate as TeamProjection;
    if (typeof candidate.goal === "string" && candidate.goal.startsWith("{")) {
      try {
        const nested = JSON.parse(candidate.goal) as Partial<TeamProjection>;
        if (nested.execution && Array.isArray(nested.tasks)) return nested as TeamProjection;
      } catch {
        // Continue looking for the appended trusted team projection.
      }
    }
  }
  throw Error("synthetic_team_analysis_context_missing");
}

function statsFrom(reads: ToolResultRecord[], planId: string) {
  const name = reads.find((item) => item.name === "read_analysis" && item.args.planId === planId &&
    (item.args.artifactName === "statistics.json" || item.args.artifactName === "result.json"))?.args.artifactName;
  if (typeof name !== "string") return undefined;
  const text = fullAnalysisText(reads, planId, name);
  if (text === undefined) return undefined;
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return undefined;
  }
}

function analysisPages(reads: ToolResultRecord[], planId: string, artifactName: string) {
  const seenOffsets = new Set<number>();
  return reads
    .filter((item) => item.name === "read_analysis" && item.args.planId === planId && item.args.artifactName === artifactName)
    .map((item) => ({ item, wrapper: valueOf(item) as AnalysisReadResult | undefined }))
    .filter((page): page is { item: ToolResultRecord; wrapper: AnalysisReadResult } => !!page.wrapper)
    .sort((left, right) => Number(left.item.args.offset) - Number(right.item.args.offset))
    .filter(({ item }) => {
      const offset = Number(item.args.offset);
      if (seenOffsets.has(offset)) return false;
      seenOffsets.add(offset);
      return true;
    });
}

function analysisReadComplete(reads: ToolResultRecord[], planId: string, artifactName: string) {
  let offset = 0;
  for (const { item, wrapper } of analysisPages(reads, planId, artifactName)) {
    if (Number(item.args.offset) !== offset) continue;
    if (wrapper.nextOffset === null) return true;
    if (wrapper.nextOffset !== offset + wrapper.text.length) return false;
    offset = wrapper.nextOffset;
  }
  return false;
}

function nextAnalysisOffset(reads: ToolResultRecord[], planId: string, artifactName: string) {
  let offset = 0;
  for (const { item, wrapper } of analysisPages(reads, planId, artifactName)) {
    if (Number(item.args.offset) !== offset) continue;
    if (wrapper.nextOffset === null) return undefined;
    if (wrapper.nextOffset !== offset + wrapper.text.length) return 0;
    offset = wrapper.nextOffset;
  }
  return offset;
}

function fullAnalysisText(reads: ToolResultRecord[], planId: string, artifactName: string) {
  if (!analysisReadComplete(reads, planId, artifactName)) return undefined;
  return analysisPages(reads, planId, artifactName).map((page) => page.wrapper.text).join("");
}

function assistantPlanId(reads: ToolResultRecord[]) {
  for (const result of reads) {
    if (result.name !== "propose_analysis") continue;
    const value = result.value as { planId?: string; planDigest?: string; plan?: { binding?: { taskId?: string; agentId?: string; goalRevision?: number } } };
    if (value.planId) return { planId: value.planId, planDigest: value.planDigest ?? "", plan: value.plan };
  }
  return undefined;
}

function receivedMessages(reads: ToolResultRecord[]) {
  return reads
    .filter((r) => r.name === "read_messages" && Array.isArray(r.value))
    .flatMap((r) => r.value as MessageView[]);
}

function sourceKey(reads: ToolResultRecord[]) {
  for (const result of reads) {
    if (result.name !== "read_source") continue;
    const parsed = valueOf(result) as ReadSourceResult | undefined;
    if (parsed?.sourceKey) return parsed.sourceKey;
  }
  return undefined;
}

function sourceKeys(material: AgentScope["materials"][number]) {
  return material.fragmentIds.map((fragmentId) => `${material.artifactId}:${material.revisionId}:${fragmentId}`);
}

function readArgs(material: AgentScope["materials"][number]) {
  const fragmentId = material.fragmentIds[0];
  if (!fragmentId) throw Error("synthetic_team_analysis_material_missing");
  return {
    artifactId: material.artifactId,
    revisionId: material.revisionId,
    fragmentId,
    offset: 0,
    limit: 6000,
  };
}

function analysisRefs(planId: string) {
  return [
    { planId, artifactName: "analysis.py" },
    { planId, artifactName: "execution-manifest.json" },
    { planId, artifactName: "statistics.json" },
  ];
}

function toolCall(
  calls: AgentResponse["calls"],
  name: string,
  args: Record<string, unknown>,
  sequence: number,
  actor: string,
) {
  calls.push({
    id: `team-analysis-${actor.replace(/[^a-z0-9]+/giu, "-")}-${name}-${sequence}-${calls.length}`,
    name,
    arguments: args as AgentResponse["calls"][number]["arguments"],
  });
}

/**
 * A deterministic local model service that advances only from observed Sestina
 * tool calls and outputs. It never invents the Python result or plays a fixed
 * sequence of conclusions.
 */
export function createSyntheticTeamAnalysisService(
  scope: AgentScope,
  options: SyntheticTeamAnalysisOptions,
): SyntheticTeamAnalysisService {
  const requests: string[] = [], events: SyntheticTeamAnalysisEvent[] = [];
  const seenResults = new Set<string>(), seenReads = new Set<string>(), emittedReviewFindings = new Set<string>();
  const ownerTaskId = options.ownerTaskId ?? "analyst";
  const reviewerTaskId = options.reviewerTaskId ?? "reviewer";
  const format = options.format ?? "json";
  const commonTools = scope.tools.filter((name) => name !== "assign_task");
  const ownerTools = [...new Set(commonTools)];
  const reviewerTools = [...new Set(commonTools.filter((name) => name !== "propose_analysis" && name !== "execute_analysis"))];
  const dataDictionary = {
    subject: "Synthetic observation identifier; duplicate key component.",
    group: "Synthetic group label; duplicate key component.",
    value: "Synthetic numeric observation; missing values stay in records but are excluded from means.",
  };
  const pythonCode = syntheticAnalysisCode(options.scenario, options.executionDelayMs ?? 0);

  return {
    ownerTaskId,
    reviewerTaskId,
    requests,
    events,
    respond(body: string): Promise<AgentResponse> {
      const request = JSON.parse(body) as { messages: Record<string, unknown>[] };
      if (!Array.isArray(request.messages)) throw Error("synthetic_team_analysis_messages_missing");
      requests.push(body);
      const projection = teamProjection(request.messages);
      const actor = projection.execution.agentId;
      const taskId = projection.execution.taskId;
      if (projection.execution.mode !== options.mode) throw Error("synthetic_team_analysis_mode_changed");
      events.push({ kind: "provider_request", agentId: actor, taskId });
      if (options.mode === "independent" &&
        projection.tasks.some((task) => task.agentId !== "coordinator" && task.round === 0) &&
        projection.tasks.some((task) => task.outputs.length > 0))
        throw Error("synthetic_independent_first_round_leaked_candidate");

      const all = toolRecords(request.messages);
      for (const item of all) {
        const resultKey = `${actor}:${item.callId}`;
        if (seenResults.has(resultKey)) continue;
        seenResults.add(resultKey);
        events.push({ kind: "tool_result", agentId: actor, taskId, toolName: item.name, callId: item.callId, value: item.value });
        if (item.name === "assign_task") {
          const args = item.args;
          events.push({ kind: "task_assigned", taskId: String(args.taskId), agentId: `worker:${String(args.taskId)}`, analysisOwner: args.analysisOwner === true,
            tools: Array.isArray(args.tools) ? args.tools.map(String) : [], dependsOn: Array.isArray(args.dependsOn) ? args.dependsOn.map(String) : [] });
        }
        if (item.name === "propose_analysis") {
          const value = item.value as { planId?: string; planDigest?: string; plan?: { binding?: { taskId?: string; agentId?: string; goalRevision?: number } } };
          if (value.planId) events.push({ kind: "plan_proposed", planId: value.planId, planDigest: value.planDigest ?? "",
            ownerTaskId: value.plan?.binding?.taskId ?? taskId, ownerAgentId: value.plan?.binding?.agentId ?? actor,
            directionRevision: value.plan?.binding?.goalRevision ?? 0 });
        }
        if (item.name === "read_analysis") {
          const value = item.value as AnalysisReadResult | undefined;
          if (value?.planId) {
            const key = `${actor}:${item.callId}`;
            if (!seenReads.has(key)) {
              seenReads.add(key);
              events.push({ kind: "analysis_read", callId: item.callId, agentId: actor, taskId, planId: value.planId, artifactName: value.artifact.name,
                offset: Number(item.args.offset), nextOffset: value.nextOffset,
                candidateId: value.artifact.candidateId ?? null, digest: value.artifact.digest, bytes: value.artifact.bytes, text: value.text });
            }
          }
        }
        if (item.name === "send_message") events.push({ kind: "message_sent", agentId: actor, recipientId: String(item.args.recipientId), body: String(item.args.body) });
        if (item.name === "submit_opinion" || item.name === "save_candidate") {
          const value = item.value as CandidateResult | undefined;
          if (value?.candidateId) {
            const refs = Array.isArray(item.args.analysisRefs) ? item.args.analysisRefs as { planId: string; artifactName: string }[] : [];
            events.push({ kind: "candidate_saved", agentId: actor, taskId, candidateId: value.candidateId, name: String(item.args.name), analysisRefs: refs, text: String(item.args.text) });
            if (actor === "coordinator") events.push({ kind: "summary", candidateId: value.candidateId, analysisRefs: refs, text: String(item.args.text) });
          }
        }
      }

      const count = (name: string) => all.filter((result) => result.name === name).length;
      const calls: AgentResponse["calls"] = [];
      const call = (name: string, args: Record<string, unknown> = {}) => {
        events.push({ kind: "tool_call", agentId: actor, taskId, toolName: name, arguments: structuredClone(args) });
        toolCall(calls, name, args, count(name), actor);
      };
      const queueMissingAnalysisReads = (planId: string, artifactNames: string[]) => {
        const missing = artifactNames.filter((artifactName) => !analysisReadComplete(all, planId, artifactName));
        for (const artifactName of missing) {
          call("read_analysis", {
            planId,
            artifactName,
            offset: nextAnalysisOffset(all, planId, artifactName) ?? 0,
            limit: 6000,
          });
        }
        return missing.length > 0;
      };
      const received = receivedMessages(all);
      const receivedIds = new Set(received.map((message) => message.id));
      const unread = (projection.pendingMessageIds ?? []).some((id) => !receivedIds.has(id));
      const material = scope.materials[0];
      if (!material) throw Error("synthetic_team_analysis_material_missing");
      const source = sourceKey(all);
      const readSource = all.some((result) => result.name === "read_source");
      const plan = assistantPlanId(all);
      const analysisReady = received.find((message) => message.body.includes("analysis-ready:") || message.body.includes("run-analysis:"));
      const analysisPlanFromMessage = analysisReady?.body.match(/(?:analysis-ready|run-analysis):\s*([A-Za-z0-9_-]+)/u)?.[1];

      if (actor === "coordinator") {
        if (!all.some((result) => result.name === "assign_task")) {
          call("assign_task", { taskId: ownerTaskId, purpose: "Read the synthetic input, submit an independent first opinion, then propose and execute the user-approved local analysis.", expectedOutput: "opinion", analysisOwner: true,
            dependsOn: [], materials: scope.materials, tools: ownerTools, requestLimit: Math.min(scope.budget.requests, 24), priority: 10 });
          call("assign_task", { taskId: reviewerTaskId, purpose: "Submit an independent first opinion, then inspect the owner's exact approved code, manifest, input and output; retain any method mismatch.", expectedOutput: "opinion",
            dependsOn: [ownerTaskId], materials: scope.materials, tools: reviewerTools, requestLimit: Math.min(scope.budget.requests, 24), priority: 5 });
        } else {
          const workers = projection.tasks.filter((task) => task.agentId !== "coordinator");
          // A completed first opinion remains complete after a directed message
          // wakes that task for another round. Task state alone would make the
          // coordinator mistake that resumed checker for an unfinished first round.
          const initialDone = workers.length === 2 && workers.every((task) => (task.round ?? 0) > 0);
          const directiveSent = all.some((result) => result.name === "send_message" && result.args.recipientId === `worker:${ownerTaskId}` && String(result.args.body).includes("run-analysis:"));
          if (unread) call("read_messages");
          else if (initialDone && !directiveSent) {
            call("send_message", { recipientId: `worker:${ownerTaskId}`, kind: "question", body: "Initial opinions are complete and remain separate. Please propose the analysis plan for user confirmation; do not execute until the exact plan is approved. run-analysis: pending", sources: source ? [source] : [], replyTo: null, disputeId: "analysis-plan" });
          } else if (!initialDone) call("yield_task", { waiting: "dependencies" });
          else {
            const readyMessage = received.find((message) => message.body.includes("analysis-ready:"));
            const readyPlanId = readyMessage?.body.match(/analysis-ready:\s*([A-Za-z0-9_-]+)/u)?.[1];
            const workerOutputs = workers.flatMap((task) => task.outputs.slice(-1));
            const readCandidates = all.filter((result) => result.name === "read_candidate").length;
            const summaryExists = all.some((result) => result.name === "submit_opinion" && result.args.name === "团队分析复核汇总.md");
            const candidateIds = workerOutputs.filter((id) => !all.some((result) => result.name === "read_candidate" && result.args.candidateId === id));
            // Every reader must establish its own complete read_analysis evidence
            // before a candidate containing analysisRefs can be opened. Results
            // observed by the owner or reviewer do not authorize the coordinator.
            const requiredNames = ["analysis.py", `input.${format}`, "execution-manifest.json", "statistics.json"];
            const reviewComplete = workers.length === 2 && workers.every((task) => (task.round ?? 0) > 1 && task.state === "completed");
            if (!readyPlanId) call("yield_task", { waiting: "dependencies" });
            else if (queueMissingAnalysisReads(readyPlanId, requiredNames)) {
              // These reads are independent within the same caller grant. Their
              // actual pages are all consumed on the next response; any later
              // page is scheduled only from the preceding result's nextOffset.
            } else if (!reviewComplete) call("yield_task", { waiting: "dependencies" });
            else if (candidateIds.length) call("read_candidate", { candidateId: candidateIds[0], offset: 0, limit: 12000 });
            else if (readCandidates < workerOutputs.length) {
              const remaining = workerOutputs.find((id) => !all.some((result) => result.name === "read_candidate" && result.args.candidateId === id));
              if (remaining) call("read_candidate", { candidateId: remaining, offset: 0, limit: 12000 });
              else call("yield_task", { waiting: "dependencies" });
            } else if (!summaryExists) {
              const result = statsFrom(all, readyPlanId) ?? {};
              const code = fullAnalysisText(all, readyPlanId, "analysis.py") ?? "";
              const methodMatches = code.includes("METHOD['duplicates'] != 'keep_all' and key in seen") && code.includes("subject_group_value_keep_first");
              const statsMatch = Number(result.inputRows) === 6 && Number(result.uniqueRows) === 5 && Number(result.duplicateRows) === 1 && Number(result.missingValueRows) === 1 && Number(result.sum) === 36 && Number(result.mean) === 9;
              const reviewerFinding = all
                .filter((item) => item.name === "read_candidate")
                .map((item) => (valueOf(item) as { text?: string } | undefined)?.text ?? "")
                .find((text) => text.includes("# 方法复核"));
              const issue = !methodMatches || !statsMatch || (reviewerFinding?.includes("Checker found a method mismatch") ?? false);
              const text = issue
                ? `# 团队分析复核候选\n\n真实受限 Python 作业成功退出，实际输出记录 ${String(result.inputRows)} 行、${String(result.uniqueRows)} 个保留行、${String(result.duplicateRows)} 个重复行未处理、总和 ${String(result.sum)}、均值 ${String(result.mean)}。核查者确认代码绕过了用户已批准的 subject/group/value 首条去重规则；数字只能说明代码对六行都参与了计算。负责人坚持报告实际执行值，核查者指出其不符合批准方法。此处保留分歧，不自动删行、不改方法、不重算。请用户在 Review 决定是否采纳或要求新计划。`
                : `# 团队分析复核候选\n\n真实受限 Python 作业输出 ${String(result.uniqueRows)} 个去重行，${String(result.duplicateRows)} 个重复行按已批准的保留首条规则跳过，${String(result.missingValueRows)} 个缺失值仍保留在记录并排除出均值；非缺失值总和 ${String(result.sum)}、均值 ${String(result.mean)}。检查者读取了同一计划代码、输入快照和执行清单，数值与方法一致。结果仍是描述性候选，不支持因果解释；正式采纳交由用户。`;
              const citationSources = sourceKeys(material);
              call("submit_opinion", { name: "团队分析复核汇总.md", text, rootHandle: scope.candidateRootHandle, sources: citationSources,
                verdict: issue ? "partially_supported" : "supported", publicReason: issue ? "The executed code contradicts the approved duplicate-handling rule; preserve actual output and checker objection for user Review." : "The observed output matches the approved descriptive processing rule; causal interpretation remains outside scope.", analysisRefs: analysisRefs(readyPlanId) });
            } else call("complete_task");
          }
        }
      } else if (actor === `worker:${ownerTaskId}`) {
        if (!readSource) call("read_source", readArgs(material));
        else if (!count("submit_opinion")) {
          call("submit_opinion", { name: "负责人首轮意见.md", text: `# 初始意见\n\n已读取绑定的合成输入 ${source ?? ""}。我将先提交独立意见；之后的统计解释以获用户批准的具体方案和实际作业输出为准。`, rootHandle: scope.candidateRootHandle, sources: source ? [source] : [], verdict: "insufficient", publicReason: "The initial opinion is source-bound and precedes analysis execution." });
        } else if (!analysisPlanFromMessage && !all.some((result) => result.name === "complete_task")) call("complete_task");
        else if (!analysisPlanFromMessage && unread) call("read_messages");
        else if (!analysisPlanFromMessage) call("yield_task", { waiting: "messages" });
        else if (unread) call("read_messages");
        else if (!plan) {
          call("propose_analysis", { artifactId: material.artifactId, revisionId: material.revisionId, format, method, dataDictionary, code: pythonCode, expectedArtifacts: ["statistics.json"] });
        } else if (!all.some((result) => result.name === "execute_analysis" && result.args.planId === plan.planId)) {
          call("execute_analysis", { planId: plan.planId });
        } else {
          const requiredNames = ["analysis.py", `input.${format}`, "execution-manifest.json", "statistics.json"];
          if (queueMissingAnalysisReads(plan.planId, requiredNames)) {
            // Read each authorized first page together, then continue each
            // artifact from the offset proved by its actual previous page.
          }
          else {
            const result = statsFrom(all, plan.planId) ?? {};
            const name = "负责人分析结果.md";
            const saved = all.some((item) => item.name === "submit_opinion" && item.args.name === name);
            const statisticsRead = valueOf(all.find((item) => item.name === "read_analysis" && item.args.artifactName === "statistics.json")) as AnalysisReadResult | undefined;
            const text = `# 负责人分析结果候选\n\n我报告受限 Python 实际输出：${String(result.uniqueRows)} 个保留行，${String(result.duplicateRows)} 个重复行，${String(result.missingValueRows)} 个缺失值，非缺失值总和 ${String(result.sum)}、均值 ${String(result.mean)}。这是运行事实，不证明处理符合批准方法。请核查者检查实际代码和执行清单，用户在 Review 决定是否采纳。\n\nPlan ${plan.planId}; observed output from ${statisticsRead?.jobAttemptId ?? "the persisted analysis attempt"}.`;
            if (!saved) call("submit_opinion", { name, text, rootHandle: scope.candidateRootHandle, sources: sourceKeys(material), verdict: "partially_supported", publicReason: "Reports only the observed execution output; method validity and interpretation remain subject to independent review.", analysisRefs: analysisRefs(plan.planId) });
            else {
              const sent = new Set(all.filter((item) => item.name === "send_message").map((item) => String(item.args.recipientId)));
              const body = `analysis-ready: ${plan.planId}\nThe owner completed the approved plan once. Read the actual analysis.py, input snapshot, execution-manifest.json and statistics.json. Do not rerun or repair. Owner observed ${String(result.uniqueRows)} retained rows, ${String(result.duplicateRows)} duplicates, sum ${String(result.sum)}, mean ${String(result.mean)}; report disagreement if code does not follow the approved method.`;
              const destinations = [`worker:${reviewerTaskId}`, "coordinator"].filter((id) => !sent.has(id));
              if (destinations.length) for (const recipientId of destinations) call("send_message", { recipientId, kind: "result", body, sources: source ? [source] : [], replyTo: null, disputeId: "analysis-review" });
              else call("complete_task");
            }
          }
        }
      } else if (actor === `worker:${reviewerTaskId}`) {
        if (!readSource) call("read_source", readArgs(material));
        else if (!count("submit_opinion")) {
          call("submit_opinion", { name: "核查者首轮意见.md", text: `# 独立首轮意见\n\n已读取获准的合成输入 ${source ?? ""}。在查看分析输出前，我不会预判统计值；方法和解释均待证据复核。`, rootHandle: scope.candidateRootHandle, sources: source ? [source] : [], verdict: "insufficient", publicReason: "This initial opinion precedes analysis result disclosure." });
        } else if (!analysisPlanFromMessage && !all.some((result) => result.name === "complete_task")) call("complete_task");
        else if (!analysisPlanFromMessage && unread) call("read_messages");
        else if (!analysisPlanFromMessage) call("yield_task", { waiting: "messages" });
        else if (unread) call("read_messages");
        else {
          const planId = analysisPlanFromMessage;
          const requiredNames = ["analysis.py", `input.${format}`, "execution-manifest.json", "statistics.json"];
          if (queueMissingAnalysisReads(planId, requiredNames)) {
            // Use this checker's own settled read records as the full proof.
          }
          else {
            const stats = statsFrom(all, planId) ?? {};
            const code = fullAnalysisText(all, planId, "analysis.py") ?? "";
            const methodMatches = code.includes("METHOD['duplicates'] != 'keep_all' and key in seen") && code.includes("subject_group_value_keep_first");
            const statsMatch = Number(stats.inputRows) === 6 && Number(stats.uniqueRows) === 5 && Number(stats.duplicateRows) === 1 && Number(stats.missingValueRows) === 1 && Number(stats.sum) === 36 && Number(stats.mean) === 9;
            const issue = !methodMatches || !statsMatch;
            const message = issue
              ? `Checker found a method mismatch. The approved plan says subject/group/value keep-first, but the actually read code ${methodMatches ? "contains that rule" : "bypasses the duplicate check"}; actual output is ${JSON.stringify(stats)}. The owner reports the execution result as observed; I do not replace the method, remove rows, or ask the tool to rerun. Preserve both positions for user Review.`
              : `Checker read the owner's actual analysis.py, bound ${format} input snapshot, execution manifest and output. The code applies keep-first duplicate handling, retains the missing row while excluding it from the mean, and the real output matches 5 unique / 1 duplicate / 1 missing / sum 36 / mean 9. This is a descriptive result only; no causal claim follows.`;
            const findingName = "核查者方法复核.md";
            const saved = all.some((item) => item.name === "submit_opinion" && item.args.name === findingName);
            if (!saved) call("submit_opinion", { name: findingName, text: `# 方法复核\n\n${message}`, rootHandle: scope.candidateRootHandle, sources: sourceKeys(material), verdict: issue ? "contradicted" : "supported", publicReason: issue ? "The actual executed code/output does not satisfy the user-approved duplicate handling; retain the discrepancy without repair or rerun." : "The actual code and output match the approved descriptive processing rule; no causal interpretation is supported.", analysisRefs: analysisRefs(planId) });
            else {
              const findingCandidate = events.findLast(
                (event): event is Extract<SyntheticTeamAnalysisEvent, { kind: "candidate_saved" }> =>
                  event.kind === "candidate_saved" && event.agentId === actor && event.name === findingName,
              );
              if (findingCandidate && !emittedReviewFindings.has(findingCandidate.candidateId)) {
                emittedReviewFindings.add(findingCandidate.candidateId);
                events.push({ kind: "review_finding", scenario: options.scenario, methodMatches, statsMatch, actualStats: stats, issueCandidateId: findingCandidate.candidateId });
              }
              const sent = all.some((item) => item.name === "send_message" && item.args.recipientId === "coordinator");
              if (!sent) call("send_message", { recipientId: "coordinator", kind: issue ? "critique" : "result", body: `analysis-ready: ${planId}\n${message}`, sources: source ? [source] : [], replyTo: null, disputeId: issue ? "method-mismatch" : "analysis-review" });
              else call("complete_task");
            }
          }
        }
      } else {
        throw Error(`synthetic_team_analysis_unexpected_agent:${actor}`);
      }

      return Promise.resolve({
        text: calls.length ? "Continue from the actual shared tool result and preserve user authority." : "The pending Review remains a user decision.",
        calls,
        finish: calls.length ? "toolUse" : "stop",
        tokens: 24,
      });
    },
  };
}
