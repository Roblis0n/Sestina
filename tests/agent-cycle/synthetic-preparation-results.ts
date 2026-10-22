import { strict as assert } from "node:assert";

type JsonObject = Record<string, unknown>;
interface ProtocolBody {
  messages: { role: string; content: string }[];
}

const object = (value: unknown): JsonObject | null =>
  value && typeof value === "object" && !Array.isArray(value)
    ? value as JsonObject
    : null;
const parseObject = (value: string): JsonObject | null => {
  try { return object(JSON.parse(value)); } catch { return null; }
};
/** Local fixture: only write after it has paged and validated the Kernel result. */
export function syntheticPreparationResultsReply(body: ProtocolBody) {
  const task = body.messages
    .filter((message) => message.role === "user")
    .map((message) => parseObject(message.content))
    .find((value) => Boolean(value?.workflow && value.materials));
  if (object(task?.workflow)?.kind !== "results_draft") return null;
  const workflow = object(task?.workflow), config = object(workflow?.config),
    selected = Array.isArray(config?.selectedSources)
      ? object(config.selectedSources[0])
      : null;
  assert.ok(selected?.sourceId);
  const ref = object(selected.ref), method = object(selected.method);
  assert.ok(ref && method);
  assert.equal(method.version, "2.0.0");
  const messages = body.messages
    .filter((message) => message.role === "tool")
    .map((message) => parseObject(message.content))
    .filter((value): value is JsonObject => Boolean(value));
  if (messages.some((value) => typeof value.candidateId === "string")) return null;
  const pages = messages
    .filter((value) => value.sourceId === selected.sourceId)
    .sort((a, b) => Number(a.offset ?? 0) - Number(b.offset ?? 0));
  let nextOffset = 0, raw = "";
  for (const page of pages) {
    assert.deepEqual(page.identity, ref);
    assert.equal(page.offset, nextOffset);
    assert.equal(typeof page.text, "string");
    raw += String(page.text);
    nextOffset = page.nextOffset === null ? -1 : Number(page.nextOffset);
    if (nextOffset === -1) break;
  }
  if (!pages.length || nextOffset !== -1) {
    return {
      id: `preparation-read-approved-output-${nextOffset === -1 ? 0 : nextOffset}`,
      name: "read_result",
      arguments: {
        sourceId: selected.sourceId,
        offset: nextOffset === -1 ? 0 : nextOffset,
        limit: 6000,
      },
    };
  }
  const envelope = parseObject(raw), statistics = object(envelope?.statistics) ?? envelope;
  assert.ok(statistics, "complete_kernel_result_statistics_missing");
  const duplicateRule = method.duplicates,
    keepAll = duplicateRule === "keep_all";
  assert.ok(keepAll || duplicateRule === "subject_group_value_keep_first");
  assert.deepEqual(
    {
      inputRows: statistics.inputRows,
      uniqueRows: statistics.uniqueRows,
      duplicateRows: statistics.duplicateRows,
      missingValueRows: statistics.missingValueRows,
      nonmissingRows: statistics.nonmissingRows,
      sum: statistics.sum,
      mean: statistics.mean,
      minimum: statistics.minimum,
      maximum: statistics.maximum,
      median: statistics.median,
      methodVersion: statistics.methodVersion,
    },
    keepAll
      ? { inputRows: 7, uniqueRows: 7, duplicateRows: 0, missingValueRows: 2, nonmissingRows: 5, sum: 7.75, mean: 1.55, minimum: -2, maximum: 3.25, median: 2.5, methodVersion: "2.0.0" }
      : { inputRows: 7, uniqueRows: 5, duplicateRows: 2, missingValueRows: 1, nonmissingRows: 4, sum: 5.25, mean: 1.3125, minimum: -2, maximum: 3.25, median: 2, methodVersion: "2.0.0" },
  );
  assert.equal(typeof statistics.sampleStandardDeviation, "number");
  assert.ok(Number.isFinite(Number(statistics.sampleStandardDeviation)));
  const groups = Array.isArray(statistics.groups) ? statistics.groups.map(object).filter((value): value is JsonObject => Boolean(value)) : [];
  assert.equal(groups.length, 3);
  assert.ok(groups.some((group) => group.group === null), "missing_group_bucket_must_be_read_as_its_own_bucket");
  const missingGroupBinding = (Array.isArray(config?.bindingCatalog) ? config.bindingCatalog : [])
    .map(object)
    .find((binding) => binding?.metric === "median" && binding.groupKind === "missing");
  assert.ok(missingGroupBinding, "Results must expose missing group distinctly from overall");

  const catalog = Array.isArray(config?.bindingCatalog) ? config.bindingCatalog.map(object).filter((value): value is JsonObject => Boolean(value)) : [],
    findBinding = (metric: string, group?: string | null, groupKind?: string) => {
      const result = catalog.find((binding) => binding.metric === metric && binding.group === (group ?? null) && (binding.groupKind ?? undefined) === groupKind);
      assert.ok(typeof result?.id === "string", `results_binding_missing:${metric}:${groupKind ?? group ?? "overall"}`);
      return result.id;
    },
    median = findBinding("median"), n = findBinding("nonmissingRows");
  const sourceId = selected.sourceId;
  assert.ok(typeof sourceId === "string");
  const result = {
      schemaVersion: "1.0.0",
      kind: "results_draft",
      workflowRevision: workflow?.revision,
      blocks: [
        {
          id: "observation-synthetic-statistics",
          kind: "observation",
          text: `For the selected preparation and duplicate rule, the overall median was {{result:${median}}} among {{result:${n}}} observed values. These are descriptive values from the approved execution.`,
          sourceIds: [sourceId],
        },
        {
          id: "interpretation-synthetic-boundary",
          kind: "interpretation",
          text: "This synthetic observation demonstrates the Results binding only. It does not establish causality, representativeness, or scientific suitability.",
          sourceIds: [sourceId],
        },
        {
          id: "limitations-synthetic-scope",
          kind: "limitations",
          text: "The result depends on the declared field mapping, NA missing marker, strict numeric conversion, and duplicate rule; no real research population is represented.",
          sourceIds: [sourceId],
        },
      ],
    };
  return {
    id: "preparation-save-results-candidate",
    name: "save_candidate",
    arguments: {
      name: "results-draft.json",
      text: JSON.stringify(result),
      rootHandle: String(task?.candidateRootHandle),
      sources: [],
    },
  };
}
