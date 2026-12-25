import { parseKernelRoute } from "../routing/kernel-route.js";
import { parseProjectRoute } from "../routing/project-route.js";

/** Routes unique to the Kernel open it even before a project session exists. */
export function isKernelEntry(path: string): boolean {
  if (/^\/project\/(kernel|today|reviews|state|search|settings|history)(\/|$)/.test(path)) return true;
  return path.startsWith("/project/") &&
    parseProjectRoute(path).workspace === "not_found" &&
    parseKernelRoute(path).page !== "not_found";
}
