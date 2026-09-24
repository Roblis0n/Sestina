import { expect, it } from "vitest";
import { DraftRevision } from "../../apps/research-room/client/src/api/draft-buffer.js";
import { safeApplicationError } from "@sestina/application";
import { KernelApplicationFault } from "@sestina/core";
import { commitWithReceipt } from "../../apps/research-room/client/src/api/commit-recovery.js";
it("W05 keeps edits made while the submitted revision is saving", () => {
  const state = new DraftRevision();
  state.edit();
  const submitted = state.capture({ rows: ["a"] });
  state.edit();
  state.saved(submitted);
  expect(state.dirty).toBe(true);
  expect(submitted.value).toEqual({ rows: ["a"] });
  state.saved(state.capture({ rows: ["a", "b"] }));
  expect(state.dirty).toBe(false);
});
it("W05 ignores a saved result after the editor identity changes", () => {
  const state = new DraftRevision();
  state.edit();
  const a = state.capture("A");
  state.reset();
  state.edit();
  state.saved(a);
  expect(state.dirty).toBe(true);
});
it("W05 retains allowlisted reasons while removing arbitrary errors, paths and secrets", () => {
  expect(
    safeApplicationError(
      new KernelApplicationFault("invalid_record", [
        "second_opinion_not_configured",
        "secret-C:/home",
      ]),
    ),
  ).toMatchObject({
    code: "invalid_record",
    reasons: ["second_opinion_not_configured"],
    recoveryAction: "configure_second_opinion",
  });
  expect(
    JSON.stringify(
      safeApplicationError(
        Object.assign(new Error("fake-secret"), {
          code: "fake_secret",
          reasons: ["fake-secret"],
        }),
      ),
    ),
  ).not.toContain("fake");
});
it("W05 recovers a committed operation from its receipt without resubmitting", async () => {
  let writes = 0;
  const receipt = { operationId: "synthetic-operation", saved: true };
  const result = await commitWithReceipt(
    async () => {
      writes++;
      throw Error("reply lost after commit");
    },
    async () => receipt,
  );
  expect(result).toEqual(receipt);
  expect(writes).toBe(1);
  await expect(
    commitWithReceipt(
      async () => {
        throw Error("reply lost");
      },
      async () => {
        throw Error("storage unavailable");
      },
    ),
  ).rejects.toMatchObject({ code: "commit_result_unknown" });
});
