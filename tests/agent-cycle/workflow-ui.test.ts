import { describe, expect, it } from "vitest";
import { createRequire } from "node:module";
import { ResearchWorkflowPanel } from "../../apps/research-room/client/src/components/product/ResearchWorkflowPanel.js";
import {
  addWorkflowExecutionSelection,
  isWorkflowExecutionAvailable,
} from "../../apps/research-room/client/src/components/product/ResearchWorkflowPanel.js";
import type { AgentScopeDto } from "../../apps/research-room/client/src/api/agent-dto.js";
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
  it("opens the inherited analysis method on the exact new table", () => {
    const html = renderToStaticMarkup(createElement(ResearchWorkflowPanel, {
      projectId: "project",
      en: true,
      readOnly: false,
      provider: null,
      materials: { artifacts: [], candidates: [] },
      originalAnalysis: {
        runId: "old-run",
        config: {
          table: { artifactId: "new-table", revisionId: "new-version" },
          backend: "trusted_statistics",
          format: "csv",
          method: {
            schemaVersion: "1.0.0", id: "descriptive-statistics", version: "2.0.0",
            variables: { subject: "subject", group: "arm", value: "score" },
            missing: "exclude_value_keep_record", duplicates: "keep_all", seed: 0,
            preparation: {
              version: "1.0.0", numericConversion: "strict_decimal", missingMarkers: { score: ["NA"] },
              dictionary: { valueMeaning: "Score", unit: "points", observationUnit: null, sampleUnit: null },
            },
          },
          dataDictionary: { arm: "Study arm" },
        },
        onBack: () => undefined,
      },
      onCreated: () => undefined,
      onReview: () => undefined,
    }));
    expect(html).toContain('data-testid="table-join-analysis-preparation"');
    expect(html).toContain('data-testid="table-join-return-results"');
    expect(html).toContain("old-run");
    expect(html).toContain("new-version");
    expect(html).toContain("Study arm");
  });

  const managedPi = {
    schemaVersion: "1.0.0" as const,
    maxTokens: 200_000,
    maxDurationMs: 300_000,
  };
  const embeddedProvider: AgentScopeDto["provider"] = {
    endpoint: "https://provider.example.test/v1",
    model: "synthetic-model",
    maxOutputTokens: 4096,
    configGeneration: 1,
    credentialBinding: "synthetic-binding",
    locality: "external",
    timeoutMs: 30_000,
  };

  it("allows only managed standalone Pi to create claim and screening workflows without an embedded Provider", () => {
    for (const kind of ["claim_check", "screening"] as const) {
      expect(isWorkflowExecutionAvailable(kind, null, "pi-cli", managedPi)).toBe(true);
      expect(isWorkflowExecutionAvailable(kind, null, "pi-cli", undefined)).toBe(false);
      expect(isWorkflowExecutionAvailable(kind, embeddedProvider, "pi-cli", undefined)).toBe(false);
      expect(isWorkflowExecutionAvailable(kind, null, "codex-cli", undefined)).toBe(false);
      expect(isWorkflowExecutionAvailable(kind, null, "", undefined)).toBe(false);
      expect(isWorkflowExecutionAvailable(kind, embeddedProvider, "", undefined)).toBe(true);
    }
    expect(isWorkflowExecutionAvailable("analysis", null, "", undefined)).toBe(true);
    expect(isWorkflowExecutionAvailable("claim_check", null, "pi-cli", managedPi, true)).toBe(false);
  });

  it("binds both supported workflows to the selected Pi execution scope and rejects fallback selections", () => {
    const input = { goal: "Synthetic workflow", workflow: { kind: "claim_check" } };
    expect(addWorkflowExecutionSelection(input, "claim_check", "pi-cli", managedPi)).toEqual({
      ...input,
      hostProduct: "pi-cli",
      managedPi,
    });
    expect(addWorkflowExecutionSelection(input, "screening", "pi-cli", managedPi)).toMatchObject({
      hostProduct: "pi-cli",
      managedPi,
    });
    expect(addWorkflowExecutionSelection(input, "claim_check", "", undefined)).toEqual(input);
    expect(() => addWorkflowExecutionSelection(input, "claim_check", "pi-cli", undefined)).toThrow();
    expect(() => addWorkflowExecutionSelection(input, "screening", "codex-cli", undefined)).toThrow();
    expect(() => addWorkflowExecutionSelection(input, "claim_check", "pi-cli", managedPi, true)).toThrow();
  });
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
      onReview: () => undefined,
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

  it("discloses the selected single-agent Pi identity in the workflow panel without an embedded Provider", () => {
    const props = {
      projectId: "synthetic-project",
      en: true,
      readOnly: false,
      materials: { artifacts: [], candidates: [] },
      provider: null,
      executionHost: "pi-cli",
      managedPi,
      onCreated: () => undefined,
      onReview: () => undefined,
    };
    const markup = renderToStaticMarkup(createElement(ResearchWorkflowPanel, props));
    expect(markup).toContain("Windows standalone Pi 0.99.1");
    expect(markup).toContain("single Agent");
    expect(markup).toContain("No embedded Provider is configured");

    const withBothConnections = renderToStaticMarkup(
      createElement(ResearchWorkflowPanel, {
        ...props,
        provider: embeddedProvider,
      }),
    );
    expect(withBothConnections).toContain("Using the managed standalone Pi connection configured above");
    expect(withBothConnections).not.toContain(embeddedProvider.endpoint);
  });
});

it.each([false, true])("identifies each historical source by its original version in the workflow picker (English %s)", en => {
  const digest = "a".repeat(64);
  const file = { digest, bytes: 12 };
  const revisions = ["one", "two", "three", "four"].map((id, index) => ({
    id, content: { contentHash: digest },
    ...(index === 1 ? {} : { managedMaterial: {
      candidateId: id, name: "sample.csv", mode: "copy" as const, original: file, parsed: file, index: file,
      parser: "csv-parse/6.1.0", availability: "parsed", gaps: [], encoding: "utf8",
      offsetConvention: "utf16-code-units-end-exclusive", privacyVersion: 1,
    } }),
  }));
  const html = renderToStaticMarkup(createElement(ResearchWorkflowPanel, {
    en, projectId: "synthetic", provider: null, readOnly: false,
    materials: { artifacts: [{ id: "source", title: "sample.csv", version: 4, activeRevisionId: "four", revisions }], candidates: [] },
    onCreated: () => undefined, onReview: () => undefined,
  }));
  for (const [id, version] of [["one", 1], ["three", 3], ["four", 4]] as const) {
    const status = version === 4 ? en ? "Current revision" : "当前版本" : en ? "Historical revision" : "历史版本";
    expect(html).toContain(`value="${id}">sample.csv · v${version} · ${status}</option>`);
  }
  expect(html).not.toContain("sample.csv · v2");
});
