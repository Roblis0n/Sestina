import { agentFail, agentId, agentInt } from "./agent.js";
import { kernelId, kernelRecord, kernelText } from "./records.js";
import { parseResultsSourceRef, type ResultsSourceRef } from "./results.js";
import type { OpinionAuthorVersionRef } from "./opinion-author-links.js";

export interface ManuscriptMappingReference {
  artifactId: string;
  revisionId: string;
  version: number;
  record: number | null;
}

export interface ManuscriptMappingBasis {
  version: OpinionAuthorVersionRef;
  sectionId: string;
  blockId: string;
  mapping: {
    key: string;
    before: string | null;
    after: string | null;
    oldReference: ManuscriptMappingReference;
    newReference: ManuscriptMappingReference;
  };
  observation: {
    artifactId: string;
    revisionId: string;
    record: number;
    csvLine: number | null;
    value: number | null;
    group: string | null;
    status: "included" | "missing_value" | "duplicate";
    referenceRecord: number | null;
  };
  oldSourceRef: ResultsSourceRef;
  newSourceRef: ResultsSourceRef;
}

function reference(input: unknown): ManuscriptMappingReference {
  const v = kernelRecord(input, ["artifactId", "revisionId", "version", "record"]);
  kernelId(v.artifactId, "rart_"); kernelId(v.revisionId, "rrev_");
  agentInt(v.version); if (v.version < 1) agentFail("invalid_record");
  if (v.record !== null) { agentInt(v.record); if (v.record < 1) agentFail("invalid_record"); }
  return { artifactId: v.artifactId, revisionId: v.revisionId, version: v.version, record: v.record };
}

export function parseManuscriptMappingBasis(input: unknown): ManuscriptMappingBasis {
  const v = kernelRecord(input, ["version", "sectionId", "blockId", "mapping", "observation", "oldSourceRef", "newSourceRef"]);
  const version = kernelRecord(v.version, ["manuscriptId", "draftId", "artifactId", "revisionId", "receiptId"]);
  kernelId(version.manuscriptId, "rman_"); agentId(version.draftId); kernelId(version.artifactId, "rart_");
  kernelId(version.revisionId, "rrev_"); kernelId(version.receiptId, "rrcp_");
  agentId(v.sectionId); agentId(v.blockId);
  const mapping = kernelRecord(v.mapping, ["key", "before", "after", "oldReference", "newReference"]);
  kernelText(mapping.key, 4096); if (mapping.before !== null) kernelText(mapping.before, 4096, true);
  if (mapping.after !== null) kernelText(mapping.after, 4096, true);
  const oldReference = reference(mapping.oldReference), newReference = reference(mapping.newReference);
  const observation = kernelRecord(v.observation, ["artifactId", "revisionId", "record", "csvLine", "value", "group", "status", "referenceRecord"]);
  kernelId(observation.artifactId, "rart_"); kernelId(observation.revisionId, "rrev_");
  agentInt(observation.record); if (observation.record < 1) agentFail("invalid_record");
  if (observation.csvLine !== null) { agentInt(observation.csvLine); if (observation.csvLine < 2) agentFail("invalid_record"); }
  if (observation.value !== null && (typeof observation.value !== "number" || !Number.isFinite(observation.value))) agentFail("invalid_record");
  if (observation.group !== null) kernelText(observation.group, 4096, true);
  if (!["included", "missing_value", "duplicate"].includes(String(observation.status))) agentFail("invalid_record");
  if (observation.referenceRecord !== null) { agentInt(observation.referenceRecord); if (observation.referenceRecord < 1) agentFail("invalid_record"); }
  const oldSourceRef = parseResultsSourceRef(v.oldSourceRef), newSourceRef = parseResultsSourceRef(v.newSourceRef);
  if (oldSourceRef.projectId !== newSourceRef.projectId || oldReference.artifactId !== newReference.artifactId ||
      oldReference.revisionId === newReference.revisionId || mapping.before === mapping.after ||
      observation.referenceRecord !== newReference.record || (observation.status === "included") !== (observation.value !== null && observation.status !== "duplicate")) agentFail("relation_mismatch");
  return { version: version as unknown as OpinionAuthorVersionRef, sectionId: v.sectionId, blockId: v.blockId,
    mapping: { key: mapping.key, before: mapping.before, after: mapping.after, oldReference, newReference },
    observation: observation as unknown as ManuscriptMappingBasis["observation"], oldSourceRef, newSourceRef };
}
