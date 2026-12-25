import { useState } from "react";
import { researchRoomApi } from "../../api/client.js";
import { decodeAnalysisTableJoinComparison, type AnalysisTableJoinComparisonDto } from "../../api/analysis-table-join-dto.js";
import type { ManuscriptEditBlockDto, ManuscriptEditEvidenceDto, ManuscriptEditHistoryDto, ManuscriptEditReplyDto, ManuscriptEditVersionDto } from "../../api/manuscript-edit-dto.js";
import type { RevisionDeliveryNavigationDto } from "../../api/revision-delivery-dto.js";
import { Button } from "../primitives/Button.js";
import { AnalysisTableJoinObservations } from "./AnalysisTableJoinObservations.js";
import { OpinionAnalysisUnits } from "./OpinionAnalysisUnits.js";
import { analysisTableJoinError } from "./AnalysisTableJoinPreview.js";

export function manuscriptText(value: string, block?: ManuscriptEditBlockDto | null): string {
  return (block?.references ?? []).reduce((text, { token, label }) => token ? text.replaceAll(token, label) : text, value);
}

export function manuscriptVersionLabel(version: ManuscriptEditVersionDto, en: boolean) {
  return `${version.title} · v${version.version} · ${version.revisionId ? (en ? "Adopted" : "已采纳") : (en ? "Draft" : "草稿")}`;
}

export function manuscriptReplyTarget(reply: ManuscriptEditReplyDto): RevisionDeliveryNavigationDto {
  return { roundCandidateId: reply.roundCandidateId, itemId: reply.itemId, replyRevisionId: reply.replyRevisionId, view: "reply" };
}

export function ManuscriptEvidenceDetails({ evidence, projectId, en }: { evidence: ManuscriptEditEvidenceDto; projectId: string; en: boolean }) {
  const say = (zh: string, english: string) => en ? english : zh;
  const [comparison, setComparison] = useState<AnalysisTableJoinComparisonDto>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const refs = evidence.observations;
  async function open() {
    if (!refs || busy) return;
    setBusy(true); setError(undefined);
    try {
      const result = await researchRoomApi.kernel(projectId, "workflow_table_join_results_compare", {
        input: { resultRef: refs.resultRef, newSourceRef: refs.newSourceRef },
      }, decodeAnalysisTableJoinComparison);
      const exact = (a: typeof refs.resultRef, b: typeof refs.resultRef) => a.projectId === b.projectId && a.runId === b.runId &&
        a.output.candidateId === b.output.candidateId && a.output.digest === b.output.digest;
      if (result.differences.length || !exact(result.old.sourceRef, refs.resultRef) || !exact(result.next.sourceRef, refs.newSourceRef)) throw Error("source_changed");
      setComparison(result);
    } catch (failure) { setError(failure); }
    finally { setBusy(false); }
  }
  return <details className="manuscript-edit-evidence">
    <summary>{evidence.label} · {evidence.scope === "direct" ? say("正文依据", "Manuscript evidence") : say("澄清背景", "Background for clarification")}</summary>
    {evidence.reason && <p>{evidence.reason}</p>}
    {evidence.units && <OpinionAnalysisUnits fact={evidence.units} projectId={projectId} en={en} />}
    {evidence.sourceRef && <p>{evidence.sourceRef.output.name} · Run <code>{evidence.sourceRef.runId}</code></p>}
    {evidence.targetRevisionId && <p>{say("确切研究对象版本", "Exact research object revision")} · <code>{evidence.targetRevisionId}</code></p>}
    {(evidence.before ?? evidence.after) && <dl className="manuscript-edit-facts">
      {evidence.before && <div><dt>{evidence.oldVersion === undefined ? say("原研究版本", "Previous research version") : `v${evidence.oldVersion}`}</dt>
        <dd>{say("有效观测数", "Effective observations")} {evidence.before.effectiveRows} · {say("均值", "Mean")} {evidence.before.mean ?? "—"}</dd></div>}
      {evidence.after && <div><dt>{evidence.newVersion === undefined ? say("后续研究版本", "Later research version") : `v${evidence.newVersion}`}</dt>
        <dd>{say("有效观测数", "Effective observations")} {evidence.after.effectiveRows} · {say("均值", "Mean")} {evidence.after.mean ?? "—"}</dd></div>}
    </dl>}
    {refs && <>
      <p>{refs.resultRef.output.name} · Run <code>{refs.resultRef.runId}</code><br />{refs.newSourceRef.output.name} · Run <code>{refs.newSourceRef.runId}</code></p>
      {comparison ? <AnalysisTableJoinObservations projectId={projectId} en={en} comparison={comparison} group={refs.group} onClose={() => { setComparison(undefined); }} />
        : <Button type="button" variant="quiet" disabled={busy} onClick={() => void open()}>{say("展开实际观测和分组", "Inspect observations and grouping")}</Button>}
    </>}
    {error !== undefined && <p role="alert">{analysisTableJoinError(error, en)}</p>}
  </details>;
}

export function ManuscriptRecordedEdit({ item, projectId, en, onOpenReply, onOpenDelivery, onOpenDraft }: {
  item: ManuscriptEditHistoryDto; projectId: string; en: boolean; onOpenReply?: (target: RevisionDeliveryNavigationDto) => void;
  onOpenDelivery?: (historyId: string, candidateId?: string) => void; onOpenDraft?: (draftId: string) => void;
}) {
  const say = (zh: string, english: string) => en ? english : zh;
  const reply = item.reply;
  const evidenceById = new Map(item.evidence.map(value => [value.id, value]));
  const reviewed = new Set(item.reviews.flatMap(review => review.evidenceIds));
  return <details className="manuscript-edit-card">
    <summary>{item.sectionTitle} · {manuscriptVersionLabel(item.version, en)}</summary>
    <dl className="manuscript-edit-facts">
      <div><dt>{say("修改前", "Before")}</dt><dd className="manuscript-edit-text">{item.before}</dd></div>
      <div><dt>{say("修改后", "After")}</dt><dd className="manuscript-edit-text">{item.after}</dd></div>
      <div><dt>{say("作者修改理由", "Author's reason for the edit")}</dt><dd>{item.reason}</dd></div>
    </dl>
    {reply && <section>
      <h4>{say("来源意见及正式答复", "Source opinion and adopted reply")}</h4>
      <blockquote className="manuscript-edit-text">{reply.question}</blockquote>
      {reply.sentences.filter(sentence => item.replySentenceIds.includes(sentence.id)).map(sentence => <blockquote key={sentence.id} className="manuscript-edit-text">{sentence.text}</blockquote>)}
      {onOpenReply && <Button type="button" variant="quiet" onClick={() => { onOpenReply(manuscriptReplyTarget(reply)); }}>{say("查看确切正式答复及依据", "Open exact adopted reply and evidence")}</Button>}
    </section>}
    {item.reviews.length > 0 && <section><h4>{say("终稿措辞的作者复核", "Author's wording review")}</h4><ul>{item.reviews.map(review => <li key={`${review.start}-${review.end}`}>
      <blockquote className="manuscript-edit-text">{review.text}</blockquote><p>{review.reason}</p>
      {review.evidenceIds.map(id => {
        const evidence = evidenceById.get(id);
        return evidence ? <ManuscriptEvidenceDetails key={id} {...{ evidence, projectId, en }} />
          : <p key={id} role="alert">{say("本句依据暂不可用", "Evidence unavailable")} · <code>{id}</code></p>;
      })}
    </li>)}</ul></section>}
    {item.evidence.filter(value => !reviewed.has(value.id)).map(value => <ManuscriptEvidenceDetails key={value.id} evidence={value} {...{ projectId, en }} />)}
    <div className="action-row">
      {item.collation && onOpenDelivery && <Button type="button" variant="quiet" onClick={() => { if (item.collation) onOpenDelivery(item.collation.historyId, item.collation.candidateId); }}>{say("回查发件与本次合稿裁决", "Trace the delivery and exact merge selections")}</Button>}
      {onOpenDraft && <Button type="button" variant="quiet" onClick={() => { onOpenDraft(item.version.draftId); }}>{say("打开这份稿件", "Open this manuscript version")}</Button>}
    </div>
    <details><summary>{say("版本及回执", "Version and receipt")}</summary><p><code>{item.version.revisionId ?? item.version.draftId}</code>{item.version.receiptId && <> · <code>{item.version.receiptId}</code></>}</p></details>
  </details>;
}
