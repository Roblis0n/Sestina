import { agentId } from "@sestina/core";
import {
  handoffCapabilities,
  assertExactHostSession,
} from "@sestina/application";
/** S05 adds real host adapters. This adapter exercises the handoff protocol only. */
export class FakeHostAdapter {
  readonly capabilities = handoffCapabilities();
  constructor(readonly hostSessionId: string) {
    agentId(hostSessionId);
  }
  cancel() {
    return { status: "unsupported" as const, externalStopped: false };
  }
  resume(hostSessionId: string) {
    assertExactHostSession(this.hostSessionId, hostSessionId);
    return { status: "unsupported" as const };
  }
}
