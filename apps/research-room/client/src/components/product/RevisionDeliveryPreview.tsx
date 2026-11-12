import type { RevisionDeliveryPreviewDto } from "../../api/revision-delivery-dto.js";
import { opinionAuthorReasonLabel } from "./opinion-author-reasons.js";

interface ManuscriptVersion { manuscriptId: string; draftId: string; artifactId: string; revisionId: string; receiptId?: string }

export function RevisionDeliveryPreview({ delivery, manuscript, en }: { delivery: RevisionDeliveryPreviewDto; manuscript: ManuscriptVersion; en: boolean }) {
  const say = (zh: string, english: string) => en ? english : zh;
  const current = (active: boolean) => active ? say("当前版本", "Current version") : say("历史版本", "Historical version");
  const opinionStatus = (status: string) => status === "unchanged" ? say("未发现后续变化", "No later change detected") : say("后续变化，需复核", "Changed later; review needed");
  const changeStatus = (status: string) => status === "applicable" ? say("所选稿件中已核验", "Verified in the selected manuscript") : say("需要作者判断", "Author judgment required");
  const comparisonStatus = (status: string) => ({ current: say("当前", "Current"), historical: say("历史但仍可核验", "Historical and verifiable"),
    needs_review: say("需复核", "Review needed"), unavailable: say("来源不可访问", "Source unavailable"), unverifiable: say("无法核验", "Unverifiable") }[status] ?? status);
  const authorReason = (reason: string) => opinionAuthorReasonLabel(reason, en);
  const readableIndex = { ...delivery,
    ...(delivery.authorAssociationStatuses ? { authorAssociationStatuses: delivery.authorAssociationStatuses.map((status) => ({ ...status, reasons: status.reasons.map(authorReason) })) } : {}),
    ...(delivery.authorClaimBindings ? { authorClaimBindings: delivery.authorClaimBindings.map((claim) => ({ ...claim, reasons: claim.reasons.map(authorReason) })) } : {}) };
  const label = (value: string) => ({ pending: say("待决定", "Pending"), adopt: say("采纳", "Adopt"), partial: say("部分采纳／部分结果", "Partial"),
    explain: say("解释", "Explain"), disagree: say("不同意", "Disagree"), not_applicable: say("不适用", "Not applicable"), defer: say("暂缓", "Defer"), clarify: say("待澄清", "Clarify"),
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
    {(delivery.authorAssociations?.length ?? 0) > 0 && <section aria-label={say("作者修改与证据交付", "Author change and evidence delivery")} style={{ overflowWrap: "anywhere" }}>
      <h4>{say("已选择的作者修改与证据", "Selected author changes and evidence")}</h4>
      <p>{say("只显示正式回复所选意见中明确关联的事实；历史事实不表示所选稿件仍包含该内容。", "Only facts explicitly linked to issues selected in the adopted reply are shown. A historical fact does not mean the selected manuscript still contains it.")}</p>
      {delivery.authorAssociations?.map((association) => {
        const fact = association.fact, state = delivery.authorAssociationStatuses?.find((entry) => entry.associationId === association.id),
          after = fact.kind === "current_excerpt" ? fact.version : fact.after;
        return <article key={association.id}>
          <h5>{say("关联意见", "Linked issue")}: {association.itemId}</h5>
          <p>{fact.kind === "text_change" ? say("作者正文变化", "Author text change") : fact.kind === "citation_added" ? say("增加作者证据引用", "Added author-evidence citation") : fact.kind === "citation_removed" ? say("移除作者证据引用", "Removed author-evidence citation") : say("已有作者证据摘录", "Existing author-evidence excerpt")} · {fact.sectionId} / {fact.blockId}</p>
          {fact.kind !== "current_excerpt" && <p>{say("正式基线", "Adopted baseline")}: {fact.base.artifactId}@{fact.base.revisionId} · {fact.base.receiptId}</p>}
          <p>{say("正式版本", "Adopted version")}: {after.artifactId}@{after.revisionId} · {after.receiptId}</p>
          {fact.kind === "text_change" ? <><p>{say("原文字", "Original text")} ({fact.before ? `${fact.before.start}–${fact.before.end}` : say("无", "None")}):</p><blockquote>{fact.before?.text ?? ""}</blockquote><p>{say("新文字", "New text")} ({fact.afterText ? `${fact.afterText.start}–${fact.afterText.end}` : say("无", "None")}):</p><blockquote>{fact.afterText?.text ?? ""}</blockquote></> : <>
            <p>{say("证据摘录", "Evidence excerpt")}:</p><blockquote>{fact.citation.quote}</blockquote>
            <p>{say("原文位置", "Source location")}: {fact.citation.sourceRef.artifactId}@{fact.citation.sourceRef.revisionId} · {fact.citation.sourceRef.fragmentId} · {fact.citation.start}–{fact.citation.end} · {JSON.stringify(fact.citation.locator)}</p>
            <p>{say("确切书目", "Exact bibliography")}: {fact.reference.id} · {fact.reference.bibliography?.title ?? say("题名缺失", "Title missing")} · {fact.reference.bibliographyBinding.artifactId}@{fact.reference.bibliographyBinding.revisionId} · {fact.reference.bibliographyBinding.entryId}</p>
            {fact.citation.authorEvidence && <><p>{say("作者矩阵与行", "Author matrix and row")}: {fact.citation.authorEvidence.matrixRef.artifactId}@{fact.citation.authorEvidence.matrixRef.revisionId} · {fact.citation.authorEvidence.rowId} · {fact.citation.authorEvidence.excerptKey}</p><p>{say("提供范围", "Provided scope")}: {fact.citation.authorEvidence.providedScope} · {fact.citation.authorEvidence.materialPart} · {fact.citation.authorEvidence.providedCoverage}</p></>}
          </>}
          <p>{say("作者关联理由", "Author's relation reason")}: {association.reason}</p>
          {state && <p role={state.status === "needs_review" || state.status === "unavailable" ? "status" : undefined}>{say("关系状态", "Relation status")}: {comparisonStatus(state.status)} · {state.inSelectedManuscript ? say("所选稿件仍体现该事实", "The selected manuscript still reflects this fact") : say("保留为历史事实，不能断言所选稿件仍体现该状态", "Retained as a historical fact; the selected manuscript cannot be assumed to still reflect it")} · {say("所选稿件版本", "Selected manuscript revision")}: {state.selectedRevisionId}{state.sourceNewer ? ` · ${say("来源有新版本", "A newer source version exists")}` : ""}{state.reasons.length ? ` · ${state.reasons.map(authorReason).join("; ")}` : ""}</p>}
        </article>;
      })}
      {(delivery.authorAssociationHistory?.length ?? 0) > 0 && <details><summary>{say("查看历史关联理由", "View historical relation reasons")}</summary>{delivery.authorAssociationHistory?.map((entry, index) => <p key={`${entry.id}:${index}`}>{entry.itemId} · {entry.id} · {entry.reason}</p>)}</details>}
    </section>}
    {((delivery.authorClaimBindings?.length ?? 0) > 0 || (delivery.responseBindingHistory?.length ?? 0) > 0) && <section aria-label={say("回复句级依据交付", "Response range-level evidence delivery")} style={{ overflowWrap: "anywhere" }}>
      <h4>{say("回复中的确切文字与所选依据", "Exact response ranges and selected bases")}</h4>
      {delivery.authorClaimBindings?.map((claim) => { const association = delivery.authorAssociations?.find((entry) => entry.id === claim.binding.referenceId); const sourceStatus = association?.fact.kind === "text_change" ? say("外部来源摘录位置不适用于正文修改", "An external source excerpt location does not apply to a text change") : claim.sourceLocationVerified ? say("引用来源位置已核对", "Citation source location checked") : say("引用来源目前无法核对", "Citation source cannot currently be checked"); return <article key={`${claim.responseId}:${claim.binding.id}`}><p>{say("回复及关联意见", "Response and linked issues")}: {claim.responseId} · {claim.itemIds.join(", ")}</p><p>{say("回复范围", "Response range")}: {claim.binding.start}–{claim.binding.end}</p><blockquote>{claim.binding.text}</blockquote><p>{say("所选依据", "Selected basis")}: {claim.binding.referenceId} · {comparisonStatus(claim.status)}{claim.reasons.length ? ` · ${claim.reasons.map(authorReason).join("; ")}` : ""}</p><p>{sourceStatus}{claim.changeFactVerified ? ` · ${say("采纳的历史修改事实已核对", "Adopted historical change fact checked")}` : ` · ${say("已有摘录可作为依据，不记作新增引用", "Existing excerpt is a basis and is not counted as a newly added citation")}`} · {say("作者已确认对应关系", "Author confirmed the relationship")}</p><p>{say("作者理由", "Author's reason")}: {claim.binding.author?.reason}</p><p>{say("科学解释及未绑定文字仍未证实。", "Scientific interpretation and unbound text remain unverified.")}</p></article>; })}
      {(delivery.responseBindingHistory?.length ?? 0) > 0 && <details><summary>{say("查看回复的历史绑定", "View historical response bindings")}</summary>{delivery.responseBindingHistory?.map((entry, index) => <p key={`${entry.responseId}:${entry.binding.id}:${index}`}>{entry.responseId} · {entry.binding.start}–{entry.binding.end} · {entry.binding.text} · {entry.binding.author?.reason}</p>)}</details>}
    </section>}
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
    <details><summary>{say("查看完整版本索引", "View complete version index")}</summary><pre className="kernel-json">{JSON.stringify(readableIndex, null, 2)}</pre></details>
  </section>;
}
