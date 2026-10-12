export interface RefreshCoordinator {
  /** Start a read unless one is already running; overlapping polls are skipped. */
  request(): Promise<void>;
  /** Ensure one latest read follows the current read, coalescing duplicate requests. */
  refreshAfterCurrent(): Promise<void>;
  /** Mark the active read stale without starting another read. */
  invalidate(): void;
  /** Prevent further reads and invalidate any result still in flight. */
  dispose(): void;
}

/** Serialize refresh reads while preserving one required follow-up refresh. */
export function createRefreshCoordinator(
  load: (isCurrent: () => boolean) => Promise<void>,
): RefreshCoordinator {
  let active: Promise<void> | undefined;
  let refreshQueued = false;
  let disposed = false;
  let generation = 0;
  const repeatRequested = () => refreshQueued;

  const start = () => {
    const pending = (async () => {
      let failure: { readonly error: unknown } | null;
      do {
        refreshQueued = false;
        const requestGeneration = generation;
        failure = await load(
          () => !disposed && requestGeneration === generation,
        ).then(
          () => null,
          (error: unknown) => ({ error }),
        );
      } while (repeatRequested());
      if (failure !== null) throw failure.error;
    })();
    const tracked = pending.finally(() => {
      if (active === tracked) active = undefined;
    });
    active = tracked;
    return tracked;
  };

  return {
    request() {
      if (disposed) return Promise.resolve();
      return active ?? start();
    },
    refreshAfterCurrent() {
      if (disposed) return Promise.resolve();
      if (active) {
        refreshQueued = true;
        return active;
      }
      return start();
    },
    invalidate() {
      if (!disposed) generation++;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      generation++;
      refreshQueued = false;
    },
  };
}
