import { useState } from "react";
import type { OlsReproductionDetails, OlsReproductionSourceChoice, OlsReproductionTableChoice, OlsUnavailableTable, OlsPaperVariable, ReproductionTarget } from "../../api/reproduction-dto.js";
import type { WorkflowInputDto } from "../../api/workflow-dto.js";
import { Button } from "../primitives/Button.js";
import { OlsModelConditions } from "./OlsComparisonTable.js";

type Selection = Extract<OlsReproductionDetails["selection"], { kind: "result" }>;
interface SelectedSource { selection: Selection; workflow: OlsReproductionSourceChoice["workflow"] }

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map(key => `${JSON.stringify(key)}:${stable(record[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

/** A table label or column position alone does not identify an execution. */
export function selectOlsTableColumn(table: OlsReproductionTableChoice, side: "" | "left" | "right", sources: OlsReproductionSourceChoice[]): SelectedSource {
  if (!side) throw Error("ols_table_side_required");
  const column = table.columns[side === "left" ? 0 : 1];
  const matches = sources.filter(choice => choice.modelId === column.modelId && stable(choice.source.ref) === stable(column.ref));
  if (matches.length !== 1 || !matches[0]) throw Error("ols_table_source_unavailable");
  return { selection: { kind: "result", sourceRef: column.ref, modelId: column.modelId, table: { artifactId: table.artifactId, revisionId: table.revisionId, column: side } }, workflow: structuredClone(matches[0].workflow) };
}

const optional = (s: string) => s.trim() ? s : null;
const blankVariable = (): OlsPaperVariable => ({ name: null, definition: null, unit: null, localField: null });
export function emptyOlsReproductionDetails(): OlsReproductionDetails {
  return { selection: { kind: "prospective" }, paper: {
    source: null, tableLocator: null, modelColumn: null, outcome: blankVariable(), predictors: [],
    intercept: "unknown", weights: "unknown", sample: null, missing: "unknown", estimator: "unknown",
    covariance: "unknown", tails: "unknown", confidenceLevel: null, referenceDistribution: "unknown", degreesOfFreedom: "unknown",
  } };
}

export function OlsReproductionEditor({ en, value, workflow, targetSource, sources, tables, unavailableTables, onChange, onSelect }: {
  en: boolean; value: OlsReproductionDetails; workflow: WorkflowInputDto | null; targetSource: ReproductionTarget["source"];
  sources: OlsReproductionSourceChoice[]; tables: OlsReproductionTableChoice[]; unavailableTables: OlsUnavailableTable[];
  onChange: (value: OlsReproductionDetails) => void; onSelect: (value: SelectedSource) => void;
}) {
  const say = (zh: string, english: string) => en ? english : zh;
  const [sourceKey, setSourceKey] = useState(""), [tableKey, setTableKey] = useState(""), [side, setSide] = useState<"" | "left" | "right">("");
  const [error, setError] = useState("");
  const paper = value.paper, method = workflow?.kind === "analysis" && workflow.config.method.id === "ols-hc3" ? workflow.config.method : null;
  const setPaper = (patch: Partial<typeof paper>) => { onChange({ ...value, paper: { ...paper, ...patch } }); };
  const field = (label: string, current: string | null, change: (value: string | null) => void, multiline = false) => <label>{label}{multiline ? <textarea aria-label={label} value={current ?? ""} onChange={event => { change(optional(event.target.value)); }} rows={3} /> : <input aria-label={label} value={current ?? ""} onChange={event => { change(optional(event.target.value)); }} />}</label>;
  const choice = (label: string, current: string, options: [string, string, string][], change: (value: string) => void) => <label>{label}<select aria-label={label} value={current} onChange={event => { change(event.target.value); }}>{options.map(([id, zh, english]) => <option key={id} value={id}>{say(zh, english)}</option>)}</select></label>;
  const unknown: [string, string, string] = ["unknown", "未知／待确认", "Unknown / unconfirmed"];
  const vars = (variable: OlsPaperVariable, update: (value: OlsPaperVariable) => void, label: string, fields: string[]) => <fieldset><legend>{label}</legend>
    {field(say(`${label}：论文名称`, `${label}: paper name`), variable.name, name => { update({ ...variable, name }); })}
    {field(say(`${label}：定义`, `${label}: definition`), variable.definition, definition => { update({ ...variable, definition }); }, true)}
    {field(say(`${label}：量纲／单位`, `${label}: unit`), variable.unit, unit => { update({ ...variable, unit }); })}
    <label>{say(`${label}：对应本地字段`, `${label}: corresponding local field`)}<select aria-label={say(`${label}：对应本地字段`, `${label}: corresponding local field`)} value={variable.localField ?? ""} onChange={event => { update({ ...variable, localField: optional(event.target.value) }); }}><option value="">{say("未知／待确认", "Unknown / unconfirmed")}</option>{fields.map(name => <option key={name} value={name}>{name}</option>)}</select></label>
  </fieldset>;
  const selectedTable = tables.find(item => `${item.artifactId}:${item.revisionId}` === tableKey);
  const selectedSource = sources.find(item => item.source.sourceId === sourceKey);
  return <section aria-label={say("OLS 论文模型与来源", "OLS paper model and source")}>
    <h3>{say("明确单个本地模型", "Choose one local model explicitly")}</h3>
    <p>{say("事前请在下方选择尚未执行的准备任务。事后请在这里选择确切的已核验结果；选择双模型表时还必须选择该版本的左列或右列。保存和比较不会启动计算。", "For a prospective contract, select an unexecuted prepared task below. For post-hoc comparison, select a verified result here; a two-model table also requires an explicit left or right column of that exact version. Saving and comparison do not run analysis.")}</p>
    <label>{say("已核验 OLS 结果", "Verified OLS result")}<select aria-label={say("已核验 OLS 结果", "Verified OLS result")} value={sourceKey} onChange={event => { setSourceKey(event.target.value); setError(""); }}><option value="">{say("明确选择一个结果", "Explicitly select a result")}</option>{sources.map(item => <option key={item.source.sourceId} value={item.source.sourceId}>{item.source.ref.runId} · {item.modelId} · {item.source.ref.output.digest}</option>)}</select></label>
    <Button disabled={!selectedSource} onClick={() => { if (selectedSource) { setError(""); onSelect({ selection: { kind: "result", sourceRef: selectedSource.source.ref, modelId: selectedSource.modelId }, workflow: structuredClone(selectedSource.workflow) }); } }}>{say("使用所选真实结果", "Use selected actual result")}</Button>
    {tables.length > 0 && <fieldset><legend>{say("从确切双模型表版本选择一列", "Choose a column from an exact two-model table version")}</legend>
      <label>{say("双模型表版本", "Two-model table version")}<select aria-label={say("双模型表版本", "Two-model table version")} value={tableKey} onChange={event => { setTableKey(event.target.value); setSide(""); setError(""); }}><option value="">{say("明确选择表版本", "Select an exact table version")}</option>{tables.map(table => <option key={`${table.artifactId}:${table.revisionId}`} value={`${table.artifactId}:${table.revisionId}`}>{table.artifactId} · {table.revisionId}</option>)}</select></label>
      {selectedTable && <label>{say("表中所选列", "Selected table column")}<select aria-label={say("表中所选列", "Selected table column")} value={side} onChange={event => { setSide(event.target.value as typeof side); setError(""); }}><option value="">{say("明确选择左列或右列", "Explicitly select left or right")}</option>{(["left", "right"] as const).map((column, index) => <option key={column} value={column}>{say(index === 0 ? "左列" : "右列", index === 0 ? "Left" : "Right")} · {selectedTable.columns[index]?.label} · {selectedTable.columns[index]?.modelId} · {selectedTable.columns[index]?.ref.runId}</option>)}</select></label>}
      <Button disabled={!selectedTable || !side} onClick={() => { if (!selectedTable) return; try { onSelect(selectOlsTableColumn(selectedTable, side, sources)); setError(""); } catch { setError(say("所选列的确切结果不可核验，请重新选择来源。", "The exact result for this column cannot be verified; choose a source again.")); } }}>{say("使用所选表列的真实结果", "Use the selected column's actual result")}</Button>
    </fieldset>}
    {unavailableTables.length > 0 && <details><summary>{say("不可核验的历史结果版本（不能选择）", "Unverifiable historical result versions (not selectable)")}</summary><ul>{unavailableTables.map(item => <li key={`${item.artifactId}:${item.revisionId}`}>{item.artifactId} · {item.revisionId} · {item.reason}</li>)}</ul><p>{say("这些版本未用于新合同；旧报告及合同仍保留其原有身份。", "These versions are not available for a new contract; historical reports and contracts retain their original identities.")}</p></details>}
    {error && <p role="alert">{error}</p>}
    {value.selection.kind === "result" ? <p>{say("冻结的所选来源", "Frozen selected source")}: Run {value.selection.sourceRef.runId} · {value.selection.modelId} · {value.selection.sourceRef.output.digest}{value.selection.table && <> · {value.selection.table.artifactId} / {value.selection.table.revisionId} · {value.selection.table.column}</>}</p> : <p>{say("事前：先冻结模型和准备，实际 Run 与 modelId 在执行后核验。", "Prospective: freeze the model and preparation first; the actual Run and modelId are verified after execution.")}</p>}
    {method && <><OlsModelConditions method={method} label={say("本机完整模型条件", "Complete local model conditions")} en={en} /><p>{workflow?.kind === "analysis" && workflow.config.preparation?.commonSample ? say(`共同样本：第 ${workflow.config.preparation.commonSample.side + 1} 侧，协议 ${workflow.config.preparation.commonSample.agreementDigest}；完整协议与原始来源保留在准备承诺中。`, `Common sample: side ${workflow.config.preparation.commonSample.side + 1}, agreement ${workflow.config.preparation.commonSample.agreementDigest}; the complete agreement and original selections remain in the preparation commitment.`) : say("本机样本：各变量完整案例。", "Local sample: complete cases across model variables.")}</p></>}
    <h3>{say("论文模型条件", "Paper model conditions")}</h3>
    <p>{say("逐项记录作者明确报告的信息；空白或未知保持未知，不凭本地模型自动补全。两个本地模型使用相同记录也不能证明其等于论文样本。", "Record only information explicitly reported by the paper; blanks remain unknown and are not filled from the local model. A shared local sample does not establish the paper's sample.")}</p>
    <Button disabled={!targetSource} onClick={() => { if (targetSource) setPaper({ source: structuredClone(targetSource) }); }}>{say("将当前目标原文绑定为模型条件来源", "Bind the current target quotation as the model-condition source")}</Button>
    {paper.source && <p>{say("模型条件原文", "Model-condition quotation")}: {paper.source.quote} · {paper.source.ref.revisionId} · {paper.source.ref.fragmentId}</p>}
    {field(say("论文表／图定位", "Paper table / figure location"), paper.tableLocator, tableLocator => { setPaper({ tableLocator }); })}
    {field(say("论文模型列标识", "Paper model column label"), paper.modelColumn, modelColumn => { setPaper({ modelColumn }); })}
    {vars(paper.outcome, outcome => { setPaper({ outcome }); }, say("论文因变量", "Paper outcome"), method ? [method.variables.outcome] : [])}
    {paper.predictors.map((variable, index) => <div key={index}>{vars(variable, changed => { setPaper({ predictors: paper.predictors.map((old, i) => i === index ? { ...changed, role: old.role } : old) }); }, `${say("论文自变量", "Paper predictor")} ${index + 1}`, method?.variables.predictors ?? [])}
      {choice(say(`变量 ${index + 1} 的作用`, `Role of variable ${index + 1}`), variable.role, [["predictor", "自变量", "Predictor"], ["control", "控制项", "Control"]], role => { setPaper({ predictors: paper.predictors.map((old, i) => i === index ? { ...old, role: role as "predictor" | "control" } : old) }); })}
      <Button onClick={() => { setPaper({ predictors: paper.predictors.filter((_, i) => i !== index) }); }}>{say("移除此论文变量", "Remove this paper variable")}</Button></div>)}
    <Button onClick={() => { setPaper({ predictors: [...paper.predictors, { ...blankVariable(), role: "predictor" }] }); }}>{say("添加论文变量或控制项", "Add paper predictor or control")}</Button>
    {choice(say("论文模型截距", "Paper model intercept"), paper.intercept, [unknown, ["included", "包含", "Included"], ["excluded", "不包含", "Excluded"]], intercept => { setPaper({ intercept: intercept as typeof paper.intercept }); })}
    {choice(say("论文模型权重", "Paper model weights"), paper.weights, [unknown, ["none", "无权重", "No weights"], ["weighted", "加权", "Weighted"]], weights => { setPaper({ weights: weights as typeof paper.weights }); })}
    {field(say("论文样本口径及依据（作者声明）", "Paper sample and basis (author declaration)"), paper.sample, sample => { setPaper({ sample }); }, true)}
    {choice(say("论文缺失处理", "Paper missing-data handling"), paper.missing, [unknown, ["complete_cases", "完整案例", "Complete cases"], ["other", "其他", "Other"]], missing => { setPaper({ missing: missing as typeof paper.missing }); })}
    {choice(say("论文估计方法", "Paper estimator"), paper.estimator, [unknown, ["ols", "OLS", "OLS"], ["other", "其他", "Other"]], estimator => { setPaper({ estimator: estimator as typeof paper.estimator }); })}
    {choice(say("论文协方差方法", "Paper covariance"), paper.covariance, [unknown, ["hc3", "HC3", "HC3"], ["classical", "普通标准误", "Classical"], ["clustered", "聚类标准误", "Clustered"], ["other", "其他", "Other"]], covariance => { setPaper({ covariance: covariance as typeof paper.covariance }); })}
    {choice(say("论文检验方向", "Paper test tails"), paper.tails, [unknown, ["two-sided", "双侧", "Two-sided"], ["one-sided", "单侧", "One-sided"]], tails => { setPaper({ tails: tails as typeof paper.tails }); })}
    <label>{say("论文置信水平（空白为未知）", "Paper confidence level (blank means unknown)")}<input type="number" step="any" min="0" max="1" aria-label={say("论文置信水平（空白为未知）", "Paper confidence level (blank means unknown)")} value={paper.confidenceLevel ?? ""} onChange={event => { setPaper({ confidenceLevel: event.target.value === "" ? null : Number(event.target.value) }); }} /></label>
    {choice(say("论文参考分布", "Paper reference distribution"), paper.referenceDistribution, [unknown, ["student-t", "Student-t", "Student-t"], ["normal", "正态", "Normal"], ["other", "其他", "Other"]], referenceDistribution => { setPaper({ referenceDistribution: referenceDistribution as typeof paper.referenceDistribution }); })}
    {choice(say("论文自由度约定", "Paper degrees-of-freedom convention"), paper.degreesOfFreedom, [unknown, ["n-k", "残差 n−k", "Residual n−k"], ["other", "其他", "Other"]], degreesOfFreedom => { setPaper({ degreesOfFreedom: degreesOfFreedom as typeof paper.degreesOfFreedom }); })}
  </section>;
}
