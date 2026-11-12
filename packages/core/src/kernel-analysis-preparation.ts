import {
  agentFail,
  kernelHash,
  kernelBytesHash,
  kernelText,
  parseAnalysisMethod,
  parseAnalysisPreparationCommitment,
  previewAnalysisData,
  prepareAnalysisData,
  prepareOlsCommonSampleData,
  ANALYSIS_LIMITS,
  type AgentScope,
  type AnalysisMethod,
  type AnalysisMethodOls,
  type AnalysisPreparationCommitment,
  type OlsCommonSampleAgreement,
  type OlsCommonSampleOrigin,
} from "@sestina/research";
import { KernelMaterials } from "./kernel-materials.js";
import type { StorageDatabase } from "@sestina/storage";
import type { KernelRuns } from "./kernel-runs.js";
import { verifyOlsCommonOrigins } from "./kernel-analysis-comparison-origins.js";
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

export interface OlsCommonSamplePreview {
  schemaVersion:"1.0.0";
  status:"ready"|"empty";
  source:OlsCommonSampleAgreement["source"];
  labels:[string,string];
  methods:[AnalysisMethodOls,AnalysisMethodOls];
  relation:{status:"same"|"different";leftCount:number;rightCount:number;commonCount:number;leftOnlyCount:number;rightOnlyCount:number};
  estimability:{status:"estimable"|"not_estimable";reason:string|null}[];
  ruleDifferences:{field:string;leftMarkers:string[];rightMarkers:string[]}[];
  agreementDigest:string;
  commitments:[AnalysisPreparationCommitment|null,AnalysisPreparationCommitment|null];
  models:{originalValidRows:number;ownMissingExcludedRows:number;commonExcludedRows:number;finalRows:number;missingByField:Readonly<Record<string,number>>}[];
}

/** The complete records stay inside Kernel preparation artifacts; the public
 * preview returns only counts, conditions, digests and the two commitments. */
function deriveOlsCommonSampleSource(
  source: ReturnType<KernelMaterials["read"]>,
  input:{artifactId:string;revisionId:string;format:string;methods:unknown;labels:unknown;origins?:[OlsCommonSampleOrigin,OlsCommonSampleOrigin]},
) {
  if (!Array.isArray(input.methods) || input.methods.length !== 2 || !Array.isArray(input.labels) || input.labels.length !== 2 || !["json","csv"].includes(input.format)) agentFail("invalid_record");
  input.labels.forEach(label=>{kernelText(label,512);});
  const methods=input.methods.map(parseAnalysisMethod);
  if (methods.some(method=>method.id!=="ols-hc3")) agentFail("invalid_record");
  const snapshot=executionSnapshot(source,input.format);
  const pair=prepareOlsCommonSampleData(snapshot,input.format,methods as [AnalysisMethod,AnalysisMethod]);
  const sourceIdentity={artifactId:input.artifactId,revisionId:input.revisionId,digest:source.material.parsed.digest,originalDigest:source.material.original.digest,parser:source.material.parser,format:input.format,inputSnapshotDigest:kernelBytesHash(snapshot)};
  const agreement:OlsCommonSampleAgreement={schemaVersion:"1.0.0",source:sourceIdentity,labels:input.labels as [string,string],methods:methods as [AnalysisMethodOls,AnalysisMethodOls],originalSnapshotDigests:pair.originalSnapshotDigests,recordDigests:pair.recordDigests,commonRecordsDigest:pair.commonRecordsDigest,...(input.origins ? {origins:input.origins} : {})};
  const [left,right]=agreement.methods;
  const sharedFields=[left.variables.outcome,...left.variables.predictors].filter(field=>[right.variables.outcome,...right.variables.predictors].includes(field));
  const ruleDifferences=sharedFields.flatMap(field=>{
    const leftMarkers=left.preparation.missingMarkers[field] ?? [],rightMarkers=right.preparation.missingMarkers[field] ?? [];
    return kernelHash(leftMarkers)===kernelHash(rightMarkers) ? [] : [{field,leftMarkers,rightMarkers}];
  });
  const agreementDigest=kernelHash(agreement);
  const commitment=(side:0|1):AnalysisPreparationCommitment|null=>{
    if (pair.status === "empty") return null;
    const snapshotDigest=pair.prepared[side].snapshotDigest;
    if (!snapshotDigest) return agentFail("invalid_record");
    return {version:"2.0.0",confirmationDigest:kernelHash({version:"2.0.0",agreementDigest,side,snapshotDigest}),
      sourceDigest:sourceIdentity.digest,snapshotDigest,commonSample:{agreement,agreementDigest,side}};
  };
  const commitments:[AnalysisPreparationCommitment|null,AnalysisPreparationCommitment|null]=[commitment(0),commitment(1)];
  const models=pair.prepared.map(item=>{
    const ols=item.ols;
    if (ols?.originalValidRows===undefined || ols.commonExcludedRows===undefined) return agentFail("invalid_record");
    return {originalValidRows:ols.originalValidRows,ownMissingExcludedRows:ols.jointExcludedRows,commonExcludedRows:ols.commonExcludedRows,finalRows:ols.validRows,missingByField:ols.missingByField};
  });
  return {pair,view:{schemaVersion:"1.0.0" as const,status:pair.status,source:sourceIdentity,labels:agreement.labels,methods:agreement.methods,relation:pair.relation,estimability:pair.estimability,ruleDifferences,agreementDigest,commitments,models}};
}
export function previewOlsCommonSampleSource(
  source:ReturnType<KernelMaterials["read"]>,
  input:{artifactId:string;revisionId:string;format:string;methods:unknown;labels:unknown;origins?:[OlsCommonSampleOrigin,OlsCommonSampleOrigin]},
):OlsCommonSamplePreview {return deriveOlsCommonSampleSource(source,input).view;}

/** Re-derive both models and the intersection on every create, grant and use. */
export function previewAnalysisPreparationForCommitment(
  source:ReturnType<KernelMaterials["read"]>,
  input:{artifactId:string;revisionId:string;format:string;method:AnalysisMethod},
  commitmentInput:unknown,
) {
  const commitment=parseAnalysisPreparationCommitment(commitmentInput,input.method);
  if (commitment.version === "1.0.0") return previewAnalysisPreparationSource(source,input);
  const {agreement,side}=commitment.commonSample;
  const derived=deriveOlsCommonSampleSource(source,{...input,methods:agreement.methods,labels:agreement.labels,...(agreement.origins ? {origins:agreement.origins} : {})});
  const expected=derived.view.commitments[side];
  if (!expected || kernelHash(expected)!==kernelHash(commitment)) agentFail("source_changed");
  const prepared=derived.pair.prepared[side];
  return {source:{artifactId:input.artifactId,revisionId:input.revisionId,digest:source.material.parsed.digest,originalDigest:source.material.original.digest,parser:source.material.parser},
    prepared,confirmationDigest:commitment.confirmationDigest,preparedSnapshotDigest:prepared.snapshotDigest};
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
    (method?.id === "welch-two-sample" || method?.id === "ols-hc3" || method?.version === "2.0.0") && preview.status === "ready"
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
  runs?: KernelRuns,
) {
  if (scope.workflow?.kind !== "analysis") return;
  const config = scope.workflow.config,
    method = parseAnalysisMethod(config.method);
  if (method.id !== "welch-two-sample" && method.id !== "ols-hc3" && method.version !== "2.0.0") return;
  const frozen = parseAnalysisPreparationCommitment(config.preparation,method);
  if (frozen.version==="2.0.0" && frozen.commonSample.agreement.origins) {
    if (!runs) agentFail("result_unproven");
    verifyOlsCommonOrigins(runs,frozen.commonSample.agreement.origins);
  }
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
  const approvedFragmentIds = new Set(material.fragmentIds);
  if (
    source.fragments.length !== material.fragmentIds.length ||
    approvedFragmentIds.size !== material.fragmentIds.length ||
    source.fragments.some((f) => !approvedFragmentIds.has(f.id))
  )
    agentFail("source_parse_incomplete");
  const actual = previewAnalysisPreparationForCommitment(source, {
    artifactId,
    revisionId,
    format: String(config.format),
    method,
  },frozen);
  if (
    actual.confirmationDigest === null ||
    actual.confirmationDigest !== frozen.confirmationDigest ||
    actual.source.digest !== frozen.sourceDigest ||
    actual.preparedSnapshotDigest !== frozen.snapshotDigest
  )
    agentFail("source_changed");
  return actual;
}
