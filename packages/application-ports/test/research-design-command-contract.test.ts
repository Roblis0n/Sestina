import { describe, expect, it } from "vitest";
import { KERNEL_COMMANDS, KERNEL_READ_ONLY_COMMANDS } from "../src/index.js";

const researchDesignActions = [
  "workflow_research_design_list",
  "workflow_research_design_read",
  "workflow_research_design_create",
  "workflow_research_design_save",
  "workflow_research_design_draft_input",
  "workflow_research_design_save_candidate",
  "workflow_research_design_adoption_preview",
  "workflow_research_design_prepare_adoption",
  "workflow_research_design_record_adoption",
  "workflow_research_design_step_readiness",
  "workflow_research_design_prepare_step",
  "workflow_research_design_link_run",
] as const;

describe("research-design command contract", () => {
  it("exposes each operation exactly once and keeps previews read-only", () => {
    expect(new Set(KERNEL_COMMANDS).size).toBe(KERNEL_COMMANDS.length);
    expect(researchDesignActions.every((action) => (KERNEL_COMMANDS as readonly string[]).includes(action))).toBe(true);
    expect([
      "workflow_research_design_list",
      "workflow_research_design_read",
      "workflow_research_design_draft_input",
      "workflow_research_design_adoption_preview",
      "workflow_research_design_step_readiness",
      "workflow_research_design_prepare_step",
    ].every((action) => (KERNEL_READ_ONLY_COMMANDS as readonly string[]).includes(action))).toBe(true);
    expect([
      "workflow_research_design_create",
      "workflow_research_design_save",
      "workflow_research_design_save_candidate",
      "workflow_research_design_prepare_adoption",
      "workflow_research_design_record_adoption",
      "workflow_research_design_link_run",
    ].some((action) => (KERNEL_READ_ONLY_COMMANDS as readonly string[]).includes(action))).toBe(false);
  });
});
