import {
  agentFail,
  kernelHash,
  kernelRecord,
  kernelSha,
  parseAnalysisMethod,
  previewAnalysisData,
  prepareAnalysisData,
  ANALYSIS_LIMITS,
  type AgentScope,
} from "@sestina/research";
import { KernelMaterials } from "./kernel-materials.js";
import type { StorageDatabase } from "@sestina/storage";
const CSV_PARSER = "csv-parse/6.1.0+sestina/1";
const CSV_HEADER_NOTE =
  "CSV record numbers include the first record; fields use 1-based column positions. Header semantics are not inferred.";
/** Reconstruct only CSV fields represented in the complete authorized source index.
 * Parsed CSV text is a field stream, not the original CSV. Its representation
 * version and separate snapshot digest are bound into the execution identity. */
export function executionSnapshot(
  source: ReturnType<KernelMaterials["read"]>,
  format: string,
): string {
  if (format !== "csv" || source.material.parser !== CSV_PARSER) {
    if (
      source.material.availability !== "parsed" ||
      source.fragments.some((f) => f.locator.kind !== "text")
    )
      agentFail("source_parse_incomplete");
    return source.text;
  }
  if (
    !["parsed", "partial"].includes(source.material.availability) ||
    source.material.gaps.some((gap) => gap !== CSV_HEADER_NOTE)
  )
    agentFail("source_parse_incomplete");
  const rows: string[][] = [];
  for (const fragment of source.fragments) {
    const { kind, record, field, start, end } = fragment.locator;
    if (
      kind !== "csv" ||
      record === undefined ||
      field === undefined ||
      !/^[1-9]\d*$/.test(field) ||
      record > ANALYSIS_LIMITS.maxRows + 1 ||
      record > rows.length + 1 ||
      Number(field) > 128
    )
      agentFail("source_parse_incomplete");
    const row = (rows[record - 1] ??= []);
    if (Number(field) !== row.length + 1) agentFail("source_parse_incomplete");
    row.push(source.text.slice(start, end));
  }
  if (!rows.length || rows.some((row) => row.length !== rows[0]?.length))
    agentFail("source_parse_incomplete");
  return (
    rows
      .map((row) =>
        row.map((value) => `"${value.replaceAll('"', '""')}"`).join(","),
      )
      .join("\n") + "\n"
  );
}

export function previewAnalysisPreparationSource(
  source: ReturnType<KernelMaterials["read"]>,
  input: {
    artifactId: string;
    revisionId: string;
    format: string;
    method?: unknown;
  },
) {
  const ref = {
    artifactId: input.artifactId,
    revisionId: input.revisionId,
    digest: source.material.parsed.digest,
    originalDigest: source.material.original.digest,
    parser: source.material.parser,
  };
  let text: string;
  try {
    text = executionSnapshot(source, input.format);
  } catch {
    return {
      source: ref,
      preview: {
        ...previewAnalysisData("", input.format),
        status: "invalid" as const,
        reason: "source_parse_incomplete",
        readStatus: "incomplete" as const,
        inputRows: null,
      },
      prepared: null,
      confirmationDigest: null,
      preparedSnapshotDigest: null,
    };
  }
  const preview = previewAnalysisData(text, input.format);
  const method =
    input.method === undefined ? null : parseAnalysisMethod(input.method);
  const prepared =
    (method?.id === "welch-two-sample" || method?.version === "2.0.0") && preview.status === "ready"
      ? prepareAnalysisData(text, input.format, method)
      : null;
  const preparedSnapshotDigest =
    prepared?.status === "ready" ? prepared.snapshotDigest : null;
  const confirmationDigest =
    preparedSnapshotDigest === null
      ? null
      : kernelHash({
          version: "1.0.0",
          source: ref,
          format: input.format,
          method,
          snapshotDigest: preparedSnapshotDigest,
        });
  return {
    source: ref,
    preview,
    prepared,
    confirmationDigest,
    preparedSnapshotDigest,
  };
}
/** Recheck the same immutable input/rules at creation, grant and dispatch. */
export function verifyAnalysisPreparation(
  db: StorageDatabase,
  projectId: string,
  scope: AgentScope,
) {
  if (scope.workflow?.kind !== "analysis") return;
  const config = scope.workflow.config,
    method = parseAnalysisMethod(config.method);
  if (method.id !== "welch-two-sample" && method.version !== "2.0.0") return;
  const frozen = kernelRecord(config.preparation, [
    "version",
    "confirmationDigest",
    "sourceDigest",
    "snapshotDigest",
  ]);
  if (frozen.version !== "1.0.0") agentFail("invalid_record");
  for (const key of ["confirmationDigest", "sourceDigest", "snapshotDigest"])
    kernelSha(frozen[key]);
  const [artifactId = "", revisionId = ""] = String(config.sourceKey).split(
    ":",
  );
  const material =
    scope.materials.find(
      (m) => m.artifactId === artifactId && m.revisionId === revisionId,
    ) ?? agentFail("permission_denied");
  const source = new KernelMaterials(db, projectId).read({
    artifactId,
    revisionId,
  });
  if (
    source.fragments.length !== material.fragmentIds.length ||
    source.fragments.some((f) => !material.fragmentIds.includes(f.id))
  )
    agentFail("source_parse_incomplete");
  const actual = previewAnalysisPreparationSource(source, {
    artifactId,
    revisionId,
    format: String(config.format),
    method,
  });
  if (
    actual.confirmationDigest === null ||
    actual.confirmationDigest !== frozen.confirmationDigest ||
    actual.source.digest !== frozen.sourceDigest ||
    actual.preparedSnapshotDigest !== frozen.snapshotDigest
  )
    agentFail("source_changed");
  return actual;
}
