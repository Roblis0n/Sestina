import {
  ANALYSIS_LIMITS,
  AgentFault,
  AnalysisTableJoinError,
  AnalysisWorkflowError,
  KernelFault,
  agentFail,
  kernelBytesHash,
  kernelHash,
  kernelId,
  kernelInteger,
  kernelRecord,
  kernelSha,
  parseAnalysisTableJoinRule,
  planAnalysisTableJoin,
  type AnalysisTableJoinPlan,
  type AnalysisTableJoinProvenance,
  type AnalysisTableJoinRule,
  type AnalysisTableJoinSource,
  type ResultsSourceProjection,
  type ResultsSourceRef,
} from "@sestina/research";
import { withReadSnapshot } from "@sestina/storage";
import { executionSnapshot } from "./kernel-analysis-preparation.js";
import { KernelMaterials, MaterialFault, withMaterialVerificationScope } from "./kernel-materials.js";
import { KernelResults } from "./kernel-results.js";

const CSV_PARSER = "csv-parse/6.1.0+sestina/1";
const MATERIAL_CSV_FRAGMENT_LIMIT = 20_000;
const PAGE_FIELDS = ["offset", "limit", "conflictOffset", "unusedOffset", "sourceRecord"] as const;
const RECIPE_FIELDS = ["observation", "reference", "rule"] as const;
type MaterialRead = ReturnType<KernelMaterials["read"]>;

export interface SourceVersion {
  artifactId: string;
  revisionId: string;
}
export interface RecordSelection {
  table: "observation" | "reference";
  record: number;
}
interface JoinPage {
  offset: number;
  limit: number;
  conflictOffset: number;
  unusedOffset: number;
  sourceRecord: RecordSelection | null;
}

function sourceVersion(input: unknown): SourceVersion {
  const value = kernelRecord(input, ["artifactId", "revisionId"]);
  kernelId(value.artifactId, "rart_");
  kernelId(value.revisionId, "rrev_");
  return { artifactId: value.artifactId, revisionId: value.revisionId };
}

function versionOf({ artifactId, revisionId }: SourceVersion): SourceVersion {
  return { artifactId, revisionId };
}

function boundedInteger(input: unknown, minimum: number, maximum: number): number {
  kernelInteger(input, minimum);
  if (input > maximum) throw new KernelFault("invalid_record");
  return input;
}

function pageOf(input: Record<string, unknown>): JoinPage {
  let sourceRecord: RecordSelection | null = null;
  if (input.sourceRecord !== undefined) {
    const value = kernelRecord(input.sourceRecord, ["table", "record"]);
    if (value.table !== "observation" && value.table !== "reference")
      throw new KernelFault("invalid_record");
    sourceRecord = { table: value.table, record: boundedInteger(value.record, 1, ANALYSIS_LIMITS.maxRows) };
  }
  return {
    offset: boundedInteger(input.offset === undefined ? 0 : input.offset, 0, ANALYSIS_LIMITS.maxRows),
    limit: boundedInteger(input.limit === undefined ? 20 : input.limit, 1, 50),
    conflictOffset: boundedInteger(input.conflictOffset === undefined ? 0 : input.conflictOffset, 0, ANALYSIS_LIMITS.maxRows),
    unusedOffset: boundedInteger(input.unusedOffset === undefined ? 0 : input.unusedOffset, 0, ANALYSIS_LIMITS.maxRows),
    sourceRecord,
  };
}

function describe(version: SourceVersion, source: MaterialRead) {
  return { ...version, name: source.material.name, newerRevisionId: source.newerRevisionId };
}

function origin(version: SourceVersion, source: MaterialRead): AnalysisTableJoinSource {
  const material = source.material;
  return {
    ...version, candidateId: material.candidateId, originalDigest: material.original.digest,
    parsedDigest: material.parsed.digest, indexDigest: material.index.digest, parser: material.parser,
    privacyVersion: material.privacyVersion,
  };
}

function exactCsv(source: MaterialRead): string {
  if (source.material.parser !== CSV_PARSER) agentFail("table_join_csv_required");
  return executionSnapshot(source, "csv");
}

function joinDigest(projectId: string, provenance: AnalysisTableJoinProvenance, outputDigest: string): string {
  const { rule, ...binding } = provenance;
  // Kernel's generic record hash normalizes strings to NFC. The CSV parser uses
  // exact headers, so hash a byte-exact encoding of the selected names here.
  const ruleDigest = kernelBytesHash(JSON.stringify([
    rule.observationKey, rule.referenceKey, rule.columns.map(column => [column.referenceColumn, column.outputColumn]),
  ]));
  return kernelHash({ projectId, binding, ruleDigest, outputDigest });
}

function derive(
  materials: KernelMaterials,
  observationVersion: SourceVersion,
  referenceVersion: SourceVersion,
  ruleInput: unknown,
) {
  if (observationVersion.artifactId === referenceVersion.artifactId && observationVersion.revisionId === referenceVersion.revisionId)
    throw new KernelFault("relation_mismatch");
  const observation = materials.read(observationVersion);
  const reference = materials.read(referenceVersion);
  if (observation.material.candidateId === reference.material.candidateId)
    throw new KernelFault("relation_mismatch");

  let rule: AnalysisTableJoinRule, plan: AnalysisTableJoinPlan;
  try {
    rule = parseAnalysisTableJoinRule(ruleInput);
    plan = planAnalysisTableJoin(exactCsv(observation), exactCsv(reference), rule);
  } catch (error) {
    if (error instanceof AnalysisTableJoinError || error instanceof AnalysisWorkflowError)
      agentFail(error.reason);
    throw error;
  }
  const outputWidth = plan.observation.columns.length + rule.columns.length;
  const outputFitsMaterial = outputWidth * (plan.rows.length + 1) <= MATERIAL_CSV_FRAGMENT_LIMIT;
  if (plan.status === "ready" && !outputFitsMaterial)
    plan = { ...plan, status: "output_limit_exceeded", outputCsv: null };

  const provenance: AnalysisTableJoinProvenance = {
    schemaVersion: "1.0.0",
    kind: "exact_text_many_to_one_left",
    observation: origin(observationVersion, observation),
    reference: origin(referenceVersion, reference),
    rule,
    counts: plan.counts,
    referenceRecords: plan.rows.map(row => row.referenceRecord),
  };
  const confirmationDigest = plan.outputCsv === null ? null
    : joinDigest(materials.projectId, provenance, kernelBytesHash(plan.outputCsv));

  return {
    plan, provenance, confirmationDigest,
    observation: describe(observationVersion, observation),
    reference: describe(referenceVersion, reference),
  };
}

// Reanalysis must use the same canonical CSV, row correspondence and confirmation
// identity as ordinary table-join intake, including its output limits.
export { derive as deriveAnalysisTableJoin };

export function displayTableJoinCell(value: string, limit: number) {
  if (value.length <= limit) return { value, truncated: false };
  const last = value.charCodeAt(limit - 1);
  return { value: value.slice(0, last >= 0xd800 && last <= 0xdbff ? limit - 1 : limit), truncated: true };
}

function projectJoin(
  joined: ReturnType<typeof derive>,
  page: JoinPage,
  output: ReturnType<typeof describe> | null,
) {
  const { plan, provenance, confirmationDigest, observation, reference } = joined;
  const rows = plan.rows.slice(page.offset, page.offset + page.limit).map(row => {
    const key = displayTableJoinCell(row.key, 128);
    const attached = row.attachedValues?.map(value => displayTableJoinCell(value, 128));
    return {
      ...row, key: key.value, attachedValues: attached?.map(cell => cell.value) ?? null,
      truncated: key.truncated || (attached?.some(cell => cell.truncated) ?? false),
    };
  });
  const allConflicts = plan.conflicts.flatMap(group =>
    group.referenceRecords.map(referenceRecord => ({ key: group.key, referenceRecord })));
  const conflicts = allConflicts.slice(page.conflictOffset, page.conflictOffset + page.limit).map(row => {
    const key = displayTableJoinCell(row.key, 128);
    return { referenceRecord: row.referenceRecord, key: key.value, truncated: key.truncated };
  });
  const used = new Set(provenance.referenceRecords);
  const unused = plan.reference.flatMap((record, index) =>
    used.has(index + 1) ? [] : [{ referenceRecord: index + 1, key: record[provenance.rule.referenceKey] as string }]);
  const unusedReferences = unused.slice(page.unusedOffset, page.unusedOffset + page.limit).map(row => {
    const key = displayTableJoinCell(row.key, 128);
    return { referenceRecord: row.referenceRecord, key: key.value, truncated: key.truncated };
  });
  const selected = page.sourceRecord;
  let sourceRecord: (RecordSelection & { cells: { column: string; value: string; truncated: boolean }[] }) | null = null;
  if (selected) {
    const table = plan[selected.table];
    const row = table[selected.record - 1];
    if (!row) agentFail("table_join_record_unavailable");
    sourceRecord = {
      ...selected, cells: table.columns.map(column => ({ column, ...displayTableJoinCell(row[column] as string, 512) })),
    };
  }
  return {
    schemaVersion: provenance.schemaVersion, kind: provenance.kind,
    status: plan.status, rule: provenance.rule, counts: plan.counts, confirmationDigest,
    observation, reference, output,
    offset: page.offset, rowTotal: plan.rows.length, rows,
    conflictOffset: page.conflictOffset, conflictTotal: allConflicts.length, conflicts,
    unusedOffset: page.unusedOffset, unusedReferences, sourceRecord,
  };
}

export function previewAnalysisTableJoin(materials: KernelMaterials, input: unknown) {
  const value = kernelRecord(input, [...RECIPE_FIELDS, ...PAGE_FIELDS]);
  const page = pageOf(value);
  return withMaterialVerificationScope(materials.db, materials.projectId, () =>
    projectJoin(derive(materials, sourceVersion(value.observation), sourceVersion(value.reference), value.rule), page, null));
}

export async function saveAnalysisTableJoin(materials: KernelMaterials, input: unknown, assertWritable: () => void) {
  const value = kernelRecord(input, [...RECIPE_FIELDS, "confirmationDigest"]);
  kernelSha(value.confirmationDigest);
  const observation = sourceVersion(value.observation);
  const reference = sourceVersion(value.reference);
  const joined = withMaterialVerificationScope(materials.db, materials.projectId, () =>
    derive(materials, observation, reference, value.rule));
  return intakeJoin(materials, joined, value.confirmationDigest, assertWritable);
}

function intakeJoin(
  materials: KernelMaterials,
  { plan, provenance, confirmationDigest }: ReturnType<typeof derive>,
  confirmedDigest: string,
  assertWritable: () => void,
) {
  if (plan.status === "conflict") agentFail("table_join_duplicate_reference_key");
  if (plan.outputCsv === null) agentFail("table_join_output_limit");
  if (confirmationDigest === null || confirmationDigest !== confirmedDigest) agentFail("source_changed");

  const observation = versionOf(provenance.observation);
  const reference = versionOf(provenance.reference);
  return materials.intakeAnalysisTableJoin(plan.outputCsv, provenance, confirmationDigest, () => {
    assertWritable();
    if (kernelHash(origin(observation, materials.read(observation))) !== kernelHash(provenance.observation) ||
        kernelHash(origin(reference, materials.read(reference))) !== kernelHash(provenance.reference))
      agentFail("source_changed");
  });
}

function storedJoin(materials: KernelMaterials, version: SourceVersion) {
  const output = materials.read(version);
  const stored = output.material.tableJoin;
  if (!stored) agentFail("table_join_not_derived");
  const joined = derive(materials, versionOf(stored.observation), versionOf(stored.reference), stored.rule);
  if (joined.confirmationDigest !== joinDigest(materials.projectId, stored, output.material.original.digest) ||
      joined.plan.outputCsv !== exactCsv(output))
    throw new KernelFault("corrupt_state");
  return { joined, output: describe(version, output) };
}

export function readAnalysisTableJoin(materials: KernelMaterials, input: unknown) {
  const value = kernelRecord(input, ["artifactId", "revisionId", ...PAGE_FIELDS]);
  const version = sourceVersion({ artifactId: value.artifactId, revisionId: value.revisionId });
  const page = pageOf(value);
  return withMaterialVerificationScope(materials.db, materials.projectId, () => {
    const { joined, output } = storedJoin(materials, version);
    return projectJoin(joined, page, output);
  });
}

function withResultJoin<T>(
  materials: KernelMaterials,
  resultRef: unknown,
  read: (baseline: ReturnType<typeof derive>, result: ResultsSourceRef, source: ResultsSourceProjection) => T,
) {
  return withReadSnapshot(materials.db, () =>
    withMaterialVerificationScope(materials.db, materials.projectId, () => {
      const source = new KernelResults(materials.db, materials.projectId).verifiedSource(resultRef);
      return read(storedJoin(materials, versionOf(source.ref.input)).joined, source.ref, source);
    }));
}

function newerReferenceVersions(materials: KernelMaterials, reference: SourceVersion) {
  const artifact = materials.registeredArtifact(reference.artifactId);
  const descendants = new Set([reference.revisionId]);
  return artifact.revisions.flatMap((revision, index) => {
    if (!revision.parentRevisionId || !descendants.has(revision.parentRevisionId)) return [];
    descendants.add(revision.id);
    return revision.managedMaterial ? [{
      artifactId: artifact.id, revisionId: revision.id, version: index + 1,
      name: revision.managedMaterial.name, current: revision.id === artifact.activeRevisionId,
    }] : [];
  });
}

function referenceWithVersion(materials: KernelMaterials, reference: ReturnType<typeof describe>) {
  const artifact = materials.registeredArtifact(reference.artifactId);
  const index = artifact.revisions.findIndex(revision => revision.id === reference.revisionId);
  if (index < 0) throw new KernelFault("corrupt_state");
  return { ...reference, version: index + 1 };
}

/** Resolve both canonical outputs and report the relationship used by reanalysis and comparison. */
export function inspectAnalysisTableJoinRelation(materials: KernelMaterials, oldVersion: SourceVersion, newVersion: SourceVersion) {
  return resolveAnalysisTableJoinRelation(materials, oldVersion, newVersion).relation;
}

export function resolveAnalysisTableJoinRelation(materials: KernelMaterials, oldVersion: SourceVersion, newVersion: SourceVersion) {
  return withReadSnapshot(materials.db, () => withMaterialVerificationScope(materials.db, materials.projectId, () => {
    const old = storedJoin(materials, sourceVersion(oldVersion));
    const next = storedJoin(materials, sourceVersion(newVersion));
    const oldReference = referenceWithVersion(materials, old.joined.reference);
    const nextReference = referenceWithVersion(materials, next.joined.reference);
    const differences: ("observation" | "rule" | "reference_artifact" | "reference_version")[] = [];
    if (old.joined.observation.artifactId !== next.joined.observation.artifactId ||
        old.joined.observation.revisionId !== next.joined.observation.revisionId) differences.push("observation");
    // Exact column names are significant to the CSV join and are not NFC-normalized.
    if (JSON.stringify(old.joined.provenance.rule) !== JSON.stringify(next.joined.provenance.rule)) differences.push("rule");
    if (oldReference.artifactId !== nextReference.artifactId) differences.push("reference_artifact");
    else if (!newerReferenceVersions(materials, oldReference).some(version => version.revisionId === nextReference.revisionId))
      differences.push("reference_version");
    const relation = {
      old: { output: old.output, observation: old.joined.observation, reference: oldReference },
      next: { output: next.output, observation: next.joined.observation, reference: nextReference },
      differences,
    };
    return { relation, oldJoin: old.joined.plan, nextJoin: next.joined.plan };
  }));
}

function withDescriptiveResultJoin<T>(
  materials: KernelMaterials,
  resultRef: unknown,
  read: (baseline: ReturnType<typeof derive>, source: ResultsSourceProjection) => T,
) {
  return withResultJoin(materials, resultRef, (baseline, ref, source) => {
    const results = new KernelResults(materials.db, materials.projectId);
    const run = results.runs.read(ref.runId);
    if (run.status !== "completed" || source.status !== "completed" || source.coverage.unprocessedRows !== 0 || ref.sourceKind !== "analysis-job" ||
        ref.output.name !== "statistics.json" || source.method.id !== "descriptive-statistics" ||
        source.method.version !== "2.0.0" || run.scope.workflow?.kind !== "analysis" ||
        run.scope.workflow.config.backend !== "trusted_statistics" || run.scope.workflow.config.format !== "csv" ||
        results.executionBackend(source) !== "sestina-fixed-statistics/1.0.0")
      agentFail("unsupported_schema");
    return read(baseline, source);
  });
}

export function analysisTableJoinAnalysisChoices(materials: KernelMaterials, input: unknown) {
  const { resultRef } = kernelRecord(input, ["resultRef"]);
  return withDescriptiveResultJoin(materials, resultRef, (baseline, source) => {
    const newer = new Set(newerReferenceVersions(materials, baseline.reference).map(version => version.revisionId));
    type RelationSide = ReturnType<typeof inspectAnalysisTableJoinRelation>["next"];
    const versions: (RelationSide["output"] & { reference: RelationSide["reference"] })[] = [];
    const unavailable: { artifactId: string; revisionId: string; name: string; reason: string }[] = [];
    for (const artifact of materials.list().artifacts) {
      for (const revision of artifact.revisions) {
        const provenance = revision.managedMaterial?.tableJoin;
        if (provenance?.observation.artifactId !== baseline.observation.artifactId ||
            provenance.observation.revisionId !== baseline.observation.revisionId ||
            provenance.reference.artifactId !== baseline.reference.artifactId || !newer.has(provenance.reference.revisionId) ||
            JSON.stringify(provenance.rule) !== JSON.stringify(baseline.provenance.rule)) continue;
        const table = { artifactId: artifact.id, revisionId: revision.id };
        const name = revision.managedMaterial?.name ?? artifact.title;
        if (artifact.tombstone) {
          unavailable.push({ ...table, name, reason: "material_unavailable" });
          continue;
        }
        try {
          const relation = inspectAnalysisTableJoinRelation(materials, versionOf(source.ref.input), table);
          if (!relation.differences.length) versions.push({ ...relation.next.output, reference: relation.next.reference });
        } catch (error) {
          if (error instanceof MaterialFault) unavailable.push({ ...table, name, reason: error.reasons[0] ?? "material_unavailable" });
          else if (error instanceof AgentFault || error instanceof KernelFault) unavailable.push({ ...table, name, reason: error.code });
          else throw error;
        }
      }
    }
    return { versions, unavailable };
  });
}

export function analysisTableJoinAnalysisReuse(materials: KernelMaterials, input: unknown) {
  const value = kernelRecord(input, ["resultRef", "table"]);
  const table = sourceVersion(value.table);
  return withDescriptiveResultJoin(materials, value.resultRef, (_baseline, source) => {
    const relation = inspectAnalysisTableJoinRelation(materials, versionOf(source.ref.input), table);
    if (relation.differences.length) agentFail("relation_mismatch");
    return { table, format: "csv" as const, backend: "trusted_statistics" as const, method: source.method, dataDictionary: source.dataDictionary };
  });
}

export function analysisTableJoinReferenceChoices(materials: KernelMaterials, input: unknown) {
  const { resultRef } = kernelRecord(input, ["resultRef"]);
  return withResultJoin(materials, resultRef, (baseline) => ({
    versions: newerReferenceVersions(materials, baseline.reference),
  }));
}

function deriveReferenceImpact(
  materials: KernelMaterials,
  baseline: ReturnType<typeof derive>,
  ref: ResultsSourceRef,
  referenceRevisionId: unknown,
) {
  kernelId(referenceRevisionId, "rrev_");
  const replacement = newerReferenceVersions(materials, baseline.reference).find(
    (version) => version.revisionId === referenceRevisionId,
  );
  if (!replacement) agentFail("table_join_reference_not_newer");
  const revised = derive(materials, versionOf(baseline.observation), versionOf(replacement), baseline.provenance.rule);
  if (revised.plan.status === "conflict") agentFail("table_join_duplicate_reference_key");
  const confirmationDigest = revised.confirmationDigest === null ? null : kernelHash({
    kind: "replace_table_join_reference", ref,
    baseline: baseline.confirmationDigest, revised: revised.confirmationDigest,
  });
  return { revised, confirmationDigest };
}

type ImpactRow = AnalysisTableJoinPlan["rows"][number];

function rowChange(before: ImpactRow, after: ImpactRow) {
  if (before.observationRecord !== after.observationRecord || before.key !== after.key)
    throw new KernelFault("corrupt_state");
  if (before.attachedValues === null) return after.attachedValues === null ? "unchanged" : "gained";
  if (after.attachedValues === null) return "lost";
  const nextValues = after.attachedValues;
  return before.attachedValues.every((value, index) => value === nextValues[index]) ? "unchanged" : "changed";
}

export function previewAnalysisTableJoinReferenceImpact(materials: KernelMaterials, input: unknown) {
  const value = kernelRecord(input, ["resultRef", "referenceRevisionId", "offset", "limit", "rowFilter", "detail"]);
  const offset = boundedInteger(value.offset === undefined ? 0 : value.offset, 0, ANALYSIS_LIMITS.maxRows);
  const limit = boundedInteger(value.limit === undefined ? 10 : value.limit, 1, 20);
  const rowFilter = value.rowFilter === undefined ? "changed" : value.rowFilter;
  if (rowFilter !== "changed" && rowFilter !== "unchanged" && rowFilter !== "all")
    throw new KernelFault("invalid_record");
  return withResultJoin(materials, value.resultRef, (baseline, ref) => {
    const { revised, confirmationDigest } = deriveReferenceImpact(materials, baseline, ref, value.referenceRevisionId);
    const observationRows = baseline.plan.rows.length;
    if (revised.plan.rows.length !== observationRows) throw new KernelFault("corrupt_state");
    const counts = { observationRows, gained: 0, lost: 0, changed: 0, unchanged: 0 };
    const columns = baseline.provenance.rule.columns.map(column => column.outputColumn);
    const side = (row: ImpactRow) => ({
      referenceRecord: row.referenceRecord,
      values: row.attachedValues?.map(cell => displayTableJoinCell(cell, 128)) ?? null,
    });
    const rows = [];
    let rowTotal = 0;
    for (const before of baseline.plan.rows) {
      const after = revised.plan.rows[before.observationRecord - 1];
      if (!after) throw new KernelFault("corrupt_state");
      const change = rowChange(before, after);
      counts[change]++;
      if ((rowFilter === "changed" && change === "unchanged") || (rowFilter === "unchanged" && change !== "unchanged"))
        continue;
      if (rowTotal >= offset && rows.length < limit) rows.push({
        observationRecord: before.observationRecord,
        key: displayTableJoinCell(before.key, 128), change, before: side(before), after: side(after),
      });
      rowTotal++;
    }
    let detail = null;
    if (value.detail !== undefined) {
      const selection = kernelRecord(value.detail, ["observationRecord", "column"]);
      const observationRecord = boundedInteger(selection.observationRecord, 1, observationRows);
      const column = boundedInteger(selection.column, 0, columns.length - 1);
      detail = {
        observationRecord, column,
        before: baseline.plan.rows[observationRecord - 1]?.attachedValues?.[column] ?? null,
        after: revised.plan.rows[observationRecord - 1]?.attachedValues?.[column] ?? null,
      };
    }
    return {
      observation: baseline.observation, oldReference: baseline.reference, newReference: revised.reference,
      columns, counts, rows, rowTotal, offset, rowFilter, confirmationDigest, detail,
    };
  });
}

export async function saveAnalysisTableJoinReferenceImpact(
  materials: KernelMaterials,
  input: unknown,
  assertWritable: () => void,
) {
  const value = kernelRecord(input, ["resultRef", "referenceRevisionId", "confirmationDigest"]);
  kernelSha(value.confirmationDigest);
  const { revised, confirmationDigest, resultRef } = withResultJoin(materials, value.resultRef, (baseline, ref) => ({
    ...deriveReferenceImpact(materials, baseline, ref, value.referenceRevisionId), resultRef: ref,
  }));
  if (revised.confirmationDigest === null) agentFail("table_join_output_limit");
  if (confirmationDigest !== value.confirmationDigest) agentFail("source_changed");
  return intakeJoin(materials, revised, revised.confirmationDigest, () => {
    assertWritable();
    new KernelResults(materials.db, materials.projectId).verifiedSource(resultRef);
  });
}
