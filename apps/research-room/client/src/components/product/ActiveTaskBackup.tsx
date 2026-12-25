import { useRef, useState } from "react";
import { researchRoomApi } from "../../api/client.js";
import { decodeLocalJson } from "../../api/kernel-dto.js";
import { Button } from "../primitives/Button.js";

export function ActiveTaskBackup({ projectId, en, readOnly }: {
  projectId: string;
  en: boolean;
  readOnly: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [backupId, setBackupId] = useState<string>();
  const [error, setError] = useState("");
  const running = useRef(false);

  async function createBackup() {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError("");
    setBackupId(undefined);
    let backupCreated = false;
    try {
      try {
        const result = await researchRoomApi.kernel(
          projectId,
          "backup_project",
          {},
          decodeLocalJson,
        ) as { backupId: string };
        if (typeof result.backupId !== "string") throw Error("invalid_backup");
        backupCreated = true;
        setBackupId(result.backupId);
      } finally {
        await researchRoomApi.kernelSession();
      }
    } catch {
      setError(backupCreated
        ? en ? "The backup was created, but the project session could not be checked. Reopen the project to inspect its status." : "备份已创建，但未能核对项目会话。请重新打开项目检查状态。"
        : en ? "The backup result could not be confirmed. Check the project and task status before trying again." : "备份结果未能确认。请先检查项目和任务状态，再决定是否重试。");
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  return <details>
    <summary>{en ? "Backup with active tasks" : "活动任务备份"}</summary>
    <p>{en
      ? "Backup first stops new dispatch and brings execution to a verifiable boundary; unresolved in-flight requests remain unknown. Inspect task status afterwards; network activity will not resume automatically."
      : "备份先停止新派发，使当前执行到达可核对边界；无法确认的在途请求保持未知。备份后请先查看任务状态，不会自动继续联网。"}</p>
    <Button disabled={busy || readOnly} onClick={() => void createBackup()}>
      {en ? "Create a consistent project backup" : "创建当前项目一致备份"}
    </Button>
    {backupId ? <p role="status">
      {en ? "Consistent backup created and verified" : "一致备份已创建并核验"}: {backupId}
    </p> : null}
    {error ? <p role="alert">{error}</p> : null}
  </details>;
}
