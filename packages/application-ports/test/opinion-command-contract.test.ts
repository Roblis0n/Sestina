import { expect, it } from "vitest";
import { KERNEL_COMMANDS, KERNEL_READ_ONLY_COMMANDS } from "../src/index.js";

it("publishes every opinion workflow route and keeps writes out of read-only sessions", () => {
  const opinionActions = [
    "workflow_opinions_list", "workflow_opinions_open", "workflow_opinions_read", "workflow_opinions_save",
    "workflow_opinions_preview", "workflow_opinions_adoptions", "workflow_opinions_link_adoption",
    "workflow_opinions_apply_reply_candidate", "workflow_opinions_prepare_matrix", "workflow_opinions_prepare_replies",
    "workflow_opinions_decompose_input", "workflow_opinions_reply_input", "workflow_opinions_reply_context_preview", "workflow_opinions_revision",
    "workflow_opinions_dismiss_reply_suggestion",
    "workflow_opinions_revision_save", "workflow_opinions_revision_prepare", "workflow_opinions_revision_recover",
    "workflow_opinions_source_preview", "workflow_opinions_source_refresh", "workflow_opinions_target_reanchor", "workflow_opinions_review_response_basis",
  ] as const;
  const readonly = KERNEL_READ_ONLY_COMMANDS as readonly string[];

  expect(new Set(KERNEL_COMMANDS).size).toBe(KERNEL_COMMANDS.length);
  expect(opinionActions.every((action) => (KERNEL_COMMANDS as readonly string[]).includes(action))).toBe(true);
  expect(readonly).toEqual(expect.arrayContaining([
    "workflow_opinions_list", "workflow_opinions_read", "workflow_opinions_preview", "workflow_opinions_adoptions",
    "workflow_opinions_decompose_input", "workflow_opinions_reply_input", "workflow_opinions_reply_context_preview", "workflow_opinions_revision",
    "workflow_opinions_source_preview",
  ]));
  expect(readonly).not.toContain("workflow_opinions_dismiss_reply_suggestion");
  expect(readonly).not.toEqual(expect.arrayContaining([
    "workflow_opinions_open", "workflow_opinions_save", "workflow_opinions_link_adoption",
    "workflow_opinions_apply_reply_candidate", "workflow_opinions_prepare_matrix", "workflow_opinions_prepare_replies",
    "workflow_opinions_revision_save", "workflow_opinions_revision_prepare", "workflow_opinions_revision_recover",
    "workflow_opinions_source_refresh",
    "workflow_opinions_target_reanchor", "workflow_opinions_review_response_basis",
  ]));
});

it("exposes formal follow-up replies in read-only sessions and restricts author decisions to writable sessions", () => {
  expect(KERNEL_COMMANDS).toContain("workflow_opinions_follow_up_save");
  expect(KERNEL_COMMANDS).toContain("workflow_opinions_follow_up_replies");
  expect(KERNEL_READ_ONLY_COMMANDS).toContain("workflow_opinions_follow_up_replies");
  expect(KERNEL_READ_ONLY_COMMANDS).not.toContain("workflow_opinions_follow_up_save");
});
