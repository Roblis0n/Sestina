import { expect, it, vi } from "vitest";
import { KernelManuscripts } from "@sestina/core";
import { KernelFault } from "@sestina/research";
import { KernelOpinions } from "../../packages/core/src/kernel-opinions.js";
import { KernelResults } from "../../packages/core/src/kernel-results.js";
import { adopt, fixtureFor, method, required } from "./analysis-units-fixture.js";

it("links only exact adopted uses, across manuscripts and the selected sentence of a formal response", async () => {
  const f = await fixtureFor("site,reading\nA,10\nA,14\n");
  const { k, cap, observation } = f;
  try {
    const reference = await adopt(f, (await k.intakeMaterial({
      requestId: "lookup", name: "mapping.csv", mode: "text", text: "key,label\nA,x\n",
    }, cap)).id);
    const recipe = { observation, reference, rule: { observationKey: "site", referenceKey: "key",
      columns: [{ referenceColumn: "label", outputColumn: "category" }] } };
    const preview = k.previewAnalysisTableJoin(recipe, cap);
    const joined = await adopt(f, (await k.saveAnalysisTableJoin({
      ...recipe, confirmationDigest: required(preview.confirmationDigest),
    }, cap)).candidateId);
    const sourceRef = await f.execute("analysis-used", method, joined);
    const different = await f.execute("same-data-new-execution", method, joined);
    const results = new KernelResults(k.database, k.projectId);
    const draft = await results.createLocal({ requestId: "units-results", sourceRef, writingGoal: "Verified readings" });
    const review = await k.prepareResults({
      runId: draft.runId, candidateId: draft.candidateId, requestId: "adopt-results",
      expectedDraftId: draft.draftId, target: null, reason: "Report observations",
    }, cap);
    const commit = (prepared: typeof review) => {
      const effect = required(prepared.effectDraft);
      const receipt = k.commitEffect(prepared.id, prepared.version, effect.previewHash, required(effect.authorityCommandId), cap);
      return {
        artifactId: required(receipt.resultingObjects.find(object => object.kind === "artifact")?.id),
        revisionId: required(receipt.resultingObjects.find(object => object.kind === "revision")?.id),
        receiptId: receipt.id,
      };
    };
    const { artifactId, revisionId } = commit(review);
    const manuscripts = new KernelManuscripts(k.database, k.projectId);
    const create = (title: string) => manuscripts.create({ requestId: "draft-" + title, title, language: "en",
      selected: { briefVersionId: null, design: null, literature: null, results: { artifactId, revisionId }, reproductionReportId: null } });
    const accept = async (title: string) => {
      const created = await create(title), { manuscriptId, draftId } = created.manuscript;
      const prepared = await k.manuscriptPrepareAdoption({ manuscriptId, draftId, previewHash: created.previewHash,
        requestId: "adopt-" + title, reason: "Adopt the annotated table", target: null }, cap);
      return { manuscriptId, draftId, ...commit(prepared.review) };
    };
    const manuscript = await accept("First");
    await accept("Second");
    await create("Unadopted");
    const scope = { sourceRef, group: { kind: "overall", group: null } };
    const opened = k.analysisUnits(scope, cap);
    const uses = required(opened.uses);
    expect(uses.unavailable).toBe(0);
    expect(new Set(uses.items.filter(row => row.kind === "table").map(row => row.title))).toEqual(new Set(["First", "Second"]));
    expect(uses.items.some(row => row.title === "Unadopted")).toBe(false);
    expect(uses.items.some(row => row.kind === "body")).toBe(true);
    expect(k.analysisUnits({ ...scope, sourceRef: different }, cap).uses).toEqual({ items: [], unavailable: 0 });

    const opinions = new KernelOpinions(k.database, k.projectId);
    const initial = await opinions.open({ requestId: "open", manuscript,
      comments: [{ sourceRef: f.source.sourceRef, start: 0, end: f.source.text.length }] });
    const comment = required(initial.round.comments[0]);
    const sentence = "Two observations are counted.";
    const saved = await opinions.saveDraft({ candidateId: initial.candidateId, expectedDraftId: initial.draftId, requestId: "item",
      items: [{ id: "item", commentId: comment.id, parentItemId: null, sourceSpan: { start: 0, end: comment.text.length, text: comment.text },
        summary: "Clarify units", category: "clarification", target: { status: "unlocated" },
        disposition: { kind: "explain", reason: "State the counting rule" }, workStatus: "blocked", taskLinks: [], changes: [], evidenceRefs: [], resultRefs: [] }],
      unprocessed: [], responses: [{ id: "reply", itemIds: ["item"], text: sentence + " Additional context.",
        selected: true, status: "draft", staleReasons: [], claimBindings: [], unverifiedClaims: [] }] }, "author");
    const common = { candidateId: saved.candidateId, draftId: saved.draftId, manuscriptId: manuscript.manuscriptId,
      afterDraftId: manuscript.draftId, mode: "analysis_units", itemId: "item" };
    const choice = required(opinions.authorChoices(common).choices.find(c =>
      c.fact.kind === "analysis_units" && c.fact.group.kind === "overall" && c.fact.sourceRef.runId === sourceRef.runId));
    const link = { ...common, itemIds: ["item"], choiceIds: [choice.id], reason: "Use the full execution." };
    const linked = await opinions.authorLinkSave({ ...link, previewHash: opinions.authorLinkPreview(link).previewHash, requestId: "associate" });
    const claim = { candidateId: linked.candidateId, draftId: linked.draftId, responseId: "reply",
      start: 0, end: sentence.length, text: sentence, associationIds: [required(linked.round.authorAssociations?.[0]).id],
      reason: "The sentence reports the number of records." };
    const bound = await opinions.authorClaimSave({ ...claim, previewHash: opinions.authorClaimPreview(claim).previewHash, requestId: "bind" });
    const target = { candidateId: bound.candidateId, draftId: bound.draftId };
    const matrix = commit(await k.prepareOpinionMatrix({ ...target, requestId: "matrix", reason: "Adopt matrix" }, cap));
    expect(k.analysisUnits(scope, cap).uses).toEqual(uses);
    const reply = commit(await k.prepareOpinionReplies({ ...target, matrix, scope: ["item"], requestId: "formal", reason: "Adopt reply" }, cap));
    expect(opinions.deliveryChoices({ candidateId: target.candidateId }).replies).toMatchObject([
      { revisionId: reply.revisionId, unitsObservationClaims: [{ groupKind: "overall", group: null, text: sentence }] },
    ]);
    const after = k.analysisUnits(scope, cap);
    expect(after.confirmationDigest).toEqual(opened.confirmationDigest);
    expect(after.uses?.items.filter(row => row.kind === "reply")).toMatchObject([
      { revisionId: reply.revisionId, responseId: "reply", title: "First", excerpt: sentence },
    ]);
    expect(k.analysisUnits({ ...scope, sourceRef: different }, cap).uses?.items).toEqual([]);
    const failedReceipt = vi.spyOn(KernelOpinions.prototype, "receiptForAdoptedRevision").mockImplementationOnce(() => {
      throw new KernelFault("corrupt_state");
    });
    try {
      const isolated = k.analysisUnits(scope, cap);
      expect(isolated.recordMean).toEqual(12);
      expect(isolated.confirmationDigest).toEqual(opened.confirmationDigest);
      expect(isolated.uses).toEqual({ items: uses.items, unavailable: 1 });
    } finally { failedReceipt.mockRestore(); }
  } finally { await f.close(); }
}, 180_000);
