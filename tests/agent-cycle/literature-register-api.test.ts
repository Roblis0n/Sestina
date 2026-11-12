import { expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { KernelApplicationApi, TrustedKernelCommands } from "@sestina/application";
import { createProjectStateBackup, previewProjectStateRestore, restoreProjectState } from "@sestina/core";

it("uses a trusted local author confirmation, survives replay and reopening, and never creates a Run", async () => {
  const root = await mkdtemp(join(tmpdir(), "sestina-register-api-")), api = new KernelApplicationApi({});
  try {
    await api.create({ projectPath: root, title: "Synthetic local literature author", confirmed: true });
    const execute = (action: string, rest: Record<string, unknown> = {}) => api.execute({ action, projectId: api.status().projectId, sessionGeneration: api.status().sessionGeneration, ...rest }, true);
    let confirmations = 0, accept = true;
    const trusted = new TrustedKernelCommands(api, detail => {
      confirmations++;
      expect(detail.action).toBe("workflow_register_mutate");
      expect(detail.snapshot).toMatchObject({ input: { operation: "rules" } });
      return Promise.resolve(accept);
    });
    const input = { operation: "rules", requestId: "author-rules", expectedRevision: 0, question: "Which synthetic studies are relevant?", rules: "Record a reason; metadata never establishes findings." };
    const preview = await execute("workflow_register_preview", { input }) as { previewHash: string };
    const body = { action: "workflow_register_mutate", projectId: api.status().projectId, sessionGeneration: api.status().sessionGeneration, input: { ...input, previewHash: preview.previewHash } };
    await expect(api.execute(body, true)).rejects.toThrow("authority_required");
    accept = false;
    await expect(trusted.execute(body)).rejects.toThrow("confirmation_declined");
    expect(await execute("workflow_register_read", { input: {} })).toMatchObject({ revision: 0, total: 0 });
    accept = true;
    expect(await trusted.execute(body)).toMatchObject({ revision: 1, rules: { question: input.question } });
    expect(await trusted.execute(body)).toMatchObject({ revision: 1 });
    api.close(); await api.open({ projectPath: root });
    const reopenedBody = { ...body, sessionGeneration: api.status().sessionGeneration };
    expect(await trusted.execute(reopenedBody)).toMatchObject({ revision: 1 });
    expect(confirmations).toBe(4);
    await expect(execute("workflow_register_preview", { input: { ...input, rules: "Changed under the same request" } })).rejects.toThrow("idempotency_conflict");
    expect(await execute("agent_list")).toEqual([]);
    api.close();
    const backup = await createProjectStateBackup({ projectRoot: root, kernelRecovery: true });
    if (!backup.ok) throw Error(JSON.stringify(backup.error));
    const restore = { projectRoot: root, backupId: backup.value.backupId, kernelRecovery: true };
    const restorePreview = await previewProjectStateRestore(restore);
    if (!restorePreview.ok) throw Error(JSON.stringify(restorePreview.error));
    expect(await restoreProjectState({ ...restore, confirmed: true, expectedStateHash: restorePreview.value.currentStateHash, expectedManifestHash: restorePreview.value.manifestHash })).toMatchObject({ ok: true });
    await api.open({ projectPath: root });
    expect(await execute("workflow_register_read", { input: {} })).toMatchObject({ revision: 1, rules: { rules: input.rules } });
    const later = { ...input, requestId: "later-rules", expectedRevision: 1, rules: "A later explicit rule" };
    const laterPreview = await execute("workflow_register_preview", { input: later }) as { previewHash: string };
    await execute("workflow_register_mutate", { input: { ...later, previewHash: laterPreview.previewHash }, confirmed: true });
    api.close();
    expect(await previewProjectStateRestore(restore)).toMatchObject({ ok: false, error: { recoveryReason: "execution_history_mismatch" } });
    await api.open({ projectPath: root });
    expect(await execute("workflow_register_read", { input: {} })).toMatchObject({ revision: 2, rules: { rules: later.rules } });
  } finally { api.close(); await rm(root, { recursive: true, force: true }); }
});
