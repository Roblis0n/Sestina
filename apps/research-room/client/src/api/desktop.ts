import type { DesktopBridge } from "@sestina/application-ports";

declare global {
  interface Window {
    readonly sestinaDesktop?: DesktopBridge;
  }
}

export const desktop = () => window.sestinaDesktop;
