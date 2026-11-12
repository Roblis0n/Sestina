import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { expect, it } from "vitest";
import { AGENT_DEFAULT_BUDGET, WORKFLOW_TOOL_LIMITS, createKernelProject, importBibliography, openResearchDeliberationKernel, KernelLiteratureRegister, type AgentScope } from "@sestina/core";
import { AgentRunService, ToolBroker } from "@sestina/application";
import { KernelAuthorMatrix, KernelLiterature } from "@sestina/core";

function required<T>(value: T | null | undefined): T { if (value == null) throw Error("fixture_missing"); return value; }

it("executes the existing synthesis contract against only author-selected quotation ranges in a controlled offline fixture", async () => {
  const root = await mkdtemp(join(tmpdir(), "sestina-author-synthesis-")), cap = Object.freeze({});
  const options = { resolveUser: (value: unknown) => value === cap ? { kind: "user" as const, actorId: "synthetic-author" } : undefined };
  await createKernelProject({ projectPath: root, title: "Synthetic author synthesis", confirmed: true });
  const kernel = await openResearchDeliberationKernel(root, options);
  try {
    const adopt = async (requestId: string, name: string, text: string) => {
      const candidate = await kernel.intakeMaterial({ requestId, name, mode: "text", text }, cap);
      let review = kernel.createReview(`Synthetic ${name}`, cap);
      review = await kernel.skipAssessment(review.id, review.version, cap);
      review = kernel.prepareEffect(review.id, review.version, { kind: "register_material", candidateId: candidate.id, reason: "Fixture" }, cap);
      const effect = required(review.effectDraft);
      kernel.commitEffect(review.id, review.version, effect.previewHash, required(effect.authorityCommandId), cap);
      const artifact = required(kernel.materials(cap).artifacts.find(item => item.revisions.some(revision => revision.managedMaterial?.candidateId === candidate.id)));
      return { artifactId: artifact.id, revisionId: required(artifact.activeRevisionId) };
    };
    const source = await adopt("source", "source.txt", "BEFORE first quote MIDDLE unselected quote AFTER");
    const bibliography = importBibliography("bibtex", "@article{a,title={Synthetic reference}}"), bib = await adopt("bib", "references.json", JSON.stringify(bibliography));
    const register = new KernelLiteratureRegister(kernel.database, kernel.projectId), entryId = required(bibliography.entries[0]).id;
    register.sync({ requestId: "sync", expectedRevision: 0, sources: [bib] });
    register.rules({ requestId: "rules", expectedRevision: register.read({}).revision, question: "Synthetic question", rules: "Relevant" });
    register.decide({ requestId: "decide", expectedRevision: register.read({}).revision, entryId, decision: "include", scope: "metadata", reason: "Synthetic" });
    register.link({ requestId: "link", expectedRevision: register.read({}).revision, entryId, ...source, part: "full_text", providedCoverage: "partial", reason: "Provided excerpt" });
    register.prepare({ requestId: "prepare", expectedRevision: register.read({}).revision, entryIds: [entryId], extractionGoal: "Collect exact excerpts" });
    const prep = required(register.read({}).preparations[0]), author = new KernelAuthorMatrix(kernel.database, kernel.projectId);
    const matrixId = author.open({ preparation: prep.workflow.config.registerPreparation }).document.matrixId, linkId = required(prep.relations[0]).linkId;
    const available = author.material({ matrixId, linkId }), fragmentId = required(available.fragments[0]).id;
    const fragment = required(author.material({ matrixId, linkId, fragmentId }).fragment), quote = "first quote", other = "unselected quote", start = fragment.text.indexOf(quote), otherStart = fragment.text.indexOf(other);
    const common = { entryId, linkId, selected: true, fields: { concept: "", context: "", method: "", finding: "", limitations: "" },
      fieldStates: { concept: "pending", context: "not_reported", method: "not_applicable", finding: "pending", limitations: "pending" }, note: "", interpretation: "Unproven interpretation", unverified: [] };
    const row = (id: string, offset: number, text: string) => ({ ...common, id, citations: [{ linkId, fragmentId, start: offset, end: offset + text.length, quote: text, field: "excerpt" }] });
    const draft = await author.save({ matrixId, preparation: prep.workflow.config.registerPreparation, requestId: "draft", expectedDraftId: null, rows: [row("selected", start, quote), row("unselected", otherStart, other)] }, "synthetic-author");
    const selection = author.selection({ matrixId, draftId: draft.draftId, previewHash: draft.previewHash, reason: "Synthetic adoption", target: null });
    const candidate = await author.prepareCandidate(selection);
    let review = kernel.createReview("Adopt synthetic matrix", cap);
    review = await kernel.skipAssessment(review.id, review.version, cap);
    review = kernel.prepareEffect(review.id, review.version, { kind: "register_material", candidateId: candidate.id, reason: "Fixture" }, cap);
    const effect = required(review.effectDraft);
    kernel.commitEffect(review.id, review.version, effect.previewHash, required(effect.authorityCommandId), cap);
    const artifact = required(kernel.materials(cap).artifacts.find(item => item.revisions.some(revision => revision.managedMaterial?.candidateId === candidate.id)));
    const literature = new KernelLiterature(kernel.database, kernel.projectId), prepared = literature.input({ matrix: { artifactId: artifact.id, revisionId: required(artifact.activeRevisionId) }, entryIds: ["selected"], question: "Synthetic question", section: "Related work", outbound: true });
    expect(prepared.workflow.config.authorScope).toMatchObject({ extractionGoal: "Collect exact excerpts" });
    const selectedEntries = prepared.workflow.config.entries as { decision: { entryId: string; decision: string; scope: string; reason: string } }[];
    expect(selectedEntries).toHaveLength(1);
    expect(selectedEntries[0]?.decision).toMatchObject({ entryId, decision: "include", scope: "metadata", reason: "Synthetic" });
    const both = literature.input({ matrix: { artifactId: artifact.id, revisionId: required(artifact.activeRevisionId) }, entryIds: ["selected", "unselected"], question: "Synthetic question", section: "Related work", outbound: true });
    expect((both.workflow.config.coverage as { materials: { approvedFragments: number; authorConfirmedRanges: unknown[] }[] }).materials[0]).toMatchObject({ approvedFragments: 1, authorConfirmedRanges: [{ start, end: start + quote.length }, { start: otherStart, end: otherStart + other.length }] });
    const runs = await kernel.agentRuns(cap);
    expect(runs.list()).toHaveLength(0);
    const scope: AgentScope = { materials: prepared.materials, workflow: prepared.workflow, toolLimits: WORKFLOW_TOOL_LIMITS,
      tools: ["read_source", "source_statistics", "save_candidate"], provider: { endpoint: "http://127.0.0.1:8123/v1/chat/completions", model: "controlled-fixture", configGeneration: 1, credentialBinding: "none", locality: "local", maxOutputTokens: 4096, timeoutMs: 30000 },
      candidateRootHandle: "candidates", budget: { ...AGENT_DEFAULT_BUDGET }, validUntil: new Date(Date.now() + 3600000).toISOString() };
    const otherContext = { schemaVersion: "1.0.0", memories: [{ id: "unselected-memory", version: 1, contentHash: "a".repeat(64), outbound: true }], constraints: [], retention: "candidates_only", compression: "deterministic", maxBytes: 32768 };
    expect(() => runs.create({ requestId: "unselected-context", projectSessionId: "session", goal: "Synthetic synthesis", scope: { ...scope, context: otherContext } })).toThrow("permission_denied");
    expect(runs.list()).toHaveLength(0);
    const run = runs.create({ requestId: "offline-synthesis-fixture", projectSessionId: "session", goal: "Synthetic synthesis", scope });
    const preview = runs.previewOutboundSources(run.id);
    expect(preview.map(page => page.text)).toEqual([quote]);
    expect(JSON.stringify(preview)).not.toContain(other);
    runs.approve(run.id, run.revision, "synthetic-author");
    const fence = runs.claim(run.id, "coordinator"), broker = new ToolBroker(runs, fence);
    const page = JSON.parse((await broker.call("read", "read_source", { ...source, fragmentId, offset: 0, limit: 6000 })).text) as { text: string; sourceKey: string; offset: number };
    runs.heartbeat(fence);
    expect(page).toMatchObject({ text: quote, offset: start });
    expect(JSON.stringify(page)).not.toContain(other);
    const statistics = JSON.parse((await broker.call("statistics", "source_statistics", { ...source, fragmentId })).text) as { characters: number; words: number; lines: number };
    runs.heartbeat(fence);
    expect(statistics).toMatchObject({ characters: quote.length, words: 2, lines: 1 });
    const block = (citation: { sourceKey: string; start: number; end: number; quote: string }) => ({ id: "block", text: "The author recorded a tentative interpretation.", basis: "synthesis", entryIds: ["selected"], citations: [citation], limitations: ["Interpretation remains unverified"] });
    const save = (id: string, citation: Parameters<typeof block>[0]) => broker.call(id, "save_candidate", { name: "review.json", text: JSON.stringify({ schemaVersion: "1.0.0", kind: "literature_draft", workflowRevision: 1, blocks: [block(citation)] }), rootHandle: "candidates", sources: [page.sourceKey] });
    await expect(save("forged", { sourceKey: page.sourceKey, start: otherStart, end: otherStart + other.length, quote: other })).rejects.toThrow();
    runs.heartbeat(fence);
    const output = JSON.parse((await save("selected", { sourceKey: page.sourceKey, start, end: start + quote.length, quote })).text) as { candidateId: string };
    const result = literature.read({ runId: run.id, candidateId: output.candidateId });
    expect(result.rows[0]?.citations[0]).toMatchObject({ start, end: start + quote.length, quote });
    expect(JSON.stringify(result)).not.toContain(other);
    expect(result.coverage.materials[0]?.authorConfirmedRanges).toEqual([{ sourceKey: page.sourceKey, start, end: start + quote.length }]);
    runs.stop(run.id, "pause"); runs.finishStop(run.id);
    const dispatchRun = runs.create({ requestId: "offline-request-fixture", projectSessionId: "session", goal: "Synthetic synthesis", scope });
    runs.approve(dispatchRun.id, dispatchRun.revision, "synthetic-author");
    const requests: string[] = [];
    const runtime = new AgentRunService(runs, { identity: () => Promise.resolve(scope.provider), send: (body, _identity, _signal, before, sent) => {
      before(); sent(); requests.push(body); return Promise.resolve({ text: "Synthetic completion", calls: [], finish: "stop", tokens: 1 });
    } });
    runtime.start(dispatchRun.id);
    await runtime.wait(dispatchRun.id);
    expect(requests).toHaveLength(1);
    expect(requests[0]).toContain(quote);
    expect(requests[0]).not.toContain(other);
    expect(requests[0]).not.toContain("BEFORE");
    expect(requests[0]).not.toContain("AFTER");
  } finally { kernel.close(); await rm(root, { recursive: true, force: true }); }
});
