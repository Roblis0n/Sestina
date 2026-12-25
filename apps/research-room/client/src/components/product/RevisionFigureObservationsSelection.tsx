import { useEffect, useState } from "react";
import { ResearchRoomApiError, researchRoomApi } from "../../api/client.js";
import { decodeFigureObservationChoices, decodeFigureObservationPreview, type FigureObservationChoiceDto, type RevisionFigureObservationSelectionDto } from "../../api/revision-delivery-dto.js";
import { FigureObservationsPreview } from "./RevisionDeliveryPreview.js";

const reasons: Record<string, [string, string]> = {
  figure_not_comparison: ["这幅图没有用于比较的两份冻结结果。", "This figure has no pair of frozen comparison results."],
  figure_has_no_supported_groups: ["这幅图没有可读取逐条观测的分组。", "This figure has no groups with readable observation records."],
  observation_sources_incompatible: ["图中的两份结果无法按同一份观测表逐条配对。", "The two figure results cannot be matched row by row to a shared observation table."],
  figure_group_not_found: ["冻结图版中找不到所选分组。", "The selected group was not found in the frozen figure."],
  figure_binding_changed: ["稿件引用的图版与冻结图形或输出不一致。", "The cited figure revision does not match the frozen figure or its outputs."],
  relation_mismatch: ["无法将稿件图块与唯一图版及两侧结果对应。", "The manuscript figure block could not be matched to one figure revision and its two results."],
  result_unproven: ["无法核对图版、两侧冻结输出或逐条纳入记录。", "The figure revision, frozen outputs or included records could not be verified."],
  material_unavailable: ["图版或两侧结果依赖的原始材料不可读取。", "The source materials required by the figure or its results could not be read."],
  source_changed: ["确切图源已变化，请重新选择稿件版本。", "The exact figure source changed. Select the manuscript revision again."],
  authority_required: ["无法核对稿件或图版的采纳记录。", "The manuscript or figure adoption could not be verified."],
  unsupported_schema: ["当前版本无法读取该图源的格式。", "This version cannot read the figure source format."],
};

export function RevisionFigureObservationsSelection({ projectId, manuscript, en, attached, inDeliveryPreview, onChange }: {
  projectId: string;
  manuscript: { manuscriptId: string; draftId: string; artifactId: string; revisionId: string };
  en: boolean;
  attached: boolean;
  inDeliveryPreview: boolean;
  onChange: (value: RevisionFigureObservationSelectionDto | undefined) => void;
}) {
  const { manuscriptId, draftId, artifactId, revisionId } = manuscript;
  const [figures, setFigures] = useState<FigureObservationChoiceDto[]>();
  const [blockId, setBlockId] = useState("");
  const [groupKey, setGroupKey] = useState("");
  const [preview, setPreview] = useState<ReturnType<typeof decodeFigureObservationPreview>>();
  const [error, setError] = useState<string>();
  const say = (zh: string, english: string) => en ? english : zh;
  const figureName = (number: number) => en ? `Figure ${number}` : `图 ${number}`;
  const selected = figures?.find(figure => figure.blockId === blockId);
  const group = selected?.status === "ready" ? selected.groups.find(option => JSON.stringify(option.group) === groupKey)?.group : undefined;
  const loading = !error && (!figures || Boolean(group && !preview));
  const showReason = (code: string) => reasons[code]?.[en ? 1 : 0] ??
    say(`无法核对稿件图块与确切的观测来源（${code}）。`, `Could not verify the manuscript figure block and its exact observation sources (${code}).`);
  const failureCode = (failure: unknown) => failure instanceof ResearchRoomApiError
    ? failure.reasons.find(reason => Object.hasOwn(reasons, reason)) ?? failure.code : "result_unproven";

  useEffect(() => {
    const controller = new AbortController();
    void researchRoomApi.kernel(projectId, "manuscript_figure_observation_choices", {
      input: { manuscriptId, draftId, artifactId, revisionId },
    }, decodeFigureObservationChoices, controller.signal).then(value => {
      if (!controller.signal.aborted) setFigures(value.figures);
    }).catch((failure: unknown) => { if (!controller.signal.aborted) setError(failureCode(failure)); });
    return () => { controller.abort(); };
  }, [projectId, manuscriptId, draftId, artifactId, revisionId]);

  useEffect(() => {
    if (!group) return;
    const controller = new AbortController();
    void researchRoomApi.kernel(projectId, "manuscript_figure_observation_preview", {
      input: { manuscriptId, draftId, artifactId, revisionId, blockId, group },
    }, decodeFigureObservationPreview, controller.signal).then(value => {
      if (value.source.manuscript.revisionId !== revisionId || value.source.blockId !== blockId ||
        value.details.group.kind !== group.kind || value.details.group.group !== group.group) throw Error("relation_mismatch");
      if (!controller.signal.aborted) setPreview(value);
    }).catch((failure: unknown) => { if (!controller.signal.aborted) setError(failureCode(failure)); });
    return () => { controller.abort(); };
  }, [projectId, manuscriptId, draftId, artifactId, revisionId, blockId, group]);

  const clearSelection = () => {
    if (attached) onChange(undefined);
    setPreview(undefined);
    setError(undefined);
  };
  return <section aria-label={say("稿件图的分组观测", "Manuscript figure group observations")}>
    {figures?.length ? <label>{say("本稿件的图", "Figure in this manuscript")}
      <select data-testid="revision-figure-observation-figure" value={blockId} onChange={event => {
        clearSelection(); setBlockId(event.target.value); setGroupKey("");
      }}>
        <option value="">{say("选择稿件图", "Choose a manuscript figure")}</option>
        {figures.map(figure => <option key={figure.blockId} value={figure.blockId}>
          {figureName(figure.figureNumber)}{figure.caption && ` · ${figure.caption}`}
        </option>)}
      </select>
    </label> : figures && <p>{say("所选稿件修订没有图块。", "The selected manuscript revision has no figures.")}</p>}
    {selected?.status === "unavailable" && <p role="status">{figureName(selected.figureNumber)} · {showReason(selected.reason)}</p>}
    {selected?.status === "ready" && <label>{say("图中的分组", "Group in the figure")}
      <select data-testid="revision-figure-observation-group" value={groupKey} onChange={event => {
        clearSelection(); setGroupKey(event.target.value);
      }}>
        <option value="">{say("选择图中的组", "Choose a group in the figure")}</option>
        {selected.groups.map(option => <option key={JSON.stringify(option.group)} value={JSON.stringify(option.group)}>{option.label}</option>)}
      </select>
    </label>}
    {loading && <p role="status">{say("正在读取图的冻结来源…", "Reading the frozen figure sources…")}</p>}
    {error && <p role="alert">{showReason(error)}</p>}
    {preview && !inDeliveryPreview && <FigureObservationsPreview detail={preview.details} source={preview.source} en={en} />}
    {selected?.status === "ready" && <label><input type="checkbox" data-testid="revision-figure-observation-include"
      checked={attached} disabled={!preview} onChange={event => {
        onChange(event.target.checked && group && preview ? { blockId, group } : undefined);
      }} />{say(`附上${figureName(selected.figureNumber)}的分组观测`, `Attach group observations for ${figureName(selected.figureNumber)}`)}</label>}
  </section>;
}
