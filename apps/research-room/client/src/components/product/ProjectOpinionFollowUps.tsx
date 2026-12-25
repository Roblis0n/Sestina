import { useEffect, useRef, useState } from "react";
import { researchRoomApi } from "../../api/client.js";
import { decodeOpinionRoundList, type OpinionRoundListRowDto } from "../../api/opinions-dto.js";
import { Button } from "../primitives/Button.js";
import { opinionAuthorReasonLabel } from "./opinion-author-reasons.js";

export interface FollowUpTarget {
  roundCandidateId: string;
  itemId: string;
  label: string;
  ended?: boolean;
}

export function ProjectOpinionFollowUps({ projectId, en, visible, onOpen, initialTarget }: {
  initialTarget?: FollowUpTarget;
  projectId: string;
  en: boolean;
  visible: boolean;
  onOpen: (target: FollowUpTarget) => void;
}) {
  const say = (zh: string, english: string) => en ? english : zh;
  const [rounds, setRounds] = useState<OpinionRoundListRowDto[]>();
  const [ended, setEnded] = useState(initialTarget?.ended ?? false);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const previous = useRef(initialTarget && JSON.stringify([initialTarget.roundCandidateId, initialTarget.itemId]));
  const list = useRef<HTMLElement>(null);
  const selected = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!visible) { setRounds(undefined); return; }
    const controller = new AbortController();
    setRounds(undefined);
    setError("");
    void researchRoomApi.kernel(projectId, "workflow_opinions_list", {}, decodeOpinionRoundList, controller.signal)
      .then(value => { if (!controller.signal.aborted) setRounds(value); })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) setError(failure && typeof failure === "object" && "reasons" in failure &&
          Array.isArray(failure.reasons) && failure.reasons.length ? failure.reasons.map(code => opinionAuthorReasonLabel(String(code), en)).join(" · ") :
          failure && typeof failure === "object" && "code" in failure ? String(failure.code) : failure instanceof Error ? failure.message : "operation_failed");
      });
    return () => { controller.abort(); };
  }, [projectId, visible, refresh, en]);
  useEffect(() => {
    if (!visible || !rounds || !previous.current) return;
    const target = selected.current ?? list.current;
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: selected.current ? "nearest" : "start" });
    previous.current = undefined;
  }, [rounds, visible]);
  if (!visible) return null;
  const entries = (rounds ?? []).map(round => {
    const root = round.roundCandidateId ?? round.candidateId;
    const date = round.roundCreatedAt && new Date(round.roundCreatedAt).toLocaleString(en ? "en" : "zh-CN", { dateStyle: "medium", timeStyle: "short" });
    const label = [round.manuscriptTitle ?? round.title, say("意见轮", "Round"), date].filter(Boolean).join(" · ");
    return { round, root, label };
  });
  const items = entries.flatMap(({ round, root, label }) => (round.followUpItems ?? []).map(item => ({
    item, key: JSON.stringify([root, item.itemId]), target: { roundCandidateId: root, itemId: item.itemId, label, ended: item.ended },
  })));
  const pendingCount = items.filter(entry => !entry.item.ended).length;
  const shown = items.filter(entry => entry.item.ended === ended).sort((a, b) =>
    (b.item.latestDecision?.decidedAt ?? "").localeCompare(a.item.latestDecision?.decidedAt ?? ""));
  const unavailable = entries.filter(({ round }) => round.status === "unavailable" || !round.followUpItems);
  return <section className="project-follow-ups" aria-labelledby="project-follow-ups-heading" ref={list} tabIndex={-1}>
    <div className="kernel-actions">
      <h2 id="project-follow-ups-heading">{say("待跟进事项", "Opinion follow-up")}</h2>
      <Button variant="quiet" disabled={!rounds && !error} onClick={() => { setRefresh(value => value + 1); }}>{say("刷新事项", "Refresh issues")}</Button>
    </div>
    {error ? <p role="alert">{say("无法读取项目中的意见轮", "Could not read opinion rounds")} ({error})</p> :
      !rounds ? <p role="status">{say("正在读取各轮意见…", "Loading opinion rounds…")}</p> : <>
      <div className="kernel-actions" role="group" aria-label={say("项目跟进状态", "Project follow-up status")}>
        <Button aria-pressed={!ended} variant={ended ? "quiet" : "secondary"} onClick={() => { setEnded(false); }}>{say("待跟进", "To follow up")} · {pendingCount}</Button>
        <Button aria-pressed={ended} variant={ended ? "secondary" : "quiet"} onClick={() => { setEnded(true); }}>{say("已结束", "Ended")} · {items.length - pendingCount}</Button>
      </div>
      {unavailable.map(({ root, label, round }) => <p key={root} role="status">{label} · {round.status === "unavailable"
        ? opinionAuthorReasonLabel(round.unavailableReason ?? "source_missing", en)
        : say("此轮未提供事项摘要。", "No issue summary is available for this round.")}</p>)}
      {!shown.length && <p>{ended ? say("可读取的意见中没有已结束事项。", "No ended issues in the available rounds.") : say("可读取的意见中没有待跟进事项。", "No pending issues in the available rounds.")}</p>}
      <ul>{shown.map(({ item, target, key }) => {
        const decision = item.latestDecision;
        return <li key={key}>
          <button type="button" ref={key === previous.current ? selected : undefined}
            onClick={() => { previous.current = key; onOpen(target); }}>
            <span className="issue-origin">{target.label}</span>
            <strong>{item.text}</strong>
            <span>{decision ? decision.action === "resume" ? say("已恢复跟进", "Resumed") : say("已结束跟进", "Ended")
              : say("尚未作出跟进决定", "No follow-up decision yet")}{decision?.reason && ` · ${decision.reason}`}</span>
          </button>
        </li>;
      })}</ul>
    </>}
  </section>;
}
