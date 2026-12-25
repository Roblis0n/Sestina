import { useContext, useEffect, useState } from "react";
import { OpinionDeliveryNavigation } from "./opinion-delivery-navigation.js";
import { revisionArchive } from "../../api/revision-archive-api.js";
import { manuscriptExportErrorMessage } from "../../api/safe-errors.js";
import { researchRoomApi } from "../../api/client.js";
import { desktop } from "../../api/desktop.js";
import { decodeExternalSnapshot } from "../../api/manuscript-external-dto.js";
import {
  decodeOpinionWordFollowUpIndex, decodeOpinionWordFollowUpPreview, decodeOpinionWordFollowUpRead, decodeOpinionWorkspace, sameOpinionManuscriptBinding, wordFollowUpIndexBytes,
  type OpinionManuscriptBindingDto, type OpinionWordFollowUpPreviewDto, type OpinionWordThreadStateDto, type OpinionWorkspaceDto,
} from "../../api/opinions-dto.js";
import { Button } from "../primitives/Button.js";
import { AuthorFact } from "./OpinionAuthorBasisPanel.js";

type Run = (work: () => Promise<void> | void) => Promise<void>;
type Conversation = Pick<OpinionWordFollowUpPreviewDto, "original" | "firstReply" | "priorRound" | "latestRound" | "messages">;
interface SourceFile { candidateId: string; name: string }
type Say = (zh: string, en: string) => string;
function wordState(value: OpinionWordFollowUpPreviewDto["externalState"]["sent"], say: Say) {
  return value === "resolved" ? say("已解决", "Resolved") : value === "open" ? say("未解决", "Open") : say("未知", "Unknown");
}

const differenceLabels: Record<string, [string, string]> = {
  sent_file_digest_mismatch: ["所选已发文件与返修索引中的文件不一致", "The selected sent file differs from the delivery index"],
  sent_conversation_mismatch: ["所选已发文件与索引记录的线程消息不一致", "The selected sent file differs from the thread recorded in the index"],
  sent_thread_mismatch: ["上次已发文件与原意见的圈选或原问题不一致", "The sent file differs from the original selection or question"],
  sent_formal_reply_ambiguous: ["上次已发文件中无法唯一定位第一次正式答复", "The first adopted reply has no unique match in the sent file"],
  returned_thread_ambiguous: ["回件中无法唯一定位原线程", "The original thread has no unique match in the return"],
  returned_thread_changed: ["回件改动了原问题、署名或圈选位置", "The return changed the question, author, or original selection"],
  existing_reply_changed_or_ambiguous: ["先前发言发生变化或无法明确对应", "A previous message changed or has no unique match"],
  reply_inserted_before_existing_conversation: ["回件在先前发言之间插入了内容", "The return inserted a message between earlier messages"],
  returned_reply_identity_ambiguous: ["回件的回复关系或标识需要核对", "The reply relationships or identifiers need checking"],
};

function PreviousReply({ projectId, conversation, busy, run, say }: {
  projectId: string; conversation: Conversation; busy: boolean; run: Run; say: Say;
}) {
  const { original, firstReply, priorRound, latestRound } = conversation;
  if (conversation.messages?.length) return <>
    <p>{say("原圈选", "Original selection")}</p><blockquote>{original.quote}</blockquote>
    <ol className="opinion-thread-history">{conversation.messages.map((message, index) => {
      const reply = message.reply;
      return <li key={message.durableId}>
        <strong>{reply ? say("作者正式答复", "Adopted reply") : index === 0 ? say("原问题", "Original question") : say("线程消息", "Thread message")}</strong>
        {message.author && " · " + message.author}
        <blockquote>{message.text}</blockquote>
        {reply && <details><summary>{say("这次正式答复的版本与依据", "Revision and evidence for this reply")}</summary>
          <p>{say("答复", "Reply")} · {reply.revisionId} · {reply.receiptId}</p>
          <p>{say("处置矩阵", "Disposition matrix")} · {reply.matrixRevisionId}</p>
          {reply.claimBindings.map(binding => {
            const basis = reply.authorAssociations.find(row => row.id === binding.referenceId);
            return <article key={binding.id}><blockquote>{binding.text}</blockquote>
              {basis && <AuthorFact fact={basis.fact} projectId={projectId} busy={busy} run={run} say={say} />}</article>;
          })}
        </details>}
      </li>;
    })}</ol>
  </>;
  return <>
    <p>{say("原圈选", "Original selection")}</p><blockquote>{original.quote}</blockquote>
    <p>{say("原问题", "Original question")}</p><blockquote>{original.text}</blockquote>
    <p>{say("第一次正式答复", "First adopted reply")} · {firstReply.revisionId}</p>
    <blockquote>{firstReply.text}</blockquote>
    {firstReply.claimBindings.length > 0 && <details>
      <summary>{say("查看第一次正式答复的句级依据", "Inspect sentence-level evidence for the first reply")}</summary>
      {firstReply.claimBindings.map(binding => {
        const association = firstReply.authorAssociations.find(entry => entry.id === binding.referenceId);
        return <article key={binding.id}><blockquote>{binding.text}</blockquote>
          <p>{binding.referenceId}</p>
          {association && <AuthorFact fact={association.fact} projectId={projectId} busy={busy} run={run} say={say} />}
        </article>;
      })}
    </details>}
    {priorRound && <>
      <p>{say("上轮追问", "Previous follow-up")}{priorRound.followUp.author && ` · ${priorRound.followUp.author}`}</p>
      <blockquote>{priorRound.followUp.text}</blockquote>
      <p>{say("第二次正式答复", "Second adopted reply")} · {priorRound.secondReply.revisionId}</p>
      <blockquote>{priorRound.secondReply.text}</blockquote>
    </>}
    {latestRound && <>
      <p>{priorRound ? say("第五条追问", "Follow-up in message five") : say("协作者追问", "Collaborator follow-up")}{latestRound.followUp.author && ` · ${latestRound.followUp.author}`}</p>
      <blockquote>{latestRound.followUp.text}</blockquote>
      <p>{priorRound ? say("第三次正式答复", "Third adopted reply") : say("第二次正式答复", "Second adopted reply")} · {latestRound.thirdReply.revisionId}{latestRound.thirdReply.author && ` · ${latestRound.thirdReply.author}`}</p>
      <blockquote>{latestRound.thirdReply.text}</blockquote>
    </>}
  </>;
}

export function OpinionWordThreadStateHistory({ records, en }: { records: OpinionWordThreadStateDto[]; en: boolean }) {
  const say: Say = (zh, english) => en ? english : zh;
  if (!records.length) return null;
  return <section aria-label={say("Word 回件状态记录", "Word return status records")}>
    <h4>{say("Word 回件状态记录", "Word return status records")}</h4>
    {records.map(record => <details key={record.id}>
      <summary>{wordState(record.externalState.sent, say)} → {wordState(record.externalState.returned, say)} · {record.returned.name}</summary>
      <p>{say("记录", "Record")} · <code>{record.id}</code></p>
      <p>{say("已发稿件修订", "Sent manuscript revision")} · <code>{record.manuscript.revisionId}</code></p>
      <dl>
        <dt>{say("已发 Word", "Sent Word")}</dt>
        <dd>{record.sent.name} · SHA-256 <code>{record.sent.digest}</code></dd>
        <dt>{say("协作者回件", "Collaborator return")}</dt>
        <dd>{record.returned.name} · SHA-256 <code>{record.returned.digest}</code></dd>
        <dt>{say("返修索引", "Revision delivery index")}</dt>
        <dd>SHA-256 <code>{record.indexDigest}</code></dd>
      </dl>
      <p>{say("当时发出的正式答复", "Adopted reply sent with the document")} · <code>{record.reply.revisionId}</code> · {record.reply.author}</p>
      <blockquote>{record.reply.text}</blockquote>
      <p>{say("本地意见是否结束由作者决定。", "The author decides when to close the local issue.")}</p>
    </details>)}
  </section>;
}

export function OpinionWordFollowUpHistory({ projectId, candidateId, itemId, en, busy, run }: {
  projectId: string; candidateId: string; itemId: string; en: boolean; busy: boolean; run: Run;
}) {
  const [conversation, setConversation] = useState<ReturnType<typeof decodeOpinionWordFollowUpRead>>();
  const navigation = useContext(OpinionDeliveryNavigation);
  const manuscriptId = conversation?.manuscript?.manuscriptId;
  const roundCandidateId = conversation?.roundCandidateId;
  const say: Say = (zh, english) => en ? english : zh;
  return <section aria-label={say("追问所接续的原线程", "Original thread continued by this follow-up")}>
    <Button type="button" variant="quiet" disabled={busy} onClick={() => void run(async () => {
      setConversation(await researchRoomApi.kernel(projectId, "workflow_opinions_word_follow_up_read",
        { input: { candidateId, itemId } }, decodeOpinionWordFollowUpRead));
    })}>{say("读取原问题和此前问答", "Read the original question and previous conversation")}</Button>
    {conversation && <>
      {navigation && manuscriptId && roundCandidateId && conversation.deliveries.map(row =>
        <Button type="button" key={row.historyId} variant="quiet" disabled={busy}
          onClick={() => { navigation.prepare({ manuscriptId, historyId: row.historyId, focus: "history" },
            { roundCandidateId, itemId, view: "item" }); }}>
          {say("查看对应交付", "View matching delivery")} · {row.name} · {new Date(row.createdAt).toLocaleString(en ? "en" : "zh-CN")}
        </Button>)}
      <details><summary>{say("已发 Word 与回件的文件信息", "Sent and returned file details")}</summary>
        {conversation.manuscript && <p>{say("协作者收到的稿件修订", "Manuscript revision sent to collaborator")} · {conversation.manuscript.revisionId}</p>}
        {conversation.historyManuscript && <p>{say("原意见所属稿件修订", "Manuscript revision of original opinion")} · {conversation.historyManuscript.revisionId}</p>}
        <p>{say("已发 Word", "Sent Word file")} · {conversation.sent.name} · SHA-256 {conversation.sent.digest}</p>
        <p>{say("协作者回件", "Collaborator return")} · {conversation.returned.name} · SHA-256 {conversation.returned.digest}</p>
      </details>
      <PreviousReply projectId={projectId} conversation={conversation} busy={busy} run={run} say={say} />
      <p>{say("回件中的 Word 线程状态", "Thread status reported in the Word return")} · {wordState(conversation.returnedState, say)}</p>
    </>}
  </section>;
}

export function OpinionWordFollowUp({ projectId, candidateId, draftId, itemId, manuscript, en, busy, disabled, run, onImported, historyId }: {
  projectId: string; candidateId: string; draftId: string; itemId: string; manuscript: OpinionManuscriptBindingDto;
  en: boolean; busy: boolean; disabled: boolean; run: Run; onImported: (value: OpinionWorkspaceDto) => void;
  historyId?: string;
}) {
  const [sent, setSent] = useState<SourceFile>();
  const [returned, setReturned] = useState<SourceFile>();
  const [index, setIndex] = useState<{ name: string } & ReturnType<typeof decodeOpinionWordFollowUpIndex>>();
  const [preview, setPreview] = useState<OpinionWordFollowUpPreviewDto>();
  const [selected, setSelected] = useState<string[]>([]);
  const [added, setAdded] = useState(false);
  const [recordedId, setRecordedId] = useState<string>();
  const say: Say = (zh, english) => en ? english : zh;
  const bridge = desktop();
  const [historyError, setHistoryError] = useState<string>();
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!historyId) return;
    let active = true;
    setHistoryError(undefined);
    void revisionArchive(projectId, { manuscriptId: manuscript.manuscriptId, operation: "word", historyId }).then(result => {
      if (!active) return;
      if (!result.sourceCandidateId || !result.deliveryIndex) throw Error("revision_word_missing");
      const parsed = decodeOpinionWordFollowUpIndex(result.deliveryIndex, manuscript);
      setIndex({ ...parsed, name: "返修来源与版本索引.json" });
      const word = result.deliveryIndex.wordThreadTransfer ?? result.deliveryIndex.wordReplies;
      const path = word && typeof word === "object" && "path" in word && typeof word.path === "string" ? word.path : "Word";
      setSent({ candidateId: result.sourceCandidateId, name: path });
    }).catch((error: unknown) => { if (active) setHistoryError(error instanceof Error ? error.message : "revision_archive_missing"); });
    return () => { active = false; };
  }, [projectId, manuscript.manuscriptId, manuscript.artifactId, historyId, retry]);
  if (!bridge) return null;
  const input = sent && returned && index ? {
    candidateId, draftId, itemId, sentCandidateId: sent.candidateId, returnCandidateId: returned.candidateId, deliveryIndex: index.value,
  } : undefined;
  const sentManuscript = index?.manuscript ?? manuscript;
  const active = preview?.draftId === draftId ? preview : undefined;
  const reset = () => { setPreview(undefined); setSelected([]); setAdded(false); setRecordedId(undefined); };
  const pick = (update: (file: SourceFile) => void) => void run(async () => {
    const session = await researchRoomApi.kernelSession();
    const result = await bridge.methods.importManuscriptExternal({ projectId, sessionGeneration: session.sessionGeneration,
      manuscriptId: sentManuscript.manuscriptId, baselineDraftId: sentManuscript.draftId, baselineReceiptId: sentManuscript.receiptId, requestId: crypto.randomUUID() });
    if (!result.ok) throw Error(result.error?.code ?? "operation_failed");
    const value = result.value as { cancelled?: boolean; candidate?: unknown } | undefined;
    if (value?.cancelled) return;
    const file = decodeExternalSnapshot(value?.candidate);
    if (file.format !== "docx" || !sameOpinionManuscriptBinding(file.baseline, sentManuscript)) throw Error("relation_mismatch");
    update(file);
    reset();
  });
  return <details className="opinion-word-follow-up" open={historyId ? true : undefined}>
    <summary>{say("接回 Word 线程追问", "Import follow-ups in this Word thread")}</summary>
    {historyId ? historyError ? <p role="alert">{manuscriptExportErrorMessage(new Error(historyError), en)}
      <Button type="button" onClick={() => { setRetry(n => n + 1); }}>{say("重试", "Retry")}</Button></p>
      : <p role="status">{sent ? say("已从本次交付核对带批注 Word 和版本索引。", "Verified the annotated Word document and index for this delivery.")
        : say("正在核对历史返修包…", "Checking the revision package…")}</p> :
    <label>{say("上次返修来源与版本索引", "Previous revision delivery index")}
      <input type="file" accept=".json,application/json" disabled={disabled || busy} onChange={event => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = "";
        if (file) void run(async () => {
          if (file.size > wordFollowUpIndexBytes) throw Error("file_too_large");
          const parsed = decodeOpinionWordFollowUpIndex(JSON.parse(await file.text()), manuscript);
          if (!sameOpinionManuscriptBinding(parsed.manuscript, sentManuscript)) { setSent(undefined); setReturned(undefined); }
          setIndex({ name: file.name, ...parsed });
          reset();
        });
      }} />
    </label>}
    {index ? <p>{index.name} · {say("已发稿件修订", "Sent manuscript revision")} {index.manuscript.revisionId}</p>
      : <p>{say("已发稿件是后续版本时，请先选择对应返修索引。", "Choose the delivery index first when the sent manuscript is a later revision.")}</p>}
    <div className="kernel-actions">
      {!historyId && <Button type="button" disabled={disabled || busy} onClick={() => { pick(setSent); }}>{say("选择上次已发 Word 文件", "Choose previously sent Word file")}</Button>}
      {sent && <span>{sent.name}</span>}
      <Button type="button" disabled={disabled || busy || Boolean(historyId && !sent)} onClick={() => { pick(setReturned); }}>{say("选择协作者 Word 回件", "Choose collaborator’s Word return")}</Button>
      {returned && <span>{returned.name}</span>}
    </div>
    <Button type="button" disabled={disabled || busy || !input} onClick={() => void run(async () => {
      if (!input) return;
      reset();
      const next = await researchRoomApi.kernel(projectId, "workflow_opinions_word_follow_up_preview", { input }, decodeOpinionWordFollowUpPreview);
      if (next.candidateId !== candidateId || next.draftId !== draftId || next.itemId !== itemId ||
          next.sentCandidateId !== sent?.candidateId || next.returnCandidateId !== returned?.candidateId ||
          !sameOpinionManuscriptBinding(next.manuscript, sentManuscript) ||
          next.historyManuscript && !sameOpinionManuscriptBinding(next.historyManuscript, manuscript)) throw Error("relation_mismatch");
      setPreview(next);
    })}>{say("预览回件中的追问", "Preview follow-ups in the return")}</Button>
    {added && <p role="status">{say("所选追问已加入待处理事项。", "The selected follow-ups were added as pending issues.")}</p>}
    {recordedId && <p role="status">{say("已记录 Word 回件状态", "Word return status recorded")} · <code>{recordedId}</code></p>}
    {active && <section aria-label={say("Word 线程回件预览", "Word thread return preview")}>
      <p>{say("协作者收到的稿件修订", "Manuscript revision sent to collaborator")} · {active.manuscript.revisionId}</p>
      {active.historyManuscript && <p>{say("原意见所属稿件修订", "Manuscript revision of original opinion")} · {active.historyManuscript.revisionId}</p>}
      <PreviousReply projectId={projectId} conversation={active} busy={busy} run={run} say={say} />
      <p>{say("Word 自报的线程状态", "Word-reported thread status")} · {wordState(active.externalState.sent, say)} → {wordState(active.externalState.returned, say)}</p>
      {active.differences.length > 0 && <section aria-label={say("线程差异", "Thread differences")}>
        <p>{say("请核对两份文件中的线程差异。无法唯一对应的追问不能在此确认。", "Review the differences between the files. Follow-ups with an ambiguous match cannot be confirmed here.")}</p>
        {active.differences.map((row, i) => {
          const indexDifference = row.code === "sent_file_digest_mismatch" || row.code === "sent_conversation_mismatch";
          return <details open key={`${row.code}:${i}`}>
            <summary>{differenceLabels[row.code]?.[en ? 1 : 0] ?? say("查看线程差异", "Show thread difference")}</summary>
            <p>{indexDifference ? say("索引记录", "Recorded in the index") : say("上次已发", "Previously sent")}</p><pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{JSON.stringify(row.sent, null, 2)}</pre>
            <p>{indexDifference ? say("所选已发文件", "Selected sent file") : say("协作者回件", "Collaborator return")}</p><pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{JSON.stringify(row.returned, null, 2)}</pre>
          </details>;
        })}
      </section>}
      <p role="status">{active.followUps.length === 0 && active.differences.length === 0 ? say("新增追问 0 条", "New follow-ups: 0") :
        say(`可加入的新增追问 ${active.differences.length ? 0 : active.followUps.filter(row => row.supported && !row.alreadyImported).length} 条`,
          `New follow-ups available to add: ${active.differences.length ? 0 : active.followUps.filter(row => row.supported && !row.alreadyImported).length}`)}</p>
      {active.stateRecord && <>
        <p>{say("本地意见是否结束由作者决定。", "The author decides when to close the local issue.")}</p>
        {active.stateRecord.alreadyRecorded ? <p role="status">{say("此回件状态已记录", "This return status is already recorded")} · <code>{active.stateRecord.id}</code></p>
          : <Button type="button" disabled={disabled || busy} onClick={() => void run(async () => {
            if (!input) return;
            const recordId = active.stateRecord?.id;
            const updated = await researchRoomApi.kernel(projectId, "workflow_opinions_word_follow_up_import",
              { input: { ...input, previewHash: active.previewHash, followUpIds: [], recordState: true, requestId: crypto.randomUUID() } }, decodeOpinionWorkspace);
            const recorded = updated.round.wordThreadStates?.find(row => row.id === recordId);
            if (updated.candidateId !== candidateId || recorded?.itemId !== itemId ||
                recorded.sent.digest !== active.sentDigest || recorded.returned.digest !== active.returnedDigest) throw Error("relation_mismatch");
            onImported(updated);
            reset();
            setRecordedId(recorded.id);
          })}>{say("记录这次 Word 状态变化", "Record this Word status change")}</Button>}
      </>}
      {active.followUps.map(row => <article key={row.id}>
        <label><input type="checkbox" disabled={disabled || busy || active.differences.length > 0 || !row.supported || row.alreadyImported} checked={selected.includes(row.id)}
          onChange={event => {
            const checked = event.currentTarget.checked;
            setSelected(ids => checked ? [...ids, row.id] : ids.filter(id => id !== row.id));
          }} />
          {row.alreadyImported ? say("已加入待处理事项", "Previously added") : row.supported ? say("选择此追问", "Select this follow-up") : say("需核对线程差异", "Review thread differences")}
        </label>
        <blockquote>{row.text}</blockquote><p>{row.author} {row.date}</p>
      </article>)}
      {active.differences.length === 0 && active.followUps.some(row => row.supported && !row.alreadyImported) && <Button type="button" disabled={disabled || busy || selected.length === 0}
        onClick={() => void run(async () => {
          if (!input) return;
          const updated = await researchRoomApi.kernel(projectId, "workflow_opinions_word_follow_up_import",
            { input: { ...input, previewHash: active.previewHash, followUpIds: selected, requestId: crypto.randomUUID() } }, decodeOpinionWorkspace);
          if (updated.candidateId !== candidateId) throw Error("relation_mismatch");
          onImported(updated);
          setPreview(undefined); setSelected([]); setAdded(true);
        })}>{say("确认，仅加入所选追问", "Confirm and add selected follow-ups")}</Button>}
    </section>}
  </details>;
}
