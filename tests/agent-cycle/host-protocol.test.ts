import { it, expect } from "vitest";
import {
  BoundedHostStream,
  assertExactHostSession,
} from "@sestina/application";
import { FakeHostAdapter } from "./fake-host.js";
it("W11 bounded UTF-8 frames, stderr separation, missing final and exact sessions", () => {
  const parser = new BoundedHostStream("session-a", 64, 4);
  const data = Buffer.from(
    '{"schemaVersion":"1.0.0","type":"text","text":"中文"}\n',
  );
  expect(parser.push(data.subarray(0, data.length - 4))).toEqual([]);
  expect(parser.push(data.subarray(data.length - 4))).toHaveLength(1);
  expect(() => parser.end()).toThrow("missing_final");
  expect(() =>
    new BoundedHostStream("a", 16, 4).push(Buffer.alloc(17, 65)),
  ).toThrow("frame_too_large");
  expect(parser.stderr(Buffer.from('{"type":"final"}\n'))).toEqual({
    code: "host_stderr",
  });
  expect(() => assertExactHostSession("session-a", "latest")).toThrow(
    "host_session_mismatch",
  );
  const host = new FakeHostAdapter("session-a");
  expect(host.capabilities.cancel.support).toBe("unsupported");
  expect(host.cancel()).toEqual({
    status: "unsupported",
    externalStopped: false,
  });
});
