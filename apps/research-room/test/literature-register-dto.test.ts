import { describe, expect, it } from "vitest";
import { createRequire } from "node:module";
import { decodeLiteratureRegister, decodeRegisterExportReply, type RegisterPreparationDto } from "../client/src/api/literature-register-dto.js";
import { LiteraturePreparationSummary } from "../client/src/components/product/LiteraturePreparationSummary.js";

const appRequire = createRequire(new URL("../package.json", import.meta.url));
const { createElement } = appRequire("react") as { createElement: (component: typeof LiteraturePreparationSummary, props: Parameters<typeof LiteraturePreparationSummary>[0]) => unknown };
const { renderToStaticMarkup } = appRequire("react-dom/server") as { renderToStaticMarkup: (element: unknown) => string };

describe("project literature register projection", () => {
  const row = {
    id: "entry-a", entry: { id: "bib-a", contentDigest: "a".repeat(64), citekey: "one", title: null, doi: null, version: null },
    projection: { title: null, authors: [], year: null },
    sources: [{ artifactId: "bib", revisionId: "bib-v1", receiptId: "receipt", entryId: "bib-a", entryDigest: "a".repeat(64), state: "current" }],
    conflicts: [], decision: null, history: [], needsReview: false, links: [], materialStatus: "missing",
  };
  const value = { revision: 1, total: 36, unprocessed: 35, offset: 0, limit: 20, rules: null, entries: [row], preparations: [] };
  it("keeps the complete denominator apart from the current page", () => {
    const decoded = decodeLiteratureRegister(value);
    expect(decoded.total).toBe(36);
    expect(decoded.unprocessed).toBe(35);
    expect(decoded.entries).toHaveLength(1);
    expect(decoded.entries[0]?.entry?.title).toBeNull();
  });
  it("refuses rows without an exact bibliography version or digest", () => {
    expect(() => decodeLiteratureRegister({ ...value, entries: [{ ...row, sources: [{ ...row.sources[0], revisionId: "" }] }] })).toThrow();
    expect(() => decodeLiteratureRegister({ ...value, entries: [{ ...row, sources: [{ ...row.sources[0], entryDigest: "" }] }] })).toThrow();
  });
  it("refuses to present a larger current page as the complete list", () => {
    expect(() => decodeLiteratureRegister({ ...value, total: 0 })).toThrow();
  });
  it("retains a row when the original source has become unavailable", () => {
    const result = decodeLiteratureRegister({ ...value, entries: [{ ...row, entry: null, projection: null, sources: [{ ...row.sources[0], state: "unavailable" }] }] });
    expect(result.entries[0]?.entry).toBeNull();
    expect(result.entries[0]?.sources[0]?.state).toBe("unavailable");
  });
  it("shows supplied coverage, parsed state, unread status and missing full text separately", () => {
    const preparation = {
      id: "prep", revision: 1, question: "Question", extractionGoal: "Goal", state: "current",
      workflow: { schemaVersion: "1.0.0", kind: "evidence_matrix", revision: 1, config: { materials: [{ artifactId: "a", revisionId: "v1", providedScope: "abstract" }] } },
      materials: [{ artifactId: "a", revisionId: "v1", fragmentIds: ["f"], contentHash: "a".repeat(64), permissionVersion: 1, outbound: false }],
      relations: [{ entryId: "entry-a", linkId: "link-a", artifactId: "a", revisionId: "v1", part: "abstract", providedCoverage: "complete" }],
      missing: [{ entryId: "entry-a", reason: "full_text_not_provided" }], entrySummaries: [{ entryId: "entry-a", title: "Synthetic study", materialStatus: "provided_unread" }],
      materialSummaries: [{ artifactId: "a", revisionId: "v1", name: "Synthetic abstract.txt", availability: "partial", gaps: ["Page not parsed"], state: "current" }],
    } as unknown as RegisterPreparationDto;
    const html = renderToStaticMarkup(createElement(LiteraturePreparationSummary, { preparation, en: true }));
    expect(html).toContain("Synthetic abstract.txt");
    expect(html).toContain("This part supplied in full");
    expect(html).toContain("Parsing");
    expect(html).toContain("No reading recorded");
    expect(html).toContain("Full text not supplied");
    expect(html).toContain("Synthetic study");
  });
  it("does not report a cancelled save as a written file", () => {
    expect(decodeRegisterExportReply({ cancelled: true })).toBe("cancelled");
    expect(decodeRegisterExportReply({ cancelled: false, exported: true })).toBe("exported");
    expect(() => decodeRegisterExportReply({ cancelled: false })).toThrow();
  });
});
