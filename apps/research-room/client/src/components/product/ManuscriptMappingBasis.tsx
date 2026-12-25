import { useState } from "react";
import { researchRoomApi } from "../../api/client.js";
import { decodeAnalysisTableJoinComparison, type AnalysisTableJoinComparisonDto, type AnalysisTableJoinObservationGroupDto } from "../../api/analysis-table-join-dto.js";
import { decodeManuscriptMappingBasisRead, type ManuscriptMappingBasisReadDto } from "../../api/manuscript-mapping-basis-dto.js";
import type { ManuscriptAdoptionDto, ManuscriptBlockDto } from "../../api/manuscript-dto.js";
import { Button } from "../primitives/Button.js";
import { AnalysisTableJoinObservations, SourceRecord, type ObservationSelection } from "./AnalysisTableJoinObservations.js";
import { analysisTableJoinError } from "./AnalysisTableJoinPreview.js";

export function ManuscriptMappingBasis({ projectId, manuscriptId, block, adoption, en, busy, onNavigate }: {
  projectId: string;
  manuscriptId: string;
  block: ManuscriptBlockDto;
  adoption: ManuscriptAdoptionDto | null;
  en: boolean;
  busy: boolean;
  onNavigate: (href: string) => void;
}) {
  const say = (zh: string, english: string) => en ? english : zh;
  const [basis, setBasis] = useState<ManuscriptMappingBasisReadDto>();
  const [comparison, setComparison] = useState<AnalysisTableJoinComparisonDto>();
  const [source, setSource] = useState<ObservationSelection>();
  const [group, setGroup] = useState<AnalysisTableJoinObservationGroupDto>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown>();
  const [oldReference, newReference] = block.sourceRefs;
  const method = block.resultSources[0]?.method;
  if (block.kind !== "methods" || block.resultRefs.length !== 1 || block.resultSources.length !== 1 ||
      block.sourceRefs.length !== 2 || oldReference?.artifactId !== newReference?.artifactId ||
      oldReference?.revisionId === newReference?.revisionId || !method || typeof method !== "object" ||
      !("id" in method) || method.id !== "descriptive-statistics" || !("version" in method) || method.version !== "2.0.0" || !adoption) return null;
  const load = async () => {
    setLoading(true); setError(undefined); setSource(undefined); setGroup(undefined);
    try {
      const found = await researchRoomApi.kernel(projectId, "manuscript_mapping_basis_read", {
        input: { manuscriptId, revisionId: adoption.revisionId, blockId: block.id },
      }, decodeManuscriptMappingBasisRead);
      const compared = await researchRoomApi.kernel(projectId, "workflow_table_join_results_compare", {
        input: { resultRef: found.oldSourceRef, newSourceRef: found.newSourceRef },
      }, decodeAnalysisTableJoinComparison);
      if (compared.differences.length || JSON.stringify(compared.old.sourceRef) !== JSON.stringify(found.oldSourceRef) ||
          JSON.stringify(compared.next.sourceRef) !== JSON.stringify(found.newSourceRef)) throw Error("source_changed");
      setBasis(found); setComparison(compared);
    } catch (failure) { setError(failure); }
    finally { setLoading(false); }
  };
  return <section className="manuscript-mapping-basis" data-testid="manuscript-mapping-basis">
    <Button type="button" variant="quiet" disabled={busy || loading} onClick={() => void load()}>
      {say("查看映射与观测依据", "View mapping and observation evidence")}
    </Button>
    {loading && <p role="status">{say("正在核对原稿、运行输出和准备记录。", "Checking the manuscript, run output and preparation records.")}</p>}
    {error !== undefined && <p role="alert">{analysisTableJoinError(error, en)}</p>}
    {basis && comparison && <div>
      <p>{say("稿件版本", "Manuscript revision")} · {basis.version.revisionId} · {say("方法块", "Methods block")} · {basis.blockId}</p>
      <p>{say(`对照表第 ${comparison.old.reference.version} 版 → 第 ${comparison.next.reference.version} 版`, `Reference table version ${comparison.old.reference.version} → version ${comparison.next.reference.version}`)}</p>
      <p>{say("本次确切输出", "Exact output")} · Run {basis.newSourceRef.runId} · {basis.newSourceRef.output.name} · {basis.newSourceRef.output.digest}</p>
      <Button type="button" variant="quiet" onClick={() => { onNavigate(`/project/tasks?run=${encodeURIComponent(basis.newSourceRef.runId)}`); }}>
        {say("打开本次运行和准备记录", "Open this run and preparation records")}
      </Button>
      {basis.changes.length === 0 && <p>{say("没有可显示的映射变更。", "There are no mapping changes to show.")}</p>}
      {basis.changes.map(change => <article key={change.key} data-testid="manuscript-mapping-change">
        <h4>{change.key} · {change.before ?? say("未匹配", "No match")} → {change.after ?? say("未匹配", "No match")}</h4>
        <p>{say(`第 ${change.oldReference.version} 版`, `Version ${change.oldReference.version}`)} · {change.oldReference.record === null
          ? say("查无匹配", "No matching record") : <Button type="button" variant="quiet" onClick={() => { if (change.oldReference.record !== null) setSource({ side: "old", table: "reference", record: change.oldReference.record }); }}>{say(`打开对照记录 ${change.oldReference.record}`, `Open reference record ${change.oldReference.record}`)}</Button>}</p>
        <p>{say(`第 ${change.newReference.version} 版`, `Version ${change.newReference.version}`)} · {change.newReference.record === null
          ? say("查无匹配", "No matching record") : <Button type="button" variant="quiet" onClick={() => { if (change.newReference.record !== null) setSource({ side: "next", table: "reference", record: change.newReference.record }); }}>{say(`打开对照记录 ${change.newReference.record}`, `Open reference record ${change.newReference.record}`)}</Button>}</p>
        {change.observations.length === 0 && <p>{say("观测表没有使用该键的记录。", "No observation uses this key.")}</p>}
        {change.observations.map(item => <div key={item.observation.record} data-testid="manuscript-mapping-observation">
          <p>{say(`观测数据记录 ${item.observation.record}`, `Observation data record ${item.observation.record}`)}
            {item.observation.csvLine !== null && ` · ${say(`CSV 物理行 ${item.observation.csvLine}（含表头）`, `CSV physical line ${item.observation.csvLine} including header`)}`}
            {` · ${say("数值", "Value")} ${item.observation.value ?? say("缺失", "missing")} · ${say("分组", "Group")} ${item.observation.group ?? say("缺失", "missing")}`}</p>
          <p>{item.observation.status === "included" ? say("实际计入本次该组均值", "Included in this run's group mean")
            : item.observation.status === "missing_value" ? say("数值缺失，未计入均值", "Missing value, excluded from the mean")
              : say("重复记录已排除，未计入均值", "Duplicate excluded from the mean")}</p>
          <Button type="button" variant="quiet" onClick={() => { setSource({ side: "next", table: "observation", record: item.observation.record }); }}>{say("打开观测原始记录", "Open original observation")}</Button>
          <Button type="button" variant="quiet" onClick={() => { setGroup(item.observation.group === null ? { kind: "missing", group: null } : { kind: "group", group: item.observation.group }); }}>{say("查看两次运行的本组观测", "View group observations in both runs")}</Button>
        </div>)}
      </article>)}
      {source && <SourceRecord projectId={projectId} en={en} comparison={comparison} selection={source} onClose={() => { setSource(undefined); }} />}
      {group && <AnalysisTableJoinObservations projectId={projectId} en={en} comparison={comparison} group={group} onClose={() => { setGroup(undefined); }} />}
    </div>}
  </section>;
}
