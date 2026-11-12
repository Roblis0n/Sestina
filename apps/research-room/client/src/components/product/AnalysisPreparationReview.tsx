import type {
  AnalysisDataPreviewDto,
  AnalysisPreparationResultDto,
} from "../../api/workflow-dto.js";

export function AnalysisPreparationReview({
  preview,
  prepared,
  groupingSelected,
  en,
}: {
  preview: AnalysisDataPreviewDto;
  prepared?: AnalysisPreparationResultDto | null;
  groupingSelected: boolean;
  en: boolean;
}) {
  const say = (zh: string, english: string) => (en ? english : zh);
  const displayValue = (value: unknown) =>
    value === null || value === undefined
      ? say("（空）", "(empty)")
      : typeof value === "string" || typeof value === "number" || typeof value === "boolean"
        ? String(value)
        : JSON.stringify(value);
  const columnNames = preview.columns.map((column) => column.name);
  const issues = preview.issues;
  const sampleRows = preview.sampleRows;
  const excluded = prepared?.excludedDuplicates ?? [];
  const retained = prepared?.retainedRows ?? [];
  return (
    <section aria-label={say("真实数据预览", "Actual data preview")}>
      <h3>{say("真实数据预览", "Actual data preview")}</h3>
      <p>{say("定位编号从首条数据记录1开始；CSV不计表头，也不把带换行的单元格拆成多条记录。", "Locations start at data record 1; CSV headers are excluded and embedded newlines do not split a record.")}</p>
      <p role="status">
        {preview.status === "ready" && preview.readStatus === "complete"
          ? say(
              `已完整读取 ${preview.inputRows ?? 0} 条记录；下面仅展示有界示例和问题定位。`,
              `Read all ${preview.inputRows ?? 0} records; only bounded examples and issue locations are shown below.`,
            )
          : say(
              `数据无法完整预览：${preview.reason ?? preview.status}。未读取部分不能计作缺失值。`,
              `The data could not be fully previewed: ${preview.reason ?? preview.status}. Unread input is not counted as missing.`,
            )}
      </p>
      {preview.status === "ready" && preview.readStatus === "complete" && (
        <>
          <p>
            {say("完整输入行数", "Complete input rows")}: {preview.inputRows} · {say("字节", "bytes")}: {preview.byteLength}
          </p>
          <div className="workflow-table-scroll" role="region" tabIndex={0} aria-label={say("全量字段概况表，可横向滚动", "Full-scan column profile table; horizontally scrollable")}>
            <table>
              <caption>{say("字段概况（全量扫描）", "Column profile (full scan)")}</caption>
              <thead>
                <tr>
                  <th>{say("实际字段", "Actual field")}</th>
                  <th>{say("观察类型", "Observed type")}</th>
                  <th>{say("普通缺失", "Ordinary missing")}</th>
                  <th>{say("可严格转数值", "Strictly numeric")}</th>
                  <th>{say("非法数值", "Invalid numeric")}</th>
                </tr>
              </thead>
              <tbody>
                {preview.columns.map((column) => (
                  <tr key={column.name}>
                    <th scope="row">{column.name}</th>
                    <td>{column.observedType}</td>
                    <td>{column.missingRows}</td>
                    <td>{column.numericRows}</td>
                    <td>{column.invalidNumericRows}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <details>
            <summary>
              {say(
                `查看示例记录（${sampleRows.length} 条上限示例）`,
                `Inspect sample rows (${sampleRows.length} bounded examples)`,
              )}
            </summary>
            <div className="workflow-table-scroll" role="region" tabIndex={0} aria-label={say("示例记录表，可横向滚动", "Sample records table; horizontally scrollable")}>
              <table>
                <caption>{say("原始记录号用于定位，不代表研究主体。", "Source record numbers locate rows; they do not identify research subjects.")}</caption>
                <thead>
                  <tr>
                    <th>{say("原始记录", "Source record")}</th>
                    {columnNames.map((name) => <th key={name}>{name}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {sampleRows.map((row) => (
                    <tr key={row.sourceRecord}>
                      <th scope="row">{row.sourceRecord}</th>
                      {columnNames.map((name) => (
                        <td key={name}>
                          {row.truncatedFields.includes(name)
                          ? `${displayValue(row.values[name])} ${say("（已截断显示）", "(display truncated)")}`
                            : displayValue(row.values[name])}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
          <details>
            <summary>
              {say(
                `异常与缺失位置（已显示 ${issues.length} 条；全量重复候选 ${preview.duplicateCandidateCount} 条）`,
                `Missing and issue locations (${issues.length} shown; ${preview.duplicateCandidateCount} exact-row duplicate candidates in full input)`,
              )}
            </summary>
            <ul>
              {issues.map((issue, index) => (
                <li key={`${issue.sourceRecord}:${issue.field}:${index}`}>
                  {say("记录", "Record")} {issue.sourceRecord} · {issue.field} · {issue.kind} · {issue.value ?? say("空值", "empty")}
                </li>
              ))}
              {!issues.length && <li>{say("未发现缺失或数值解析问题。", "No missing or numeric parsing issues found.")}</li>}
            </ul>
            <ul>
              {preview.duplicateCandidates.map((candidate) => (
                <li key={`${candidate.firstRecord}:${candidate.duplicateRecord}`}>
                  {say("精确行重复候选", "Exact-row duplicate candidate")}: {candidate.duplicateRecord} → {candidate.firstRecord}
                </li>
              ))}
              {!preview.duplicateCandidates.length && <li>{say("未发现完全相同记录候选。", "No exact-row duplicate candidates found.")}</li>}
            </ul>
            <p>{say("重复候选只基于完整原始行完全相同。它们不是实际排除；只有选择并确认主体规则后才会按分析键排除。", "Candidates match only when the complete source rows are identical. They are not exclusions; rows are excluded only after you choose and confirm the subject-based analysis rule.")}</p>
          </details>
        </>
      )}
      {prepared && (
        <section aria-label={say("准备影响预览", "Preparation impact preview")}>
          <h4>{say("准备前后影响", "Before and after preparation")}</h4>
          {prepared.ols ? <section aria-label={say("回归完整案例准备", "Regression complete-case preparation")}>
            <p>{say("来源记录号从1开始，对应所选版本中的逻辑数据记录；CSV不计表头，带引号换行时不等于物理文件行号。", "Source record numbers start at 1 and identify logical data records in the selected revision. CSV headers are excluded; quoted newlines mean these are not physical file line numbers.")}</p>
            <p>{say("原始记录 → 联合排除 → 有效完整案例", "Original records → jointly excluded → valid complete cases")}: {prepared.ols.originalRecords} → {prepared.ols.jointExcludedRows} → {prepared.ols.validRows}</p>
            <p>{say("逐字段缺失（可重叠；联合排除每行只计一次）", "Missing by field (may overlap; joint exclusions count each row once)")}: {prepared.ols.fields.map(field => `${field}: ${prepared.ols?.missingByField[field]}`).join(" · ")}</p>
            <p>{say("完全重复记录候选全部保留", "Exact duplicate candidates are all retained")}: {prepared.ols.duplicateCandidateCount}. {say("个体标识检查", "Identifier check")}: {prepared.ols.subjectCheck.status}; {say("缺失", "missing")}: {prepared.ols.subjectCheck.missingRows}; {say("重复", "duplicate")}: {prepared.ols.subjectCheck.duplicateRows}. {say("此检查不能证明独立性。", "This check cannot establish independence.")}</p>
            <details><summary>{say("查看联合排除来源与原因", "Inspect jointly excluded row locations and reasons")}</summary><ul>{prepared.ols.excludedRows.map(row => <li key={row.sourceRecord}>{say("原始记录", "Source record")} {row.sourceRecord}: {say("所选字段缺失", "Missing selected fields")} {row.missingFields.join(", ")}</li>)}</ul><p>{say("界面至多显示50行，完整位置保留在冻结准备快照。", "The interface shows at most 50 rows. All locations are retained in the frozen preparation snapshot.")}</p></details>
            <details><summary>{say("查看完整案例设计矩阵与来源", "Inspect the complete-case design matrix and sources")}</summary><div className="workflow-table-scroll" role="region" tabIndex={0} aria-label={say("回归设计矩阵", "Regression design matrix")}><table><thead><tr><th>{say("原始记录", "Source record")}</th>{prepared.ols.fields.map(field => <th key={field}>{field}</th>)}</tr></thead><tbody>{prepared.ols.completeRows.map(row => <tr key={row.sourceRecord}><th scope="row">{row.sourceRecord}</th>{[row.y, ...row.x].map((value, index) => <td key={index}>{value}</td>)}</tr>)}</tbody></table></div></details>
          </section> : prepared.counts ? (
            <dl className="workflow-counts">
              <div><dt>{say("原始记录", "Original records")}</dt><dd>{prepared.counts.originalRecords}</dd></div>
              <div><dt>{say("保留记录", "Retained records")}</dt><dd>{prepared.counts.retainedRecords}</dd></div>
              <div><dt>{say("按所选重复规则排除", "Excluded by selected duplicate rule")}</dt><dd>{prepared.counts.excludedDuplicateRecords}</dd></div>
              <div><dt>{say("保留记录中的有效值", "Valid values in retained rows")}</dt><dd>{prepared.counts.retainedValidValues}</dd></div>
              <div><dt>{say("保留记录中的缺失值", "Missing values in retained rows")}</dt><dd>{prepared.counts.retainedMissingValues}</dd></div>
            </dl>
          ) : (
            <p role="alert">{say(`无法准备数据：${prepared.reason ?? "未知原因"}。`, `Data preparation failed: ${prepared.reason ?? "unknown reason"}.`)}</p>
          )}
          {prepared.counts && (
            <p>
              {say(
                `核对关系：保留 ${prepared.counts.retainedRecords} + 排除 ${prepared.counts.excludedDuplicateRecords} = 原始 ${prepared.counts.originalRecords}；有效值和缺失值均以保留记录 ${prepared.counts.retainedRecords} 为分母。`,
                `Reconciliation: ${prepared.counts.retainedRecords} retained + ${prepared.counts.excludedDuplicateRecords} excluded = ${prepared.counts.originalRecords} original; valid and missing value counts both use the ${prepared.counts.retainedRecords} retained records as denominator.`,
              )}
            </p>
          )}
          {prepared.counts?.selectedRows !== undefined && (
            <section aria-label={say("两组样本流", "Two-group sample flow")}>
              <h5>{say("两组样本流", "Two-group sample flow")}</h5>
              <p>{say("选择的两组记录", "Records in the two selected groups")}: {prepared.counts.selectedRows} · {say("其他或缺失组别记录，不进入检验", "Other or missing-group records, excluded from the test")}: {prepared.counts.unselectedRows}</p>
              <p>{say("参照组有效值", "Reference valid values")}: {prepared.counts.referenceValidRows} · {say("比较组有效值", "Comparison valid values")}: {prepared.counts.comparisonValidRows} · {say("所选组缺失数值", "Missing values in selected groups")}: {prepared.counts.selectedMissingValueRows}</p>
              <p>{prepared.counts.unitCheck === "checked"
                ? say("已对最终纳入记录检查所提供的单位标识；这不证明观察独立。", "Supplied unit identifiers were checked among included records; this does not prove independence.")
                : say("未提供单位标识，无法检查重复或跨组单位。", "No unit identifier was supplied; repeated or cross-group units cannot be checked.")}</p>
            </section>
          )}
          {prepared.failureLocations.length > 0 && (
            <ul>
              {prepared.failureLocations.map((failure, index) => (
                <li key={`${failure.sourceRecord}:${failure.field}:${index}`}>
                  {say("原始记录", "Source record")} {failure.sourceRecord ?? "?"} · {failure.field ?? "?"} · {failure.reason}
                </li>
              ))}
            </ul>
          )}
          {excluded.length > 0 && (
            <details>
              <summary>{say(`实际按规则排除的重复记录（共 ${prepared.counts?.excludedDuplicateRecords ?? excluded.length} 条，显示 ${excluded.length} 条）`, `Actually excluded by rule (${prepared.counts?.excludedDuplicateRecords ?? excluded.length} total; showing ${excluded.length})`)}</summary>
              <ul>
                {excluded.slice(0, 50).map((row) => (
                  <li key={row.sourceRecord}>{say("原始记录", "Source record")} {row.sourceRecord} → {say("首次保留记录", "first retained record")} {row.firstSourceRecord}</li>
                ))}
              </ul>
            </details>
          )}
          {retained.length > 0 && (
            <details>
              <summary>{say(`保留记录来源定位（显示 ${retained.length} / ${prepared.counts?.retainedRecords ?? retained.length} 条）`, `Retained row source locations (showing ${retained.length} of ${prepared.counts?.retainedRecords ?? retained.length})`)}</summary>
              <div className="workflow-table-scroll" role="region" tabIndex={0} aria-label={say("准备后记录来源表，可横向滚动", "Prepared record source table; horizontally scrollable")}>
                <table>
                  <thead><tr><th>{say("准备后行", "Prepared row")}</th><th>{say("原始记录", "Source record")}</th><th>{say("主体", "Subject")}</th><th>{say("分组", "Group")}</th><th>{say("数值", "Value")}</th></tr></thead>
                  <tbody>{retained.slice(0, 50).map((row) => <tr key={row.preparedRecord}><th scope="row">{row.preparedRecord}</th><td>{row.sourceRecord}</td><td>{row.subject ?? say("未知／未指定", "unknown / not specified")}</td><td>{row.group ?? (groupingSelected ? say("分组缺失", "missing group") : say("无分组", "no group"))}</td><td>{row.value ?? say("缺失", "missing")}</td></tr>)}</tbody>
                </table>
              </div>
            </details>
          )}
          {prepared.status === "ready" && prepared.counts &&
            prepared.counts.retainedRecords + prepared.counts.excludedDuplicateRecords !== prepared.counts.originalRecords && (
              <p role="alert">{say("记录计数关系不一致，不能确认。", "Record counts do not reconcile; confirmation is unavailable.")}</p>
            )}
        </section>
      )}
    </section>
  );
}
