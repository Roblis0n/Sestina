import { describe, expect, it } from "vitest";
import { parseKernelRoute } from "../client/src/routing/kernel-route.js";

describe("research design route", () => {
  it("provides a refreshable project workspace route for design", () => {
    expect(parseKernelRoute("/project/design")).toEqual({ page: "design" });
  });
});
