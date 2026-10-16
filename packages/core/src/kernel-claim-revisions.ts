import {
  agentFail,
  agentId,
  kernelHash,
  kernelBytesHash,
  kernelRecord,
  kernelText,
  parseClaimMapping,
  type MaterialSourceRef,
  type WorkflowCitation,
  type WorkflowRow,
} from "@sestina/research";
import type { StorageDatabase } from "@sestina/storage";
import { KernelMaterials } from "./kernel-materials.js";
import { KernelRuns } from "./kernel-runs.js";

export interface ClaimTextEdit {
  rowId: string;
  fragmentId: string;
  start: number;
  end: number;
  byteStart: number;
  byteEnd: number;
  original: string;
  proposed: string;
  replacement: string;
  selected: boolean;
  reason: string;
  citations: WorkflowCitation[];
}
export interface ClaimTextDraft {
  schemaVersion: "1.0.0";
  projectId: string;
  runId: string;
  candidateId: string;
  candidateDigest: string;
  artifactId: string;
  revisionId: string;
  originalDigest: string;
  parsedDigest: string;
  edits: ClaimTextEdit[];
}
function boundary(text: string, at: number) {
  return (
    Number.isSafeInteger(at) &&
    at >= 0 &&
    at <= text.length &&
    !(
      at > 0 &&
      at < text.length &&
      /[\uD800-\uDBFF]/u.test(text[at - 1] ?? "") &&
      /[\uDC00-\uDFFF]/u.test(text[at] ?? "")
    )
  );
}
/** Never treats parsed offsets as byte offsets. Only a reversible UTF-8 decode qualifies. */
export function exactUtf8(
  materials: KernelMaterials,
  artifactId: string,
  revisionId: string,
) {
  const source = materials.read({ artifactId, revisionId });
  if (
    !/\.(txt|md|markdown)$/iu.test(source.material.name) ||
    source.material.encoding !== "utf-8" ||
    source.material.availability !== "parsed" ||
    source.material.parser !== "sestina-text/1"
  )
    agentFail("revision_read_only_format");
  const bytes = materials.export({
    artifactId,
    revisionId,
    part: "original",
  }).bytes;
  const text = new TextDecoder("utf-8", {
    fatal: true,
    ignoreBOM: true,
  }).decode(bytes);
  if (!Buffer.from(text, "utf8").equals(bytes))
    agentFail("revision_encoding_mismatch");
  const bom = text.startsWith("\ufeff") ? 1 : 0;
  if (text.slice(bom) !== source.text)
    agentFail("revision_parsed_original_mismatch");
  return { ...source, originalText: text, bom, bytes };
}
export class KernelClaimRevisions {
  readonly runs: KernelRuns;
  readonly materials: KernelMaterials;
  constructor(
    db: StorageDatabase,
    readonly projectId: string,
  ) {
    this.runs = new KernelRuns(db, projectId);
    this.materials = new KernelMaterials(db, projectId);
  }
  binding(runId: string, candidateId: string): ClaimTextDraft {
    const run = this.runs.read(runId),
      w = run.scope.workflow;
    if (run.forgotten || w?.kind !== "claim_check") agentFail("invalid_record");
    const c =
      this.runs.repository.record(runId, "candidate", candidateId) ??
      agentFail("relation_mismatch");
    if (c.goalRevision !== run.goalRevision) agentFail("direction_stale");
    const value = JSON.parse(this.runs.candidateText(runId, candidateId)) as {
      format: string;
      result: { rows: WorkflowRow[] };
    };
    if (value.format !== "sestina-workflow-result") agentFail("invalid_record");
    const [artifactId = "", revisionId = ""] = String(w.config.document).split(
      ":",
    );
    const source = exactUtf8(this.materials, artifactId, revisionId);
    const edits = value.result.rows
      .filter((r) => r.textRevision !== undefined)
      .map((row) => {
        const m =
          (w.config.mappings as unknown[])
            .map(parseClaimMapping)
            .find((m) => m.id === row.id) ?? agentFail("relation_mismatch");
        if (m.mappingStatus !== "confirmed") agentFail("mapping_uncertain");
        const fragmentId = m.sourceKey.split(":")[2] ?? "",
          fragment =
            source.fragments.find((f) => f.id === fragmentId) ??
            agentFail("revision_location_ambiguous"),
          start = fragment.locator.start + m.start + source.bom,
          end = fragment.locator.start + m.end + source.bom;
        if (
          m.start < 0 ||
          m.end > fragment.locator.end - fragment.locator.start ||
          !boundary(source.originalText, start) ||
          !boundary(source.originalText, end)
        )
          agentFail("revision_out_of_bounds");
        if (source.originalText.slice(start, end) !== m.claim)
          agentFail("revision_original_mismatch");
        return {
          rowId: row.id,
          fragmentId,
          start,
          end,
          byteStart: Buffer.byteLength(source.originalText.slice(0, start)),
          byteEnd: Buffer.byteLength(source.originalText.slice(0, end)),
          original: m.claim,
          proposed: row.textRevision ?? "",
          replacement: row.textRevision ?? "",
          selected: false,
          reason: row.reason,
          citations: row.citations,
        };
      });
    if (!edits.length) agentFail("revision_suggestions_missing");
    return {
      schemaVersion: "1.0.0",
      projectId: this.projectId,
      runId,
      candidateId,
      candidateDigest: String(c.payload.digest),
      artifactId,
      revisionId,
      originalDigest: source.material.original.digest,
      parsedDigest: source.material.parsed.digest,
      edits,
    };
  }
  preview(draft: ClaimTextDraft, draftId: string | null) {
    const source = exactUtf8(
      this.materials,
      draft.artifactId,
      draft.revisionId,
    );
    if (
      source.material.original.digest !== draft.originalDigest ||
      source.material.parsed.digest !== draft.parsedDigest
    )
      agentFail("revision_original_mismatch");
    const selected = draft.edits
      .filter((e) => e.selected)
      .sort((a, b) => a.start - b.start);
    let end = 0;
    const pieces: Buffer[] = [];
    for (const e of selected) {
      if (e.start < end) agentFail("revision_overlap");
      if (
        !boundary(source.originalText, e.start) ||
        !boundary(source.originalText, e.end) ||
        e.end <= e.start
      )
        agentFail("revision_out_of_bounds");
      if (
        source.originalText.slice(e.start, e.end) !== e.original ||
        e.byteStart !==
          Buffer.byteLength(source.originalText.slice(0, e.start)) ||
        e.byteEnd !== Buffer.byteLength(source.originalText.slice(0, e.end))
      )
        agentFail("revision_original_mismatch");
      if (!e.replacement.isWellFormed())
        agentFail("revision_encoding_mismatch");
      pieces.push(
        source.bytes.subarray(
          Buffer.byteLength(source.originalText.slice(0, end)),
          e.byteStart,
        ),
        Buffer.from(e.replacement),
      );
      end = e.end;
    }
    pieces.push(
      source.bytes.subarray(
        Buffer.byteLength(source.originalText.slice(0, end)),
      ),
    );
    const after = Buffer.concat(pieces).toString("utf8"),
      previewHash = kernelHash({
        draftDigest: kernelBytesHash(JSON.stringify(draft)),
        outputDigest: kernelBytesHash(after),
      });
    return {
      ...draft,
      draftId,
      previewHash,
      before: source.originalText,
      after,
      conflict: source.newerRevisionId !== null,
      currentRevisionId: source.newerRevisionId ?? draft.revisionId,
      selectedCount: selected.length,
    };
  }
  read(input: unknown) {
    const v = kernelRecord(input, ["runId", "candidateId"]);
    agentId(v.runId);
    agentId(v.candidateId);
    const base = this.binding(v.runId, v.candidateId),
      prior = this.runs.textRevisionDraft(v.runId, v.candidateId);
    if (!prior) return this.preview(base, null);
    const { draftId } = JSON.parse(String(prior.payload.body)) as {
      draftId: string;
    };
    return this.readDraft(base, draftId);
  }
  readDraft(base: ClaimTextDraft, draftId: string) {
    const draft = JSON.parse(
      this.materials.read({ candidateId: draftId }).text,
    ) as ClaimTextDraft;
    // All origin/location/proposal fields are reconstructed from the real candidate.
    if (
      kernelBytesHash(
        JSON.stringify({
          ...draft,
          edits: draft.edits.map((e) => ({
            ...e,
            selected: false,
            replacement: e.proposed,
          })),
        }),
      ) !== kernelBytesHash(JSON.stringify(base))
    )
      agentFail("revision_binding_mismatch");
    return this.preview(draft, draftId);
  }
  async save(input: unknown, actorId: string) {
    const v = kernelRecord(input, [
      "runId",
      "candidateId",
      "requestId",
      "expectedDraftId",
      "edits",
    ]);
    agentId(v.runId);
    agentId(v.candidateId);
    agentId(v.requestId);
    if (v.expectedDraftId !== null) agentId(v.expectedDraftId);
    const base = this.binding(v.runId, v.candidateId);
    if (!Array.isArray(v.edits) || v.edits.length !== base.edits.length)
      agentFail("invalid_record");
    const inputs = v.edits.map((raw) => {
      const e = kernelRecord(raw, ["rowId", "selected", "replacement"]);
      agentId(e.rowId);
      if (
        typeof e.selected !== "boolean" ||
        typeof e.replacement !== "string" ||
        e.replacement.length > 16384
      )
        agentFail("invalid_record");
      return e as { rowId: string; selected: boolean; replacement: string };
    });
    if (new Set(inputs.map((e) => e.rowId)).size !== base.edits.length)
      agentFail("invalid_record");
    const draft = {
      ...base,
      edits: base.edits.map((e) => {
        const edited =
          inputs.find((i) => i.rowId === e.rowId) ??
          agentFail("relation_mismatch");
        return { ...e, ...edited };
      }),
    };
    this.preview(draft, null);
    const refs = (this.runs.repository.record(
      v.runId,
      "candidate",
      v.candidateId,
    )?.payload.sources ?? []) as MaterialSourceRef[];
    const derivedFromCandidateIds = [
      ...new Set([
        this.materials.read({
          artifactId: base.artifactId,
          revisionId: base.revisionId,
        }).material.candidateId,
        ...refs.map(
          (ref) =>
            this.materials.read({
              artifactId: ref.artifactId,
              revisionId: ref.revisionId,
            }).material.candidateId,
        ),
      ]),
    ];
    const candidate = await this.materials.intake({
      requestId: `text-draft:${kernelHash({ runId: v.runId, candidateId: v.candidateId, requestId: v.requestId })}`,
      name: "局部修订草稿.json",
      mode: "text",
      text: JSON.stringify(draft),
      derivedFromCandidateIds,
    });
    this.runs.saveTextRevisionDraft(
      v.runId,
      v.candidateId,
      candidate.id,
      v.expectedDraftId,
      v.requestId,
      actorId,
      refs,
    );
    return this.preview(draft, candidate.id);
  }
  selection(input: unknown) {
    const v = kernelRecord(input, [
      "runId",
      "candidateId",
      "draftId",
      "previewHash",
      "reason",
    ]);
    for (const field of ["runId", "candidateId", "draftId"]) agentId(v[field]);
    kernelText(v.reason, 4096);
    const base = this.binding(String(v.runId), String(v.candidateId)),
      preview = this.readDraft(base, String(v.draftId));
    if (preview.previewHash !== v.previewHash)
      agentFail("revision_preview_changed");
    if (!preview.selectedCount) agentFail("revision_selection_empty");
    const key = `text-revision:${kernelHash({ projectId: this.projectId, draftId: v.draftId, previewHash: v.previewHash, reason: v.reason })}`;
    return { preview, key, reason: v.reason };
  }
}
