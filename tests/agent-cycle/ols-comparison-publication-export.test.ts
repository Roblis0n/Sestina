import { createHash } from "node:crypto";
import { unzipSync } from "../../packages/core/node_modules/fflate/esm/index.mjs";
import { expect, it } from "vitest";
import { createManuscriptDocx, createManuscriptExportProjection } from "../../packages/core/src/manuscript-document-export.js";
import { parseExternalManuscriptSnapshot } from "../../packages/core/src/manuscript-external-format.js";
import { renderManuscriptPrintHtml } from "../../apps/desktop/src/manuscript-print-html.js";
import { resultsSourceId, type ManuscriptDocument, type ResultsSourceRef } from "@sestina/research";

const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const identity = {
  projectId: "project", manuscriptId: "manuscript", draftId: "draft", artifactId: "artifact", revisionId: "revision",
  receiptId: "receipt", revisionDigest: sha("revision"), title: "Synthetic comparison", language: "en", version: 1,
} as const;
const source = (side: string): ResultsSourceRef => ({
  schemaVersion: "1.0.0", sourceKind: "analysis-job", projectId: "project", runId: `run-${side}`, jobAttemptId: `attempt-${side}`,
  ownerTaskId: "task", ownerAgentId: "agent", goalRevision: 1, grantRevision: 1, executionIdentity: sha(`execution-${side}`),
  manifestDigest: sha(`manifest-${side}`), inputSnapshotDigest: sha("input-snapshot"), methodDigest: sha(`method-${side}`),
  input: { artifactId: "input-artifact", revisionId: "input-revision", digest: sha("parsed"), originalDigest: sha("raw"), parser: "json/1" },
  output: { candidateId: `output-${side}`, name: "statistics.json", digest: sha(`output-${side}`), bytes: 512 },
});

it("exports an editable four-column comparison with repeatable headings, intact rows and both exact source identities", async () => {
  const table = [
    "| Term and unit | Metric | Basic model | Model with controls |",
    "| --- | --- | --- | --- |",
    "| Weekly hours, a deliberately long variable label (points / hours) | coefficient | 1.76 | 2.34 |",
    "| Weekly hours | HC3 SE | 0.31 | 0.42 |",
    "| Weekly hours | 95% CI lower | 1.08 | 1.46 |",
    "| Weekly hours | 95% CI upper | 2.44 | 3.22 |",
    "| Control | coefficient | Not included | Not estimable: rank deficient |",
    "| Control | p | Not included | Underflow; log10 p = -325.4 |",
    "| Control | HC3 SE | Not included | Representation unavailable |",
    "| Model | n | 38 | 38 |",
    "| Model | R² | 0.42 | 0.51 |",
    "| Model | Adjusted R² | 0.40 | 0.48 |",
    "",
    "The samples are the same verified source records. These estimates describe associations.",
  ].join("\n");
  const refs = [source("left"), source("right")];
  const bindings = refs.map((ref, index) => ({ id: `binding-${index}`, sourceId: resultsSourceId(ref), modelId: `model-${index}`, termId: "field:hours", metric: "coefficient", fieldPath: "ols.coefficients.hours.estimate", displayValue: index ? "2.34" : "1.76", unit: "points / hours" }));
  const columns = bindings.map((binding, index) => ({ label: index ? "Model with controls" : "Basic model", sourceId: binding.sourceId, modelId: binding.modelId }));
  const document = {
    format: "sestina-manuscript-draft", schemaVersion: "1.0.0", projectId: "project", manuscriptId: "manuscript", draftId: "draft",
    parentDraftId: null, previousDraftId: null, version: 1, title: identity.title, language: "en",
    selection: { briefVersionId: null, design: null, literature: null, results: null, reproductionReportId: null, revisionEvidence: [] },
    sections: [{ id: "section-results", kind: "results", title: "Results", blocks: [{ id: "comparison", kind: "table", text: table, basis: "result", sourceRefs: [], citations: [], resultRefs: refs, resultSources: [], bindings, bindingStatus: "verified", updateStatus: "current", resultsPresentation: { type: "ols-model-comparison", version: "1.0.0", columns } }] }],
    references: [], terminology: [],
  } as unknown as ManuscriptDocument;
  const projection = createManuscriptExportProjection(document, identity, new Map());
  expect(projection.warnings.filter(item => item.code === "unsupported_markdown")).toEqual([]);
  const blockIndex = projection.sourceAppendix.find(item => item.id === "block:section-results:comparison")?.lines.join("\n") ?? "";
  for (const ref of refs) {
    for (const value of [ref.runId, ref.jobAttemptId, ref.executionIdentity, ref.input.artifactId, ref.input.revisionId, ref.output.candidateId, ref.output.digest]) expect(blockIndex).toContain(value);
  }
  for (const binding of bindings) for (const value of [binding.sourceId, binding.modelId, binding.termId]) expect(blockIndex).toContain(value);
  for (const column of columns) {
    const line = blockIndex.split("\n").find(item => item.includes(`Comparison column ${column.label}:`));
    expect(line).toContain(column.sourceId);
    expect(line).toContain(column.modelId);
  }

  const bytes = await createManuscriptDocx(projection);
  const xml = Buffer.from(unzipSync(bytes)["word/document.xml"] ?? []).toString("utf8");
  const wordTable = (xml.match(/<w:tbl(?:\s[^>]*)?>[\s\S]*?<\/w:tbl>/g) ?? [])[0] ?? "";
  const rows = wordTable.match(/<w:tr(?:\s[^>]*)?>[\s\S]*?<\/w:tr>/g) ?? [];
  expect(rows).toHaveLength(11);
  expect(rows[0]).toContain("<w:tblHeader");
  expect(rows.every(row => row.includes("<w:cantSplit"))).toBe(true);
  expect(rows.every(row => (row.match(/<w:tc(?:\s[^>]*)?>/g) ?? []).length === 4)).toBe(true);
  // Keep the model-level n, R² and adjusted R² rows together so the last
  // statistic cannot become an isolated row beneath a repeated table header.
  expect((rows.at(-3)?.match(/<w:keepNext\b/g) ?? [])).toHaveLength(4);
  expect((rows.at(-2)?.match(/<w:keepNext\b/g) ?? [])).toHaveLength(4);
  expect((rows.at(-1)?.match(/<w:keepNext\b/g) ?? [])).toHaveLength(0);
  expect((rows.at(-4)?.match(/<w:keepNext\b/g) ?? [])).toHaveLength(0);
  for (const value of ["Basic model", "Model with controls", "1.76", "2.34", "1.08", "3.22", "Not included", "Not estimable: rank deficient", "Underflow; log10 p = -325.4", "Representation unavailable"]) expect(wordTable).toContain(value);
  const reimport = parseExternalManuscriptSnapshot({ bytes, format: "docx", projection });
  expect(reimport.blocks.find(item => item.blockId === "comparison")).toMatchObject({ anchorStatus: "verified" });
  expect(reimport.unmapped).toEqual([]);
  const html = renderManuscriptPrintHtml(projection);
  expect(html).toContain("<thead><tr>");
  expect(html).toContain("break-inside:avoid");
  expect(html).toContain("Not estimable: rank deficient");
  expect(html).toContain("The samples are the same verified source records.");

  // Unmarked historical tables retain their original export projection and
  // pagination properties; the new layout is scoped to the typed comparison.
  const ordinary = { ...document, sections: document.sections.map(section => ({ ...section, blocks: section.blocks.map(item => ({ ...item, resultsPresentation: undefined })) })) } as ManuscriptDocument;
  const ordinaryProjection = createManuscriptExportProjection(ordinary, identity, new Map());
  expect(ordinaryProjection.sections[0]?.blocks[0]).not.toHaveProperty("tableLayout");
  const ordinaryXml = Buffer.from(unzipSync(await createManuscriptDocx(ordinaryProjection))["word/document.xml"] ?? []).toString("utf8");
  const ordinaryTable = (ordinaryXml.match(/<w:tbl(?:\s[^>]*)?>[\s\S]*?<\/w:tbl>/g) ?? [])[0] ?? "";
  expect(ordinaryTable).not.toContain("<w:cantSplit");
  expect(ordinaryTable).not.toContain("<w:keepNext");
});
