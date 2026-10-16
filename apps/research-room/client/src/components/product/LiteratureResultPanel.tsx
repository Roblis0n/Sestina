import { useEffect, useRef, useState } from "react";
import { researchRoomApi, ResearchRoomApiError } from "../../api/client.js";
import { desktop } from "../../api/desktop.js";
import {
  decodeLocalJson,
  decodeReview,
  requireLocalValue,
  type KernelReviewDto,
} from "../../api/kernel-dto.js";
import {
  decodeMaterialSource,
  type MaterialListDto,
} from "../../api/material-dto.js";
import {
  decodeLiterature,
  evidenceFields,
  type LiteratureViewDto,
  type LiteratureEntryDto,
} from "../../api/literature-dto.js";
import { Button } from "../primitives/Button.js";

export function LiteratureResultPanel({
  projectId,
  runId,
  candidateId,
  en,
  readOnly,
  materials,
  onReview,
}: {
  projectId: string;
  runId: string;
  candidateId: string;
  en: boolean;
  readOnly: boolean;
  materials: MaterialListDto;
  onReview: (r: KernelReviewDto) => void;
}) {
  const say = (zh: string, english: string) => (en ? english : zh);
  const [view, setView] = useState<LiteratureViewDto>(),
    [rows, setRows] = useState<LiteratureEntryDto[]>([]),
    [dirty, setDirty] = useState(false),
    [reason, setReason] = useState(""),
    [target, setTarget] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [context, setContext] = useState("");
  const saveKey = useRef<{ key: string; requestId: string } | null>(null),
    dirtyRef = useRef(false);
  dirtyRef.current = dirty;
  useEffect(() => {
    const leave = (e: Event) => {
      if (dirtyRef.current) {
        e.preventDefault();
        const d = (e as CustomEvent<{ discard?: () => void } | undefined>)
          .detail;
        if (d)
          d.discard = () => {
            dirtyRef.current = false;
          };
      }
    };
    window.addEventListener("sestina-before-navigate", leave);
    return () => {
      window.removeEventListener("sestina-before-navigate", leave);
    };
  }, []);
  const act = async (work: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (e) {
      setError(
        `${say("操作未完成，输入已保留。来源过期或不可用时请重新选择当前证据。", "The operation did not complete; your input is retained. Select current evidence if a dependency is stale or unavailable.")} (${e && typeof e === "object" && "code" in e ? String(e.code) : e instanceof Error ? e.message : "operation_failed"})`,
      );
    } finally {
      setBusy(false);
    }
  };
  const load = () =>
    act(async () => {
      const v = await researchRoomApi.kernel(
        projectId,
        "workflow_literature_read",
        { input: { runId, candidateId } },
        decodeLiterature,
      );
      setView(v);
      setRows(v.rows);
      setDirty(false);
    });
  const change = (id: string, patch: Partial<LiteratureEntryDto>) => {
    const next = rows.map((r) => (r.id === id ? { ...r, ...patch } : r));
    setRows(next);
    setDirty(JSON.stringify(next) !== JSON.stringify(view?.rows));
  };
  const labels: Record<(typeof evidenceFields)[number], [string, string]> = {
    concept: ["问题或概念", "Question or concept"],
    context: ["研究对象与语境", "Object and context"],
    method: ["方法或论证方式", "Method or argument"],
    finding: ["关键发现或论点", "Finding or argument"],
    limitations: ["限制与反例", "Limits and counterexamples"],
  };
  const state = (s: string) =>
    ({
      abstract: say("仅摘要", "Abstract only"),
      excerpt: say("节选", "Excerpt"),
      full_text: say("用户提供全文", "User-supplied full text"),
      unknown: say("范围未知", "Scope unknown"),
      complete: say("已读完提供文本", "Supplied text read"),
      partial: say("部分读取", "Partially read"),
      unread: say("本轮未读", "Unread this run"),
      current: say("依赖当前有效", "Current dependency"),
      stale: say("已有新版本，待复核", "New revision; review needed"),
      changed: say("依赖已变化", "Dependency changed"),
      unavailable: say("来源不可用或已遗忘", "Unavailable or forgotten"),
    })[s] ?? s;
  const exportCopy = async (
    ref: { artifactId: string; revisionId: string },
    part: string,
  ) => {
    const session = await researchRoomApi.kernelSession();
    const reply = await requireLocalValue(desktop()).methods.exportMaterial({
      projectId,
      sessionGeneration: session.sessionGeneration,
      artifactId: ref.artifactId,
      revisionId: ref.revisionId,
      part,
    });
    if (!reply.ok)
      throw new ResearchRoomApiError(
        reply.error?.code ?? "operation_failed",
        "",
        true,
        reply.error?.reasons ?? [],
      );
  };
  return (
    <section
      className="literature-result"
      aria-label={say(
        "证据矩阵与综述编辑",
        "Evidence matrix and synthesis editor",
      )}
    >
      {!view && (
        <Button onClick={() => void load()} disabled={busy}>
          {say("打开证据矩阵／综述编辑", "Open matrix / synthesis editor")}
        </Button>
      )}
      {error && <p role="alert">{error}</p>}
      {view && (
        <>
          <h4>
            {view.kind === "evidence_matrix"
              ? say("可编辑文献证据矩阵", "Editable literature evidence matrix")
              : say("可编辑 Markdown 综述", "Editable Markdown synthesis")}
          </h4>
          <p>
            {view.question} · {say("编辑版本", "Edited version")} {view.version}
          </p>
          <p>
            {say(
              "采纳仅保存研究产物，不证明科学结论；原文引用不能通过归纳或笔记编辑改变。",
              "Adoption saves a research product and does not establish scientific truth. Editing summaries or notes cannot change original quotations.",
            )}
          </p>
          <p>
            {say("材料数", "Materials")}: {view.coverage.materialCount} ·{" "}
            {say("证据／文本条目数", "Evidence / text entries")}:{" "}
            {view.rows.length} · {say("未读材料", "Unread materials")}:{" "}
            {view.coverage.unread} ·{" "}
            {say("部分读取材料", "Partially read materials")}:{" "}
            {view.coverage.partial}
          </p>
          <details open>
            <summary>
              {say(
                "提供范围与实际读取范围",
                "Supplied scope and observed reading",
              )}
            </summary>
            <ul>
              {view.coverage.materials.map((m) => (
                <li key={m.artifactId}>
                  {m.name}: {state(m.providedScope)} · {state(m.readState)} ·{" "}
                  {m.readCharacters}/{m.suppliedCharacters}{" "}
                  {say("字符", "characters")}
                  {m.gaps.length > 0 && <p>{m.gaps.join("; ")}</p>}
                </li>
              ))}
            </ul>
          </details>
          <details>
            <summary>{say("来源依赖状态", "Source dependency status")}</summary>
            <ul>
              {view.dependencyStates.map((d) => (
                <li key={d.artifactId}>
                  {materials.artifacts.find((a) => a.id === d.artifactId)
                    ?.title ?? d.artifactId}
                  : {state(d.state)} · {d.revisionId}
                </li>
              ))}
            </ul>
          </details>
          {view.dependencyStates.some((d) => d.state !== "current") && (
            <p role="alert">
              {say(
                "依赖已失效。历史产物仍保留；不能将旧依赖作为当前有效证据继续写作或采纳。",
                "Dependencies are no longer current. History remains available; stale evidence cannot be used for new writing or adoption.",
              )}
            </p>
          )}
          {rows.map((r, i) => (
            <fieldset key={r.id} disabled={busy || readOnly}>
              <legend>
                <label>
                  <input
                    type="checkbox"
                    checked={r.selected}
                    onChange={(e) => {
                      change(r.id, { selected: e.target.checked });
                    }}
                  />
                  {say("选择条目", "Select entry")} {i + 1} · {r.id}
                </label>
              </legend>
              {view.kind === "evidence_matrix" ? (
                <>
                  <details>
                    <summary>
                      {say(
                        "模型原始归纳（保留）",
                        "Original model summary (retained)",
                      )}
                    </summary>
                    <dl>
                      {evidenceFields.map((k) => (
                        <div key={k}>
                          <dt>{say(...labels[k])}</dt>
                          <dd>{r.modelFields[k]}</dd>
                        </div>
                      ))}
                    </dl>
                  </details>
                  <div className="kernel-form-grid">
                    {evidenceFields.map((k) => (
                      <label key={k}>
                        {say(...labels[k])}
                        <textarea
                          aria-label={`${say(...labels[k])} ${i + 1}`}
                          rows={2}
                          value={r.fields[k]}
                          onChange={(e) => {
                            change(r.id, {
                              fields: { ...r.fields, [k]: e.target.value },
                            });
                          }}
                        />
                      </label>
                    ))}
                  </div>
                  <label>
                    {say(
                      "用户解释／研究者笔记",
                      "Your interpretation / research notes",
                    )}
                    <textarea
                      aria-label={`${say("研究者笔记", "Research notes")} ${i + 1}`}
                      rows={2}
                      value={r.note}
                      onChange={(e) => {
                        change(r.id, { note: e.target.value });
                      }}
                    />
                  </label>
                </>
              ) : (
                <>
                  <p>
                    {{
                      evidence: say("来源描述", "Source description"),
                      synthesis: say("综合解释", "Synthesis"),
                      hypothesis: say("待检验推断", "Hypothesis"),
                      gap: say("证据缺口", "Evidence gap"),
                    }[r.basis] ?? r.basis}
                  </p>
                  <details>
                    <summary>{say("模型原稿", "Original model text")}</summary>
                    <p>{r.modelText}</p>
                  </details>
                  <label>
                    {say("综述文本块", "Synthesis text block")} {i + 1}
                    <textarea
                      aria-label={`${say("综述文本块", "Synthesis text block")} ${i + 1}`}
                      rows={5}
                      value={r.text}
                      onChange={(e) => {
                        change(r.id, { text: e.target.value });
                      }}
                    />
                  </label>
                  {r.text !== r.modelText && (
                    <p role="status">
                      {say(
                        "论断已修改：引用映射待用户校准。",
                        "Claim edited: citation mapping requires calibration.",
                      )}
                    </p>
                  )}
                </>
              )}
              {r.unverified.length > 0 && (
                <p>
                  {say("待核与限制", "Unknowns and limits")}:{" "}
                  {r.unverified.join("; ")}
                </p>
              )}
              {r.citations.map((c, j) => (
                <details key={j}>
                  <summary>
                    {say("原文与定位", "Original quotation and location")}{" "}
                    {j + 1}
                  </summary>
                  <blockquote>{c.quote}</blockquote>
                  <p>
                    {c.sourceKey} · {JSON.stringify(c.locator)}
                  </p>
                  <Button
                    onClick={() =>
                      void act(async () => {
                        const s = await researchRoomApi.kernel(
                          projectId,
                          "material_source",
                          {
                            input: {
                              artifactId: c.sourceRef.artifactId,
                              revisionId: c.sourceRef.revisionId,
                              fragmentId: c.sourceRef.fragmentId,
                            },
                          },
                          decodeMaterialSource,
                        );
                        setContext(s.text);
                      })
                    }
                  >
                    {say("查看原文上下文", "Inspect source context")}
                  </Button>
                </details>
              ))}
            </fieldset>
          ))}
          {context && (
            <details open>
              <summary>{say("来源上下文", "Source context")}</summary>
              <pre className="kernel-json">{context}</pre>
            </details>
          )}
          <Button
            disabled={busy || readOnly}
            onClick={() =>
              void act(async () => {
                const edits = rows.map((r) =>
                  view.kind === "evidence_matrix"
                    ? {
                        id: r.id,
                        selected: r.selected,
                        fields: r.fields,
                        note: r.note,
                      }
                    : { id: r.id, selected: r.selected, text: r.text },
                );
                const input = {
                  runId,
                  candidateId,
                  expectedDraftId: view.draftId,
                  edits,
                };
                const key = JSON.stringify(input);
                if (saveKey.current?.key !== key)
                  saveKey.current = { key, requestId: crypto.randomUUID() };
                const v = await researchRoomApi.kernel(
                  projectId,
                  "workflow_literature_save",
                  { input: { ...input, requestId: saveKey.current.requestId } },
                  decodeLiterature,
                );
                setView(v);
                setRows(v.rows);
                setDirty(false);
                saveKey.current = null;
              })
            }
          >
            {say("保存新版本并查看完整预览", "Save new version and preview")}
          </Button>
          {dirty && (
            <p role="status">
              {say(
                "尚有未保存编辑，送入审议前需要保存新版本。",
                "Unsaved edits require a new saved version before Review.",
              )}
            </p>
          )}
          {view.draftId && !dirty && (
            <>
              <details open>
                <summary>
                  {say(
                    "最终完整 Markdown 预览",
                    "Complete final Markdown preview",
                  )}
                </summary>
                <pre
                  className="kernel-json"
                  aria-label={say("完整研究产物", "Complete research product")}
                >
                  {view.markdown}
                </pre>
              </details>
              <label>
                {say("保存目标", "Adoption target")}
                <select
                  value={target}
                  onChange={(e) => {
                    setTarget(e.target.value);
                  }}
                >
                  <option value="">
                    {say(
                      "新建受管研究材料",
                      "Create a managed research material",
                    )}
                  </option>
                  {materials.artifacts
                    .filter(
                      (a) =>
                        !a.tombstone &&
                        a.revisions.some(
                          (r) =>
                            r.id === a.activeRevisionId &&
                            r.managedMaterial?.literature?.kind === view.kind,
                        ),
                    )
                    .map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.title} · {say("追加修订", "Append revision")}
                      </option>
                    ))}
                </select>
              </label>
              <label>
                {say("研究产物采纳理由", "Product adoption reason")}
                <textarea
                  rows={2}
                  value={reason}
                  onChange={(e) => {
                    setReason(e.target.value);
                  }}
                />
              </label>
              <Button
                disabled={
                  busy ||
                  readOnly ||
                  !reason.trim() ||
                  !rows.some((r) => r.selected) ||
                  view.dependencyStates.some((d) => d.state !== "current")
                }
                onClick={() =>
                  void act(async () => {
                    const a = materials.artifacts.find((a) => a.id === target);
                    const review = await researchRoomApi.kernel(
                      projectId,
                      "workflow_literature_prepare",
                      {
                        input: {
                          runId,
                          candidateId,
                          draftId: view.draftId,
                          previewHash: view.previewHash,
                          reason,
                          target: a
                            ? {
                                artifactId: a.id,
                                revisionId: a.activeRevisionId,
                              }
                            : null,
                        },
                      },
                      decodeReview,
                    );
                    onReview(review);
                  })
                }
              >
                {say(
                  "将研究产物送入正式审议",
                  "Send research product to Review",
                )}
              </Button>
            </>
          )}
          {view.adopted.map((ref) => (
            <div className="kernel-actions" key={ref.revisionId}>
              <p>
                {say("已采纳版本", "Adopted revision")}: {ref.revisionId}
              </p>
              <Button
                onClick={() => void act(() => exportCopy(ref, "original"))}
              >
                {view.kind === "evidence_matrix"
                  ? say("导出矩阵 JSON", "Export matrix JSON")
                  : say("导出综述 Markdown", "Export synthesis Markdown")}
              </Button>
              {view.kind === "evidence_matrix" ? (
                <>
                  <Button
                    onClick={() =>
                      void act(() => exportCopy(ref, "literature_markdown"))
                    }
                  >
                    {say("导出矩阵 Markdown", "Export matrix Markdown")}
                  </Button>
                  <Button
                    onClick={() =>
                      window.dispatchEvent(
                        new CustomEvent("sestina-literature-select", {
                          detail: ref,
                        }),
                      )
                    }
                  >
                    {say("用此矩阵写综述", "Write from this matrix")}
                  </Button>
                </>
              ) : (
                <Button
                  onClick={() =>
                    void act(async () => {
                      const prepared = await researchRoomApi.kernel(
                        projectId,
                        "workflow_literature_claims",
                        {
                          input: {
                            artifactId: ref.artifactId,
                            revisionId: ref.revisionId,
                          },
                        },
                        decodeLocalJson,
                      );
                      window.dispatchEvent(
                        new CustomEvent("sestina-workflow-prefill", {
                          detail: prepared,
                        }),
                      );
                    })
                  }
                >
                  {say("进入已有论断核查", "Continue to claim checking")}
                </Button>
              )}
            </div>
          ))}
          <Button disabled={busy || dirty} onClick={() => void load()}>
            {say("重新读取已保存版本", "Reload saved version")}
          </Button>
        </>
      )}
    </section>
  );
}
