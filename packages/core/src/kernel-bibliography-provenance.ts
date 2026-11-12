import {
  KernelFault, agentId, convertBibliographyMetadataItem, importBibliography, kernelHash, kernelRecord,
  parseBibliographyEntry, parseSavedBibliographyMetadataResult, prepareBibliographyMetadataQuery,
  type BibliographyEntry,
} from "@sestina/research";
import { KernelMaterials } from "./kernel-materials.js";

interface ArtifactSource { artifactId: string; revisionId: string }
type QuerySource = { candidateId: string } | ArtifactSource;
interface CandidateRow { status: string; artifact_id: string | null; revision_id: string | null }
export interface BibliographyQueryProvenance {
  kind: "crossref";
  querySource: QuerySource;
  queryCandidateId: string;
  provenanceCandidateId: string;
  state: "current" | "stale";
  query: { kind: "doi" | "title"; value: string };
  retrievedAt: string;
  responseDigest: string | null;
  totalRecords: number | null;
  returnedRecords: number;
  unprocessedRecords: number | null;
  resultIndex: number;
  itemDigest: string;
  item: unknown;
  conversion: unknown;
  clues: unknown[];
}

function invalid(): never { throw new KernelFault("relation_mismatch"); }
function sourceRef(input: unknown): QuerySource {
  const v = kernelRecord(input, ["candidateId", "artifactId", "revisionId"]);
  if (v.candidateId !== undefined && v.artifactId === undefined && v.revisionId === undefined) {
    agentId(v.candidateId);
    return { candidateId: v.candidateId };
  }
  if (v.candidateId !== undefined) invalid();
  agentId(v.artifactId); agentId(v.revisionId);
  return { artifactId: v.artifactId, revisionId: v.revisionId };
}
function binding(materials: KernelMaterials, input: unknown) {
  const v = kernelRecord(input, ["source", "candidateId", "originalDigest", "parsedDigest"]), source = sourceRef(v.source),
    read = materials.read(source), material = read.material;
  if (v.candidateId !== material.candidateId || v.originalDigest !== material.original.digest || v.parsedDigest !== material.parsed.digest) invalid();
  // A result first saved as a pending candidate may subsequently be adopted. Re-read
  // the actual adopted version too, so tombstoning it cannot silently restore it.
  const row = materials.db.get<CandidateRow>("SELECT status,artifact_id,revision_id FROM research_material_candidates WHERE project_id=? AND candidate_id=?", materials.projectId, material.candidateId);
  if (!row || !["pending", "adopted"].includes(row.status)) invalid();
  let newerRevisionId = read.newerRevisionId;
  if (row.status === "adopted") {
    if (!row.artifact_id || !row.revision_id) invalid();
    const adopted = materials.read({ artifactId: row.artifact_id, revisionId: row.revision_id });
    if (adopted.material.candidateId !== material.candidateId || adopted.material.parsed.digest !== material.parsed.digest || adopted.material.original.digest !== material.original.digest) invalid();
    if ("artifactId" in source && (source.artifactId !== row.artifact_id || source.revisionId !== row.revision_id)) invalid();
    newerRevisionId = adopted.newerRevisionId;
  } else if ("artifactId" in source) invalid();
  return { source, read, newerRevisionId };
}
function previousEntries(materials: KernelMaterials, previous: unknown): BibliographyEntry[] {
  if (previous === null) return [];
  const old = binding(materials, previous);
  if (!("artifactId" in old.source)) invalid();
  const bundle = kernelRecord(JSON.parse(old.read.text) as unknown, ["schemaVersion", "entries", "addedIds", "conflicts", "inputDigest", "totalImported"]);
  if (bundle.schemaVersion !== "1.0.0" || !Array.isArray(bundle.entries)) invalid();
  return bundle.entries.map(parseBibliographyEntry);
}

/** Verify the complete query intent and conversion, then bind the selected item to the exact bibliography candidate. */
function provePair(materials: KernelMaterials, bibliographyCandidateId: string, provenanceCandidateId: string, requested: BibliographyEntry): BibliographyQueryProvenance[] {
  const bibliography = materials.read({ candidateId: bibliographyCandidateId }),
    provenance = materials.read({ candidateId: provenanceCandidateId }),
    record = kernelRecord(JSON.parse(provenance.text) as unknown, ["schemaVersion", "kind", "source", "sourceIdentity", "previousIdentity", "result", "selected", "previewHash"]);
  if (record.schemaVersion !== "1.0.0" || record.kind !== "crossref_bibliography_selection" || !Array.isArray(record.selected) || !record.selected.length || record.selected.length > 20) invalid();
  const current = binding(materials, record.sourceIdentity);
  if (kernelHash(record.source) !== kernelHash(current.source) || current.read.material.name !== "文献元数据查询.json" ||
      current.read.material.derivedFromCandidateIds?.length !== 1) invalid();
  const result = parseSavedBibliographyMetadataResult(JSON.parse(current.read.text) as unknown);
  if (result.capability !== "crossref" || !["metadata_found", "clue_found"].includes(result.status)) invalid();
  const intentId = current.read.material.derivedFromCandidateIds[0];
  if (!intentId) invalid();
  const intentSource = materials.read({ candidateId: intentId }),
    intent = kernelRecord(JSON.parse(intentSource.text) as unknown, ["schemaVersion", "kind", "state", "requestId", "queryDigest", "prepared"]);
  agentId(intent.requestId);
  const key = `metadata:${kernelHash(intent.requestId)}`, prepared = prepareBibliographyMetadataQuery(result.capability, result.query);
  if (intentSource.material.name !== "文献元数据查询意图.json" || intent.schemaVersion !== "1.0.0" || intent.kind !== "bibliography_metadata_query" || intent.state !== "prepared" ||
      intent.queryDigest !== result.queryDigest || kernelHash(intent.prepared) !== kernelHash(prepared) ||
      materials.byRequest(`${key}:intent`)?.id !== intentId || materials.byRequest(`${key}:result`)?.id !== current.read.material.candidateId) invalid();
  const resultSummary = { ...result } as Partial<typeof result>;
  delete resultSummary.items;
  if (JSON.stringify(record.result) !== JSON.stringify(resultSummary)) invalid();
  const selected = record.selected.map(item => {
    const value = kernelRecord(item, ["index", "item", "itemDigest", "entryId", "entryDigest", "conversion"]);
    if (!Number.isSafeInteger(value.index) || Number(value.index) < 0 || Number(value.index) >= result.items.length) invalid();
    const actual = result.items[Number(value.index)];
    if (!actual || JSON.stringify(value.item) !== JSON.stringify(actual)) invalid();
    const converted = convertBibliographyMetadataItem(actual, Number(value.index));
    const expected = { index: converted.index, item: converted.item, itemDigest: converted.itemDigest, entryId: converted.entryId, entryDigest: converted.entryDigest, conversion: converted.conversion };
    if (JSON.stringify(value) !== JSON.stringify(expected)) invalid();
    return converted;
  });
  const indices = selected.map(item => item.index);
  if (indices.some((index, position) => position > 0 && index <= (indices[position - 1] ?? -1))) invalid();
  const previous = previousEntries(materials, record.previousIdentity),
    imported = importBibliography("csl-json", JSON.stringify(selected.map(item => JSON.parse(item.entry.original) as unknown)), previous),
    previewHash = kernelHash({ schemaVersion: "1.0.0", kind: "crossref_bibliography_selection", queryIdentity: record.sourceIdentity,
      previousIdentity: record.previousIdentity, indices, selected, imported }),
    stableKey = kernelHash(record),
    previousBinding = record.previousIdentity === null ? null : binding(materials, record.previousIdentity),
    expectedAncestry = [...new Set([current.read.material.candidateId, ...(previousBinding ? [previousBinding.read.material.candidateId] : [])])];
  if (record.previewHash !== previewHash || JSON.stringify(imported) !== bibliography.text ||
      kernelHash(provenance.material.derivedFromCandidateIds) !== kernelHash(expectedAncestry) ||
      kernelHash(bibliography.material.derivedFromCandidateIds) !== kernelHash([...new Set([...expectedAncestry, provenanceCandidateId])]) ||
      materials.byRequest(`metadata-selection:provenance:${stableKey}`)?.id !== provenanceCandidateId ||
      materials.byRequest(`metadata-selection:bibliography:${stableKey}`)?.id !== bibliographyCandidateId) invalid();
  return selected.filter(item => item.entryId === requested.id && item.entryDigest === requested.contentDigest && kernelHash(item.entry) === kernelHash(requested)).map(item => ({
    kind: "crossref" as const, querySource: current.source, queryCandidateId: current.read.material.candidateId, provenanceCandidateId,
    state: current.newerRevisionId ? "stale" as const : "current" as const,
    query: result.query, retrievedAt: result.retrievedAt, responseDigest: result.responseDigest, totalRecords: result.totalRecords,
    returnedRecords: result.returnedRecords, unprocessedRecords: result.unprocessedRecords, resultIndex: item.index,
    itemDigest: item.itemDigest, item: item.item, conversion: item.conversion, clues: result.clues,
  }));
}

/** Reverify every applicable source each time. A forgotten, stale, or corrupt chain cannot be revived from a cached preview. */
export function verifyBibliographyProvenance(materials: KernelMaterials, bibliography: ArtifactSource, rawEntry: BibliographyEntry): BibliographyQueryProvenance[] {
  const requested = parseBibliographyEntry(rawEntry), root = materials.read(bibliography),
    bundle = kernelRecord(JSON.parse(root.text) as unknown, ["schemaVersion", "entries", "addedIds", "conflicts", "inputDigest", "totalImported"]);
  if (bundle.schemaVersion !== "1.0.0" || !Array.isArray(bundle.entries) ||
      !bundle.entries.map(parseBibliographyEntry).some(entry => entry.id === requested.id && kernelHash(entry) === kernelHash(requested))) invalid();
  const visited = new Set<string>(), seen = new Set<string>(), result: BibliographyQueryProvenance[] = [];
  const visit = (candidateId: string, depth: number) => {
    if (visited.has(candidateId)) return;
    if (depth > 32 || visited.size >= 4096) invalid();
    visited.add(candidateId);
    const candidate = materials.candidate(candidateId);
    for (const parentId of candidate.material.derivedFromCandidateIds ?? []) {
      const parent = materials.candidate(parentId);
      if (parent.material.name === "文献元数据转换记录.json") {
        for (const source of provePair(materials, candidateId, parentId, requested)) {
          const identity = `${source.queryCandidateId}:${source.resultIndex}:${source.itemDigest}`;
          if (!seen.has(identity)) { seen.add(identity); result.push(source); }
        }
      } else visit(parentId, depth + 1);
    }
  };
  visit(root.material.candidateId, 0);
  return result;
}
