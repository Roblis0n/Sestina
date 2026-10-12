import { describe, expect, it } from "vitest";
import { createRefreshCoordinator } from "../client/src/api/refresh-coordinator.js";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe("Research Room refresh coordinator", () => {
  it("skips overlapping polls and performs one required refresh after a delayed read", async () => {
    const firstRead = deferred();
    let reads = 0;
    let activeReads = 0;
    let maxActiveReads = 0;
    const coordinator = createRefreshCoordinator(async () => {
      reads++;
      activeReads++;
      maxActiveReads = Math.max(maxActiveReads, activeReads);
      try {
        if (reads === 1) await firstRead.promise;
      } finally {
        activeReads--;
      }
    });

    const initial = coordinator.request();
    expect(reads).toBe(1);
    const skippedPoll = coordinator.request();
    const requiredRefresh = coordinator.refreshAfterCurrent();
    const coalescedRefresh = coordinator.refreshAfterCurrent();
    expect(reads).toBe(1);

    firstRead.resolve();
    await Promise.all([initial, skippedPoll, requiredRefresh, coalescedRefresh]);

    expect(reads).toBe(2);
    expect(maxActiveReads).toBe(1);
  });

  it("prevents an invalidated delayed read from publishing and refreshes the latest selection", async () => {
    const firstRead = deferred();
    let reads = 0;
    let selection = "first";
    const visible: string[] = [];
    const coordinator = createRefreshCoordinator(async (isCurrent) => {
      const result = reads++ === 0
        ? (await firstRead.promise, "first")
        : selection;
      if (isCurrent()) visible.push(result);
    });

    const initial = coordinator.request();
    selection = "second";
    coordinator.invalidate();
    const latestRefresh = coordinator.refreshAfterCurrent();
    firstRead.resolve();
    await Promise.all([initial, latestRefresh]);

    expect(reads).toBe(2);
    expect(visible).toEqual(["second"]);
  });

  it("does not start a queued refresh after disposal", async () => {
    const firstRead = deferred();
    let reads = 0;
    const coordinator = createRefreshCoordinator(async () => {
      reads++;
      if (reads === 1) await firstRead.promise;
    });

    const initial = coordinator.request();
    const queued = coordinator.refreshAfterCurrent();
    coordinator.dispose();
    firstRead.resolve();
    await Promise.all([initial, queued]);
    await coordinator.refreshAfterCurrent();

    expect(reads).toBe(1);
  });

  it("propagates an unqueued read failure and accepts the next request", async () => {
    let reads = 0;
    const coordinator = createRefreshCoordinator(() => {
      reads++;
      return reads === 1
        ? Promise.reject(Error("read_failed"))
        : Promise.resolve();
    });

    await expect(coordinator.request()).rejects.toThrow("read_failed");
    await expect(coordinator.request()).resolves.toBeUndefined();

    expect(reads).toBe(2);
  });
});
