import { strict as assert } from "node:assert";

interface ProtocolMessage { role: string; content: string }
interface ProtocolBody { messages: ProtocolMessage[] }
type RecordValue = Record<string, unknown>;

function object(value: unknown): RecordValue | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as RecordValue
    : null;
}
function parse(text: string): RecordValue | null {
  try { return object(JSON.parse(text)); } catch { return null; }
}
function stringValue(value: unknown, fallback = "") {
  return typeof value === "string" ? value : fallback;
}
function key(ref: RecordValue) {
  return `${String(ref.artifactId)}:${String(ref.revisionId)}:${String(ref.fragmentId)}`;
}
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  const row = object(value);
  if (row) return `{${Object.keys(row).sort().map(k => `${JSON.stringify(k)}:${stable(row[k])}`).join(",")}}`;
  return JSON.stringify(value);
}
interface ReadPage { sourceKey?: string; sourceId?: string; offset?: number; nextOffset?: number | null; text?: string; identity?: unknown }
interface WorkflowTask { workflow: { kind: string; revision: number; config: RecordValue }; materials: RecordValue[]; candidateRootHandle: string }

function taskFrom(body: ProtocolBody): WorkflowTask | undefined {
  return body.messages.filter(message => message.role === "user").map(message => parse(message.content))
    .find((value): value is RecordValue & WorkflowTask => Boolean(value?.workflow && Array.isArray(value.materials) && value.candidateRootHandle));
}
function toolReads(body: ProtocolBody) {
  return body.messages.filter(message => message.role === "tool").map(message => parse(message.content)).filter((value): value is RecordValue => Boolean(value));
}
function contiguousPages(pages: ReadPage[], identity?: unknown) {
  const ordered = [...pages].sort((left, right) => (left.offset ?? 0) - (right.offset ?? 0));
  let offset = 0, text = "", complete = false;
  for (const page of ordered) {
    if (page.offset !== offset || typeof page.text !== "string") break;
    if (identity !== undefined) assert.deepEqual(page.identity, identity);
    text += page.text;
    if (page.nextOffset === null) { complete = true; break; }
    if (page.nextOffset === undefined || !Number.isSafeInteger(page.nextOffset) || page.nextOffset <= offset) break;
    offset = page.nextOffset;
  }
  return { text, complete, offset };
}
function scopedSourceKeys(task: WorkflowTask) {
  const config = task.workflow.config;
  const result = new Set<string>();
  if (Array.isArray(config.comments)) for (const raw of config.comments) {
    const comment = object(raw); if (comment && typeof comment.sourceKey === "string") result.add(comment.sourceKey);
  }
  for (const field of ["evidenceRefs", "materialRefs"]) if (Array.isArray(config[field])) for (const raw of config[field] as unknown[]) {
    const ref = object(raw); if (ref) result.add(key(ref));
  }
  if (Array.isArray(config.items)) for (const raw of config.items as unknown[]) {
    const item = object(raw); if (!item) continue;
    const comment = object(item.comment), sourceRef = object(comment?.sourceRef);
    if (sourceRef) result.add(key(sourceRef));
  }
  if (task.workflow.kind === "opinion_decompose") {
    const manuscript = object(config.manuscript);
    for (const material of task.materials) if (material.artifactId === manuscript?.artifactId && material.revisionId === manuscript?.revisionId && Array.isArray(material.fragmentIds))
      for (const fragmentId of material.fragmentIds as string[]) result.add(`${String(material.artifactId)}:${String(material.revisionId)}:${fragmentId}`);
  }
  return [...result];
}
function nextSourceRead(task: WorkflowTask, body: ProtocolBody, reads: RecordValue[]) {
  const pages = reads.filter(read => typeof read.sourceKey === "string" && typeof read.text === "string") as ReadPage[];
  for (const sourceKey of scopedSourceKeys(task)) {
    const relevant = pages.filter(page => page.sourceKey === sourceKey), result = contiguousPages(relevant);
    if (result.complete) continue;
    const [artifactId, revisionId, fragmentId] = sourceKey.split(":");
    if (!artifactId || !revisionId || !fragmentId) throw Error("synthetic_opinion_source_key_invalid");
    return { id: `opinion-source-${pages.length}`, name: "read_source", arguments: { artifactId, revisionId, fragmentId, offset: result.offset, limit: 6000 } };
  }
  return null;
}
function nextResultRead(task: WorkflowTask, reads: RecordValue[]) {
  const selected = Array.isArray(task.workflow.config.selectedResults) ? task.workflow.config.selectedResults.map(object).filter((row): row is RecordValue => Boolean(row)) : [];
  const pages = reads.filter(read => typeof read.sourceId === "string" && typeof read.text === "string") as ReadPage[];
  for (const source of selected) {
    const sourceId = String(source.sourceId), relevant = pages.filter(page => page.sourceId === sourceId), result = contiguousPages(relevant, source.ref);
    if (result.complete) continue;
    return { id: `opinion-result-${sourceId.slice(0, 12)}-${result.offset}`, name: "read_result", arguments: { sourceId, offset: result.offset, limit: 6000 } };
  }
  return null;
}
function readSources(task: WorkflowTask, reads: RecordValue[]) {
  const map = new Map<string, string>();
  for (const sourceKey of scopedSourceKeys(task)) {
    const result = contiguousPages(reads.filter(read => read.sourceKey === sourceKey && typeof read.text === "string"));
    if (!result.complete) throw Error("synthetic_opinion_source_incomplete");
    map.set(sourceKey, result.text);
  }
  return map;
}
function splitRequirements(comment: string) {
  const separator = comment.indexOf("，");
  if (separator < 0) return [{ start: 0, end: comment.length, quote: comment }];
  const output = [
    { start: 0, end: separator + 1, quote: comment.slice(0, separator + 1) },
    { start: separator + 1, end: comment.length, quote: comment.slice(separator + 1) },
  ];
  return output.filter(item => item.quote.trim());
}
function makeDecomposition(task: WorkflowTask, sourceTexts: Map<string, string>) {
  const config = task.workflow.config, comments: RecordValue[] = (Array.isArray(config.comments) ? config.comments : []).map(raw => {
    const comment = object(raw);
    if (!comment) throw Error("synthetic_opinion_comment_invalid");
    const start = Number(comment.start), end = Number(comment.end), text = String(comment.text);
    assert.ok(Number.isSafeInteger(start) && Number.isSafeInteger(end) && end > start && end - start === text.length, "synthetic_opinion_comment_span_invalid");
    if (comment.docxOrigin !== undefined) {
      const origin = object(comment.docxOrigin);
      assert.ok(origin && comment.sourceKey === undefined, "synthetic_opinion_docx_source_key_fabricated");
      assert.equal(origin.kind, "docx_comment");
      assert.ok(typeof origin.snapshotCandidateId === "string" && typeof origin.snapshotId === "string" && typeof origin.commentId === "string", "synthetic_opinion_docx_identity_missing");
      assert.ok(typeof origin.fileDigest === "string" && typeof origin.parserVersion === "string" && typeof origin.externalQuote === "string", "synthetic_opinion_docx_provenance_missing");
      assert.equal(start, 0);
      assert.equal(end, text.length);
    } else {
      assert.ok(typeof comment.sourceKey === "string", "synthetic_opinion_comment_source_missing");
      const fragment = sourceTexts.get(comment.sourceKey);
      assert.ok(fragment, "synthetic_opinion_comment_source_not_read");
      assert.equal(fragment.slice(start, end), text, "synthetic_opinion_comment_read_mismatch");
    }
    return { ...comment, text };
  });
  const manuscript = object(config.manuscript), manuscriptMaterial = task.materials.find(material => material.artifactId === manuscript?.artifactId && material.revisionId === manuscript?.revisionId);
  const manuscriptText = manuscriptMaterial && Array.isArray(manuscriptMaterial.fragmentIds)
    ? (manuscriptMaterial.fragmentIds as string[]).map(fragmentId => sourceTexts.get(`${String(manuscriptMaterial.artifactId)}:${String(manuscriptMaterial.revisionId)}:${fragmentId}`) ?? "").join("\n")
    : "";
  const items: RecordValue[] = [], unprocessed: RecordValue[] = [];
  const locate = (quote: string, sourceKey: string) => {
    const first = manuscriptText.indexOf(quote);
    if (!quote || first < 0) return { sourceKey, quote };
    if (manuscriptText.includes(quote, first + 1)) return { sourceKey, quote };
    return { sourceKey, quote };
  };
  for (const comment of comments) {
    const text = String(comment.text),
      sourceKey = typeof comment.sourceKey === "string" ? comment.sourceKey : (manuscriptMaterial && Array.isArray(manuscriptMaterial.fragmentIds) && manuscriptMaterial.fragmentIds.length
        ? `${String(manuscriptMaterial.artifactId)}:${String(manuscriptMaterial.revisionId)}:${String(manuscriptMaterial.fragmentIds[0])}`
        : ""),
      clauses = splitRequirements(text);
    for (const clause of clauses) {
      const commentSlice = clause.quote,
        isClarification = /澄清|措辞|表达/.test(commentSlice),
        isEvidence = /补充|已有描述统计|样本处理/.test(commentSlice),
        isReanalysis = /分析|随访|数据/.test(commentSlice),
        category = isClarification ? "clarification" : isEvidence ? "evidence" : isReanalysis ? "reanalyze" : /保留|删除/.test(commentSlice) ? "method_scope" : "unclear";
      const targetQuote = commentSlice.includes('本研究说明了观察结果') ? "本研究说明了观察结果" : commentSlice.includes('对照结果段落') ? "对照结果段落保留现有证据边界。" : commentSlice.includes('需要进一步说明') ? "需要进一步说明。" : "";
      const targetKey = manuscriptMaterial && Array.isArray(manuscriptMaterial.fragmentIds) && manuscriptMaterial.fragmentIds.length
        ? `${String(manuscriptMaterial.artifactId)}:${String(manuscriptMaterial.revisionId)}:${String(manuscriptMaterial.fragmentIds[0])}`
        : sourceKey;
      const target = locate(targetQuote, targetKey);
      items.push({
        id: `opinion_item_${String(comment.id)}_${clause.start}`,
        commentId: String(comment.id), start: clause.start, end: clause.end, quote: clause.quote,
        summary: clause.quote,
        category,
        target,
        suggestedDisposition: category === "reanalyze" ? "defer" : "pending",
        rationale: /保留|删除/.test(commentSlice) ? "该意见可能与另一条意见冲突，应由作者并列处置。" : category === "unclear" ? "目标文字在稿件中出现多处，定位需要作者确认。" : "这是供作者编辑和确认的处理建议。",
      });
    }
  }
  if (comments.length !== (config.comments as unknown[]).length) unprocessed.push(...[]);
  return { revision: 1, items, unprocessed };
}
function makeReply(task: WorkflowTask, reads: RecordValue[], sourceTexts: Map<string, string>) {
  const config = task.workflow.config,
    selected = Array.isArray(config.selectedResults) ? config.selectedResults.map(object).filter((row): row is RecordValue => Boolean(row)) : [],
    resultReads = selected.map(source => {
      const sourceId = String(source.sourceId), content = contiguousPages(reads.filter(read => read.sourceId === sourceId && typeof read.text === "string"), source.ref);
      assert.ok(content.complete, `synthetic_result_not_fully_read:${sourceId}`);
      const projection = JSON.parse(content.text) as RecordValue;
      assert.ok(projection.status === "completed" || projection.status === "partial", "synthetic_opinion_result_status_invalid");
      assert.deepEqual(projection.ref, source.ref);
      return { source, projection };
    });
  const items = Array.isArray(config.items) ? config.items.map(object).filter((row): row is RecordValue => Boolean(row)) : [];
  const scope = (config.scope as unknown[]).map(String), byId = new Map(items.map(item => [String(item.id ?? item.itemId), item]));
  const responses = scope.map((itemId, index) => {
    const item = byId.get(itemId), comment = object(item?.comment), commentText = stringValue(item?.commentText, stringValue(comment?.text, stringValue(item?.originalComment))),
      disposition = object(item?.disposition), kind = stringValue(disposition?.kind, stringValue(item?.dispositionKind, "pending")), reason = stringValue(disposition?.reason, stringValue(item?.authorReason));
    const change = Array.isArray(item?.changes) ? (item.changes as unknown[]).map(object).find(value => value?.newRevisionId && value.receiptId) : undefined;
    const matchedResult = resultReads.find(({ source }) => Array.isArray(item?.resultRefs) && (item.resultRefs as unknown[]).some(ref => stable(ref) === stable(source.ref)));
    const output: RecordValue = { id: `opinion_response_${itemId}`, itemIds: [itemId], text: "", claimBindings: [], unverifiedClaims: [] };
    const pieces: string[] = [];
    if (commentText.includes('保留') || commentText.includes('删除')) {
      const conflicting = items.filter(candidate => /保留|删除/.test(stringValue(candidate.commentText, stringValue(object(candidate.comment)?.text, stringValue(candidate.originalComment)))));
      if (conflicting.length > 1) {
        pieces.push("Two opinions make conflicting requests about the comparison paragraph. Both are preserved in the matrix, and this reply does not choose one on the author's behalf.");
        (output.unverifiedClaims as string[]).push("The conflict requires the author's explicit decision.");
      }
    }
    if (kind === "disagree" || kind === "explain") {
      pieces.push(kind === "disagree" ? `The author does not adopt this requested change${reason ? `: ${reason}` : "; no additional reason was recorded"}.` : `The author chose to explain without changing the manuscript${reason ? `: ${reason}` : "; no additional reason was recorded"}.`);
    } else if (kind === "defer" || kind === "clarify" || kind === "pending" || kind === "partial") {
      pieces.push(reason ? `This item remains ${kind}; the author's recorded reason is: ${reason}` : `This item remains ${kind}. No completed change is claimed.`);
    }
    if (change) {
      const sentence = `A manuscript revision was adopted at ${String(change.artifactId)}@${String(change.newRevisionId)} with a committed receipt.`;
      const start = pieces.join(" ").length + (pieces.length ? 1 : 0); pieces.push(sentence);
      (output.claimBindings as RecordValue[]).push({ id: `bind-revision-${itemId}`, kind: "revision", referenceId: String(change.id ?? change.receiptId), start, end: start + sentence.length, text: sentence });
    }
    if (matchedResult) {
      const sourceId = String(matchedResult.source.sourceId), projection = matchedResult.projection,
        sentence = projection.status === "completed"
          ? "The selected historical analysis is recorded as completed and its verified result projection was read. This does not mean that a manuscript revision was adopted."
          : "The selected historical analysis is partial; this response does not describe it as complete.";
      const start = pieces.join(" ").length + (pieces.length ? 1 : 0); pieces.push(sentence);
      (output.claimBindings as RecordValue[]).push({ id: `bind-result-${itemId}`, kind: "result", referenceId: sourceId, start, end: start + sentence.length, text: sentence });
    }
    if (/第二年|随访|没有.*数据/.test(commentText) && !matchedResult) {
      pieces.push("The requested follow-up analysis has not been run because no second-year dataset is linked to this workflow. The item remains incomplete.");
      (output.unverifiedClaims as string[]).push("No second-year dataset is available in the selected materials.");
    }
    if (item?.target && object(item.target)?.status !== "confirmed") {
      pieces.push("The manuscript location is ambiguous and remains to be confirmed by the author.");
      (output.unverifiedClaims as string[]).push("The exact manuscript location has not been confirmed.");
    }
    if (commentText.includes("需要进一步说明")) {
      const occurrences = [...sourceTexts.values()].join("\n").split("需要进一步说明").length - 1;
      if (occurrences > 1) {
        pieces.push("This comment matches more than one manuscript passage; the exact target remains unconfirmed.");
        (output.unverifiedClaims as string[]).push("The duplicate target passage has not been disambiguated.");
      }
    }
    if (!pieces.length) {
      pieces.push("This response remains a draft. The selected record does not establish a completed revision or analysis for this item.");
      (output.unverifiedClaims as string[]).push("No completion evidence is bound to this response.");
    }
    output.text = pieces.join(" ");
    if (index > 0 && output.claimBindings === undefined) throw Error("synthetic_opinion_binding_missing");
    return output;
  });
  return { revision: 1, responses };
}

/** Build synthetic Pi output only after inspecting the exact tools Pi actually read. */
export function opinionProtocolReply(body: ProtocolBody) {
  const task = taskFrom(body);
  if (!task || !["opinion_decompose", "opinion_reply"].includes(task.workflow.kind)) return null;
  const reads = toolReads(body);
  if (reads.some(value => typeof value.candidateId === "string")) return null;
  const sourceRead = nextSourceRead(task, body, reads);
  if (sourceRead) return sourceRead;
  const resultRead = task.workflow.kind === "opinion_reply" ? nextResultRead(task, reads) : null;
  if (resultRead) return resultRead;
  const sources = readSources(task, reads), output = task.workflow.kind === "opinion_decompose"
    ? makeDecomposition(task, sources)
    : makeReply(task, reads, sources);
  return {
    id: `${task.workflow.kind}-save-structured-candidate`,
    name: "save_candidate",
    arguments: {
      name: task.workflow.kind === "opinion_decompose" ? "opinion-decomposition.json" : "opinion-reply.json",
      text: JSON.stringify(output),
      rootHandle: task.candidateRootHandle,
      sources: [...sources.keys()],
    },
  };
}
