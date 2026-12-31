import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  protocol,
  Menu,
  powerMonitor,
  shell,
  session,
} from "electron";
import { readFile, realpath, lstat, mkdir, chmod, open } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { join, resolve, extname, dirname, basename, relative } from "node:path";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  KernelApplicationApi,
  TrustedKernelCommands,
  createManagedAgentTransport,
  safeApplicationError,
  ProviderConfigurationService,
  createFileProviderConfigStore,
  createKernelOpenAICompatibleProvider,
  configureWindowsAnalysisRuntime,
  configureWindowsHostRuntime,
} from "@sestina/application";
import { KERNEL_COMMANDS, DESKTOP_METHODS } from "@sestina/application-ports";
import type { SaveOpenAICompatibleProviderInput } from "@sestina/application";
import { createDesktopSecrets } from "./secure-storage.js";
import { requestCredential } from "./credential-prompt.js";
import { DesktopUpdater } from "./updater.js";
import { type InstalledUpdateIdentity } from "./update-policy.js";
import {
  preserveInstalledProgram,
  verifyPreservedProgram,
} from "./runtime-copy.js";
import {
  DesktopPreferenceStore,
  parseDesktopPreferences,
} from "./preferences.js";
import { LegacySettingsMigration } from "./legacy-settings.js";
import { withSessionSecrets } from "./session-secrets.js";
import { showTrustedPreview, showTrustedCredential } from "./trusted-preview.js";
import { DesktopHostExecutionSettings, hostExecutionConfirmationText } from "./host-execution-settings.js";
import { packagedHostPaths } from "./packaged-host-paths.js";
import { exportWriteFailure, saveWithConflictPrompt } from "./export-errors.js";
import { saveFrozenBytes, saveFrozenManuscriptArchive } from "./manuscript-export.js";
import { RevisionArchiveFiles } from "./revision-archive.js";
import { createRevisionDocuments } from "./revision-documents.js";
import { readSelectedManuscriptSnapshot } from "./manuscript-import.js";
import { saveFrozenFigureAsset } from "./figure-export.js";
import { createManuscriptDocx, MANUSCRIPT_DOCX_GENERATOR_VERSION, manuscriptWordThreadFilename, type ManuscriptExportProjection, type ManuscriptHandoffFile, type ManuscriptHandoffPreview } from "@sestina/core";
import { augmentManuscriptHandoff, documentByteHash, FrozenManuscriptExports, manuscriptFileNames, manuscriptLayoutVersion, type ManuscriptFileFormat } from "./manuscript-documents.js";
import { createElectronManuscriptPrintHost, printFrozenManuscriptPdf } from "./manuscript-pdf.js";
import { renderManuscriptPrintHtml } from "./manuscript-print-html.js";
import { startResearchRoom, startupErrorCode, type ResearchRoomStartup } from "./startup.js";

// Native dependency resources are copied byte-for-byte outside ASAR. The
// research renderer cannot configure this installed module search location.
if (app.isPackaged)
  module.paths.unshift(join(process.resourcesPath, "native", "node_modules"));
if (process.platform === "win32")
  configureWindowsAnalysisRuntime(app.isPackaged
    ? join(process.resourcesPath, "native", "windows-execution")
    : join(__dirname, "windows-execution"));
if (process.platform === "win32")
  configureWindowsHostRuntime(app.isPackaged
    ? join(process.resourcesPath, "native", "windows-execution")
    : join(__dirname, "windows-execution"));

protocol.registerSchemesAsPrivileged([
  {
    scheme: "sestina",
    privileges: { standard: true, secure: true, supportFetchAPI: true },
  },
]);
app.commandLine.appendSwitch("disable-background-networking");
app.commandLine.appendSwitch("disable-component-update");
app.commandLine.appendSwitch("disable-domain-reliability");
// Chromium displays only local, allowlisted application content. Avoid
// Windows WPAD discovery and its DNS reachability probes in this offline
// browser. Provider requests are handled by the separate Node transport.
if (process.platform === "win32") {
  app.commandLine.appendSwitch("no-proxy-server");
  app.commandLine.appendSwitch("host-resolver-rules", "MAP * ~NOTFOUND");
}
// Keep the established Chromium/secure-storage service name across distribution
// renaming. Product/window/installer identity comes from the installed manifest.
const installedIdentity = app.isPackaged
  ? (JSON.parse(
      readFileSync(join(__dirname, "identity.json"), "utf8"),
    ) as Record<string, unknown>)
  : undefined;
const manualWindows = installedIdentity?.installationScope === "windows_manual";
const isolatedPreview = manualWindows || installedIdentity?.installationScope === "isolated_preview";
app.setName(isolatedPreview ? "Sestina Local Preview" : "Sestina Candidate");
if (process.platform === "win32") app.setAppUserModelId(isolatedPreview ? "org.sestina.desktop.localpreview" : "org.sestina.desktop");
// Installation and projects remain separate. Chromium's supported user-data-dir
// switch also permits isolated local installation acceptance without test authority.
const override = app.commandLine.getSwitchValue("user-data-dir");
if (override) app.setPath("userData", resolve(override));
const primary = app.requestSingleInstanceLock();
if (!primary) app.quit();
else void startResearchRoom(start);

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("invalid_payload");
  return value as Record<string, unknown>;
}
async function start(startup: ResearchRoomStartup) {
  // Disable the session dictionary service before any web contents are created.
  // webPreferences.spellcheck alone does not prevent its background download.
  for (const localSession of [
    session.defaultSession,
    session.fromPartition("sestina-candidate"),
  ]) {
    localSession.setSpellCheckerEnabled(false);
    localSession.setSpellCheckerLanguages([]);
  }
  const data = app.getPath("userData");
  await mkdir(data, { recursive: true });
  const preferences = new DesktopPreferenceStore(data);
  let language =
    (await preferences.read().catch(() => undefined))?.language ?? "zh-CN";
  startup.language = language;
  const secretSession = withSessionSecrets(
    createDesktopSecrets(join(data, "credentials")),
  );
  const secrets = secretSession.backend;
  const migration = new LegacySettingsMigration(
    data,
    secretSession.persistent,
    preferences,
  );
  const providers = ["provider", "second-opinion-provider"].map(
    (name, index) =>
      new ProviderConfigurationService(
        createFileProviderConfigStore({ filePath: join(data, name + ".json") }),
        secrets,
        {
          secretRef: index
            ? "sestina.second-opinion.api-key"
            : "sestina.provider.api-key",
        },
      ),
  );
  const getProvider = (index: number) => {
    const provider = providers[index];
    if (!provider) throw new Error("invalid_provider");
    return provider;
  };
  const loadProvider = async (index: number) => {
    const snapshot = await getProvider(index).loadRuntimeSnapshot();
    return snapshot
      ? createKernelOpenAICompatibleProvider(snapshot)
      : undefined;
  };
  // This provider owns only explicitly entered Host session keys. It never reads
  // the persistent Provider account configuration or an external Host HOME.
  const hostExecutionSettings: DesktopHostExecutionSettings = new DesktopHostExecutionSettings({
    session: () => ({ ...api.status(), navigation }),
    target: input => api.hostExecutionTarget(input),
    beforeChange: () => api.quiesce(),
    credential: async signal => {
      const cancellation = new AbortController();
      const abort = () => { cancellation.abort(); };
      signal.addEventListener("abort", abort, { once: true });
      if (signal.aborted) cancellation.abort();
      credentialRequests.add(cancellation);
      try { return process.platform === "win32"
        ? await showTrustedCredential(window, language, await preferences.confirmationTheme(), cancellation.signal)
        : await requestCredential(language, cancellation.signal); }
      finally { credentialRequests.delete(cancellation); signal.removeEventListener("abort", abort); }
    },
    confirm: async (detail, signal) => {
      if (signal.aborted || window.isDestroyed()) throw Error("session_changed");
      const en = language === "en";
      return showTrustedPreview(window, {
        action: "host_execution_settings", projectId: api.status().projectId ?? "",
        snapshot: structuredClone(detail), bindingHash: createHash("sha256").update(JSON.stringify(detail)).digest("hex"),
      }, language, await preferences.confirmationTheme(), {
        copy: { ...hostExecutionConfirmationText(detail, en),
          buttons: [en ? "Cancel" : "取消", detail.action === "clear" ? en ? "Clear session configuration" : "清除会话配置" : en ? "Use for this project session" : "仅本次项目会话使用"] },
        signal,
      });
    },
  });
  const api: KernelApplicationApi = new KernelApplicationApi({
    hostExecutionConfiguration: hostExecutionSettings,
    bundledHostPaths: app.isPackaged
      ? packagedHostPaths(process.resourcesPath, process.platform, process.arch)
      : undefined,
    agentTransport: createManagedAgentTransport(getProvider(0)),
    exclusiveLease: true,
    provider: () => loadProvider(0),
    secondOpinionProvider: () => loadProvider(1),
  });
  const window = new BrowserWindow({
    title:
      manualWindows || installedIdentity?.channel === "stable"
        ? "Sestina"
        : "Sestina — Internal candidate",
    icon: join(__dirname, "client/sestina-logo.png"),
    width: 1280,
    height: 900,
    minWidth: 900,
    minHeight: 620,
    show: false,
    backgroundColor: "#f6f5f0",
    webPreferences: {
      preload: join(__dirname, "preload.cjs"),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
      devTools: false,
      partition: "sestina-candidate",
    },
  });
  Menu.setApplicationMenu(null);
  const trusted = new TrustedKernelCommands(api, async detail => showTrustedPreview(window, detail, language, await preferences.confirmationTheme()));
  let navigation = 0,
    allowClose = false;
  let activeProjectPath: string | undefined;
  const credentialRequests = new Set<AbortController>();
  const documentExports = new FrozenManuscriptExports<{
    projectId: string; sessionGeneration: number; projectionHash: string; previewHash: string;
    handoffHash: string; input: { manuscriptId: unknown; draftId: unknown; artifactId: unknown; revisionId: unknown; attachments: unknown; revisionDelivery?: unknown; tracked?: unknown };
    files: ManuscriptHandoffFile[]; formats: ManuscriptFileFormat[];
  }>();
  const revisionArchives = new RevisionArchiveFiles(api);
  function closeResources() {
    revisionArchives.clear();
    documentExports.clear();
    hostExecutionSettings.clear();
    secretSession.clear();
    for (const request of credentialRequests) request.abort();
    credentialRequests.clear();
    trusted.revoke();
    api.close();
  }
  const grants = new Set<string>();
  const installed = await readFile(join(__dirname, "identity.json"), "utf8")
    .then((value) => record(JSON.parse(value)))
    .catch(() => undefined);
  const current: InstalledUpdateIdentity = {
    version: app.getVersion(),
    channel: installed?.channel === "stable" ? "stable" : "internal_candidate",
    sequence: Number(installed?.sequence ?? 0),
    platform: process.platform,
    arch: process.arch,
    schema: 25,
    sourceCommit:
      typeof installed?.sourceCommit === "string"
        ? installed.sourceCommit
        : "0".repeat(40),
    migrationSourceSha256:
      typeof installed?.migrationSourceSha256 === "string"
        ? installed.migrationSourceSha256
        : "0".repeat(64),
  };
  const runtimeRoot =
    process.platform === "darwin"
      ? resolve(process.execPath, "../../..")
      : dirname(process.execPath);
  const rollbackRoot = join(data, "updates", "rollback");
  const launch = (path: string, args: string[] = []) =>
    new Promise<void>((resolveLaunch, reject) => {
      const child = spawn(path, args, {
        detached: true,
        stdio: "ignore",
        windowsHide: true,
      });
      child.once("error", reject);
      child.once("spawn", () => {
        child.unref();
        resolveLaunch();
      });
    });
  const updater = new DesktopUpdater({
    directory: join(data, "updates"),
    current,
    roots:
      installed?.profile === "release" && current.channel === "stable"
        ? (record(installed.update).roots as Record<string, string>)
        : {},
    source:
      installed?.profile === "release" && current.channel === "stable"
        ? String(record(installed.update).source)
        : undefined,
    // An authorized source is a build-time setting. No renderer, environment,
    // project file or test flag can install a signing root or an update URL.
    beforeInstall: async () => {
      if (api.maintaining || credentialRequests.size)
        throw Error("update_project_busy");
      const projectPath = activeProjectPath;
      closeResources();
      activeProjectPath = undefined;
      window.webContents.send("sestina:session-closed");
      if (!projectPath) return {};
      const backup = (await api.maintenance({
        action: "pre_upgrade_backup",
        projectPath,
        sessionGeneration: api.status().sessionGeneration,
      })) as { backupId: string };
      return { backupId: backup.backupId, projectPath };
    },
    preserveProgram: async () => {
      if (!app.isPackaged || !installed)
        throw Error("update_installation_required");
      return preserveInstalledProgram(
        runtimeRoot,
        rollbackRoot,
        current.sourceCommit,
      );
    },
    launchInstaller: async (path) => {
      if (process.platform === "win32") await launch(path);
      else if (process.platform === "linux") {
        await chmod(path, 0o700);
        await launch(path, [`--user-data-dir=${data}`]);
      } else {
        const failure = await shell.openPath(path);
        if (failure) throw Error("update_installer_failed");
      }
      await api.quiesce();
      allowClose = true;
      closeResources();
      api.dispose();
      app.quit();
    },
    restoreProgram: async (id) => {
      const preserved = await verifyPreservedProgram(rollbackRoot, id);
      const executable = join(
        preserved,
        relative(runtimeRoot, process.execPath),
      );
      if (basename(executable) !== basename(process.execPath))
        throw Error("update_rollback_invalid");
      app.relaunch({ execPath: executable, args: [`--user-data-dir=${data}`] });
      await api.quiesce();
      allowClose = true;
      closeResources();
      app.quit();
    },
  });
  await updater.initialize();
  let fileConfirmationPending = false;
  async function confirmFileChange(projectPath: string, repair = false) {
    if (fileConfirmationPending) throw new Error("confirmation_in_progress");
    const epoch = navigation,
      generation = api.status().sessionGeneration;
    const expires = Date.now() + 60000;
    fileConfirmationPending = true;
    try {
      const en = language === "en";
      const result = await dialog.showMessageBox(window, {
        type: "warning",
        title: "Sestina",
        message: repair
          ? en
            ? "Restore the missing Brief from verified project data?"
            : "从已验证的项目数据恢复缺失的 Brief？"
          : en
            ? "Apply the checked recovery or migration?"
            : "应用已核对的恢复或迁移？",
        detail:
          (en ? "Project folder: " : "项目文件夹：") +
          projectPath +
          "\n\n" +
          (en
            ? "The project service will verify the source again before changing files. If it has changed, this action will stop."
            : "项目服务会在修改文件前再次核对来源。来源已变化时，操作会停止。"),
        buttons: [
          en ? "Cancel" : "取消",
          repair
            ? en
              ? "Restore Brief"
              : "恢复 Brief"
            : en
              ? "Apply checked change"
              : "应用已核对的修改",
        ],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      });
      if (result.response !== 1) throw new Error("confirmation_declined");
      if (
        window.isDestroyed() ||
        navigation !== epoch ||
        api.status().sessionGeneration !== generation ||
        Date.now() >= expires
      )
        throw new Error("confirmation_expired");
    } finally {
      fileConfirmationPending = false;
    }
  }
  async function selectedPath(input: Record<string, unknown>) {
    const generation = api.status().sessionGeneration;
    const document = navigation;
    if (
      typeof input.projectPath !== "string" ||
      input.projectPath.length > 4096
    )
      throw new Error("invalid_payload");
    const path = await realpath(input.projectPath);
    if (
      generation !== api.status().sessionGeneration ||
      document !== navigation
    )
      throw new Error("session_changed");
    if (!grants.has(path) || !(await lstat(path)).isDirectory())
      throw new Error("directory_selection_required");
    return path;
  }
  function validate(event: Electron.IpcMainInvokeEvent, input: unknown, channel: string) {
    if (
      window.isDestroyed() ||
      event.sender !== window.webContents ||
      event.senderFrame !== window.webContents.mainFrame ||
      !event.senderFrame.url.startsWith("sestina://app/")
    )
      throw new Error("invalid_sender");
    const limit = channel === "sestina:command:manuscript_external_save" ? 8 * 1024 * 1024 : 1048576;
    if (Buffer.byteLength(JSON.stringify(input ?? null)) > limit)
      throw new Error("request_too_large");
  }
  const handle = (
    channel: string,
    run: (input: Record<string, unknown>) => unknown,
  ) => {
    ipcMain.handle(channel, async (event, input) => {
      try {
        validate(event, input, channel);
        const epoch = navigation;
        const value = await run(record(input ?? {}));
        if (epoch !== navigation || window.isDestroyed())
          throw new Error("session_changed");
        return { ok: true, value };
      } catch (error) {
        return { ok: false, error: safeApplicationError(error) };
      }
    });
  };
  for (const command of KERNEL_COMMANDS)
    handle(`sestina:command:${command}`, (body) => {
      if (body.action !== command) throw new Error("invalid_payload");
      return trusted.execute(body);
    });
  const methods: Record<string, (body: Record<string, unknown>) => unknown> = {
    status: () => ({
      localOnly: true,
      telemetry: false,
      projectOpen: false,
      recoveryRequired: false,
      directoryPickerAvailable: true,
      languagePreference: language,
      sessionToken: "desktop-local-projection",
    }),
    language: async (body) => {
      if (
        (body.language !== "en" && body.language !== "zh-CN") ||
        Object.keys(body).length !== 1
      )
        throw new Error("invalid_payload");
      await preferences.update({ language: body.language });
      language = body.language;
      return { language };
    },
    pickDirectory: async (body) => {
      const epoch = navigation,
        generation = api.status().sessionGeneration;
      const result = await dialog.showOpenDialog(window, {
        title: language === "en" ? "Choose a project folder" : "选择项目文件夹",
        properties: ["openDirectory", "createDirectory"],
        ...(typeof body.initialPath === "string" &&
        body.initialPath.length <= 4096
          ? { defaultPath: body.initialPath }
          : {}),
      });
      if (result.canceled || !result.filePaths[0]) return { cancelled: true };
      const path = await realpath(result.filePaths[0]);
      if (
        window.isDestroyed() ||
        epoch !== navigation ||
        generation !== api.status().sessionGeneration
      )
        throw new Error("session_changed");
      grants.add(path);
      return { path, cancelled: false };
    },
    kernelStatus: () => api.status(),
    revisionArchive: async body => {
      const epoch = navigation;
      if (body.operation === "saveReturn") {
        const { projectId, sessionGeneration } = api.status();
        if (!projectId || projectId !== body.projectId || sessionGeneration !== body.sessionGeneration) throw Error("session_changed");
        const input = { manuscriptId: body.manuscriptId, historyId: body.historyId, returnId: body.returnId };
        const read = async () => {
          if (window.isDestroyed() || navigation !== epoch) throw Error("session_changed");
          return await api.revisionArchive("saveReturn", input, projectId, sessionGeneration) as { name: string; digest: string; bytes: Uint8Array };
        };
        const original = await read();
        const selected = await dialog.showSaveDialog(window, { title: language === "en" ? "Save original return" : "保存回件原文副本",
          defaultPath: basename(original.name), filters: [{ name: "Word", extensions: ["docx"] }], properties: ["showOverwriteConfirmation"] });
        if (selected.canceled || !selected.filePath) return { cancelled: true };
        const directory = await realpath(dirname(selected.filePath));
        const relation = activeProjectPath ? relative(await realpath(join(activeProjectPath, ".sestina")), directory) : "";
        if (!relation || relation.split(/[\\/]/)[0] !== ".." && !relation.includes(":")) throw Error("permission_denied");
        const target = join(directory, basename(selected.filePath));
        if (dirname(target) !== directory || !/\.docx$/iu.test(target)) throw Error("invalid_payload");
        await saveFrozenBytes(target, original.bytes, async () => {
          if ((await read()).digest !== original.digest) throw Error("source_changed");
        }, bytes => {
          if (documentByteHash(bytes) !== original.digest) throw Error("source_changed");
          return { digest: original.digest };
        }).catch(exportWriteFailure);
        return { cancelled: false, verified: true };
      }
      return revisionArchives.handle(body, async () => {
        const result = await dialog.showOpenDialog(window, {
          title: body.operation === "return" ? (language === "en" ? "Select the returned Word manuscript" : "选择协作者发回的 Word 稿件") :
            language === "en" ? "Select a local revision package" : "选择本地返修包",
          properties: ["openFile"], filters: body.operation === "return" ? [{ name: "Word", extensions: ["docx"] }] : [{ name: "ZIP", extensions: ["zip"] }],
        });
        return result.canceled ? undefined : result.filePaths[0];
      }, () => !window.isDestroyed() && epoch === navigation);
    },
    importManuscriptExternal: async (body) => {
      const before = api.status(), epoch = navigation;
      if (!before.projectId || body.projectId !== before.projectId || body.sessionGeneration !== before.sessionGeneration || before.readOnly) throw Error("session_changed");
      const picked = await dialog.showOpenDialog(window, {
        title: language === "en" ? "Import external manuscript edits" : "导入外部稿件修改",
        properties: ["openFile"], filters: [{ name: "Markdown / DOCX", extensions: ["md", "markdown", "docx"] }],
      });
      if (picked.canceled || !picked.filePaths[0]) return { cancelled: true };
      const snapshot = await readSelectedManuscriptSnapshot(picked.filePaths[0]);
      if (window.isDestroyed() || epoch !== navigation || api.status().sessionGeneration !== before.sessionGeneration) throw Error("session_changed");
      const { snapshot: candidate } = await api.intakeSelectedManuscriptExternal({ manuscriptId: body.manuscriptId, baselineDraftId: body.baselineDraftId,
        baselineReceiptId: body.baselineReceiptId, requestId: body.requestId, name: snapshot.name, format: snapshot.format }, snapshot.bytes, before.sessionGeneration);
      return { cancelled: false, candidate };
    },
    pickMaterial: async (body) => {
      const before = api.status();
      if (!before.projectId || body.projectId !== before.projectId || body.sessionGeneration !== before.sessionGeneration) throw Error("session_changed");
      const picked = await dialog.showOpenDialog(window, { title: language === "en" ? "Add research material" : "添加研究材料", properties: ["openFile"], filters: [{ name: language === "en" ? "Research materials" : "研究材料", extensions: ["txt", "md", "markdown", "pdf", "docx", "csv", "jsonl", "json", "bib", "ris", "ipynb"] }] });
      if (picked.canceled || !picked.filePaths[0]) return { cancelled: true };
      if (api.status().sessionGeneration !== before.sessionGeneration) throw Error("session_changed");
      const selected = picked.filePaths[0], stat = await lstat(selected);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 33554432) throw Error("file_too_large");
      const handle=await open(selected,"r");
      const bounded=Buffer.alloc(stat.size+1);
      let size=0;
      try {while(size<bounded.length){const next=await handle.read(bounded,size,bounded.length-size,size);if(!next.bytesRead)break;size+=next.bytesRead;}}
      finally{await handle.close();}
      if (size !== stat.size) throw Error("source_changed");
      const bytes=bounded.subarray(0,size);
      const after = await lstat(selected);
      if (after.size !== stat.size || after.mtimeMs !== stat.mtimeMs || after.ino !== stat.ino) throw Error("source_changed");
      return { cancelled: false, candidate: await api.intakeSelectedMaterial({ requestId: body.requestId, name: basename(selected), mode: "copy" }, bytes, before.sessionGeneration) };
    },
    exportMaterial: async body => {
      const before=api.status();
      if(!before.projectId||body.projectId!==before.projectId||body.sessionGeneration!==before.sessionGeneration)throw Error("session_changed");
      if(body.candidateId!==undefined && (body.artifactId!==undefined || body.revisionId!==undefined))throw Error("invalid_payload");
      const input=body.candidateId!==undefined ? {candidateId:body.candidateId,part:body.part} : {artifactId:body.artifactId,revisionId:body.revisionId,part:body.part};
      const prepared=api.exportSelectedMaterial(input,before.sessionGeneration);
      const selected=await dialog.showSaveDialog(window,{title:language==="en"?"Save a new material file — external copies require your care":"另存材料，请使用新文件名——外部副本需自行管理",defaultPath:prepared.name,properties:["showOverwriteConfirmation"]});
      if(selected.canceled||!selected.filePath)return {cancelled:true};
      const current=api.exportSelectedMaterial(input,before.sessionGeneration);
      if(current.digest!==prepared.digest)throw Error("source_changed");
      const directory=await realpath(dirname(selected.filePath));
      const dataRoot=activeProjectPath?await realpath(join(activeProjectPath,".sestina")):undefined;
      if(!dataRoot||directory===dataRoot||relative(dataRoot,directory).split(/[\\/]/)[0]!==".." && !relative(dataRoot,directory).includes(":"))throw Error("permission_denied");
      const target=join(directory,basename(selected.filePath));
      await saveFrozenBytes(target, current.bytes, () => {
        if (api.exportSelectedMaterial(input, before.sessionGeneration).digest !== prepared.digest) throw Error("source_changed");
      }, bytes => {
        if (!Buffer.from(bytes).equals(current.bytes)) throw Error("export_content_changed");
      }).catch(exportWriteFailure);
      return {cancelled:false,exported:true,digest:current.digest,externalCopy:true};
    },
    exportFigureAsset: async body => {
      const before = api.status();
      if (!before.projectId || body.projectId !== before.projectId || body.sessionGeneration !== before.sessionGeneration) throw Error("session_changed");
      if (!["svg", "png"].includes(String(body.format)) || typeof body.digest !== "string" || !/^[a-f0-9]{64}$/.test(body.digest)) throw Error("invalid_payload");
      const prepare = async () => {
        const value = await api.execute({ action: "figures_read", projectId: before.projectId, sessionGeneration: before.sessionGeneration,
          input: { artifactId: body.artifactId, revisionId: body.revisionId } }) as { document: { assets: { svg: { text: string; digest: string; bytes: number }; png: { data: string; digest: string; bytes: number } } } };
        const asset = body.format === "svg" ? value.document.assets.svg : value.document.assets.png;
        if (asset.digest !== body.digest) throw Error("source_changed");
        const bytes = "text" in asset ? Buffer.from(asset.text, "utf8") : Buffer.from(asset.data, "base64");
        if (bytes.byteLength !== asset.bytes || createHash("sha256").update(bytes).digest("hex") !== asset.digest) throw Error("figure_asset_changed");
        return bytes;
      };
      const bytes = await prepare();
      const selected = await dialog.showSaveDialog(window, {
        title: language === "en" ? "Save the figure under a new filename" : "另存科研图形，请选择新文件名",
        defaultPath: `科研图形.${String(body.format)}`, filters: [{ name: String(body.format).toUpperCase(), extensions: [String(body.format)] }], properties: ["showOverwriteConfirmation"],
      });
      if (selected.canceled || !selected.filePath) return { cancelled: true };
      await prepare();
      const directory = await realpath(dirname(selected.filePath)).catch(exportWriteFailure), dataRoot = activeProjectPath ? await realpath(join(activeProjectPath, ".sestina")) : undefined;
      const relation = dataRoot ? relative(dataRoot, directory) : "";
      if (!dataRoot || !relation || relation.split(/[\\/]/)[0] !== ".." && !relation.includes(":")) throw Error("permission_denied");
      const filename = basename(selected.filePath);
      if (!filename || filename === "." || filename === "..") throw Error("invalid_payload");
      const target = join(directory, filename);
      if (dirname(target) !== directory) throw Error("permission_denied");
      const result = await saveFrozenFigureAsset(target, bytes, body.digest, async () => { await prepare(); }).catch(exportWriteFailure);
      return { cancelled: false, exported: true, verified: true, externalCopy: true, ...result };
    },
    prepareManuscriptExport: async body => {
      const before = api.status();
      if (!before.projectId || before.projectId !== body.projectId || before.sessionGeneration !== body.sessionGeneration) throw Error("session_changed");
      if (typeof body.requestId !== "string" || typeof body.projectionHash !== "string" || !/^[a-f0-9]{64}$/.test(body.projectionHash) ||
        !Array.isArray(body.formats) || body.formats.length < 1 || body.formats.length > 2 ||
        body.formats.some(format => format !== "docx" && format !== "pdf") || new Set(body.formats).size !== body.formats.length) throw Error("invalid_payload");
      const formats = body.formats as ManuscriptFileFormat[];
      if (body.revisionDelivery !== undefined && (!formats.includes("docx") || !formats.includes("pdf"))) throw Error("revision_delivery_documents_required");
      if (body.tracked !== undefined && !formats.includes("docx")) throw Error("revision_delivery_documents_required");
      const pending = documentExports.begin(body.requestId);
      const checkCancellation = () => { if (pending.signal.aborted) throw Error("export_cancelled"); };
      const input = { manuscriptId: body.manuscriptId, draftId: body.draftId, artifactId: body.artifactId, revisionId: body.revisionId, attachments: body.attachments, ...(body.revisionDelivery === undefined ? {} : { revisionDelivery: body.revisionDelivery }),
        ...(body.tracked === undefined ? {} : { tracked: body.tracked }) };
      const readProjection = async () => {
        const projection = await api.execute({ action: "manuscript_export_projection", projectId: before.projectId, sessionGeneration: before.sessionGeneration,
          input: { manuscriptId: input.manuscriptId, draftId: input.draftId, artifactId: input.artifactId, revisionId: input.revisionId } }) as ManuscriptExportProjection;
        if (projection.projectionHash !== body.projectionHash) throw Error("export_content_changed");
        checkCancellation();
        return projection;
      };
      try {
        const projection = await readProjection();
        const ordinaryDocx = formats.includes("docx") ? await createManuscriptDocx(projection) : undefined;
        const generated: { format: ManuscriptFileFormat; bytes: Uint8Array }[] = [];
        if (ordinaryDocx) generated.push({ format: "docx", bytes: ordinaryDocx });
        checkCancellation();
        const handoff = api.prepareManuscriptHandoff(input, body.handoffHash, before.projectId, before.sessionGeneration, ordinaryDocx);
        if (formats.includes("pdf")) generated.push({ format: "pdf", bytes: await printFrozenManuscriptPdf(renderManuscriptPrintHtml(projection), pending.signal,
          () => createElectronManuscriptPrintHost(options => new BrowserWindow(options), session.fromPartition("sestina-manuscript-print"))) });
        await readProjection();
        const checkedHandoff = await api.execute({ action: "manuscript_handoff_preview", projectId: before.projectId, sessionGeneration: before.sessionGeneration, input }) as ManuscriptHandoffPreview;
        if (checkedHandoff.previewHash !== handoff.previewHash) throw Error("source_changed");
        const metadata = { projectionHash: projection.projectionHash, artifactId: String(body.artifactId), revisionId: String(body.revisionId),
          layoutVersion: manuscriptLayoutVersion, generatorVersion: `sestina-manuscript-documents/1.0.0;sestina-docx/${MANUSCRIPT_DOCX_GENERATOR_VERSION};docx/9.7.1;electron/${process.versions.electron}` };
        const responseFiles = await createRevisionDocuments(handoff.revisionDelivery?.responseDocument,
          html => printFrozenManuscriptPdf(html, pending.signal,
            () => createElectronManuscriptPrintHost(options => new BrowserWindow(options), session.fromPartition("sestina-manuscript-print"))));
        checkCancellation();
        const files = augmentManuscriptHandoff(handoff.files, generated, metadata, responseFiles);
        const fileList = files.map(file => ({ name: file.name, mimeType: file.mimeType ?? "application/octet-stream", bytes: file.bytes, digest: file.digest }));
        const previewHash = documentByteHash(JSON.stringify({ ...metadata, files: fileList, handoffHash: handoff.previewHash, formats }));
        const exportId = documentExports.complete(pending, { projectId: before.projectId, sessionGeneration: before.sessionGeneration,
          projectionHash: projection.projectionHash, previewHash, handoffHash: handoff.previewHash, input, files, formats });
        const pdf = files.find(file => file.name === manuscriptFileNames.pdf);
        return { exportId, requestId: body.requestId, previewHash, ...metadata, files: fileList, issues: [...handoff.issues, ...projection.warnings.map(warning => warning.message)], excluded: handoff.excluded,
          ...(pdf?.encoding === "base64" ? { pdf: { base64: pdf.base64, bytes: pdf.bytes, digest: pdf.digest } } : {}) };
      } finally { documentExports.finish(pending); }
    },
    releaseManuscriptExport: body => {
      const before = api.status();
      if (before.projectId !== body.projectId || before.sessionGeneration !== body.sessionGeneration) throw Error("session_changed");
      if (body.requestId !== undefined && typeof body.requestId !== "string" || body.exportId !== undefined && typeof body.exportId !== "string" ||
        !body.requestId && !body.exportId) throw Error("invalid_payload");
      documentExports.release({ requestId: body.requestId, exportId: body.exportId });
      return { released: true };
    },
    saveManuscriptExport: async body => {
      const before = api.status();
      if (!before.projectId || before.projectId !== body.projectId || before.sessionGeneration !== body.sessionGeneration) throw Error("session_changed");
      const documentNames = { ...manuscriptFileNames, annotated_docx: manuscriptWordThreadFilename, zip: "研究稿件交接包.zip",
        tracked_docx: "研究稿件（显示修订）.docx", clean_docx: "研究稿件（清洁稿）.docx", tracked_discussion_docx: "研究稿件（显示修订与讨论）.docx" };
      if (typeof body.exportId !== "string" || typeof body.previewHash !== "string" || typeof body.format !== "string" ||
          !Object.hasOwn(documentNames, body.format)) throw Error("invalid_payload");
      const exportId = body.exportId, frozen = documentExports.get(exportId), format = body.format as keyof typeof documentNames;
      if (frozen.projectId !== before.projectId || frozen.sessionGeneration !== before.sessionGeneration) throw Error("session_changed");
      if (frozen.previewHash !== body.previewHash) throw Error("export_content_changed");
      const exportName = documentNames[format];
      const exportExtension = format.endsWith("docx") ? "docx" : format;
      const file = format === "zip" ? undefined : frozen.files.find(value => value.name === exportName);
      if (format !== "zip" && file?.encoding !== "base64") throw Error("export_content_changed");
      const revalidate = async () => {
        if (documentExports.get(exportId) !== frozen) throw Error("export_preview_expired");
        const projection = await api.execute({ action: "manuscript_export_projection", projectId: before.projectId, sessionGeneration: before.sessionGeneration,
          input: { manuscriptId: frozen.input.manuscriptId, draftId: frozen.input.draftId, artifactId: frozen.input.artifactId, revisionId: frozen.input.revisionId } }) as ManuscriptExportProjection;
        if (projection.projectionHash !== frozen.projectionHash) throw Error("export_content_changed");
        const handoff = await api.execute({ action: "manuscript_handoff_preview", projectId: before.projectId, sessionGeneration: before.sessionGeneration, input: frozen.input }) as ManuscriptHandoffPreview;
        if (handoff.previewHash !== frozen.handoffHash) throw Error("source_changed");
        if (documentExports.get(exportId) !== frozen) throw Error("export_preview_expired");
      };
      await revalidate();
      const selected = await dialog.showSaveDialog(window, {
        title: language === "en" ? `Save ${exportExtension.toUpperCase()} under a new filename` : `另存 ${exportExtension.toUpperCase()}，请选择新文件名`,
        defaultPath: exportName,
        filters: [{ name: exportExtension.toUpperCase(), extensions: [exportExtension] }], properties: ["showOverwriteConfirmation"],
      });
      if (selected.canceled || !selected.filePath) return { cancelled: true };
      await revalidate();
      const directory = await realpath(dirname(selected.filePath)).catch(exportWriteFailure), dataRoot = activeProjectPath ? await realpath(join(activeProjectPath, ".sestina")) : undefined;
      const relation = dataRoot ? relative(dataRoot, directory) : "";
      if (!dataRoot || !relation || relation.split(/[\\/]/)[0] !== ".." && !relation.includes(":")) throw Error("permission_denied");
      const target = join(directory, basename(selected.filePath));
      if (dirname(target) !== directory) throw Error("permission_denied");
      if (format === "zip") {
        const result = await saveFrozenManuscriptArchive(target, frozen.files, revalidate).catch(exportWriteFailure);
        if (frozen.input.revisionDelivery !== undefined)
          await revisionArchives.recordSaved(target, result.digest, frozen.input, frozen.projectId, frozen.sessionGeneration);
        return { cancelled: false, exported: true, verified: true, externalCopy: true, ...result };
      }
      if (file?.encoding !== "base64") throw Error("export_content_changed");
      const result = await saveFrozenBytes(target, Buffer.from(file.base64, "base64"), revalidate, bytes => {
        if (bytes.byteLength !== file.bytes || documentByteHash(bytes) !== file.digest) throw Error("export_content_changed");
        return { bytes: bytes.byteLength, digest: file.digest };
      }).catch(exportWriteFailure);
      return { cancelled: false, exported: true, verified: true, externalCopy: true, ...result };
    },
    exportManuscriptHandoff: async body => {
      if (body.revisionDelivery !== undefined) throw Error("revision_delivery_documents_required");
      const before = api.status();
      if (!before.projectId || body.projectId !== before.projectId || body.sessionGeneration !== before.sessionGeneration)
        throw Error("session_changed");
      if (typeof body.previewHash !== "string" || !/^[a-f0-9]{64}$/.test(body.previewHash)) throw Error("invalid_payload");
      const input = { manuscriptId: body.manuscriptId, draftId: body.draftId, artifactId: body.artifactId, revisionId: body.revisionId, attachments: body.attachments };
      const prepare = async () => {
        const value = await api.execute({ action: "manuscript_handoff_preview", projectId: before.projectId, sessionGeneration: before.sessionGeneration, input }) as { previewHash: string; files: ManuscriptHandoffFile[] };
        if (value.previewHash !== body.previewHash) throw Error("source_changed");
        return value;
      };
      const prepared = await prepare();
      const selected = await dialog.showSaveDialog(window, {
        title: language === "en" ? "Save the handoff under a new filename" : "另存研究稿件交接包，请选择新文件名",
        defaultPath: "研究稿件交接包.zip", filters: [{ name: "ZIP", extensions: ["zip"] }], properties: ["showOverwriteConfirmation"],
      });
      if (selected.canceled || !selected.filePath) return { cancelled: true };
      await prepare();
      const directory = await realpath(dirname(selected.filePath));
      const dataRoot = activeProjectPath ? await realpath(join(activeProjectPath, ".sestina")) : undefined;
      const relation = dataRoot ? relative(dataRoot, directory) : "";
      if (!dataRoot || !relation || relation.split(/[\\/]/)[0] !== ".." && !relation.includes(":")) throw Error("permission_denied");
      const filename = basename(selected.filePath);
      if (!filename || filename === "." || filename === "..") throw Error("invalid_payload");
      const target = join(directory, filename);
      if (dirname(target) !== directory) throw Error("permission_denied");
      const result = await saveFrozenManuscriptArchive(target, prepared.files, async () => { await prepare(); }).catch(exportWriteFailure);
      return { cancelled: false, exported: true, verified: true, externalCopy: true, ...result };
    },
    exportAgentCandidate: async body => {
      const before=api.status();
      if(!before.projectId||body.projectId!==before.projectId||body.sessionGeneration!==before.sessionGeneration)throw Error("session_changed");
      const input={runId:body.runId,candidateId:body.candidateId};
      const prepared=api.exportAgentCandidate(input,before.sessionGeneration);
      const selected=await dialog.showSaveDialog(window,{title:language==="en"?"Save candidate under a new filename — scripts have not been run; manage external copies":"另存候选，请使用新文件名——脚本未运行，外部副本需自行管理",defaultPath:prepared.name,properties:["showOverwriteConfirmation"]});
      if(selected.canceled||!selected.filePath)return {cancelled:true};
      const current=api.exportAgentCandidate(input,before.sessionGeneration);
      if(current.digest!==prepared.digest)throw Error("source_changed");
      const directory=await realpath(dirname(selected.filePath));
      const dataRoot=activeProjectPath?await realpath(join(activeProjectPath,".sestina")):undefined;
      if(!dataRoot||directory===dataRoot||relative(dataRoot,directory).split(/[\\/]/)[0]!==".." && !relative(dataRoot,directory).includes(":"))throw Error("permission_denied");
      const target=join(directory,basename(selected.filePath));
      await saveFrozenBytes(target, current.bytes, () => {
        if (api.exportAgentCandidate(input, before.sessionGeneration).digest !== prepared.digest) throw Error("source_changed");
      }, bytes => {
        if (!Buffer.from(bytes).equals(current.bytes)) throw Error("export_content_changed");
      }).catch(exportWriteFailure);
      return {cancelled:false,exported:true,digest:current.digest,externalCopy:true};
    },
    open: async (body) => {
      if (updater.busy || api.maintaining)
        throw Error("maintenance_in_progress");
      const projectPath = await selectedPath(body);
      closeResources();
      const opened = await api.open({
        projectPath,
        readOnly: body.readOnly === true,
      });
      activeProjectPath = projectPath;
      return opened;
    },
    createProject: async (body) => {
      if (updater.busy || api.maintaining)
        throw Error("maintenance_in_progress");
      const projectPath = await selectedPath(body);
      closeResources();
      const opened = await api.create({
        projectPath,
        title: body.title,
        confirmed: true,
      });
      activeProjectPath = projectPath;
      return opened;
    },
    closeProject: () => {
      if (api.maintaining) throw Error("maintenance_in_progress");
      closeResources();
      activeProjectPath = undefined;
      return api.status();
    },
    maintenance: async (body) => {
      const projectPath = await selectedPath(body);
      if (
        ![
          "preview",
          "restore_preview",
          "migrate",
          "restore",
          "recover",
          "backup",
          "pre_upgrade_backup",
          "backup_status",
          "backup_restore_preview",
          "backup_restore",
          "backup_recover",
          "diagnose_project", "rescue_metadata",
        ].includes(String(body.action))
      )
        throw new Error("invalid_payload");
      if (
        ![
          "preview",
          "restore_preview",
          "backup",
          "pre_upgrade_backup",
          "backup_status",
          "backup_restore_preview",
          "diagnose_project",
        ].includes(String(body.action))
      ) {
        await confirmFileChange(projectPath);
      }
      return api.maintenance({ ...body, projectPath, confirmed: true });
    },
    showBackupDirectory: async (body) => {
      const projectPath = await selectedPath(body);
      await api.maintenance({
        projectPath,
        sessionGeneration: body.sessionGeneration,
        action: "backup_status",
      });
      const directory = join(projectPath, ".sestina", "backups", "manual");
      for (const path of [
        join(projectPath, ".sestina"),
        join(projectPath, ".sestina", "backups"),
        directory,
      ]) {
        const info = await lstat(path);
        if (!info.isDirectory() || info.isSymbolicLink())
          throw new Error("invalid_payload");
      }
      const failure = await shell.openPath(directory);
      if (failure) throw new Error("operation_failed");
      return { opened: true };
    },
    repairBrief: async (body) => {
      const projectPath = await selectedPath(body);
      await confirmFileChange(projectPath, true);
      return api.repairBrief({ projectPath, confirmed: true });
    },
    hostExecutionSettings: body => hostExecutionSettings.execute(body),
    providerStatus: async (body) => ({
      ...(await getProvider(body.second ? 1 : 0).status()),
      credentialPersistence: secretSession.sessionOnly()
        ? "session"
        : "os_encrypted",
    }),
    providerSave: async (body) => {
      if (record(body.input).apiKey !== undefined)
        throw new Error("native_credential_entry_required");
      const service = getProvider(body.second ? 1 : 0);
      const before = api.status();
      const config = structuredClone(record(body.input));
      if (typeof config.baseUrl !== "string")
        throw new Error("invalid_payload");
      if (
        await service.requiresCredential(config as unknown as SaveOpenAICompatibleProviderInput)
      ) {
        if (!(await secrets.health()).available) {
          const result = await dialog.showMessageBox(window, {
            type: "question",
            title: "Sestina",
            message:
              language === "en"
                ? "Secure storage is unavailable. Use the key for this session only?"
                : "安全存储不可用。仅在本次会话使用密钥？",
            detail:
              language === "en"
                ? "The key will stay in memory and be cleared when the project closes or the program exits. You can also cancel and continue local research."
                : "密钥仅保存在内存中，关闭项目或退出程序时清除。也可以取消并继续本地研究。",
            buttons: [
              language === "en" ? "Cancel" : "取消",
              language === "en" ? "Use for this session" : "仅本次会话使用",
            ],
            defaultId: 0,
            cancelId: 0,
            noLink: true,
          });
          if (result.response !== 1) throw Error("confirmation_declined");
          if (api.status().sessionGeneration !== before.sessionGeneration)
            throw Error("session_changed");
          secretSession.enable();
        }
        const cancellation = new AbortController();
        credentialRequests.add(cancellation);
        let apiKey: string | undefined;
        try {
          apiKey = await requestCredential(language, cancellation.signal);
        } finally {
          credentialRequests.delete(cancellation);
        }
        if (cancellation.signal.aborted) throw new Error("session_changed");
        if (!apiKey) throw new Error("confirmation_declined");
        if (api.status().sessionGeneration !== before.sessionGeneration)
          throw new Error("session_changed");
        await service.save({
          ...config,
          apiKey,
        } as unknown as SaveOpenAICompatibleProviderInput);
      } else
        await service.save(
          config as unknown as SaveOpenAICompatibleProviderInput,
        );
      return {
        ...(await service.status()),
        credentialPersistence: secretSession.sessionOnly()
          ? "session"
          : "os_encrypted",
      };
    },
    preferences: async (body) => {
      if (body.action === "read") return preferences.read();
      if (body.action === "show_folder") {
        if (Object.keys(body).length !== 1) throw Error("invalid_payload");
        await preferences.root();
        if (await shell.openPath(data)) throw Error("operation_failed");
        return { opened: true };
      }
      if (body.action === "save") {
        const patch = record(body.input);
        if (
          Object.keys(patch).some(
            (k) => !["appearance", "recentProjects"].includes(k),
          )
        )
          throw Error("invalid_payload");
        return preferences.update(patch);
      }
      if (body.action === "import") {
        const value = parseDesktopPreferences(body.input);
        await preferences.update(value);
        language = value.language;
        return value;
      }
      throw Error("invalid_payload");
    },
    settingsMigration: async (body) => {
      if (body.action === "status") return migration.inspect();
      if (body.action !== "migrate") throw Error("invalid_payload");
      const result = await migration.run();
      language = result.preferences.language;
      return result;
    },
    integration: async (body) => {
      const session = api.status();
      if (
        !activeProjectPath ||
        body.projectId !== session.projectId ||
        body.sessionGeneration !== session.sessionGeneration
      )
        throw Error("session_changed");
      const directory = app.isPackaged
        ? join(process.resourcesPath, "companion")
        : join(__dirname, "companion");
      const root = await lstat(directory);
      if (!root.isDirectory() || root.isSymbolicLink())
        throw Error("integration_unavailable");
      const command = join(
          directory,
          process.platform === "win32" ? "node.exe" : "node",
        ),
        entry = join(directory, "main.js");
      for (const path of [command, entry]) {
        const file = await lstat(path);
        if (!file.isFile() || file.isSymbolicLink())
          throw Error("integration_unavailable");
      }
      if (body.action === "open_companion") {
        const error = await shell.openPath(join(directory, "skills"));
        if (error) throw Error("integration_unavailable");
        return { opened: true };
      }
      if (body.action !== "config") throw Error("invalid_payload");
      const args = [entry, "--project-root", activeProjectPath];
      return {
        json: JSON.stringify(
          { mcpServers: { sestina: { command, args } } },
          null,
          2,
        ),
        toml: `[mcp_servers.sestina]\ncommand = ${JSON.stringify(command)}\nargs = ${JSON.stringify(args)}\n`,
        companionDirectory: join(directory, "skills"),
        readOnly: true,
        hostVerification: "unverified",
      };
    },
    providerDeleteConfig: async (body) => {
      await getProvider(body.second ? 1 : 0).deleteConfig();
      return getProvider(body.second ? 1 : 0).status();
    },
    providerDeleteSecret: async (body) => {
      await getProvider(body.second ? 1 : 0).deleteSecret();
      return getProvider(body.second ? 1 : 0).status();
    },
    about: () => ({
      product: "Sestina",
      mode: app.isPackaged
        ? current.channel === "stable"
          ? "desktop_production"
          : "desktop_candidate"
        : "desktop_development",
      channel: current.channel,
      sourceCommit: current.sourceCommit,
      appId: installed?.appId ?? "org.sestina.desktop",
      version: app.getVersion(),
      runtime: process.versions.electron,
      schema: 25,
      minimumReadableKernelSchema: 25,
      maximumProjectSchema:
        typeof installed?.maximumProjectSchema === "number"
          ? installed.maximumProjectSchema
          : null,
      published: current.channel === "stable" ? "not_checked" : false,
      update: "not_checked",
    }),
    checkUpdate: () => updater.check(),
    update: async (body) => {
      if (body.action === "status") return updater.status();
      if (body.action === "check") return updater.check();
      if (body.action === "download") return updater.download();
      if (body.action === "cancel") return updater.cancel();
      if (body.action !== "install" && body.action !== "recover_program")
        throw Error("invalid_payload");
      const checked = JSON.stringify(updater.status()),
        expires = Date.now() + 60000;
      if (
        updater.busy ||
        (body.action === "install" && updater.status().stage !== "verified") ||
        (body.action === "recover_program" &&
          !updater.status().rollbackAvailable)
      )
        throw Error("update_not_verified");
      const epoch = navigation,
        generation = api.status().sessionGeneration;
      const en = language === "en",
        version = updater.status().version;
      const choice = await dialog.showMessageBox(window, {
        type: "warning",
        title: "Sestina",
        message:
          body.action === "install"
            ? en
              ? `Install ${version ?? ""}?`
              : `安装 ${version ?? ""}？`
            : en
              ? "Open the verified previous program?"
              : "打开经过验证的旧程序？",
        detail: en
          ? "Saved project data will be protected before installation. The program will close. A previous program must never write a newer project format; use the recovery page to inspect saved backups."
          : "安装前会保护已保存的项目数据，随后关闭程序。旧程序不能写入更新格式的项目；需要恢复时，请在恢复页面检查已有备份。",
        buttons: [
          en ? "Cancel" : "取消",
          body.action === "install"
            ? en
              ? "Install update"
              : "安装更新"
            : en
              ? "Open previous program"
              : "打开旧程序",
        ],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      });
      if (choice.response !== 1) throw Error("confirmation_declined");
      if (
        epoch !== navigation ||
        generation !== api.status().sessionGeneration ||
        Date.now() >= expires ||
        checked !== JSON.stringify(updater.status())
      )
        throw Error("session_changed");
      return body.action === "install"
        ? updater.install()
        : updater.recoverProgram();
    },
    closeWindow: async () => {
      if (api.maintaining || updater.busy)
        throw new Error("maintenance_in_progress");
      await api.quiesce();
      allowClose = true;
      closeResources();
      api.dispose();
      window.close();
      return { closed: true };
    },
  };
  for (const method of DESKTOP_METHODS) {
    const handler = methods[method];
    if (!handler) throw new Error("missing_method");
    handle(`sestina:method:${method}`, (body) => {
      const fields: Record<string, readonly string[]> = {
        language: ["language"],
        open: ["projectPath", "readOnly"],
        createProject: ["projectPath", "title", "confirmed"],
        maintenance: [
          "projectPath",
          "action",
          "confirmed",
          "previewHash",
          "sessionGeneration",
          "backupId",
          "confirmationNonce",
          "expectedStateBinding",
        ],
        showBackupDirectory: ["projectPath", "sessionGeneration"],
        update: ["action"],
        preferences: ["action", "input"],
        settingsMigration: ["action"],
        pickDirectory: ["initialPath"],
        integration: ["action", "projectId", "sessionGeneration"],
        repairBrief: ["projectPath", "confirmed"],
        hostExecutionSettings: ["action", "projectId", "sessionGeneration", "product", "network", "useCredential", "requestedModel"],
        providerStatus: ["second"],
        providerSave: ["second", "input"],
        pickMaterial: ["projectId", "sessionGeneration", "requestId"],
        importManuscriptExternal: ["projectId", "sessionGeneration", "manuscriptId", "baselineDraftId", "baselineReceiptId", "requestId"],
        exportAgentCandidate: ["projectId", "sessionGeneration", "runId", "candidateId"],
        exportMaterial: ["projectId", "sessionGeneration", "artifactId", "revisionId", "candidateId", "part"],
        exportManuscriptHandoff: ["projectId", "sessionGeneration", "manuscriptId", "draftId", "artifactId", "revisionId", "attachments", "revisionDelivery", "previewHash"],
        prepareManuscriptExport: ["projectId", "sessionGeneration", "manuscriptId", "draftId", "artifactId", "revisionId", "attachments", "formats", "requestId", "projectionHash", "handoffHash", "revisionDelivery", "tracked"],
        saveManuscriptExport: ["projectId", "sessionGeneration", "exportId", "previewHash", "format"],
        revisionArchive: ["projectId", "sessionGeneration", "manuscriptId", "operation", "historyId", "token", "label", "sentKind", "returnId"],
        releaseManuscriptExport: ["projectId", "sessionGeneration", "requestId", "exportId"],
        exportFigureAsset: ["projectId", "sessionGeneration", "artifactId", "revisionId", "format", "digest"],
        providerDeleteConfig: ["second"],
        providerDeleteSecret: ["second"],
      };
      if (
        Object.keys(body).some((key) => !(fields[method] ?? []).includes(key))
      )
        throw new Error("invalid_payload");
      if (body.second !== undefined && typeof body.second !== "boolean")
        throw new Error("invalid_payload");
      if (body.readOnly !== undefined && typeof body.readOnly !== "boolean")
        throw new Error("invalid_payload");
      if (method === "saveManuscriptExport" || method === "exportManuscriptHandoff" ||
          method === "exportFigureAsset" || method === "exportMaterial" || method === "exportAgentCandidate" ||
          (method === "revisionArchive" && body.operation === "saveReturn")) {
        const epoch = navigation, generation = api.status().sessionGeneration;
        return saveWithConflictPrompt(() => handler(body), async () => {
          const en = language === "en";
          const choice = await dialog.showMessageBox(window, {
            type: "warning",
            title: "Sestina",
            message: en ? "This filename is already in use." : "所选位置已有同名文件。",
            detail: en ? "The existing file was not changed. Choose a new filename to save your copy." :
              "原文件未改动。请选择新的文件名保存副本。",
            buttons: en ? ["Cancel", "Save As…"] : ["取消", "另存为…"],
            defaultId: 1,
            cancelId: 0,
            noLink: true,
          });
          return choice.response === 1;
        }, () => !window.isDestroyed() && navigation === epoch && api.status().sessionGeneration === generation);
      }
      return handler(body);
    });
  }
  startup.stage = "resources";
  const manifest = await readFile(join(__dirname, "assets.json"), "utf8");
  let assets: Record<string, unknown>;
  try {
    assets = record(JSON.parse(manifest) as unknown);
  } catch {
    startup.fail("resources", "ASSET_MANIFEST_INVALID");
    return;
  }
  startup.stage = "application";
  const mime: Record<string, string> = {
    ".html": "text/html",
    ".js": "text/javascript",
    ".mjs": "text/javascript",
    ".css": "text/css",
    ".png": "image/png",
    ".woff2": "font/woff2",
  };
  window.webContents.session.protocol.handle("sestina", async (request) => {
    const url = new URL(request.url);
    if (
      url.hostname !== "app" ||
      request.method !== "GET" ||
      /%2f|%5c|%00/i.test(url.pathname)
    )
      return new Response(null, { status: 403 });
    const key =
      url.pathname === "/" || url.pathname.startsWith("/project/")
        ? "/index.html"
        : url.pathname;
    const file = assets[key];
    if (
      typeof file !== "string" ||
      !file ||
      file.includes("..") ||
      file.includes("\\") ||
      file.startsWith("/")
    ) {
      if (key === "/index.html" || key.startsWith("/assets/"))
        startup.fail("resources", "ASSET_NOT_LISTED");
      return new Response(null, { status: 404 });
    }
    let body: Awaited<ReturnType<typeof readFile>>;
    try {
      body = await readFile(join(__dirname, "client", file));
    } catch (error) {
      if (!startup.pending) throw error;
      startup.fail("resources", startupErrorCode(error));
      return new Response(null, { status: 500 });
    }
    return new Response(body, {
      headers: {
        "Content-Type": mime[extname(file)] ?? "application/octet-stream",
        "Content-Security-Policy":
          "default-src 'none'; script-src 'self'; worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self'; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-store",
      },
    });
  });
  window.webContents.session.setPermissionRequestHandler(
    (_contents, _permission, callback) => {
      callback(false);
    },
  );
  window.webContents.session.setPermissionCheckHandler(() => false);
  window.webContents.session.webRequest.onBeforeRequest((details, callback) => {
    callback({ cancel: !details.url.startsWith("sestina://app/") });
  });
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event) => {
    event.preventDefault();
  });
  window.webContents.on(
    "did-start-navigation",
    (_event, _url, inPlace, mainFrame) => {
      if (mainFrame && !inPlace) {
        navigation++;
        closeResources();
      }
    },
  );
  window.webContents.on("render-process-gone", () => {
    if (startup.pending || startup.failed || window.isDestroyed()) return;
    closeResources();
    allowClose = true;
    window.destroy();
  });
  window.on("close", (event) => {
    if (startup.pending) startup.cancel();
    else if (!allowClose && !startup.failed) {
      event.preventDefault();
      window.webContents.send("sestina:close-requested");
    }
  });
  window.on("closed", () => {
    closeResources();
    api.dispose();
    if (!startup.failed) app.quit();
  });
  app.on("second-instance", () => {
    if (window.isDestroyed() || startup.pending || startup.failed) return;
    if (window.isMinimized()) window.restore();
    window.focus();
  });
  powerMonitor.on("suspend", () => {
    updater.interrupt();
    closeResources();
    if (!window.isDestroyed())
      window.webContents.send("sestina:session-closed");
  });
  app.on("before-quit", (event) => {
    if (startup.pending) startup.cancel();
    else if (!allowClose && !startup.failed && !window.isDestroyed()) {
      event.preventDefault();
      window.webContents.send("sestina:close-requested");
    }
  });
  await startup.show(window);
}
