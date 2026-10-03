import { describe, expect, it, vi } from "vitest";
import { AgentRunService, PiRuntimeAdapter } from "@sestina/application";
import { agentFixture, syntheticTransport } from "./agent-fixture.js";

class FailedCleanup extends PiRuntimeAdapter {
  override dispose() {
    throw Object.assign(new Error("synthetic cleanup failure"), {
      code: "host_cleanup_unconfirmed",
    });
  }
}

describe("runtime cleanup is part of completion", () => {
  it("records cleanup uncertainty and releases the active handle instead of publishing completed", async () => {
    const f = await agentFixture();
    let created = 0;
    const service = new AgentRunService(
      f.runs,
      syntheticTransport(f.scope),
      () => {
        created++;
        return new FailedCleanup();
      },
    );
    try {
      service.start(f.run.id);
      const result = await service.wait(f.run.id);
      expect(result.run.status).toBe("uncertain");
      expect(result.run.lastError).toBe("host_cleanup_unconfirmed");
      expect((await service.wait(f.run.id)).run.status).toBe("uncertain");
      expect(() => service.start(f.run.id)).toThrow();
      expect(created).toBe(1);
    } finally {
      service.close();
      await f.close();
    }
  });
  it("does not publish success until asynchronous disposal finishes", async () => {
    const f = await agentFixture();
    let entered: () => void = () => {
        /* Promise constructor replaces this synchronously. */
      },
      release: () => void = () => {
        /* Promise constructor replaces this synchronously. */
      };
    const disposing = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    class DelayedCleanup extends PiRuntimeAdapter {
      override async dispose() {
        entered();
        await gate;
        super.dispose();
      }
    }
    const service = new AgentRunService(
      f.runs,
      syntheticTransport(f.scope),
      () => new DelayedCleanup(),
    );
    try {
      service.start(f.run.id);
      await disposing;
      expect(f.runs.read(f.run.id).status).toBe("running");
      release();
      expect((await service.wait(f.run.id)).run.status).toBe("completed");
    } finally {
      release();
      service.close();
      await f.close();
    }
  });
});

import {
  TEAM_TOOLS,
  openResearchDeliberationKernel,
  type AgentScope,
} from "@sestina/core";
import { syntheticTeamTransport } from "./synthetic-team.js";

describe("cleanup failure cannot be cancelled into a resumable state", () => {
  it("waits for cancellation cleanup, records failure, and repeated stop never launches another runtime", async () => {
    const f = await agentFixture();
    let entered: () => void = () => {
        /* Promise constructor replaces this synchronously. */
      },
      release: () => void = () => {
        /* Promise constructor replaces this synchronously. */
      },
      created = 0,
      disposed = 0;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const work = new Promise<void>((resolve) => {
      release = resolve;
    });
    class CancelledCleanup extends PiRuntimeAdapter {
      override async start() {
        entered();
        await work;
      }
      override cancel() {
        release();
        return { status: "requested" as const };
      }
      override dispose(): Promise<void> {
        disposed++;
        return Promise.reject(
          Object.assign(new Error("cleanup denied"), {
            code: "host_cleanup_failed",
          }),
        );
      }
    }
    const service = new AgentRunService(
      f.runs,
      syntheticTransport(f.scope),
      () => {
        created++;
        return new CancelledCleanup();
      },
    );
    try {
      service.start(f.run.id);
      await started;
      const first = service.stop(f.run.id, "cancel");
      const second = service.stop(f.run.id, "cancel");
      expect(second.runEpoch).toBe(first.runEpoch);
      const result = await service.wait(f.run.id);
      expect(result.run.status).toBe("uncertain");
      expect(result.run.lastError).toBe("host_cleanup_failed");
      service.stop(f.run.id, "pause");
      expect(f.runs.read(f.run.id).status).toBe("uncertain");
      expect(() => service.start(f.run.id)).toThrow("operation_unknown");
      expect(created).toBe(1);
      expect(disposed).toBe(1);
    } finally {
      release();
      service.close();
      await f.close();
    }
  });

  it("collects team disposal failure before the parent can publish completion", async () => {
    const f = await agentFixture();
    let created = 0;
    const scope: AgentScope = {
      ...f.scope,
      collaboration: {
        schemaVersion: "1.0.0",
        mode: "parallel",
        participants: 3,
        depth: 1,
      },
      tools: [...f.scope.tools, ...TEAM_TOOLS],
      budget: { ...f.scope.budget, requests: 70, tools: 120, concurrency: 2 },
    };
    const run = f.runs.create({
      requestId: "cleanup-team",
      projectSessionId: "s",
      goal: "Synthetic cleanup verification",
      scope,
    });
    f.runs.approve(run.id, run.revision, "synthetic-user");
    const service = new AgentRunService(
      f.runs,
      syntheticTeamTransport(scope, []),
      () => {
        created++;
        return new FailedCleanup();
      },
    );
    try {
      service.start(run.id);
      const result = await service.wait(run.id);
      expect(result.run.status).toBe("uncertain");
      expect(result.run.lastError).toBe("host_cleanup_unconfirmed");
      const count = created;
      expect(() => service.start(run.id)).toThrow("operation_unknown");
      expect(created).toBe(count);
    } finally {
      service.close();
      await f.close();
    }
  });

  it("synchronous close records uncertainty before DB closure and async rejection does not write afterward", async () => {
    const f = await agentFixture();
    let started: () => void = () => {
        /* Promise constructor replaces this synchronously. */
      },
      release: () => void = () => {
        /* Promise constructor replaces this synchronously. */
      },
      rejectCleanup: (e: Error) => void = () => {
        /* Promise constructor replaces this synchronously. */
      };
    const startedPromise = new Promise<void>((resolve) => {
      started = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const cleanup = new Promise<void>((_resolve, reject) => {
      rejectCleanup = reject;
    });
    class ClosingRuntime extends PiRuntimeAdapter {
      override async start() {
        started();
        await gate;
      }
      override dispose() {
        release();
        return cleanup;
      }
    }
    const service = new AgentRunService(
      f.runs,
      syntheticTransport(f.scope),
      () => new ClosingRuntime(),
    );
    try {
      service.start(f.run.id);
      await startedPromise;
      service.close();
      expect(f.runs.read(f.run.id).status).toBe("uncertain");
      expect(f.runs.read(f.run.id).lastError).toBe("host_cleanup_unconfirmed");
      const settle = vi.spyOn(f.runs, "runtimeCleanupFailure");
      const finish = vi.spyOn(f.runs, "finishStop");
      f.k.close();
      rejectCleanup(new Error("delayed synthetic cleanup failure"));
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(settle).not.toHaveBeenCalled();
      expect(finish).not.toHaveBeenCalled();
      const reopened = await openResearchDeliberationKernel(f.root, f.options);
      try {
        const runs = await reopened.agentRuns(f.cap);
        expect(runs.read(f.run.id).lastError).toBe("host_cleanup_unconfirmed");
        expect(() => runs.claim(f.run.id, "must-not-restart")).toThrow(
          "operation_unknown",
        );
      } finally {
        reopened.close();
      }
    } finally {
      release();
      rejectCleanup(new Error("cleanup"));
      await f.close();
    }
  });
});

describe("cleanup fence ownership", () => {
  it("cannot taint a newer coordinator with an older cleanup failure", async () => {
    const f = await agentFixture();
    try {
      const original = f.runs.claim(f.run.id, "original");
      f.runs.stop(f.run.id, "pause");
      f.runs.finishStop(f.run.id);
      const current = f.runs.claim(f.run.id, "replacement");
      f.runs.runtimeCleanupFailure(
        f.run.id,
        original.runEpoch,
        "host_cleanup_unconfirmed",
      );
      expect(f.runs.read(f.run.id).status).toBe("running");
      expect(f.runs.read(f.run.id).activeCoordinatorId).toBe(
        current.coordinatorId,
      );
      expect(f.runs.read(f.run.id).lastError).toBeNull();
      f.runs.stop(f.run.id, "cancel");
      f.runs.finishStop(f.run.id);
    } finally {
      await f.close();
    }
  });
  it("supports pause followed by cancel while awaiting owned cleanup", async () => {
    const f = await agentFixture();
    let entered: () => void = () => {
        /* Promise constructor replaces this synchronously. */
      },
      release: () => void = () => {
        /* Promise constructor replaces this synchronously. */
      };
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    class PendingRuntime extends PiRuntimeAdapter {
      override async start() {
        entered();
        await gate;
      }
      override cancel() {
        release();
        return { status: "requested" as const };
      }
    }
    const service = new AgentRunService(
      f.runs,
      syntheticTransport(f.scope),
      () => new PendingRuntime(),
    );
    try {
      service.start(f.run.id);
      await started;
      service.stop(f.run.id, "pause");
      service.stop(f.run.id, "cancel");
      expect((await service.wait(f.run.id)).run.status).toBe("cancelled");
    } finally {
      release();
      service.close();
      await f.close();
    }
  });
});

describe("known usage does not settle an unknown execution", () => {
  for (const completion of ["unknown", "settled"] as const) {
    it(`retains known tokens and ${completion === "unknown" ? "marks" : "clears"} usage uncertainty for ${completion} attempts`, async () => {
      const f = await agentFixture();
      try {
        const fence = f.runs.claim(f.run.id, "usage-owner");
        const attempt = f.runs.reserve(
          fence,
          "usage-attempt",
          "host",
          { purpose: "synthetic-host-usage" },
          [],
        );
        f.runs.dispatch(fence, attempt.id);
        f.runs.sent(fence, attempt.id);
        f.runs.usage(f.run.id, {
          id: "observed-usage",
          attemptId: attempt.id,
          hostSessionId: "synthetic-session",
          windowId: "synthetic-session",
          sequence: 1,
          mode: "cumulative",
          tokens: 320,
        });
        if (completion === "unknown")
          f.runs.observe(fence, attempt.id, null, "host_request_failed", false);
        else {
          f.runs.observe(fence, attempt.id, { text: "synthetic completed" });
          f.runs.settle(f.run.id, attempt.id);
        }
        const budget = f.runs.budget(f.run.id);
        expect(budget.knownTokens).toBe(320);
        expect(budget.usageUnknown).toBe(completion === "unknown");
        expect(budget.unknownRequests).toBe(completion === "unknown" ? 1 : 0);
        expect(budget.requests).toBe(1);
        expect(budget.reservedOutputTokens).toBe(f.scope.budget.outputTokens);
      } finally {
        await f.close();
      }
    });
  }
});
