import { expect, it } from "vitest";
import { importBibliography, openResearchDeliberationKernel, KernelLiteratureRegister } from "@sestina/core";
import { agentFixture } from "./agent-fixture.js";

function required<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error("fixture_missing");
  return value;
}

it("preserves duplicate sources, conflicts, human history, exact materials and preparations across reopen", async () => {
  const f = await agentFixture(false, "Synthetic full text, actually provided.", "正文.md");
  try {
    const register = async (name: string, text: string) => {
      const c = await f.k.intakeMaterial({ requestId: name, name: `${name}.json`, mode: "text", text }, f.cap);
      let r = f.k.createReview(`Register ${name}`, f.cap);
      r = await f.k.skipAssessment(r.id, r.version, f.cap);
      r = f.k.prepareEffect(r.id, r.version, { kind: "register_material", candidateId: c.id, reason: "Synthetic fixture" }, f.cap);
      const effect = required(r.effectDraft);
      f.k.commitEffect(r.id, r.version, effect.previewHash, required(effect.authorityCommandId), f.cap);
      const a = required(f.k.materials(f.cap).artifacts.find(item => item.revisions.some(revision => revision.managedMaterial?.candidateId === c.id)));
      return { artifactId: a.id, revisionId: required(a.activeRevisionId) };
    };
    const one = importBibliography("bibtex", "@article{one,title={Same title},doi={10.1234/example},version={1}}\n@article{two,title={Only metadata}}\n@article{one,title={Same title},doi={10.1234/example},version={1}}"),
      two = importBibliography("bibtex", "@article{one,title={Same title},doi={10.1234/example},version={1}}\n@article{other,title={Same title},doi={10.1234/example},version={2}}\n@article{excluded,title={Excluded study}}"),
      first = await register("first-bibliography", JSON.stringify(one)),
      second = await register("second-bibliography", JSON.stringify(two));
    let service = new KernelLiteratureRegister(f.k.database, f.k.projectId);
    const sync = { requestId: "sync1", expectedRevision: 0, sources: [first, second] };
    service.sync(sync);
    service.sync(sync);
    let state = service.read({ offset: 0, limit: 20 });
    expect(state.total).toBe(4);
    expect(state.entries.find(row => row.id === required(one.entries[0]).id)?.sources).toHaveLength(2);
    expect(state.entries.find(row => row.id === required(one.entries[0]).id)?.conflicts).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "same_doi_distinct_record" })]));
    expect(() => service.rules({ requestId: "bad-revision", expectedRevision: 0, question: "Q?", rules: "R" })).toThrow("stale_revision");
    service.rules({ requestId: "rules", expectedRevision: state.revision, question: "Q?", rules: "R" });
    state = service.read({ offset: 0, limit: 20 });
    const firstId = required(one.entries[0]).id, metadataId = required(one.entries[1]).id;
    service.decide({ requestId: "include", expectedRevision: state.revision, entryId: firstId, decision: "include", scope: "metadata", reason: "Relevant title" });
    state = service.read({ offset: 0, limit: 20 });
    expect(() => service.link({ requestId: "wrong", expectedRevision: state.revision, entryId: firstId, artifactId: first.artifactId, revisionId: "rrev_missing", part: "full_text", providedCoverage: "complete", reason: "Confirmed" })).toThrow();
    const material = required(f.scope.materials[0]);
    service.link({ requestId: "link", expectedRevision: state.revision, entryId: firstId, artifactId: material.artifactId, revisionId: material.revisionId, part: "full_text", providedCoverage: "complete", reason: "Confirmed by researcher" });
    state = service.read({ offset: 0, limit: 20 });
    service.decide({ requestId: "include-metadata", expectedRevision: state.revision, entryId: metadataId, decision: "include", scope: "metadata", reason: "Relevant title" });
    state = service.read({ offset: 0, limit: 20 });
    const otherId = required(two.entries[1]).id, excludedId = required(two.entries[2]).id;
    service.link({ requestId: "shared-link", expectedRevision: state.revision, entryId: otherId, artifactId: material.artifactId, revisionId: material.revisionId, part: "full_text", providedCoverage: "partial", reason: "One provided excerpt relates to both records" });
    state = service.read({});
    service.decide({ requestId: "include-other", expectedRevision: state.revision, entryId: otherId, decision: "include", scope: "full_text", reason: "Based on the supplied excerpt" });
    state = service.read({});
    service.decide({ requestId: "exclude", expectedRevision: state.revision, entryId: excludedId, decision: "exclude", scope: "metadata", reason: "Outside scope" });
    state = service.read({});
    service.prepare({ requestId: "prep", expectedRevision: state.revision, entryIds: [firstId, metadataId, otherId], extractionGoal: "Extract available evidence" });
    state = service.read({ offset: 0, limit: 20 });
    expect(state.preparations[0]).toMatchObject({ state: "current", missing: [expect.objectContaining({ entryId: metadataId }), expect.objectContaining({ entryId: otherId, reason: "full_text_partially_provided" })] });
    expect(state.preparations[0]?.materials).toHaveLength(1);
    expect(state.preparations[0]?.relations).toHaveLength(2);
    expect(state.preparations[0]?.workflow.config.materials[0]?.providedScope).toBe("excerpt");
    expect(state.entries.find(row => row.id === excludedId)?.decision?.decision).toBe("exclude");
    expect(state.entries.find(row => row.id === firstId)?.links[0]).toMatchObject({ state: "current", readState: "unread", part: "full_text" });
    const prepared = required(state.preparations[0]);
    const scope = { ...f.scope, materials: prepared.materials, workflow: prepared.workflow };
    const created = f.runs.create({ requestId: "registered-matrix", projectSessionId: "session-1", goal: "Prepare only", scope });
    expect(created.status).toBe("draft");
    expect(() => f.runs.create({ requestId: "tampered-matrix", projectSessionId: "session-1", goal: "Prepare only", scope: { ...scope, workflow: { ...scope.workflow, config: { ...scope.workflow.config, extractionGoal: "Changed without new preparation" } } } })).toThrow();
    const incremental = importBibliography("bibtex", "@article{third,title={A new record}}", one.entries);
    const updateCandidate = await f.k.intakeMaterial({ requestId: "bibliography-increment", name: "increment.json", mode: "text", text: JSON.stringify(incremental) }, f.cap);
    let update = f.k.createReview("Append bibliography", f.cap);
    update = await f.k.skipAssessment(update.id, update.version, f.cap);
    update = f.k.prepareEffect(update.id, update.version, { kind: "append_revision", candidateId: updateCandidate.id, artifactId: first.artifactId, expectedCurrentRevision: first.revisionId, reason: "Add synthetic record" }, f.cap);
    const updateEffect = required(update.effectDraft);
    f.k.commitEffect(update.id, update.version, updateEffect.previewHash, required(updateEffect.authorityCommandId), f.cap);
    expect(service.read({}).entries.find(row => row.id === firstId)?.needsReview).toBe(true);
    expect(service.read({}).entries.find(row => row.id === firstId)?.materialStatus).toBe("needs_review");
    expect(() => { f.runs.verifyScope(scope); }).toThrow();
    const updatedRevision = required(required(f.k.materials(f.cap).artifacts.find(item => item.id === first.artifactId)).activeRevisionId);
    service.sync({ requestId: "sync-increment", expectedRevision: state.revision, sources: [{ artifactId: first.artifactId, revisionId: updatedRevision }] });
    state = service.read({ offset: 0, limit: 20 });
    expect(state.total).toBe(5);
    expect(state.entries.find(row => row.id === firstId)?.needsReview).toBe(false);
    expect(state.entries.find(row => row.id === firstId)?.decision?.binding.revisionId).toBe(first.revisionId);
    expect(state.preparations[0]?.state).toBe("current");
    expect(() => { f.runs.verifyScope(scope); }).not.toThrow();
    expect(state.entries.find(row => row.id === incremental.addedIds[0])?.decision).toBeNull();
    service.rules({ requestId: "rules-2", expectedRevision: state.revision, question: "Q?", rules: "Changed rules" });
    state = service.read({ offset: 0, limit: 20 });
    expect(state.entries.find(row => row.id === firstId)?.needsReview).toBe(true);
    expect(state.preparations[0]?.state).toBe("stale");
    service.decide({ requestId: "withdraw", expectedRevision: state.revision, entryId: firstId, decision: "withdraw", scope: "metadata", reason: "Withdraw previous decision" });
    state = service.read({ offset: 0, limit: 20 });
    expect(state.entries.find(row => row.id === firstId)?.history).toHaveLength(2);
    const exported = service.export({ entryIds: [firstId, metadataId], format: "bibtex" });
    const parsedExport = JSON.parse(exported.structured.text) as { rulesHistory: unknown[] };
    expect(parsedExport.rulesHistory).toHaveLength(2);
    expect(exported.structured.text).not.toContain("Synthetic full text, actually provided.");
    const forget = f.k.previewForgetMaterial(material.artifactId, f.cap);
    f.k.forgetMaterial("forget-linked-material", forget.projectRevision, { artifactId: material.artifactId, expectedVersion: forget.artifact.version, reason: "Forget synthetic material" }, f.cap);
    expect(service.read({}).entries.find(row => row.id === firstId)?.links[0]?.state).toBe("unavailable");
    f.k.close();
    const reopened = await openResearchDeliberationKernel(f.root, f.options);
    try {
      service = new KernelLiteratureRegister(reopened.database, reopened.projectId);
      expect(service.read({ offset: 0, limit: 20 }).total).toBe(5);
      expect(service.read({ offset: 0, limit: 20 }).entries.find(row => row.id === firstId)?.decision?.decision).toBe("withdraw");
      expect(service.read({ offset: 0, limit: 20 }).entries.find(row => row.id === firstId)?.links[0]?.state).toBe("unavailable");
    } finally { reopened.close(); }
  } finally { await f.close(); }
});
