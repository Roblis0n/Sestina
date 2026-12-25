import { expect, it } from "vitest";
import { authorAssociationId, parseOpinionAuthorAssociation, parseOpinionAuthorFact } from "@sestina/research";
import { decodeOpinionAuthorChoices } from "../../apps/research-room/client/src/api/opinions-dto.js";
import { authorFactCurrent } from "../../packages/core/src/kernel-opinion-author-links.js";
import type { ManuscriptDocument, OpinionAuthorFact } from "@sestina/research";

const suffix = "00000000000000000000000001";
const digest = "a".repeat(64);
const version = { manuscriptId: `rman_${suffix}`, draftId: "md_test", artifactId: `rart_${suffix}`,
  revisionId: `rrev_${suffix}`, receiptId: `rrcp_${suffix}` };
const oldReference = { artifactId: `rart_${suffix}`, revisionId: `rrev_${suffix}`, version: 2, record: null };
const newReference = { ...oldReference, revisionId: "rrev_00000000000000000000000002", version: 3, record: 4 };
const sourceRef = { schemaVersion: "1.0.0", sourceKind: "analysis-job", projectId: "project", runId: "run",
  jobAttemptId: "attempt", ownerTaskId: "task", ownerAgentId: "agent", goalRevision: 1, grantRevision: 1,
  executionIdentity: digest, manifestDigest: digest, inputSnapshotDigest: digest, methodDigest: digest,
  input: { artifactId: `rart_${suffix}`, revisionId: `rrev_${suffix}`, digest, originalDigest: digest, parser: "csv" },
  output: { candidateId: "candidate", name: "statistics.json", digest, bytes: 100 } };
const basis = { version, sectionId: "methods", blockId: "block", mapping: { key: "B", before: null, after: "甲", oldReference, newReference },
  observation: { artifactId: `rart_${suffix}`, revisionId: `rrev_${suffix}`, record: 3, csvLine: 4, value: 30,
    group: "甲", status: "included", referenceRecord: 4 }, oldSourceRef: sourceRef,
  newSourceRef: { ...sourceRef, runId: "next-run" } };
const fact = { kind: "manuscript_mapping_observation", version, sectionId: "methods", blockId: "block", basis };

it("retains exact manuscript, mapping, observation and output identities for an author reply", () => {
  expect(parseOpinionAuthorFact(fact)).toEqual(fact);
  const association = { id: authorAssociationId("issue", fact as never), itemId: "issue", reason: "The record was used.", fact };
  expect(parseOpinionAuthorAssociation(association)).toEqual(association);
  expect(() => parseOpinionAuthorFact({ ...fact, basis: { ...basis, observation: { ...basis.observation, status: "duplicate" } } })).toThrow();
  expect(() => parseOpinionAuthorFact({ ...fact, basis: { ...basis, observation: { ...basis.observation, group: "乙" } } })).toThrow();
  expect(() => parseOpinionAuthorFact({ ...fact, blockId: "other" })).toThrow();
  expect(decodeOpinionAuthorChoices({ previewHash: digest, choices: [{ id: "choice", fact }] }).choices[0]?.fact).toEqual(fact);
  expect(() => decodeOpinionAuthorChoices({ previewHash: digest, choices: [{ id: "choice", fact: { ...fact, version: { ...version, draftId: "another" } } }] })).toThrow();
});

it("marks the selected Methods evidence for review when that block changes", () => {
  const document = { manuscriptId: version.manuscriptId, draftId: version.draftId, projectId: "project",
    sections: [{ id: "methods", blocks: [{ id: "block", kind: "methods", text: "B → 甲" }] }] } as unknown as ManuscriptDocument;
  const section = document.sections[0], block = section?.blocks[0];
  if (!section || !block) throw Error("missing_block");
  const changed = { ...document, sections: [{ ...section, blocks: [{ ...block, text: "B → 乙" }] }] };
  expect(authorFactCurrent(fact as unknown as OpinionAuthorFact, document, document)).toBe(true);
  expect(authorFactCurrent(fact as unknown as OpinionAuthorFact, document, changed)).toBe(false);
});

it("retains both frozen statistics outputs for a Word follow-up sentence", () => {
  const nextSourceRef = { ...sourceRef, runId: "next-run", output: { ...sourceRef.output, digest: "b".repeat(64) } };
  const overall = { kind: "word_follow_up_overall_statistics", version, sectionId: "methods", blockId: "block",
    originalItemId: "original-issue", oldSourceRef: sourceRef, newSourceRef: nextSourceRef };
  const choices = (fact: unknown) => decodeOpinionAuthorChoices({ previewHash: digest, choices: [{ id: "choice", fact }] });
  expect(parseOpinionAuthorFact(overall)).toEqual(overall);
  expect(choices(overall).choices[0]?.fact).toEqual(overall);
  for (const invalid of [sourceRef, { ...nextSourceRef, projectId: "different-project" },
    { ...nextSourceRef, output: { ...nextSourceRef.output, name: "other.json" } }]) {
    const invalidFact = { ...overall, newSourceRef: invalid };
    expect(() => parseOpinionAuthorFact(invalidFact)).toThrow();
    expect(() => choices(invalidFact)).toThrow();
  }
});
