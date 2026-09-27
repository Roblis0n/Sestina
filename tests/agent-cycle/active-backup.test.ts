import { expect, it } from "vitest";
import { KernelApplicationApi } from "@sestina/application";
import { agentFixture, syntheticTransport } from "./agent-fixture.js";

it("W23 active backup cancels dispatch, preserves unknown consumption and reopens without sending", async () => {
  const f = await agentFixture();
  const sibling=f.runs.create({requestId:"second-writer",projectSessionId:"synthetic",goal:f.run.goal,scope:f.scope});f.runs.approve(sibling.id,sibling.revision,"synthetic-user");
  const synthetic=syntheticTransport(f.scope);
  let sent = 0,
    waiting=0,
    started!: () => void;
  const dispatched = new Promise<void>((r) => {
    started = r;
  });
  const api = new KernelApplicationApi({
    exclusiveLease: true,
    agentTransport: {
      identity: async () => f.scope.provider,
      send: async (_body, _identity, signal, beforeWrite, onSent) => {
        sent++;
        const results=(JSON.parse(_body) as {messages:{role:string}[]}).messages.filter(m=>m.role==="tool");
        if(results.length<2)return synthetic.send(_body,_identity,signal,beforeWrite,onSent);
        beforeWrite();
        onSent();
        waiting++;
        if(waiting===2)started();
        await new Promise<void>((_resolve, reject) =>
          signal.addEventListener(
            "abort",
            () => reject(new Error("cancelled")),
            { once: true },
          ),
        );
        throw Error("unreachable");
      },
    },
  });
  try {
    f.k.close();
    await api.open({ projectPath: f.root });
    // Explicitly use the public command envelope, not internal database changes.
    const execute = (action: string, input?: unknown) =>
      api.execute({
        projectId: api.status().projectId,
        sessionGeneration: api.status().sessionGeneration,
        action,
        ...(input ? { input } : {}),
      });
    await execute("agent_start", { runId: f.run.id });
    await execute("agent_start", { runId: sibling.id });
    await dispatched;
    const backup = (await execute("backup_project")) as {
      backupId: string;
      pausedForBackup: boolean;
    };
    expect(backup.backupId).toBeTruthy();
    expect(backup.pausedForBackup).toBe(true);
    const reopened = (await execute("agent_read", { runId: f.run.id })) as {
      run: { status: string };
      budget: { requests: number };
      highlights: {kind:string;payload:{status?:string}}[];
    };
    expect(["paused", "uncertain"]).toContain(reopened.run.status);
    expect(reopened.budget.requests).toBe(3);
    expect(reopened.highlights.some(r=>r.kind==="candidate"&&r.payload.status==="indexed")).toBe(true);
    const other=await execute("agent_read",{runId:sibling.id}) as typeof reopened;
    expect(other.highlights.some(r=>r.kind==="candidate"&&r.payload.status==="indexed")).toBe(true);
    expect(["paused","uncertain"]).toContain(other.run.status);expect(other.budget.requests).toBe(3);
    expect(sent).toBe(6);
    api.close();await api.open({projectPath:f.root,readOnly:true});
    expect(await execute("branch_list")).toEqual({branches:[]});
  } finally {
    api.close();
    await f.close();
  }
});
