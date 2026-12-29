import { expect, it, vi } from "vitest";
import { saveWithConflictPrompt } from "../../apps/desktop/src/export-errors.js";

const collision = () => Error("destination_exists", { cause: Object.assign(Error("private path"), { code: "EEXIST" }) });

it("stops on decline and never retries a name conflict without a user action", async () => {
  const save = vi.fn(() => Promise.reject(collision()));
  const choose = vi.fn(() => Promise.resolve(false));
  await expect(saveWithConflictPrompt(save, choose, () => true)).rejects.toThrow("destination_exists");
  expect(save).toHaveBeenCalledTimes(1);
  expect(choose).toHaveBeenCalledTimes(1);
});

it("opens another picker only after an explicit choice and keeps the same request", async () => {
  const calls: string[] = [];
  const save = () => {
    calls.push("picker");
    if (calls.length === 1) throw collision();
    return { verified: true };
  };
  await expect(saveWithConflictPrompt(save, () => {
    calls.push("choose");
    return Promise.resolve(true);
  }, () => true)).resolves.toEqual({ verified: true });
  expect(calls).toEqual(["picker", "choose", "picker"]);
});

it.each([true, false])("rejects a changed project or navigation before another save (before prompt %s)", async before => {
  let valid = !before;
  const save = vi.fn(() => Promise.reject(collision()));
  const choose = vi.fn(() => { valid = false; return Promise.resolve(true); });
  await expect(saveWithConflictPrompt(save, choose, () => valid)).rejects.toThrow("session_changed");
  expect(save).toHaveBeenCalledTimes(1);
  expect(choose).toHaveBeenCalledTimes(before ? 0 : 1);
});

it.each(["source_changed", "destination_exists", "export_target_replaced"])("never retries unrelated errors including an unverified collision (%s)", async message => {
  const save = vi.fn(() => Promise.reject(Error(message)));
  const choose = vi.fn(() => Promise.resolve(true));
  await expect(saveWithConflictPrompt(save, choose, () => true)).rejects.toThrow(message);
  expect(save).toHaveBeenCalledTimes(1);
  expect(choose).not.toHaveBeenCalled();
});
