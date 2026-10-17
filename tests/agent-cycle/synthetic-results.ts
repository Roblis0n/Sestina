import { strict as assert } from "node:assert";

interface ResultsProtocolBody {
  messages: {
    role: string;
    content: string;
    tool_call_id?: string;
  }[];
}

interface WorkflowTask {
  workflow: {
    kind: string;
    revision: number;
    config: {
      bindingCatalog?: {
        id: string;
        sourceId: string;
        metric: string;
        group: string | null;
      }[];
      selectedSources?: {
        sourceId: string;
        ref: unknown;
        method: { duplicates: string };
      }[];
    };
  };
  candidateRootHandle: string;
}

interface ToolOutput {
  sourceId?: string;
  identity?: unknown;
  offset?: number;
  nextOffset?: number | null;
  text?: string;
  projection?: Record<string, unknown>;
  statistics?: Record<string, unknown>;
}

function parseJson(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function object(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function statisticsFrom(output: ToolOutput) {
  const nested =
    object(output.projection) ??
    object(output.statistics) ??
    (output.text ? parseJson(output.text) : null) ??
    null;
  return object(nested?.statistics) ?? nested;
}

/**
 * Local OpenAI-compatible protocol peer for the built Research Room acceptance
 * path. It waits until Pi has actually read the approved Kernel result before
 * producing a structured results_draft candidate. It never supplies the final
 * numbers in the initial response or substitutes for the approved Python run.
 */
export function resultsProtocolReply(body: ResultsProtocolBody) {
  const task = body.messages
    .filter((message) => message.role === "user")
    .map((message) => parseJson(message.content))
    .find((message) => Boolean(message?.workflow && message.materials)) as
    | (Record<string, unknown> & { workflow: WorkflowTask["workflow"] })
    | undefined;
  if (task?.workflow.kind !== "results_draft") return null;

  const workflow = task.workflow,
    selected = workflow.config.selectedSources?.[0];
  assert.ok(selected?.sourceId, "results_workflow_source_missing");
  const toolMessages = body.messages
    .filter((message) => message.role === "tool")
    .map((message) => parseJson(message.content))
    .filter((message): message is Record<string, unknown> => Boolean(message));
  if (toolMessages.some((message) => typeof message.candidateId === "string"))
    return null;
  const reads = toolMessages
    .filter((message) => message.sourceId === selected.sourceId)
    .map((message) => message as ToolOutput)
    .sort((left, right) => (left.offset ?? 0) - (right.offset ?? 0));
  for (const page of reads) assert.deepEqual(page.identity, selected.ref);
  let expectedOffset = 0,
    content = "";
  for (const page of reads) {
    assert.equal(page.offset, expectedOffset);
    assert.ok(typeof page.text === "string");
    content += page.text;
    expectedOffset = page.nextOffset ?? -1;
    if (expectedOffset === -1) break;
  }

  if (!reads.length || expectedOffset !== -1) {
    return {
      id: `results-read-approved-output-${expectedOffset === -1 ? 0 : expectedOffset}`,
      name: "read_result",
      arguments: {
        sourceId: selected.sourceId,
        offset: expectedOffset === -1 ? 0 : expectedOffset,
        limit: 512,
      },
    };
  }

  const read: ToolOutput = {
    sourceId: selected.sourceId,
    offset: 0,
    nextOffset: null,
    text: content,
  };
  const stats = statisticsFrom(read);
  assert.ok(stats, "read_result_statistics_missing");
  const duplicates = selected.method.duplicates;
  if (duplicates === "keep_all") {
    assert.deepEqual(
      {
        inputRows: stats.inputRows,
        uniqueRows: stats.uniqueRows,
        duplicateRows: stats.duplicateRows,
        missingValueRows: stats.missingValueRows,
        nonmissingRows: stats.nonmissingRows,
        sum: stats.sum,
        mean: stats.mean,
      },
      {
        inputRows: 6,
        uniqueRows: 6,
        duplicateRows: 0,
        missingValueRows: 1,
        nonmissingRows: 5,
        sum: 46,
        mean: 9.2,
      },
    );
  } else {
    assert.equal(duplicates, "subject_group_value_keep_first");
    assert.deepEqual(
      {
        inputRows: stats.inputRows,
        uniqueRows: stats.uniqueRows,
        duplicateRows: stats.duplicateRows,
        missingValueRows: stats.missingValueRows,
        nonmissingRows: stats.nonmissingRows,
        sum: stats.sum,
        mean: stats.mean,
      },
      {
        inputRows: 6,
        uniqueRows: 5,
        duplicateRows: 1,
        missingValueRows: 1,
        nonmissingRows: 4,
        sum: 36,
        mean: 9,
      },
    );
  }
  const groups = stats.groups;
  assert.ok(Array.isArray(groups), "read_result_groups_missing");
  assert.equal(groups.length, 2);
  const groupValues = groups.map((entry) => object(entry));
  assert.deepEqual(
    groupValues.map((entry) => ({ group: entry?.group, sum: entry?.sum })),
    duplicates === "keep_all"
      ? [
          { group: "A", sum: 6 },
          { group: "B", sum: 40 },
        ]
      : [
          { group: "A", sum: 6 },
          { group: "B", sum: 30 },
        ],
  );

  // The writing model can refer to values only by Kernel-created binding
  // tokens. The numbers themselves came from the complete read_result pages
  // above; this local peer never supplies or recalculates prose values.
  const catalog = workflow.config.bindingCatalog ?? [],
    binding = (metric: string) => {
      const match = catalog.find(
        (entry) =>
          entry.sourceId === selected.sourceId &&
          entry.metric === metric &&
          entry.group === null,
      );
      assert.ok(match?.id, `results_binding_missing:${metric}`);
      return match.id;
    },
    meanBinding = binding("mean"),
    nonmissingBinding = binding("nonmissingRows");
  assert.equal(stats.mean, duplicates === "keep_all" ? 9.2 : 9);
  assert.equal(
    stats.nonmissingRows,
    duplicates === "keep_all" ? 5 : 4,
  );

  const result = {
    schemaVersion: "1.0.0",
    kind: "results_draft",
    workflowRevision: workflow.revision,
    blocks: [
      {
        id: "observation-overall",
        kind: "observation",
        text: `Under the selected processing rules, the overall mean was {{result:${meanBinding}}} among {{result:${nonmissingBinding}}} observed values.`,
        sourceIds: [selected.sourceId],
      },
      {
        id: "interpretation-descriptive",
        kind: "interpretation",
        text: "This pattern describes the included records under the selected processing rules; it does not establish causality or population representativeness.",
        sourceIds: [selected.sourceId],
      },
      {
        id: "limitations-sample",
        kind: "limitations",
        text: "Interpretation remains limited by the selected sample, variable definitions, missing-value handling, and duplicate rule.",
        sourceIds: [selected.sourceId],
      },
    ],
  };
  return {
    id: "results-save-structured-candidate",
    name: "save_candidate",
    arguments: {
      name: "results-draft.json",
      text: JSON.stringify(result),
      rootHandle: String((task as Record<string, unknown>).candidateRootHandle),
      sources: [],
    },
  };
}
