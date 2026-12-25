import {
  AnalysisWorkflowError,
  KernelFault,
  agentFail,
  kernelBytesHash,
  kernelHash,
  kernelId,
  kernelInteger,
  kernelRecord,
  kernelSha,
  kernelText,
  parseAnalysisRecords,
  parseKernelReceipt,
  parseKernelReview,
} from "@sestina/research";
import { executionSnapshot } from "./kernel-analysis-preparation.js";
import type { SourceVersion } from "./kernel-analysis-table-join.js";
import { KernelMaterials, withMaterialVerificationMemo } from "./kernel-materials.js";

export const OBSERVATION_HOST = "observation-correction";
const DRAFT = OBSERVATION_HOST + ":draft:";
export const OUTPUT = OBSERVATION_HOST + ":output:";
const PATCH = ["observation", "record", "column", "original", "replacement", "reason"];
const CSV = "csv-parse/6.1.0+sestina/1";

export interface Observation extends SourceVersion {
  name: string;
  version: number;
  digest: string;
}
export interface ObservationCorrection {
  observation: Observation;
  record: number;
  line: number;
  endLine: number;
  rowTotal: number;
  column: string;
  original: string;
  replacement: string;
  reason: string;
  outputDigest: string;
  confirmationDigest: string;
  candidateId: string | null;
  corrected: Observation | null;
  reviewId: string | null;
  receiptId: string | null;
  current: boolean;
}
export type AdoptedCorrection = ObservationCorrection & {
  candidateId: string;
  corrected: Observation;
  reviewId: string;
  receiptId: string;
};

export function version({ artifactId, revisionId }: SourceVersion): SourceVersion {
  return { artifactId, revisionId };
}
function sourceVersion(input: unknown): SourceVersion {
  const source = kernelRecord(input, ["artifactId", "revisionId"]);
  kernelId(source.artifactId, "rart_");
  kernelId(source.revisionId, "rrev_");
  return { artifactId: source.artifactId, revisionId: source.revisionId };
}
export function describe(materials: KernelMaterials, source: SourceVersion): Observation {
  const artifact = materials.registeredArtifact(source.artifactId);
  const index = artifact.revisions.findIndex((row) => row.id === source.revisionId);
  const { material } = materials.read(version(source));
  return { ...version(source), name: material.name, version: index + 1, digest: material.original.digest };
}
export function candidateBinding(materials: KernelMaterials, id: string) {
  const row = materials.db.get<{
    status: string;
    request_id: string;
    artifact_id: string | null;
    revision_id: string | null;
  }>(
    "SELECT status,request_id,artifact_id,revision_id FROM research_material_candidates WHERE project_id=? AND candidate_id=?",
    materials.projectId,
    id,
  );
  if (!row || !["adopted", "pending"].includes(row.status)) agentFail("source_missing");
  if (row.status === "pending") return { requestId: row.request_id, adopted: null };
  if (!row.artifact_id || !row.revision_id) agentFail("result_unproven");
  const adopted = describe(materials, { artifactId: row.artifact_id, revisionId: row.revision_id });
  const { material } = materials.read(version(adopted));
  if (material.candidateId !== id || kernelHash(material) !== kernelHash(materials.candidate(id).material))
    agentFail("source_changed");
  return { requestId: row.request_id, adopted };
}

const quote = (value: string) => '"' + value.replaceAll('"', '""') + '"';
function records(text: string) {
  try {
    return parseAnalysisRecords(text, "csv");
  } catch (error) {
    if (error instanceof AnalysisWorkflowError) agentFail(error.reason);
    throw error;
  }
}

/** Walk the indexed cells against the original byte-preserving text. A logical row can
 * span several lines. Neither record numbers nor normalized text establish identity. */
function csvSource(materials: KernelMaterials, source: SourceVersion) {
  const observation = describe(materials, source);
  const input = materials.read(source);
  const { material } = input;
  if (material.parser !== CSV || material.encoding !== "utf-8" || material.tableJoin)
    agentFail("table_join_csv_required");
  if (candidateBinding(materials, material.candidateId).adopted?.revisionId !== source.revisionId)
    agentFail("source_changed");
  const data = records(executionSnapshot(input, "csv"));
  const columns = [...data.columns];
  const bytes = materials.export({ ...source, part: "original" }).bytes;
  const text = bytes.toString("utf8");
  if (!Buffer.from(text, "utf8").equals(bytes) || kernelBytesHash(text) !== observation.digest)
    agentFail("revision_encoding_mismatch");
  let position = text.startsWith("\ufeff") ? 1 : 0,
    line = 1;
  const rows = [columns, ...data.map((record) => columns.map((column) => record[column] as string))]
    .map((values, record) => {
      const start = line;
      const cells = values.map((value, index) => {
        if (index && text[position++] !== ",") agentFail("revision_parsed_original_mismatch");
        const quoted = text[position] === '"',
          raw = quoted ? quote(value) : value;
        if ((!quoted && /[",\r\n]/u.test(value)) || !text.startsWith(raw, position))
          agentFail("revision_parsed_original_mismatch");
        const at = position;
        position += raw.length;
        line += value.match(/\r\n|\r|\n/gu)?.length ?? 0;
        return { start: at, end: position, quoted };
      });
      const endLine = line;
      if (text[position] === "\r" || text[position] === "\n") {
        position += text.startsWith("\r\n", position) ? 2 : 1;
        line++;
      } else if (record < data.length) agentFail("revision_parsed_original_mismatch");
      return { record, line: start, endLine, values, cells };
    })
    .slice(1);
  if (position !== text.length || !rows.length) agentFail("source_parse_incomplete");
  return {
    observation,
    material,
    text,
    columns,
    rows,
    current: materials.registeredArtifact(source.artifactId).activeRevisionId === source.revisionId,
  };
}

export function readObservation(materials: KernelMaterials, value: Record<string, unknown>) {
  const { observation, columns, rows } = csvSource(materials, sourceVersion(value.observation));
  const offset = value.offset === undefined ? 0 : value.offset,
    limit = value.limit === undefined ? 20 : value.limit;
  kernelInteger(offset, 0);
  kernelInteger(limit, 1);
  if (limit > 50 || offset > rows.length) throw new KernelFault("invalid_record");
  return {
    observation,
    columns,
    rowTotal: rows.length,
    offset,
    rows: rows
      .slice(offset, offset + limit)
      .map(({ record, line, endLine, values }) => ({ record, line, endLine, values })),
  };
}

function derive(materials: KernelMaterials, patch: Record<string, unknown>, historical = false) {
  const parent = sourceVersion(patch.observation);
  const { record, column, original, replacement, reason } = patch;
  kernelInteger(record, 1);
  kernelText(column, 512);
  kernelText(reason, 4096);
  kernelText(original, 4096, true);
  kernelText(replacement, 4096, true);
  if (!reason.isWellFormed() || !replacement.isWellFormed() || replacement === original)
    throw new KernelFault("invalid_record");
  const { observation, material, rows, columns, text, current } = csvSource(materials, parent);
  if (!historical && !current) throw new KernelFault("stale_object");
  const row = rows[record - 1],
    index = columns.indexOf(column);
  const cell = row?.cells[index];
  if (!row || !cell || row.values[index] !== original) agentFail("revision_original_mismatch");
  const encoded = cell.quoted || /[",\r\n]/u.test(replacement) || replacement === "" ? quote(replacement) : replacement;
  const output = text.slice(0, cell.start) + encoded + text.slice(cell.end);
  const expected = rows.map((r) => [...r.values]);
  const target = expected[record - 1] ?? agentFail("revision_out_of_bounds");
  target[index] = replacement;
  const actual = records(output);
  if (
    JSON.stringify(actual.columns) !== JSON.stringify(columns) ||
    JSON.stringify(actual.map((r) => columns.map((c) => r[c]))) !== JSON.stringify(expected)
  )
    agentFail("source_changed");
  const evidence = {
    schemaVersion: "1.0.0",
    kind: "observation_field_correction",
    projectId: materials.projectId,
    ...parent,
    candidateId: material.candidateId,
    originalDigest: observation.digest,
    parsedDigest: material.parsed.digest,
    indexDigest: material.index.digest,
    privacyVersion: material.privacyVersion,
    patch: { observation: parent, record, column, original, replacement, reason },
    line: row.line,
    endLine: row.endLine,
    rowTotal: rows.length,
    outputDigest: kernelBytesHash(output),
  };
  const draftText = JSON.stringify(evidence);
  const confirmationDigest = kernelBytesHash(draftText);
  const view: ObservationCorrection = {
    ...evidence.patch,
    observation,
    line: row.line,
    endLine: row.endLine,
    rowTotal: rows.length,
    outputDigest: evidence.outputDigest,
    confirmationDigest,
    current,
    candidateId: null,
    corrected: null,
    reviewId: null,
    receiptId: null,
  };
  return { view, draftText, output, expected, columns, sourceId: material.candidateId };
}

export function previewObservation(materials: KernelMaterials, input: unknown) {
  return derive(materials, kernelRecord(input, ["action", ...PATCH])).view;
}
export async function saveObservation(materials: KernelMaterials, input: unknown, assertWritable: () => void) {
  const value = kernelRecord(input, ["action", ...PATCH, "confirmationDigest"]);
  kernelSha(value.confirmationDigest);
  const { draftText, output, sourceId, view } = derive(materials, value);
  if (value.confirmationDigest !== view.confirmationDigest) agentFail("source_changed");
  const check = () => {
    assertWritable();
    if (derive(materials, value).draftText !== draftText) agentFail("source_changed");
  };
  const draft = await materials.intake(
    {
      requestId: DRAFT + view.confirmationDigest,
      name: "观测更正依据.json",
      mode: "text",
      text: draftText,
      derivedFromCandidateIds: [sourceId],
    },
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    check,
  );
  check();
  const candidate = await materials.intake(
    {
      requestId: OUTPUT + view.confirmationDigest,
      name: view.observation.name,
      mode: "text",
      text: output,
      derivedFromCandidateIds: [sourceId, draft.id],
    },
    undefined,
    {
      artifactId: view.observation.artifactId,
      baseRevisionId: view.observation.revisionId,
      draftCandidateId: draft.id,
      previewHash: kernelHash({ draftDigest: view.confirmationDigest, outputDigest: view.outputDigest }),
    },
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    check,
  );
  assertWritable();
  return readCorrection(materials, candidate.id);
}

export function adoptionReceipt(
  materials: KernelMaterials,
  target: SourceVersion,
  effect: "register_material" | "append_revision",
) {
  const receipts = withMaterialVerificationMemo(materials.db, materials.projectId, "observation:receipts", () =>
    materials.db
      .all<{ data: string }>("SELECT data FROM research_transition_receipts WHERE project_id=?", materials.projectId)
      .map((row) => parseKernelReceipt(JSON.parse(row.data))),
  );
  const matches = receipts.filter(
    (receipt) =>
      receipt.projectId === materials.projectId &&
      receipt.effectKind === effect &&
      receipt.resultingObjects.some((object) => object.kind === "artifact" && object.id === target.artifactId) &&
      receipt.resultingObjects.some((object) => object.kind === "revision" && object.id === target.revisionId),
  );
  const receipt = matches[0];
  if (matches.length !== 1 || !receipt?.reviewId) agentFail("result_unproven");
  const reviewRow = materials.db.get<{ data: string }>(
    "SELECT data FROM research_reviews WHERE project_id=? AND review_id=?",
    materials.projectId,
    receipt.reviewId,
  );
  if (!reviewRow) agentFail("result_unproven");
  const review = parseKernelReview(JSON.parse(reviewRow.data));
  if (
    review.projectId !== materials.projectId ||
    review.id !== receipt.reviewId ||
    review.status !== "committed" ||
    review.terminalOutcome?.receiptId !== receipt.id ||
    review.effectDraft?.previewHash !== receipt.previewHash ||
    review.effectDraft.effectKind !== effect
  )
    agentFail("result_unproven");
  return { reviewId: receipt.reviewId, receiptId: receipt.id };
}

export function readCorrection(materials: KernelMaterials, candidateId: unknown): ObservationCorrection {
  kernelText(candidateId, 80);
  return withMaterialVerificationMemo(
    materials.db,
    materials.projectId,
    "observation:correction:" + candidateId,
    () => {
      const { requestId, adopted } = candidateBinding(materials, candidateId);
      const saved = materials.read({ candidateId }),
        binding = saved.material.textRevision;
      if (!binding || !requestId.startsWith(OUTPUT)) agentFail("relation_mismatch");
      const draft = materials.read({ candidateId: binding.draftCandidateId });
      const input = JSON.parse(draft.text) as { patch: unknown };
      const { view, draftText, sourceId, expected, columns } = derive(
        materials,
        kernelRecord(input.patch, PATCH),
        true,
      );
      if (
        draft.text !== draftText ||
        draft.material.original.digest !== view.confirmationDigest ||
        candidateBinding(materials, binding.draftCandidateId).requestId !== DRAFT + view.confirmationDigest ||
        requestId !== OUTPUT + view.confirmationDigest ||
        saved.material.name !== view.observation.name ||
        saved.material.original.digest !== view.outputDigest ||
        saved.material.parser !== CSV ||
        JSON.stringify(saved.material.derivedFromCandidateIds) !==
          JSON.stringify([sourceId, binding.draftCandidateId]) ||
        JSON.stringify(draft.material.derivedFromCandidateIds) !== JSON.stringify([sourceId])
      )
        agentFail("source_changed");
      const actual = records(executionSnapshot(saved, "csv"));
      if (
        JSON.stringify(actual.columns) !== JSON.stringify(columns) ||
        JSON.stringify(actual.map((row) => actual.columns.map((c) => row[c]))) !== JSON.stringify(expected)
      )
        agentFail("source_changed");
      const artifact = materials.registeredArtifact(view.observation.artifactId);
      if (!adopted) return { ...view, candidateId };
      const revision = artifact.revisions.find((r) => r.id === adopted.revisionId);
      if (adopted.artifactId !== artifact.id || revision?.parentRevisionId !== view.observation.revisionId)
        agentFail("relation_mismatch");
      return {
        ...view,
        candidateId,
        corrected: adopted,
        current: artifact.activeRevisionId === adopted.revisionId,
        ...adoptionReceipt(materials, adopted, "append_revision"),
      };
    },
  );
}
export function adoptedCorrection(materials: KernelMaterials, candidateId: unknown): AdoptedCorrection {
  const view = readCorrection(materials, candidateId);
  const { candidateId: id, corrected, reviewId, receiptId } = view;
  if (!id || !corrected || !reviewId || !receiptId) agentFail("result_unproven");
  return { ...view, candidateId: id, corrected, reviewId, receiptId };
}
