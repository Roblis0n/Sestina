import { app, dialog, type BrowserWindow, type IpcMainEvent, type RenderProcessGoneDetails } from "electron";

const home = "sestina://app/project/today";
const firstScreenChannel = "sestina:first-screen-ready";
const stageLabels = {
  application: { en: "Initializing the application", "zh-CN": "初始化应用" },
  resources: { en: "Reading Research Room resources", "zh-CN": "读取首页资源" },
  navigation: { en: "Loading the home page", "zh-CN": "加载首页" },
  preload: { en: "Initializing the preload script", "zh-CN": "初始化预加载脚本" },
  renderer: { en: "Starting the renderer", "zh-CN": "启动渲染进程" },
  firstScreen: { en: "Preparing the Research Room screen", "zh-CN": "初始化研究室界面" },
  window: { en: "Showing the Research Room", "zh-CN": "显示研究室" },
} as const;
type StartupStage = keyof typeof stageLabels;

function safeCode(value: unknown): string | undefined {
  if (typeof value === "number" && Number.isSafeInteger(value)) return String(value);
  if (typeof value === "string" && /^[A-Z][A-Z0-9_]{0,31}$/u.test(value)) return value;
  return undefined;
}

export function startupErrorCode(error: unknown): string | undefined {
  return error && typeof error === "object" && "code" in error ? safeCode(error.code) : undefined;
}

export function startResearchRoom(start: (startup: ResearchRoomStartup) => Promise<void>): Promise<void> {
  const startup = new ResearchRoomStartup();
  return app.whenReady().then(() => start(startup)).catch((error: unknown) => {
    startup.fail(startup.stage, startupErrorCode(error));
  });
}

export class ResearchRoomStartup {
  stage: StartupStage = "application";
  language: "en" | "zh-CN" = "zh-CN";
  #state: "pending" | "shown" | "failed" | "cancelled" = "pending";
  #interrupted = Promise.withResolvers<undefined>();
  #window?: BrowserWindow;

  get pending() { return this.#state === "pending"; }
  get failed() { return this.#state === "failed"; }

  cancel() {
    if (!this.pending) return;
    this.#state = "cancelled";
    this.#interrupted.resolve(undefined);
  }

  async show(window: BrowserWindow) {
    if (!this.pending) return;
    this.#window = window;
    const contents = window.webContents;
    const firstScreen = Promise.withResolvers<undefined>();
    const onFirstScreen = ({ senderFrame }: IpcMainEvent) => {
      if (senderFrame && senderFrame === contents.mainFrame && senderFrame.url === home)
        firstScreen.resolve(undefined);
    };
    const onNavigationFailure = (_event: Electron.Event, code: number, description: string, url: string, mainFrame: boolean) => {
      if (!mainFrame || url !== home) return;
      const name = safeCode(description);
      this.fail("navigation", name ? `${name}, ${code}` : String(code));
    };
    const onPreloadFailure = (_event: Electron.Event, _path: string, error: Error) => {
      this.fail("preload", startupErrorCode(error));
    };
    const onRendererGone = (_event: Electron.Event, { reason, exitCode }: RenderProcessGoneDetails) => {
      this.fail("renderer", `${reason}, ${exitCode}`);
    };
    contents.ipc.on(firstScreenChannel, onFirstScreen);
    contents.on("did-fail-load", onNavigationFailure);
    contents.on("preload-error", onPreloadFailure);
    contents.on("render-process-gone", onRendererGone);

    this.stage = "navigation";
    const deadline = setTimeout(() => {
      this.fail(this.stage, this.stage === "navigation" ? "NAVIGATION_TIMEOUT" : "FIRST_SCREEN_TIMEOUT");
    }, 20_000);
    try {
      await Promise.race([
        window.loadURL(home).then(async () => {
          if (!this.pending) return;
          this.stage = "firstScreen";
          await firstScreen.promise;
        }),
        this.#interrupted.promise,
      ]);
      if (this.#state !== "pending") return;
      this.stage = "window";
      window.show();
      this.#state = "shown";
    } catch (error) {
      this.fail(this.stage, startupErrorCode(error));
    } finally {
      clearTimeout(deadline);
      firstScreen.resolve(undefined);
      if (!contents.isDestroyed()) {
        contents.ipc.off(firstScreenChannel, onFirstScreen);
        contents.off("did-fail-load", onNavigationFailure);
        contents.off("preload-error", onPreloadFailure);
        contents.off("render-process-gone", onRendererGone);
      }
    }
  }

  fail(stage: StartupStage, code?: string) {
    if (!this.pending) return;
    this.#state = "failed";
    this.#interrupted.resolve(undefined);
    void this.#showFailure(stage, code);
  }

  async #showFailure(stage: StartupStage, code?: string) {
    const english = this.language === "en";
    const message = english ? "Could not open the Research Room" : "无法打开研究室";
    const label = stageLabels[stage][this.language];
    const detail = english
      ? `${label} failed${code ? ` (${code})` : ""}.`
      : `${label}失败${code ? `（${code}）` : ""}。`;
    console.error(`Sestina startup failed (${stage}${code ? `, ${code}` : ""})`);
    try {
      if (app.isReady()) {
        await dialog.showMessageBox({
          type: "error",
          title: "Sestina",
          message,
          detail,
          buttons: [english ? "Exit" : "退出"],
          defaultId: 0,
          cancelId: 0,
        });
      } else {
        dialog.showErrorBox("Sestina", `${message}\n${detail}`);
      }
    } catch {
      // Stderr still reports the failure if the native dialog cannot be shown.
    } finally {
      try {
        if (this.#window && !this.#window.isDestroyed()) this.#window.destroy();
      } finally {
        app.exit(1);
      }
    }
  }
}
