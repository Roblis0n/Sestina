import { ANALYSIS_LIMITS } from "./kernel/analysis-workflow.js";
import { KernelFault, kernelId, kernelInteger, kernelRecord, kernelSha, kernelText } from "./kernel/records.js";
import {
  parseAnalysisTableJoinRule,
  type AnalysisTableJoinCounts,
  type AnalysisTableJoinRule,
} from "./analysis-table-join.js";

export interface AnalysisTableJoinSource {
  readonly artifactId: string;
  readonly revisionId: string;
  readonly candidateId: string;
  readonly originalDigest: string;
  readonly parsedDigest: string;
  readonly indexDigest: string;
  readonly parser: string;
  readonly privacyVersion: number;
}

export interface AnalysisTableJoinProvenance {
  readonly schemaVersion: "1.0.0";
  readonly kind: "exact_text_many_to_one_left";
  readonly observation: AnalysisTableJoinSource;
  readonly reference: AnalysisTableJoinSource;
  readonly rule: AnalysisTableJoinRule;
  readonly counts: AnalysisTableJoinCounts;
  /** In output order. Entry i describes body record i + 1 in both output and observation. */
  readonly referenceRecords: readonly (number | null)[];
}

function parseSource(input: unknown): AnalysisTableJoinSource {
  const source = kernelRecord(input, [
    "artifactId", "revisionId", "candidateId", "originalDigest", "parsedDigest",
    "indexDigest", "parser", "privacyVersion",
  ]);
  kernelId(source.artifactId, "rart_");
  kernelId(source.revisionId, "rrev_");
  kernelText(source.candidateId, 80);
  if (!/^mat_[a-f0-9]{32}$/u.test(source.candidateId)) throw new KernelFault("invalid_record");
  kernelSha(source.originalDigest);
  kernelSha(source.parsedDigest);
  kernelSha(source.indexDigest);
  kernelText(source.parser, 160);
  kernelInteger(source.privacyVersion);
  return source as unknown as AnalysisTableJoinSource;
}

export function parseAnalysisTableJoinProvenance(
  input: unknown,
  parents: readonly string[] | undefined,
): AnalysisTableJoinProvenance {
  const join = kernelRecord(input, [
    "schemaVersion", "kind", "observation", "reference", "rule", "counts", "referenceRecords",
  ]);
  const observation = parseSource(join.observation);
  const reference = parseSource(join.reference);
  if (
    join.schemaVersion !== "1.0.0" || join.kind !== "exact_text_many_to_one_left" ||
    observation.candidateId === reference.candidateId ||
    (observation.artifactId === reference.artifactId && observation.revisionId === reference.revisionId) ||
    parents?.length !== 2 || parents[0] !== observation.candidateId || parents[1] !== reference.candidateId
  ) throw new KernelFault("invalid_record");

  const rule = parseAnalysisTableJoinRule(join.rule);
  if (new Set(rule.columns.map(column => column.outputColumn)).size !== rule.columns.length)
    throw new KernelFault("invalid_record");
  const countKeys = ["observationRows", "referenceRows", "matchedRows", "unmatchedRows", "emptyKeyRows", "unusedReferenceRows"];
  const rawCounts = kernelRecord(join.counts, countKeys);
  for (const key of countKeys) {
    const count = rawCounts[key];
    kernelInteger(count, 0);
    if (count > ANALYSIS_LIMITS.maxRows) throw new KernelFault("invalid_record");
  }
  const counts = rawCounts as unknown as AnalysisTableJoinCounts;
  const referenceRecords = join.referenceRecords;
  if (!Array.isArray(referenceRecords) || referenceRecords.length !== counts.observationRows ||
      counts.matchedRows + counts.unmatchedRows + counts.emptyKeyRows !== counts.observationRows)
    throw new KernelFault("invalid_record");
  const usedReferences = new Set<number>();
  let matched = 0;
  for (const record of referenceRecords) {
    if (record === null) continue;
    kernelInteger(record);
    if (record > counts.referenceRows) throw new KernelFault("invalid_record");
    usedReferences.add(record);
    matched++;
  }
  if (matched !== counts.matchedRows || counts.referenceRows - usedReferences.size !== counts.unusedReferenceRows)
    throw new KernelFault("invalid_record");
  return { schemaVersion: "1.0.0", kind: "exact_text_many_to_one_left", observation, reference, rule, counts, referenceRecords };
}
