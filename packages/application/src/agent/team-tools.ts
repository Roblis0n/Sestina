import { Type } from "typebox";
export const TEAM_TOOL_DEFINITIONS = [
  {
    name: "assign_task",
    description:
      "Coordinator only: assign a one-level worker task inside the approved goal. Choose source subsets, dependencies and a request cap. Set analysisOwner true for exactly one delegated task when the parent Run has explicitly enabled team analysis; that owner may propose and execute the approved plan. Dependent reviewers may receive read_analysis only. Worker tools should include read_source, submit_opinion, send_message, read_messages, read_candidate, yield_task and complete_task. No new authority or budget is granted.",
    parameters: Type.Object(
      {
        taskId: Type.String(),
        analysisOwner: Type.Optional(Type.Boolean()),
        purpose: Type.String(),
        expectedOutput: Type.Literal("opinion"),
        dependsOn: Type.Array(Type.String()),
        materials: Type.Array(Type.Unknown()),
        tools: Type.Array(Type.String()),
        requestLimit: Type.Integer({ minimum: 1 }),
        priority: Type.Integer({ minimum: 0, maximum: 100 }),
      },
      { additionalProperties: false },
    ),
  },
  {
    name: "send_message",
    description:
      "Send a directed public question, critique, evidence, result, progress or escalation. Sender identity is provided by Sestina. Source keys must have been read. Route missing permissions to coordinator as escalation; only the user may authorize them.",
    parameters: Type.Object(
      {
        recipientId: Type.String(),
        kind: Type.Union(
          [
            "question",
            "evidence",
            "critique",
            "progress",
            "result",
            "escalation",
          ].map((k) => Type.Literal(k)),
        ),
        body: Type.String(),
        sources: Type.Array(Type.String()),
        replyTo: Type.Union([Type.String(), Type.Null()]),
        disputeId: Type.Union([Type.String(), Type.Null()]),
      },
      { additionalProperties: false },
    ),
  },
  {
    name: "read_messages",
    description:
      "Read your directed inbox. Independent first-round opinions remain hidden until all workers save their initial opinion. Empty inbox is not permission to invent replies.",
    parameters: Type.Object({}, { additionalProperties: false }),
  },
  {
    name: "read_candidate",
    description:
      "Read a located candidate shared within your approved material and recipient scope. Prior goal candidates and independent first-round opinions are not available.",
    parameters: Type.Object(
      {
        candidateId: Type.String(),
        offset: Type.Optional(Type.Integer({ minimum: 0 })),
        limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 12000 })),
      },
      { additionalProperties: false },
    ),
  },
  {
    name: "yield_task",
    description:
      "Yield execution while waiting for worker results, directed messages or a user decision. Do not poll by repeated model requests. Finish initial independent opinion with complete_task to release the disclosure barrier.",
    parameters: Type.Object(
      {
        waiting: Type.Union([
          Type.Literal("messages"),
          Type.Literal("dependencies"),
          Type.Literal("user"),
        ]),
      },
      { additionalProperties: false },
    ),
  },
  {
    name: "complete_task",
    description:
      "Finish your output contract after saving a source-linked Markdown opinion. Worker completion does not finish the Run. Coordinator completes only after all workers and required deliverables; retain reasonable disagreement instead of seeking consensus.",
    parameters: Type.Object({}, { additionalProperties: false }),
  },
];
