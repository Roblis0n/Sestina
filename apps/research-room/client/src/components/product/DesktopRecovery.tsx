import { useEffect, useState } from "react";
import type {
  ManagedRecoveryProjection,
  ManagedRestoreProjection,
} from "@sestina/application-ports";
import { desktop } from "../../api/desktop.js";
import { Button } from "../primitives/Button.js";

interface RecoveryIssue {
  kind: string;
  reason: string;
}
interface RecoveryDiagnostics {
  healthy: boolean;
  issues: RecoveryIssue[];
}
interface MetadataRescue {
  rescueId: string;
  outputDirectory: string;
  manifestPath: string;
  metadataOnly: true;
  formalProject: false;
  issues: RecoveryIssue[];
}
class RecoveryFailure extends Error {
  constructor(
    code: string,
    readonly reasons: readonly string[],
  ) {
    super(code);
  }
}
function recoveryExplanation(reason: string, en: boolean) {
  const explanations: Record<string, [string, string]> = {
    latest_privacy_unknown: [
      "无法证明最新遗忘状态；只允许最小元数据救援，不释放正文。",
      "Latest forgetting state cannot be proven; only minimal metadata rescue is allowed, without releasing content.",
    ],
    future_schema: [
      "需要更新的应用版本；不会降低版本字段或写入。",
      "A newer application version is required; the schema will not be lowered or written.",
    ],
    database_corrupt: [
      "当前数据库未通过完整性检查。",
      "The current database failed its integrity check.",
    ],
    material_corrupt: [
      "材料文件缺失或内容校验不一致。",
      "A material file is missing or its content verification failed.",
    ],
    manifest_corrupt: [
      "备份清单损坏，不能证明文件属于同一状态。",
      "The backup manifest is corrupt; a consistent file set cannot be proven.",
    ],
    project_identity_mismatch: [
      "项目身份不匹配，不能替换当前项目。",
      "Project identities differ; the current project cannot be replaced.",
    ],
    privacy_mismatch: [
      "备份与当前隐私事实不一致，不能恢复较旧权限或已遗忘内容。",
      "Backup and current privacy facts differ; older permissions and forgotten content cannot be restored.",
    ],
    agent_recovery_mismatch: [
      "备份与当前执行、撤销或消费记录不一致，不能回退这些事实。",
      "Execution, revocation or usage records differ; these facts cannot be rolled back.",
    ],
    backup_invalid: [
      "备份未通过核验，请先检查损坏分类。",
      "The backup could not be verified; inspect its diagnostic categories first.",
    ],
    schema_newer_than_runtime: [
      "需要更新的应用版本；不会降低版本字段或写入。",
      "A newer application version is required; the schema will not be lowered or written.",
    ],
    privacy_schema_unverifiable: [
      "当前版本不能核实隐私记录结构，禁止释放正文。",
      "This application cannot verify the privacy record schema; content release is blocked.",
    ],
    privacy_state_unverifiable: [
      "无法证明最新遗忘状态；只允许最小元数据救援，不释放正文。",
      "Latest forgetting state cannot be proven; only minimal metadata rescue is allowed, without releasing content.",
    ],
    project_identity_unverifiable: [
      "无法核实项目身份，不能作为正式项目恢复。",
      "Project identity cannot be verified; it cannot be restored as a formal project.",
    ],
    kernel_state_unverifiable: [
      "研究状态结构未通过核验。",
      "Research state structure could not be verified.",
    ],
    database_integrity_unverifiable: [
      "当前数据库完整性无法核实。",
      "Current database integrity cannot be verified.",
    ],
    material_closure_unverifiable: [
      "材料清单与文件内容无法完整核对。",
      "The material inventory and file content cannot be fully reconciled.",
    ],
    brief_binding_unavailable: [
      "项目简报与数据库的绑定无法核对。",
      "The Brief-to-database binding cannot be checked.",
    ],
    backup_bundle_unverifiable: [
      "备份清单或受管文件未通过核验。",
      "The backup manifest or managed files could not be verified.",
    ],
    execution_history_mismatch: [
      "备份与较新的执行、撤销或消费记录不一致，禁止回退这些事实。",
      "The backup conflicts with newer execution, revocation or usage records; these facts cannot be rolled back.",
    ],
    privacy_history_mismatch: [
      "备份与较新的遗忘或隐私记录不一致，禁止恢复较旧权限或正文。",
      "The backup conflicts with newer forgetting or privacy records; older permissions and content cannot be restored.",
    ],
    restore_target_unverifiable: [
      "当前恢复目标无法证明安全，仅可核对受限救援结果。",
      "The restore target cannot be proven safe; inspect a restricted rescue result instead.",
    ],
    kernel_schema_unavailable: [
      "缺少当前研究状态结构，请核对所需迁移版本。",
      "The current research state schema is unavailable; check the required migration version.",
    ],
  };
  return explanations[reason]?.[en ? 1 : 0] ?? reason;
}
export function RecoveryIssues({
  issues,
  en,
}: {
  issues: RecoveryIssue[];
  en: boolean;
}) {
  const kinds: Record<string, [string, string]> = {
    database: ["当前数据库", "Current database"],
    current_database: ["当前数据库", "Current database"],
    material: ["材料文件", "Material files"],
    materials: ["材料文件", "Material files"],
    manifest: ["备份清单", "Backup manifest"],
    backup_manifest: ["备份清单", "Backup manifest"],
    identity: ["项目身份", "Project identity"],
    project_identity: ["项目身份", "Project identity"],
    privacy: ["隐私事实", "Privacy facts"],
    schema: ["版本兼容", "Version compatibility"],
    execution: ["运行、授权与消费", "Execution, grants and usage"],
    execution_history: ["运行、授权与消费", "Execution, grants and usage"],
    privacy_unknown: ["隐私事实未知", "Privacy facts unknown"],
    privacy_history: ["隐私历史不一致", "Privacy history mismatch"],
    future_schema: ["需要更新版本", "Newer application required"],
  };
  return (
    <ul>
      {issues.map((issue, index) => (
        <li key={index}>
          <strong>{kinds[issue.kind]?.[en ? 1 : 0] ?? issue.kind}</strong> ·{" "}
          {recoveryExplanation(issue.reason, en)}
        </li>
      ))}
    </ul>
  );
}

export function DesktopRecovery({
  en,
  path,
  busy,
  run,
  onReopen,
}: {
  en: boolean;
  path: string;
  busy: boolean;
  run: (action: () => Promise<void>) => Promise<void>;
  onReopen: () => void;
}) {
  const [status, setStatus] = useState<ManagedRecoveryProjection>();
  const [preview, setPreview] = useState<ManagedRestoreProjection>();
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [restored, setRestored] = useState(false);
  const [diagnostics, setDiagnostics] = useState<RecoveryDiagnostics>();
  const [rescue, setRescue] = useState<MetadataRescue>();
  const [rescueConfirmed, setRescueConfirmed] = useState(false);
  useEffect(() => {
    setStatus(undefined);
    setPreview(undefined);
    setDiagnostics(undefined);
    setRescue(undefined);
    setRescueConfirmed(false);
    setRestored(false);
    setError("");
    setMessage("");
  }, [path]);
  async function invoke(action: string, extra: Record<string, unknown> = {}) {
    const bridge = desktop();
    if (!bridge) throw Error("desktop_unavailable");
    const session = await bridge.methods.kernelStatus();
    if (!session.ok) throw Error("session_changed");
    const generation = (session.value as { sessionGeneration: number })
      .sessionGeneration;
    const reply = await bridge.methods.maintenance({
      projectPath: path,
      action,
      sessionGeneration: generation,
      ...extra,
    });
    if (!reply.ok)
      throw new RecoveryFailure(
        reply.error?.code ?? "operation_failed",
        reply.error?.reasons ?? [],
      );
    return reply.value;
  }
  async function refresh() {
    setStatus((await invoke("backup_status")) as ManagedRecoveryProjection);
  }
  function act(operation: () => Promise<void>) {
    void run(async () => {
      setMessage("");
      setError("");
      try {
        await operation();
      } catch (failure) {
        const code =
          failure instanceof Error ? failure.message : "operation_failed";
        const explanation =
          failure instanceof RecoveryFailure
            ? failure.reasons
                .map((reason) => recoveryExplanation(reason, en))
                .join(" ")
            : "";
        setError(
          (code === "confirmation_declined"
            ? en
              ? "Restore cancelled. Your project is kept."
              : "已取消恢复，项目保持原状。"
            : [
                  "confirmation_binding_mismatch",
                  "confirmation_expired",
                  "stale_revision",
                  "confirmation_replayed",
                ].includes(code)
              ? en
                ? "This preview is no longer valid. Check the backup again before restoring."
                : "此预览已失效，请重新核对备份后再恢复。"
              : en
                ? "The operation could not finish. Check the recovery status before reopening; your backup files are kept."
                : "操作未能完成。请检查恢复状态后再打开项目，备份文件仍保留。") +
            (explanation ? ` ${explanation}` : ""),
        );
        setPreview(undefined);
      }
    });
  }
  return (
    <details className="desktop-recovery">
      <summary>{en ? "Backups and recovery" : "备份与恢复"}</summary>
      <p>
        {en
          ? "Back up saved work in this folder. Restoring replaces the current saved project and first creates a verified copy of it. No network connection is used."
          : "在此文件夹备份已保存的工作。恢复会替换当前已保存的项目，执行前会先创建并验证当前状态的副本。此过程不联网。"}
      </p>
      <p>
        {en
          ? "Active tasks must stop dispatching and reach a verifiable boundary before backup. Uncertain in-flight calls remain unknown. After restore, tasks stay paused or uncertain; reopening does not start network requests. Newer forgetting, revocation and usage facts must remain protected."
          : "活动任务备份前需停止新派发并到达可核对边界；无法确认的在途调用保留未知状态。恢复后任务保持暂停或未知，重开不自动联网。较新的遗忘、撤销和消费事实必须保留。"}
      </p>
      <div className="action-row">
        <Button
          disabled={busy || !path}
          onClick={() => {
            act(async () => {
              setPreview(undefined);
              await invoke("backup");
              await refresh();
              setMessage(
                en ? "Backup created and verified." : "备份已创建并验证。",
              );
            });
          }}
        >
          {en ? "Create backup" : "创建备份"}
        </Button>
        <Button
          disabled={busy || !path}
          onClick={() => {
            act(refresh);
          }}
        >
          {en ? "Check saved backups" : "检查已有备份"}
        </Button>
        <Button
          disabled={busy || !path}
          onClick={() => {
            act(async () => {
              const result = (await invoke(
                "diagnose_project",
              )) as RecoveryDiagnostics;
              if (
                !Array.isArray(result.issues) ||
                typeof result.healthy !== "boolean"
              )
                throw Error("invalid_diagnostics");
              setDiagnostics(result);
              setRescue(undefined);
              setRescueConfirmed(false);
            });
          }}
        >
          {en ? "Diagnose project and recovery" : "诊断项目与恢复条件"}
        </Button>
        <Button
          disabled={busy || !status?.backups.length}
          onClick={() => {
            act(async () => {
              const bridge = desktop();
              if (!bridge) throw Error("desktop_required");
              const session = await bridge.methods.kernelStatus();
              if (!session.ok) throw Error("session_changed");
              const reply = await bridge.methods.showBackupDirectory({
                projectPath: path,
                sessionGeneration: (
                  session.value as { sessionGeneration: number }
                ).sessionGeneration,
              });
              if (!reply.ok) throw Error(reply.error?.code);
            });
          }}
        >
          {en ? "Open backup folder" : "打开备份文件夹"}
        </Button>
      </div>
      {status?.interruptedRestore ? (
        <div role="status">
          <p>
            {en
              ? "A previous restore stopped while replacing files. Recover the preserved project before reopening it."
              : "上次恢复在替换文件时中断。请先恢复保留的项目状态，再重新打开。"}
          </p>
          <Button
            disabled={busy}
            onClick={() => {
              act(async () => {
                await invoke("backup_recover");
                await refresh();
                setRestored(true);
                setMessage(
                  en
                    ? "The preserved project has been recovered. You can reopen it."
                    : "已恢复保留的项目状态，可以重新打开。",
                );
              });
            }}
          >
            {en ? "Recover interrupted restore" : "处理上次中断的恢复"}
          </Button>
        </div>
      ) : null}
      {status?.backups.length === 0 ? (
        <p>
          {en
            ? "No managed backups have been saved in this folder yet."
            : "此文件夹尚无托管备份。"}
        </p>
      ) : null}
      {status?.backups.length ? (
        <ul className="backup-list">
          {status.backups.map((backup) => (
            <li key={backup.backupId}>
              <p>
                <time>
                  {backup.createdAt
                    ? new Date(backup.createdAt).toLocaleString(
                        en ? "en" : "zh-CN",
                      )
                    : backup.backupId}
                </time>{" "}
                ·{" "}
                {backup.valid
                  ? en
                    ? "Verified"
                    : "已验证"
                  : en
                    ? "Verification failed"
                    : "验证未通过"}{" "}
                ·{" "}
                {backup.kind === "manual"
                  ? en
                    ? "Manual backup"
                    : "手动备份"
                  : backup.kind === "pre_restore"
                    ? en
                      ? "Before restore"
                      : "恢复前备份"
                    : en
                      ? "Before upgrade"
                      : "升级前备份"}
              </p>
              <Button
                disabled={busy || !backup.valid || status.interruptedRestore}
                onClick={() => {
                  act(async () => {
                    setPreview(
                      (await invoke("backup_restore_preview", {
                        backupId: backup.backupId,
                      })) as ManagedRestoreProjection,
                    );
                    setRestored(false);
                  });
                }}
              >
                {en ? "Preview restore" : "预览恢复"}
              </Button>
              <Button
                disabled={busy}
                onClick={() => {
                  act(async () => {
                    const result = (await invoke("diagnose_project", {
                      backupId: backup.backupId,
                    })) as RecoveryDiagnostics;
                    if (
                      !Array.isArray(result.issues) ||
                      typeof result.healthy !== "boolean"
                    )
                      throw Error("invalid_diagnostics");
                    setDiagnostics(result);
                    setRescue(undefined);
                    setRescueConfirmed(false);
                  });
                }}
              >
                {en ? "Diagnose this backup" : "诊断此备份"}
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      {preview ? (
        <section aria-label={en ? "Restore preview" : "恢复预览"}>
          <h3>
            {en
              ? "Replace saved project with this backup?"
              : "用此备份替换已保存的项目？"}
          </h3>
          <p>
            {new Date(preview.createdAt).toLocaleString(en ? "en" : "zh-CN")} ·{" "}
            {Math.ceil(preview.databaseSizeBytes / 1024)} KB
          </p>
          <p>
            {en
              ? "Work saved after this backup will be kept in a separate pre-restore backup. You will confirm the replacement in an application dialog."
              : "此备份之后保存的工作会保存在单独的恢复前备份中。接下来会在应用确认窗口中核对是否替换。"}
          </p>
          <Button
            disabled={busy}
            variant="primary"
            onClick={() => {
              act(async () => {
                await invoke("backup_restore", {
                  backupId: preview.backupId,
                  confirmationNonce: preview.confirmationNonce,
                  expectedStateBinding: preview.stateBinding,
                });
                setPreview(undefined);
                setRestored(true);
                await refresh();
                setMessage(
                  en
                    ? "Backup restored and verified. Reopen, inspect paused or uncertain tasks, and then decide whether to continue."
                    : "备份已恢复并验证。重新打开后先核对暂停或未知的任务，再决定是否继续。",
                );
              });
            }}
          >
            {en ? "Restore this backup" : "恢复此备份"}
          </Button>
          <Button
            disabled={busy}
            onClick={() => {
              setPreview(undefined);
            }}
          >
            {en ? "Cancel restore" : "取消恢复"}
          </Button>
          <details>
            <summary>{en ? "Backup identity" : "备份身份"}</summary>
            <p>{preview.backupId}</p>
            <p>
              {en ? "Project" : "项目"}: {preview.projectId} · Schema{" "}
              {preview.databaseSchemaVersion}
            </p>
          </details>
        </section>
      ) : null}
      {restored ? (
        <Button disabled={busy} onClick={onReopen}>
          {en ? "Open recovered project" : "打开恢复后的项目"}
        </Button>
      ) : null}
      {diagnostics && (
        <section aria-label={en ? "Recovery diagnostics" : "恢复诊断"}>
          <h3>
            {diagnostics.healthy
              ? en
                ? "Current recovery checks passed"
                : "当前恢复检查通过"
              : en
                ? "Recovery needs attention"
                : "恢复条件需要处理"}
          </h3>
          <RecoveryIssues issues={diagnostics.issues} en={en} />
          <p>
            {en
              ? "Diagnostics do not modify research content. When current privacy facts cannot be proven, rescue may only expose minimal metadata and structure."
              : "诊断不修改研究正文。无法证明当前隐私事实时，救援只能提供最小元数据与结构。"}
          </p>
          <label>
            <input
              type="checkbox"
              disabled={busy}
              checked={rescueConfirmed}
              onChange={(event) => {
                setRescueConfirmed(event.target.checked);
              }}
            />
            {en
              ? "Create a metadata-only rescue in a separate managed folder. Keep the project and backups; the result is not a complete formal project."
              : "在独立受管目录生成仅含元数据的救援结果，保全原项目与备份；结果不是完整正式项目。"}
          </label>
          <Button
            disabled={busy || !rescueConfirmed}
            onClick={() => {
              act(async () => {
                const result = (await invoke("rescue_metadata", {
                  confirmed: true,
                })) as MetadataRescue;
                if (
                  typeof result.rescueId !== "string" ||
                  typeof result.outputDirectory !== "string" ||
                  (result as unknown as { metadataOnly: unknown })
                    .metadataOnly !== true ||
                  (result as unknown as { formalProject: unknown })
                    .formalProject !== false ||
                  !Array.isArray(result.issues)
                )
                  throw Error("invalid_rescue");
                setRescue(result);
                setRescueConfirmed(false);
              });
            }}
          >
            {en ? "Create restricted metadata rescue" : "生成受限元数据救援"}
          </Button>
        </section>
      )}
      {rescue && (
        <section aria-label={en ? "Restricted rescue result" : "受限救援结果"}>
          <h3>
            {en
              ? "Metadata rescued; this is not a complete project"
              : "元数据救援已完成，结果不是完整项目"}
          </h3>
          <p>
            {en
              ? "No research body is released or resumed through this result. Original project and backup files are preserved. Open this directory to inspect the rescue manifest separately."
              : "此结果不释放研究正文，也不会恢复执行。原项目和备份保留；可到下列独立目录核对救援清单。"}
          </p>
          <p>
            {en ? "Rescue ID" : "救援标识"}: {rescue.rescueId}
          </p>
          <p>
            {en ? "Output folder" : "输出目录"}:{" "}
            <code>{rescue.outputDirectory}</code>
          </p>
          <p>
            {en ? "Manifest" : "救援清单"}: <code>{rescue.manifestPath}</code>
          </p>
          <RecoveryIssues issues={rescue.issues} en={en} />
        </section>
      )}
      {message ? <p role="status">{message}</p> : null}
      {error ? <p role="alert">{error}</p> : null}
    </details>
  );
}
