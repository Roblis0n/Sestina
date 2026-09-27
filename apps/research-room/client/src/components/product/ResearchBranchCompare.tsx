import { useEffect, useState } from "react";
import { researchRoomApi } from "../../api/client.js";
import {
  decodeLocalJson,
  decodeReviewView,
  type KernelReviewDto,
} from "../../api/kernel-dto.js";
import type { AgentRunDto } from "../../api/agent-dto.js";
import type { MaterialListDto } from "../../api/material-dto.js";
import { Button } from "../primitives/Button.js";

interface BranchRecord {
  id: string;
  name: string;
  hypothesis: string;
  runId: string;
  goalRevision: number;
  baseProjectRevision: number;
  artifactId: string;
  baseRevisionId: string;
  revision: number;
  status: "open" | "abandoned" | "forgotten";
  creatorId: string;
}
interface Paragraph {
  index: number;
  base: string;
  current: string;
  candidate: string;
  status: "unchanged" | "candidate_change" | "current_change" | "conflict";
}
interface Comparison {
  branch: BranchRecord;
  currentProjectRevision: number;
  base: { revisionId: string; text: string };
  current: { revisionId: string; text: string };
  candidates: { id: string; name: string; status: string }[];
  candidate: { id: string; text: string } | null;
  paragraphs: Paragraph[];
  conflicts: {
    kind: "structure" | "text" | "citation" | "method" | "privacy";
    reason: string;
  }[];
  adoptions: {
    key: string;
    candidateId: string;
    paragraphs: number[];
    reviewId: string;
    state: string;
    receiptId: string | null;
  }[];
  blockedReason: string | null;
}
function branchReason(reason: string, en: boolean) {
  const labels: Record<string, [string, string]> = {
    formal_text_advanced_since_branch_base: [
      "正式正文已在分支基线之后更新，请核对要保留的变化",
      "The formal text advanced after the branch base; review which changes to preserve",
    ],
    paragraph_structure_changed_positions_require_explicit_review: [
      "段落结构已变化，需要逐项核对对应位置",
      "Paragraph structure changed; each position needs explicit review",
    ],
    candidate_citation_relationships_need_review: [
      "候选的引用关系已变化，需要核对来源",
      "Candidate citation relationships changed; review the sources",
    ],
    compare_analysis_parameters_and_observed_manifest_before_adoption: [
      "采纳前请核对分析参数与实际执行记录",
      "Review analysis parameters and observed execution records before adoption",
    ],
    branch_abandoned: ["此分支已由用户放弃", "The user abandoned this branch"],
    branch_forgotten: ["此分支内容已遗忘", "This branch content was forgotten"],
    source_forgotten: [
      "所依赖的来源已遗忘",
      "A source on which this branch depends was forgotten",
    ],
    source_unavailable: [
      "来源不可用，不能显示或复用派生内容",
      "The source is unavailable; derived content cannot be shown or reused",
    ],
    direction_changed: [
      "任务方向已变化，请重新核对分支的适用范围",
      "The task direction changed; review the branch's applicability",
    ],
  };
  return labels[reason]?.[en ? 1 : 0] ?? reason;
}
export function BranchComparison({
  paragraphs,
  selected,
  onSelect,
  en,
  disabled,
}: {
  paragraphs: Paragraph[];
  selected: number[];
  onSelect: (selected: number[]) => void;
  en: boolean;
  disabled: boolean;
}) {
  const say = (zh: string, english: string) => (en ? english : zh);
  const statuses = {
    unchanged: say("三方一致", "Unchanged"),
    candidate_change: say("候选有改动", "Candidate changed"),
    current_change: say("正式版本已前进", "Current version advanced"),
    conflict: say(
      "存在冲突，需要您决定",
      "Conflict: your decision is required",
    ),
  };
  return (
    <div>
      {paragraphs.map((row) => (
        <fieldset key={row.index} disabled={disabled}>
          <legend>
            {say("段落", "Paragraph")} {row.index + 1} · {statuses[row.status]}
          </legend>
          <label>
            <input
              type="checkbox"
              checked={selected.includes(row.index)}
              disabled={row.status === "unchanged"}
              onChange={(event) => {
                onSelect(
                  event.target.checked
                    ? [...selected, row.index]
                    : selected.filter((index) => index !== row.index),
                );
              }}
            />
            {say("选择此候选段落", "Select this candidate paragraph")}
          </label>
          <div className="kernel-form-grid">
            {(
              [
                ["base", "分支基线", "Branch base"],
                ["current", "当前正式内容", "Current formal content"],
                ["candidate", "候选内容", "Candidate content"],
              ] as const
            ).map(([key, zh, english]) => (
              <div key={key}>
                <h4>{say(zh, english)}</h4>
                <pre className="kernel-json">
                  {row[key] ||
                    say("此位置无内容", "No content at this position")}
                </pre>
              </div>
            ))}
          </div>
        </fieldset>
      ))}
    </div>
  );
}

export function ResearchBranchCompare({
  projectId,
  run,
  materials,
  en,
  readOnly,
  onReview,
}: {
  projectId: string;
  run: AgentRunDto;
  materials: MaterialListDto;
  en: boolean;
  readOnly: boolean;
  onReview: (review: KernelReviewDto) => void;
}) {
  const [branches, setBranches] = useState<BranchRecord[]>([]),
    [comparison, setComparison] = useState<Comparison>();
  const [name, setName] = useState(""),
    [hypothesis, setHypothesis] = useState(""),
    [artifactId, setArtifactId] = useState("");
  const [selected, setSelected] = useState<number[]>([]),
    [resolveConflicts, setResolveConflicts] = useState(false),
    [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [abandon, setAbandon] = useState(false);
  const say = (zh: string, english: string) => (en ? english : zh);
  async function load() {
    const value = (await researchRoomApi.kernel(
      projectId,
      "branch_list",
      {},
      decodeLocalJson,
    )) as unknown as { branches: BranchRecord[] };
    if (!Array.isArray(value.branches)) throw Error("invalid_payload");
    setBranches(value.branches);
  }
  useEffect(() => {
    setComparison(undefined);
    setSelected([]);
    setReason("");
    setAbandon(false);
    void load().catch(() => {
      setError(
        say("分支读取失败，请重试。", "Branches could not be loaded. Retry."),
      );
    });
  }, [projectId, run.id, run.status]);
  useEffect(() => {
    const invalidate = () => {
      setComparison(undefined);
      setSelected([]);
      void load().catch(() => {
        setError(
          say(
            "项目已变化，请重新读取分支。",
            "The project changed. Reload branches.",
          ),
        );
      });
    };
    const channel = new BroadcastChannel("sestina-kernel-context");
    channel.onmessage = invalidate;
    window.addEventListener("sestina-kernel-context", invalidate);
    return () => {
      channel.close();
      window.removeEventListener("sestina-kernel-context", invalidate);
    };
  }, [projectId]);
  async function act(work: () => Promise<void>) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await work();
      await load();
    } catch (failure) {
      const code =
        failure && typeof failure === "object" && "code" in failure
          ? String(failure.code)
          : "operation_failed";
      setError(
        `${say("操作未完成。当前正式内容保持受保护，请重新比较后处理；已采纳项以回执为准。", "The operation did not finish. Current formal content remains protected; compare again before proceeding. Adoption receipts remain authoritative.")} (${code})`,
      );
    } finally {
      setBusy(false);
    }
  }
  async function compare(branchId: string, candidateId?: string) {
    const value = (await researchRoomApi.kernel(
      projectId,
      "branch_compare",
      { input: { branchId, ...(candidateId ? { candidateId } : {}) } },
      decodeLocalJson,
    )) as unknown as Comparison;
    if (
      !Array.isArray(value.paragraphs) ||
      !Array.isArray(value.candidates) ||
      !Array.isArray(value.conflicts) ||
      !Array.isArray(value.adoptions)
    )
      throw Error("invalid_payload");
    setComparison(value);
    setSelected([]);
    setResolveConflicts(false);
    setAbandon(false);
  }
  async function openReview(reviewId: string) {
    const value = await researchRoomApi.kernel(
      projectId,
      "read",
      { reviewId },
      decodeReviewView,
    );
    onReview(value.review);
  }
  const hasBranch = branches.some((branch) => branch.runId === run.id);
  const structural =
    comparison?.conflicts.some((conflict) => conflict.kind === "structure") ??
    false;
  const selectedConflicts =
    comparison?.paragraphs.some(
      (row) =>
        selected.includes(row.index) &&
        ["conflict", "current_change"].includes(row.status),
    ) ?? false;
  const conflictNames = {
    structure: say("结构", "Structure"),
    text: say("正文", "Text"),
    citation: say("引用", "Citations"),
    method: say("方法", "Method"),
    privacy: say("隐私", "Privacy"),
  };
  const adoptionNames: Record<string, string> = {
    pending: say("等待审议确认", "Pending Review"),
    committed: say("已提交", "Committed"),
    conflict: say("冲突，尚未提交", "Conflict, not submitted"),
    not_submitted: say("尚未提交", "Not submitted"),
  };
  const candidateNames: Record<string, string> = {
    indexed: say(
      "可比较，尚未正式采纳",
      "Available for comparison; not formally adopted",
    ),
    unavailable: say("候选不可用", "Candidate unavailable"),
    forgotten: say("候选已遗忘", "Candidate forgotten"),
  };
  return (
    <details className="research-branch-panel">
      <summary>
        {say(
          "研究分支与三方比较",
          "Research branches and three-way comparison",
        )}
      </summary>
      <p>
        {say(
          "每个分支绑定开始前的正式版本和一个任务。候选保留原分支归属，只有您通过审议确认后才追加正式修订。",
          "Each branch binds a formal revision before execution and one task. Candidates retain their original branch; only your Review confirmation appends a formal revision.",
        )}
      </p>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {!hasBranch && ["draft", "ready"].includes(run.status) && (
        <fieldset disabled={busy || readOnly}>
          <legend>
            {say(
              "为当前任务创建候选分支",
              "Create a candidate branch for this task",
            )}
          </legend>
          <label>
            {say("分支名称", "Branch name")}
            <input
              value={name}
              maxLength={200}
              onChange={(event) => {
                setName(event.target.value);
              }}
            />
          </label>
          <label>
            {say("解释或分析假设", "Interpretation or analysis hypothesis")}
            <textarea
              value={hypothesis}
              maxLength={4096}
              onChange={(event) => {
                setHypothesis(event.target.value);
              }}
            />
          </label>
          <label>
            {say("比较目标正式材料", "Formal material to compare")}
            <select
              value={artifactId}
              onChange={(event) => {
                setArtifactId(event.target.value);
              }}
            >
              <option value="">
                {say("选择正式材料", "Choose formal material")}
              </option>
              {materials.artifacts
                .filter(
                  (material) =>
                    !material.tombstone &&
                    run.scope.materials.some(
                      (source) => source.artifactId === material.id,
                    ),
                )
                .map((material) => (
                  <option key={material.id} value={material.id}>
                    {material.title}
                  </option>
                ))}
            </select>
          </label>
          <Button
            disabled={!name.trim() || !hypothesis.trim() || !artifactId}
            onClick={() => {
              void act(async () => {
                const branch = (await researchRoomApi.kernel(
                  projectId,
                  "branch_create",
                  {
                    input: {
                      requestId: crypto.randomUUID(),
                      runId: run.id,
                      name,
                      hypothesis,
                      artifactId,
                    },
                  },
                  decodeLocalJson,
                )) as unknown as BranchRecord;
                setName("");
                setHypothesis("");
                await compare(branch.id);
              });
            }}
          >
            {say("保存候选分支", "Save candidate branch")}
          </Button>
        </fieldset>
      )}
      <ul>
        {branches.map((branch) => (
          <li key={branch.id}>
            <Button
              disabled={busy}
              onClick={() => {
                void act(() => compare(branch.id));
              }}
            >
              {branch.name} ·{" "}
              {branch.status === "abandoned"
                ? say("已放弃", "Abandoned")
                : branch.status === "forgotten"
                  ? say("已遗忘", "Forgotten")
                  : say("候选分支", "Candidate branch")}
            </Button>
            <p>{branch.hypothesis}</p>
          </li>
        ))}
      </ul>
      {!branches.length && (
        <p>
          {say(
            "尚无候选分支。可先为两个未运行任务分别创建分支，再比较其候选。",
            "No candidate branches yet. Create branches for two unstarted tasks, then compare their candidates.",
          )}
        </p>
      )}
      <Button
        disabled={busy}
        onClick={() => {
          void act(load);
        }}
      >
        {say("重新读取分支", "Reload branches")}
      </Button>
      {comparison && (
        <section aria-label={say("分支比较", "Branch comparison")}>
          <h3>{comparison.branch.name}</h3>
          <p>{comparison.branch.hypothesis}</p>
          <p>
            {say("基线项目版本", "Base project revision")}{" "}
            {comparison.branch.baseProjectRevision} →{" "}
            {say("当前项目版本", "Current project revision")}{" "}
            {comparison.currentProjectRevision}
          </p>
          {comparison.blockedReason ? (
            <p role="alert">
              {say(
                "此分支内容不可复用",
                "This branch content cannot be reused",
              )}
              : {branchReason(comparison.blockedReason, en)}
            </p>
          ) : (
            <>
              <p>
                {say("基线材料版本", "Base material revision")}:{" "}
                {comparison.base.revisionId} ·{" "}
                {say("当前正式版本", "Current formal revision")}:{" "}
                {comparison.current.revisionId}
              </p>
              <label>
                {say("要比较的候选", "Candidate to compare")}
                <select
                  disabled={busy}
                  value={comparison.candidate?.id ?? ""}
                  onChange={(event) => {
                    const candidateId = event.target.value;
                    if (candidateId)
                      void act(() =>
                        compare(comparison.branch.id, candidateId),
                      );
                  }}
                >
                  <option value="">
                    {say("选择候选", "Choose candidate")}
                  </option>
                  {comparison.candidates.map((candidate) => (
                    <option key={candidate.id} value={candidate.id}>
                      {candidate.name} ·{" "}
                      {candidateNames[candidate.status] ?? candidate.status}
                    </option>
                  ))}
                </select>
              </label>
              {!comparison.candidates.length && (
                <p>
                  {say(
                    "任务尚未交付可比较候选。完成任务后重新读取分支。",
                    "The task has not delivered a comparable candidate. Reload after execution.",
                  )}
                </p>
              )}
              {comparison.conflicts.length > 0 && (
                <>
                  <h4>
                    {say(
                      "需处理的差异与冲突",
                      "Differences and conflicts to resolve",
                    )}
                  </h4>
                  <ul>
                    {comparison.conflicts.map((conflict, index) => (
                      <li key={index}>
                        {conflictNames[conflict.kind]} ·{" "}
                        {branchReason(conflict.reason, en)}
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {structural && (
                <p>
                  {say(
                    "段落结构不一致。请先核对整篇候选；此次须选择全部候选段落并明确处理冲突。",
                    "Paragraph structures differ. Check the complete candidate, select all candidate paragraphs and explicitly resolve conflicts for this adoption.",
                  )}
                </p>
              )}
              {comparison.candidate && (
                <>
                  <BranchComparison
                    paragraphs={comparison.paragraphs}
                    selected={selected}
                    onSelect={setSelected}
                    en={en}
                    disabled={
                      busy || readOnly || comparison.branch.status !== "open"
                    }
                  />
                  <Button
                    disabled={
                      busy || readOnly || comparison.branch.status !== "open"
                    }
                    onClick={() => {
                      setSelected(
                        comparison.paragraphs
                          .filter(
                            (row) => structural || row.status !== "unchanged",
                          )
                          .map((row) => row.index),
                      );
                    }}
                  >
                    {say("选择全部候选变化", "Select all candidate changes")}
                  </Button>
                  <label>
                    <input
                      type="checkbox"
                      disabled={busy || readOnly}
                      checked={resolveConflicts}
                      onChange={(event) => {
                        setResolveConflicts(event.target.checked);
                      }}
                    />
                    {say(
                      "我已核对三方差异，同意以选中候选处理这些冲突",
                      "I checked all three versions and choose the selected candidate changes to resolve these conflicts",
                    )}
                  </label>
                  <label>
                    {say(
                      "采纳或放弃理由",
                      "Reason for adoption or abandonment",
                    )}
                    <textarea
                      value={reason}
                      maxLength={4096}
                      onChange={(event) => {
                        setReason(event.target.value);
                      }}
                    />
                  </label>
                  <Button
                    disabled={
                      busy ||
                      readOnly ||
                      !selected.length ||
                      !reason.trim() ||
                      comparison.branch.status !== "open" ||
                      ((selectedConflicts || structural) && !resolveConflicts)
                    }
                    onClick={() => {
                      void act(async () => {
                        const result = (await researchRoomApi.kernel(
                          projectId,
                          "branch_adopt",
                          {
                            input: {
                              branchId: comparison.branch.id,
                              candidateId: comparison.candidate?.id,
                              paragraphs: selected,
                              resolveConflicts,
                              reason,
                              requestId: crypto.randomUUID(),
                            },
                          },
                          decodeLocalJson,
                        )) as {
                          reviewId: string;
                          state: string;
                          receiptId: string | null;
                        };
                        await openReview(result.reviewId);
                      });
                    }}
                  >
                    {say(
                      "将选中变化送入正式审议",
                      "Send selected changes to formal Review",
                    )}
                  </Button>
                </>
              )}
            </>
          )}
          <h4>{say("逐项采纳状态与回执", "Adoption status and receipts")}</h4>
          <ul>
            {comparison.adoptions.map((adoption) => (
              <li key={adoption.key}>
                {adoptionNames[adoption.state] ?? adoption.state} ·{" "}
                {say("段落", "Paragraphs")}:{" "}
                {adoption.paragraphs.map((index) => index + 1).join(", ")}
                {adoption.receiptId && (
                  <p>
                    {say("回执", "Receipt")}: {adoption.receiptId}
                  </p>
                )}
                <Button
                  disabled={busy}
                  onClick={() => {
                    void act(() => openReview(adoption.reviewId));
                  }}
                >
                  {say("打开此项审议", "Open this Review")}
                </Button>
              </li>
            ))}
          </ul>
          {comparison.branch.status === "open" && (
            <>
              <label>
                <input
                  type="checkbox"
                  disabled={busy || readOnly}
                  checked={abandon}
                  onChange={(event) => {
                    setAbandon(event.target.checked);
                  }}
                />
                {say(
                  `放弃此分支及其 ${comparison.candidates.length} 项候选的后续使用；保留已提交成果与回执`,
                  `Abandon this branch and further use of its ${comparison.candidates.length} candidates; retain committed work and receipts`,
                )}
              </label>
              {!comparison.candidate && (
                <label>
                  {say("放弃理由", "Reason for abandonment")}
                  <textarea
                    value={reason}
                    onChange={(event) => {
                      setReason(event.target.value);
                    }}
                  />
                </label>
              )}
              <Button
                disabled={busy || readOnly || !abandon || !reason.trim()}
                onClick={() => {
                  void act(async () => {
                    const result = (await researchRoomApi.kernel(
                      projectId,
                      "branch_abandon",
                      {
                        input: {
                          branchId: comparison.branch.id,
                          expectedRevision: comparison.branch.revision,
                          reason,
                        },
                      },
                      decodeLocalJson,
                    )) as unknown as {
                      affectedCandidateIds: string[];
                      retainedReceiptIds: string[];
                    };
                    await compare(comparison.branch.id);
                    setNotice(
                      say(
                        `分支已放弃，涉及 ${result.affectedCandidateIds.length} 项候选；保留 ${result.retainedReceiptIds.length} 份采纳回执。`,
                        `Branch abandoned: ${result.affectedCandidateIds.length} candidates affected; ${result.retainedReceiptIds.length} adoption receipts retained.`,
                      ),
                    );
                  });
                }}
              >
                {say("确认放弃分支", "Confirm branch abandonment")}
              </Button>
            </>
          )}
        </section>
      )}
    </details>
  );
}
