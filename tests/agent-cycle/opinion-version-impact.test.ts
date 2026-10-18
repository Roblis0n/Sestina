import { expect, it } from "vitest";
import type { MaterialSourceRef, OpinionRound } from "@sestina/research";
import { getOpinionDraftInvalidations, getOpinionInvalidations } from "@sestina/core";

const doc = "Alpha statement.\n\nBeta statement.", comments = "Clarify alpha.\n\nRetain beta.";
function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("expected fixture value");
  return value;
}
const ref = (artifactId: string, revisionId: string, text: string): MaterialSourceRef => ({
  schemaVersion: "1.0.0", projectId: "p", artifactId, revisionId, fragmentId: "fragment-1",
  digest: "a".repeat(64), originalDigest: "b".repeat(64),
  locator: { kind: "text", start: 0, end: text.length }, availability: "parsed", permissionVersion: 1,
});
function fixture() {
  const texts = new Map([["doc/v1", doc], ["comments/c1", comments]]), current = new Map([["doc", "v1"], ["comments", "c1"]]);
  const reader = { read(input: { artifactId: string; revisionId: string; fragmentId?: string }) {
    const text = texts.get(`${input.artifactId}/${input.revisionId}`);
    if (text === undefined) throw Error("material_unavailable");
    return { text, newerRevisionId: current.get(input.artifactId) === input.revisionId ? null : current.get(input.artifactId) ?? null,
      fragments: [{ id: "fragment-1", locator: { kind: "text", start: 0, end: text.length } }] };
  } };
  const round = {
    format: "sestina-opinion-round", schemaVersion: "1.0.0", projectId: "p", roundId: "round", version: 1, previousDraftId: null,
    manuscript: { artifactId: "doc", revisionId: "v1", originalDigest: "a".repeat(64), parsedDigest: "b".repeat(64) },
    comments: ["Clarify alpha.", "Retain beta."].map((text, index) => ({ id: `comment-${index}`, text, author: null, date: null, sourceRef: ref("comments", "c1", comments), start: comments.indexOf(text), end: comments.indexOf(text) + text.length, sourceStatus: "current", supersededBy: null })),
    sourceUpdates: [], targetReviews: [],
    items: ["Alpha statement.", "Beta statement."].map((quote, index) => ({
      id: `item-${index}`, commentId: `comment-${index}`, parentItemId: null,
      sourceSpan: { start: 0, end: index ? 12 : 14, text: index ? "Retain beta." : "Clarify alpha." }, summary: quote,
      category: "clarification", target: { status: "confirmed", artifactId: "doc", revisionId: "v1", fragmentId: "fragment-1", start: doc.indexOf(quote), end: doc.indexOf(quote) + quote.length, quote },
      disposition: { kind: "adopt", reason: "Author decision" }, workStatus: "not_started", taskLinks: [], changes: [], evidenceRefs: [], resultRefs: [],
    })), unprocessed: [],
    responses: [0, 1].map(index => ({ id: `response-${index}`, itemIds: [`item-${index}`], selected: true, text: "Author response", status: "draft", staleReasons: [], claimBindings: [], unverifiedClaims: [] })),
  } as OpinionRound;
  return { reader, texts, current, round };
}

it("marks only the response whose exact manuscript span changed, preserving a provably unchanged suffix after a length change", () => {
  const f = fixture();
  f.texts.set("doc/v2", doc.replace("Alpha statement.", "A clarified alpha statement.")); f.current.set("doc", "v2");
  const invalid = getOpinionInvalidations(f.round, f.reader);
  expect(invalid.map(row => row.responseId)).toEqual(["response-0"]);
  expect(invalid[0]?.reason).toContain("manuscript");
});
it("retains exact unchanged comment correspondence and isolates a rewritten source comment", () => {
  const f = fixture();
  f.texts.set("comments/c2", comments.replace("Clarify alpha.", "Clarify alpha and its scope.")); f.current.set("comments", "c2");
  expect(getOpinionInvalidations(f.round, f.reader).map(row => row.responseId)).toEqual(["response-0"]);
});
it("uses author-confirmed exact source mappings after insertions while staling only rewritten comments", () => {
  const f = fixture(), revisedComments = "New reviewer note.\n\nClarify alpha.\n\nRetain beta revised.";
  f.texts.set("comments/c2", revisedComments); f.current.set("comments", "c2");
  const oldFirst = required(f.round.comments[0]), oldSecond = required(f.round.comments[1]), unchangedText = "Clarify alpha.", changedText = "Retain beta revised.";
  const nextFirst = { ...oldFirst, id: "comment-0-v2", text: unchangedText, sourceRef: ref("comments", "c2", revisedComments),
    start: revisedComments.indexOf(unchangedText), end: revisedComments.indexOf(unchangedText) + unchangedText.length,
    sourceStatus: "current" as const, supersededBy: null };
  const nextSecond = { ...oldSecond, id: "comment-1-v2", text: changedText, sourceRef: ref("comments", "c2", revisedComments),
    start: revisedComments.indexOf(changedText), end: revisedComments.indexOf(changedText) + changedText.length,
    sourceStatus: "current" as const, supersededBy: null };
  f.round.comments = [
    { ...oldFirst, sourceStatus: "superseded", supersededBy: nextFirst.id },
    { ...oldSecond, sourceStatus: "superseded", supersededBy: nextSecond.id },
    nextFirst,
    nextSecond,
  ];
  f.round.sourceUpdates = [{ id: "source-update-1", artifactId: "comments", fromRevisionId: "c1", toRevisionId: "c2", previousDraftId: "draft-1",
    entries: [
      { id: "entry-exact", status: "exact_preserved", oldCommentIds: [oldFirst.id], newCommentIds: [nextFirst.id], reason: "Author confirmed exact match." },
      { id: "entry-changed", status: "changed_pending", oldCommentIds: [oldSecond.id], newCommentIds: [nextSecond.id], reason: "Text changed." },
    ] }];
  expect(getOpinionInvalidations(f.round, f.reader).map(row => row.responseId)).toEqual(["response-1"]);
});
it("does not treat an already adopted change as stale merely because the frozen manuscript baseline is older", () => {
  const f = fixture();
  f.texts.set("doc/v2", doc.replace("Alpha statement.", "A clarified alpha statement.")); f.current.set("doc", "v2");
  required(f.round.items[0]).changes = [{ id: "change", itemIds: ["item-0"], artifactId: "doc", baseRevisionId: "v1", newRevisionId: "v2", receiptId: "receipt", editIds: ["edit"], afterRefs: [] }];
  expect(getOpinionInvalidations(f.round, f.reader)).toEqual([]);
  f.texts.set("doc/v3", "A clarified alpha statement.\n\nBeta statement changed."); f.current.set("doc", "v3");
  expect(getOpinionInvalidations(f.round, f.reader).map(row => row.responseId)).toEqual(["response-1"]);
});
it("accepts only a current author-confirmed target reanchor as review of prior adopted manuscript changes", () => {
  const f = fixture(), revised = "A clarified alpha statement.\n\nBeta statement.", current = "A newly clarified alpha statement.\n\nBeta statement.";
  f.texts.set("doc/v2", revised); f.texts.set("doc/v3", current); f.current.set("doc", "v3");
  const item = required(f.round.items[0]);
  item.changes = [{ id: "change", itemIds: [item.id], artifactId: "doc", baseRevisionId: "v1", newRevisionId: "v2", receiptId: "receipt", editIds: ["edit"], afterRefs: [] }];
  const quote = "newly clarified alpha statement.";
  item.target = { status: "confirmed", artifactId: "doc", revisionId: "v3", fragmentId: "fragment-1", start: current.indexOf(quote), end: current.indexOf(quote) + quote.length, quote };
  Object.assign(f.round, { targetReviews: [{ id: "target-review", itemId: item.id,
    previousTarget: { status: "confirmed", artifactId: "doc", revisionId: "v1", fragmentId: "fragment-1", start: 0, end: 16, quote: "Alpha statement." },
    newTarget: item.target, reviewedChangeIds: ["change"], reason: "Author reviewed the current paragraph." }] });
  expect(getOpinionInvalidations(f.round, f.reader)).toEqual([]);
  // A newer revision after the review invalidates the reanchor and its review of the adopted change.
  f.texts.set("doc/v4", "A final alpha passage.\n\nBeta statement."); f.current.set("doc", "v4");
  expect(getOpinionInvalidations(f.round, f.reader).map(row => row.responseId)).toEqual(["response-0"]);
});
it("preserves history and reports only responses using evidence whose selected span changed", () => {
  const f = fixture();
  f.texts.set("evidence/e1", "Original evidence."); f.texts.set("evidence/e2", "Revised evidence."); f.current.set("evidence", "e2");
  required(f.round.items[1]).evidenceRefs = [ref("evidence", "e1", "Original evidence.")];
  const before = structuredClone(f.round);
  expect(getOpinionInvalidations(f.round, f.reader).map(row => row.responseId)).toEqual(["response-1"]);
  expect(f.round).toEqual(before);
});
it("isolates author disposition changes to linked responses while retaining all prior response text", () => {
  const f = fixture(), next = structuredClone(f.round);
  required(next.items[1]).disposition = { kind: "disagree", reason: "The requested removal conflicts with the retained evidence." };
  expect(getOpinionDraftInvalidations(f.round, next).map(row => row.responseId)).toEqual(["response-1"]);
  expect(next.responses.map(row => row.text)).toEqual(f.round.responses.map(row => row.text));
});
it("does not carry a previous response to a different item without review", () => {
  const f = fixture(), next = structuredClone(f.round);
  required(next.responses[0]).itemIds = ["item-1"];
  expect(getOpinionDraftInvalidations(f.round, next).map(row => row.responseId)).toEqual(["response-0"]);
});
