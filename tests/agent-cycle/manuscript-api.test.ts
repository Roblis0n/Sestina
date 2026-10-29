import { expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { KernelApplicationApi } from "@sestina/application";
import { createKernelProject } from "@sestina/core";
import { KERNEL_COMMANDS, KERNEL_READ_ONLY_COMMANDS, DESKTOP_METHODS } from "@sestina/application-ports";
import { decodeManuscripts } from "../../apps/research-room/client/src/api/manuscript-dto.js";

it("opens the typed manuscript entrance without model configuration and keeps adoption out of the read-only surface", async () => {
  const root = await mkdtemp(join(tmpdir(), "sestina-manuscript-empty-")), api = new KernelApplicationApi({});
  try {
    await createKernelProject({ projectPath: root, title: "Empty synthetic writing project", confirmed: true });
    await api.open({ projectPath: root });
    const directory = decodeManuscripts(await api.execute({ action: "manuscripts", projectId: api.status().projectId, sessionGeneration: api.status().sessionGeneration }));
    expect(directory.manuscripts).toEqual([]);
    expect(KERNEL_COMMANDS).toContain("manuscript_handoff_preview");
    expect(KERNEL_READ_ONLY_COMMANDS).toContain("manuscript_handoff_preview");
    expect(KERNEL_COMMANDS).toContain("workflow_opinions_delivery_choices");
    expect(KERNEL_READ_ONLY_COMMANDS).toContain("workflow_opinions_delivery_choices");
    expect(KERNEL_COMMANDS).toContain("manuscript_bibliography_choices");
    expect(KERNEL_COMMANDS).toContain("manuscript_bibliography_preview");
    expect(KERNEL_COMMANDS).toContain("manuscript_bibliography_save");
    expect(KERNEL_READ_ONLY_COMMANDS).toContain("manuscript_bibliography_choices");
    expect(KERNEL_READ_ONLY_COMMANDS).toContain("manuscript_bibliography_preview");
    expect(KERNEL_READ_ONLY_COMMANDS).not.toContain("manuscript_bibliography_save");
    expect(KERNEL_READ_ONLY_COMMANDS).not.toContain("manuscript_save");
    expect(KERNEL_READ_ONLY_COMMANDS).not.toContain("manuscript_prepare_adoption");
    expect(KERNEL_READ_ONLY_COMMANDS).not.toContain("manuscript_record_adoption");
    expect(DESKTOP_METHODS).toContain("exportManuscriptHandoff");
  } finally { api.close(); await rm(root, { recursive: true, force: true }); }
});
