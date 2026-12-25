import { describe, expect, it } from "vitest";
import { isKernelEntry } from "../client/src/app/kernel-entry.js";

describe("browser startup routes", () => {
  it.each([
    "/project/today", "/project/tasks", "/project/materials",
    "/project/design", "/project/reproduction", "/project/manuscript",
    "/project/reviews/new", "/project/state", "/project/settings/provider",
  ])("opens %s as a Kernel entry", path => {
    expect(isKernelEntry(path)).toBe(true);
  });

  it.each(["/", "/project/review", "/project/overview", "/project/brief", "/project/memory"])(
    "keeps the legacy route %s available without a Kernel session", path => {
      expect(isKernelEntry(path)).toBe(false);
    },
  );
});
