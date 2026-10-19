import { strict as assert } from "node:assert";

interface ProtocolBody {
  messages: { role: string; content: string; tool_call_id?: string }[];
}
interface SourceRef {
  artifactId: string;
  revisionId: string;
  fragmentId: string;
}
interface ResultRef {
  sourceId: string;
  ref: unknown;
}
interface ManuscriptTask {
  workflow: {
    kind: string;
    revision: number;
    config: {
      manuscriptId: string;
      draftId: string;
      draftDigest: string;
      editKind: string;
      blockIds: string[];
      blocks: { id: string; text: string; editKind?: string }[];
      selectedSources: SourceRef[];
      selectedResults: ResultRef[];
    };
  };
  candidateRootHandle: string;
}
interface ToolOutput {
  candidateId?: string;
  sourceKey?: string;
  sourceRef?: unknown;
  sourceId?: string;
  identity?: unknown;
  offset?: number;
  text?: string;
  nextOffset?: number | null;
  totalCharacters?: number;
}
interface ProtocolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

function parseJson(content: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(content);
    return value && typeof value === "object" && !Array.isArray(value)
      ? value as Record<string, unknown>
      : null;
  } catch {
    return null;
  }
}
function toolMessages(body: ProtocolBody) {
  return body.messages
    .filter((message) => message.role === "tool")
    .map((message) => parseJson(message.content))
    .filter((message): message is Record<string, unknown> => Boolean(message));
}
function nextSourceRead(source: SourceRef, output: ToolOutput[]): ProtocolCall | null {
  const key = `${source.artifactId}:${source.revisionId}:${source.fragmentId}`,
    pages = output.filter((page) => page.sourceKey === key).sort((a, b) => (a.offset ?? 0) - (b.offset ?? 0));
  let offset = 0;
  for (const page of pages) {
    assert.deepEqual(page.sourceRef, source);
    assert.equal(page.offset, offset);
    assert.equal(typeof page.text, "string");
    offset += String(page.text).length;
    if (page.nextOffset === null) return null;
    assert.equal(page.nextOffset, offset);
  }
  return {
    id: `manuscript-read-source-${source.fragmentId}-${offset}`,
    name: "read_source",
    arguments: {
      artifactId: source.artifactId,
      revisionId: source.revisionId,
      fragmentId: source.fragmentId,
      offset,
      limit: 6000,
    },
  };
}
function nextResultRead(selected: ResultRef, output: ToolOutput[]): ProtocolCall | null {
  const pages = output.filter((page) => page.sourceId === selected.sourceId).sort((a, b) => (a.offset ?? 0) - (b.offset ?? 0));
  let offset = 0;
  for (const page of pages) {
    assert.deepEqual(page.identity, selected.ref);
    assert.equal(page.offset, offset);
    assert.equal(typeof page.text, "string");
    offset += String(page.text).length;
    if (page.nextOffset === null) return null;
    assert.equal(page.nextOffset, offset);
  }
  return {
    id: `manuscript-read-result-${selected.sourceId.slice(0, 10)}-${offset}`,
    name: "read_result",
    arguments: { sourceId: selected.sourceId, offset, limit: 6000 },
  };
}

/**
 * Local protocol peer for real managed-Pi execution. It requests each selected
 * material and result through the granted tools, then saves only the selected
 * manuscript block IDs. It cannot replace Kernel source or binding records.
 */
export function manuscriptDraftProtocolReply(body: ProtocolBody): ProtocolCall | null {
  const task = body.messages
    .filter((message) => message.role === "user")
    .map((message) => parseJson(message.content))
    .find((message) => Boolean(message?.workflow && message.candidateRootHandle)) as
    | (Record<string, unknown> & { workflow: ManuscriptTask["workflow"] })
    | undefined;
  if (task?.workflow.kind !== "manuscript_draft") return null;
  const workflow = task.workflow,
    config = workflow.config,
    outputs = toolMessages(body) as ToolOutput[];
  if (outputs.some((message) => typeof message.candidateId === "string")) return null;
  for (const source of config.selectedSources) {
    const next = nextSourceRead(source, outputs);
    if (next) return next;
  }
  for (const selected of config.selectedResults) {
    const next = nextResultRead(selected, outputs);
    if (next) return next;
  }
  const blocks = config.blocks.map((block) => ({
    id: block.id,
    // The protocol peer does not claim semantic equivalence. An unchanged
    // candidate is still useful for exercising actual tool reads, candidate
    // persistence and author-controlled adoption without inventing prose.
    text: block.text,
    editKind: config.editKind,
  }));
  const payload = {
    schemaVersion: "1.0.0",
    kind: "manuscript_draft",
    workflowRevision: workflow.revision,
    manuscriptId: config.manuscriptId,
    draftId: config.draftId,
    draftDigest: config.draftDigest,
    blocks,
  };
  return {
    id: "manuscript-save-selected-candidate",
    name: "save_candidate",
    arguments: {
      name: "manuscript-draft.json",
      text: JSON.stringify(payload),
      rootHandle: task.candidateRootHandle,
      sources: config.selectedSources.map((ref) => `${ref.artifactId}:${ref.revisionId}:${ref.fragmentId}`),
    },
  };
}

/** Alias used by the local synthetic protocol server for built UI runs. */
export const manuscriptProtocolReply = manuscriptDraftProtocolReply;
