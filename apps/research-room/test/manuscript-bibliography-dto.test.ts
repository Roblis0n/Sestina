import { describe, expect, it } from "vitest";
import { decodeManuscriptBibliographyChoices, decodeManuscriptBibliographyPreview } from "../client/src/api/manuscript-bibliography-dto.js";
import { decodeManuscriptHandoffPreview } from "../client/src/api/manuscript-dto.js";

const sourceRef = {
  schemaVersion: "1.0.0", projectId: "project-1", artifactId: "source-1", revisionId: "source-r1",
  digest: "a".repeat(64), originalDigest: "b".repeat(64), fragmentId: "fragment-1",
  locator: { page: 2 }, availability: "parsed", permissionVersion: 1,
};
const projection = {
  schemaVersion: "1.0.0", citekey: "liu2024", entryType: "article", format: "csl-json",
  authors: ["刘明", "中国科学研究院"], date: null, year: null, title: "合成研究题名", doi: null,
  containerTitle: "合成期刊", publisher: null, volume: "3", issue: null, page: "12-18", url: null,
  rawFields: { author: [{ literal: "中国科学研究院" }], title: "合成研究题名" }, unsupportedFields: [],
};
const binding = {
  schemaVersion: "1.0.0", artifactId: "bib-artifact", revisionId: "bib-r2", adoptionReceiptId: "receipt-2",
  entryId: "entry-2", entryDigest: "c".repeat(64), projectionVersion: "1.0.0", confirmationReason: "这是对应的原文来源。",
};

describe("manuscript bibliography boundary DTOs", () => {
  it("accepts exact adopted revisions and projections with missing bibliographic fields", () => {
    const value = decodeManuscriptBibliographyChoices({
      references: [{ referenceId: "mref-1", sourceRef, sourceName: "paper.pdf", current: { binding, projection } }],
      bibliographies: [{ artifactId: "bib-artifact", revisionId: "bib-r2", title: "library.json", receiptId: "receipt-2", current: true, entries: [{
        entry: { schemaVersion: "1.0.0", id: "entry-2", contentDigest: "c".repeat(64), format: "csl-json", original: "{}", originalContext: "", citekey: "liu2024", entryType: "article-journal", fields: { title: "合成研究题名" }, title: "合成研究题名", doi: null, version: null },
        conflicts: [],
      }] }],
    });
    expect(value.references[0]?.current?.projection).toMatchObject({ authors: ["刘明", "中国科学研究院"], year: null, doi: null, title: "合成研究题名" });
    expect(value.bibliographies[0]?.entries[0]?.entry.citekey).toBe("liu2024");
  });

  it("rejects incomplete source identity, forged projection fields, and malformed conflict evidence", () => {
    expect(() => decodeManuscriptBibliographyChoices({ references: [{ referenceId: "mref-1", sourceRef: { ...sourceRef, revisionId: "" }, sourceName: "paper.pdf", current: null }], bibliographies: [] })).toThrow("invalid_manuscript_bibliography_projection");
    expect(() => decodeManuscriptBibliographyPreview({ manuscript: { manuscriptId: "m1", draftId: "d1" }, previewHash: "d".repeat(64), diff: [{ referenceId: "mref-1", sourceRef, before: null, after: { binding, projection: { ...projection, authors: "someone" } }, reason: "selected" }] })).toThrow("invalid_manuscript_bibliography_projection");
    expect(() => decodeManuscriptBibliographyChoices({ references: [], bibliographies: [{ artifactId: "b1", revisionId: "r1", title: "lib", receiptId: "receipt", current: true, entries: [{ entry: { schemaVersion: "1.0.0", id: "entry", contentDigest: "a".repeat(64), format: "bibtex", original: "", originalContext: "", citekey: "x", entryType: "article", fields: {}, title: null, doi: null, version: null }, conflicts: [{ kind: "citekey_conflict", key: "x", entryIds: ["entry"] }] }] }] })).toThrow("invalid_manuscript_bibliography_projection");
  });

  it("decodes an opt-in cited-entry export and keeps bibliography identity separate from claim support", () => {
    const handoff = decodeManuscriptHandoffPreview({
      previewHash: "d".repeat(64), manuscriptId: "m1", draftId: "d1", artifactId: "manuscript-artifact", revisionId: "manuscript-r1",
      files: [], issues: [], excluded: [], canRerun: false,
      bibliographyRecords: [{ referenceId: "mref-1", citationNumber: 1, sourceRef, sourceName: "paper.pdf", binding, projection, missingFields: ["doi"], identityStatus: "researcher_confirmed", contentSupport: "not_established" }],
      choices: [{ key: "choice-1", name: "References.bib", bytes: 64, digest: "e".repeat(64), relation: "One cited entry from the exact adopted bibliography revision.", selection: { kind: "bibliography", artifactId: binding.artifactId, revisionId: binding.revisionId, entryIds: [binding.entryId], format: "bibtex" } }],
    });
    expect(handoff.bibliographyRecords[0]).toMatchObject({ identityStatus: "researcher_confirmed", contentSupport: "not_established", binding, projection });
    expect(handoff.choices[0]?.selection).toMatchObject({ kind: "bibliography", entryIds: ["entry-2"], format: "bibtex" });
  });

  it("rejects handoff records that confuse an unbound source with a confirmed bibliography link", () => {
    expect(() => decodeManuscriptHandoffPreview({
      previewHash: "d".repeat(64), manuscriptId: "m1", draftId: "d1", artifactId: "manuscript-artifact", revisionId: "manuscript-r1",
      files: [], choices: [], issues: [], excluded: [], canRerun: false,
      bibliographyRecords: [{ referenceId: "mref-1", citationNumber: 1, sourceRef, sourceName: "paper.pdf", binding: null, projection: null, missingFields: ["author"], identityStatus: "researcher_confirmed", contentSupport: "not_established" }],
    })).toThrow("invalid_manuscript_handoff_preview");
  });
});
