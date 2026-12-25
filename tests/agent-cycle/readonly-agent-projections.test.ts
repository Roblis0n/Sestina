import { describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { HostRegistry, KernelApplicationApi } from "@sestina/application";
import { createKernelProject, KernelRuns, openResearchDeliberationKernel, WORKFLOW_TOOL_LIMITS } from "@sestina/core";
import { AGENT_SCHEMA_VERSION } from "@sestina/storage";
import { agentFixture } from "./agent-fixture.js";

async function inventory(root: string) {
  const entries: Record<string, string> = {};
  async function visit(directory: string, prefix = "") {
    for (const item of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, item.name), name = `${prefix}${item.name}`;
      if (item.isDirectory()) {
        entries[`${name}/`] = "directory";
        await visit(path, `${name}/`);
      } else {
        entries[name] = createHash("sha256").update(await readFile(path)).digest("hex");
      }
    }
  }
  await visit(root);
  return entries;
}

async function expectDataUnchanged(root: string, before: Record<string, string>) {
  const after = await inventory(root);
  // SQLite may create or update its shared-memory sidecar during a read-only
  // WAL open. It may create a WAL too, but only if that new WAL is empty.
  delete before[".sestina/state.sqlite-shm"];
  delete after[".sestina/state.sqlite-shm"];
  const wal = ".sestina/state.sqlite-wal";
  if (!(wal in before) && after[wal] === createHash("sha256").update("").digest("hex")) delete after[wal];
  expect(after).toEqual(before);
}

describe("read-only saved task projections", () => {
  it("reads saved task details, candidate pages and workflow results without initializing a writer", async () => {
    const f = await agentFixture();
    const api = new KernelApplicationApi({});
    try {
      const candidateId = `candidate:tool:${"a".repeat(64)}`;
      const text = "Synthetic candidate visible only in its own project.";
      const fence = f.runs.claim(f.run.id, "read-only-fixture");
      f.runs.candidate(fence, candidateId, {
        name: "synthetic.md",
        text,
        rootHandle: f.scope.candidateRootHandle,
        opinion: { verdict: "insufficient_evidence", publicReason: "Synthetic test." },
      }, [f.source.sourceRef]);
      const material = f.scope.materials[0]!;
      const key = `${material.artifactId}:${material.revisionId}:fragment-1`;
      const workflow = f.runs.create({
        requestId: "read-only-workflow",
        projectSessionId: "read-only-session",
        goal: "Check the synthetic source",
        scope: { ...f.scope, toolLimits: WORKFLOW_TOOL_LIMITS, workflow: {
          schemaVersion: "1.0.0", kind: "claim_check", revision: 1,
          config: { document: key, mappings: [{ id: "c1", sourceKey: key,
            start: 0, end: f.source.text.length, claim: f.source.text,
            sourceKeys: [key], mappingStatus: "confirmed" }] },
        } },
      });
      const expectedWorkflow = f.runs.workflowRead(workflow.id, 0, 1);
      f.k.close();
      const before = await inventory(f.root);

      const ensureSchema = vi.spyOn(KernelRuns.prototype, "ensureSchema");
      const recover = vi.spyOn(KernelRuns.prototype, "recover");
      const discover = vi.spyOn(HostRegistry.prototype, "discover");
      const connect = vi.spyOn(HostRegistry.prototype, "createRunConnection");
      await api.open({ projectPath: f.root, readOnly: true });
      const session = api.status();
      const command = (action: string, input?: unknown) => api.execute({
        action, projectId: session.projectId, sessionGeneration: session.sessionGeneration,
        ...(input === undefined ? {} : { input }),
      }, true);
      expect(await command("agent_list")).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: f.run.id }),
        expect.objectContaining({ id: workflow.id }),
      ]));
      const detail = await command("agent_read", { runId: f.run.id }) as {
        run: { id: string }; records: { id: string; payload: Record<string, unknown> }[];
      };
      expect(detail.run.id).toBe(f.run.id);
      expect(detail.records.find(record => record.id === candidateId)?.payload).not.toHaveProperty("text");
      expect(await command("agent_candidate", { runId: f.run.id, candidateId, offset: 10, limit: 9 }))
        .toMatchObject({ text: text.slice(10, 19), totalCharacters: text.length, nextOffset: 19 });
      expect(api.exportAgentCandidate({ runId: f.run.id, candidateId }, session.sessionGeneration)).toEqual({
        name: "synthetic.md", digest: createHash("sha256").update(text).digest("hex"), bytes: Buffer.from(text),
      });
      expect(() => api.exportAgentCandidate({ runId: workflow.id, candidateId }, session.sessionGeneration)).toThrow("relation_mismatch");
      expect(() => api.exportAgentCandidate({ runId: f.run.id, candidateId }, session.sessionGeneration + 1)).toThrow("authority_required");
      expect(await command("workflow_read", { runId: workflow.id, offset: 0, limit: 1 })).toEqual(expectedWorkflow);
      await expect(command("agent_read", { runId: "missing-run" })).rejects.toThrow("relation_mismatch");
      await expect(command("agent_candidate", { runId: workflow.id, candidateId })).rejects.toThrow("relation_mismatch");
      await expect(command("agent_candidate", { runId: f.run.id, candidateId, offset: -1 })).rejects.toThrow("invalid_record");
      await expect(command("agent_candidate", { runId: f.run.id, candidateId, limit: 12001 })).rejects.toThrow("invalid_record");
      await expect(api.execute({ action: "agent_list", projectId: "another-project", sessionGeneration: session.sessionGeneration }, true)).rejects.toThrow("relation_mismatch");
      await expect(api.execute({ action: "agent_list", projectId: session.projectId, sessionGeneration: session.sessionGeneration + 1 }, true)).rejects.toThrow("authority_required");
      await expect(command("agent_create", {})).rejects.toThrow("authority_required");
      const readOnlyKernel = await openResearchDeliberationKernel(f.root, { ...f.options, readOnly: true });
      try { await expect(readOnlyKernel.agentRuns(f.cap)).rejects.toThrow("authority_required"); }
      finally { readOnlyKernel.close(); }
      expect(ensureSchema).not.toHaveBeenCalled();
      expect(recover).not.toHaveBeenCalled();
      expect(discover).not.toHaveBeenCalled();
      expect(connect).not.toHaveBeenCalled();
      api.close();
      await expectDataUnchanged(f.root, before);
    } finally {
      vi.restoreAllMocks();
      api.close();
      await f.close();
    }
  });

  it("keeps legacy projects unchanged and rejects nonexistent saved tasks", async () => {
    const root = await mkdtemp(join(tmpdir(), "sestina-readonly-agent-legacy-"));
    const api = new KernelApplicationApi({});
    try {
      await createKernelProject({ projectPath: root, title: "Synthetic legacy project", confirmed: true });
      const before = await inventory(root);
      const opened = await api.open({ projectPath: root, readOnly: true });
      expect(opened.schema).toBeLessThan(28);
      const command = (action: string, input?: unknown) => api.execute({
        action, projectId: opened.projectId, sessionGeneration: opened.sessionGeneration,
        ...(input === undefined ? {} : { input }),
      }, true);
      expect(await command("agent_list")).toEqual([]);
      await expect(command("agent_read", { runId: "missing-run" })).rejects.toThrow("relation_mismatch");
      await expect(command("agent_candidate", { runId: "missing-run", candidateId: "missing-candidate" })).rejects.toThrow("relation_mismatch");
      await expect(command("workflow_read", { runId: "missing-run" })).rejects.toThrow("relation_mismatch");
      api.close();
      await expectDataUnchanged(root, before);
    } finally {
      api.close();
      await rm(root, { recursive: true, force: true });
    }
  });

  it("does not open or modify a project with an unknown future schema", async () => {
    const f = await agentFixture();
    const api = new KernelApplicationApi({});
    try {
      f.k.close();
      const db = new DatabaseSync(join(f.root, ".sestina/state.sqlite"));
      try {
        db.exec(`INSERT INTO migrations(version,name,status,runtime_version,started_at,finished_at) VALUES(${AGENT_SCHEMA_VERSION + 1},'synthetic-future','completed','synthetic',1,1)`);
      } finally { db.close(); }
      const before = await inventory(f.root);
      await expect(api.open({ projectPath: f.root, readOnly: true })).rejects.toThrow("future_schema");
      api.close();
      await expectDataUnchanged(f.root, before);
    } finally {
      api.close();
      await f.close();
    }
  });
});
