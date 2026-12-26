import { BrowserWindow, ipcMain, session } from "electron";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { TrustedConfirmation } from "@sestina/application";
import { confirmationCopy, trustedText } from "./native-copy.js";

/** One main-owned immutable view in an isolated window. Research renderer never
 * supplies display strings and cannot invoke this window's reply channel. */
export async function showTrustedPreview(
  parent: BrowserWindow,
  input: TrustedConfirmation,
  language: string,
  theme = "system",
  options?: { copy: ReturnType<typeof confirmationCopy>; signal?: AbortSignal },
): Promise<boolean> {
  return (await showTrustedWindow(parent, input, language, theme, options)) === true;
}

/** Host keys enter a separate, nonpersistent main-owned window with no research bridge. */
export async function showTrustedCredential(parent: BrowserWindow, language: string, theme = "system", signal?: AbortSignal): Promise<string | undefined> {
  const en = language === "en";
  const result = await showTrustedWindow(parent, null, language, theme, {
    signal, credential: true,
    copy: { message: en ? "Enter the Host API key" : "输入 Host API 密钥",
      detail: en ? "This key stays in main-process memory for this project session. It never enters Research Room, project files or logs. Closing this window cancels entry." : "密钥仅保留在本次项目会话的主进程内存中，不进入研究窗口、项目文件或日志。关闭此窗口即取消输入。",
      buttons: [en ? "Cancel" : "取消", en ? "Use this key" : "使用此密钥"] },
  });
  return typeof result === "string" ? result : undefined;
}

async function showTrustedWindow(
  parent: BrowserWindow, input: TrustedConfirmation | null, language: string, theme: string,
  options?: { copy: ReturnType<typeof confirmationCopy>; signal?: AbortSignal; credential?: boolean },
): Promise<boolean | string> {
  if (options?.signal?.aborted) return false;
  const copy = options?.copy ?? (input ? confirmationCopy(input, language) : null);
  if (!copy) throw Error("trusted_preview_invalid");
  const previewId = randomUUID();
  const model = Object.freeze({
    ...copy, detail: trustedText(copy.detail),
    credential: options?.credential === true,
    previewId,
    language,
    theme,
  });
  const path = join(__dirname, "trusted-preview.html");
  // A fresh nonpersistent partition has its own Chromium dictionary service.
  // Disable it before a WebContents can schedule a background download.
  const isolated = session.fromPartition(`trusted-${previewId}`);
  isolated.setSpellCheckerEnabled(false);
  isolated.setSpellCheckerLanguages([]);
  const window = new BrowserWindow({
    parent,
    modal: true,
    width: 960,
    height: options?.credential ? 540 : 780,
    minWidth: 640,
    minHeight: 480,
    show: false,
    title:
      language === "en"
        ? "Sestina — trusted confirmation"
        : "Sestina — 可信确认",
    webPreferences: {
      preload: join(__dirname, "trusted-preview-preload.cjs"),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      devTools: false,
      spellcheck: false,
      session: isolated,
    },
  });
  window.setMenu(null);
  window.webContents.setZoomFactor(parent.webContents.getZoomFactor());
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event) => {
    event.preventDefault();
  });
  window.webContents.on("will-attach-webview", (event) => {
    event.preventDefault();
  });
  window.webContents.session.setPermissionRequestHandler(
    (_contents, _permission, callback) => {
      callback(false);
    },
  );
  const valid = (event: Electron.IpcMainInvokeEvent) =>
    !window.isDestroyed() &&
    event.sender === window.webContents &&
    event.senderFrame === window.webContents.mainFrame &&
    event.senderFrame.url === pathToFileURL(path).href;
  return new Promise<boolean | string>((resolve) => {
    let settled = false;
    const parentClosed = () => {
      finish(false);
    };
    const finish = (confirmed: boolean | string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      parent.removeListener("closed", parentClosed);
      options?.signal?.removeEventListener("abort", parentClosed);
      ipcMain.removeHandler("sestina:trusted:get");
      ipcMain.removeHandler("sestina:trusted:reply");
      if (!window.isDestroyed()) window.destroy();
      resolve(confirmed);
    };
    const timer = setTimeout(() => {
      finish(false);
    }, options?.credential ? 120000 : 60000);
    const earliest = Date.now() + 800;
    ipcMain.handle("sestina:trusted:get", (event) => {
      if (!valid(event)) throw Error("invalid_sender");
      return model;
    });
    ipcMain.handle("sestina:trusted:reply", (event, value: unknown) => {
      if (
        !valid(event) ||
        !value ||
        typeof value !== "object" ||
        Array.isArray(value)
      )
        throw Error("invalid_sender");
      const reply = value as Record<string, unknown>;
      const credentialReply = options?.credential && reply.decision === "confirm";
      if (
        Object.keys(reply).sort().join() !== (credentialReply ? "credential,decision,previewId" : "decision,previewId") ||
        reply.previewId !== previewId ||
        !["confirm", "cancel"].includes(String(reply.decision)) ||
        (credentialReply && (typeof reply.credential !== "string" || !reply.credential.length || reply.credential.length > 8192 || Array.from(reply.credential).some(c => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127)))
      )
        throw Error("invalid_payload");
      if (reply.decision === "confirm" && Date.now() < earliest) return;
      finish(credentialReply ? reply.credential as string : reply.decision === "confirm");
    });
    window.on("closed", () => {
      finish(false);
    });
    parent.once("closed", parentClosed);
    options?.signal?.addEventListener("abort", parentClosed, { once: true });
    if (options?.signal?.aborted) { finish(false); return; }
    window.once("ready-to-show", () => {
      window.show();
    });
    void window.loadFile(path).catch(() => {
      finish(false);
    });
  });
}
