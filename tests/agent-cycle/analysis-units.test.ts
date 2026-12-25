import { expect, it } from "vitest";
import { openResearchDeliberationKernel } from "@sestina/core";
import { AgentFault } from "@sestina/research";
import { KernelMaterials } from "../../packages/core/src/kernel-materials.js";
import {
  analysisUnits, analysisUnitSummaries, analysisUnitsEvidence, readSubjectMeans, runSubjectMeans,
} from "../../packages/core/src/kernel-analysis-units.js";
import { adopt, fixtureFor, method, required } from "./analysis-units-fixture.js";

const overall = { kind: "overall", group: null } as const;
const named = (group: string) => ({ kind: "group" as const, group });
interface Version { artifactId: string; revisionId: string }

it("uses the same complete effective records, requires confirmation and reopens the separate managed calculation", async () => {
  const f = await fixtureFor("site,category,reading\nA,甲,10\nA,甲,14\nB,乙,30\nC,?,50\nD,丁,70\n");
  const { materials, k, cap } = f;
  try {
    const sourceRef = await f.execute("units-overall");
    const scope = { sourceRef, group: overall };
    const before = k.materials(cap), runsBefore = f.runs.list();
    const view = analysisUnits(materials, { ...scope, limit: 1, offset: 4, subjectOffset: 2 });
    expect(view).toMatchObject({
      inputRows: 5, scopeRows: 5, effectiveRows: 5, knownSubjects: 4, distinctSubjects: 4,
      recordMean: 34.8, missingGroups: 1, unmatchedRows: null, excludedDuplicates: 0, missingValues: 0,
      subjectField: "site", subjectOrigin: "prepared", blockedReason: null, supplement: null,
      rowTotal: 5, rows: [{ sourceRecord: 5, subject: "D", value: 70 }],
      subjects: [{ subject: "C", mean: null, effectiveRows: 1 }],
    });
    expect(analysisUnits(materials, { ...scope, group: named("甲") })).toMatchObject({
      effectiveRows: 2, distinctSubjects: 1, recordMean: 12, subjects: [{ subject: "A", effectiveRows: 2 }],
    });
    const selection = { ...scope, confirmationDigest: view.confirmationDigest };
    await expect(runSubjectMeans(materials, selection)).rejects.toThrow();
    await expect(runSubjectMeans(materials, { ...selection, confirmed: true, group: named("甲") })).rejects.toThrow();
    expect(() => analysisUnits(materials, { ...scope, subjectField: "category" })).toThrow();
    expect(() => analysisUnits(materials, { ...scope, sourceRef: { ...sourceRef, methodDigest: "0".repeat(64) } })).toThrow();
    expect(k.materials(cap)).toEqual(before);
    const command = { ...selection, confirmed: true };
    const saved = await runSubjectMeans(materials, command);
    expect(saved.subjects.map(s => [s.subject, s.effectiveRows, s.mean])).toEqual([
      ["A", 2, 12], ["B", 1, 30], ["C", 1, 50], ["D", 1, 70],
    ]);
    const result = required(saved.supplement);
    expect(result.subjectMean).toBe((12 + 30 + 50 + 70) / 4);
    expect(result.difference).toBeCloseTo(5.7, 12);
    expect((await runSubjectMeans(materials, command)).supplement).toEqual(result);
    expect(analysisUnitSummaries(materials, sourceRef).map(entry =>
      [entry.group, entry.effectiveRows, entry.distinctSubjects, entry.recordMean, entry.supplement?.subjectMean])).toEqual([
      [overall, 5, 4, 34.8, 40.5], [named("甲"), 2, 1, 12, undefined], [named("乙"), 1, 1, 30, undefined],
      [{ kind: "missing", group: null }, 1, 1, 50, undefined], [named("丁"), 1, 1, 70, undefined],
    ]);
    expect(f.runs.list()).toEqual(runsBefore);
    expect(k.materials(cap).artifacts).toEqual(before.artifacts);
    expect(analysisUnitsEvidence(materials, selection).supplement).toBeNull();
    expect(analysisUnitsEvidence(materials, { ...selection, candidateId: result.candidateId })).toMatchObject({
      supplement: result, rows: saved.rows, subjects: saved.subjects,
    });
    const original = materials.read({ candidateId: result.candidateId });
    const copy = await k.intakeMaterial({ requestId: "untrusted-material", name: original.material.name, mode: "text",
      text: original.text, derivedFromCandidateIds: original.material.derivedFromCandidateIds }, cap);
    expect(copy.material.original.digest).toBe(result.digest);
    expect(() => readSubjectMeans(materials, { candidateId: copy.id })).toThrow(new AgentFault("relation_mismatch"));
    k.close();
    const reopened = await openResearchDeliberationKernel(f.root, f.options);
    try {
      const restored = new KernelMaterials(reopened.database, reopened.projectId);
      expect(analysisUnits(restored, scope)).toEqual(saved);
      const detail = readSubjectMeans(restored, { candidateId: result.candidateId, rowsSubject: "A", limit: 1, offset: 1 });
      expect(detail).toMatchObject({ rowTotal: 2, recordMean: 34.8, supplement: result,
        rows: [{ sourceRecord: 2, subject: "A", value: 14 }] });
    } finally { reopened.close(); }
  } finally { await f.close(); }
});

it("follows each execution's duplicate policy, distinguishes missing values and blocks unknown subjects", async () => {
  const f = await fixtureFor([
    "site,category,reading", "A,x,10", "A,x,10", "A,x,NA", "A,x,NA", "B,x,30",
    "A,y,90", "C,?,NA", ",z,20", ",z,20", "unknown,z,25", "D,z,35", "D,z,35",
  ].join("\n") + "\n");
  const { materials } = f;
  try {
    const base = { ...method, preparation: { ...method.preparation,
      missingMarkers: { ...method.preparation.missingMarkers, site: ["unknown"] } } };
    const keep = await f.execute("all", base);
    const first = await f.execute("first", { ...base, duplicates: "subject_group_value_keep_first" });
    const x = { sourceRef: keep, group: named("x") };
    const kept = analysisUnits(materials, x);
    expect(kept).toMatchObject({
      scopeRows: 5, effectiveRows: 3, distinctSubjects: 2, missingValues: 2, excludedDuplicates: 0,
      recordMean: 50 / 3, subjects: [{ subject: "A", effectiveRows: 2 }, { subject: "B", effectiveRows: 1 }],
    });
    const reduced = analysisUnits(materials, { ...x, sourceRef: first });
    expect(reduced).toMatchObject({
      scopeRows: 5, effectiveRows: 2, missingValues: 1, excludedDuplicates: 2, distinctSubjects: 2,
      recordMean: 20, rows: [
        { sourceRecord: 1, status: "included" },
        { sourceRecord: 2, status: "duplicate", duplicateOf: 1 },
        { sourceRecord: 3, status: "missing_value" },
        { sourceRecord: 4, status: "duplicate", duplicateOf: 3, value: null },
        { sourceRecord: 5, status: "included" },
      ],
    });
    const command = { ...x, confirmed: true, confirmationDigest: kept.confirmationDigest };
    await expect(runSubjectMeans(materials, { ...command, sourceRef: first })).rejects.toMatchObject({ code: "source_changed" });
    const computed = await runSubjectMeans(materials, command);
    expect(computed.supplement?.subjectMean).toEqual(20);
    expect(() => analysisUnitsEvidence(materials, { ...x, sourceRef: first, confirmationDigest: reduced.confirmationDigest,
      candidateId: required(computed.supplement).candidateId })).toThrow();
    expect(analysisUnits(materials, { sourceRef: first, group: { kind: "missing", group: null } })).toMatchObject({
      scopeRows: 1, effectiveRows: 0, recordMean: null, missingValues: 1, blockedReason: "no_valid_values",
    });
    const z = { sourceRef: first, group: named("z") };
    const missing = analysisUnits(materials, z);
    expect(missing).toMatchObject({
      scopeRows: 5, effectiveRows: 4, excludedDuplicates: 1, knownSubjects: 1, missingSubjects: 3,
      distinctSubjects: null, subjects: [{ subject: "D", effectiveRows: 1 }], blockedReason: "missing_subject",
    });
    await expect(runSubjectMeans(materials, { ...z, confirmed: true, confirmationDigest: missing.confirmationDigest }))
      .rejects.toMatchObject({ code: "result_unproven" });
    expect(analysisUnits(materials, { sourceRef: first, group: overall })).toMatchObject({
      effectiveRows: 7, knownSubjects: 3, missingSubjects: 3, missingGroups: 1, missingValues: 2, excludedDuplicates: 3,
    });
    expect(() => analysisUnits(materials, { sourceRef: first, group: named("not present") })).toThrow();
    expect(() => analysisUnits(materials, { ...z, rowsSubject: "" })).toThrow();
  } finally { await f.close(); }
});

it("counts full data rather than pages or the sum of group counts, and preserves the exact labels", async () => {
  const rows = Array.from({ length: 103 }, (_, i) => [i < 51 ? "repeat" : "p" + String(i), i % 2 ? "a" : "b", i + 1]);
  const f = await fixtureFor(JSON.stringify(rows.map(([site, category, reading]) => ({ site, category, reading }))), "json");
  try {
    const sourceRef = await f.execute("long-data");
    const scope = { sourceRef, group: overall };
    const view = analysisUnits(f.materials, { ...scope, limit: 3, offset: 100, subjectOffset: 51 });
    expect(view).toMatchObject({
      scopeRows: 103, rowTotal: 103, effectiveRows: 103, knownSubjects: 53, distinctSubjects: 53, recordMean: 52,
      rows: [{ sourceRecord: 101 }, { sourceRecord: 102 }, { sourceRecord: 103 }],
      subjects: [{ subject: "p101" }, { subject: "p102" }],
    });
    expect(analysisUnitSummaries(f.materials, sourceRef).map(entry => entry.distinctSubjects)).toEqual([53, 27, 27]);
    const filtered = analysisUnits(f.materials, { ...scope, rowsSubject: "repeat", offset: 50, limit: 1 });
    expect(filtered).toMatchObject({ rowTotal: 51, effectiveRows: 103, confirmationDigest: view.confirmationDigest,
      rows: [{ sourceRecord: 51, value: 51 }] });
    const selection = { ...scope, confirmationDigest: filtered.confirmationDigest };
    const saved = required((await runSubjectMeans(f.materials, { ...selection, confirmed: true })).supplement);
    const detailed = analysisUnitsEvidence(f.materials, { ...selection, candidateId: saved.candidateId });
    expect(detailed.rows).toHaveLength(103);
    expect(detailed.subjects).toHaveLength(53);
    expect(detailed.subjects[0]).toEqual({ subject: "repeat", effectiveRows: 51, mean: 26 });
    expect(saved.subjectMean).toBe((26 + 52 * (52 + 103) / 2) / 53);
    expect(() => analysisUnits(f.materials, { ...scope, limit: 51 })).toThrow();
    expect(() => analysisUnits(f.materials, { ...scope, offset: -1 })).toThrow();
    expect(() => analysisUnits(f.materials, { ...scope, subjectOffset: 1.5 })).toThrow();
  } finally { await f.close(); }
});

it("never promotes a join key, resolves each frozen reference version, and requires an explicit original subject field", async () => {
  const f = await fixtureFor("site,event,reading\nA,1,10\nA,2,14\nB,3,30\nC,4,50\nD,5,70\n");
  const { k, cap, materials } = f;
  try {
    const references = ["A,甲\nB,乙\nD,丁\n", "D,丁\nA,丙\nC,甲\n", "D,丁\nA,丙\nC,甲\nB,甲\n"];
    let previous: Version | undefined;
    const refs = [];
    const joined = [];
    for (const [index, body] of references.entries()) {
      const candidate = await k.intakeMaterial({
        requestId: "lookup-" + String(index), name: "mapping.csv", mode: "text", text: "code,group\n" + body,
      }, cap);
      const reference = await adopt(f, candidate.id, previous);
      previous = reference;
      const recipe = { observation: f.observation, reference, rule: { observationKey: "site", referenceKey: "code",
        columns: [{ referenceColumn: "group", outputColumn: "category" }] } };
      const preview = k.previewAnalysisTableJoin(recipe, cap);
      const saved = await k.saveAnalysisTableJoin({ ...recipe, confirmationDigest: required(preview.confirmationDigest) }, cap);
      const version = await adopt(f, saved.candidateId);
      joined.push(version);
      refs.push(await f.execute("source-" + String(index), method, version));
    }
    const scoped = refs.map(sourceRef => analysisUnits(materials, { sourceRef, group: named("甲") }));
    expect(scoped.map(v => [v.reference?.version, v.effectiveRows, v.distinctSubjects, v.recordMean,
      v.rows.map(r => [r.subject, r.sourceRecord, r.referenceRecord, r.value])])).toEqual([
      [1, 2, 1, 12, [["A", 1, 1, 10], ["A", 2, 1, 14]]],
      [2, 1, 1, 50, [["C", 4, 3, 50]]],
      [3, 2, 2, 40, [["B", 3, 4, 30], ["C", 4, 3, 50]]],
    ]);
    expect(refs.map(sourceRef => {
      const v = analysisUnits(materials, { sourceRef, group: overall });
      return [v.reference?.version, v.unmatchedRows, v.missingGroups, v.effectiveRows, v.distinctSubjects, v.recordMean];
    })).toEqual([[1, 1, 1, 5, 4, 34.8], [2, 1, 1, 5, 4, 34.8], [3, 0, 0, 5, 4, 34.8]]);
    const noSubject = { ...method, variables: { ...method.variables, subject: null } };
    const sourceRef = await f.execute("no-subject", noSubject, required(joined[0]));
    const base = { sourceRef, group: overall };
    const unknown = analysisUnits(materials, base);
    expect(unknown).toMatchObject({ subjectOrigin: "not_provided", subjectField: null, knownSubjects: null,
      distinctSubjects: null, missingSubjects: null, subjectChoices: ["site", "event"], blockedReason: "subject_not_provided" });
    expect(unknown.rows.every(row => row.subject === null)).toBe(true);
    await expect(runSubjectMeans(materials, { ...base, confirmationDigest: unknown.confirmationDigest, confirmed: true })).rejects.toThrow();
    for (const subjectField of ["reading", "category", "fake"]) expect(() => analysisUnits(materials, { ...base, subjectField })).toThrow();
    const chosen = { ...base, subjectField: "site" };
    const view = analysisUnits(materials, chosen);
    expect(view).toMatchObject({ subjectOrigin: "author", subjectField: "site", distinctSubjects: 4,
      method: { variables: { subject: null } } });
    const command = { ...chosen, confirmed: true, confirmationDigest: view.confirmationDigest };
    await expect(runSubjectMeans(materials, { ...command, subjectField: "event" })).rejects.toMatchObject({ code: "source_changed" });
    const saved = required((await runSubjectMeans(materials, command)).supplement);
    expect(readSubjectMeans(materials, { candidateId: saved.candidateId })).toMatchObject({
      subjectOrigin: "author", subjectField: "site", supplement: { subjectMean: 40.5 },
    });
    expect(analysisUnits(materials, base).supplement).toBeNull();
    expect(analysisUnitSummaries(materials, sourceRef).filter(item => item.group.kind === "overall")).toMatchObject([
      { subjectField: null, distinctSubjects: null, supplement: null, confirmationDigest: unknown.confirmationDigest },
      { subjectField: "site", distinctSubjects: 4, supplement: saved, confirmationDigest: view.confirmationDigest },
    ]);
  } finally { await f.close(); }
}, 120_000);

it("checks identifiers in JSON independently of a group column and does not merge Unicode variants", async () => {
  const f = await fixtureFor(JSON.stringify([
    { person: "e\u0301", reading: 3 }, { person: "é", reading: 9 }, { person: "é", reading: 15 },
  ]).replaceAll("\u0301", "\\u0301"), "json");
  try {
    const sourceRef = await f.execute("ungrouped", { ...method, variables: { ...method.variables, subject: "person", group: null } });
    const scope = { sourceRef, group: overall };
    const view = analysisUnits(f.materials, scope);
    expect(view).toMatchObject({ distinctSubjects: 2, missingGroups: null, recordMean: 9 });
    expect((await runSubjectMeans(f.materials, { ...scope, confirmed: true, confirmationDigest: view.confirmationDigest })).supplement)
      .toMatchObject({ subjectMean: 7.5 });
    expect(() => analysisUnits(f.materials, { sourceRef, group: { kind: "missing", group: null } })).toThrow();
  } finally { await f.close(); }
});
