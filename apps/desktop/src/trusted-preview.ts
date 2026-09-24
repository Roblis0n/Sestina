import { BrowserWindow, ipcMain } from "electron";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { TrustedConfirmation } from "@sestina/application";
import { confirmationCopy } from "./native-copy.js";

/** One main-owned immutable view in an isolated window. Research renderer never
 * supplies display strings and cannot invoke this window's reply channel. */
export async function showTrustedPreview(
  parent: BrowserWindow,
  input: TrustedConfirmation,
  language: string,
  theme = "system",
): Promise<boolean> {
  const previewId = randomUUID();
  const model = Object.freeze({
    ...confirmationCopy(input, language),
    previewId,
    language,
    theme,
  });
  const path = join(__dirname, "trusted-preview.html");
  const window = new BrowserWindow({
    parent,
    modal: true,
    width: 960,
    height: 780,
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
      partition: `trusted-${previewId}`,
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
  return new Promise<boolean>((resolve) => {
    let settled = false;
    const parentClosed = () => {
      finish(false);
    };
    const finish = (confirmed: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      parent.removeListener("closed", parentClosed);
      ipcMain.removeHandler("sestina:trusted:get");
      ipcMain.removeHandler("sestina:trusted:reply");
      if (!window.isDestroyed()) window.destroy();
      resolve(confirmed);
    };
    const timer = setTimeout(() => {
      finish(false);
    }, 60000);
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
      if (
        Object.keys(reply).sort().join() !== "decision,previewId" ||
        reply.previewId !== previewId ||
        !["confirm", "cancel"].includes(String(reply.decision))
      )
        throw Error("invalid_payload");
      if (reply.decision === "confirm" && Date.now() < earliest) return;
      finish(reply.decision === "confirm");
    });
    window.on("closed", () => {
      finish(false);
    });
    parent.once("closed", parentClosed);
    window.once("ready-to-show", () => {
      window.show();
    });
    void window.loadFile(path).catch(() => {
      finish(false);
    });
  });
}
