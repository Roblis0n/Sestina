/// <reference lib="dom" />
/// <reference lib="dom.iterable" />
import { ipcRenderer } from "electron";
function element(selector: string): HTMLElement {
  const value = document.querySelector(selector);
  if (!(value instanceof HTMLElement)) throw Error("trusted_preview_invalid");
  return value;
}
// No general application bridge, arbitrary command, file or network API.
window.addEventListener("DOMContentLoaded", () => {
  void ipcRenderer
    .invoke("sestina:trusted:get")
    .then(
      (model: {
        previewId: string;
        language: string;
        message: string;
        detail: string;
        buttons: string[];
        theme: string;
        credential?: boolean;
      }) => {
        document.documentElement.lang =
          model.language === "en" ? "en" : "zh-CN";
        document.documentElement.dataset.theme = [
          "light",
          "dark",
          "high_contrast",
        ].includes(model.theme)
          ? model.theme
          : "system";
        element("main").setAttribute(
          "aria-label",
          model.language === "en"
            ? "Complete confirmation content"
            : "完整确认内容",
        );
        element("h1").textContent = model.message;
        element("pre").textContent = model.detail;
        const cancel = element("#cancel") as HTMLButtonElement;
        const confirm = element("#confirm") as HTMLButtonElement;
        cancel.textContent = model.buttons[0] ?? "Cancel";
        confirm.textContent = model.buttons[1] ?? "Confirm";
        const key = element("#credential") as HTMLInputElement;
        if (model.credential) {
          element("#credential-entry").hidden = false;
          element("#credential-label").textContent = model.language === "en" ? "API key" : "API 密钥";
          key.focus();
        }
        else cancel.focus();
        let consumed = false;
        const reply = (decision: string) => {
          if (consumed) return;
          if (model.credential && decision === "confirm" && (!key.value || Array.from(key.value).some(c => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127))) { key.focus(); return; }
          consumed = true;
          cancel.disabled = true;
          confirm.disabled = true;
          const credential = key.value;
          key.value = "";
          void ipcRenderer.invoke("sestina:trusted:reply", {
            previewId: model.previewId,
            decision,
            ...(model.credential && decision === "confirm" ? { credential } : {}),
          });
        };
        cancel.addEventListener("click", () => {
          reply("cancel");
        });
        confirm.addEventListener("click", () => {
          reply("confirm");
        });
        document.addEventListener("keydown", (event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            reply("cancel");
          }
          if (event.repeat && ["Enter", " "].includes(event.key))
            event.preventDefault();
        });
        setTimeout(() => {
          if (!consumed) confirm.disabled = false;
        }, 800);
      },
    );
});
