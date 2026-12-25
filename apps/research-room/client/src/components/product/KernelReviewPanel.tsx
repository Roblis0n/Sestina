import { requireLocalValue } from "../../api/kernel-dto.js";
import { commitWithReceipt } from "../../api/commit-recovery.js";
import { desktop } from "../../api/desktop.js";
import { KernelCorrectionHistory } from "./KernelCorrectionHistory.js";
import { KernelMemoryDrawer } from "./KernelMemoryDrawer.js";
import { Fragment, useEffect, useRef, useState } from "react";
import { DraftBuffer } from "../../api/draft-buffer.js";
import { researchRoomApi, ResearchRoomApiError } from "../../api/client.js";
import {
  decodeLocalJson,
  decodeReviewView,
  decodeReview,
  type KernelReviewViewDto,
  type KernelReviewDto,
  type LocalJson,
  type ObjectReferenceDto,
} from "../../api/kernel-dto.js";
import {
  kernelLabel,
  readableKernelValue,
  visibleKernelChanges,
} from "./kernel-copy.js";
import { KernelEffectEditor } from "./KernelEffectEditor.js";
import { KernelCorrectionPanel } from "./KernelCorrectionPanel.js";
import { BriefRelationshipPicker } from "./BriefRelationshipPicker.js";
import type { MemoryItemDto } from "./KernelMemoryPanel.js";
import { Button } from "../primitives/Button.js";
import { decodeOpinionWorkspace, type OpinionPendingReplyReviewDto } from "../../api/opinions-dto.js";
import { opinionReviewCandidate, submittedReply, type OpinionReviewRoute } from "./opinion-review-origin.js";

const statusLabels: Record<string, [string, string]> = {
  draft: ["草稿已保存", "Draft saved"],
  manifest_prepared: ["待核对发送内容", "Check send content"],
  manifest_confirmed: ["内容已确认", "Content confirmed"],
  provider_attempt_prepared: ["尚未发送", "Not sent yet"],
  provider_attempt_running: ["请求已开始", "Request started"],
  provider_attempt_failed: ["评估未完成", "Assessment failed"],
  provider_attempt_uncertain: ["外发结果不确定", "Send outcome uncertain"],
  assessment_recorded: ["评估已保存", "Assessment saved"],
  stale: ["需要重新核对", "Recheck required"],
  committed: ["研究变更已保存", "Research change saved"],
  disposed: [
    "处置已保存，研究对象未改变",
    "Disposition saved; research objects unchanged",
  ],
  cancelled: ["已取消", "Cancelled"],
};
export function KernelReviewPanel({
  projectId,
  reviewId,
  language,
  onChanged,
  onReview,
  onEditBrief,
  readOnly = false,
  onCommittedReceipt,
  opinionSource,
  onReturnToOpinion,
}: {
  projectId: string;
  reviewId: string;
  language: string;
  onChanged: () => void;
  onReview: (review: KernelReviewDto) => void;
  onEditBrief: (review: KernelReviewDto) => void;
  readOnly?: boolean;
  onCommittedReceipt?: (value: { reviewId: string; receiptId: string }) => void;
  opinionSource?: OpinionReviewRoute;
  onReturnToOpinion?: (revisionId?: string) => void;
}) {
  const en = language === "en";
  const [view, setView] = useState<KernelReviewViewDto>();
  const [submission, setSubmission] = useState<{
    pending: OpinionPendingReplyReviewDto;
    question: string;
    currentVersion: number;
  }>();
  const [body, setBody] = useState<LocalJson>();
  const [suggestion, setSuggestion] = useState("");
  const buffer = useRef(new DraftBuffer());
  const generation = useRef(0);
  const requestSequence = useRef(0);
  const lastNotifiedReceipt = useRef("");
  const running = useRef(false);
  const effectEdits = useRef(0);
  const saveCurrent = useRef<() => Promise<void>>(() =>
    Promise.reject(new Error("editor_not_ready")),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [receipt, setReceipt] = useState<LocalJson>();
  const [commitUnknown, setCommitUnknown] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [draftInputsChanged, setDraftInputsChanged] = useState(false);
  const [attemptPending, setAttemptPending] = useState(false);
  const [memoryCandidates, setMemoryCandidates] = useState<
    { item: MemoryItemDto; sendEligible: boolean }[]
  >([]);
  const [selectedMemory, setSelectedMemory] = useState<
    { id: string; version: number; contentHash: string }[]
  >([]);
  const [evidence, setEvidence] = useState<ObjectReferenceDto[]>([]);
  const [issues, setIssues] = useState<ObjectReferenceDto[]>([]);
  const [coverage, setCoverage] = useState<
    { section: string; status: string }[]
  >([]);
  const [kind, setKind] = useState("record_only");
  const load = async () => {
    const epoch = generation.current,
      sequence = ++requestSequence.current;
    const v = await researchRoomApi.kernel(
      projectId,
      "read",
      { reviewId },
      decodeReviewView,
    );
    if (epoch !== generation.current || sequence !== requestSequence.current)
      return v;
    if (opinionSource && !v.review.terminalOutcome && v.review.status !== "cancelled") {
      const workspace = await researchRoomApi.kernel(projectId, "workflow_opinions_read",
        { input: { candidateId: opinionSource.origin.roundCandidateId } }, decodeOpinionWorkspace);
      if (epoch !== generation.current || sequence !== requestSequence.current) return v;
      const pending = submittedReply(opinionSource, workspace, v.review);
      const item = workspace.round.items.find(row => row.id === opinionSource.origin.itemId);
      setSubmission(pending && item ? { pending, question: item.sourceSpan.text, currentVersion: workspace.round.version } : undefined);
    }
    setView(v);
    setRefreshFailed(false);
    const committedReceipt = v.review.terminalOutcome?.receiptId;
    if (!readOnly && committedReceipt && lastNotifiedReceipt.current !== committedReceipt) {
      lastNotifiedReceipt.current = committedReceipt;
      onCommittedReceipt?.({ reviewId: v.review.id, receiptId: committedReceipt });
    }
    buffer.current.receive(
      v.review.suggestion,
      v.review.version,
      Boolean(v.review.bodyRedaction),
    );
    setSuggestion(buffer.current.text);
    if (v.review.terminalOutcome?.receiptId && v.review.effectDraft) {
      const result = await researchRoomApi.kernel(
        projectId,
        "lookup",
        {
          authorityCommandId: v.review.effectDraft.authorityCommandId,
        },
        decodeLocalJson,
      );
      if (epoch === generation.current && sequence === requestSequence.current)
        setReceipt(result);
    }
    return v;
  };
  useEffect(() => {
    generation.current++;
    buffer.current = new DraftBuffer();
    setReceipt(undefined);
    setCommitUnknown(false);
    setBody(undefined);
    setConfirmed(false);
    const epoch = generation.current;
    void load()
      .then((v) => {
        if (epoch !== generation.current) return;
        const payload = v.review.effectDraft?.payload;
        if (
          payload &&
          typeof payload === "object" &&
          !Array.isArray(payload) &&
          typeof payload.kind === "string"
        )
          setKind(payload.kind);
      })
      .catch(() => {
        if (epoch !== generation.current) return;
        setError(en ? "Could not load this review." : "未能读取这条审议。");
      });
    return () => {
      generation.current++;
      requestSequence.current++;
    };
  }, [reviewId, projectId]);
  useEffect(() => {
    const refresh = () => {
      setBody(undefined);
      setConfirmed(false);
      setSelectedMemory([]);
      setMemoryCandidates([]);
      void load().catch(() => {
        setView(undefined);
        setError(
          en
            ? "Reload the review to inspect current content."
            : "请重新读取审议，查看当前内容。",
        );
        setRefreshFailed(true);
      });
    };
    const channel = new BroadcastChannel("sestina-kernel-context");
    channel.onmessage = refresh;
    window.addEventListener("sestina-kernel-context", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      channel.close();
      window.removeEventListener("sestina-kernel-context", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [projectId, reviewId]);
  useEffect(() => {
    if (!attemptPending) return;
    const timer = setInterval(() => {
      void load().catch(() => {
        setError(
          en
            ? "The request state could not be refreshed. Reload before trying again."
            : "暂时无法读取请求状态，请重新读取后再操作。",
        );
      });
    }, 750);
    return () => {
      clearInterval(timer);
    };
  }, [attemptPending, reviewId, projectId]);
  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (buffer.current.dirty) event.preventDefault();
    };
    const beforeNavigate = (event: Event) => {
      if (!buffer.current.dirty) return;
      event.preventDefault();
      const detail = (
        event as CustomEvent<{
          save?: () => Promise<void>;
          discard?: () => void;
        }>
      ).detail;
      const saveOther = detail.save,
        discardOther = detail.discard;
      detail.save = async () => {
        await saveCurrent.current();
        if (buffer.current.dirty) throw new Error("unsaved_draft");
        await saveOther?.();
      };
      detail.discard = () => {
        buffer.current.discard();
        setSuggestion(buffer.current.text);
        discardOther?.();
      };
    };
    window.addEventListener("beforeunload", beforeUnload);
    window.addEventListener("sestina-before-navigate", beforeNavigate);
    return () => {
      window.removeEventListener("beforeunload", beforeUnload);
      window.removeEventListener("sestina-before-navigate", beforeNavigate);
    };
  }, []);
  const run = async (action: () => Promise<void>) => {
    if (running.current) return;
    const epoch = generation.current;
    let completed = false;
    running.current = true;
    setBusy(true);
    setError("");
    try {
      await action();
      completed = true;
      if (epoch !== generation.current) return;
      const updated = await load();
      if (epoch !== generation.current) return;
      onChanged();
      if (updated.review.id === opinionSource?.origin.reviewId) {
        const result = updated.review.terminalOutcome;
        if (updated.review.status === "cancelled") onReturnToOpinion?.();
        if (updated.review.status === "committed" && result?.receiptId &&
            opinionReviewCandidate(updated.review) === opinionSource.origin.candidateId) {
          const revision = result.resultingObjects.find(object => object.kind === "revision");
          if (revision) onReturnToOpinion?.(revision.id);
        }
      }
    } catch (failure) {
      if (epoch !== generation.current) return;
      if (completed) {
        setRefreshFailed(true);
        setError(
          en
            ? "The operation was saved. The view could not refresh. Reload or look up the saved receipt; do not submit again."
            : "操作已保存，但视图刷新失败。请重新读取或查询保存回执，不要重复提交。",
        );
        return;
      }
      if (
        failure instanceof Error &&
        failure.message === "commit_result_unknown"
      ) {
        setCommitUnknown(true);
        setError(
          en
            ? "The save result is unknown. Use Find saved result to recover the existing operation before submitting anything again."
            : "暂时无法确认保存结果。请使用“查询保存结果”恢复这次操作，查明前不能再次提交。",
        );
        return;
      }
      const codes =
        failure instanceof ResearchRoomApiError
          ? [failure.code, ...failure.reasons]
          : [];
      setError(
        codes.some((code) =>
          ["provider_unavailable", "second_opinion_not_configured"].includes(
            code,
          ),
        )
          ? en
            ? "No assessment provider is configured for this review. You can continue without assessment."
            : "本条审议尚未配置评估服务，可以跳过评估继续处理。"
          : codes.includes("second_opinion_same_runtime")
            ? en
              ? "The second opinion uses the same runtime. Choose a different service or continue without assessment."
              : "第二意见使用了同一个服务运行配置。请选择不同服务，或跳过评估继续处理。"
            : codes.includes("provider_generation_changed")
              ? en
                ? "The provider configuration changed. No new connection was opened. Prepare and confirm the current send content again."
                : "评估服务配置已变化，本次未建立网络连接。请重新准备并确认当前发送内容。"
              : codes.some((code) =>
                    [
                      "authority_required",
                      "confirmation_stale",
                      "confirmation_expired",
                    ].includes(code),
                  )
                ? en
                  ? "This confirmation no longer matches the current change. Your draft is kept. Check the actual changes and confirm again."
                  : "这次确认与当前修改不再匹配，草稿已保留。请核对实际修改并重新确认。"
                : codes.some((code) =>
                      ["stale_revision", "stale_object"].includes(code),
                    )
                  ? en
                    ? "The project or target object changed. Your draft is kept. Compare current versions and confirm a new preview."
                    : "项目或目标对象已变化，草稿已保留。请比较当前版本，并重新确认新预览。"
                  : en
                    ? "The action did not complete. Your work is kept. Recheck the current version or look up the saved result."
                    : "操作未完成，已保留你的工作。请核对当前版本，或查询已保存的结果。",
      );
      await load().catch(() => {
        setView(undefined);
      });
    } finally {
      running.current = false;
      if (epoch === generation.current) {
        setBusy(false);
        setConfirmed(false);
      }
    }
  };
  const reload = () => {
    setError("");
    void load().catch(() => {
      setRefreshFailed(true);
      setError(en ? "Could not load this review." : "未能读取这条审议。");
    });
  };
  const backToOpinion = opinionSource && <Button variant="quiet" disabled={busy} onClick={() => onReturnToOpinion?.()}>
    {en ? "Return to the original issue" : "返回原意见"}
  </Button>;
  if (!view) return error ? <div role="alert">{error} <Button onClick={reload}>
    {en ? "Reload state" : "重新读取状态"}
  </Button>{backToOpinion}</div> : <p role="status">{en ? "Loading review…" : "正在读取审议…"}</p>;
  if (opinionSource && !view.review.terminalOutcome && view.review.status !== "cancelled" && !submission?.pending.canContinue)
    return <section>
      <h1 tabIndex={-1}>{en ? "Check the submitted reply" : "核对已送审的答复"}</h1>
      <p role="alert">{en ? "The frozen reply could not be matched to this Review. Return to the issue to check the draft and matrix."
        : "无法确认这份冻结答复仍适用于本次审议。请返回原意见核对草稿和正式矩阵。"}</p>
      {backToOpinion}
      <Button onClick={reload}>{en ? "Reload state" : "重新读取状态"}</Button>
    </section>;
  const r = view.review,
    next = readOnly || refreshFailed ? [] : view.allowedNext,
    stale = view.staleReasons.length > 0 || r.status === "stale";
  const canPrepare = next.includes("prepare_manifest") || next.includes("rebuild_manifest");
  const canSkip = next.includes("skip_assessment");
  const focusedReply = opinionSource && submission && !r.terminalOutcome && r.status !== "cancelled"
    ? submission : undefined;
  const disclosure = focusedReply && !stale && !draftInputsChanged && !buffer.current.dirty &&
    !r.effectDraft?.invalidated && !view.attempts.length && !body && (readOnly || next.includes("commit"));
  const ReplyDetails = focusedReply ? "details" : Fragment;
  const effect = r.effectDraft?.payload;
  const replyReason = effect && typeof effect === "object" && !Array.isArray(effect) && typeof effect.reason === "string"
    ? effect.reason : undefined;
  const command = async (
    action: string,
    extra: Record<string, unknown> = {},
  ) => {
    let version = r.version;
    if (action === "skip_assessment") {
      await saveBuffer();
      version = (await load()).review.version;
    }
    if (
      buffer.current.dirty &&
      [
        "skip_assessment",
        "prepare_effect",
        "confirm_manifest",
        "start_attempt",
        "commit",
      ].includes(action)
    )
      throw new Error("unsaved_draft");
    return researchRoomApi.kernel(
      projectId,
      action,
      { reviewId, expectedVersion: version, ...extra },
      decodeLocalJson,
    );
  };
  const preview = r.effectDraft?.preview as
    | {
        objectLabels?: Record<string, string>;
        affectedReviews?: LocalJson[];
        affectedManifests?: LocalJson[];
        objects?: {
          kind: string;
          version: number;
          before: LocalJson;
          after: LocalJson;
        }[];
        unchangedObjects?: LocalJson[];
        rollbackMode?: string;
      }
    | undefined;
  async function saveBuffer() {
    const current = buffer.current;
    const epoch = generation.current;
    if (current.conflict) throw new Error("draft_conflict");
    if (!current.dirty) return;
    const submitted = current.text;
    const saved = await researchRoomApi.kernel(
      projectId,
      "edit",
      { reviewId, expectedVersion: current.baseVersion, suggestion: submitted },
      decodeReview,
    );
    if (
      epoch !== generation.current ||
      current !== buffer.current ||
      saved.version < current.serverVersion
    )
      return;
    if (saved.bodyRedaction) current.receive("", saved.version, true);
    else {
      if (current.text === submitted && saved.version >= current.serverVersion)
        current.text = saved.suggestion;
      current.saved(saved.suggestion, saved.version);
    }
    setSuggestion(current.text);
    setView((old) => (old ? { ...old, review: saved } : old));
    setBody(undefined);
    setConfirmed(false);
  }
  saveCurrent.current = saveBuffer;
  async function prepare() {
    await saveBuffer();
    const fresh = await load();
    if (buffer.current.dirty) throw new Error("unsaved_draft");
    await researchRoomApi.kernel(
      projectId,
      "prepare_manifest",
      {
        reviewId,
        expectedVersion: fresh.review.version,
        selection: {
          coverageScope: {
            effectKind: kind,
            targetKinds: [
              ...new Set([...evidence, ...issues].map((ref) => ref.kind)),
            ],
          },
          memory: selectedMemory,
          evidenceIds: evidence.map((item) => item.id),
          issueIds: issues.map((item) => item.id),
        },
        useProvider: true,
      },
      decodeLocalJson,
    );
    await load();
    setBody(
      await researchRoomApi.kernel(
        projectId,
        "manifest",
        { reviewId },
        decodeLocalJson,
      ),
    );
  }
  const manifest = (body ?? view.manifest) as
    | {
        identityHash?: string;
        exactRequestBody?: string | null;
        exactRequestBytes?: number;
        bodyRedaction?: { redactionId: string };
        contextSelection?: {
          briefCoverage?: { section: string; status: string; reason: string }[];
        };
      }
    | undefined;
  return (
    <section className="kernel-review-panel" aria-busy={busy}>
      <header className={focusedReply ? "opinion-review-heading" : undefined}>
        <h1 tabIndex={-1}>{opinionSource ? en ? "Review the submitted reply" : "审议正式答复" : en ? "Review suggestion" : "审议建议"}</h1>
        {backToOpinion}
        {focusedReply ? <>
          <h2>{focusedReply.question}</h2>
          <p role="status">{en ? "Awaiting confirmation" : "等待确认"} · {en ? "Submitted draft" : "送审草稿"} v{focusedReply.pending.draftVersion}
            {" · "}{en ? `${focusedReply.pending.itemIds.length} issues · ${focusedReply.pending.responseIds.length} replies`
              : `${focusedReply.pending.itemIds.length} 条意见 · ${focusedReply.pending.responseIds.length} 份答复`}
            {focusedReply.pending.matrix.draftVersion !== undefined && <> · {en ? "Adopted matrix" : "正式处置矩阵"} v{focusedReply.pending.matrix.draftVersion}</>}</p>
          {!focusedReply.pending.matchesCurrentDraft && <p className="persistent-message">{en
            ? `The current draft is v${focusedReply.currentVersion}. You are reviewing the frozen text from v${focusedReply.pending.draftVersion}.`
            : `当前草稿已是 v${focusedReply.currentVersion}。本次确认的是送审时冻结的 v${focusedReply.pending.draftVersion}。`}</p>}
          {focusedReply.pending.frozenResponses.map(reply => <blockquote key={reply.id}>{reply.text}</blockquote>)}
          {replyReason && <p><strong>{en ? "Reason for Review" : "送审理由"}</strong> · {replyReason}</p>}
        </> : <p role="status">{statusLabels[r.status]?.[en ? 1 : 0] ?? r.status}</p>}
        <details><summary>{en ? "Version details" : "版本详情"}</summary><small>
          {opinionSource && <>{en ? "Review" : "审议"} {reviewId} · {en ? "Matrix" : "矩阵"} {opinionSource.origin.matrixRevisionId} · </>}
          {en ? "Version" : "版本"} {r.version} ·{" "}
          {en ? "Project revision" : "项目修订"} {view.projectStateRevision}
        </small>
          {!error && !stale && r.status !== "provider_attempt_uncertain" && <Button disabled={busy} onClick={reload}>
            {en ? "Reload state" : "重新读取状态"}
          </Button>}
        </details>
      </header>
      {error && <p role="alert" className="persistent-message">{error}</p>}
      {stale && <p className="persistent-message">{en
        ? "The project changed. Recheck the context and prepare a new preview."
        : "项目已变化，请重新核对上下文并生成预览。"}</p>}
      <ReplyDetails {...(focusedReply ? { open: disclosure ? undefined : true } : {})}>
      {focusedReply && <summary>{en ? "Assessment and other Review options" : "评估与其他审议选项"}</summary>}
      {(canPrepare || readOnly) && <KernelMemoryDrawer projectId={projectId} en={en} readOnly={readOnly} />}
      {canPrepare ? (
        <label>
          {en ? "Focus of a new assessment" : "新评估关注的操作"}
          <select
            value={kind}
            disabled={busy}
            onChange={(event) => {
              setKind(event.target.value);
              setConfirmed(false);
            }}
          >
            {[
              ["register_material", "登记材料", "Register material"],
              ["append_revision", "追加材料版本", "Append material revision"],
              ["record_only", "仅记录处置", "Record a disposition"],
              ["create_decision", "保存决定", "Save a decision"],
              ["add_evidence", "保存证据", "Save evidence"],
              [
                "create_or_resolve_issue",
                "创建或解决问题",
                "Create or resolve an issue",
              ],
              ["patch_brief", "修改简报", "Update the Brief"],
              [
                "formal_direction_change",
                "改变研究方向",
                "Change research direction",
              ],
            ].map(([value, zh, english]) => (
              <option key={value} value={value}>
                {en ? english : zh}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {opinionSource && !next.includes("edit") ? <details>
        <summary>{en ? "Submission record" : "送审记录"}</summary><pre>{suggestion}</pre>
      </details> : <label>
        {en ? "Suggestion" : "建议内容"}
        <textarea
          value={suggestion}
          readOnly={!next.includes("edit")}
          onChange={(e) => {
            buffer.current.text = e.target.value;
            setSuggestion(e.target.value);
            setBody(undefined);
            setConfirmed(false);
          }}
        />
      </label>}
      {buffer.current.dirty ? (
        <p role="status">
          {en
            ? "Unsaved changes. Save this draft before confirming content."
            : "有未保存的修改。请先保存草稿，再核对内容。"}
        </p>
      ) : null}
      {buffer.current.conflict ? (
        <section aria-label={en ? "Draft conflict" : "草稿冲突"}>
          <h2>
            {en ? "This draft changed elsewhere" : "草稿已在其他位置修改"}
          </h2>
          <p>
            {en
              ? "Your text is kept. Compare the versions before saving."
              : "你的文字已保留。请比较版本后再保存。"}
          </p>
          <details>
            <summary>
              {en ? "Compare saved versions" : "比较已保存版本"}
            </summary>
            <h3>{en ? "Editing started from" : "编辑基准"}</h3>
            <pre>{buffer.current.baseText}</pre>
            <h3>{en ? "Current saved text" : "当前已保存内容"}</h3>
            <pre>{buffer.current.serverText}</pre>
          </details>
          <Button
            onClick={() => {
              buffer.current.discard();
              setSuggestion(buffer.current.text);
            }}
          >
            {en ? "Use saved text" : "使用已保存内容"}
          </Button>
          <Button
            onClick={() => {
              buffer.current.keepLocalAgainstCurrent();
              setSuggestion(buffer.current.text);
              setView((old) => (old ? { ...old } : old));
            }}
          >
            {en ? "Keep my text for the next save" : "下次保存使用我的文字"}
          </Button>
        </section>
      ) : null}
      {next.includes("edit") ? (
        <Button
          disabled={busy || !suggestion.trim() || buffer.current.conflict}
          onClick={() =>
            void run(async () => {
              await saveBuffer();
            })
          }
        >
          {en ? "Save draft" : "保存草稿"}
        </Button>
      ) : null}
      {canPrepare || canSkip ? (
        <div className="brief-actions">
          {canSkip && <Button variant="primary"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await command("skip_assessment", {
                  selection: {
                    coverageScope: {
                      effectKind: kind,
                      targetKinds: [
                        ...new Set(
                          [...evidence, ...issues].map((ref) => ref.kind),
                        ),
                      ],
                    },
                    memory: selectedMemory,
                    evidenceIds: evidence.map((ref) => ref.id),
                    issueIds: issues.map((ref) => ref.id),
                  },
                });
                setBody(undefined);
              })
            }
          >
            {en ? "Continue without assessment" : "跳过评估，继续处理"}
          </Button>}
          {canPrepare && <Button disabled={busy} onClick={() => void run(prepare)}>
            {en ? "View send content" : "查看发送内容"}
          </Button>}
        </div>
      ) : null}
      {canPrepare ? (
        <details>
          <summary>
            {en ? "Choose context for a new assessment" : "选择新评估的上下文"}
          </summary>
          <p>
            {en
              ? "Choose only what this request needs. Memory starts unselected and remains separate from Evidence."
              : "只选择本次请求需要的内容。Memory 默认不选，与证据分开。"}
          </p>
          <details>
            <summary>{en ? "Evidence" : "证据"}</summary>
            <BriefRelationshipPicker
              projectId={projectId}
              kind="evidence"
              language={language}
              selected={evidence}
              onSelect={(ref) => {
                setEvidence((old) => [
                  ...old.filter((v) => v.id !== ref.id),
                  ref,
                ]);
                setBody(undefined);
                setConfirmed(false);
              }}
              onRemove={(ref) => {
                setEvidence((old) => old.filter((v) => v.id !== ref.id));
                setBody(undefined);
                setConfirmed(false);
              }}
            />
          </details>
          <details>
            <summary>{en ? "Issues" : "问题"}</summary>
            <BriefRelationshipPicker
              projectId={projectId}
              kind="issue"
              language={language}
              selected={issues}
              onSelect={(ref) => {
                setIssues((old) => [
                  ...old.filter((v) => v.id !== ref.id),
                  ref,
                ]);
                setBody(undefined);
                setConfirmed(false);
              }}
              onRemove={(ref) => {
                setIssues((old) => old.filter((v) => v.id !== ref.id));
                setBody(undefined);
                setConfirmed(false);
              }}
            />
          </details>
          <Button
            disabled={busy}
            onClick={() =>
              void run(async () => {
                setSelectedMemory([]);
                setBody(undefined);
                setMemoryCandidates(
                  (await researchRoomApi.kernel(
                    projectId,
                    "recall_memory",
                    { trigger: "add_context", objectIds: [] },
                    decodeLocalJson,
                  )) as unknown as typeof memoryCandidates,
                );
              })
            }
          >
            {en ? "Look up project context" : "查找项目上下文"}
          </Button>
          {memoryCandidates.map((row) => (
            <label key={row.item.id}>
              <input
                type="checkbox"
                checked={selectedMemory.some((ref) => ref.id === row.item.id)}
                disabled={!row.sendEligible || busy}
                onChange={(event) => {
                  const checked = event.target.checked;
                  setSelectedMemory((old) =>
                    checked && row.item.contentHash
                      ? [
                          ...old.filter((ref) => ref.id !== row.item.id),
                          {
                            id: row.item.id,
                            version: row.item.version,
                            contentHash: row.item.contentHash,
                          },
                        ]
                      : old.filter((ref) => ref.id !== row.item.id),
                  );
                  setBody(undefined);
                  setConfirmed(false);
                }}
              />
              <span>
                {readableKernelValue(row.item.content ?? null, en)}
                {!row.sendEligible ? (
                  <small>
                    {en ? "This item cannot be sent." : "此项禁止发送。"}
                  </small>
                ) : null}
              </span>
            </label>
          ))}
          <p>
            {en
              ? `${selectedMemory.length} context items selected.`
              : `已选择 ${selectedMemory.length} 项上下文。`}
          </p>
          <Button
            disabled={busy}
            onClick={() =>
              void run(async () => {
                setCoverage(
                  (await researchRoomApi.kernel(
                    projectId,
                    "coverage",
                    {
                      reviewId,
                      effectKind: kind,
                      targetKinds: [
                        ...new Set(
                          [...evidence, ...issues].map((ref) => ref.kind),
                        ),
                      ],
                    },
                    decodeLocalJson,
                  )) as unknown as typeof coverage,
                );
              })
            }
          >
            {en
              ? "Check Brief coverage for this action"
              : "检查简报对本次操作的覆盖"}
          </Button>
          {coverage.length ? (
            <>
              <p>
                {en
                  ? "Missing context limits an assessment; it does not remove your right to decide."
                  : "上下文缺失会限制评估，不会取消你的裁决权。"}
              </p>
              <ul>
                {coverage
                  .filter((row) => row.status !== "not_applicable")
                  .map((row) => (
                    <li key={row.section}>
                      {kernelLabel(row.section, en)}:{" "}
                      {row.status === "limited"
                        ? en
                          ? "Not provided; assessment limited"
                          : "未提供，评估受限"
                        : en
                          ? "Information supplied"
                          : "已提供信息"}
                    </li>
                  ))}
              </ul>
            </>
          ) : null}
        </details>
      ) : null}
      {r.manifestId ? (
        <details>
          <summary>
            {en ? "Context and send content" : "上下文与发送内容"}
          </summary>
          {manifest?.contextSelection?.briefCoverage ? (
            <ul>
              {manifest.contextSelection.briefCoverage
                .filter((row) => row.status !== "not_applicable")
                .map((row) => (
                  <li key={row.section}>
                    {kernelLabel(row.section, en)}：
                    {row.status === "limited"
                      ? en
                        ? "Not provided; assessment limited"
                        : "未提供，评估受限"
                      : en
                        ? "Provided or explicitly left empty"
                        : "已填写或已说明为空"}
                  </li>
                ))}
            </ul>
          ) : null}
          <Button
            disabled={busy}
            onClick={() =>
              void run(async () => {
                setBody(
                  await researchRoomApi.kernel(
                    projectId,
                    "manifest",
                    { reviewId },
                    decodeLocalJson,
                  ),
                );
              })
            }
          >
            {en ? "Read exact content" : "读取准确内容"}
          </Button>
          {body ? (
            <>
              <p>
                {en ? "Request bytes" : "请求字节数"}:{" "}
                {manifest?.exactRequestBytes ?? 0}
              </p>
              <pre className="exact-request">
                {manifest?.bodyRedaction
                  ? en
                    ? "The local request body was removed by Forget. The original send proof is retained."
                    : "本地请求正文已按忘记操作移除，原发送证明保留。"
                  : (manifest?.exactRequestBody ??
                    (en
                      ? "Local snapshot; nothing will be sent."
                      : "本地快照，不外发内容。"))}
              </pre>
            </>
          ) : null}
        </details>
      ) : null}
      {next.includes("confirm_manifest") && manifest?.exactRequestBody ? (
        <div>
          <label>
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => {
                setConfirmed(e.target.checked);
              }}
            />
            {en
              ? "I have checked this exact content."
              : "我已核对以上准确发送内容。"}
          </label>
          <Button
            disabled={busy || !confirmed}
            onClick={() =>
              void run(async () => {
                await command("confirm_manifest", {
                  manifestIdentityHash: manifest.identityHash,
                  confirmed: true,
                });
              })
            }
          >
            {en ? "Confirm content" : "确认内容"}
          </Button>
        </div>
      ) : null}
      {next.includes("prepare_attempt") ? (
        <Button
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await command("prepare_attempt");
            })
          }
        >
          {en ? "Prepare this request" : "准备本次请求"}
        </Button>
      ) : null}
      {next.includes("start_attempt") ? (
        <Button
          disabled={busy}
          onClick={() =>
            void run(async () => {
              setAttemptPending(true);
              try {
                await command("start_attempt", {
                  manifestIdentityHash: manifest?.identityHash,
                  confirmed: true,
                });
              } finally {
                setAttemptPending(false);
              }
            })
          }
        >
          {en ? "Send this request" : "发送本次请求"}
        </Button>
      ) : null}
      {next.includes("cancel_attempt") ? (
        <Button
          onClick={() =>
            void command("cancel_attempt")
              .then(load)
              .catch(() => {
                setError(
                  en
                    ? "Cancellation outcome is uncertain. Reload to check."
                    : "取消结果不确定，请重新读取状态。",
                );
              })
          }
        >
          {en ? "Cancel request" : "取消请求"}
        </Button>
      ) : null}
      {view.attempts.map((a) => (
        <article key={a.id}>
          <h2>
            {en ? "Assessment attempt" : "评估尝试"} {a.ordinal}
          </h2>
          <p>{kernelLabel(a.status, en)}</p>
          {a.assessment ? <p>{a.assessment.publicSummary}</p> : null}
        </article>
      ))}
      <KernelCorrectionHistory
        projectId={projectId}
        review={r}
        en={en}
        onReview={onReview}
      />
      {!readOnly && !refreshFailed && <KernelCorrectionPanel
        projectId={projectId}
        view={view}
        en={en}
        onReview={onReview}
      />}
      {next.includes("prepare_effect") ? (
        <details
          open={!r.effectDraft || undefined}
          onChange={() => {
            setDraftInputsChanged(true);
            setConfirmed(false);
          }}
        >
          <summary>
            {en ? "Choose the research change" : "选择研究变更"}
          </summary>
          {["register_material", "append_revision"].includes(kind) ? (
            <p>
              {en
                ? "This review uses a saved material candidate. To change its contents, add a new candidate from Materials and sources."
                : "本条审议使用已保存的材料候选。如需修改内容，请从“材料与来源”添加新候选。"}
            </p>
          ) : kind === "patch_brief" || kind === "formal_direction_change" ? (
            <p>
              {en
                ? "Use the Research Brief form to prepare this change."
                : "请在研究简报表单中准备这项修改。"}
            </p>
          ) : (
            <KernelEffectEditor
              key={`${reviewId}:${r.bodyRedaction?.redactionId ?? "current"}`}
              initialDraft={r.effectDraft}
              projectId={projectId}
              en={en}
              busy={busy}
              kind={kind}
              onKind={setKind}
              onDirty={() => {
                effectEdits.current++;
                setDraftInputsChanged(true);
                setConfirmed(false);
              }}
              onPrepare={async (payload) => {
                const completion = { prepared: false };
                const submittedEdit = effectEdits.current;
                await run(async () => {
                  await saveBuffer();
                  if (buffer.current.dirty) throw new Error("unsaved_draft");
                  let expectedVersion = (await load()).review.version;
                  const m = view.manifest as {
                    provider?: unknown;
                    contextSelection?: {
                      coverageScope?: { effectKind?: string };
                    };
                  } | null;
                  if (
                    !m?.provider &&
                    m?.contextSelection?.coverageScope?.effectKind !==
                      payload.kind
                  ) {
                    const prepared = await command("skip_assessment", {
                      selection: {
                        coverageScope: {
                          effectKind: payload.kind,
                          targetKinds: [],
                        },
                        memory: selectedMemory,
                        evidenceIds: evidence.map((ref) => ref.id),
                        issueIds: issues.map((ref) => ref.id),
                      },
                    });
                    expectedVersion = decodeReview(prepared).version;
                  }
                  await researchRoomApi.kernel(
                    projectId,
                    "prepare_effect",
                    { reviewId, expectedVersion, payload },
                    decodeLocalJson,
                  );
                  completion.prepared = true;
                  setDraftInputsChanged(effectEdits.current !== submittedEdit);
                });
                if (!completion.prepared) throw new Error("draft_not_saved");
              }}
            />
          )}
        </details>
      ) : null}
      {!readOnly && !refreshFailed && r.effectDraft &&
      ["patch_brief", "formal_direction_change"].includes(
        String((r.effectDraft.payload as { kind?: string }).kind),
      ) &&
      !["committed", "disposed", "cancelled"].includes(r.status) ? (
        <Button
          disabled={busy}
          onClick={() => {
            onEditBrief(r);
          }}
        >
          {en ? "Edit this Brief draft" : "继续编辑这份简报草稿"}
        </Button>
      ) : null}
      </ReplyDetails>
      {r.effectDraft && !r.effectDraft.invalidated && !draftInputsChanged ? (
        <section className="brief-preview">
          <h2>
            {focusedReply ? en ? "Adopt this reply" : "正式采纳答复" : r.terminalOutcome
              ? en
                ? "Saved changes"
                : "已保存的修改"
              : en
                ? "Changes to confirm"
                : "待确认的修改"}
          </h2>
          {focusedReply && <p>{en
            ? "This saves the submitted text as a new formal reply. Earlier replies and the follow-up status stay unchanged."
            : "将送审文字保存为一份新的正式答复。此前的答复和事项跟进状态保持不变。"}</p>}
          <ReplyDetails>
          {focusedReply && <summary>{en ? "Material changes and version details" : "查看材料变更与版本详情"}</summary>}
          {preview?.objects?.map((o, i) => (
            <article key={i}>
              <h3>
                {kernelLabel(o.kind, en)} · {en ? "Version" : "版本"}{" "}
                {o.version}
              </h3>
              {visibleKernelChanges(o.before, o.after).map((change) => (
                <section key={change.field}>
                  <h4>{kernelLabel(change.field, en)}</h4>
                  <div className="brief-diff">
                    <div>
                      <strong>{en ? "Before" : "修改前"}</strong>
                      <pre>
                        {readableKernelValue(
                          change.before,
                          en,
                          preview.objectLabels,
                        )}
                      </pre>
                    </div>
                    <div>
                      <strong>{en ? "After" : "修改后"}</strong>
                      <pre>
                        {readableKernelValue(
                          change.after,
                          en,
                          preview.objectLabels,
                        )}
                      </pre>
                    </div>
                  </div>
                </section>
              ))}
            </article>
          ))}
          {preview?.objects?.length === 0 ? (
            <p>
              {en ? "No research objects will change." : "本次不改变研究对象。"}
            </p>
          ) : null}
          <details>
            <summary>
              {en
                ? "Object bindings and technical details"
                : "对象绑定与技术详情"}
            </summary>
            <pre>{JSON.stringify(r.effectDraft.preview, null, 2)}</pre>
          </details>
          </ReplyDetails>
          {(preview?.affectedReviews?.length || preview?.affectedManifests?.length) ? (
            <p>
              {en
                ? `${preview.affectedReviews?.length ?? 0} pending reviews and ${preview.affectedManifests?.length ?? 0} context confirmations will need rechecking.`
                : `${preview.affectedReviews?.length ?? 0} 条待处理审议与 ${preview.affectedManifests?.length ?? 0} 份上下文确认需要重新核对。`}
            </p>
          ) : null}
          {next.includes("commit") && !stale && !receipt && !commitUnknown ? (
            <>
              {!desktop() ? (
                <label>
                  <input
                    type="checkbox"
                    checked={confirmed}
                    onChange={(e) => {
                      setConfirmed(e.target.checked);
                    }}
                  />
                  {en
                    ? "I confirm the changes shown above."
                    : "我确认以上具体修改。"}
                </label>
              ) : (
                <p>
                  {en
                    ? "A separate trusted window will show the exact changes for your confirmation."
                    : "独立可信窗口将展示实际修改，供你确认。"}
                </p>
              )}
              <Button
                variant="primary"
                disabled={busy || (!desktop() && !confirmed)}
                onClick={() =>
                  void run(async () => {
                    setReceipt(
                      await commitWithReceipt(
                        () =>
                          command("commit", {
                            previewHash: requireLocalValue(r.effectDraft)
                              .previewHash,
                            authorityCommandId: requireLocalValue(r.effectDraft)
                              .authorityCommandId,
                            confirmed: true,
                          }),
                        () =>
                          researchRoomApi.kernel(
                            projectId,
                            "lookup",
                            {
                              authorityCommandId: requireLocalValue(
                                r.effectDraft,
                              ).authorityCommandId,
                            },
                            decodeLocalJson,
                          ),
                      ),
                    );
                  })
                }
              >
                {en ? "Confirm and save" : "确认并保存"}
              </Button>
            </>
          ) : null}
          {!receipt && (commitUnknown || refreshFailed || r.terminalOutcome?.receiptId) && <Button
            disabled={busy}
            onClick={() =>
              void run(async () => {
                const found = await researchRoomApi.kernel(
                  projectId,
                  "lookup",
                  {
                    authorityCommandId: requireLocalValue(r.effectDraft)
                      .authorityCommandId,
                  },
                  decodeLocalJson,
                );
                setReceipt(found);
                setCommitUnknown(false);
                if (found === null)
                  setError(
                    en
                      ? "No saved result for this command yet. Recheck before submitting."
                      : "尚未找到这次命令的保存结果，请重新核对后再提交。",
                  );
              })
            }
          >
            {en ? "Find saved result" : "查询保存结果"}
          </Button>}
        </section>
      ) : null}
      {receipt || r.terminalOutcome?.receiptId ? (
        <section>
          <h2>{en ? "Saved result" : "保存结果"}</h2>
          <ul>
            {r.terminalOutcome?.resultingObjects.map((ref) => (
              <li key={ref.id}>
                <a href={`/project/state?object=${encodeURIComponent(ref.id)}`}>
                  {kernelLabel(ref.kind, en)} · {en ? "Version" : "版本"}{" "}
                  {ref.version}
                </a>
              </li>
            ))}
          </ul>
          {r.terminalOutcome?.resultingObjects.length === 0 ? (
            <p>
              {en
                ? "The disposition is saved. No research object changed."
                : "处置已保存，研究对象未改变。"}
            </p>
          ) : null}
          <details>
            <summary>{en ? "Receipt details" : "凭证详情"}</summary>
            <pre>{JSON.stringify(receipt, null, 2)}</pre>
          </details>
        </section>
      ) : null}
      {next.includes("cancel") ? (
        <Button
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await command("cancel");
            })
          }
        >
          {en ? "Cancel review" : "取消本次审议"}
        </Button>
      ) : null}
      {r.status === "provider_attempt_uncertain" ? (
        <p className="persistent-message">
          {en
            ? "The request may have reached the provider, but its outcome could not be saved with certainty. Reloading will not send it again. You can continue without assessment, or check and confirm a new request."
            : "请求可能已送达评估服务，但无法确定并保存结果。重新加载不会再次发送。你可以跳过评估继续处理，也可以核对并确认一次新请求。"}
        </p>
      ) : null}
      {next.includes("continue_review") ? (
        <Button
          disabled={busy}
          onClick={() =>
            void run(async () => {
              const child = await researchRoomApi.kernel(
                projectId,
                "create",
                {
                  suggestion: r.suggestion,
                  sourceReviewId: r.id,
                },
                decodeReview,
              );
              onReview(child);
            })
          }
        >
          {en ? "Continue in a new review" : "在新审议中继续"}
        </Button>
      ) : null}
      {(error || stale || r.status === "provider_attempt_uncertain") && <Button disabled={busy} onClick={reload}>
        {en ? "Reload state" : "重新读取状态"}
      </Button>}
    </section>
  );
}
