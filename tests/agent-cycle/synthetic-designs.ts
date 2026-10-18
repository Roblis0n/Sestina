import { strict as assert } from "node:assert";

interface ProtocolBody { messages: { role: string; content: string }[] }
interface Source { artifactId: string; revisionId: string; fragmentIds: string[] }
interface ReadPage { sourceKey: string; text: string; offset: number; nextOffset: number | null }
interface Task {
  workflow: { kind: string; revision: number; config: Record<string, unknown> };
  materials: Source[];
  candidateRootHandle: string;
}
function record(text: string): Record<string, unknown> | null {
  try { const value: unknown = JSON.parse(text); return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null; }
  catch { return null; }
}

/** The local peer derives quotations from actual approved read_source replies. */
export function designProtocolReply(body: ProtocolBody) {
  const raw = body.messages.filter(message => message.role === "user")
    .map(message => record(message.content)).find(value => value?.workflow && value.materials && value.candidateRootHandle);
  if (!raw) throw Error("synthetic_design_task_missing");
  const task = raw as unknown as Task, workflow = task.workflow;
  assert.ok(["design_draft", "screening"].includes(workflow.kind));
  const tools = body.messages.filter(message => message.role === "tool").map(message => record(message.content)).filter(value => value !== null);
  if (tools.some(value => value.candidateId)) return null;
  const reads = tools.filter(value => typeof value.sourceKey === "string" && typeof value.text === "string") as unknown as ReadPage[];
  const keys = task.materials.flatMap(source => source.fragmentIds.map(fragmentId => ({ ...source, fragmentId, sourceKey: `${source.artifactId}:${source.revisionId}:${fragmentId}` })));
  for (const source of keys) {
    const pages = reads.filter(read => read.sourceKey === source.sourceKey).sort((a, b) => a.offset - b.offset);
    let offset = 0, done = false;
    for (const page of pages) {
      if (page.offset !== offset) break;
      if (page.nextOffset === null) { done = true; break; }
      offset = page.nextOffset;
    }
    if (!done) return { id: `design-read-${reads.length}`, name: "read_source", arguments: { artifactId: source.artifactId, revisionId: source.revisionId, fragmentId: source.fragmentId, offset, limit: 6000 } };
  }
  const citations = keys.map(source => {
    const page = reads.find(read => read.sourceKey === source.sourceKey && read.offset === 0);
    assert.ok(page, "synthetic_design_source_not_read");
    const quote = page.text.trim().slice(0, 512), start = page.offset + page.text.indexOf(quote);
    if (!quote) return null;
    return { sourceKey: source.sourceKey, start, end: start + quote.length, quote };
  }).filter(citation => citation !== null);
  const result = workflow.kind === "design_draft" ? {
    schemaVersion: "1.0.0", kind: "design_draft", workflowRevision: workflow.revision,
    candidate: {
      researchQuestion: String(workflow.config.question), researchObject: "合成政策论述及其解释边界", analysisUnit: "所选确切材料版本中的一个论证片段",
      proposedClaim: "明确材料报告的观察与作者解释，并检验适用边界；不提出因果已被证明的主张。",
      evidenceTests: { supports: ["片段中可定位的观察陈述"], contradicts: ["与主张矛盾的原文及反例"], limits: ["材料选择范围与背景未知"] },
      materials: { needed: ["可定位的文本材料", "第二年观测数据"], available: citations.length ? ["用户选择并经工具实际读取的文本"] : [], missing: ["第二年观测数据"] },
      method: { name: "理论与解释性对照", rationale: "区分命题、论据、反例和解释边界", conditions: ["仅依据已选择原文"] },
      steps: [
        { id: "screen-text", purpose: "筛选所选文本的适用论据和反例", inputs: ["可定位的文本材料"], preconditions: ["作者确认筛选规则"], outputs: ["供用户审查的筛选候选"], workflowKind: "screening", sourceKeys: citations.map(citation => citation.sourceKey), briefFieldKeys: ["projectQuestion", "currentTask"], requiredInputs: ["可定位的文本材料"], missingInputs: citations.length ? [] : ["可定位的文本材料"], userDecisionsRequired: [], workflowConfig: { rules: { revision: 1, object: "合成政策论述", time: "所选材料已知时段，其他未知", region: "所选材料已知语境，其他未知", materialTypes: "文本论证", include: "包含可定位论据与反例", exclude: "缺少相关论述的片段", confirmed: false }, previousRunId: null } },
        { id: "follow-up", purpose: "第二年数据描述分析", inputs: ["第二年观测数据"], preconditions: ["取得第二年数据并批准分析"], outputs: ["真实分析结果"], workflowKind: "analysis", sourceKeys: [], briefFieldKeys: ["projectQuestion", "currentTask"], requiredInputs: ["第二年观测数据"], missingInputs: ["第二年观测数据"], userDecisionsRequired: [], workflowConfig: null },
      ],
      expectedProducts: ["证据边界清楚的解释性设计", "筛选候选"], alternatives: ["若反例不足，保留暂定解释，不增加伪造路径"],
      risks: ["所选材料不代表完整文献覆盖"], unknowns: ["第二年数据是否可得未知"], nonGoals: ["不作总体因果估计", "不声称全球首创"],
      bases: [
        ...(citations.length ? [{ kind: "source_fact", statement: "所选片段包含本次设计依据；科学支持仍需作者判断。", citations }] : []),
        { kind: "user_setting", statement: String(workflow.config.goal), citations: [] },
        { kind: "model_suggestion", statement: "先筛选现有材料，再决定是否补充数据。", citations: [] },
        { kind: "testable_hypothesis", statement: "反例可能限制当前解释。", citations: [] },
      ],
    },
  } : {
    schemaVersion: "1.0.0", kind: "screening", workflowRevision: workflow.revision,
    rulesRevision: (workflow.config.rules as { revision: number }).revision,
    rows: task.materials.map(material => ({ id: material.artifactId, status: "needs_human", reason: "已实际读取片段；适用性由用户判断。", citations: citations.filter(citation => citation.sourceKey.startsWith(`${material.artifactId}:`)), unverified: ["合成工程验收不证明科研语义质量"], inference: "not_applicable" })),
  };
  return { id: `${workflow.kind}-saved`, name: "save_candidate", arguments: { name: workflow.kind === "design_draft" ? "research-design.json" : "screening-result.json", text: JSON.stringify(result), rootHandle: task.candidateRootHandle, sources: citations.map(citation => citation.sourceKey) } };
}
