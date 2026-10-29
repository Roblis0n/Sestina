import type { RevisionDeliveryPreviewDto } from "../../api/revision-delivery-dto.js";

interface ManuscriptVersion { manuscriptId: string; draftId: string; artifactId: string; revisionId: string; receiptId?: string }

export function RevisionDeliveryPreview({ delivery, manuscript, en }: { delivery: RevisionDeliveryPreviewDto; manuscript: ManuscriptVersion; en: boolean }) {
  const say = (zh: string, english: string) => en ? english : zh;
  const current = (active: boolean) => active ? say("当前版本", "Current version") : say("历史版本", "Historical version");
  const opinionStatus = (status: string) => status === "unchanged" ? say("未发现后续变化", "No later change detected") : say("后续变化，需复核", "Changed later; review needed");
  const changeStatus = (status: string) => status === "applicable" ? say("所选稿件中已核验", "Verified in the selected manuscript") : say("需要作者判断", "Author judgment required");
  const comparisonStatus = (status: string) => ({ current: say("当前", "Current"), historical: say("历史但仍可核验", "Historical and verifiable"),
    needs_review: say("需复核", "Review needed"), unverifiable: say("无法核验", "Unverifiable") }[status] ?? status);
  const label = (value: string) => ({ pending: say("待决定", "Pending"), adopt: say("采纳", "Adopt"), partial: say("部分采纳／部分结果", "Partial"),
    explain: say("解释", "Explain"), disagree: say("不同意", "Disagree"), defer: say("暂缓", "Defer"), clarify: say("待澄清", "Clarify"),
    not_started: say("未开始", "Not started"), requested: say("已请求", "Requested"), in_progress: say("进行中", "In progress"),
    blocked: say("受阻", "Blocked"), candidate_ready: say("候选已准备", "Candidate ready"), completed: say("已完成", "Completed"),
    within_tolerance: say("符合容差", "Within tolerance"), outside_tolerance: say("超出容差", "Outside tolerance"),
    rule_unconfirmed: say("规则待确认", "Rule unconfirmed"), mapping_uncertain: say("映射待确认", "Mapping uncertain"),
    unit_uncertain: say("单位待确认", "Unit uncertain"), scope_uncertain: say("范围待确认", "Scope uncertain"),
    missing_material: say("缺资料", "Missing material"), missing_result: say("缺结果", "Missing result"), not_estimable: say("不可估计", "Not estimable"),
    unsupported: say("不支持", "Unsupported"), failed_or_unknown: say("失败或未知", "Failed or unknown"),
    post_hoc: say("事后对照", "Post hoc"), prospective: say("事前设定", "Prospective") }[value] ?? value);
  return <section aria-label={say("统一返修版本核验", "Unified revision version verification")}>
    <h3>{say("返修版本与依据", "Revision versions and evidence")}</h3>
    <p>{say("核验限于版本、回执、范围及已有结构化修改关系；科学解释和自由文本完成声明需要作者判断。", "Verification covers versions, receipts, scope and existing structured changes. Scientific interpretations and free-text completion claims need author judgment.")}</p>
    <dl>
      <dt>{say("所选稿件", "Selected manuscript")} · {current(delivery.manuscriptActive)}</dt>
      <dd>{manuscript.artifactId}@{manuscript.revisionId} · {say("稿件／草稿", "Manuscript / draft")}: {manuscript.manuscriptId} / {manuscript.draftId}{manuscript.receiptId ? ` · ${say("采纳回执", "Adoption receipt")}: ${manuscript.receiptId}` : ""}</dd>
      <dt>{say("正式回复", "Adopted reply")} · {current(delivery.replyActive)}</dt>
      <dd>{delivery.replies.artifactId}@{delivery.replies.revisionId} · {say("回执", "Receipt")}: {delivery.replies.receiptId} · SHA-256 {delivery.replyDigest}</dd>
      <dt>{say("对应意见矩阵", "Corresponding opinion matrix")} · {current(delivery.matrixActive)}</dt>
      <dd>{delivery.matrix.artifactId}@{delivery.matrix.revisionId} · {say("回执", "Receipt")}: {delivery.matrix.receiptId} · SHA-256 {delivery.matrixDigest}</dd>
    </dl>
    <h4>{say("所选意见与作者处置", "Selected opinions and author dispositions")}</h4>
    <div className="manuscript-preview-table-wrap" tabIndex={0} role="region" aria-label={say("所选意见表", "Selected opinions table")}>
      <table><thead><tr><th scope="col">{say("意见", "Opinion")}</th><th scope="col">{say("作者处置", "Author disposition")}</th><th scope="col">{say("工作状态", "Work state")}</th><th scope="col">{say("后续变化", "Later changes")}</th></tr></thead>
        <tbody>{delivery.selectedItems.map(item => <tr key={item.itemId}><td>{item.summary}<br /><code>{item.itemId}</code></td>
          <td>{label(item.disposition.kind)} · {item.disposition.reason}</td>
          <td>{say("回复", "Reply")}: {label(item.workStatus)}<br />{say("矩阵", "Matrix")}: {label(item.matrixWorkStatus)}</td>
          <td>{opinionStatus(delivery.currentOpinionStatuses.find(status => status.itemId === item.itemId)?.status ?? "needs_review")}</td></tr>)}</tbody>
      </table>
    </div>
    {delivery.changeStatuses.length > 0 && <section><h4>{say("已采纳修改关系", "Adopted change relationships")}</h4><ul>{delivery.changeStatuses.map((change, index) =>
      <li key={`${change.itemId}:${change.changeId}:${index}`}>{change.itemId} · {change.changeId} · {change.revisionId} — {changeStatus(change.status)}</li>)}</ul></section>}
    {delivery.comparisonReviews.length > 0 && <section><h4>{say("作者已复核的新旧报告比较", "Author-reviewed historical report comparisons")}</h4><ul>{delivery.comparisonReviews.map(review =>
      <li key={review.reviewId}>{say("关联意见", "Opinions")}: {review.itemIds.join(", ")} · {say("复核理由", "Review reason")}: {review.reason} · {say("复核记录", "Review record")}: {review.reviewId}</li>)}</ul></section>}
    {delivery.reports.length > 0 && <section><h4>{say("所引复现报告与目标", "Referenced reproduction reports and targets")}</h4><ul>{delivery.reports.map(report =>
      <li key={report.reportId}>
        <p><strong>{report.reportId}</strong> · {report.included ? say("已选择纳入", "Selected for inclusion") : say("未纳入", "Not included")}</p>
        <p>{say("合同", "Contract")}: {report.contractId} · {say("正式版本", "Adopted revision")}: {report.artifactId}@{report.revisionId} · {say("回执", "Receipt")}: {report.receiptId}</p>
        <p>{say("用途", "Purpose")}: {report.purposes.map(purpose => purpose === "manuscript" ? say("稿件正文", "Manuscript") : say("意见比较依据", "Opinion comparison")).join("; ")} · {say("目标", "Targets")}: {report.targetIds.join(", ")}</p>
        {report.items.length > 0 && <ul>{report.items.map((item, index) => <li key={`${item.itemId}:${item.targetId}:${index}`}>
          {say("意见／目标", "Opinion / target")}: {item.itemId} / {item.targetId} · {say("报告值", "Reported")}: {item.reportedText} · {say("实际值", "Actual")}: {item.actual ?? say("未知", "Unknown")} {item.unit ?? ""} · {say("比较", "Comparison")}: {label(item.judgment)} · {say("执行", "Execution")}: {label(item.executionStatus)} / {item.runId ?? say("未启动", "Not started")} · {label(item.timing)}
        </li>)}</ul>}
        {report.statuses.length > 0 && <ul>{report.statuses.map((status, index) => <li key={`${status.itemId}:${status.targetId}:${index}`}>
          {status.itemId} / {status.targetId}: {comparisonStatus(status.status)}{status.status === "needs_review" && delivery.comparisonReviews.some(review => review.itemIds.includes(status.itemId)) ? ` · ${say("作者已复核此次比较", "Author reviewed this comparison")}` : ""}{status.reasons.length ? ` — ${status.reasons.join("; ")}` : ""}
        </li>)}</ul>}
      </li>)}</ul></section>}
    {delivery.issues.length > 0 && <section><h4>{say("待处理事项", "Items needing attention")}</h4><ul>{delivery.issues.map((issue, index) => <li key={index}>{issue}</li>)}</ul></section>}
    <details><summary>{say("查看完整版本索引", "View complete version index")}</summary><pre className="kernel-json">{JSON.stringify(delivery, null, 2)}</pre></details>
  </section>;
}
