import { expect, it } from "vitest";
import { decodeManuscriptAuthorEvidenceChoices } from "../../apps/research-room/client/src/api/manuscript-author-evidence-dto.js";
import { manuscriptAuthorEvidenceFixture } from "./manuscript-author-evidence-fixture.js";

it("decodes the actual Kernel matrix choices, including missing bibliography metadata", async () => {
  const fixture = await manuscriptAuthorEvidenceFixture();
  try {
    const projection = fixture.evidence.choices({ matrix: fixture.matrix });
    const decoded = decodeManuscriptAuthorEvidenceChoices(projection);
    expect(decoded.matrix).toEqual(fixture.matrix);
    expect(decoded.rows).toHaveLength(4);
    expect(decoded.rows[0]?.excerpts[0]?.bibliography.projection.year).toBeNull();
  } finally { await fixture.close(); }
});

it("loads matrix choices when duplicate imported records were deduplicated and same-DOI versions remain distinct", async () => {
  const fixture = await manuscriptAuthorEvidenceFixture({ duplicateImport: true });
  try {
    expect(fixture.bib.totalImported).toBe(3);
    expect(fixture.bib.entries).toHaveLength(2);
    expect(fixture.bib.conflicts.some((item) => item.kind === "same_doi_distinct_record")).toBe(true);
    const projection = decodeManuscriptAuthorEvidenceChoices(fixture.evidence.choices({ matrix: fixture.matrix }));
    const first = projection.rows.find((row) => row.rowId === "first-row");
    const second = projection.rows.find((row) => row.rowId === "second-row");
    expect(first?.entryId).toBe(fixture.first.id);
    expect(second?.entryId).toBe(fixture.second.id);
    expect(first?.entryId).not.toBe(second?.entryId);
  } finally { await fixture.close(); }
});
