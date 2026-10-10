import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createKernelProject,
  openResearchDeliberationKernel,
  AGENT_TOOL_LIMITS,
  AGENT_DEFAULT_BUDGET,
  type AgentScope,
} from "@sestina/core";
import type {
  ManagedAgentTransport,
  AgentResponse,
} from "@sestina/application";
export async function agentFixture(outbound = true, materialText = "A survey observed a correlation in 120 participants. It did not randomize treatment and cannot establish causation.", materialName = "Source-A.md") {
  const root = await mkdtemp(join(tmpdir(), "sestina-agent-")),
    cap = Object.freeze({}),
    options = {
      resolveUser: (v: unknown) =>
        v === cap
          ? { kind: "user" as const, actorId: "synthetic-user" }
          : undefined,
    };
  await createKernelProject({
    projectPath: root,
    title: "Synthetic claim check",
    confirmed: true,
  });
  const k = await openResearchDeliberationKernel(root, options);
  const candidate = await k.intakeMaterial(
    {
      requestId: "source-a",
      name: materialName,
      mode: "text",
      text: materialText,
    },
    cap,
  );
  const review = k.createReview("Register synthetic source", cap),
    ready = await k.skipAssessment(review.id, review.version, cap),
    prepared = k.prepareEffect(
      ready.id,
      ready.version,
      {
        kind: "register_material",
        candidateId: candidate.id,
        reason: "Synthetic source",
      },
      cap,
    ),
    d = prepared.effectDraft!;
  k.commitEffect(
    prepared.id,
    prepared.version,
    d.previewHash,
    d.authorityCommandId!,
    cap,
  );
  const a = k.materials(cap).artifacts[0]!,
    materialSource = k.readMaterialSource(
      {
        artifactId: a.id,
        revisionId: a.activeRevisionId!,
      },
      cap,
    );
  const firstFragment = materialSource.fragments[0];
  if (!a.activeRevisionId || !firstFragment) throw Error("fixture_source_missing");
  const source = k.readMaterialSource({ artifactId: a.id, revisionId: a.activeRevisionId, fragmentId: firstFragment.id }, cap);
  const scope: AgentScope = {
    materials: [
      {
        artifactId: a.id,
        revisionId: a.activeRevisionId!,
        fragmentIds: materialSource.fragments.map(fragment => fragment.id),
        contentHash: source.material.parsed.digest,
        permissionVersion: source.material.privacyVersion,
        outbound,
      },
    ],
    tools: [
      "read_source",
      "source_statistics",
      "save_candidate",
      "submit_opinion",
    ],
    provider: {
      endpoint: "http://127.0.0.1:8123/v1/chat/completions",
      model: "synthetic",
      configGeneration: 1,
      credentialBinding: "none",
      locality: "local",
      maxOutputTokens: 4096,
      timeoutMs: 30000,
    },
    toolLimits: AGENT_TOOL_LIMITS,
    candidateRootHandle: "candidates",
    budget: { ...AGENT_DEFAULT_BUDGET },
    validUntil: new Date(Date.now() + 3600000).toISOString(),
  };
  const runs = await k.agentRuns(cap),
    run = runs.create({
      requestId: "task-1",
      projectSessionId: "session-1",
      goal: "Does this survey prove a causal effect?",
      scope,
    });
  runs.approve(run.id, run.revision, "synthetic-user");
  return {
    root,
    cap,
    k,
    options,
    runs,
    run,
    scope,
    source,
    close: async () => {
      k.close();
      await rm(root, { recursive: true, force: true });
    },
  };
}
export function syntheticTransport(
  scope: AgentScope,
  requests: string[] = [],
): ManagedAgentTransport {
  return {
    identity: async () => scope.provider,
    async send(body, _identity, signal, beforeWrite, onSent) {
      signal.throwIfAborted();
      await beforeWrite();
      onSent();
      requests.push(body);
      const v = JSON.parse(body) as {
        messages: { role: string; content: string }[];
      };
      const results = v.messages.filter((m) => m.role === "tool");
      let calls: AgentResponse["calls"] = [];
      if (!results.length) {
        const m = scope.materials[0]!;
        calls = [
          {
            id: "read-1",
            name: "read_source",
            arguments: {
              artifactId: m.artifactId,
              revisionId: m.revisionId,
              fragmentId: m.fragmentIds[0]!,
              offset: 0,
              limit: 6000,
            },
          },
        ];
      } else if (results.length === 1) {
        const read = JSON.parse(results[0]!.content);
        calls = [
          {
            id: "opinion-1",
            name: "submit_opinion",
            arguments: {
              name: "核查意见.md",
              text: `# Candidate claim check\n\nSource: ${read.sourceKey}\n\n${read.text}\n\nThe source cannot establish causation.`,
              rootHandle: scope.candidateRootHandle,
              sources: [read.sourceKey],
              verdict: "not_supported",
              publicReason:
                "The source explicitly reports observational evidence, not causation.",
            },
          },
        ];
      }
      return {
        text: calls.length
          ? "Checking the approved source."
          : "Candidate saved for user Review.",
        calls,
        finish: calls.length ? "toolUse" : "stop",
        tokens: 20,
      };
    },
  };
}
