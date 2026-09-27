import { describe, expect, it } from "vitest";
import { createRequire } from "node:module";
import { AgentContextChoices } from "../../apps/research-room/client/src/components/product/AgentContextSelection.js";
import { BranchComparison } from "../../apps/research-room/client/src/components/product/ResearchBranchCompare.js";
import { ImpactResults } from "../../apps/research-room/client/src/components/product/ImpactReviewPanel.js";
import { RecoveryIssues } from "../../apps/research-room/client/src/components/product/DesktopRecovery.js";
import { AgentRunContext } from "../../apps/research-room/client/src/components/product/AgentRunContext.js";
const appRequire = createRequire(
  new URL("../../apps/research-room/package.json", import.meta.url),
);
const { createElement } = appRequire("react") as {
  createElement: (component: unknown, props: unknown) => unknown;
};
const { renderToStaticMarkup } = appRequire("react-dom/server") as {
  renderToStaticMarkup: (element: unknown) => string;
};

describe("S08 context permission controls", () => {
  it("never presents a current availability preview as proof of a dispatched request", () => {
    const preview = {
      schemaVersion: "1.0.0",
      included: [
        {
          kind: "memory",
          id: "preview-memory",
          version: 1,
          content: { text: "PREVIEW_ONLY" },
          authority: "working_memory_non_authoritative",
          sources: [],
        },
      ],
      excluded: [],
      sources: [],
      unknowns: [],
    };
    const html = renderToStaticMarkup(
      createElement(AgentRunContext, {
        en: true,
        detail: { context: preview, contextUsed: null },
      }),
    );
    expect(html).toContain(
      "No context-use record is available for a dispatched request yet.",
    );
    expect(html).toContain(
      "Next-request availability preview (not a send record)",
    );
    expect(html).toContain("PREVIEW_ONLY");
    expect(html).not.toContain("Request record:");
  });
  it("keeps unknown dispatch explicitly unknown and handles an absent compression record", () => {
    const context = {
      schemaVersion: "1.0.0",
      included: [],
      excluded: [],
      sources: [],
      unknowns: [],
    };
    const html = renderToStaticMarkup(
      createElement(AgentRunContext, {
        en: true,
        detail: {
          context,
          contextUsed: {
            attemptId: "attempt-unknown",
            state: "unknown",
            contextBundle: context,
            compression: null,
          },
        },
      }),
    );
    expect(html).toContain(
      "Dispatch outcome unknown; delivery is not confirmed",
    );
    expect(html).toContain("Compression record unavailable");
  });
  it("offers reading and sending separately and keeps retention opt-in in both languages", () => {
    for (const en of [false, true]) {
      const html = renderToStaticMarkup(
        createElement(AgentContextChoices, {
          en,
          disabled: false,
          onChange: () => undefined,
          value: {
            schemaVersion: "1.0.0",
            memories: [],
            constraints: [],
            retention: "candidates_only",
            compression: "deterministic",
            maxBytes: 65536,
          },
          rows: [
            {
              item: {
                id: "m1",
                version: 1,
                state: "active",
                content: { text: "Synthetic public finding" },
                contentHash: "a".repeat(64),
                outboundPolicy: "never_send",
              },
              recallEligible: true,
              sendEligible: false,
              reason: "active",
            },
          ],
        }),
      );
      expect(html).toContain(en ? "Read in this task" : "允许本任务读取");
      expect(html).toContain(
        en ? "Allow sending to the selected model" : "允许发送给选定模型",
      );
      expect(html).toContain('value="candidates_only" selected=""');
      expect(html).toContain('value="deterministic" selected=""');
      expect(html).toMatch(/type="checkbox" disabled=""/);
      expect(html).not.toContain('checked=""');
    }
  });
  it("does not display forgotten memory bodies and explains unavailable selections", () => {
    const html = renderToStaticMarkup(
      createElement(AgentContextChoices, {
        en: true,
        disabled: false,
        onChange: () => undefined,
        value: {
          schemaVersion: "1.0.0",
          memories: [],
          constraints: [],
          retention: "candidates_only",
          compression: "deterministic",
          maxBytes: 16384,
        },
        rows: [
          {
            item: {
              id: "forgotten",
              version: 2,
              state: "forgotten",
              content: { text: "BODY_MUST_NOT_RENDER" },
            },
            recallEligible: false,
            sendEligible: false,
            reason: "forgotten",
          },
        ],
      }),
    );
    expect(html).not.toContain("BODY_MUST_NOT_RENDER");
    expect(html).toContain("Forgotten");
  });
});

describe("S08 three-way comparison", () => {
  it("keeps base, current and candidate distinct and labels semantic conflicts", () => {
    const html = renderToStaticMarkup(
      createElement(BranchComparison, {
        en: true,
        paragraphs: [
          {
            index: 0,
            base: "Base v1",
            current: "Formal v2",
            candidate: "Candidate alternative",
            status: "conflict",
          },
        ],
        selected: [],
        disabled: false,
        onSelect: () => undefined,
      }),
    );
    expect(html).toContain("Base v1");
    expect(html).toContain("Formal v2");
    expect(html).toContain("Candidate alternative");
    expect(html).toContain("Conflict: your decision is required");
    expect(html).not.toContain('checked=""');
  });
});

describe("S08 incremental review choices", () => {
  it("keeps missing dependencies unknown and names the execution supplying reusable results", () => {
    const html = renderToStaticMarkup(
      createElement(ImpactResults, {
        en: true,
        disabled: false,
        selected: [],
        onSelect: () => undefined,
        items: [
          {
            key: "x",
            runId: "run-a",
            candidateId: "candidate-a",
            name: "Affected A",
            status: "stale",
            reasons: ["source_version_changed"],
            sources: [],
            reusedFrom: null,
            requiredPermissions: ["material_scope"],
          },
          {
            key: "y",
            runId: "run-b",
            candidateId: "candidate-b",
            name: "Reusable B",
            status: "reusable",
            reasons: ["identity_matches"],
            sources: [],
            reusedFrom: { runId: "run-b", candidateId: "candidate-b" },
            requiredPermissions: [],
          },
          {
            key: "z",
            runId: "run-c",
            candidateId: "candidate-c",
            name: "Unrecorded dependencies",
            status: "unknown",
            reasons: ["missing_dependencies"],
            sources: [],
            reusedFrom: null,
            requiredPermissions: [],
          },
        ],
      }),
    );
    expect(html).toContain("Needs recheck");
    expect(html).toContain("Unknown dependencies");
    expect(html).toContain("Source execution");
    expect(html).toContain("run-b");
    expect(html).not.toContain('checked=""');
  });
});

describe("S09 constrained recovery presentation", () => {
  it("distinguishes unknown privacy facts from ordinary incompatible versions", () => {
    const html = renderToStaticMarkup(
      createElement(RecoveryIssues, {
        en: true,
        issues: [
          { kind: "privacy", reason: "latest_privacy_unknown" },
          { kind: "schema", reason: "future_schema" },
        ],
      }),
    );
    expect(html).toContain("Privacy facts");
    expect(html).toContain("Latest forgetting state cannot be proven");
    expect(html).toContain("A newer application version is required");
  });
});
