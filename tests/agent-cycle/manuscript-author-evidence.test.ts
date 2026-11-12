import { expect, it } from "vitest";
import { manuscriptBibliographyReferenceId, type ManuscriptCitation, type ManuscriptReference } from "@sestina/research";
import { manuscriptAuthorEvidenceFixture } from "./manuscript-author-evidence-fixture.js";

function required<T>(value: T | null | undefined): T {
  if (value == null) throw new Error("missing_synthetic_fixture");
  return value;
}

it("resolves only explicitly chosen excerpts through their adopted matrix row and exact bibliography relation", async () => {
  const fixture = await manuscriptAuthorEvidenceFixture();
  try {
    const { evidence, matrix, first, second, kernel } = fixture,
      choices = evidence.choices({ matrix }), firstRow = required(choices.rows.find(row => row.rowId === "first-row")),
      secondRow = required(choices.rows.find(row => row.rowId === "second-row")),
      chosen = required(firstRow.excerpts.find(item => item.quote === "First observation")), other = required(secondRow.excerpts[0]);
    expect(firstRow.excerpts).toHaveLength(2);
    expect(firstRow.unverified).toContain("author_interpretation_not_verified");
    const resolved = evidence.resolve({ matrix, rowId: firstRow.rowId, excerptKeys: [chosen.excerptKey], reason: "The author confirmed this exact work and passage" });
    expect(resolved.excerpts).toHaveLength(1);
    expect(resolved.excerpts[0]).toMatchObject({ quote: "First observation", bibliography: { binding: { entryId: first.id } }, relation: { part: "full_text", providedCoverage: "partial" } });
    expect(JSON.stringify(resolved)).not.toContain("Other unselected sentence");
    expect(JSON.stringify(resolved)).not.toContain("abstract alone");
    const resolvedOther = evidence.resolve({ matrix, rowId: secondRow.rowId, excerptKeys: [other.excerptKey], reason: "A separate bibliographic identity" });
    expect(resolvedOther.excerpts[0]?.sourceRef.artifactId).toBe(resolved.excerpts[0]?.sourceRef.artifactId);
    expect(resolvedOther.excerpts[0]?.bibliography.binding.entryId).toBe(second.id);
    const abstractExcerpt = required(firstRow.excerpts.find(item => item.quote === "abstract alone"));
    expect(evidence.resolve({ matrix, rowId: firstRow.rowId, excerptKeys: [abstractExcerpt.excerptKey], reason: "Abstract alone" }).excerpts[0]?.relation)
      .toMatchObject({ part: "abstract", providedScope: "abstract" });
    const appendix = required(choices.rows.find(row => row.rowId === "appendix-row")), appendixExcerpt = required(appendix.excerpts[0]);
    expect(appendixExcerpt.bibliography.binding.entryId).toBe(first.id);
    expect(manuscriptBibliographyReferenceId(appendixExcerpt.bibliography.binding)).toBe(manuscriptBibliographyReferenceId(chosen.bibliography.binding));
    expect(manuscriptBibliographyReferenceId(other.bibliography.binding)).not.toBe(manuscriptBibliographyReferenceId(chosen.bibliography.binding));
    expect(appendixExcerpt.sourceRef.artifactId).not.toBe(chosen.sourceRef.artifactId);
    expect(appendixExcerpt.relation.part).toBe("appendix");
    const item = required(resolved.excerpts[0]), binding = item.bibliography.binding, projection = item.bibliography.projection,
      referenceId = manuscriptBibliographyReferenceId(binding), citation: ManuscriptCitation = {
        sourceKey: item.sourceKey, start: item.start, end: item.end, quote: item.quote, sourceRef: item.sourceRef, locator: item.locator,
        manuscriptLocation: { sectionId: "section", blockId: "paragraph", offset: 0 }, referenceId,
        authorEvidence: { schemaVersion: "1.0.0", sourceType: "local_author", matrixRef: matrix, adoptionReceiptId: resolved.matrixReceiptId,
          rowId: resolved.rowId, rowDigest: resolved.rowDigest, excerptKey: item.excerptKey, linkId: item.linkId,
          relationReason: item.relation.reason, confirmationReason: resolved.reason,
          providedScope: item.relation.providedScope, materialPart: item.relation.part, providedCoverage: item.relation.providedCoverage, gaps: item.gaps },
      }, reference: ManuscriptReference = { id: referenceId, sourceRef: item.sourceRef, sourceName: item.sourceName, title: projection.title,
        authors: projection.authors, year: projection.year, doi: projection.doi, missingFields: [projection.authors.length ? null : "author", projection.year === null ? "year" : null,
          projection.doi === null ? "doi" : null, projection.title === null ? "title" : null].filter((field): field is "author" | "year" | "doi" | "title" => field !== null),
        bibliographyBinding: binding, bibliographyProjection: projection };
    expect(evidence.validatePersisted(citation, reference)).toMatchObject({ rowId: "first-row", matrixReceiptId: resolved.matrixReceiptId });
    expect(() => evidence.validatePersisted({ ...citation, quote: "Forged quotation" }, reference)).toThrow();
    expect(() => evidence.validatePersisted({ ...citation, authorEvidence: { ...required(citation.authorEvidence), rowDigest: "a".repeat(64) } }, reference)).toThrow();
    expect(() => evidence.validatePersisted({ ...citation, authorEvidence: { ...required(citation.authorEvidence), relationReason: "Different relation" } }, reference)).toThrow();
    expect(evidence.validatePersisted(citation, { ...reference, bibliographyBinding: { ...binding, confirmationReason: "Earlier confirmation" } })).toMatchObject({ rowId: "first-row" });
    expect(() => evidence.validatePersisted({ ...citation, authorEvidence: { ...required(citation.authorEvidence), providedScope: "full_text" } }, reference)).toThrow();
    expect(() => evidence.validatePersisted(citation, { ...reference, bibliographyBinding: resolvedOther.excerpts[0]?.bibliography.binding })).toThrow();
    expect(() => evidence.resolve({ matrix, rowId: firstRow.rowId, excerptKeys: [other.excerptKey], reason: "Wrong row" })).toThrow();
    expect(() => evidence.resolve({ matrix, rowId: firstRow.rowId, excerptKeys: [chosen.excerptKey, chosen.excerptKey], reason: "Duplicate" })).toThrow();
    expect(() => evidence.resolve({ matrix, rowId: firstRow.rowId, excerptKeys: [], reason: "No excerpt" })).toThrow();
    expect(kernel.database.get<{ total: number }>("SELECT COUNT(*) AS total FROM research_agent_runs WHERE project_id=?", kernel.projectId)?.total).toBe(0);
  } finally { await fixture.close(); }
});

it("keeps historic selected rows exact after a new matrix revision and denies a forgotten source", async () => {
  const fixture = await manuscriptAuthorEvidenceFixture();
  try {
    const { matrix, evidence, authorMatrix, matrixId, draft, rows, preparation, appendCandidate, kernel, cap, material } = fixture,
      original = evidence.choices({ matrix }), chosen = required(required(original.rows.find(row => row.rowId === "first-row")).excerpts[0]),
      updated = await authorMatrix.save({ matrixId, preparation: preparation.workflow.config.registerPreparation, requestId: "revise-one-row",
        expectedDraftId: draft.draftId, rows: rows.map(row => row.id === "second-row" ? { ...row, note: "A revised author summary" } : row) }, "author"),
      selection = authorMatrix.selection({ matrixId, draftId: updated.draftId, previewHash: updated.previewHash, reason: "Adopt the new matrix revision", target: matrix }),
      candidate = await authorMatrix.prepareCandidate(selection), current = await appendCandidate(matrix, candidate.id);
    expect(current.revisionId).not.toBe(matrix.revisionId);
    expect(evidence.choices({ matrix }).newerRevisionId).toBe(current.revisionId);
    const oldSelected = evidence.resolve({ matrix, rowId: "first-row", excerptKeys: [chosen.excerptKey], reason: "Retain the old selection" });
    expect(oldSelected.excerpts[0]?.quote).toBe("First observation");
    expect(evidence.choices({ matrix: current }).rows.find(row => row.rowId === "second-row")?.note).toBe("A revised author summary");
    const forgotten = kernel.previewForgetMaterial(material.artifactId, cap);
    kernel.forgetMaterial("forget-source", forgotten.projectRevision, { artifactId: material.artifactId, expectedVersion: forgotten.artifact.version, reason: "Forget source" }, cap);
    expect(() => evidence.resolve({ matrix, rowId: "first-row", excerptKeys: [chosen.excerptKey], reason: "Old source unavailable" })).toThrow();
    expect(() => evidence.choices({ matrix: current })).toThrow();
  } finally { await fixture.close(); }
});
