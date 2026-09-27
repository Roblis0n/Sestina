import { describe, expect, it } from "vitest";
import { createRequire } from "node:module";
import { ResearchWorkflowPanel } from "../../apps/research-room/client/src/components/product/ResearchWorkflowPanel.js";
import {
  extractClaimMappings,
  decodeWorkflowResults,
} from "../../apps/research-room/client/src/api/workflow-dto.js";
const appRequire = createRequire(
  new URL("../../apps/research-room/package.json", import.meta.url),
);
const { createElement } = appRequire("react") as {
  createElement: (
    component: typeof ResearchWorkflowPanel,
    props: Parameters<typeof ResearchWorkflowPanel>[0],
  ) => unknown;
};
const { renderToStaticMarkup } = appRequire("react-dom/server") as {
  renderToStaticMarkup: (element: unknown) => string;
};

describe("S07 workflow renderer contracts", () => {
  it("extracts editable mappings from actual fragment offsets without inventing pages or source support", () => {
    const text = "First claim [A].\n\nSecond claim [B].";
    const rows = extractClaimMappings("document", "revision", text, [
      { id: "fragment-a", locator: { kind: "text", start: 0, end: 16 } },
      {
        id: "fragment-b",
        locator: { kind: "text", start: 18, end: text.length },
      },
    ]);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      claim: "First claim [A].",
      start: 0,
      end: 16,
      sourceKey: "document:revision:fragment-a",
      sourceKeys: [],
      mappingStatus: "uncertain",
    });
    const second = rows[1];
    expect(second).toBeDefined();
    if (second)
      expect(second.claim).toBe(text.slice(18).slice(second.start, second.end));
    expect(JSON.stringify(rows)).not.toContain("page");
  });
  it("does not silently truncate document extraction and rejects invalid source locations", () => {
    const text = Array.from({ length: 130 }, (_, i) => `Claim ${i}.`).join(
      "\n\n",
    );
    expect(
      extractClaimMappings("a", "r", text, [
        { id: "f", locator: { start: 0, end: text.length } },
      ]),
    ).toHaveLength(130);
    expect(() =>
      extractClaimMappings("a", "r", text, [
        { id: "f", locator: { start: -1, end: 3 } },
      ]),
    ).toThrow();
  });
  it("rejects malformed result projections and future workflow schemas before rendering", () => {
    expect(() =>
      decodeWorkflowResults({
        input: { schemaVersion: "9.0.0" },
        results: [],
        decisions: [],
        counts: {},
      }),
    ).toThrow();
    expect(() =>
      decodeWorkflowResults({ results: [{ rows: "wrong" }] }),
    ).toThrow();
  });
  it("decodes paged totals independently from the currently displayed rows", () => {
    const result = decodeWorkflowResults({
      input: {
        schemaVersion: "1.0.0",
        kind: "claim_check",
        revision: 1,
        config: { document: "a:r:f", mappings: [] },
      },
      results: [
        {
          candidateId: "c",
          name: "Claims",
          kind: "claim_check",
          rows: [{ id: "row-1", status: "insufficient_evidence" }],
          total: 61,
          shown: 1,
          identity: {},
          executionStatus: "completed",
          digest: "a".repeat(64),
        },
      ],
      decisions: [],
      counts: {
        total: 61,
        processed: 41,
        unprocessed: 20,
        unread: 3,
        failed: null,
        failedAttempts: 1,
        needsHuman: 41,
        duplicates: 0,
        byStatus: { insufficient_evidence: 41 },
      },
      offset: 40,
      limit: 20,
      revision: 9,
    });
    expect(result.results[0]?.total).toBe(61);
    expect(result.results[0]?.rows).toHaveLength(1);
    expect(result.counts.unprocessed).toBe(20);
    expect(result.counts.failed).toBeNull();
    expect(result.counts.failedAttempts).toBe(1);
  });
  it("renders the production workflow entrance in both languages with native controls and no model requirement for choosing analysis", () => {
    const props = {
      projectId: "synthetic-project",
      readOnly: false,
      materials: { artifacts: [], candidates: [] },
      provider: null,
      onCreated: () => undefined,
    };
    const zh = renderToStaticMarkup(
      createElement(ResearchWorkflowPanel, { ...props, en: false }),
    );
    const en = renderToStaticMarkup(
      createElement(ResearchWorkflowPanel, { ...props, en: true }),
    );
    expect(zh).toContain("科研工作流");
    expect(en).toContain("Research workflows");
    expect(en).toContain('value="analysis"');
    expect(en).toContain("Reproducible data analysis");
    expect(en).toContain("<summary>");
    expect(en).toContain("<fieldset");
    expect(en).not.toContain("dangerouslySetInnerHTML");
  });
});
