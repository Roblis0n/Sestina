import type {
  ManagedAgentTransport,
  AgentResponse,
} from "@sestina/application";
import type { AgentScope } from "@sestina/core";
/** Synthetic model only: execution, tool reads, routing and persistence are production. */
export function syntheticTeamTransport(
  scope: AgentScope,
  observations: string[] = [],
  awaitDirection = false,
): ManagedAgentTransport {
  return {
    identity: async () => scope.provider,
    send: async (body, _identity, signal, beforeWrite, onSent) => {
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
      let context = request.messages.filter((m) => m.role === "user")
        .map((m) => JSON.parse(m.content))
        .findLast((value) => value.execution ||
          (typeof value.goal === "string" && value.goal.startsWith("{") &&
            JSON.parse(value.goal).execution));
      if (!context) throw Error("synthetic_team_context_missing");
      if (typeof context.goal === "string" && context.goal.startsWith("{"))
        context = { ...context, ...JSON.parse(context.goal) };
      const names = new Map(
        request.messages.flatMap((m) =>
          (m.tool_calls ?? []).map((c) => [c.id, c.function.name] as const),
        ),
      );
      const results = request.messages
        .filter((m) => m.role === "tool")
        .map((m) => ({
          name: names.get(m.tool_call_id!),
          value: JSON.parse(m.content),
        }));
      const count = (name: string) =>
        results.filter((r) => r.name === name).length;
      const agent = context.execution.agentId as string,
        coordinator = agent === "coordinator";
      const m =
          scope.materials[
            agent === "worker:b" && scope.materials.length > 1 ? 1 : 0
          ]!,
        readArgs = {
          artifactId: m.artifactId,
          revisionId: m.revisionId,
          fragmentId: m.fragmentIds[0]!,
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
      const read = results.find((r) => r.name === "read_source")?.value;
      const received = results
        .filter((r) => r.name === "read_messages")
        .flatMap((r) => r.value);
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
            requestLimit: Math.min(scope.budget?.requests ?? 18,18),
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
            sources: read ? [read.sourceKey] : [],
            replyTo: null,
            disputeId: "causal-claim",
          });
      } else if (!coordinator && !read) call("read_source", readArgs);
      else if (!coordinator && context.execution.mode === "independent" && received.length && !count("source_statistics")) call("source_statistics", { artifactId: m.artifactId, revisionId: m.revisionId, fragmentId: m.fragmentIds[0]! });
      else if (!coordinator && context.execution.mode === "independent" && received.length && !count("send_message")) call("send_message", { recipientId: received[0].from, kind: "critique", body: agent === "worker:a" ? "Source A supports an observed association; the located statistics cannot establish causation. The interpretation remains unresolved." : "Source B flags selection bias; generalization remains insufficient and the interpretation unresolved.", sources: [read.sourceKey], replyTo: received[0].id, disputeId: "causal-claim" });
      else if (
        !coordinator &&
        context.execution.mode !== "independent" &&
        !count("send_message")
      )
        call("send_message", {
          recipientId: agent === "worker:a" ? "worker:b" : "worker:a",
          kind: "question",
          body: "Does the observed correlation establish causation? Please check the limitation.",
          sources: [read.sourceKey],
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
        const question = results.find((r) => r.name === "read_messages")
          ?.value?.[0];
        call("send_message", {
          recipientId: question?.from ?? "coordinator",
          kind: "critique",
          body: "The located text is observational. A causal interpretation remains unsupported; retain the associational interpretation.",
          sources: [read.sourceKey],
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
          sources: [read.sourceKey],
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
      else if (!count("submit_opinion") || (!coordinator && context.execution.mode === "independent" && count("send_message") > 0 && count("submit_opinion") < 2))
        call("submit_opinion", {
          name: coordinator ? "汇总候选.md" : `核查${agent.slice(-1)}-${count("submit_opinion")}.md`,
          text: `# Synthetic candidate\n\n${read.text}\n\nSource: ${read.sourceKey}\n\n${coordinator ? results.filter(r => r.name === "read_candidate").map(r => r.value.text).join("\n\n") + "\n\nUnresolved disagreement: worker:a retains a partially supported association; worker:b finds generalization insufficient because of selection bias. No consensus is required; the causal interpretation remains unresolved." : agent === "worker:a" ? "The observed association is partially supported by this source. Causation remains unresolved." : "Selection bias leaves generalization insufficient. The associational interpretation remains unresolved."}`,
          rootHandle: scope.candidateRootHandle,
          sources: [...new Set([read.sourceKey, ...(coordinator ? results.filter(r => r.name === "read_candidate").flatMap(r => (r.value.sources ?? []).map((s: {artifactId: string; revisionId: string; fragmentId: string}) => `${s.artifactId}:${s.revisionId}:${s.fragmentId}`)) : [])])],
          verdict: agent === "worker:a" ? "partially_supported" : "insufficient",
          publicReason: agent === "worker:a" ? "The observed association is supported, with no randomized causal evidence." : coordinator ? "The located worker findings disagree on the extent of support; both alternatives remain available to the user." : "The located comparison leaves selection bias and generalization unresolved.",
        });
      else if (!coordinator && awaitDirection)
        call("yield_task", { waiting: "user" });
      else call("complete_task");
      return {
        text: "Synthetic model response for production collaboration validation.",
        calls,
        finish: "toolUse",
        tokens: 12,
      };
    },
  };
}
