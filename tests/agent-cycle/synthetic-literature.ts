/** Synthetic protocol peer: every quotation is derived from an actual tool reply. */
export interface LiteratureProtocolBody {
  messages: {
    role: string;
    content: string;
    tool_call_id?: string;
    tool_calls?: {
      id: string;
      function: { name: string; arguments: string };
    }[];
  }[];
}
export function literatureProtocolReply(body: LiteratureProtocolBody) {
  const task = body.messages
    .filter((m) => m.role === "user")
    .map((m) => {
      try {
        return JSON.parse(m.content) as Record<string, unknown>;
      } catch {
        return {};
      }
    })
    .find((m) => m.workflow && m.materials);
  if (!task) throw Error("synthetic_workflow_missing");
  const workflow = task.workflow as {
    kind: string;
    revision: number;
    config: Record<string, unknown>;
  };
  const tools = body.messages
    .filter((m) => m.role === "tool")
    .map((m) => JSON.parse(m.content) as Record<string, unknown>);
  if (tools.some((t) => t.candidateId)) return null;
  const reads = tools.filter(
    (t) => typeof t.sourceKey === "string" && typeof t.text === "string",
  ) as {
    sourceKey: string;
    text: string;
    offset: number;
    nextOffset: number | null;
  }[];
  const materials = task.materials as {
    artifactId: string;
    revisionId: string;
    fragmentIds: string[];
  }[];
  const mappings =
    workflow.kind === "claim_check"
      ? (workflow.config.mappings as {
          sourceKey: string;
          sourceKeys: string[];
        }[])
      : [];
  const neededKeys = new Set(
    mappings.flatMap((m) => [m.sourceKey, ...m.sourceKeys]),
  );
  const needed = materials
    .flatMap((m, i) =>
      m.fragmentIds
        .filter(
          (_, j) => workflow.kind !== "evidence_matrix" || (i < 3 && j === 0),
        )
        .map((fragmentId) => ({
          ...m,
          fragmentId,
          key: `${m.artifactId}:${m.revisionId}:${fragmentId}`,
        })),
    )
    .filter((m) => workflow.kind !== "claim_check" || neededKeys.has(m.key));
  const next = needed.find((m) => !reads.some((r) => r.sourceKey === m.key));
  if (next)
    return {
      id: `read-${reads.length}`,
      name: "read_source",
      arguments: {
        artifactId: next.artifactId,
        revisionId: next.revisionId,
        fragmentId: next.fragmentId,
        offset: 0,
        limit: 6000,
      },
    };
  const quote = (key: string) => {
    const read = reads.find((r) => r.sourceKey === key);
    if (!read) throw Error("synthetic_quote_not_read");
    const text = read.text.trim();
    const start = read.offset + read.text.indexOf(text);
    return { sourceKey: key, start, end: start + text.length, quote: text };
  };
  let result: Record<string, unknown>;
  if (workflow.kind === "evidence_matrix") {
    const rows = needed.map((m, i) => ({
      id: `e${i}`,
      materialId: m.artifactId,
      concept: i === 2 ? "分歧与适用条件" : "改善的观察",
      context: i === 1 ? "未知：仅提供摘要" : "材料限定的合成语境",
      method:
        i === 1
          ? "未知：摘要未提供方法细节"
          : "访谈或概念论证，不适用实验效应量",
      finding: i === 2 ? "另一语境存在不同观察" : "材料报告改善的描述",
      limitations:
        i === 1 ? "仅摘要，方法和全文未提供" : "有限语境，不能据此推断因果",
      citations: [quote(m.key)],
      unverified: ["研究解释与科学有效性未经验证"],
    }));
    if (!rows[0]) throw Error("synthetic_sources_missing");
    rows.push({
      ...rows[0],
      id: "e3",
      concept: "第二条概念证据",
      finding: "同一材料还可关联另一个概念",
    });
    result = {
      schemaVersion: "1.0.0",
      kind: workflow.kind,
      workflowRevision: workflow.revision,
      rows,
    };
  } else if (workflow.kind === "literature_draft") {
    const entries = workflow.config.entries as {
      id: string;
      citations: {
        sourceKey: string;
        start: number;
        end: number;
        quote: string;
      }[];
    }[];
    const citations = entries.flatMap((e) =>
      e.citations.map((c) => {
        const read = reads.find((r) => r.sourceKey === c.sourceKey);
        if (
          read?.text.slice(c.start - read.offset, c.end - read.offset) !==
          c.quote
        )
          throw Error("synthetic_matrix_quote_mismatch");
        return {
          sourceKey: c.sourceKey,
          start: c.start,
          end: c.end,
          quote: c.quote,
        };
      }),
    );
    result = {
      schemaVersion: "1.0.0",
      kind: workflow.kind,
      workflowRevision: workflow.revision,
      blocks: [
        {
          id: "b1",
          text: "所选材料呈现改善观察及不同语境下的分歧。",
          basis: "synthesis",
          entryIds: entries.map((e) => e.id),
          citations,
          limitations: ["只综合所选条目；摘要和部分读取限制仍然存在"],
        },
        {
          id: "b2",
          text: "仅摘要材料缺少方法细节，现有材料不足以建立因果解释。",
          basis: "gap",
          entryIds: [],
          citations: [],
          limitations: ["未完成系统检索；不是科学质量验证"],
        },
      ],
    };
  } else if (workflow.kind === "claim_check") {
    const mappings = workflow.config.mappings as {
      id: string;
      mappingStatus: string;
      sourceKeys: string[];
    }[];
    result = {
      schemaVersion: "1.0.0",
      kind: "claim_check",
      workflowRevision: workflow.revision,
      rulesRevision: null,
      rows: mappings.map((m) => ({
        id: m.id,
        status:
          m.mappingStatus === "uncertain"
            ? "mapping_uncertain"
            : m.mappingStatus === "unavailable"
              ? "source_unavailable"
              : "insufficient_evidence",
        reason: "保留来源范围与研究解释限制，不将引用完整性当作科学支持。",
        citations: m.sourceKeys.map(quote),
        unverified: ["仍需研究者核查"],
        inference: "not_applicable",
      })),
    };
  } else throw Error("synthetic_workflow_not_supported");
  return {
    id: `${workflow.kind}-result`,
    name: "save_candidate",
    arguments: {
      name: `${workflow.kind}-result.json`,
      text: JSON.stringify(result),
      rootHandle: task.candidateRootHandle,
      sources: reads.map((r) => r.sourceKey),
    },
  };
}
