import { useEffect, useRef, useState } from "react";
import { researchRoomApi } from "../../api/client.js";
import { analysisTableJoinRunChoiceKey, decodeAnalysisTableJoinComparison, decodeAnalysisTableJoinResultChoices, type AnalysisTableJoinComparisonDto, type AnalysisTableJoinObservationGroupDto, type AnalysisTableJoinRunChoicesDto } from "../../api/analysis-table-join-dto.js";
import { decodeOpinionWorkspace, type OpinionWorkspaceDto } from "../../api/opinions-dto.js";
import { decodeResultsSources, type ResultsSourceDto } from "../../api/results-dto.js";
import type { DeliveryReplyDto, RevisionGroupObservationSelectionDto } from "../../api/revision-delivery-dto.js";
import { Button } from "../primitives/Button.js";

export function RevisionGroupObservationsSelection({ projectId, reply, en, onChange }: {
  projectId: string; reply: DeliveryReplyDto; en: boolean;
  onChange: (value: RevisionGroupObservationSelectionDto | undefined) => void;
}) {
  const say = (zh: string, english: string) => en ? english : zh;
  const [sources, setSources] = useState<ResultsSourceDto[]>([]);
  const [workspace, setWorkspace] = useState<OpinionWorkspaceDto>();
  const [response, setResponse] = useState("");
  const [oldId, setOldId] = useState("");
  const [newId, setNewId] = useState("");
  const [choices, setChoices] = useState<AnalysisTableJoinRunChoicesDto>();
  const [comparison, setComparison] = useState<AnalysisTableJoinComparisonDto>();
  const [group, setGroup] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const old = sources.find(source => source.sourceId === oldId);
  const next = choices?.candidates.find(choice => analysisTableJoinRunChoiceKey(choice) === newId && choice.status === "ready");
  const responses = workspace?.round.responses.flatMap(entry => entry.selected
    ? entry.itemIds.filter(itemId => reply.itemIds.includes(itemId)).map(itemId => ({ itemId, entry,
      summary: workspace.round.items.find(item => item.id === itemId)?.summary ?? itemId })) : []) ?? [];
  const selectedResponse = responses.find(value => JSON.stringify([value.itemId, value.entry.id]) === response);
  const groups = comparison?.rows.flatMap<AnalysisTableJoinObservationGroupDto>(value => value.kind === "group" && value.group !== null
    ? [{ kind: "group" as const, group: value.group }]
    : value.kind === "missing" ? [{ kind: "missing" as const, group: null }] : []) ?? [];
  const selectedGroup = groups.find(value => JSON.stringify(value) === group);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError("");
    void Promise.all([
      researchRoomApi.kernel(projectId, "workflow_results_sources", { input: {} }, decodeResultsSources, controller.signal),
      researchRoomApi.kernel(projectId, "workflow_opinions_read", { input: { candidateId: reply.roundCandidateId, draftId: reply.draftCandidateId } }, decodeOpinionWorkspace, controller.signal),
    ]).then(([result, opinion]) => {
      if (controller.signal.aborted) return;
      setSources(result.sources.filter(source => (result.localDescriptiveSourceIds ?? []).includes(source.sourceId) && source.status === "completed" && source.ref.sourceKind === "analysis-job" &&
        source.method.id === "descriptive-statistics" && source.method.version === "2.0.0"));
      setWorkspace(opinion);
    }).catch(() => { if (!controller.signal.aborted) setError(say("无法读取正式答复或已完成的 Run。", "Could not read the adopted reply or completed runs.")); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => { controller.abort(); };
  }, [projectId, reply.roundCandidateId, reply.draftCandidateId]);

  useEffect(() => {
    if (!old) return;
    const controller = new AbortController();
    setChoices(undefined); setLoading(true); setError("");
    void researchRoomApi.kernel(projectId, "workflow_table_join_result_choices", { input: { resultRef: old.ref } }, decodeAnalysisTableJoinResultChoices, controller.signal)
      .then(value => { if (!controller.signal.aborted) setChoices(value); })
      .catch(() => { if (!controller.signal.aborted) setError(say("无法核验该 Run 的兼容结果。", "Could not verify compatible results for this run.")); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => { controller.abort(); };
  }, [projectId, old]);

  useEffect(() => {
    onChangeRef.current(selectedResponse && old && next?.sourceRef && selectedGroup && comparison
      ? { itemId: selectedResponse.itemId, responseId: selectedResponse.entry.id, resultRef: old.ref, newSourceRef: next.sourceRef, group: selectedGroup }
      : undefined);
  }, [response, oldId, newId, group, comparison]);

  const loadGroups = async () => {
    if (!old || !next?.sourceRef) return;
    setLoading(true); setError(""); setComparison(undefined); setGroup("");
    try {
      const value = await researchRoomApi.kernel(projectId, "workflow_table_join_results_compare",
        { input: { resultRef: old.ref, newSourceRef: next.sourceRef } }, decodeAnalysisTableJoinComparison);
      if (value.differences.length) throw Error("relation_mismatch");
      setComparison(value);
    } catch { setError(say("所选两次 Run 无法比较，请重新选择。", "The selected runs cannot be compared. Choose again.")); }
    finally { setLoading(false); }
  };

  return <section aria-label={say("分组观测附件选择", "Group observation attachment selection")} data-testid="revision-group-observation-selection">
    <label>{say("要关联的正式答复", "Adopted response to associate")}
      <select data-testid="revision-observation-response" value={response} onChange={event => { setResponse(event.target.value); }}>
        <option value="">{say("选择答复", "Choose a response")}</option>
        {responses.map(value => <option key={`${value.itemId}:${value.entry.id}`} value={JSON.stringify([value.itemId, value.entry.id])}>
          {value.summary} · {value.entry.text.slice(0, 120)} · {value.entry.id}</option>)}
      </select>
    </label>
    <label>{say("前侧已完成 Run", "Earlier completed run")}
      <select data-testid="revision-observation-old-run" value={oldId} disabled={loading} onChange={event => { setOldId(event.target.value); setNewId(""); setComparison(undefined); setGroup(""); }}>
        <option value="">{say("选择前侧 Run", "Choose the earlier run")}</option>
        {sources.map(source => <option key={source.sourceId} value={source.sourceId}>{source.ref.runId} · {source.ref.output.name} · {source.ref.output.digest}</option>)}
      </select>
    </label>
    <label>{say("后侧兼容 Run", "Compatible later run")}
      <select data-testid="revision-observation-new-run" value={newId} onChange={event => { setNewId(event.target.value); setComparison(undefined); setGroup(""); }} disabled={!choices || loading}>
        <option value="">{say("选择后侧 Run", "Choose the later run")}</option>
        {choices?.candidates.filter(choice => choice.status === "ready" && choice.sourceRef).map(choice => <option key={analysisTableJoinRunChoiceKey(choice)} value={analysisTableJoinRunChoiceKey(choice)}>
          {choice.runId} · {say(`第 ${choice.reference.version} 版`, `Version ${choice.reference.version}`)} · {choice.sourceRef?.output.digest}</option>)}
      </select>
    </label>
    <Button type="button" variant="quiet" data-testid="revision-observation-load-groups" disabled={loading || !old || !next?.sourceRef} onClick={() => { void loadGroups(); }}>
      {say("读取可选分组", "Load available groups")}
    </Button>
    {comparison && <label>{say("附上的组", "Group to attach")}
      <select data-testid="revision-observation-group" value={group} onChange={event => { setGroup(event.target.value); }}>
        <option value="">{say("选择组", "Choose a group")}</option>
        {groups.map((value: AnalysisTableJoinObservationGroupDto) => <option key={JSON.stringify(value)} value={JSON.stringify(value)}>{value.group === null ? say("缺失分组", "Missing group") : value.group === "缺失分组" ? say("缺失分组（实际组名）", "缺失分组 (actual group name)") : value.group}</option>)}
      </select>
    </label>}
    {loading && <p role="status">{say("正在读取…", "Reading…")}</p>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
