import type { Message } from "@earendil-works/pi-ai";
import type { RequestBroker } from "./request-broker.js";
import type { ToolBroker } from "./tool-broker.js";
export interface AgentCapability {
  support: "supported" | "unsupported" | "unknown";
  evidence: "documented" | "probed_synthetic" | "verified_local";
  version: string;
  testEvidence: string;
}
export type AgentCapabilities = Record<
  | "start"
  | "events"
  | "steer"
  | "cancel"
  | "resume"
  | "usage"
  | "permissions"
  | "arbitraryCode"
  | "hostLifecycle",
  AgentCapability
>;
export interface RuntimeContext {
  goal: string;
  materials: unknown;
  candidateRootHandle: string;
  messages: Message[];
  tools: ToolBroker;
  requests: RequestBroker;
  emit(event: {
    type: "public_text" | "tool_call" | "usage" | "end" | "error";
    text?: string;
    code?: string;
  }): Promise<void>;
  checkpoint(messages: Message[]): void;
  afterTool?(
    callId: string,
    name: string,
    error: boolean,
  ): "continue" | "pause";
}
export interface AgentRuntimeAdapter {
  describeCapabilities(): AgentCapabilities;
  start(context: RuntimeContext): Promise<void>;
  steer(): { status: "unsupported" };
  pause(): { status: "requested" };
  cancel(): { status: "requested" };
  resume(context: RuntimeContext): Promise<void>;
  dispose(): void | Promise<void>;
}
