import { useEffect, useRef, useState } from "react";
import { researchRoomApi } from "../../api/client.js";
import { decodeCorrectionDeliveryDraft, type CorrectionPaperDto, type CorrectionReplyAnswer, type CorrectionReplyWorkspaceDto } from "../../api/correction-publication-dto.js";
import type { CorrectionRefs } from "../../api/observation-correction-dto.js";
import { decodeReview, type KernelReviewDto } from "../../api/kernel-dto.js";
import type { RevisionDeliveryEntryPointDto, RevisionDeliveryNavigationDto } from "../../api/revision-delivery-dto.js";
import { Button } from "../primitives/Button.js";

export function correctionReplyAnswers(view: CorrectionReplyWorkspaceDto, answers: Record<string, CorrectionReplyAnswer>) {
  const result: CorrectionReplyAnswer[] = [];
  for (const item of view.items) {
    const answer = answers[item.itemId];
    if (!answer?.text.trim() || !answer.reason.trim() || !view.blocks.some(block => block.blockId === answer.blockId)) return;
    result.push({ ...answer, text: answer.text.trim(), reason: answer.reason.trim() });
  }
  return result.length ? result : undefined;
}

export function ObservationCorrectionReplies({ projectId, paper, historyId, view, afterRefs, en, busy, readOnly, onHistory, onReview, onReviewId,
  onOpinion, onDelivery, onDirtyChange, perform }: {
  projectId: string; paper: CorrectionPaperDto; historyId?: string; view?: CorrectionReplyWorkspaceDto; afterRefs: CorrectionRefs;
  en: boolean; busy: boolean; readOnly: boolean; onHistory: (id: string) => void;
  onReview: (review: KernelReviewDto) => void; onReviewId: (id: string) => void;
  onOpinion: (target: RevisionDeliveryNavigationDto, entry: RevisionDeliveryEntryPointDto) => void;
  onDelivery: (entry: RevisionDeliveryEntryPointDto) => void; onDirtyChange: (dirty: boolean) => void;
  perform: (task: () => Promise<void>) => void;
}) {
  const say = (zh: string, english: string) => en ? english : zh;
  const [local, setLocal] = useState<Record<string, CorrectionReplyAnswer>>({});
  const [confirmed, setConfirmed] = useState(false);
  const [includeRecords, setIncludeRecords] = useState(false);
  const [note, setNote] = useState("");
  const [target, setTarget] = useState("");
  const dirty = useRef(false);
  const markDirty = (value: boolean) => { dirty.current = value; onDirtyChange(value); };
  useEffect(() => () => { if (dirty.current) onDirtyChange(false); }, [onDirtyChange]);
  const values = { ...Object.fromEntries(view?.answers.map(answer => [answer.itemId, answer]) ?? []), ...local };
  const answer = (itemId: string) => values[itemId] ?? { itemId, blockId: "", text: "", reason: "" };
  const answers = view && correctionReplyAnswers(view, values);
  const pendingReviewId = view?.pendingReviewId;
  const deliveryHistoryId = view?.deliveryHistoryId;
  const existingDelivery = view?.deliveryDraft;
  const block = view?.blocks.find(item => item.blockId === target);
  const payload = { manuscriptId: paper.manuscriptId, historyId, afterRefs };
  const review = () => { perform(async () => {
    if (!historyId || !view || readOnly || !confirmed || view.stage === "done" || view.stage === "write" && !answers) return;
    const review = await researchRoomApi.kernel(projectId, "workflow_observation_correction", { input: { ...payload, action: "reply_review",
      ...(view.stage === "write" ? { answers } : {}), confirmationDigest: view.confirmationDigest, confirmed: true } }, decodeReview);
    markDirty(false); onReview(review);
  }); };
  const createDelivery = () => { perform(async () => {
    if (!historyId || view?.stage !== "done" || readOnly || !note.trim()) return;
    const draft = await researchRoomApi.kernel(projectId, "workflow_observation_correction", { input: { ...payload,
      action: "delivery_draft", includeRecords, note: note.trim(), confirmationDigest: view.confirmationDigest, confirmed: true } }, decodeCorrectionDeliveryDraft);
    if (draft.manuscriptId !== paper.manuscriptId) throw Error("invalid_observation_correction_projection");
    markDirty(false);
    onDelivery({ manuscriptId: draft.manuscriptId, draftId: draft.manuscriptDraftId, deliveryDraftId: draft.draftId, focus: "compose" });
  }); };
  return <section aria-label={say("正式答复与返修", "Formal replies and revision delivery")}>
    <h2>{say("正式答复与返修", "Formal replies and revision delivery")}</h2>
    {!paper.history.length ? <p role="status">{say("这个底稿没有可核实的既有返修。", "No prior revision delivery could be verified for this base manuscript.")}</p> : <label>{say("依据的原返修交付", "Previous revision delivery")}
      <select value={historyId ?? ""} disabled={busy || dirty.current} onChange={event => { onHistory(event.target.value); }}>
        <option value="">{say("选择原返修交付", "Choose the previous delivery")}</option>
        {paper.history.map((row, index) => <option value={row.historyId} key={row.historyId}>{say(`交付 ${index + 1} · ${row.replyCount} 项正式答复`, `Delivery ${index + 1} · ${row.replyCount} formal replies`)}</option>)}
      </select>
    </label>}
    {view && <>
      <p>{say("已采纳的更正稿", "Adopted corrected manuscript")} · v{view.version}</p>
      {view.facts.length > 0 && <details open><summary>{say("复算与稿件证据", "Recalculation and manuscript evidence")}</summary><ul>{view.facts.map((fact, index) => <li key={index}>{fact}</li>)}</ul></details>}
      {view.items.map((item, index) => {
        const current = answer(item.itemId);
        const correctedRevisionId = item.correctedRevisionId;
        const update = (patch: Partial<CorrectionReplyAnswer>) => { setLocal(previous => ({ ...previous, [item.itemId]: { ...current, ...patch } })); setConfirmed(false); markDirty(true); };
        return <article key={item.itemId} className="correction-inset">
          <h3>{say("原意见", "Original comment")} {index + 1}</h3><blockquote>{item.question}</blockquote>
          <details><summary>{say("原正式答复与证据", "Original formal reply and evidence")}</summary><blockquote>{item.previous}</blockquote>
            <ul>{item.evidence.map((fact, index) => <li key={index}>{fact}</li>)}</ul>
            <Button type="button" variant="quiet" onClick={() => { onOpinion({ roundCandidateId: item.roundCandidateId, itemId: item.itemId, replyRevisionId: item.revisionId, view: "reply" },
              { manuscriptId: paper.manuscriptId, draftId: paper.baseDraftId, focus: "opinions", ...(historyId ? { historyId } : {}) }); }}>{say("打开原正式答复", "Open original formal reply")}</Button>
          </details>
          {view.stage === "write" ? <fieldset className="correction-form" disabled={busy || readOnly}>
            <legend>{say("本项更正", "Correction for this comment")}</legend>
            <label>{say("更正稿中的依据段落", "Evidence block in the corrected manuscript")}
              <select value={current.blockId} onChange={event => { update({ blockId: event.target.value }); setTarget(event.target.value); }}>
                <option value="">{say("选择对应稿件块", "Choose the corresponding manuscript block")}</option>
                {view.blocks.map((block, index) => <option key={block.blockId} value={block.blockId}>{index + 1}. {block.section} · {block.text.slice(0, 85)}</option>)}
              </select>
            </label>
            {block && target === current.blockId && <blockquote>{block.text}</blockquote>}
            <label>{say("更正答复", "Corrected reply")}<textarea value={current.text} rows={4} onChange={event => { update({ text: event.target.value }); }} /></label>
            <label>{say("更正理由", "Reason for correction")}<textarea value={current.reason} rows={2} onChange={event => { update({ reason: event.target.value }); }} /></label>
          </fieldset> : <>
            {current.text && <blockquote>{current.text}</blockquote>}
            {correctedRevisionId && <Button type="button" variant="quiet" onClick={() => { onOpinion({ roundCandidateId: item.roundCandidateId, itemId: item.itemId,
              replyRevisionId: correctedRevisionId, view: "reply" }, { manuscriptId: paper.manuscriptId, focus: "opinions" }); }}>{say("打开已采纳的更正答复", "Open adopted corrected reply")}</Button>}
          </>}
        </article>;
      })}
      {view.stage !== "done" && <>
        {pendingReviewId ? <Button type="button" disabled={busy} onClick={() => { onReviewId(pendingReviewId); }}>{view.stage === "matrix" ? say("打开更正矩阵正式审议", "Open formal Review of the corrected matrix") : say("打开更正答复正式审议", "Open formal Review of corrected replies")}</Button>
          : !readOnly && <fieldset className="correction-form" disabled={busy}>
              <legend>{view.stage === "write" ? say("确认意见矩阵", "Confirm the opinion matrix") : say("确认答复与两侧证据", "Confirm replies and evidence from both sides")}</legend>
              <label className="correction-check"><input type="checkbox" checked={confirmed} onChange={event => { setConfirmed(event.target.checked); }} />{view.stage === "write"
                ? say("我已逐项核对原意见、更正稿位置和更正答复，确认提交新意见矩阵。", "I verified each original comment, location in the corrected manuscript, and corrected reply. Send the revised opinion matrix to Review.")
                : say("我已核对每项更正答复的措辞，并确认使用两侧统计证据。", "I verified each corrected reply and confirm its use of the statistical evidence from both sides.")}</label>
              <Button type="button" disabled={!confirmed || view.stage === "write" && !answers} onClick={review}>
                {view.stage === "write" ? say("更正矩阵送审", "Send corrected matrix to Review") : say("更正答复送审", "Send corrected replies to Review")}
              </Button>
            </fieldset>}
      </>}
      {view.stage === "done" && <>
        <p role="status">{say("本次更正答复已正式采纳。", "The corrected replies were formally adopted.")}</p>
        {existingDelivery && <Button type="button" disabled={busy} onClick={() => {
          onDelivery({ manuscriptId: existingDelivery.manuscriptId, draftId: existingDelivery.manuscriptDraftId, deliveryDraftId: existingDelivery.draftId, focus: "compose" });
        }}>{say("继续已保存的更正交付", "Continue the saved correction delivery")}</Button>}
        {deliveryHistoryId && <Button type="button" disabled={busy} onClick={() => {
          onDelivery({ manuscriptId: paper.manuscriptId, historyId: deliveryHistoryId, focus: "history" });
        }}>{say("打开已登记的更正交付", "Open the recorded correction delivery")}</Button>}
        {!readOnly && !existingDelivery && !deliveryHistoryId && <fieldset className="correction-form" disabled={busy}>
          <legend>{say("正式返修交付", "Formal revision delivery")}</legend>
          <label>{say("随返修包交付的作者更正说明", "Author's correction note for the revision package")}<textarea value={note} rows={4} maxLength={8000} onChange={event => { setNote(event.target.value); markDirty(true); }} /></label>
          <label className="correction-check"><input type="checkbox" checked={includeRecords} onChange={event => { setIncludeRecords(event.target.checked); markDirty(true); }} />{say("附上更正涉及的原始记录与复算统计", "Include the source records and recalculated statistics")}</label>
          <Button type="button" disabled={!note.trim()} onClick={createDelivery}>{say("保存并打开返修交付草稿", "Save and open revision delivery draft")}</Button>
        </fieldset>}
      </>}
    </>}
  </section>;
}
