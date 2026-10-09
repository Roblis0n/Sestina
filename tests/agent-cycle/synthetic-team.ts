import type {
  ManagedAgentTransport,
  AgentResponse,
} from "@sestina/application";
import type { AgentScope } from "@sestina/core";
interface SyntheticTeamContext {
  execution: { agentId: string; mode: string };
  tasks: { agentId: string; state: string; outputs: string[] }[];
  pendingMessageIds?: string[];
}
interface SyntheticEnvelope {
  goal?: string;
  execution?: SyntheticTeamContext["execution"];
}
interface SyntheticMessage {
  id: string;
  from: string;
}
interface SyntheticRead {
  text: string;
  sourceKey: string;
}
interface SyntheticCandidate {
  text: string;
  sources?: { artifactId: string; revisionId: string; fragmentId: string }[];
}
/** Synthetic model only: execution, tool reads, routing and persistence are production. */
export function syntheticTeamTransport(
  scope: AgentScope,
  observations: string[] = [],
  awaitDirection = false,
): ManagedAgentTransport {
  return {
    identity: () => Promise.resolve(scope.provider),
    send: (body, _identity, signal, beforeWrite, onSent) => {
      signal.throwIfAborted();
      beforeWrite();
      onSent();
      observations.push(body);
      const request = JSON.parse(body) as {
        messages: {
          role: string;
          content: string;
          tool_call_id?: string;
          tool_calls?: { id: string; function: { name: string } }[];
        }[];
      };
      // A source-bound researchContext may follow the task message. Select the
      // latest actual team projection rather than relying on message position.
      const envelope = request.messages
        .filter((m) => m.role === "user")
        .map((m) => JSON.parse(m.content) as SyntheticEnvelope)
        .findLast(
          (value) =>
            value.execution !== undefined ||
            (typeof value.goal === "string" &&
              value.goal.startsWith("{") &&
              (JSON.parse(value.goal) as SyntheticEnvelope).execution !==
                undefined),
        );
      if (!envelope) throw Error("synthetic_team_context_missing");
      const context = (
        typeof envelope.goal === "string" && envelope.goal.startsWith("{")
          ? {
              ...envelope,
              ...(JSON.parse(envelope.goal) as SyntheticTeamContext),
            }
          : envelope
      ) as SyntheticTeamContext;
      const names = new Map(
        request.messages.flatMap((m) =>
          (m.tool_calls ?? []).map((c) => [c.id, c.function.name] as const),
        ),
      );
      const results = request.messages
        .filter((m) => m.role === "tool")
        .map((m) => ({
          name: names.get(m.tool_call_id ?? ""),
          value: JSON.parse(m.content) as unknown,
        }));
      const count = (name: string) =>
        results.filter((r) => r.name === name).length;
      const agent = context.execution.agentId,
        coordinator = agent === "coordinator";
      const m =
        scope.materials[
          agent === "worker:b" && scope.materials.length > 1 ? 1 : 0
        ];
      if (!m?.fragmentIds[0]) throw Error("synthetic_material_missing");
      const fragmentId = m.fragmentIds[0];
      const readArgs = {
        artifactId: m.artifactId,
        revisionId: m.revisionId,
        fragmentId,
        offset: 0,
        limit: 6000,
      };
      const calls: AgentResponse["calls"] = [];
      const call = (name: string, args: Record<string, unknown> = {}) =>
        calls.push({
          id: `${name}-${count(name)}-${calls.length}`,
          name,
          arguments: args as AgentResponse["calls"][number]["arguments"],
        });
      const read = results.find((r) => r.name === "read_source")?.value as
        SyntheticRead | undefined;
      const sourceKey = () => {
        if (!read) throw Error("synthetic_source_read_missing");
        return read.sourceKey;
      };
      const received = results
        .filter((r) => r.name === "read_messages")
        .flatMap((r) => r.value as SyntheticMessage[]);
      const firstReceived = received[0];
      const unread = (context.pendingMessageIds ?? []).some(
        (id: string) => !received.some((m: { id: string }) => m.id === id),
      );
      if (unread) call("read_messages");
      else if (coordinator && !count("assign_task")) {
        for (const taskId of ["a", "b"])
          call("assign_task", {
            taskId,
            purpose: `Check evidence ${taskId}`,
            expectedOutput: "opinion",
            dependsOn: [],
            // Directed prose is source-bound: recipient scopes must cover the sender context.
            // Both workers may receive the approved discussion sources; their initial reads differ.
            materials: scope.materials,
            tools: scope.tools.filter((t) => t !== "assign_task"),
            requestLimit: Math.min(scope.budget.requests, 18),
            priority: 0,
          });
      } else if (
        coordinator &&
        (context.tasks.length < 3 ||
          !context.tasks
            .filter((t: { agentId: string }) => t.agentId !== "coordinator")
            .every((t: { state: string }) => t.state === "completed"))
      ) {
        if (count("read_messages") <= count("yield_task"))
          call("read_messages");
        else call("yield_task", { waiting: "dependencies" });
      } else if (
        coordinator &&
        context.execution.mode === "independent" &&
        !count("send_message")
      ) {
        for (const to of ["worker:a", "worker:b"])
          call("send_message", {
            recipientId: to,
            kind: "question",
            body: "Initial opinions are now disclosed. Check whether the source supports a causal interpretation.",
            sources: read ? [sourceKey()] : [],
            replyTo: null,
            disputeId: "causal-claim",
          });
      } else if (!coordinator && !read) call("read_source", readArgs);
      else if (
        !coordinator &&
        context.execution.mode === "independent" &&
        firstReceived !== undefined &&
        !count("source_statistics")
      )
        call("source_statistics", {
          artifactId: m.artifactId,
          revisionId: m.revisionId,
          fragmentId,
        });
      else if (
        !coordinator &&
        context.execution.mode === "independent" &&
        firstReceived !== undefined &&
        !count("send_message")
      )
        call("send_message", {
          recipientId: firstReceived.from,
          kind: "critique",
          body:
            agent === "worker:a"
              ? "Source A supports an observed association; the located statistics cannot establish causation. The interpretation remains unresolved."
              : "Source B flags selection bias; generalization remains insufficient and the interpretation unresolved.",
          sources: [sourceKey()],
          replyTo: firstReceived.id,
          disputeId: "causal-claim",
        });
      else if (
        !coordinator &&
        context.execution.mode !== "independent" &&
        !count("send_message")
      )
        call("send_message", {
          recipientId: agent === "worker:a" ? "worker:b" : "worker:a",
          kind: "question",
          body: "Does the observed correlation establish causation? Please check the limitation.",
          sources: [sourceKey()],
          replyTo: null,
          disputeId: "causal-claim",
        });
      else if (
        !coordinator &&
        context.execution.mode !== "independent" &&
        !count("read_messages")
      )
        call("read_messages");
      else if (
        !coordinator &&
        context.execution.mode !== "independent" &&
        count("read_source") < 2
      )
        call("read_source", { ...readArgs, limit: 60 });
      else if (
        !coordinator &&
        context.execution.mode !== "independent" &&
        count("send_message") < 2
      ) {
        const questions = results.find((r) => r.name === "read_messages")
          ?.value as SyntheticMessage[] | undefined;
        const question = questions?.[0];
        call("send_message", {
          recipientId: question?.from ?? "coordinator",
          kind: "critique",
          body: "The located text is observational. A causal interpretation remains unsupported; retain the associational interpretation.",
          sources: [sourceKey()],
          replyTo: question?.id ?? null,
          disputeId: "causal-claim",
        });
      } else if (
        !coordinator &&
        context.execution.mode === "open" &&
        count("send_message") < 3
      )
        call("send_message", {
          recipientId: agent === "worker:a" ? "worker:b" : "worker:a",
          kind: "question",
          body: "A further counterexample: selection into tool use could explain the association. Preserve this unresolved alternative in the result.",
          sources: [sourceKey()],
          replyTo: null,
          disputeId: "selection-bias",
        });
      else if (coordinator && count("read_messages") <= count("yield_task"))
        call("read_messages");
      else if (coordinator && count("read_candidate") < 2) {
        const outputs = context.tasks
          .filter((t: { agentId: string }) => t.agentId !== "coordinator")
          .flatMap((t: { outputs: string[] }) => t.outputs.slice(-1));
        call("read_candidate", {
          candidateId: outputs[count("read_candidate")],
        });
      } else if (!read) call("read_source", readArgs);
      else if (
        !count("submit_opinion") ||
        (!coordinator &&
          context.execution.mode === "independent" &&
          count("send_message") > 0 &&
          count("submit_opinion") < 2)
      )
        call("submit_opinion", {
          name: coordinator
            ? "汇总候选.md"
            : `核查${agent.slice(-1)}-${count("submit_opinion")}.md`,
          text: `# Synthetic candidate\n\n${read.text}\n\nSource: ${read.sourceKey}\n\n${
            coordinator
              ? results
                  .filter((r) => r.name === "read_candidate")
                  .map((r) => (r.value as SyntheticCandidate).text)
                  .join("\n\n") +
                "\n\nUnresolved disagreement: worker:a retains a partially supported association; worker:b finds generalization insufficient because of selection bias. No consensus is required; the causal interpretation remains unresolved."
              : agent === "worker:a"
                ? "The observed association is partially supported by this source. Causation remains unresolved."
                : "Selection bias leaves generalization insufficient. The associational interpretation remains unresolved."
          }`,
          rootHandle: scope.candidateRootHandle,
          sources: [
            ...new Set([
              sourceKey(),
              ...(coordinator
                ? results
                    .filter((r) => r.name === "read_candidate")
                    .flatMap((r) =>
                      ((r.value as SyntheticCandidate).sources ?? []).map(
                        (s: {
                          artifactId: string;
                          revisionId: string;
                          fragmentId: string;
                        }) => `${s.artifactId}:${s.revisionId}:${s.fragmentId}`,
                      ),
                    )
                : []),
            ]),
          ],
          verdict:
            agent === "worker:a" ? "partially_supported" : "insufficient",
          publicReason:
            agent === "worker:a"
              ? "The observed association is supported, with no randomized causal evidence."
              : coordinator
                ? "The located worker findings disagree on the extent of support; both alternatives remain available to the user."
                : "The located comparison leaves selection bias and generalization unresolved.",
        });
      else if (!coordinator && awaitDirection)
        call("yield_task", { waiting: "user" });
      else call("complete_task");
      return Promise.resolve({
        text: "Synthetic model response for production collaboration validation.",
        calls,
        finish: "toolUse",
        tokens: 12,
      });
    },
  };
}
