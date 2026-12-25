import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const electron = vi.hoisted(() => ({
  app: { whenReady: vi.fn(), isReady: vi.fn(), exit: vi.fn() },
  dialog: { showMessageBox: vi.fn(), showErrorBox: vi.fn() },
}));
vi.mock("../../apps/desktop/node_modules/electron/index.js", () => electron);

import { ResearchRoomStartup, startResearchRoom } from "../../apps/desktop/src/startup.js";

const home = "sestina://app/project/today";
const readyChannel = "sestina:first-screen-ready";
type ResearchWindow = Parameters<ResearchRoomStartup["show"]>[0];

function researchWindow() {
  const navigation = Promise.withResolvers<undefined>();
  const webContents = Object.assign(new EventEmitter(), {
    ipc: new EventEmitter(),
    mainFrame: { url: home },
    isDestroyed: () => false,
  });
  const window = {
    webContents,
    loadURL: vi.fn(() => navigation.promise),
    isDestroyed: vi.fn(() => false),
    show: vi.fn(),
    destroy: vi.fn(),
  };
  return { window, navigation, show: (startup: ResearchRoomStartup) => startup.show(window as unknown as ResearchWindow) };
}

describe("Research Room first screen", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    electron.app.whenReady.mockResolvedValue(undefined);
    electron.app.isReady.mockReturnValue(true);
    electron.dialog.showMessageBox.mockResolvedValue({ response: 0 });
  });
  afterEach(() => vi.useRealTimers());

  it("shows a native resource error before a window is available and exits after dismissal", async () => {
    const dismissed = Promise.withResolvers<{ response: number }>();
    electron.dialog.showMessageBox.mockReturnValue(dismissed.promise);
    await startResearchRoom((startup) => {
      startup.language = "en";
      startup.stage = "resources";
      return Promise.reject(Object.assign(new Error("private filesystem path"), { code: "ENOENT" }));
    });
    expect(electron.dialog.showMessageBox).toHaveBeenCalledWith(expect.objectContaining({
      type: "error",
      detail: "Reading Research Room resources failed (ENOENT).",
      buttons: ["Exit"],
    }));
    expect(electron.app.exit).not.toHaveBeenCalled();
    dismissed.resolve({ response: 0 });
    await dismissed.promise;
    expect(electron.app.exit).toHaveBeenCalledExactlyOnceWith(1);
  });

  it("uses the main-frame navigation failure once and ignores subframe failures", async () => {
    const view = researchWindow();
    const opened = view.show(new ResearchRoomStartup());
    view.window.webContents.emit("did-fail-load", {}, -6, "ERR_FILE_NOT_FOUND", home, false);
    expect(electron.dialog.showMessageBox).not.toHaveBeenCalled();
    view.window.webContents.emit("did-fail-load", {}, -2, "ERR_FAILED", home, true);
    view.navigation.reject(new Error("loadURL rejected"));
    await opened;
    expect(electron.dialog.showMessageBox).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      detail: "加载首页失败（ERR_FAILED, -2）。",
    }));
    expect(view.window.show).not.toHaveBeenCalled();
  });

  it.each([
    ["preload-error", ["private preload path", { code: "ENOENT" }], "初始化预加载脚本失败（ENOENT）。"],
    ["render-process-gone", [{ reason: "launch-failed", exitCode: 49 }], "启动渲染进程失败（launch-failed, 49）。"],
  ] as const)("reports %s during the first screen", async (event, details, message) => {
    const view = researchWindow();
    const opened = view.show(new ResearchRoomStartup());
    view.window.webContents.emit(event, {}, ...details);
    await opened;
    expect(electron.dialog.showMessageBox).toHaveBeenCalledWith(expect.objectContaining({ detail: message }));
    expect(view.window.destroy).toHaveBeenCalledOnce();
  });

  it("shows the window after both the local navigation and its main-frame first screen", async () => {
    const view = researchWindow();
    const opened = view.show(new ResearchRoomStartup());
    const { webContents } = view.window;
    expect(view.window.loadURL).toHaveBeenCalledExactlyOnceWith(home);
    webContents.ipc.emit(readyChannel, { senderFrame: { url: home } });
    view.navigation.resolve(undefined);
    await view.navigation.promise;
    expect(view.window.show).not.toHaveBeenCalled();
    webContents.ipc.emit(readyChannel, { senderFrame: webContents.mainFrame });
    await opened;
    expect(view.window.show).toHaveBeenCalledOnce();
    expect(webContents.ipc.listenerCount(readyChannel)).toBe(0);
    expect(electron.dialog.showMessageBox).not.toHaveBeenCalled();
  });

  it.each([
    [false, "加载首页失败（NAVIGATION_TIMEOUT）。"],
    [true, "初始化研究室界面失败（FIRST_SCREEN_TIMEOUT）。"],
  ] as const)("reports a stalled first screen with navigation complete = %s", async (navigated, message) => {
    vi.useFakeTimers();
    const view = researchWindow();
    const opened = view.show(new ResearchRoomStartup());
    if (navigated) view.navigation.resolve(undefined);
    await vi.advanceTimersByTimeAsync(20_000);
    await opened;
    expect(electron.dialog.showMessageBox).toHaveBeenCalledWith(expect.objectContaining({ detail: message }));
    expect(view.window.show).not.toHaveBeenCalled();
  });

  it("exits a cancelled startup without showing a failure", async () => {
    const view = researchWindow();
    const startup = new ResearchRoomStartup();
    const opened = view.show(startup);
    startup.cancel();
    view.navigation.reject(new Error("Navigation cancelled"));
    await opened;
    expect(electron.dialog.showMessageBox).not.toHaveBeenCalled();
    expect(view.window.show).not.toHaveBeenCalled();
  });
});
