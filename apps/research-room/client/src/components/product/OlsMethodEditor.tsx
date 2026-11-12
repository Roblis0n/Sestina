import type { AnalysisOlsMethodDto } from "../../api/workflow-dto.js";

export const blankOlsMethod = (): AnalysisOlsMethodDto => ({
  schemaVersion: "1.0.0", id: "ols-hc3", version: "1.0.0",
  variables: { subject: null, outcome: "", predictors: [] },
  missing: "complete_cases", duplicates: "keep_all", seed: 0,
  preparation: { version: "1.0.0", numericConversion: "strict_decimal", missingMarkers: {}, dictionary: {}, observationUnit: null, sampleUnit: null },
  independence: { design: "independent", rationale: "" }, algorithm: "sestina-ols-hc3/1.0.0",
});

export function olsConditionsReady(method: AnalysisOlsMethodDto, confirmed: boolean): boolean {
  const fields = [method.variables.outcome, ...method.variables.predictors];
  return Boolean(confirmed && method.independence.rationale.trim() && method.variables.outcome && method.variables.predictors.length >= 1 && method.variables.predictors.length <= 8 &&
    new Set(fields).size === fields.length && fields.every(field => method.preparation.dictionary[field]?.meaning?.trim()));
}

export function OlsMethodEditor({ method, columns, en, confirmed, onConfirmed, onChange }: {
  method: AnalysisOlsMethodDto; columns: { name: string; numericRows: number }[]; en: boolean;
  confirmed: boolean; onConfirmed: (value: boolean) => void; onChange: (method: AnalysisOlsMethodDto) => void;
}) {
  const say = (zh: string, english: string) => en ? english : zh;
  const fields = [method.variables.outcome, ...method.variables.predictors].filter(Boolean);
  const map = (outcome: string, predictors: string[], subject = method.variables.subject) => {
    const selected = [outcome, ...predictors].filter(Boolean);
    onChange({ ...method, variables: { outcome, predictors, subject }, preparation: { ...method.preparation,
      dictionary: Object.fromEntries(selected.map(field => [field, method.preparation.dictionary[field] ?? { meaning: null, unit: null }])),
      missingMarkers: Object.fromEntries(selected.map(field => [field, method.preparation.missingMarkers[field] ?? []])),
    } });
  };
  return <fieldset className="ols-method-editor">
    <legend>{say("多元线性回归 · OLS＋HC3 1.0.0", "Multiple linear regression · OLS + HC3 1.0.0")}</legend>
    <p>{say("明确选择一个连续数值 Y 和 1–8 个数值 X，按所选顺序固定建模。始终包含截距，无权重；数值型 0／1 可直接使用。不会自动编码分类、变换变量、添加交互或选择变量。", "Choose one continuous numeric Y and 1–8 numeric X fields in a fixed order. An intercept is always included, without weights. Explicit numeric 0/1 fields are accepted. No automatic categorical coding, transformations, interactions or variable selection.")}</p>
    <label>{say("连续因变量 Y", "Continuous outcome Y")}<select aria-label={say("连续因变量 Y", "Continuous outcome Y")} value={method.variables.outcome} onChange={event => { map(event.target.value, method.variables.predictors.filter(field => field !== event.target.value), method.variables.subject === event.target.value ? null : method.variables.subject); }}>
      <option value="">{say("请选择 Y", "Choose Y")}</option>{columns.map(column => <option key={column.name} value={column.name}>{column.name} · {column.numericRows} {say("可解析数值", "numeric values")}</option>)}
    </select></label>
    <fieldset><legend>{say("数值自变量 X（按选择顺序，最多8个）", "Numeric predictors X (selection order, maximum 8)")}</legend>
      {columns.filter(column => column.name !== method.variables.outcome && column.name !== method.variables.subject).map(column => <label key={column.name}><input type="checkbox" aria-label={`X: ${column.name}`} checked={method.variables.predictors.includes(column.name)} disabled={!method.variables.predictors.includes(column.name) && method.variables.predictors.length >= 8} onChange={event => { map(method.variables.outcome, event.target.checked ? [...method.variables.predictors, column.name] : method.variables.predictors.filter(field => field !== column.name)); }} />{column.name}</label>)}
      <p>{say("冻结的 X 顺序", "Frozen X order")}: {method.variables.predictors.join(" → ") || say("未选择", "none selected")}</p>
    </fieldset>
    <label>{say("个体标识（可选，仅帮助检查）", "Individual identifier (optional, checks only)")}<select aria-label={say("个体标识（可选，仅帮助检查）", "Individual identifier (optional, checks only)")} value={method.variables.subject ?? ""} onChange={event => { map(method.variables.outcome, method.variables.predictors, event.target.value || null); }}><option value="">{say("未提供", "Not provided")}</option>{columns.filter(column => !fields.includes(column.name)).map(column => <option key={column.name} value={column.name}>{column.name}</option>)}</select></label>
    {fields.map(field => <fieldset key={field}><legend>{field} · {field === method.variables.outcome ? "Y" : `X${method.variables.predictors.indexOf(field) + 1}`}</legend>
      <label>{say("变量含义（必填）", "Variable meaning (required)")}<input aria-label={`${field} ${say("含义", "meaning")}`} value={method.preparation.dictionary[field]?.meaning ?? ""} onChange={event => { onChange({ ...method, preparation: { ...method.preparation, dictionary: { ...method.preparation.dictionary, [field]: { ...(method.preparation.dictionary[field] ?? { meaning: null, unit: null }), meaning: event.target.value || null } } } }); }} /></label>
      <label>{say("单位（未知留空）", "Unit (blank if unknown)")}<input aria-label={`${field} ${say("单位", "unit")}`} value={method.preparation.dictionary[field]?.unit ?? ""} onChange={event => { onChange({ ...method, preparation: { ...method.preparation, dictionary: { ...method.preparation.dictionary, [field]: { ...(method.preparation.dictionary[field] ?? { meaning: null, unit: null }), unit: event.target.value || null } } } }); }} /></label>
      <label>{say("缺失标记（每行一个精确标记）", "Missing markers (one exact marker per line)")}<textarea aria-label={`${field} ${say("缺失标记", "missing markers")}`} rows={2} value={method.preparation.missingMarkers[field]?.join("\n") ?? ""} onChange={event => { onChange({ ...method, preparation: { ...method.preparation, missingMarkers: { ...method.preparation.missingMarkers, [field]: event.target.value.split(/\r?\n/).filter(Boolean) } } }); }} /></label>
    </fieldset>)}
    {(["observationUnit", "sampleUnit"] as const).map(key => <label key={key}>{key === "observationUnit" ? say("观察单位", "Observation unit") : say("样本单位", "Sample unit")}<input aria-label={key === "observationUnit" ? say("回归观察单位", "Regression observation unit") : say("回归样本单位", "Regression sample unit")} value={method.preparation[key] ?? ""} onChange={event => { onChange({ ...method, preparation: { ...method.preparation, [key]: event.target.value || null } }); }} /></label>)}
    <p>{say("按全部 Y／X 的完整案例联合排除缺失行；重叠缺失只排除一次。无法严格解析的值会定位并阻断准备。重复记录默认保留，个体标识和行号均不能证明独立性。", "Complete cases across all Y/X fields exclude each missing row once. Invalid numeric values block preparation with locations. Duplicate records are retained. Identifiers and source row numbers cannot establish independence.")}</p>
    <label>{say("独立观测判断依据（研究者填写）", "Independent-observation rationale (researcher)")}<textarea aria-label={say("回归独立观测判断依据", "Regression independence rationale")} rows={3} value={method.independence.rationale} onChange={event => { onChange({ ...method, independence: { ...method.independence, rationale: event.target.value } }); }} /></label>
    <label><input type="checkbox" checked={confirmed} onChange={event => { onConfirmed(event.target.checked); }} />{say("我已判断观察相互独立，没有已知聚类、重复测量或相关观测。", "I judge observations independent, with no known clustering, repeated measurements or correlated observations.")}</label>
    <p>{say("点估计使用 OLS；协方差使用 HC3，双侧检验与95%区间按残差自由度 n−k 的 Student-t 分布近似推断，k含截距。HC3不能解决相关观测或因果识别问题。", "Point estimates use OLS with HC3 covariance. Two-sided tests and 95% intervals use approximate Student-t inference with residual degrees of freedom n−k, including the intercept in k. HC3 does not address correlated observations or causal identification.")}</p>
  </fieldset>;
}
