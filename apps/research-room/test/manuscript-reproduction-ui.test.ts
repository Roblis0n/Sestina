import { expect, it } from "vitest";
import { selectionFromChoices, sourceSelectionChoices } from "../client/src/components/product/manuscript-source-selection.js";
import type { ManuscriptSourceChoiceDto } from "../client/src/api/manuscript-dto.js";

const report: ManuscriptSourceChoiceDto = {
  id: `reproduction:mat_${"a".repeat(32)}`, kind:"reproduction", title:"Synthetic adopted report",
  artifactId:null, revisionId:null, candidateId:`mat_${"a".repeat(32)}`, draftId:`mat_${"a".repeat(32)}`,
  sourceRef:null, current:true, adopted:true, available:true, receiptId:null, runId:"run-1",
};

it("submits the actual report candidate identity for creation and selective updates", () => {
  expect(selectionFromChoices({ reproduction:report }).reproductionReportId).toBe(report.candidateId);
  expect(sourceSelectionChoices({ reproduction:report })).toEqual([{kind:"reproduction",reportId:report.candidateId}]);
  expect(() => selectionFromChoices({ reproduction:{ ...report, candidateId:null } })).toThrow("invalid_reproduction_choice");
  expect(() => sourceSelectionChoices({ reproduction:{ ...report, candidateId:`mat_${"b".repeat(32)}` } })).toThrow("invalid_reproduction_choice");
});
