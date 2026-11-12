import { expect, it } from "vitest";
import { KernelReproduction } from "@sestina/core";
import { KernelOpinions } from "../../packages/core/src/kernel-opinions.js";
import { reproductionOlsFixture } from "./ols-reproduction-fixture.js";

function required<T>(value: T | null | undefined): T { if (value == null) throw Error("fixture_missing"); return value; }

it("binds an adopted OLS target and flags a change to the paper model without changing the historical reference", async () => {
  const f = await reproductionOlsFixture();
  try {
    const reproduction = new KernelReproduction(f.k.database, f.k.projectId);
    const old = await reproduction.save({ requestId: "ols-opinion-contract", parentId: null, contract: f.contract });
    const report = await reproduction.saveReport({ requestId: "ols-opinion-report", parentId: null, contractId: old.id, runId: null, timing: "prospective", sourceRef: null,
      author: { summary: "Synthetic technical acceptance", explanations: [], limitations: "Not executed", rerunConditions: "Authorization required" } });
    await f.k.paperReproduction("prepare", { reportId: report.id, reason: "Adopt this explicitly incomplete synthetic report" }, f.cap);
    const reviewId = required(f.k.hostDraftStatus("reproduction", `reproduction:${report.id}`)?.reviewId);
    const review = f.k.readReview(reviewId, f.cap).review, effect = required(review.effectDraft);
    f.k.commitEffect(review.id, review.version, effect.previewHash, required(effect.authorityCommandId), f.cap);
    const api = new KernelOpinions(f.k.database, f.k.projectId), sourceRef = required(f.paper.sourceRef);
    const opened = await api.open({ requestId: "ols-opinion-open", manuscript: { artifactId: sourceRef.artifactId, revisionId: sourceRef.revisionId }, comments: [{ sourceRef, start: 0, end: 25 }] });
    const evidence = required(opened.availableReproductions.find(row => row.reportId === report.id && row.targetId === "time"));
    expect(evidence).toMatchObject({ reportId: report.id, contractId: old.id, targetId: "time", runId: null,
      ols: { termId: "field:x", metric: "coefficient", modelId: null, valueStatus: "not_executed" } });
    const comment = required(opened.round.comments[0]);
    const item = { id: "ols-item", commentId: comment.id, parentItemId: null, sourceSpan: { start: 0, end: comment.text.length, text: comment.text },
      summary: "Check the selected time coefficient", category: "clarification", target: { status: "unlocated" }, disposition: { kind: "explain", reason: "Author decision" }, workStatus: "blocked", taskLinks: [], changes: [], evidenceRefs: [], resultRefs: [], reproductionRefs: [evidence] };
    const saved = await api.saveDraft({ candidateId: opened.roundCandidateId, expectedDraftId: opened.draftId, requestId: "ols-opinion-save", items: [item], unprocessed: [], responses: [] }, "user");
    await reproduction.save({ requestId: "ols-opinion-model-change", parentId: old.id, contract: { ...f.contract, ols: { ...f.contract.ols, paper: { ...f.contract.ols.paper, covariance: "other" } } } });
    const changed = api.read({ candidateId: opened.roundCandidateId });
    const status = required(changed.reproductionStatuses.find(row => row.itemId === "ols-item" && row.reportId === report.id && row.targetId === "time"));
    expect(status.status).toBe("needs_review");
    expect(status.reasons).toContain("reproduction_target_or_conditions_changed");
    expect(api.read({ candidateId: opened.roundCandidateId, draftId: saved.draftId }).round.items[0]?.reproductionRefs?.[0]).toEqual(evidence);
  } finally { await f.close(); }
});

it("flags a changed paper-model passage even when the selected target comes from a different passage", async () => {
  const f = await reproductionOlsFixture();
  try {
    const modelRef = required(f.paper.sourceRef);
    const passage = (quote: string) => { const start = f.paper.text.indexOf(quote); if (start < 0) throw Error("passage_missing"); return { ref: modelRef, start, end: start + quote.length, quote }; };
    const contract = { ...f.contract, targets: [{ ...required(f.contract.targets[0]), source: passage("time coefficient is 1.7") }],
      ols: { ...f.contract.ols, paper: { ...f.contract.ols.paper, source: passage("Table 1, model A") } } };
    const reproduction = new KernelReproduction(f.k.database, f.k.projectId), saved = await reproduction.save({ requestId: "ols-passage-contract", parentId: null, contract });
    const report = await reproduction.saveReport({ requestId: "ols-passage-report", parentId: null, contractId: saved.id, runId: null, timing: "prospective", sourceRef: null,
      author: { summary: "Synthetic", explanations: [], limitations: "Not run", rerunConditions: "Authorization required" } });
    await f.k.paperReproduction("prepare", { reportId: report.id, reason: "Adopt synthetic incomplete report" }, f.cap);
    const review = f.k.readReview(required(f.k.hostDraftStatus("reproduction", `reproduction:${report.id}`)?.reviewId), f.cap).review, effect = required(review.effectDraft);
    f.k.commitEffect(review.id, review.version, effect.previewHash, required(effect.authorityCommandId), f.cap);
    const api = new KernelOpinions(f.k.database, f.k.projectId);
    const opened = await api.open({ requestId: "ols-passage-opinions", manuscript: { artifactId: modelRef.artifactId, revisionId: modelRef.revisionId }, comments: [{ sourceRef: modelRef, start: 0, end: 25 }] });
    const evidence = required(opened.availableReproductions.find(row => row.reportId === report.id && row.targetId === "time")), comment = required(opened.round.comments[0]);
    const item = { id: "model-passage-item", commentId: comment.id, parentItemId: null, sourceSpan: { start: 0, end: comment.text.length, text: comment.text }, summary: "Model conditions", category: "clarification", target: { status: "unlocated" }, disposition: { kind: "explain", reason: "Author decision" }, workStatus: "blocked", taskLinks: [], changes: [], evidenceRefs: [], resultRefs: [], reproductionRefs: [evidence] };
    await api.saveDraft({ candidateId: opened.roundCandidateId, expectedDraftId: opened.draftId, requestId: "ols-passage-evidence", items: [item], unprocessed: [], responses: [] }, "user");
    const changed = await f.k.intakeMaterial({ requestId: "ols-model-passage-change", name: "synthetic-paper.txt", mode: "text", text: f.paper.text.replace("Table 1, model A", "Table 2, model B") }, f.cap);
    const revisionReview = f.k.createReview("Change model passage", f.cap), revisionReady = await f.k.skipAssessment(revisionReview.id, revisionReview.version, f.cap);
    const revisionPrepared = f.k.prepareEffect(revisionReady.id, revisionReady.version, { kind: "append_revision", candidateId: changed.id, artifactId: modelRef.artifactId, expectedCurrentRevision: modelRef.revisionId, reason: "Synthetic model passage changed" }, f.cap);
    const revisionEffect = required(revisionPrepared.effectDraft);
    f.k.commitEffect(revisionPrepared.id, revisionPrepared.version, revisionEffect.previewHash, required(revisionEffect.authorityCommandId), f.cap);
    const status = required(api.read({ candidateId: opened.roundCandidateId }).reproductionStatuses.find(row => row.itemId === "model-passage-item"));
    expect(status.status).toBe("needs_review");
    expect(status.reasons).toContain("reproduction_model_source_changed");
    expect(reproduction.reportView({ reportId: report.id }).verified).toBe(true);
  } finally { await f.close(); }
});
