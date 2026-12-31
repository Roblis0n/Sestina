import { expect, it } from "vitest";
import type { StorageDatabase } from "@sestina/storage";
import {
  beginKernelOpenValidation,
  readValidatedKernelJson,
} from "../src/kernel/validated-json.js";

it("reuses only exact immutable rows during the read-only to writable handoff", () => {
  const inspected = { readOnly: true } as StorageDatabase;
  const writable = { readOnly: false } as StorageDatabase;
  const move = beginKernelOpenValidation(inspected);
  let calls = 0;
  const read = (db: StorageDatabase, raw: string) =>
    readValidatedKernelJson(db, "reviews", "one", raw, () => {
      calls++;
      return { raw };
    });
  const original = read(inspected, "original");
  expect(Object.isFrozen(original)).toBe(true);
  move(writable);
  expect(read(writable, "original")).toBe(original);
  expect(calls).toBe(1);
  expect(read(writable, "changed").raw).toBe("changed");
  expect(calls).toBe(2);
  expect(() => move(writable)).toThrow();
  expect(read(inspected, "original")).not.toBe(original);
});
