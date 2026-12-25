import { useState } from "react";
import type { DeliveryAuthorClaimDto, DeliveryAuthorFactDto, DeliveryGroupObservationSideDto, DeliveryOverallObservationPreviewDto, FigureObservationSourceDto, GroupObservationDetailsDto, RevisionDeliveryPreviewDto, WordReplyDeliveryPreviewDto, WordThreadTransferPreviewDto } from "../../api/revision-delivery-dto.js";
import { AnalysisUnitsFactSummary } from "./OpinionAnalysisUnits.js";
import { opinionAuthorReasonLabel } from "./opinion-author-reasons.js";

interface ManuscriptVersion { manuscriptId: string; draftId: string; artifactId: string; revisionId: string; receiptId?: string }
type Say = (zh: string, english: string) => string;

function authorFactLabel(fact: DeliveryAuthorFactDto, say: Say) {
  switch (fact.kind) {
    case "text_change": return say("作者正文修改", "Author text change");
    case "manuscript_statement_review": return say("稿件措辞复核", "Manuscript wording review");
    case "manuscript_mapping_observation": return say("Methods 映射与实际观测", "Methods mapping and included observation");
    case "word_follow_up_overall_statistics": return say("两次运行的总体统计", "Overall statistics for both runs");
    case "analysis_units": return say("统计口径与主体贡献", "Analysis units and subject contributions");
    case "supplementary_group_comparison": return say("补充分组对照", "Supplementary group comparison");
    case "citation_added": return say("新增作者证据引用", "Added author-evidence citation");
    case "citation_removed": return say("移除作者证据引用", "Removed author-evidence citation");
    case "current_excerpt": return say("已有作者证据摘录", "Existing author-evidence excerpt");
  }
}

function claimEvidenceStatus(claim: DeliveryAuthorClaimDto, fact: DeliveryAuthorFactDto | undefined, say: Say) {
  if (!fact) return say("此答复的所选依据目前无法读取", "The selected evidence for this reply is unavailable");
  const kind = authorFactLabel(fact, say);
  if ("citation" in fact) {
    const source = claim.sourceLocationVerified ? say("引用来源位置已核对", "Citation source location checked")
      : say("引用来源目前无法核对", "Citation source cannot currently be checked");
    return claim.changeFactVerified ? `${source} · ${say("采纳的引用变化已核对", "Adopted citation change checked")}` : source;
  }
  if (fact.kind === "text_change") return claim.changeFactVerified ? say("采纳的正文修改已核对", "Adopted manuscript text change checked")
    : say("采纳的正文修改目前无法核对", "The adopted manuscript text change cannot currently be checked");
  switch (claim.status) {
    case "current": return say(`已核对${kind}`, `Verified evidence: ${kind}`);
    case "historical": return say(`已核对历史版本中的${kind}`, `Verified in a historical revision: ${kind}`);
    case "needs_review": return say(`${kind}的对应关系需复核`, `The evidence link needs review: ${kind}`);
    case "unavailable": return say(`${kind}目前无法核对`, `The evidence cannot currently be checked: ${kind}`);
  }
}

function RunEvidenceDetails({ sources, say }: { sources: readonly { runId: string; output: { name: string; digest: string; candidateId: string } }[]; say: Say }) {
  return <details><summary>{say("查看运行与输出版本", "View run and output revisions")}</summary>
    <ul>{sources.map((ref, index) => <li key={`${ref.runId}:${index}`}>Run <code>{ref.runId}</code> · {ref.output.name} · {ref.output.candidateId} · SHA-256 <code>{ref.output.digest}</code></li>)}</ul>
  </details>;
}

function ObservationsPreview({ detail, en, title, testId, association, attachment, plot }: {
  detail: GroupObservationDetailsDto | DeliveryOverallObservationPreviewDto; en: boolean; title: string; testId: string; association: string;
  attachment?: { path: string; digest: string };
  plot?: FigureObservationSourceDto;
}) {
  const [page, setPage] = useState(0);
  const say = (zh: string, english: string) => en ? english : zh;
  const overall = "statistics" in detail ? detail : undefined;
  const group = detail.group.group;
  const groupName = overall ? say("总体", "overall") : group === null ? say("缺失分组", "Missing group")
    : group === "缺失分组" ? say("缺失分组（实际组名）", "缺失分组 (actual group name)") : en || group.endsWith("组") ? group : `${group}组`;
  const sameVersion = detail.old.reference.version === detail.next.reference.version;
  const label = (version: number, before: boolean) => en
    ? `Version ${version}${sameVersion ? before ? " (earlier)" : " (later)" : ""}`
    : `第${version}版${sameVersion ? before ? "前侧" : "后侧" : ""}`;
  const beforeLabel = label(detail.old.reference.version, true), afterLabel = label(detail.next.reference.version, false);
  const reasons: Record<DeliveryGroupObservationSideDto["reason"], string> = {
    included: say("计入", "Included"), other_group: say("属于其他组", "Different group"),
    unmatched_reference: say("未匹配对照记录", "No matching reference record"),
    missing_value: say("数值缺失", "Value missing"), duplicate: say("重复记录", "Duplicate record"),
  };
  const cells = (side: DeliveryGroupObservationSideDto) => <>
    <td>{side.group === null ? overall && side.referenceRecord === null ? say("未匹配分组", "Unmatched group") : say("缺失分组", "Missing group")
      : side.group === "缺失分组" ? say("缺失分组（实际组名）", "缺失分组 (actual group name)") : side.group}</td><td>{side.value ?? ""}</td>
    <td>{side.counted ? say("是", "Yes") : say("否", "No")}</td><td>{reasons[side.reason]}</td>
  </>;
  const header = (side: string) => <>
    <th scope="col">{side}{say("实际分组", " actual group")}</th>
    <th scope="col">{side}{say("观测值", " observed value")}</th>
    <th scope="col">{side}{say(`计入${groupName}均值`, ` included in ${groupName} mean`)}</th>
    <th scope="col">{side}{say("纳入说明", " inclusion reason")}</th>
  </>;
  const pages = Math.max(1, Math.ceil(detail.rows.length / 20));
  const mean = (side: FigureObservationSourceDto["oldPlot"]) => side.rawValue !== null ? `${say("均值", "Mean")} = ${side.rawValue}` :
    side.reason === "group_absent" ? say("未出现", "Group absent") : say("无有效值", "No valid values");
  const summary = (side: DeliveryOverallObservationPreviewDto["beforeSummary"]) => <>
    {say("总和", "Sum")} = {side.sum} · {side.mean === null ? say("无有效值", "No valid values") : `${say("均值", "Mean")} = ${side.mean}`} ·{" "}
  </>;
  return <section aria-label={title} data-testid={testId}>
    <h4>{title}</h4>
    {overall ? <blockquote>{overall.binding.text}</blockquote> : <p>{say("所选组", "Selected group")} · {groupName}</p>}
    <p>{beforeLabel} · {overall && summary(overall.beforeSummary)}{plot && <>{mean(plot.oldPlot)} · </>}{say("有效 n", "Valid n")} = {detail.beforeEffectiveRows}<br />
      {afterLabel} · {overall && summary(overall.afterSummary)}{plot && <>{mean(plot.newPlot)} · </>}{say("有效 n", "Valid n")} = {detail.afterEffectiveRows}</p>
    {overall && <ul>
      <li>{beforeLabel} · {overall.statistics.old.path}</li>
      <li>{afterLabel} · {overall.statistics.next.path}</li>
    </ul>}
    <p>{say("数据记录号从观测表首条数据开始，不含表头。", "Data record numbers start with the first data row and exclude the header.")} {say(`共 ${detail.rows.length} 条记录。`, `${detail.rows.length} records.`)}</p>
    {attachment && <p>{say("附件", "Attachment")} · {attachment.path}</p>}
    <details><summary>{say("查看观测来源和附件摘要", "View observation sources and attachment digests")}</summary>
      <p>{association}</p><p>{beforeLabel} · Run <code>{detail.old.runId}</code><br />{afterLabel} · Run <code>{detail.next.runId}</code></p>
      {overall && <ul><li>{beforeLabel} · SHA-256 <code>{overall.statistics.old.digest}</code></li><li>{afterLabel} · SHA-256 <code>{overall.statistics.next.digest}</code></li></ul>}
      {attachment && <p>{say("附件", "Attachment")} · SHA-256 <code>{attachment.digest}</code></p>}
    </details>
    <div className="manuscript-preview-table-wrap" tabIndex={0} role="region" aria-label={say("观测明细表", "Observation detail table")}>
      <table><thead><tr><th scope="col">{say("数据记录号", "Data record number")}</th><th scope="col">{say("对照键", "Reference key")}</th>{header(beforeLabel)}{header(afterLabel)}</tr></thead>
        <tbody>{detail.rows.slice(page * 20, (page + 1) * 20).map(value => <tr key={value.observationRecord} data-observation-record={value.observationRecord}>
          <td>{value.observationRecord}</td><td>{value.key}</td>{cells(value.before)}{cells(value.after)}</tr>)}</tbody>
      </table>
    </div>
    {pages > 1 && <div className="action-row">
      <button type="button" disabled={page === 0} onClick={() => { setPage(value => value - 1); }}>{say("上一页", "Previous page")}</button>
      <span>{page + 1} / {pages}</span>
      <button type="button" disabled={page + 1 >= pages} onClick={() => { setPage(value => value + 1); }}>{say("下一页", "Next page")}</button>
    </div>}
  </section>;
}

export function FigureObservationsPreview({ detail, source, en, attachment }: {
  detail: GroupObservationDetailsDto; source: FigureObservationSourceDto; en: boolean;
  attachment?: { path: string; digest: string };
}) {
  const figure = en ? `Figure ${source.figureNumber}` : `图 ${source.figureNumber}`;
  return <ObservationsPreview detail={detail} en={en} testId="revision-figure-observation-preview"
    title={en ? `${figure} group observations` : `${figure} 的分组观测明细`}
    association={`${en ? "Figure revision" : "对应图版"} ${source.figureRef.revisionId}`} plot={source} {...(attachment ? { attachment } : {})} />;
}

const wordReplySkipReasons: Record<string, [string, string]> = {
  no_word_comment: ["此意见没有对应的 Word 批注。", "This opinion has no matching Word comment."],
  reply_missing: ["所选正式版本没有这条意见的答复。", "The selected adopted version has no reply for this opinion."],
  ambiguous_reply: ["正式版本中的答复无法唯一对应到此意见。", "A single adopted reply could not be matched to this opinion."],
  multiple_word_sources: ["意见来自多份 Word 文件，无法确定本次应附哪一份。", "The opinions come from several Word files. A single source copy could not be determined."],
  shared_parent: ["多个意见项引用同一父评论，无法唯一确定答复。", "Several opinion items point to this parent comment. A single reply could not be determined."],
  source_unavailable: ["无法读取并核对冻结的批注稿。", "The frozen annotated manuscript could not be read and verified."],
  source_identity_mismatch: ["意见记录的来源与冻结文件不一致。", "The opinion's recorded source does not match the frozen file."],
  comment_not_found: ["冻结文件中找不到对应的父评论。", "The parent comment could not be found in the frozen file."],
  comment_identity_mismatch: ["冻结文件中的批注或圈选位置与导入记录不一致。", "The comment or its anchor in the frozen file differs from the import record."],
  unsupported_comment: ["当前支持可唯一定位且圈选范围在同一段内的顶层批注。", "This export supports top-level comments with a unique anchor within one paragraph."],
  word_comment_mismatch: ["无法核对批注原话与正文圈选。", "The original comment and its quoted text could not be verified."],
  reply_text_unsupported: ["正式答复包含 Word 批注无法写入的字符。", "The adopted reply contains characters that cannot be written into a Word comment."],
  follow_up_unverifiable: ["无法重新核对追问、首次答复和冻结的协作者回件。", "The follow-up, first reply and frozen collaborator return could not be verified."],
  follow_up_already_answered: ["冻结回件中已有相同的后续正式答复，未再次追加。", "The frozen return already contains the same later reply, so it will not be appended again."],
  already_delivered: ["此 Word 历史已有这份正式答复。", "This formal reply is already in the Word conversation."],
  history_mismatch: ["无法核对历史索引与 Word 中的消息。", "The historical index and Word messages could not be matched."],
};
const wordThreadReasons: Record<string, [string, string]> = {
  comment_id_ambiguous: ["批注 ID 无法唯一确认。", "The comment ID could not be verified as unique."],
  comment_paragraph_unsupported: ["批注内容跨段或包含暂不支持的内容。", "The comment spans paragraphs or contains unsupported content."],
  comment_paragraph_identity_ambiguous: ["批注段落的标识无法唯一确认。", "The comment paragraph's identity could not be verified as unique."],
  comment_threads_missing: ["源文件缺少 Word 线程信息。", "The source file has no Word thread metadata."],
  comment_thread_identity_ambiguous: ["批注的线程关系无法唯一确认。", "The comment's thread identity could not be verified as unique."],
  comment_is_reply: ["此批注本身是线程答复。", "This comment is itself a thread reply."],
  comment_range_ambiguous: ["正文圈选范围无法唯一确认。", "The quoted range could not be verified as unique."],
  comment_range_crosses_paragraph: ["正文圈选范围跨段。", "The quoted range spans paragraphs."],
  comment_range_contains_unsupported_content: ["正文圈选包含暂不支持的 Word 内容。", "The quoted range contains unsupported Word content."],
  comment_identity_metadata_invalid: ["批注的 Word 标识记录不一致。", "The Word comment identity records are inconsistent."],
  comment_part_unsupported: ["源文件使用暂不支持的 Word 批注结构。", "The source file uses an unsupported Word comment structure."],
};

function WordReplyPreview({ preview, en }: { preview: WordReplyDeliveryPreviewDto; en: boolean }) {
  const say = (zh: string, english: string) => en ? english : zh;
  const heading = say("Word 批注答复预览", "Word comment reply preview");
  const calibration = {
    verified: say("已校准", "Calibrated"), needs_calibration: say("待校准", "Needs calibration"),
    draft: say("草稿", "Draft"), unavailable: say("当前状态不可读", "Current state unavailable"),
  };
  return <section className="word-reply-preview" aria-label={heading}>
    <h4>{heading}</h4>
    {preview.source && <details><summary>{say("批注稿来源", "Annotated manuscript source")} · {preview.source.name}</summary><p>SHA-256 <code>{preview.source.digest}</code></p></details>}
    <p>{say("回件答复署名", "Reply author in Word")} · <strong>{preview.author}</strong></p>
    {preview.items.some(item => item.status === "ready") && <p>{say("确认后，本地返修包会附上完整的「带批注答复的研究稿件.docx」。", "Confirm to include the complete annotated copy, 带批注答复的研究稿件.docx, in the local revision package.")}</p>}
    {preview.items.map((item, index) => <article key={item.itemId}>
      <h5>{item.summary.trim() ? item.summary : say(`第 ${index + 1} 条批注`, `Comment ${index + 1}`)}</h5>
      <details><summary>{say("查看批注与正式回复标识", "View comment and adopted reply IDs")}</summary>
        {item.parentCommentId && <p>{say("Word 父批注", "Word parent comment")} · <code>{item.parentCommentId}</code></p>}
        <p>{say("采用的正式回复版本", "Adopted reply version")} · <code>{item.replyRevisionId}</code></p>
        {item.status === "ready" && item.messages?.filter(message => message.replyRevisionId).map(message => <p key={message.paragraphId}>{say("先前正式答复版本", "Previous formal reply revision")} · <code>{message.replyRevisionId}</code></p>)}
      </details>
      <p>{say("当前校准状态", "Current calibration")} · {calibration[item.calibrationStatus]}</p>
      {item.status === "skipped" && (() => {
        const detail = item.detailReasons?.map(reason => wordThreadReasons[reason]?.[en ? 1 : 0]).filter(Boolean).join(en ? " " : "");
        return <p role="status">{say("此项无法写入 Word。", "This item cannot be written to Word.")} {detail?.trim() ? detail
          : wordReplySkipReasons[item.reason]?.[en ? 1 : 0] ?? say("无法确定唯一的批注与答复。", "A unique comment and reply could not be determined.")}</p>;
      })()}
      {[item.quote, item.commentText, item.replyText].some(Boolean) && <dl className="word-reply-texts">
        {item.quote && <div><dt>{say("正文圈选", "Quoted manuscript text")}</dt><dd>{item.quote}</dd></div>}
        {item.status === "ready" && item.messages ? item.messages.map((message, index) => <div key={message.paragraphId}>
          <dt>{index === 0 ? say("批注原话", "Original comment") : message.replyRevisionId ? say("先前的正式答复", "Previous formal reply") : say("先前的 Word 消息", "Previous Word message")}
            {message.author ? ` · ${message.author}` : ""}</dt><dd>{message.text}</dd>
        </div>) : item.commentText && <div><dt>{say("批注原话", "Original comment")}</dt><dd>{item.commentText}</dd></div>}
        {item.status === "ready" && !item.messages && item.followUp && <>
          <div><dt>{say("已发正式答复", "Previously sent adopted reply")}{item.followUp.firstReply.author ? ` · ${item.followUp.firstReply.author}` : ""}</dt><dd>{item.followUp.firstReply.text}</dd></div>
          {item.followUp.priorRound && <>
            <div><dt>{say("上轮追问", "Earlier follow-up")}{item.followUp.priorRound.followUp.author ? ` · ${item.followUp.priorRound.followUp.author}` : ""}</dt><dd>{item.followUp.priorRound.followUp.text}</dd></div>
            <div><dt>{say("第二次正式答复", "Second adopted reply")}</dt><dd>{item.followUp.priorRound.secondReply.text}</dd></div>
          </>}
          <div><dt>{say("协作者追问", "Collaborator follow-up")}{item.followUp.followUp.author ? ` · ${item.followUp.followUp.author}` : ""}</dt><dd>{item.followUp.followUp.text}</dd></div>
        </>}
        {item.replyText && <div><dt>{item.status === "ready" ? say("将写入的完整正式答复", "Full adopted reply to write") : say("正式答复", "Adopted reply")}</dt><dd>{item.replyText}</dd></div>}
      </dl>}
    </article>)}
    {!preview.items.some(item => item.status === "ready") && <p>{say("可取消附上 Word 副本，继续生成返修包。", "Clear the Word copy option to continue preparing the revision package.")}</p>}
  </section>;
}

const wordThreadTransferReasons: Record<string, [string, string]> = {
  source_anchor_unverified: ["无法核实源文件中的原圈选及其稿件位置。", "The original selection and its manuscript location could not be verified."],
  target_block_missing: ["所选稿件中找不到原圈选所属的稿件块。", "The selected manuscript no longer contains the original block."],
  target_quote_missing: ["所选稿件的对应块中已找不到原圈选文字。", "The original selection is absent from the corresponding block."],
  target_quote_ambiguous: ["所选稿件的对应块中有多处相同文字，无法唯一定位原圈选。", "The corresponding block contains multiple matches for the selection."],
  target_anchor_unsupported: ["所选稿件中此处的 Word 内容不能可靠地承载原圈选。", "The corresponding Word content cannot reliably hold this selection."],
  thread_identity_mismatch: ["源文件中的批注线程身份或消息关系与返修记录不一致。", "The source thread identity or message relationships differ from the delivery record."],
  source_delivery_mismatch: ["已发 Word 与所选返修索引的来源不一致。", "The sent Word file does not match the selected delivery index."],
  target_anchor_overlap: ["多个批注圈选在所选稿件中发生重叠，无法安全带入。", "Multiple selections overlap in the selected manuscript."],
};

function WordThreadTransferPreview({ preview, en }: { preview: WordThreadTransferPreviewDto; en: boolean }) {
  const say = (zh: string, english: string) => en ? english : zh;
  const heading = say("带到所选稿件的 Word 线程", "Word threads to carry into the selected manuscript");
  return <section className="word-reply-preview" aria-label={heading}>
    <h4>{heading}</h4>
    <p>{say("目标稿件修订", "Target manuscript revision")} · <code>{preview.targetRevisionId}</code></p>
    {preview.source && <p>{say("线程来源", "Thread source")} · {preview.source.name} · {preview.source.revisionId} · SHA-256 <code>{preview.source.digest}</code></p>}
    {!preview.items.length && <p role="status">{say("没有找到可带入的批注线程。", "No comment threads were found to transfer.")}</p>}
    {preview.items.map((item, index) => <article key={item.itemId}>
      <h5>{say(`讨论 ${index + 1}`, `Discussion ${index + 1}`)} · {item.status === "ready" ? say("已核对", "Verified") : say("待处理", "Needs attention")}</h5>
      {item.source && <p>{say("线程来源", "Thread source")} · {item.source.name}</p>}
      <details><summary>{say("查看所选意见、正式答复及来源版本", "Inspect issue, formal reply and source revision")}</summary>
        <p>{say("意见", "Issue")} · <code>{item.itemId}</code>{item.replyRevisionId && <> · {say("正式答复", "Formal reply")} <code>{item.replyRevisionId}</code></>}</p>
        {item.source && <p>{say("来源稿件修订", "Source manuscript revision")} · <code>{item.source.revisionId}</code> · SHA-256 <code>{item.source.digest}</code></p>}
      </details>
      {item.quote && <><p>{say("正文圈选", "Manuscript selection")}</p><blockquote>{item.quote}</blockquote></>}
      {item.status === "skipped" ? <p role="status">{wordThreadTransferReasons[item.reason]?.[en ? 1 : 0] ?? item.reason}</p> : <>
        <p>{say("目标块与范围", "Target block and range")} · {item.sectionId} / {item.blockId} · {item.start}–{item.end}</p>
        <ol>{item.messages.map((message, position) => <li key={message.paragraphId}>
          <p>{position === 0 ? say("根批注", "Root comment") : say("线程消息", "Thread message")} · {message.author.trim() ? message.author : say("未署名", "No author")}</p><blockquote>{message.text}</blockquote>
        </li>)}</ol>
        {item.appendReply && item.replyText && <div><p>{say("本次拟追加的正式答复", "Formal reply to append")}</p><blockquote>{item.replyText}</blockquote></div>}
      </>}
    </article>)}
    {(!preview.items.length || preview.items.some(item => item.status !== "ready")) && <p>{say("逐条核对来源，按需重新圈选后再预览。", "Check the source and, where offered, choose a new selection for each thread before previewing again.")}</p>}
  </section>;
}

function SingleRevisionDeliveryPreview({ delivery, manuscript, en }: { delivery: RevisionDeliveryPreviewDto; manuscript: ManuscriptVersion; en: boolean }) {
  const say = (zh: string, english: string) => en ? english : zh;
  const current = (active: boolean) => active ? say("当前版本", "Current version") : say("历史版本", "Historical version");
  const opinionStatus = (status: string) => status === "unchanged" ? say("未发现后续变化", "No later change detected") : say("后续变化，需复核", "Changed later; review needed");
  const changeStatus = (status: string) => status === "applicable" ? say("所选稿件中已核验", "Verified in the selected manuscript") : say("需要作者判断", "Author judgment required");
  const comparisonStatus = (status: string) => ({ current: say("当前", "Current"), historical: say("历史但仍可核验", "Historical and verifiable"),
    needs_review: say("需复核", "Review needed"), unavailable: say("来源不可访问", "Source unavailable"), unverifiable: say("无法核验", "Unverifiable") }[status] ?? status);
  const authorReason = (reason: string) => opinionAuthorReasonLabel(reason, en);
  const opinionLabel = (itemId: string) => {
    const index = delivery.selectedItems.findIndex(item => item.itemId === itemId);
    const summary = delivery.selectedItems[index]?.summary.trim();
    if (summary?.length) return summary;
    return index < 0 ? say("关联意见", "Linked opinion") : say(`所选意见 ${index + 1}`, `Selected opinion ${index + 1}`);
  };
  const verifiedWordingBlocks = new Set(delivery.authorAssociations?.flatMap(association => {
    const fact = association.fact;
    return fact.kind === "manuscript_statement_review" && delivery.authorAssociationStatuses?.some(status => status.associationId === association.id &&
      status.status === "current" && status.inSelectedManuscript && status.selectedRevisionId === manuscript.revisionId)
      ? [fact.blockId] : [];
  }));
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
    {delivery.authorStatements?.map(statement => <section key={statement.blockId} aria-label={say("稿件措辞与原复核依据", "Manuscript wording and historical review")}>
      {statement.wordingChange && <>
        <h4>{say("本次修改的稿件措辞", "Manuscript wording changed in this revision")}</h4>
        <p>{say("原句", "Previous")} · {statement.wordingChange.before}</p>
        <p>{say("现句，待作者判断", "Current wording, for author judgment")} · {statement.wordingChange.after}</p>
      </>}
      {statement.historicalReview?.status === "matched" ? <>
        <h4>{say("仍有原复核依据的段落", "Passage with historical review")}</h4>
        <blockquote>{statement.historicalReview.text}</blockquote>
        <p>{say("原复核保存于", "Review saved in")} · Results v{statement.resultMaterialRef.version ?? "?"}</p>
        <p>{say("原复核针对", "Review targeted")} · Results v{statement.historicalReview.review.target.version ?? "?"}</p>
        {statement.historicalReview.review.decision.kind === "comparison" && <p>{say("所选组", "Selected group")} · {statement.historicalReview.review.decision.group.kind === "missing" ? say("缺失分组", "Missing group") : en || statement.historicalReview.review.decision.group.group.endsWith("组") ? statement.historicalReview.review.decision.group.group : `${statement.historicalReview.review.decision.group.group}组`}</p>}
        <p>{say("原复核理由", "Historical review reason")} · {statement.historicalReview.review.reason}</p>
        <RunEvidenceDetails sources={statement.outputs.map(output => output.ref)} say={say} />
        <p>{say("此理由对应上面的原段。稿件现句仍由作者判断。", "This reason applies to the passage above. The author decides on the current manuscript wording.")}</p>
      </> : statement.historicalReview?.status === "unmatched" && (() => {
        const reason = statement.historicalReview.reason;
        const message = reason === "output_mismatch"
          ? say("旧 Results 复核与所选稿件引用的输出不一致。", "The earlier Results review and selected manuscript reference different outputs.")
          : reason === "text_changed_or_ambiguous"
            ? say("旧 Results 复核针对的段落无法在所选稿件中唯一匹配。", "The passage from the earlier Results review could not be uniquely matched in the selected manuscript.")
            : say("旧 Results 复核的来源目前无法读取。", "The source of the earlier Results review is currently unavailable.");
        return verifiedWordingBlocks.has(statement.blockId)
          ? <details><summary>{say("查看旧 Results 段落匹配", "View earlier Results passage matching")}</summary><p>{message}</p></details>
          : <p role="status">{message}</p>;
      })()}
    </section>)}
    {delivery.wordReplies && <WordReplyPreview preview={delivery.wordReplies} en={en} />}
    {delivery.wordThreadTransfer && <WordThreadTransferPreview preview={delivery.wordThreadTransfer} en={en} />}
    {delivery.groupObservations && <ObservationsPreview detail={delivery.groupObservations} en={en} testId="revision-observation-preview"
      title={say("正式答复的分组观测明细", "Group observations for the adopted reply")}
      association={`${say("对应正式答复", "Associated adopted response")} ${delivery.groupObservations.responseId}`} attachment={delivery.groupObservations} />}
    {delivery.overallObservations && <ObservationsPreview detail={delivery.overallObservations} en={en} testId="revision-overall-observation-preview"
      title={say("正式答复的总体统计依据", "Overall statistics supporting the adopted reply")}
      association={`${say("对应正式答复", "Associated adopted response")} ${delivery.replies.revisionId}`} attachment={delivery.overallObservations} />}
    {delivery.unitsObservations && <section aria-label={say("统计口径与复算附件", "Analysis units and recalculation attachment")}>
      <h4>{say("统计口径与复算附件", "Analysis units and recalculation attachment")}</h4>
      <p>{delivery.unitsObservations.path}</p>
      <details><summary>{say("附件摘要与对应句级依据", "Attachment digest and sentence evidence")}</summary>
        <p>SHA-256 <code>{delivery.unitsObservations.digest}</code></p>
        <p>{say("对应依据", "Evidence binding")} <code>{delivery.unitsObservations.bindingId}</code></p>
      </details>
    </section>}
    {delivery.figureGroupObservations && <FigureObservationsPreview detail={delivery.figureGroupObservations} source={delivery.figureGroupObservations.source}
      en={en} attachment={delivery.figureGroupObservations} />}
    <p>{say("核验限于版本、回执、范围及已有结构化修改关系；科学解释和自由文本完成声明需要作者判断。", "Verification covers versions, receipts, scope and existing structured changes. Scientific interpretations and free-text completion claims need author judgment.")}</p>
    <details><summary>{say("查看稿件、答复与矩阵的确切版本", "View exact manuscript, reply and matrix revisions")}</summary><dl>
      <dt>{say("所选稿件", "Selected manuscript")} · {current(delivery.manuscriptActive)}</dt>
      <dd>{manuscript.artifactId}@{manuscript.revisionId} · {say("稿件／草稿", "Manuscript / draft")}: {manuscript.manuscriptId} / {manuscript.draftId}{manuscript.receiptId ? ` · ${say("采纳回执", "Adoption receipt")}: ${manuscript.receiptId}` : ""}</dd>
      <dt>{say("正式回复", "Adopted reply")} · {current(delivery.replyActive)}</dt>
      <dd>{delivery.replies.artifactId}@{delivery.replies.revisionId} · {say("回执", "Receipt")}: {delivery.replies.receiptId} · SHA-256 {delivery.replyDigest}</dd>
      <dt>{say("对应意见矩阵", "Corresponding opinion matrix")} · {current(delivery.matrixActive)}</dt>
      <dd>{delivery.matrix.artifactId}@{delivery.matrix.revisionId} · {say("回执", "Receipt")}: {delivery.matrix.receiptId} · SHA-256 {delivery.matrixDigest}</dd>
    </dl></details>
    <h4>{say("所选意见与作者处置", "Selected opinions and author dispositions")}</h4>
    <div className="manuscript-preview-table-wrap" tabIndex={0} role="region" aria-label={say("所选意见表", "Selected opinions table")}>
      <table><thead><tr><th scope="col">{say("意见", "Opinion")}</th><th scope="col">{say("作者处置", "Author disposition")}</th><th scope="col">{say("工作状态", "Work state")}</th><th scope="col">{say("后续变化", "Later changes")}</th></tr></thead>
        <tbody>{delivery.selectedItems.map(item => <tr key={item.itemId}><td>{opinionLabel(item.itemId)}</td>
          <td>{label(item.disposition.kind)} · {item.disposition.reason}</td>
          <td>{say("回复", "Reply")}: {label(item.workStatus)}<br />{say("矩阵", "Matrix")}: {label(item.matrixWorkStatus)}</td>
          <td>{opinionStatus(delivery.currentOpinionStatuses.find(status => status.itemId === item.itemId)?.status ?? "needs_review")}</td></tr>)}</tbody>
      </table>
    </div>
    {delivery.changeStatuses.length > 0 && <section><h4>{say("已采纳修改关系", "Adopted change relationships")}</h4><ul>{delivery.changeStatuses.map((change, index) =>
      <li key={`${change.itemId}:${change.changeId}:${index}`}>{opinionLabel(change.itemId)} · {changeStatus(change.status)}</li>)}</ul></section>}
    {(delivery.authorAssociations?.length ?? 0) > 0 && <section aria-label={say("作者修改与证据交付", "Author change and evidence delivery")} style={{ overflowWrap: "anywhere" }}>
      <h4>{say("已选择的作者修改与证据", "Selected author changes and evidence")}</h4>
      <p>{say("只显示正式回复所选意见中明确关联的事实；历史事实不表示所选稿件仍包含该内容。", "Only facts explicitly linked to issues selected in the adopted reply are shown. A historical fact does not mean the selected manuscript still contains it.")}</p>
      {delivery.authorAssociations?.map((association) => {
        const fact = association.fact, state = delivery.authorAssociationStatuses?.find((entry) => entry.associationId === association.id),
          after = "version" in fact ? fact.version : fact.after;
        return <article key={association.id}>
          <h5>{authorFactLabel(fact, say)}</h5>
          <p>{opinionLabel(association.itemId)}</p>
          <details><summary>{say("查看关联的稿件位置和版本", "View linked manuscript location and revisions")}</summary>
            <p>{say("章节与内容块", "Section and block")} · <code>{fact.sectionId} / {fact.blockId}</code></p>
            {"base" in fact && <p>{fact.kind === "manuscript_statement_review" ? say("被复核的正式版本", "Reviewed adopted version") : say("正式基线", "Adopted baseline")} · <code>{fact.base.artifactId}@{fact.base.revisionId} · {fact.base.receiptId}</code></p>}
            <p>{fact.kind === "manuscript_statement_review" ? say("承载复核理由的正式版本", "Adopted version carrying the review reason") : say("正式版本", "Adopted version")} · <code>{after.artifactId}@{after.revisionId} · {after.receiptId}</code></p>
            {state && <p>{say("所选稿件版本", "Selected manuscript revision")} · <code>{state.selectedRevisionId}</code></p>}
            {"originalItemId" in fact && <p>{say("原意见标识", "Original opinion ID")} · <code>{fact.originalItemId}</code></p>}
          </details>
          {fact.kind === "text_change" ? <><p>{say("原文字", "Original text")} ({fact.before ? `${fact.before.start}–${fact.before.end}` : say("无", "None")}):</p><blockquote>{fact.before?.text ?? ""}</blockquote><p>{say("新文字", "New text")} ({fact.afterText ? `${fact.afterText.start}–${fact.afterText.end}` : say("无", "None")}):</p><blockquote>{fact.afterText?.text ?? ""}</blockquote></> : fact.kind === "manuscript_statement_review" ? <>
            <blockquote>{fact.review.text}</blockquote>
            <p>{say("稿件复核时填写的理由", "Reason recorded in the manuscript review")} · {fact.review.reason}</p>
            <p>{say("所选组", "Selected group")} · {fact.review.group.group ?? say("缺失分组", "Missing group")}</p>
            <RunEvidenceDetails sources={[fact.review.sources.old, fact.review.sources.new]} say={say} />
          </> : fact.kind === "manuscript_mapping_observation" ? <>
            <p>{say("对照映射", "Reference mapping")} · {fact.basis.mapping.key} · {say(`第 ${fact.basis.mapping.oldReference.version} 版`, `Version ${fact.basis.mapping.oldReference.version}`)} {fact.basis.mapping.before ?? say("无匹配", "No match")} → {say(`第 ${fact.basis.mapping.newReference.version} 版`, `Version ${fact.basis.mapping.newReference.version}`)} {fact.basis.mapping.after} · {say("新版对照记录号", "New reference record")} {fact.basis.mapping.newReference.record}</p>
            <p>{say("观测数据记录号", "Observation data record")} {fact.basis.observation.record}{fact.basis.observation.csvLine !== null ? ` · ${say("含表头 CSV 行号", "CSV line including header")} ${fact.basis.observation.csvLine}` : ""} · {fact.basis.observation.value} · {fact.basis.observation.group} · {say("纳入均值", "Included in mean")}</p>
            <RunEvidenceDetails sources={[fact.basis.newSourceRef]} say={say} />
          </> : fact.kind === "word_follow_up_overall_statistics" || fact.kind === "supplementary_group_comparison" ? <>
            {fact.kind === "supplementary_group_comparison" && <p>{say("所选组", "Selected group")} · {fact.group.group ?? say("缺失分组", "Missing group")} · {say("均值", "Mean")} {fact.before.mean ?? "—"} (n={fact.before.effectiveRows}) → {fact.after.mean ?? "—"} (n={fact.after.effectiveRows})</p>}
            <RunEvidenceDetails sources={[fact.oldSourceRef, fact.newSourceRef]} say={say} />
          </> : fact.kind === "analysis_units" ? <AnalysisUnitsFactSummary fact={fact} en={en} /> : <>
            <p>{say("证据摘录", "Evidence excerpt")}:</p><blockquote>{fact.citation.quote}</blockquote>
            <p>{fact.reference.bibliography?.title ?? say("题名缺失", "Title missing")}</p>
            <details><summary>{say("查看确切来源和书目", "View exact source and bibliography")}</summary>
              <p>{say("原文位置", "Source location")} · <code>{fact.citation.sourceRef.artifactId}@{fact.citation.sourceRef.revisionId} · {fact.citation.sourceRef.fragmentId} · {fact.citation.start}–{fact.citation.end} · {JSON.stringify(fact.citation.locator)}</code></p>
              <p>{say("书目版本", "Bibliography revision")} · <code>{fact.reference.id} · {fact.reference.bibliographyBinding.artifactId}@{fact.reference.bibliographyBinding.revisionId} · {fact.reference.bibliographyBinding.entryId}</code></p>
              {fact.citation.authorEvidence && <><p>{say("作者矩阵与行", "Author matrix and row")} · <code>{fact.citation.authorEvidence.matrixRef.artifactId}@{fact.citation.authorEvidence.matrixRef.revisionId} · {fact.citation.authorEvidence.rowId} · {fact.citation.authorEvidence.excerptKey}</code></p><p>{say("提供范围", "Provided scope")} · {fact.citation.authorEvidence.providedScope} · {fact.citation.authorEvidence.materialPart} · {fact.citation.authorEvidence.providedCoverage}</p></>}
            </details>
          </>}
          <p>{say("作者关联理由", "Author's relation reason")}: {association.reason}</p>
          {state && <p role={state.status === "needs_review" || state.status === "unavailable" ? "status" : undefined}>{say("关系状态", "Relation status")} · {comparisonStatus(state.status)} · {state.inSelectedManuscript ? say("所选稿件仍体现该事实", "The selected manuscript still reflects this fact") : say("保留为历史事实", "Retained as a historical fact")}{state.sourceNewer ? ` · ${say("来源有新版本", "A newer source version exists")}` : ""}{state.reasons.length ? ` · ${state.reasons.map(authorReason).join(" · ")}` : ""}</p>}
        </article>;
      })}
      {(delivery.authorAssociationHistory?.length ?? 0) > 0 && <details><summary>{say("查看历史关联理由", "View historical relation reasons")}</summary>{delivery.authorAssociationHistory?.map((entry, index) => <p key={`${entry.id}:${index}`}>{entry.itemId} · {entry.id} · {entry.reason}</p>)}</details>}
    </section>}
    {((delivery.authorClaimBindings?.length ?? 0) > 0 || (delivery.responseBindingHistory?.length ?? 0) > 0) && <section aria-label={say("回复句级依据交付", "Response range-level evidence delivery")} style={{ overflowWrap: "anywhere" }}>
      <h4>{say("回复中的确切文字与所选依据", "Exact response ranges and selected bases")}</h4>
      {delivery.authorClaimBindings?.map(claim => {
        const fact = delivery.authorAssociations?.find(entry => entry.id === claim.binding.referenceId)?.fact;
        return <article key={`${claim.responseId}:${claim.binding.id}`}>
          <blockquote>{claim.binding.text}</blockquote>
          <p role={claim.status === "needs_review" || claim.status === "unavailable" ? "status" : undefined}>{claimEvidenceStatus(claim, fact, say)}</p>
          {claim.reasons.length > 0 && <ul>{claim.reasons.map((reason, index) => <li key={index}>{authorReason(reason)}</li>)}</ul>}
          <p>{say("作者确认的对应理由", "Author's reason for confirming this link")} · {claim.binding.author?.reason}</p>
          <details><summary>{say("查看答复与依据标识", "View reply and evidence IDs")}</summary>
            <p>{say("答复、绑定与关联意见", "Reply, binding and linked opinions")} · <code>{claim.responseId} · {claim.binding.id} · {claim.itemIds.join(", ")}</code></p>
            <p>{say("答复范围与所选依据", "Response range and selected evidence")} · {claim.binding.start}–{claim.binding.end} · <code>{claim.binding.referenceId}</code></p>
            {fact?.kind === "text_change" && <p>{say("外部来源摘录位置不适用于正文修改", "An external source excerpt location does not apply to a text change")}</p>}
          </details>
        </article>;
      })}
      {(delivery.authorClaimBindings?.length ?? 0) > 0 && <p>{say("科学解释及未绑定文字仍未证实。", "Scientific interpretation and unbound text remain unverified.")}</p>}
      {(delivery.responseBindingHistory?.length ?? 0) > 0 && <details><summary>{say("查看回复的历史绑定", "View historical response bindings")}</summary>{delivery.responseBindingHistory?.map((entry, index) => <p key={`${entry.responseId}:${entry.binding.id}:${index}`}>{entry.responseId} · {entry.binding.start}–{entry.binding.end} · {entry.binding.text} · {entry.binding.author?.reason}</p>)}</details>}
    </section>}
    {delivery.comparisonReviews.length > 0 && <section><h4>{say("作者已复核的新旧报告比较", "Author-reviewed historical report comparisons")}</h4><ul>{delivery.comparisonReviews.map(review =>
      <li key={review.reviewId}>{review.itemIds.map(opinionLabel).join(" · ")} · {say("复核理由", "Review reason")} · {review.reason}</li>)}</ul></section>}
    {delivery.reports.length > 0 && <section><h4>{say("所引复现报告与目标", "Referenced reproduction reports and targets")}</h4><ul>{delivery.reports.map(report =>
      <li key={report.reportId}>
        <p>{report.included ? say("已选择纳入", "Selected for inclusion") : say("未纳入", "Not included")} · {report.purposes.map(purpose => purpose === "manuscript" ? say("稿件正文", "Manuscript") : say("意见比较依据", "Opinion comparison")).join(" · ")}</p>
        <details><summary>{say("查看报告版本与目标", "View report revision and targets")}</summary>
          <p>{say("报告与合同", "Report and contract")} · <code>{report.reportId} · {report.contractId}</code></p>
          <p>{say("正式版本与回执", "Adopted revision and receipt")} · <code>{report.artifactId}@{report.revisionId} · {report.receiptId}</code></p>
          <p>{say("目标", "Targets")} · <code>{report.targetIds.join(", ")}</code></p>
        </details>
        {report.items.length > 0 && <ul>{report.items.map((item, index) => <li key={`${item.itemId}:${item.targetId}:${index}`}>
          {opinionLabel(item.itemId)} · {say("报告值", "Reported")} · {item.reportedText} · {say("实际值", "Actual")} · {item.actual ?? say("未知", "Unknown")} {item.unit ?? ""} · {say("比较", "Comparison")} · {label(item.judgment)} · {say("执行", "Execution")} · {label(item.executionStatus)} · {label(item.timing)}
        </li>)}</ul>}
        {report.statuses.length > 0 && <ul>{report.statuses.map((status, index) => <li key={`${status.itemId}:${status.targetId}:${index}`}>
          {opinionLabel(status.itemId)} · {comparisonStatus(status.status)}{status.status === "needs_review" && delivery.comparisonReviews.some(review => review.itemIds.includes(status.itemId)) ? ` · ${say("作者已复核此次比较", "Author reviewed this comparison")}` : ""}{status.reasons.length ? ` · ${status.reasons.join(" · ")}` : ""}
        </li>)}</ul>}
      </li>)}</ul></section>}
    {delivery.issues.length > 0 && <section><h4>{say("待处理事项", "Items needing attention")}</h4><ul>{delivery.issues.map((issue, index) => <li key={index}>{issue}</li>)}</ul></section>}
    <details><summary>{say("查看完整版本索引", "View complete version index")}</summary><pre className="kernel-json">{JSON.stringify(readableIndex, null, 2)}</pre></details>
  </section>;
}

export function RevisionDeliveryPreview({ delivery, manuscript, en }: { delivery: RevisionDeliveryPreviewDto; manuscript: ManuscriptVersion; en: boolean }) {
  const entries = delivery.entries;
  if (!entries) return <SingleRevisionDeliveryPreview delivery={delivery} manuscript={manuscript} en={en} />;
  const say = (zh: string, english: string) => en ? english : zh;
  return <div className="revision-delivery-stack">
    {delivery.responseDocument && <section className="revision-delivery-letter" aria-label={say("逐条回复正文", "Response letter content")}>
      {delivery.responseDocument.paragraphs.map(({ text, role }, index) => {
        if (role === "title") return <h4 key={index}>{text}</h4>;
        if (role === "group") return <h5 key={index}>{text}</h5>;
        if (role === "item") return <h6 key={index}>{text}</h6>;
        if (role === "quote") return <blockquote key={index}>{text}</blockquote>;
        if (role === "label") return <p key={index}><strong>{text}</strong></p>;
        return <p key={index}>{text}</p>;
      })}
    </section>}
    {delivery.wordReplies && <WordReplyPreview preview={delivery.wordReplies} en={en} />}
    {delivery.wordThreadTransfer && <WordThreadTransferPreview preview={delivery.wordThreadTransfer} en={en} />}
    {delivery.figureGroupObservations && <FigureObservationsPreview detail={delivery.figureGroupObservations} source={delivery.figureGroupObservations.source}
      en={en} attachment={delivery.figureGroupObservations} />}
    {entries.map((entry, index) => <details key={entry.replies.revisionId} className="revision-delivery-card" open={entries.length === 1 || Boolean(entry.groupObservations ?? entry.overallObservations ?? entry.unitsObservations)}>
      <summary>{say(`第 ${index + 1} 份正式答复与关联矩阵`, `Formal reply ${index + 1} and linked matrix`)}</summary>
      <div className="revision-delivery-card-body"><SingleRevisionDeliveryPreview delivery={entry} manuscript={manuscript} en={en} /></div>
    </details>)}
  </div>;
}
