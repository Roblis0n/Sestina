import {
  migrateAgentProject,
  KernelRuns,
  previewProjectStateRestore,
  restoreProjectState,
} from "@sestina/core";
import { openDatabase } from "@sestina/storage";
import { join } from "node:path";
import { Socket } from "node:net";
Socket.prototype.connect = function () {
  throw Error("unexpected_network");
};
const [projectRoot, checkpoint, backupId] = process.argv.slice(2);
if (checkpoint === "restore_swap") {
  const input = {
    projectRoot: projectRoot!,
    backupId: backupId!,
    kernelRecovery: true,
  };
  const preview = await previewProjectStateRestore(input);
  if (!preview.ok) throw Error(JSON.stringify(preview.error));
  const result = await restoreProjectState({
    ...input,
    confirmed: true,
    expectedStateHash: preview.value.currentStateHash,
    expectedManifestHash: preview.value.manifestHash,
    faultInjection: {
      beforeBriefCommit: async () => {
        process.stdout.write(
          JSON.stringify({ point: checkpoint, pid: process.pid }) + "\n",
        );
        await new Promise(() => setInterval(() => {}, 1000));
      },
    },
  });
  throw Error(JSON.stringify(result));
}
if (checkpoint === "wal") {
  const db = await openDatabase({
    path: join(projectRoot!, ".sestina", "state.sqlite"),
    migrate: false,
  });
  const project = db.get<{ project_id: string }>(
    "SELECT project_id FROM research_projects",
  )!;
  const runs = new KernelRuns(db, project.project_id),
    run = runs.list()[0]!;
  const fence = runs.claim(run.id, "synthetic-before-upgrade");
  const attempt = runs.reserve(
    fence,
    "sent-before-upgrade",
    "provider",
    {
      body: "{}",
      identity: run.scope.provider,
      authorization: "grant_authorized",
      transcript: [],
    },
    [],
  );
  runs.dispatch(fence, attempt.id);
  runs.sent(fence, attempt.id);
  process.stdout.write(
    JSON.stringify({
      point: "wal",
      details: runs.details(run.id),
      pid: process.pid,
    }) + "\n",
  );
  await new Promise(() => setInterval(() => {}, 1000));
}
await migrateAgentProject({
  projectRoot: projectRoot!,
  faultInjection: async (point) => {
    if (point !== checkpoint) return;
    process.stdout.write(JSON.stringify({ point, pid: process.pid }) + "\n");
    await new Promise(() => setInterval(() => {}, 1000));
  },
});
