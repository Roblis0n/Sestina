import { createRequire } from "node:module";
import { describe, expect, it, vi } from "vitest";
import { decodeCorrectionList, decodeCorrectionPage, decodeCorrectionPlan, decodeObservationCorrection } from "../../apps/research-room/client/src/api/observation-correction-dto.js";
import { decodeCorrectionImpact } from "../../apps/research-room/client/src/api/correction-publication-dto.js";
import { decodeRevisionDeliverySelection } from "../../apps/research-room/client/src/api/revision-delivery-dto.js";
import { ObservationCorrectionEditor, correctionPreviewMatches, correctionSelection } from "../../apps/research-room/client/src/components/product/ObservationCorrectionEditor.js";
import { ObservationCorrectionAnalysis } from "../../apps/research-room/client/src/components/product/ObservationCorrectionAnalysis.js";
import { ObservationCorrectionPaper } from "../../apps/research-room/client/src/components/product/ObservationCorrectionPaper.js";
import { correctionProgress } from "../../apps/research-room/client/src/components/product/ObservationCorrectionProgress.js";
import { restoreSelection } from "../../apps/research-room/client/src/components/product/RevisionDeliveryWorkspace.js";
import { parseKernelRoute } from "../../apps/research-room/client/src/routing/kernel-route.js";
import { observationBase } from "./observation-fixture.js";

const appRequire = createRequire(new URL("../../apps/research-room/package.json", import.meta.url));
const { createElement } = appRequire("react") as { createElement: (component: unknown, props: unknown) => unknown };
const { renderToStaticMarkup } = appRequire("react-dom/server") as { renderToStaticMarkup: (element: unknown) => string };

const observation = { artifactId: "original", revisionId: "original-v2", name: "Observations", version: 2, digest: "a".repeat(64) };
const page = { observation, columns: ["station", "reading"], rows: [{ record: 1, line: 2, endLine: 3, values: ["multi\nline", "18"] }], offset: 0, rowTotal: 1 };
const edit = { record: 1, column: "reading", replacement: "", reason: "Calibration note marks the reading missing" };
const preview = { observation, record: 1, line: 2, endLine: 3, column: "reading", original: "18", replacement: "", reason: edit.reason,
  rowTotal: 1, outputDigest: "b".repeat(64), confirmationDigest: "c".repeat(64), candidateId: null, corrected: null, reviewId: null, current: false };

describe("Observation correction renderer", () => {
  it("offers historical wording only for the unrerun method and leaves the decision open", () => {
    const method = { blockId: "earlier", kind: "methods", section: "methods", title: "Methods", before: "Earlier run",
      action: "remove", proposed: "", editable: false };
    const view = { results: { adopted: {} }, figure: { adopted: {} }, manuscript: null, drafts: [], evidence: [],
      blocks: [method, { ...method, blockId: "placeholder", kind: "prose" }] };
    const show = (en: boolean) => renderToStaticMarkup(createElement(ObservationCorrectionPaper,
      { en, papers: [], view, busy: false, readOnly: false, afterRefs: [] }));
    expect(show(false)).toContain("本轮未复算的早期方法");
    expect(show(false).match(/value="historical"/g)).toHaveLength(1);
    expect(show(true)).toContain('value="" selected="">Defer for review');
    expect(show(true)).toContain("Keep the original text and evidence as historical");
  });

  it("keeps the unverified side and the delivery draft distinct from completion on return", () => {
    const partial = correctionProgress(false, { complete: false, sides: [{ sourceRef: {}, runStatus: "completed" },
      { sourceRef: null, runStatus: "unknown" }] }, undefined, undefined);
    expect(partial.analysis).toContain("1/2");
    expect(partial.analysis).toContain("待核实");
    const done = { complete: true, sides: [{ sourceRef: {}, runStatus: "completed" }, { sourceRef: {}, runStatus: "completed" }] };
    const draft = { stage: "done" as const, version: 7, items: [{}, {}], deliveryDraft: {}, deliveryHistoryId: null };
    const completed = correctionProgress(true, done, { manuscript: {}, results: { adopted: {} }, figure: { adopted: {} } }, draft);
    expect(completed.paper).toContain("v7");
    expect(completed.reply).toContain("Delivery draft");
    expect(correctionProgress(true, done, undefined, { ...draft, deliveryHistoryId: "history" }).reply).toContain("Recorded");
  });
  it("opens the correction workspace from a stable project route", () => {
    expect(parseKernelRoute("/project/research-correction", "?artifact=original&revision=original-v2")).toEqual({ page: "correction" });
  });

  it("derives the exact old cell and requires a new preview when any confirmed value changes", () => {
    const decoded = decodeCorrectionPage(page);
    expect(correctionSelection(decoded, edit)).toEqual({ observation: { artifactId: "original", revisionId: "original-v2" }, record: 1,
      column: "reading", original: "18", replacement: "", reason: edit.reason });
    expect(correctionPreviewMatches(decoded, edit, decodeObservationCorrection(preview))).toBe(true);
    expect(correctionPreviewMatches(decoded, { ...edit, reason: "Changed reasoning" }, decodeObservationCorrection(preview))).toBe(false);
    expect(correctionPreviewMatches(decoded, { ...edit, column: "station" }, decodeObservationCorrection(preview))).toBe(false);
    expect(correctionPreviewMatches(decoded, { ...edit, replacement: "19" }, decodeObservationCorrection(preview))).toBe(false);
    expect(correctionSelection(decoded, { ...edit, record: 2 })).toBeUndefined();
    expect(correctionSelection(decoded, { ...edit, replacement: "18" })).toBeUndefined();
    expect(() => decodeCorrectionPage({ ...page, rows: [{ ...page.rows[0], endLine: 1 }] })).toThrow();
  });

  it("shows the selected cell and precise difference in both languages and disables writes with read-only access", () => {
    const render = (en: boolean, readOnly = false) => renderToStaticMarkup(createElement(ObservationCorrectionEditor, {
      en, readOnly, busy: false, page: decodeCorrectionPage(page), edit, preview: decodeObservationCorrection(preview),
      onEdit: vi.fn(), onPage: vi.fn(), onPreview: vi.fn(), onSave: vi.fn(),
    }));
    expect(render(true)).toContain("CSV lines 2–3");
    expect(render(true)).toContain("Save correction candidate");
    expect(render(false)).toContain("CSV 第 2–3 行");
    expect(render(false)).toContain("空字段");
    expect(render(true, true)).toMatch(/<button[^>]+disabled[^>]*><span>Save correction candidate/);
  });

  it("decodes the actual source, impact and single-side progress from a real local Kernel", async () => {
    const { fixture, beforeRefs, input, call, plan, prepare, execute } = await observationBase();
    try {
      const observation = fixture.observation;
      const list = decodeCorrectionList(await call("list", {}));
      expect(list.pairs[0]?.beforeRefs).toEqual(beforeRefs);
      expect(decodeCorrectionList({ ...list, pairs: list.pairs.map(pair => ({ ...pair, beforeRefs: pair.beforeRefs.map(ref => ({ ...ref, input: { ...ref.input, parser: "csv-parse/6.1.0" } })) })) }).pairs).toHaveLength(1);
      const page = decodeCorrectionPage(await call("read", { observation }));
      expect(page.rows[2]?.values).toEqual(["B", "30"]);
      const impact = decodeCorrectionImpact(await call("impact", { observation }));
      expect(impact.runs.map(run => run.sourceRef.runId).sort()).toEqual(beforeRefs.map(ref => ref.runId).sort());
      const affected = decodeCorrectionImpact(await call("impact", { observation, candidateId: input.candidateId }));
      const records = beforeRefs.map(ref => affected.runs.find(run => run.sourceRef.runId === ref.runId)?.record);
      expect(records).toMatchObject([
        { sourceRecord: 3, subject: "B", value: 30, status: "included", referenceRecord: null, group: null, valueField: true },
        { sourceRecord: 3, subject: "B", value: 30, status: "included", referenceRecord: 4, group: "甲", valueField: true },
      ]);
      await expect(call("impact", { observation: { ...observation, revisionId: beforeRefs[0].input.revisionId }, candidateId: input.candidateId })).rejects.toThrow();
      const pending = decodeCorrectionPlan(await plan());
      expect(pending.sides[0].preparation?.retainedMissingValues).toBe(1);
      expect(pending.complete).toBe(false);
      await prepare(0);
      const resumed = decodeCorrectionImpact(await call("impact", { observation, candidateId: input.candidateId }));
      expect(resumed.resumeRunIds).toEqual(beforeRefs.map(ref => ref.runId));
      await execute(0);
      const oneSide = decodeCorrectionPlan(await plan());
      expect(oneSide.sides[0].rows[0]?.after).toMatchObject({ mean: 36, effectiveRows: 4 });
      expect(oneSide.sides[1].sourceRef).toBeNull();
      expect(oneSide.afterRefs).toBeNull();
      const html = renderToStaticMarkup(createElement(ObservationCorrectionAnalysis, { projectId: fixture.k.projectId, en: true, readOnly: false, busy: false,
        pairs: list.pairs, pair: list.pairs[0], plan: oneSide, onSelect: vi.fn(), onJoin: vi.fn(), onRun: vi.fn(), onReview: vi.fn(), onOpenRun: vi.fn(), onRefresh: vi.fn() }));
      expect(html).toContain("No valid values");
      expect(html).toContain("Open corrected run");
      expect(html).toContain("Prepare corrected derived table for Review");
      expect(html).not.toContain("Create a new attempt for the cancelled side");
    } finally { await fixture.close(); }
  }, 120000);

  it("retains the exact correction provenance and optional appendix in the existing delivery workspace", () => {
    const source = (runId: string) => ({ schemaVersion: "1.0.0", sourceKind: "analysis-job", projectId: "p", runId,
      jobAttemptId: `attempt-${runId}`, ownerTaskId: "task", ownerAgentId: "agent", goalRevision: 1, grantRevision: 1,
      executionIdentity: "a".repeat(64), manifestDigest: "b".repeat(64), inputSnapshotDigest: "c".repeat(64), methodDigest: "d".repeat(64),
      input: { artifactId: "input", revisionId: "version", parser: "csv-parse/6.1.0", digest: "e".repeat(64), originalDigest: "f".repeat(64) },
      output: { candidateId: `candidate-${runId}`, name: "statistics.json", digest: "0".repeat(64), bytes: 10 } });
    const beforeRefs = [source("prior-left"), source("prior-right")];
    const afterRefs = [source("corrected-left"), source("corrected-right")];
    const correction = { historyId: "original-delivery", beforeRefs, afterRefs, includeRecords: false };
    const document = { name: "Corrected manuscript", title: "Corrected replies", description: "", preface: "The instrument log marks a value missing.",
      groupBy: "none", includeLocation: true, includeEvidence: true, includeAttachments: true, docx: true, pdf: true };
    const version = { artifactId: "artifact", revisionId: "revision", receiptId: "receipt" };
    const selection = { entries: [{ replies: version, matrix: version, reportIds: [] }], document, baseHistoryId: correction.historyId, correction,
      tracked: { baseRevisionId: "original-draft", author: "Author", includeChanges: true, includeEvidence: false } };
    const saved = decodeRevisionDeliverySelection(selection);
    const restored = restoreSelection({ manuscriptId: "manuscript", draftId: "corrected", artifactId: "paper", revisionId: "revision", attachments: [], revisionDelivery: saved }, (_zh, en) => en);
    expect(restored.delivery.correction).toEqual(correction);
    expect(restored.delivery.document.preface).toBe(document.preface);
    expect(() => decodeRevisionDeliverySelection({ ...selection, correction: { ...correction, afterRefs: beforeRefs } })).toThrow();
    expect(() => decodeRevisionDeliverySelection({ ...selection, baseHistoryId: "different-package" })).toThrow();
  });
});
