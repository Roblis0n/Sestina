import { expect, it } from "vitest";
import { createManuscriptArchive, createManuscriptDocx, createManuscriptDocxReflowManifest, KernelManuscripts, readRevisionArchive } from "@sestina/core";
import { KernelOpinionDocx } from "../../packages/core/src/kernel-opinion-docx.js";
import { KernelManuscriptCollaboration } from "../../packages/core/src/kernel-manuscript-collaboration.js";
import { KernelOpinions } from "../../packages/core/src/kernel-opinions.js";
import { KernelRevisionDeliveries } from "../../packages/core/src/kernel-revision-deliveries.js";
import { addWordCommentReplies, inspectWordCommentConversations, transferWordCommentThreads } from "../../packages/core/src/word-comment-threads.js";
import { wordEnvelope, wordHash } from "../../packages/core/src/kernel-word-history.js";
import { inspectManuscriptWordReturn } from "../../packages/core/src/manuscript-tracked.js";
import { packWordArchive, readWordBody } from "../../packages/core/src/word-manuscript-xml.js";
import { augmentManuscriptHandoff } from "../../apps/desktop/src/manuscript-documents.js";
import { decodeManuscriptHandoffPreview } from "../../apps/research-room/client/src/api/manuscript-dto.js";
import { decodeOpinionWordFollowUpIndex, decodeOpinionWordFollowUpPreview, decodeOpinionWordFollowUpRead } from "../../apps/research-room/client/src/api/opinions-dto.js";
import { agentFixture } from "./agent-fixture.js";

function required<T>(value: T | null | undefined): T {
  if (value == null) throw Error("discussion_fixture_missing");
  return value;
}
const document = { name: "Study", description: "", title: "Results", preface: "", groupBy: "none",
  includeLocation: true, includeEvidence: false, includeAttachments: false, includeHistory: true, docx: false, pdf: false };
const author = "Author";
const question = (text: string, n: number) => ({ text, author: "Reviewer", date: "2026-01-01T00:00:00Z", commentId: String(n),
  paragraphId: String(10000000 + n), durableId: String(20000000 + n), supported: true, externalState: "open" as const });

it("delivers two independently verified roots, reopens both and takes the next question only on its own branch", async () => {
  const f = await agentFixture(false, "Synthetic questions");
  try {
    const { k, cap } = f;
    const manuscripts = new KernelManuscripts(k.database, k.projectId), opinions = new KernelOpinions(k.database, k.projectId);
    const deliveries = new KernelRevisionDeliveries(k.database, k.projectId), docx = new KernelOpinionDocx(k.database, k.projectId);
    const commit = (review: ReturnType<typeof k.readReview>["review"]) => {
      const effect = required(review.effectDraft);
      const receipt = k.commitEffect(review.id, review.version, effect.previewHash, required(effect.authorityCommandId), cap);
      return { artifactId: required(receipt.resultingObjects.find(row => row.kind === "artifact")?.id),
        revisionId: required(receipt.resultingObjects.find(row => row.kind === "revision")?.id), receiptId: receipt.id };
    };
    const seed = await manuscripts.create({ requestId: "seed", title: "Study", language: "en" });
    const { manuscriptId } = seed.manuscript;
    const blockId = required(seed.manuscript.sections.find(row => row.kind === "introduction")?.blocks[0]?.id);
    const adopt = async (base: string, text: string, key: string) => {
      const draft = await manuscripts.save({ manuscriptId, draftId: base, requestId: "save-" + key, edits: [{ blockId, text }] });
      const draftId = draft.manuscript.draftId;
      const prepared = await k.manuscriptPrepareAdoption({ manuscriptId, draftId, previewHash: draft.previewHash,
        requestId: "review-" + key, reason: "Author review", target: null }, cap);
      const { receiptId, ...ref } = commit(prepared.review);
      manuscripts.recordAdoption({ manuscriptId, draftId, receiptId });
      const identity = { ...ref, manuscriptId, draftId };
      const projection = manuscripts.exportProjection(identity);
      const original = await createManuscriptDocx(projection);
      return { identity, receiptId, projection, original, text };
    };
    type Version = Awaited<ReturnType<typeof adopt>>;
    const receive = async (version: Version, bytes: Uint8Array, name: string) => (await manuscripts.externalImport({
      manuscriptId, baselineDraftId: version.identity.draftId, baselineReceiptId: version.receiptId, format: "docx",
      name: name + ".docx", requestId: "receive-" + name }, bytes)).snapshot.candidateId;
    const open = async (candidateId: string, text: string) => {
      const preview = docx.preview({ candidateId });
      const id = required(preview.comments.find(comment => comment.text === text)).commentId;
      return docx.import({ candidateId, commentIds: [id], previewHash: preview.previewHash, requestId: "import-question" });
    };
    const answer = async (opened: Awaited<ReturnType<typeof open>>, key: string, text: string) => {
      const comment = required(opened.round.comments.at(-1));
      const itemId = opened.round.items.find(item => item.commentId === comment.id)?.id ?? "item-" + key;
      const item = { id: itemId, commentId: comment.id, parentItemId: null,
        sourceSpan: { start: 0, end: comment.text.length, text: comment.text }, summary: comment.text, category: "clarification",
        target: { status: "unlocated" }, disposition: { kind: "explain", reason: "Define records" }, workStatus: "blocked",
        taskLinks: [], changes: [], evidenceRefs: [], resultRefs: [], reproductionRefs: [] };
      const candidateId = opened.roundCandidateId;
      const saved = await opinions.saveDraft({ candidateId, expectedDraftId: opened.draftId, requestId: "edit-" + key,
        items: [...opened.round.items.filter(other => other.id !== itemId), item], unprocessed: [],
        responses: [...opened.round.responses.filter(row => !row.itemIds.includes(itemId)), { id: "response-" + key, itemIds: [itemId],
          selected: true, text, status: "draft", staleReasons: [], claimBindings: [], unverifiedClaims: [] }] }, "user");
      const reviewed = comment.followUp ? await opinions.reviewResponseBasis({ candidateId, draftId: saved.draftId,
        responseId: "response-" + key, requestId: "basis-" + key, reason: "Reviewed the discussion and revised disposition" }) : saved;
      const scope = { candidateId, draftId: reviewed.draftId };
      const matrix = commit(await k.prepareOpinionMatrix({ ...scope, requestId: "matrix-" + key, reason: "Exact selection" }, cap));
      const replies = commit(await k.prepareOpinionReplies({ ...scope, matrix, scope: [itemId],
        requestId: "reply-" + key, reason: "Adopt reply" }, cap));
      return { scope: { ...scope, itemId }, entry: { matrix, replies, reportIds: [] }, thread: { itemId, replyRevisionId: replies.revisionId } };
    };
    const send = async (version: Version, revisionDelivery: unknown, path = "所选稿件（含原批注）.docx") => {
      const selection = { ...version.identity, attachments: [], revisionDelivery };
      const preview = deliveries.handoff.preview(selection);
      const prepared = deliveries.handoff.prepare(selection, preview.previewHash, version.original);
      const files = augmentManuscriptHandoff(prepared.files, [{ format: "docx", bytes: version.original }], {
        artifactId: version.identity.artifactId, revisionId: version.identity.revisionId,
        projectionHash: version.projection.projectionHash, generatorVersion: "synthetic", layoutVersion: "synthetic" });
      const { wordBytes, ...meta } = readRevisionArchive(createManuscriptArchive(files), path);
      const history = await deliveries.recordHistory({ ...meta, archivePath: "test.zip", source: "export", selection });
      const bytes = required(wordBytes), registered = await docx.registerWordSource(meta.index, bytes);
      const { deliveryIndex, ...prior } = registered;
      return { deliveryIndex, bytes, prior: { ...prior, historyId: history.historyId }, history, preview, files };
    };
    const first = await adopt(seed.manuscript.draftId, "Records per site. Later observation.", "first");
    const anchor = required(createManuscriptDocxReflowManifest(first.projection).anchors.find(row => row.blockId === blockId && row.role === "author"));
    const locate = (quote: string) => ({ ...anchor, start: first.text.indexOf(quote), end: first.text.indexOf(quote) + quote.length, quote });
    const branch = { ...locate("Later observation"), messages: ["Why?", "Previous.", "Earlier.", "Which?"].map(question) };
    const old = await answer(await open(await receive(first, transferWordCommentThreads(first.original, [branch]), "old"), "Why?"),
      "old", "The later observation.");
    const sent = await send(first, { document, entries: [old.entry], wordReplies: { author: "Original author" } },
      "带批注答复的研究稿件.docx");
    expect(sent.deliveryIndex.schemaVersion).toBe("2.0.0");
    const mixed = transferWordCommentThreads(first.original, [
      { ...locate("Records"), messages: [question("How many?", 5)] }, branch,
    ]);
    const body = readWordBody(mixed, first.projection);
    const rewritten = body.xml.replace(">Records<", '>Records</w:t></w:r><w:ins w:id="99" w:author="Reviewer"><w:r><w:t> here</w:t></w:r></w:ins><w:r><w:t><');
    const returned = packWordArchive({ ...body.parts, "word/document.xml": Buffer.from(rewritten) });
    const fresh = await answer(await open(await receive(first, returned, "mixed"), "How many?"), "new", "Two records.");
    const second = await adopt(first.identity.draftId, "Records from one site. Later observation.", "second");
    const carry = { ...old.thread, ...sent.prior };
    const joint = (threads: unknown[]) => ({ document, entries: [old.entry, fresh.entry],
      tracked: { baseRevisionId: first.identity.revisionId, author, includeChanges: true, includeEvidence: false },
      wordReplies: { author, mode: "selected_manuscript", threads } });
    const check = (threads: unknown[]) => deliveries.handoff.preview({ ...second.identity, attachments: [], revisionDelivery: joint(threads) });
    const unresolved = check([carry, fresh.thread]);
    expect(decodeManuscriptHandoffPreview(unresolved).revisionDelivery?.wordThreadTransfer?.items[1]).toMatchObject({ status: "skipped", appendReply: true,
      relocationPreview: { priorText: "Records here per site. Later observation.", sourceDigest: wordHash(returned) } });
    const relocation = { itemId: fresh.thread.itemId, sourceRevisionId: first.identity.revisionId, targetRevisionId: second.identity.revisionId,
      blockId, start: 0, end: 7, quote: "Records", confirmed: true, sourceDigest: wordHash(returned) };
    const chosen = { ...fresh.thread, relocations: [relocation] };
    expect(() => check([carry, { ...chosen, relocations: [{ ...relocation, sourceDigest: wordHash(sent.bytes) }] }])).toThrow();
    expect(() => check([{ ...carry, historyId: "other" }, chosen])).toThrow();
    const start = second.text.indexOf("Later");
    const overlap = check([carry, { ...chosen, relocations: [{ ...relocation, start, end: start + 5, quote: "Later" }] }]);
    expect(overlap.revisionDelivery?.wordThreadTransfer?.items.map(item => item.status === "skipped" && item.reason))
      .toEqual(["target_anchor_overlap", "target_anchor_overlap"]);
    const packageOne = await send(second, joint([carry, chosen]));
    expect(packageOne.deliveryIndex.schemaVersion).toBe("2.1.0");
    expect(decodeOpinionWordFollowUpIndex(packageOne.deliveryIndex, { ...first.identity, receiptId: first.receiptId }).manuscript)
      .toEqual({ ...second.identity, receiptId: second.receiptId });
    expect(decodeManuscriptHandoffPreview(packageOne.preview).revisionDelivery?.wordThreadTransfer?.items)
      .toMatchObject([{ status: "ready", appendReply: false, source: { digest: wordHash(sent.bytes) } },
        { status: "ready", appendReply: true, source: { digest: wordHash(returned) } }]);
    const conversations = inspectWordCommentConversations(packageOne.bytes);
    expect(conversations.map(thread => [thread.root.durableId, thread.replies.length, thread.replies.at(-1)?.author]))
      .toEqual([["20000005", 1, author], ["20000000", 4, "Original author"]]);
    const combined = Buffer.from(required(packageOne.files.find(file => file.name === "研究稿件（显示修订与讨论）.docx")?.base64), "base64");
    const tracked = inspectManuscriptWordReturn({ target: second.projection, sentDocx: combined, returnedDocx: combined,
      tracked: packageOne.deliveryIndex.tracked as Parameters<typeof inspectManuscriptWordReturn>[0]["tracked"] });
    expect(tracked.comments).toHaveLength(7);
    expect(tracked.comments.every(item => item.status === "historical")).toBe(true);
    const root = required(conversations[0]);
    const response = addWordCommentReplies(packageOne.bytes, [{ parentCommentId: root.parentCommentId, quote: root.quote,
      commentText: root.commentText, replyText: "Equal weight?", author: "Reviewer" }]);
    const followUp = { ...fresh.scope, sentCandidateId: packageOne.prior.sourceCandidateId,
      returnCandidateId: await receive(second, response, "follow-up"), deliveryIndex: packageOne.deliveryIndex };
    const combinedReply = addWordCommentReplies(combined, [{ parentCommentId: root.parentCommentId, quote: root.quote,
      commentText: root.commentText, replyText: "Clarify the units.", author: "Reviewer" }]);
    const fromRevision = { ...followUp, returnCandidateId: await receive(second, combinedReply, "tracked-follow-up") };
    expect(docx.followUpPreview(fromRevision).followUps).toEqual([]);
    const collation = new KernelManuscriptCollaboration(k.database, k.projectId);
    const registration = { manuscriptId, historyId: packageOne.history.historyId, sentBytes: combined,
      sentPath: "研究稿件（显示修订与讨论）.docx", index: packageOne.deliveryIndex, name: "tracked-follow-up.docx", label: "Editor" };
    await collation.receive(registration, combinedReply);
    expect(docx.followUpPreview(fromRevision).followUps).toMatchObject([{ text: "Clarify the units.", alreadyImported: false }]);
    const revisedBody = readWordBody(combinedReply, second.projection);
    const revisedXml = revisedBody.xml.replace("observation", "experiment");
    expect(revisedXml).not.toBe(revisedBody.xml);
    const otherBody = packWordArchive({ ...revisedBody.parts, "word/document.xml": Buffer.from(revisedXml) });
    await collation.receive(registration, otherBody);
    expect(docx.followUpPreview({ ...fromRevision, returnCandidateId: await receive(second, otherBody, "changed-paragraph") })
      .followUps).toEqual([]);
    const other = required(conversations[1]);
    const current = required(createManuscriptDocxReflowManifest(second.projection).anchors.find(row => row.blockId === blockId && row.role === "author"));
    const moved = transferWordCommentThreads(second.original, [
      { ...current, ...required(root.anchor), quote: root.quote, messages: [root.root, ...root.replies, required(other.replies[0])] },
      { ...current, ...required(other.anchor), quote: other.quote, messages: [other.root, ...other.replies.slice(1)] },
    ]);
    const wrongBranch = docx.followUpPreview({ ...followUp, returnCandidateId: await receive(second, moved, "moved") });
    expect(wrongBranch.followUps).toEqual([]);
    expect(wrongBranch.differences[0]?.code).toBe("returned_reply_identity_ambiguous");
    const altered = readWordBody(packageOne.bytes, second.projection);
    const changedText = altered.xml.replace("from one site", "from one case");
    expect(changedText).not.toBe(altered.xml);
    const tampered = packWordArchive({ ...altered.parts, "word/document.xml": Buffer.from(changedText) });
    const forged = structuredClone(packageOne.deliveryIndex);
    const file = required((forged.files as { path: string; bytes: number; digest: string }[]).find(row => row.path === "所选稿件（含原批注）.docx"));
    file.bytes = tampered.byteLength;
    file.digest = wordHash(tampered);
    await expect(docx.registerWordSource(forged, tampered)).rejects.toThrow("relation_mismatch");
    const preview = docx.followUpPreview(followUp);
    expect(decodeOpinionWordFollowUpPreview(preview).followUps).toMatchObject([{ text: "Equal weight?", alreadyImported: false }]);
    expect(docx.followUpPreview({ ...followUp, ...old.scope }).followUps).toEqual([]);
    const imported = await docx.followUpImport({ ...followUp, previewHash: preview.previewHash, requestId: "word-next-question",
      followUpIds: preview.followUps.map(item => item.id) });
    const reopened = new KernelOpinionDocx(k.database, k.projectId);
    const reviewed = { ...followUp, draftId: imported.draftId };
    const again = reopened.followUpPreview(reviewed);
    expect(again.followUps[0]?.alreadyImported).toBe(true);
    const repeated = await reopened.followUpImport({ ...reviewed, previewHash: again.previewHash, requestId: "word-next-question-again",
      followUpIds: again.followUps.map(item => item.id) });
    expect(repeated.draftId).toBe(imported.draftId);
    expect(repeated.round.comments).toEqual(imported.round.comments);
    const final = await answer(imported, "extra", "Mean per site.");
    const revised = await adopt(second.identity.draftId, second.text + " Include a site mean.", "third");
    const finalPackage = await send(revised, { document, entries: [old.entry, final.entry],
      tracked: { baseRevisionId: second.identity.revisionId, author, includeChanges: true, includeEvidence: false },
      wordReplies: { author, mode: "selected_manuscript", threads: [{ ...old.thread, ...packageOne.prior }, final.thread] } });
    const finalCombined = Buffer.from(required(finalPackage.files.find(file => file.name === "研究稿件（显示修订与讨论）.docx")?.base64), "base64");
    const finalTracked = inspectManuscriptWordReturn({ target: revised.projection, sentDocx: finalCombined, returnedDocx: finalCombined,
      tracked: finalPackage.deliveryIndex.tracked as Parameters<typeof inspectManuscriptWordReturn>[0]["tracked"] });
    expect(finalTracked.comments).toHaveLength(9);
    expect(finalTracked.comments.every(item => item.status === "historical")).toBe(true);
    const envelope = wordEnvelope(finalPackage.deliveryIndex, k.projectId);
    const verified = envelope.rows.map(item => docx.verifySentThread(envelope, item, finalPackage.prior.sourceCandidateId));
    expect(verified.map(item => item.messages.length)).toEqual([5, 4]);
    expect(verified[1]?.messages.map(item => item.text)).toEqual(["How many?", "Two records.", "Equal weight?", "Mean per site."]);
    expect(verified[1]?.messages.map(item => item.replyRevisionId))
      .toEqual([undefined, fresh.thread.replyRevisionId, undefined, final.thread.replyRevisionId]);
    const third = docx.followUpPreview({ ...fresh.scope, draftId: final.scope.draftId, sentCandidateId: finalPackage.prior.sourceCandidateId,
      returnCandidateId: finalPackage.prior.sourceCandidateId, deliveryIndex: finalPackage.deliveryIndex });
    expect(third.differences).toEqual([]);
    expect(third.followUps).toEqual([]);
    const changed = wordEnvelope(structuredClone(finalPackage.deliveryIndex), k.projectId);
    const wrong = required(changed.rows[1]);
    wrong.row.source = required(changed.rows[0]).row.source;
    expect(() => docx.verifySentThread(changed, wrong, finalPackage.prior.sourceCandidateId)).toThrow();
    const trackedInput = { ...fromRevision, draftId: final.scope.draftId };
    const revisedPreview = reopened.followUpPreview(trackedInput);
    const revisedImport = await reopened.followUpImport({ ...trackedInput, previewHash: revisedPreview.previewHash,
      requestId: "tracked-next-question", followUpIds: revisedPreview.followUps.map(item => item.id) });
    const trackedLink = reopened.readFollowUp({ candidateId: revisedImport.roundCandidateId, draftId: revisedImport.draftId,
      commentId: required(revisedImport.round.comments.at(-1)).id });
    const history = decodeOpinionWordFollowUpRead({ ...trackedLink, deliveries: deliveries.wordOrigins(trackedLink) });
    expect(history.sent).toMatchObject({ digest: wordHash(combined), name: registration.sentPath });
    expect(history.returned.digest).toBe(wordHash(combinedReply));
    expect(history.deliveries).toMatchObject([{ historyId: packageOne.history.historyId }]);
  } finally { await f.close(); }
}, 120_000);
