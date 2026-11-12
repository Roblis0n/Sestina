import {
  KernelFault,
  agentId,
  importBibliography,
  kernelHash,
  kernelRecord,
  parseBibliographyEntry,
  parseSavedBibliographyMetadataResult,
  convertBibliographyMetadataItem,
  type ResearchDeliberationKernel,
} from "@sestina/core";
import {
  prepareBibliographyMetadataQuery,
} from "./bibliography-service.js";

type MaterialSource = { candidateId: string } | { artifactId: string; revisionId: string };
interface AdoptedSource { artifactId: string; revisionId: string }
interface MaterialRow {
  candidate_id: string;
  request_id: string;
  status: string;
  artifact_id: string | null;
  revision_id: string | null;
}

function invalid(): never { throw new KernelFault("invalid_record"); }
function sourceRef(input: unknown, adoptedOnly = false): MaterialSource {
  const v = kernelRecord(input, ["candidateId", "artifactId", "revisionId"]);
  if (typeof v.candidateId === "string" && !adoptedOnly && v.artifactId === undefined && v.revisionId === undefined) {
    agentId(v.candidateId);
    return { candidateId: v.candidateId };
  }
  if (v.candidateId !== undefined || typeof v.artifactId !== "string" || typeof v.revisionId !== "string") invalid();
  agentId(v.artifactId);
  agentId(v.revisionId);
  return { artifactId: v.artifactId, revisionId: v.revisionId };
}
/** Re-read the exact, project-local observation and its recorded query intent. */
function readQuery(k: ResearchDeliberationKernel, cap: unknown, source: MaterialSource) {
  const read = k.readMaterialSource(source, cap), material = read.material;
  if (material.name !== "文献元数据查询.json" || material.derivedFromCandidateIds?.length !== 1) invalid();
  const row = k.database.get<MaterialRow>("SELECT candidate_id,request_id,status,artifact_id,revision_id FROM research_material_candidates WHERE project_id=? AND candidate_id=?", k.projectId, material.candidateId);
  if (!row || !["pending", "adopted"].includes(row.status) ||
      ("candidateId" in source && source.candidateId !== row.candidate_id) ||
      ("artifactId" in source && (row.status !== "adopted" || source.artifactId !== row.artifact_id || source.revisionId !== row.revision_id))) invalid();
  if (row.status === "adopted") {
    if (!row.artifact_id || !row.revision_id) invalid();
    const adopted = k.readMaterialSource({ artifactId: row.artifact_id, revisionId: row.revision_id }, cap);
    if (adopted.material.candidateId !== material.candidateId || adopted.material.parsed.digest !== material.parsed.digest || adopted.material.original.digest !== material.original.digest) invalid();
  }
  const intentId = material.derivedFromCandidateIds[0];
  if (!intentId) invalid();
  const intentSource = k.readMaterialSource({ candidateId: intentId }, cap);
  if (intentSource.material.name !== "文献元数据查询意图.json") invalid();
  const intent = kernelRecord(JSON.parse(intentSource.text) as unknown, ["schemaVersion", "kind", "state", "requestId", "queryDigest", "prepared"]);
  if (intent.schemaVersion !== "1.0.0" || intent.kind !== "bibliography_metadata_query" || intent.state !== "prepared" || typeof intent.requestId !== "string") invalid();
  agentId(intent.requestId);
  const result = parseSavedBibliographyMetadataResult(JSON.parse(read.text) as unknown),
    prepared = prepareBibliographyMetadataQuery(result.capability, result.query),
    key = `metadata:${kernelHash(intent.requestId)}`;
  if (intent.queryDigest !== result.queryDigest || kernelHash(intent.prepared) !== kernelHash(prepared) ||
      row.request_id !== `${key}:result` || k.materialCandidateByRequest(`${key}:intent`, cap)?.id !== intentId ||
      k.materialCandidateByRequest(`${key}:result`, cap)?.id !== material.candidateId) invalid();
  return { source: { candidateId: material.candidateId }, candidateId: material.candidateId, originalDigest: material.original.digest, parsedDigest: material.parsed.digest, result };
}

function readPrevious(k: ResearchDeliberationKernel, cap: unknown, input: unknown) {
  if (input === undefined || input === null) return null;
  const source = sourceRef(input, true) as AdoptedSource, read = k.readMaterialSource(source, cap),
    bundle = kernelRecord(JSON.parse(read.text) as unknown, ["schemaVersion", "entries", "addedIds", "conflicts", "inputDigest", "totalImported"]);
  if (bundle.schemaVersion !== "1.0.0" || !Array.isArray(bundle.entries)) invalid();
  const entries = bundle.entries.map(parseBibliographyEntry);
  return { source, candidateId: read.material.candidateId, originalDigest: read.material.original.digest, parsedDigest: read.material.parsed.digest, entries };
}

function prepare(k: ResearchDeliberationKernel, cap: unknown, input: unknown) {
  const v = kernelRecord(input, ["source", "selectedIndices", "previousMaterial"]), source = sourceRef(v.source),
    query = readQuery(k, cap, source), previous = readPrevious(k, cap, v.previousMaterial);
  if (query.result.capability !== "crossref" || !["metadata_found", "clue_found"].includes(query.result.status) ||
      !Array.isArray(v.selectedIndices) || !v.selectedIndices.length || v.selectedIndices.length > 20 ||
      v.selectedIndices.some(index => !Number.isSafeInteger(index) || index < 0 || index >= query.result.items.length)) invalid();
  const indices = [...new Set(v.selectedIndices as number[])].sort((a, b) => a - b),
    selected = indices.map(index => {
      const item = query.result.items[index];
      if (!item) invalid();
      return convertBibliographyMetadataItem(item, index);
    }),
    csl = selected.map(value => JSON.parse(value.entry.original) as unknown),
    imported = importBibliography("csl-json", JSON.stringify(csl), previous?.entries ?? []),
    queryIdentity = { source: query.source, candidateId: query.candidateId, originalDigest: query.originalDigest, parsedDigest: query.parsedDigest },
    previousIdentity = previous ? { source: previous.source, candidateId: previous.candidateId, originalDigest: previous.originalDigest, parsedDigest: previous.parsedDigest } : null,
    previewHash = kernelHash({ schemaVersion: "1.0.0", kind: "crossref_bibliography_selection", queryIdentity, previousIdentity, indices, selected, imported });
  return { query, previous, queryIdentity, previousIdentity, indices, selected, imported, previewHash };
}

export function bibliographyMetadataChoices(k: ResearchDeliberationKernel, cap: unknown, input: unknown) {
  const v = kernelRecord(input ?? {}, ["offset", "limit"]), offset = v.offset ?? 0, limit = v.limit ?? 50;
  if (!Number.isSafeInteger(offset) || Number(offset) < 0 || !Number.isSafeInteger(limit) || Number(limit) < 1 || Number(limit) > 100) invalid();
  // This call checks the user capability even when the project contains no observations.
  k.materialCandidateByRequest("metadata:choices:capability-check", cap);
  if (!k.database.get("SELECT name FROM sqlite_schema WHERE name='research_material_candidates'"))
    return { queries: [], total: 0, offset, returned: 0, nextOffset: null };
  const total = k.database.get<{ count: number }>("SELECT count(*) AS count FROM research_material_candidates WHERE project_id=? AND request_id LIKE 'metadata:%:result'", k.projectId)?.count ?? 0,
    rows = k.database.all<MaterialRow>("SELECT candidate_id,request_id,status,artifact_id,revision_id FROM research_material_candidates WHERE project_id=? AND request_id LIKE 'metadata:%:result' ORDER BY rowid DESC LIMIT ? OFFSET ?", k.projectId, limit, offset),
    queries = rows.map(row => {
      const source: MaterialSource = row.status === "adopted" && row.artifact_id && row.revision_id
        ? { artifactId: row.artifact_id, revisionId: row.revision_id } : { candidateId: row.candidate_id };
      try {
        const query = readQuery(k, cap, source);
        return { source, candidateId: row.candidate_id, state: "available" as const, result: query.result };
      } catch {
        return { source, candidateId: row.candidate_id, state: "unavailable" as const, result: null };
      }
    });
  const next = Number(offset) + rows.length;
  return { queries, total, offset, returned: rows.length, nextOffset: next < total ? next : null };
}

export function previewBibliographyMetadataSelection(k: ResearchDeliberationKernel, cap: unknown, input: unknown) {
  const value = prepare(k, cap, input);
  return { result: value.query.result, selected: value.selected, imported: value.imported, previewHash: value.previewHash };
}

export async function importBibliographyMetadataSelection(k: ResearchDeliberationKernel, cap: unknown, input: unknown) {
  const v = kernelRecord(input, ["source", "selectedIndices", "previousMaterial", "requestId", "previewHash"]);
  agentId(v.requestId);
  const request = { source: v.source, selectedIndices: v.selectedIndices, ...(v.previousMaterial === undefined ? {} : { previousMaterial: v.previousMaterial }) },
    value = prepare(k, cap, request);
  if (v.previewHash !== value.previewHash) throw new KernelFault("stale_revision");
  const selectedWithoutEntry = value.selected.map(item => ({ index: item.index, item: item.item, itemDigest: item.itemDigest,
      entryId: item.entryId, entryDigest: item.entryDigest, conversion: item.conversion })),
    resultSummary = Object.fromEntries(Object.entries(value.query.result).filter(([key]) => key !== "items")),
    record = { schemaVersion: "1.0.0", kind: "crossref_bibliography_selection", source: value.query.source,
      sourceIdentity: value.queryIdentity, previousIdentity: value.previousIdentity, result: resultSummary,
      selected: selectedWithoutEntry, previewHash: value.previewHash },
    stableKey = kernelHash(record),
    ancestry = [...new Set([value.query.candidateId, ...(value.previous ? [value.previous.candidateId] : [])])];
  const ensureCurrent = () => {
    const again = prepare(k, cap, request);
    if (again.previewHash !== value.previewHash) throw new KernelFault("stale_revision");
  };
  // An alias persists per explicit request ID so a changed retry fails before any conversion is published.
  await k.intakeBibliographySelectionRecord({ requestId: `metadata-selection:request:${kernelHash(v.requestId)}`, name: "文献查询选择请求.json", mode: "text",
    text: JSON.stringify({ schemaVersion: "1.0.0", kind: "crossref_selection_request", stableKey }), derivedFromCandidateIds: ancestry }, cap);
  ensureCurrent();
  const provenance = await k.intakeBibliographySelectionRecord({ requestId: `metadata-selection:provenance:${stableKey}`, name: "文献元数据转换记录.json", mode: "text",
    text: JSON.stringify(record), derivedFromCandidateIds: ancestry }, cap);
  ensureCurrent();
  const candidate = await k.intakeMaterial({ requestId: `metadata-selection:bibliography:${stableKey}`, name: "书目记录.json", mode: "text",
    text: JSON.stringify(value.imported), derivedFromCandidateIds: [...new Set([...ancestry, provenance.id])] }, cap);
  ensureCurrent();
  return { candidateId: candidate.id, provenanceCandidateId: provenance.id, name: candidate.material.name,
    entries: value.imported.entries.slice(0, 20), totalImported: value.imported.totalImported, totalEntries: value.imported.entries.length,
    shown: Math.min(20, value.imported.entries.length), conflicts: value.imported.conflicts };
}
