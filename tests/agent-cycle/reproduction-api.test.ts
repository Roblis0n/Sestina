import { expect, it } from "vitest";
import { KernelApplicationApi } from "@sestina/application";
import {
  KERNEL_COMMANDS,
  KERNEL_READ_ONLY_COMMANDS,
} from "@sestina/application-ports";
import { parseKernelRoute } from "../../apps/research-room/client/src/routing/kernel-route.js";
import {
  decodeReproductionList,
  decodeReproductionComparison,
} from "../../apps/research-room/client/src/api/reproduction-dto.js";
import { agentFixture } from "./agent-fixture.js";
import { createKernelProject } from "@sestina/core";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

it("opens the reproduction entrance on an empty project", async () => {
  const root = await mkdtemp(join(tmpdir(), "sestina-reproduction-empty-")),
    api = new KernelApplicationApi({});
  try {
    await createKernelProject({
      projectPath: root,
      title: "Empty synthetic project",
      confirmed: true,
    });
    await api.open({ projectPath: root });
    expect(
      decodeReproductionList(
        await api.execute({
          action: "reproduction_list",
          projectId: api.status().projectId,
          sessionGeneration: api.status().sessionGeneration,
        }),
      ),
    ).toEqual({ groups: [], olsSources: [], olsTables: [], olsUnavailableTables: [] });
  } finally {
    api.close();
    await rm(root, { recursive: true, force: true });
  }
});

it("routes reproduction independently of workflow-prefixed actions and keeps writes out of read-only commands", async () => {
  const f = await agentFixture(),
    api = new KernelApplicationApi({});
  try {
    f.k.close();
    await api.open({ projectPath: f.root });
    const result = await api.execute({
      action: "reproduction_list",
      projectId: api.status().projectId,
      sessionGeneration: api.status().sessionGeneration,
    });
    expect(decodeReproductionList(result)).toEqual({ groups: [], olsSources: [], olsTables: [], olsUnavailableTables: [] });
    expect(parseKernelRoute("/project/reproduction")).toEqual({
      page: "reproduction",
    });
    expect(parseKernelRoute("/project/manuscript")).toEqual({
      page: "manuscript",
    });
    expect(KERNEL_COMMANDS).toContain("reproduction_save_report");
    expect(KERNEL_READ_ONLY_COMMANDS).not.toContain("reproduction_save_report");
    expect(KERNEL_READ_ONLY_COMMANDS).not.toContain("reproduction_prepare");
    expect(() =>
      decodeReproductionComparison({ scientificValidity: "proven", rows: [] }),
    ).toThrow();
  } finally {
    api.close();
    await f.close();
  }
});
