import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentTaskPanel } from "../client/src/components/product/AgentTaskPanel.js";
import type { ResearchDesignStepPrefillDto } from "../client/src/api/research-design-dto.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

function renderTaskPanel(overrides: Partial<Parameters<typeof AgentTaskPanel>[0]> = {}) {
  vi.stubGlobal("window", {});
  return renderToStaticMarkup(createElement(AgentTaskPanel, {
    projectId: "synthetic-project",
    en: true,
    readOnly: false,
    onReview: vi.fn(),
    ...overrides,
  }));
}

describe("research task entry", () => {
  it("starts with saved tasks and a new-task action without mounting workflow forms", () => {
    const html = renderTaskPanel();
    expect(html).toContain("Saved tasks");
    expect(html).toContain("New task");
    expect(html).not.toContain("External assistants and capabilities");
    expect(html).not.toContain("Opinion handling and point-by-point replies");
    expect(html).not.toContain("Create a research task or adjust material selection");
  });

  it("opens an opinion round directly without mounting unrelated workflow forms", () => {
    const html = renderTaskPanel({ initialOpinionCandidateId: "synthetic-round" });
    expect(html).toContain("Opinion handling and point-by-point replies");
    expect(html).not.toContain("Author evidence matrix (local editing)");
    expect(html).not.toContain("Create a research task or adjust material selection");
  });

  it("opens an existing task directly without mounting creation forms", () => {
    const html = renderTaskPanel({ initialRunId: "run-1" });
    expect(html).toContain("Loading task");
    expect(html).not.toContain("Create a research task or adjust material selection");
    expect(html).not.toContain("Opinion handling and point-by-point replies");
  });

  it("omits task creation for a read-only project", () => {
    const html = renderTaskPanel({ readOnly: true });
    expect(html).toContain("Saved tasks");
    expect(html).not.toContain(">New task<");
  });

  it.each([
    ["opinion_decompose", "Opinion handling and point-by-point replies"],
    ["results_draft", "Analysis results → tables and Results manuscript"],
  ])("opens a bound %s design step in its original workflow", (kind, heading) => {
    const designStepPrefill = {
      requestId: "request-1", origin: { candidateId: "candidate", draftId: "draft", stepId: "step", requestId: "request-1" },
      prefill: { workflow: { kind, config: {} }, goal: "Frozen goal", materials: [], sources: [], context: { constraints: [] } },
    } as unknown as ResearchDesignStepPrefillDto;
    const html = renderTaskPanel({ designStepPrefill });
    expect(html).toContain("Frozen goal");
    expect(html).toContain(heading);
    expect(html).not.toContain("Create a research task or adjust material selection");
  });
});
