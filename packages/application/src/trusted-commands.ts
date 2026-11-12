import { kernelHash, KernelFault } from "@sestina/core";
import type { KernelApplicationApi } from "./kernel-api.js";

export interface TrustedConfirmation {
  readonly action: string;
  readonly projectId: string;
  readonly snapshot: unknown;
  readonly bindingHash: string;
}
const sensitive = new Set([
  "workflow_register_mutate",
  "workflow_decide",
  "workflow_metadata_query",
  "commit",
  "start_attempt",
  "govern_memory",
  "forget_material",
  "privacy_cleanup",
  "enable_host_bridge",
  "agent_approve",
  "agent_analysis_approve",
  "agent_direction",
  "agent_handoff",
  "agent_host_connect",
]);

/** Main-owned user interaction. No serialized token or renderer claim grants authority. */
export class TrustedKernelCommands {
  #generation = 0;
  #pending = false;
  constructor(
    readonly api: KernelApplicationApi,
    private readonly confirm: (detail: TrustedConfirmation) => Promise<boolean>,
    private readonly now = Date.now,
  ) {}
  revoke() {
    this.#generation++;
  }
  async execute(input: unknown) {
    if (!input || typeof input !== "object" || Array.isArray(input))
      throw new KernelFault("invalid_record");
    const body = structuredClone(input) as Record<string, unknown>;
    if (typeof body.action !== "string")
      throw new KernelFault("invalid_record");
    // Reject authority-shaped additions before opening a dialog.
    if (
      ["actorId", "authority", "capability", "nonce"].some((key) =>
        Object.hasOwn(body, key),
      )
    )
      throw new KernelFault("authority_required");
    if (this.#pending) throw new Error("confirmation_in_progress");
    if (!sensitive.has(body.action)) return this.api.execute(body, true);
    const generation = this.#generation,
      session = this.api.status();
    if (
      session.projectId !== body.projectId ||
      session.sessionGeneration !== body.sessionGeneration
    )
      throw new Error("session_changed");
    const snapshot = async () => {
      const base = {
        projectId: body.projectId,
        sessionGeneration: body.sessionGeneration,
      };
      if (body.action === "agent_analysis_approve") {
        const input = body.input as { runId?: unknown; planId?: unknown };
        return { input, preview: await this.api.execute({ ...base, action: "agent_analysis_preview", input: { runId: input.runId, planId: input.planId } }, true) };
      }
      if(body.action==="workflow_register_mutate")return this.api.execute({...base,action:"workflow_register_preview",input:body.input},true);
      if(body.action==="workflow_decide")return this.api.execute({...base,action:"workflow_decision_preview",input:body.input},true);
      if(body.action==="workflow_metadata_query")return this.api.execute({...base,action:"workflow_metadata_preview",input:body.input},true);
      if(body.action==="agent_host_connect")return {input:body.input,purpose:"Read local Host version/help and isolated handshake; no model calls or existing session access"};
      if(["agent_approve","agent_direction","agent_handoff"].includes(String(body.action))) {const input=body.input as {runId?:unknown}|undefined;return {input,preview:await this.api.execute({...base,action:"agent_preview",input:{runId:input?.runId}},true)};}
      if (body.action === "forget_material") {
        const input = body.input as {artifactId?:unknown}|undefined;
        return { input, material: await this.api.execute({...base,action:"preview_forget_material",objectRef:{id:input?.artifactId}},true) };
      }
      if (body.action === "commit" || body.action === "start_attempt") {
        const read = await this.api.execute(
          { ...base, action: "read", reviewId: body.reviewId },
          true,
        );
        const manifest = await this.api.execute(
          { ...base, action: "manifest", reviewId: body.reviewId },
          true,
        );
        const sources: unknown[] = [];
        if (body.action === "commit" && read && typeof read === "object" && "review" in read) {
          const r = read.review as {effectDraft?: {payload?: Record<string, unknown>}};
          const p = r.effectDraft?.payload;
          if (p?.kind === "register_material" || p?.kind === "append_revision") sources.push(await this.api.execute({ ...base, action: "material_source", input: { candidateId: p.candidateId } }, true));
          const ref = (p?.issue as {sourceRef?: Record<string, unknown>} | undefined)?.sourceRef ?? (p?.evidence as {sourceRef?: Record<string, unknown>} | undefined)?.sourceRef;
          if (ref) sources.push(await this.api.execute({ ...base, action: "material_source", input: { artifactId: ref.artifactId, revisionId: ref.revisionId, fragmentId: ref.fragmentId } }, true));
        }
        return { read, manifest, sources };
      }
      if (body.action === "privacy_cleanup")
        return {
          copyAction: body.copyAction ?? "delete",
          plan: await this.api.execute(
            { ...base, action: "privacy_copy_preview" },
            true,
          ),
        };
      if (body.action === "govern_memory")
        return {
          memory: await this.api.execute({ ...base, action: "memory" }, true),
          input: body.input,
        };
      return {
        capability: "draft_and_status_only",
        expiresInMinutes: 10,
        restart: "disabled",
      };
    };
    this.#pending = true;
    try {
      const saved = await snapshot();
      const bindingHash = kernelHash({ session, body, saved });
      const expiresAt = this.now() + 60000;
      const accepted = await this.confirm(
        Object.freeze({
          action: body.action,
          projectId: String(body.projectId),
          snapshot: structuredClone(saved),
          bindingHash,
        }),
      );
      if (!accepted) throw new Error("confirmation_declined");
      if (
        generation !== this.#generation ||
        this.now() >= expiresAt ||
        kernelHash(this.api.status()) !== kernelHash(session)
      )
        throw new Error("confirmation_expired");
      if (
        kernelHash({ session, body, saved: await snapshot() }) !== bindingHash
      )
        throw new Error("confirmation_stale");
    } finally {
      this.#pending = false;
    }
    // Consume the grant in this invocation after releasing the dialog lock.
    // Provider I/O remains owned by the Kernel; reads and cancellation stay usable.
    return this.api.execute(
      {
        ...body,
        ...(["commit", "start_attempt", "privacy_cleanup", "agent_approve", "agent_analysis_approve", "agent_direction", "agent_handoff", "agent_host_connect", "workflow_decide", "workflow_metadata_query", "workflow_register_mutate"].includes(body.action)
          ? { confirmed: true }
          : {}),
      },
      true,
    );
  }
}
