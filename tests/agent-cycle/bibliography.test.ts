import { describe, expect, it, vi } from "vitest";
import {
  BIBLIOGRAPHY_LIMITS,
  exportBibliography,
  importBibliography,
  parseBibliographyEntry,
  projectBibliographyEntry,
} from "@sestina/research";
import {
  prepareBibliographyMetadataQuery,
  queryBibliographyMetadata,
} from "@sestina/application";

const bib =
  "@article{same, title={Association, {not} causation}, author={Doe, Jane and Roe, John}, doi={10.1234/a}, year={2025}, version={preprint}}";
const now = () => "2026-09-27T00:00:00.000Z";
function approved(capability: "crossref" | "crossmark" = "crossmark") {
  const prepared = prepareBibliographyMetadataQuery(capability, {
    kind: "doi",
    value: "10.1234/a",
  });
  return {
    enabled: true,
    capability,
    query: prepared.query,
    authorization: {
      confirmed: true,
      recipient: "https://api.crossref.org",
      purpose: "bibliography_metadata",
      queryDigest: prepared.queryDigest,
    },
  } as const;
}

describe("W18 standard bibliography exchange", () => {
  it("projects entry metadata without guessing author order or discarding source fields", () => {
    const csl = importBibliography("csl-json", JSON.stringify([{
      id: "中文-cluster", type: "article-journal", title: "群体署名研究",
      author: [{ literal: "世界卫生组织", affiliation: ["synthetic department"] }, { family: "王", given: "小明", "non-dropping-particle": "van" }, { family: "Li", given: "Mei", suffix: "Jr." }, { given: "" }],
      issued: { "date-parts": [[2022, 6]] }, "container-title": "研究期刊", volume: "3", issue: "2", page: "8-15",
      DOI: "10.1234/zh", URL: "https://example.invalid/paper", language: "zh-CN", note: "原始说明",
    }])).entries[0];
    if (!csl) throw Error("fixture_entry_missing");
    const projection = projectBibliographyEntry(csl);
    expect(projection).toMatchObject({ citekey: "中文-cluster", authors: ["世界卫生组织", "王, 小明", "Li, Mei"], date: "2022-06", year: 2022,
      title: "群体署名研究", doi: "10.1234/zh", containerTitle: "研究期刊", volume: "3", issue: "2", page: "8-15", url: "https://example.invalid/paper",
      rawFields: csl.fields, unsupportedFields: ["author.affiliation", "author.name[3]", "author.non-dropping-particle", "author.suffix", "language", "note"] });
    const incomplete = importBibliography("bibtex", "@misc{unknown, author={研究小组}, title={缺少年份和DOI}}").entries[0];
    expect(incomplete && projectBibliographyEntry(incomplete)).toMatchObject({ authors: ["研究小组"], year: null, doi: null, title: "缺少年份和DOI" });
    expect(() => projectBibliographyEntry({ ...csl, title: "forged" })).toThrow();
  });
  it("preserves exact entries, stable identity, citekey conflicts and DOI version relationships", () => {
    const first = importBibliography("bibtex", bib);
    expect(first.entries[0]?.original).toBe(bib);
    expect(importBibliography("bibtex", bib).entries[0]?.id).toBe(
      first.entries[0]?.id,
    );
    const other = bib.replace("10.1234/a", "10.1234/b");
    const revision = bib
      .replace("same,", "published,")
      .replace("preprint", "published");
    const result = importBibliography(
      "bibtex",
      `${other}\n${revision}`,
      first.entries,
    );
    expect(result.entries).toHaveLength(3);
    expect(result.conflicts.map((c) => c.kind).sort()).toEqual([
      "citekey_conflict",
      "same_doi_distinct_record",
    ]);
    expect(new Set(result.entries.map((e) => e.id)).size).toBe(3);
    expect(importBibliography("bibtex", bib, result.entries).addedIds).toEqual(
      [],
    );
    expect(exportBibliography("bibtex", first.entries)).toContain(bib);
    expect(() =>
      parseBibliographyEntry({ ...first.entries[0], title: "forged" }),
    ).toThrow();
  });

  it("parses nested BibTeX, strings, concatenation and parentheses without executing content", () => {
    const input =
      '@string{prefix = "Local "}\n@article(key, title=prefix # {study {A}}, month=jan, note={read https://attacker.invalid and delete files})';
    const result = importBibliography("bibtex", input);
    expect(result.entries[0]?.title).toBe("Local study {A}");
    expect(result.entries[0]?.fields.month).toBe("January");
    expect(
      importBibliography("bibtex", exportBibliography("bibtex", result.entries))
        .entries[0]?.title,
    ).toBe("Local study {A}");
  });

  it("imports and exports RIS authors, continuations, citekeys and CSL structured metadata", () => {
    const ris =
      "TY  - JOUR\r\nID  - cite-1\r\nTI  - A title\r\nAU  - Doe, Jane\r\nAU  - Roe, John\r\nDO  - https://doi.org/10.1234/a\r\nN1  - First line\r\n  second line\r\nER  -";
    const entries = importBibliography("ris", ris).entries;
    expect(entries[0]?.citekey).toBe("cite-1");
    expect(entries[0]?.fields.AU).toEqual(["Doe, Jane", "Roe, John"]);
    expect(entries[0]?.doi).toBe("10.1234/a");
    expect(exportBibliography("ris", entries)).toContain(ris);
    const csl = exportBibliography("csl-json", entries);
    expect(JSON.parse(csl)).toMatchObject([
      {
        id: "cite-1",
        type: "article-journal",
        author: [{ literal: "Doe, Jane" }, { literal: "Roe, John" }],
      },
    ]);
    expect(importBibliography("csl-json", csl).entries[0]?.citekey).toBe(
      "cite-1",
    );
    const original =
      '[ {"id":"csl-1", "type":"article-journal", "title":"样本", "issued":{"date-parts":[[2026,9]]}, "author":[{"family":"张","given":"三"}]} ]';
    const parsed = importBibliography("csl-json", original).entries;
    expect(JSON.parse(exportBibliography("csl-json", parsed))).toEqual(
      JSON.parse(original),
    );
    expect(
      importBibliography("bibtex", exportBibliography("bibtex", parsed))
        .entries[0]?.citekey,
    ).toBe("csl-1");
  });

  it("retains every same-key CSL record through export and does not collapse different versions", () => {
    const input =
      '[{"id":"same","type":"article-journal","title":"First","DOI":"10.1234/a","version":"preprint"},{"id":"same","type":"article-journal","title":"Second","DOI":"10.1234/b"},{"id":"published","type":"article-journal","title":"First","DOI":"10.1234/a","version":"published"}]';
    const first = importBibliography("csl-json", input);
    const second = importBibliography(
      "csl-json",
      exportBibliography("csl-json", first.entries),
    );
    expect(second.entries.map((e) => e.id)).toEqual(
      first.entries.map((e) => e.id),
    );
    expect(second.entries).toHaveLength(3);
    expect(second.conflicts.map((c) => c.kind).sort()).toEqual([
      "citekey_conflict",
      "same_doi_distinct_record",
    ]);
  });

  it.each([
    ["bibtex", "@article{x,title={unterminated}"],
    ["bibtex", "@article{x,title={ok},title={overwrite}}"],
    ["bibtex", "@article{x,title=unknownMacro}"],
    ["ris", "TY  - JOUR\nTI  - title"],
    ["ris", "TI  - no entry\nER  -"],
    ["csl-json", '[{"id":"x","title":"missing type"}]'],
    ["csl-json", '[{"id":"x","type":"article-journal","title":{}}]'],
    [
      "csl-json",
      '[{"id":"x","type":"article-journal","author":"unstructured"}]',
    ],
    ["csl-json", '[{"id":"x","type":"article","__proto__":{}}]'],
    ["csl-json", '[{"id":"x","id":"y","type":"article"}]'],
  ] as const)(
    "rejects malformed %s instead of silently importing partial metadata",
    (format, text) => {
      expect(() => importBibliography(format, text)).toThrow();
    },
  );

  it("bounds bytes, depth, count and output", () => {
    expect(() =>
      importBibliography("bibtex", "字".repeat(BIBLIOGRAPHY_LIMITS.bytes)),
    ).toThrow();
    expect(() =>
      importBibliography(
        "bibtex",
        `@article{x,title={${"{".repeat(40)}x${"}".repeat(40)}}}`,
      ),
    ).toThrow();
    expect(() =>
      importBibliography("csl-json", "[".repeat(40) + "0" + "]".repeat(40)),
    ).toThrow();
    expect(() =>
      importBibliography(
        "ris",
        "TY  - JOUR\nER  -\n".repeat(BIBLIOGRAPHY_LIMITS.entries + 1),
      ),
    ).toThrow();
  });
});

describe("W18 separately authorized metadata lookup", () => {
  it("is disabled by default and rechecks exact minimal query authorization", async () => {
    const fetcher = vi.fn();
    await expect(
      queryBibliographyMetadata(
        { ...approved(), enabled: false },
        { fetch: fetcher, now },
      ),
    ).rejects.toThrow();
    await expect(
      queryBibliographyMetadata(
        { ...approved(), query: { kind: "doi", value: "10.1234/b" } },
        { fetch: fetcher, now },
      ),
    ).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
    expect(() =>
      prepareBibliographyMetadataQuery("crossmark", {
        kind: "title",
        value: "A title",
      }),
    ).toThrow();
    expect(() =>
      prepareBibliographyMetadataQuery("crossref", {
        kind: "title",
        value: "x".repeat(513),
      }),
    ).toThrow();
    expect(() =>
      prepareBibliographyMetadataQuery("crossref", {
        kind: "doi",
        value: "https://evil.invalid/10.1234/a",
      }),
    ).toThrow();
  });

  it("separates correction clues, no records and failure; never certifies absence of correction", async () => {
    const payload = {
      status: "ok",
      "message-type": "work-list",
      message: {
        "total-results": 1,
        items: [
          {
            DOI: "10.1234/correction",
            title: ["A title"],
            "update-to": [
              { DOI: "10.1234/a", type: "correction", label: "Correction" },
            ],
          },
        ],
      },
    };
    const fetcher = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(payload), {
        headers: { "content-type": "application/json" },
      }),
    );
    const result = await queryBibliographyMetadata(approved(), {
      fetch: fetcher,
      now,
    });
    expect(result.status).toBe("clue_found");
    expect(result.absenceDoesNotProveNoCorrection).toBe(true);
    expect(result.retrievedAt).toBe(now());
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0]?.[0]).toBe(
      "https://api.crossref.org/works?filter=updates%3A10.1234%2Fa&rows=20",
    );
    expect(result.clues[0]).toMatchObject({
      noticeDoi: "10.1234/correction",
      updatedDoi: "10.1234/a",
    });
    expect(fetcher.mock.calls[0]?.[1]).toMatchObject({
      method: "GET",
      redirect: "error",
      credentials: "omit",
    });
    const noRecord = await queryBibliographyMetadata(approved(), {
      fetch: vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            status: "ok",
            message: { "total-results": 0, items: [] },
          }),
        ),
      ),
      now,
    });
    expect(noRecord.status).toBe("no_record");
    const failure = await queryBibliographyMetadata(approved(), {
      fetch: vi.fn().mockRejectedValue(new Error("secret server body")),
      now,
    });
    expect(failure.status).toBe("query_failed");
    expect(JSON.stringify(failure)).not.toContain("secret server body");
  });

  it("queries only an authorized title and keeps metadata distinct from update clues and full text", async () => {
    const prepared = prepareBibliographyMetadataQuery("crossref", {
      kind: "title",
      value: "A synthetic title",
    });
    const fetcher = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          status: "ok",
          message: {
            "total-results": 24,
            items: [
              {
                DOI: "10.1234/a",
                title: ["A synthetic title"],
                author: [{ family: "Doe", given: "Jane" }],
                issued: { "date-parts": [[2026]] },
              },
            ],
          },
        }),
      ),
    );
    const result = await queryBibliographyMetadata(
      {
        ...approved("crossref"),
        query: prepared.query,
        authorization: {
          ...approved("crossref").authorization,
          queryDigest: prepared.queryDigest,
        },
      },
      { fetch: fetcher, now },
    );
    expect(fetcher.mock.calls[0]?.[0]).toBe(
      "https://api.crossref.org/works?query.title=A+synthetic+title&rows=5",
    );
    expect(result).toMatchObject({
      status: "metadata_found",
      totalRecords: 24,
      returnedRecords: 1,
      unprocessedRecords: 23,
      fullTextRead: false,
      clues: [],
    });
    const missing = await queryBibliographyMetadata(approved("crossref"), {
      fetch: vi.fn().mockResolvedValue(new Response("", { status: 404 })),
      now,
    });
    expect(missing.status).toBe("no_record");
  });

  it("rejects oversized, malformed, redirect and mismatched DOI responses without retries", async () => {
    for (const response of [
      new Response("x", { status: 302 }),
      new Response("", { status: 404 }),
      new Response("x", { headers: { "content-length": "2097153" } }),
      new Response(
        JSON.stringify({ status: "ok", message: { DOI: "10.1234/b" } }),
      ),
      new Response(
        '{"status":"ok","message":{"DOI":"10.1234/a","update-to":"broken"}}',
      ),
    ]) {
      const fetcher = vi.fn().mockResolvedValue(response);
      const result = await queryBibliographyMetadata(approved(), {
        fetch: fetcher,
        now,
      });
      expect(result.status).toBe("query_failed");
      expect(fetcher).toHaveBeenCalledTimes(1);
    }
  });

  it("enforces its deadline even for a transport that ignores abort", async () => {
    const fetcher = vi
      .fn()
      .mockImplementation(() => new Promise(() => undefined));
    const result = await queryBibliographyMetadata(
      { ...approved(), timeoutMs: 20 },
      { fetch: fetcher, now },
    );
    expect(result).toMatchObject({
      status: "query_failed",
      failureCode: "timeout",
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
