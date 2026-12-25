import { expect, it } from "vitest";
import { parseOpinionAuthorFact } from "../../packages/research/src/kernel/opinion-author-links.js";
import { decodeOpinionSupplementaryGroupFact } from "../../apps/research-room/client/src/api/opinions-dto.js";

const suffix = "0".repeat(26), digest = "f".repeat(64);
const ref = (runId: string) => ({
  schemaVersion: "1.0.0", sourceKind: "analysis-job", projectId: "project", runId,
  jobAttemptId: "attempt", ownerTaskId: "task", ownerAgentId: "agent", goalRevision: 1, grantRevision: 1,
  executionIdentity: digest, manifestDigest: digest, inputSnapshotDigest: digest, methodDigest: digest,
  input: { artifactId: "table", revisionId: runId, digest, originalDigest: digest, parser: "csv" },
  output: { candidateId: "statistics-" + runId, name: "statistics.json", digest, bytes: 123 },
});
const fact = { kind: "supplementary_group_comparison",
  version: { manuscriptId: "rman_" + suffix, draftId: "draft", artifactId: "rart_" + suffix, revisionId: "rrev_" + suffix, receiptId: "rrcp_" + suffix },
  sectionId: "results", blockId: "wording", originalItemId: "root", group: { kind: "group", group: "站点" },
  oldSourceRef: ref("prior"), newSourceRef: ref("later"), before: { effectiveRows: 1, mean: 0 }, after: { effectiveRows: 0, mean: null } };

it("retains distinct run identities and distinguishes zero from no effective observations", () => {
  expect(parseOpinionAuthorFact(fact)).toEqual(fact);
  expect(decodeOpinionSupplementaryGroupFact(fact)).toEqual(fact);
});
it("binds a derived mean to the original denominator, confirmed input and managed result", () => {
  const unit = { kind: "analysis_units", version: fact.version, sectionId: "results", blockId: "observations",
    sourceRef: ref("primary"), group: { kind: "overall", group: null }, referenceVersion: 2,
    confirmationDigest: digest, subjectField: "site", effectiveRows: 3, distinctSubjects: 2, recordMean: 4,
    supplement: { candidateId: "result", digest, subjectMean: 5, difference: 1 } };
  expect(parseOpinionAuthorFact(unit)).toEqual(unit);
  for (const bad of [{ distinctSubjects: null }, { distinctSubjects: 4 }, { subjectField: null }, { confirmationDigest: "" },
    { via: ref("primary") }, { group: { kind: "overall", group: "named" } }, { effectiveRows: 0 },
    { supplement: { ...unit.supplement, subjectMean: Infinity } }]) expect(() => parseOpinionAuthorFact({ ...unit, ...bad })).toThrow();
});
it("rejects the wrong project, a repeated run and inconsistent sample summaries", () => {
  for (const bad of [{ newSourceRef: { ...fact.newSourceRef, projectId: "other" } }, { newSourceRef: fact.oldSourceRef },
    { before: { effectiveRows: 0, mean: 5 } }, { after: { effectiveRows: -1, mean: null } }]) {
    expect(() => parseOpinionAuthorFact({ ...fact, ...bad })).toThrow();
    expect(() => decodeOpinionSupplementaryGroupFact({ ...fact, ...bad })).toThrow();
  }
});
