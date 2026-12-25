import { useEffect, useRef, useState } from "react";
import { researchRoomApi, ResearchRoomApiError } from "../../api/client.js";
import { desktop } from "../../api/desktop.js";
import {
  requireLocalValue,
  decodeLocalJson,
  decodeReview,
  type KernelReviewDto,
} from "../../api/kernel-dto.js";
import {
  decodeMaterials,
  decodeMaterialSource,
  type MaterialListDto,
  type MaterialSourceDto,
  type CandidateDto,
} from "../../api/material-dto.js";
import { Button } from "../primitives/Button.js";
import { AnalysisTableJoinSource } from "./AnalysisTableJoinPreview.js";

export function KernelMaterialsPanel({
  projectId,
  search = "",
  en,
  readOnly,
  guardNavigation,
  onReview,
  onCorrectObservation,
}: {
  projectId: string;
  search?: string;
  en: boolean;
  readOnly: boolean;
  guardNavigation: (proceed: () => void) => void;
  onReview: (review: KernelReviewDto) => void;
  onCorrectObservation?: (version: { artifactId: string; revisionId: string }) => void;
}) {
  const [list, setList] = useState<MaterialListDto>();
  const [mode, setMode] = useState(() => desktop() ? "file" : "text"),
    [name, setName] = useState(""),
    [text, setText] = useState(""),
    [url, setUrl] = useState("");
  const [source, setSource] = useState<MaterialSourceDto>(),
    [difference, setDifference] = useState<MaterialSourceDto>();
  const [selection, setSelection] = useState<{
    artifactId?: string;
    revisionId?: string;
    candidateId?: string;
    fragmentId?: string;
  }>();
  const correctionArtifactId = selection?.artifactId, correctionRevisionId = selection?.revisionId;
  const [target, setTarget] = useState(""),
    [summary, setSummary] = useState(""),
    [criterion, setCriterion] = useState("");
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const active = useRef(true),
    epoch = useRef(0),
    edits = useRef(0),
    saved = useRef(0),
    running = useRef(false);
  const issueDirty = useRef(false);
  issueDirty.current = Boolean(summary.trim() || criterion.trim());
  const request = useRef(crypto.randomUUID()),
    saveRef = useRef<() => Promise<void>>(() =>
      Promise.reject(Error("editor_not_ready")),
    );
  const changed = () => {
    edits.current++;
    request.current = crypto.randomUUID();
  };
  const load = async () => {
    const value = await researchRoomApi.kernel(
      projectId,
      "materials",
      {},
      decodeMaterials,
    );
    if (active.current) setList(value);
  };
  const explain = (failure: unknown) => {
    const codes =
      failure instanceof ResearchRoomApiError
        ? [failure.code, ...failure.reasons]
        : [];
    if (
      codes.some((c) =>
        [
          "material_too_large",
          "material_output_limit",
          "material_page_limit",
          "material_archive_limit",
        ].includes(c),
      )
    )
      return en
        ? "This material exceeds the local parsing limit. Split it into smaller files or page/record ranges, then add each part separately."
        : "材料超过本地解析边界。请按章节、页段或记录区间拆分后，分别添加。";
    if (codes.includes("material_encoding_unsupported"))
      return en
        ? "Save a copy as UTF-8 or UTF-16, then try again. Your original was not changed."
        : "请另存为 UTF-8 或 UTF-16 后重试，原件未被修改。";
    if (codes.some((c) => ["stale_revision", "stale_object"].includes(c)))
      return en
        ? "The current version changed. The candidate is retained. Compare versions and prepare a new review."
        : "当前版本已变化，候选仍保留。请比较版本，再重新准备审议。";
    if (codes.includes("confirmation_declined"))
      return en
        ? "Cancelled. The candidate is retained."
        : "已取消，候选仍保留。";
    return en
      ? "The action did not complete. The original is preserved. Reload candidates or choose a supported file (TXT, Markdown, PDF text layer, DOCX, CSV, JSONL)."
      : "本次操作未完成，原件仍保留。请重新读取候选，或选择支持的格式（TXT、Markdown、PDF 文本层、DOCX、CSV、JSONL）。";
  };
  const run = async (work: () => Promise<void>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (e) {
      if (active.current) setError(explain(e));
    } finally {
      running.current = false;
      if (active.current) setBusy(false);
    }
  };
  const save = async () => {
    const revision = edits.current,
      current = { mode, name, text, url, requestId: request.current };
    await researchRoomApi.kernel(
      projectId,
      "intake_material",
      {
        input: {
          requestId: current.requestId,
          mode: current.mode,
          name: current.name,
          ...(current.mode === "url"
            ? { url: current.url }
            : { text: current.text }),
        },
      },
      decodeLocalJson,
    );
    saved.current = revision;
    if (active.current && edits.current === revision) {
      setText("");
      setUrl("");
      setName("");
      request.current = crypto.randomUUID();
    }
    await load();
  };
  function chooseMode(value: string) {
    const change = () => {
      setMode(value);
      setName("");
      setText("");
      setUrl("");
      saved.current = edits.current;
      request.current = crypto.randomUUID();
    };
    if (edits.current !== saved.current) guardNavigation(change);
    else change();
  }
  saveRef.current = save;
  useEffect(() => {
    active.current = true;
    void load().catch((e: unknown) => {
      if (active.current) setError(explain(e));
    });
    const unload = (e: BeforeUnloadEvent) => {
      if (edits.current !== saved.current || issueDirty.current)
        e.preventDefault();
    };
    const leave = (e: Event) => {
      if (edits.current === saved.current && !issueDirty.current) return;
      e.preventDefault();
      const d = (
        e as CustomEvent<{ save?: () => Promise<void>; discard?: () => void }>
      ).detail;
      const prior = d.save,
        discard = d.discard;
      if (issueDirty.current) {
        // A source-linked Issue becomes recoverable only after Prepare Review.
        // Never offer to retain a draft that does not yet exist on disk.
        delete d.save;
      } else
        d.save = async () => {
          await saveRef.current();
          if (edits.current !== saved.current) throw Error("unsaved_material");
          await prior?.();
        };
      d.discard = () => {
        saved.current = edits.current;
        issueDirty.current = false;
        discard?.();
      };
    };
    window.addEventListener("beforeunload", unload);
    window.addEventListener("sestina-before-navigate", leave);
    return () => {
      active.current = false;
      epoch.current++;
      window.removeEventListener("beforeunload", unload);
      window.removeEventListener("sestina-before-navigate", leave);
    };
  }, [projectId]);
  const read = async (input: NonNullable<typeof selection>) => {
    const sequence = ++epoch.current;
    const result = await researchRoomApi.kernel(
      projectId,
      "material_source",
      { input },
      decodeMaterialSource,
    );
    if (active.current && sequence === epoch.current) {
      setSelection(input);
      setSource(result);
      setDifference(undefined);
    }
  };
  useEffect(() => {
    const q = new URLSearchParams(search);
    const artifactId = q.get("artifact"),
      revisionId = q.get("revision"),
      fragmentId = q.get("fragment");
    if (artifactId && revisionId)
      void read({
        artifactId,
        revisionId,
        ...(fragmentId ? { fragmentId } : {}),
      }).catch((e: unknown) => {
        if (active.current) setError(explain(e));
      });
  }, [projectId, search]);
  const availability = (value: string) =>
    ({
      parsed: en ? "Parsed text" : "已有解析文本",
      partial: en ? "Partially parsed; inspect gaps" : "部分解析，请核对缺口",
      unparsed: en ? "No readable text" : "尚无可读文本",
      metadata_only: en ? "Source details only" : "仅来源登记",
    })[value] ?? value;
  const forget = (artifactId: string) =>
    run(async () => {
      const preview = (await researchRoomApi.kernel(
        projectId,
        "preview_forget_material",
        { objectRef: { id: artifactId } },
        decodeLocalJson,
      )) as { projectRevision: number; artifact: { version: number } };
      await researchRoomApi.kernel(
        projectId,
        "forget_material",
        {
          commandId: crypto.randomUUID(),
          expectedRevision: preview.projectRevision,
          input: {
            artifactId,
            expectedVersion: preview.artifact.version,
            reason: en ? "Forget this managed material" : "遗忘这份受管材料",
          },
        },
        decodeLocalJson,
      );
      setSource(undefined);
      setSelection(undefined);
      setDifference(undefined);
      await load();
      setError(
        en
          ? "Material access was revoked. Open Privacy to inspect and clean managed copies; your original file is unchanged."
          : "材料访问已撤销。请在隐私设置中核对并清理受管副本，用户原件未改动。",
      );
    });
  const exportPart = (part: string) =>
    run(async () => {
      const session = await researchRoomApi.kernelSession();
      const result = await requireLocalValue(desktop()).methods.exportMaterial({
        projectId,
        sessionGeneration: session.sessionGeneration,
        artifactId: selection?.artifactId,
        revisionId: selection?.revisionId,
        part,
      });
      if (!result.ok)
        throw new ResearchRoomApiError(
          result.error?.code ?? "operation_failed",
          "",
          true,
          result.error?.reasons ?? [],
        );
    });
  const review = async (
    payload: Record<string, unknown>,
    suggestion: string,
  ) => {
    const draft = await researchRoomApi.kernel(
      projectId,
      "create",
      { suggestion },
      decodeReview,
    );
    const ready = await researchRoomApi.kernel(
      projectId,
      "skip_assessment",
      { reviewId: draft.id, expectedVersion: draft.version },
      decodeReview,
    );
    const prepared = await researchRoomApi.kernel(
      projectId,
      "prepare_effect",
      { reviewId: ready.id, expectedVersion: ready.version, payload },
      decodeReview,
    );
    if (active.current) onReview(prepared);
  };
  const adopt = (candidate: CandidateDto) =>
    run(async () => {
      const artifact = list?.artifacts.find((a) => a.id === target);
      await review(
        artifact
          ? {
              kind: "append_revision",
              candidateId: candidate.id,
              artifactId: artifact.id,
              expectedCurrentRevision: artifact.activeRevisionId,
              reason: en ? "Append this material version" : "追加这份材料版本",
            }
          : {
              kind: "register_material",
              candidateId: candidate.id,
              reason: en ? "Register this material" : "登记这份材料",
            },
        (en ? "Material candidate: " : "材料候选：") + candidate.material.name,
      );
    });
  const selectedArtifact = list?.artifacts.find(
    (a) => a.id === selection?.artifactId,
  );
  return (
    <section className="material-panel">
      <h1 tabIndex={-1}>{en ? "Materials and sources" : "材料与来源"}</h1>
      {error && <div role="alert">{error}
        <Button disabled={busy} onClick={() => void run(load)}>
          {en ? "Reload materials" : "重新读取材料"}
        </Button>
      </div>}
      {!readOnly ? (
        <details className="material-add">
          <summary>{en ? "Add material" : "添加材料"}</summary>
        <fieldset disabled={busy}>
          <legend className="sr-only">{en ? "Add material candidate" : "添加材料候选"}</legend>
          <label>
            {en ? "Candidate type" : "候选类型"}
            <select value={mode} onChange={e => { chooseMode(e.target.value); }}>
              {desktop() && <option value="file">{en ? "Local file" : "本地文件"}</option>}
              <option value="text">{en ? "Paste text" : "粘贴文本"}</option>
              <option value="url">{en ? "Register external source" : "登记外部来源"}</option>
            </select>
          </label>
          {mode === "file" ? (
            <Button
              onClick={() =>
                void run(async () => {
                  const session = await researchRoomApi.kernelSession();
                  const result = await requireLocalValue(
                    desktop(),
                  ).methods.pickMaterial({
                    projectId,
                    sessionGeneration: session.sessionGeneration,
                    requestId: crypto.randomUUID(),
                  });
                  if (!result.ok)
                    throw new ResearchRoomApiError(
                      result.error?.code ?? "operation_failed",
                      "",
                      true,
                      result.error?.reasons ?? [],
                    );
                  await load();
                })
              }
            >
              {en ? "Choose local file" : "选择本地文件"}
            </Button>
          ) : <form
            onSubmit={(e) => {
              e.preventDefault();
              void run(save);
            }}
          >
            <label>
              {mode === "url" ? (en ? "Source name" : "来源名称") : en
                ? "Name (include .txt or .md for pasted text)"
                : "名称（粘贴文本请带 .txt 或 .md）"}
              <input
                required
                maxLength={200}
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  changed();
                }}
              />
            </label>
            {mode === "text" ? (
              <label>
                {en ? "Content" : "内容"}
                <textarea
                  required
                  rows={8}
                  value={text}
                  onChange={(e) => {
                    setText(e.target.value);
                    changed();
                  }}
                />
              </label>
            ) : (
              <label>
                {en
                  ? "Source URL — full text not fetched"
                  : "来源网址——尚未取得全文"}
                <input
                  required
                  type="url"
                  value={url}
                  onChange={(e) => {
                    setUrl(e.target.value);
                    changed();
                  }}
                />
              </label>
            )}
            <Button type="submit">{en ? "Save candidate" : "保存候选"}</Button>
          </form>}
        </fieldset>
        </details>
      ) : null}
      {list ? <>
      <h2>{en ? "Pending candidates" : "待采纳候选"}</h2>
      {(list.unavailableCandidates?.length ?? 0) > 0 && (
        <section role="status" aria-label={en ? "Unavailable pending records" : "不可用的待处理记录"}>
          <h3>{en ? "Unavailable pending records" : "不可用的待处理记录"}</h3>
          <p>{en ? "These records cannot be used or adopted. Other available materials remain accessible." : "以下记录不可使用或采纳，其他可用材料仍可访问。"}</p>
          <ul>{list.unavailableCandidates?.map((candidate) => {
            const reasons: Record<string, string> = {
              material_unavailable: en ? "A source was forgotten or is unavailable" : "来源已遗忘或不可用",
              material_blob_missing: en ? "The managed copy is missing" : "受管副本缺失",
              material_blob_changed: en ? "The managed copy no longer matches its digest" : "受管副本与摘要不一致",
              corrupt_state: en ? "The record is damaged" : "记录损坏",
              invalid_record: en ? "The record is invalid" : "记录无效",
            };
            return <li key={candidate.id}>{candidate.kind === "metadata_support" ? (en ? "Query provenance record" : "查询来源证明记录") : (en ? "Material candidate" : "材料候选")} · {candidate.id} · {reasons[candidate.reason] ?? (en ? "Unavailable" : "不可用")}</li>;
          })}</ul>
        </section>
      )}
      {!list.candidates.length ? (
        <p>{en ? "No pending materials." : "暂无待采纳材料。"}</p>
      ) : (
        <>
          {!readOnly && <label>
            {en ? "Adoption target" : "采纳方式"}
            <select
              value={target}
              onChange={(e) => {
                setTarget(e.target.value);
              }}
            >
              <option value="">
                {en ? "Register a new material" : "登记为新材料"}
              </option>
              {list.artifacts
                .filter((a) => !a.tombstone)
                .map((a) => (
                  <option key={a.id} value={a.id}>
                    {en ? "Append version to: " : "追加版本到："}
                    {a.title}
                  </option>
                ))}
            </select>
          </label>}
          <ul className="kernel-review-list">
            {list.candidates.map((c) => (
              <li key={c.id}>
                <div>
                  <strong>{c.material.name}</strong>
                  <p>
                    {c.material.mode === "url"
                      ? en
                        ? "External source · full text not fetched"
                        : "外部来源 · 尚未取得全文"
                      : (en ? "Managed copy · " : "受管副本 · ") +
                        availability(c.material.availability)}
                  </p>
                </div>
                <div className="action-row">
                  <Button
                    disabled={busy}
                    onClick={() => void run(() => read({ candidateId: c.id }))}
                  >
                    {en ? "Read candidate" : "阅读候选"}
                  </Button>
                  {!readOnly && <Button
                    disabled={busy}
                    onClick={() => void adopt(c)}
                  >
                    {en ? "Prepare adoption review" : "准备采纳审议"}
                  </Button>}
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
      <h2>{en ? "Registered materials and versions" : "已登记材料与版本"}</h2>
      {!list.artifacts.length ? (
        <p>{en ? "No registered materials." : "暂无已登记材料。"}</p>
      ) : (
        list.artifacts.map((a) => (
          <article key={a.id}>
            <h3>
              {a.title}
              {a.tombstone ? (en ? " · forgotten" : " · 已遗忘") : ""}
            </h3>
            <div className="action-row">
              {a.revisions.map((r, index) => (
                <Button
                  key={r.id}
                  aria-pressed={selection?.revisionId === r.id}
                  disabled={busy || !!a.tombstone || !r.managedMaterial}
                  onClick={() =>
                    void run(() => read({ artifactId: a.id, revisionId: r.id }))
                  }
                >
                  {`v${index + 1}`}
                  {r.id === a.activeRevisionId
                    ? en
                      ? " · current"
                      : " · 当前"
                    : ""}
                </Button>
              ))}
              {!readOnly &&
              !a.tombstone &&
              a.revisions.some((r) => r.managedMaterial) ? (
                <Button disabled={busy} onClick={() => void forget(a.id)}>
                  {en ? "Forget managed material" : "遗忘受管材料"}
                </Button>
              ) : null}
            </div>
          </article>
        ))
      )}
      </> : !error && <p role="status">{en ? "Reading materials…" : "正在读取材料…"}</p>}
      {source ? (
        <section aria-label={en ? "Material reader" : "材料阅读区"}>
          <h2>{source.material.name}</h2>
          {!readOnly && onCorrectObservation && source.material.parser.startsWith("csv-parse/") && source.material.encoding === "utf-8" &&
            !source.material.tableJoin && !source.newerRevisionId && correctionArtifactId && correctionRevisionId &&
            <Button type="button" disabled={busy} onClick={() => { onCorrectObservation({ artifactId: correctionArtifactId, revisionId: correctionRevisionId }); }}>
              {en ? "Correct an observation in this version" : "更正此版本的观测记录"}
            </Button>}
          <p>
            {source.material.sourceUrl ??
              (en ? "Managed local copy" : "受管本地副本")}{" "}
            · {source.material.parser}
          </p>
          <p>
            {en ? "Availability" : "可读性"}：
            {availability(source.material.availability)} ·{" "}
            {en ? "Encoding" : "编码"}：{source.material.encoding}
          </p>
          <ul>
            {source.material.gaps.map((gap, i) => (
              <li key={i}>{gap}</li>
            ))}
          </ul>
          {source.newerRevisionId ? (
            <p role="status">
              {en
                ? "A newer version exists. This source remains bound to the selected older version."
                : "已有新版；当前来源仍绑定所选旧版本。"}{" "}
              <Button
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    const [older, value] = await Promise.all([
                      researchRoomApi.kernel(
                        projectId,
                        "material_source",
                        {
                          input: {
                            artifactId: selection?.artifactId,
                            revisionId: selection?.revisionId,
                          },
                        },
                        decodeMaterialSource,
                      ),
                      researchRoomApi.kernel(
                        projectId,
                        "material_source",
                        {
                          input: {
                            artifactId: selection?.artifactId,
                            revisionId: source.newerRevisionId,
                          },
                        },
                        decodeMaterialSource,
                      ),
                    ]);
                    if (active.current) {
                      setSelection({
                        artifactId: selection?.artifactId,
                        revisionId: selection?.revisionId,
                      });
                      setSource(older);
                      setDifference(value);
                    }
                  })
                }
              >
                {en ? "Compare with current" : "与当前版比较"}
              </Button>
            </p>
          ) : null}
          {source.material.tableJoin && selection?.artifactId && selection.revisionId && (
            <AnalysisTableJoinSource
              key={selection.revisionId}
              projectId={projectId}
              artifactId={selection.artifactId}
              revisionId={selection.revisionId}
              en={en}
            />
          )}
          <div className={difference ? "brief-diff" : ""}>
            <div>
              <h3>{en ? "Selected version" : "所选版本"}</h3>
              <pre className="material-text" tabIndex={0}>
                {source.text ||
                  (en ? "No parsed text available." : "暂无可读解析文本。")}
              </pre>
            </div>
            {difference ? (
              <div>
                <h3>{en ? "Current version" : "当前版本"}</h3>
                <pre className="material-text" tabIndex={0}>
                  {difference.text}
                </pre>
              </div>
            ) : null}
          </div>
          {!readOnly && selectedArtifact && source.fragments.length ? (
            <fieldset disabled={busy}>
              <legend>
                {en
                  ? "Create an Issue from this source"
                  : "基于此来源创建 Issue"}
              </legend>
              <label>
                {en ? "Source location" : "来源位置"}
                <select
                  value={selection?.fragmentId ?? ""}
                  onChange={(e) => {
                    const fragmentId = e.target.value;
                    if (fragmentId)
                      void run(() => read({ ...selection, fragmentId }));
                  }}
                >
                  <option value="">
                    {en ? "Choose a passage" : "选择片段"}
                  </option>
                  {source.fragments.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.id} · {JSON.stringify(f.locator)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {en ? "Issue summary" : "问题正文"}
                <textarea
                  value={summary}
                  onChange={(e) => {
                    setSummary(e.target.value);
                  }}
                />
              </label>
              <label>
                {en ? "Evidence boundary / criterion" : "证据边界／判断标准"}
                <input
                  value={criterion}
                  onChange={(e) => {
                    setCriterion(e.target.value);
                  }}
                />
              </label>
              <Button
                disabled={
                  !source.sourceRef || !summary.trim() || !criterion.trim()
                }
                onClick={() =>
                  void run(() =>
                    review(
                      {
                        kind: "create_or_resolve_issue",
                        mode: "create",
                        reason: en
                          ? "Record the source-linked issue"
                          : "记录有来源的问题",
                        issue: {
                          kind: "evidence_boundary",
                          target: {
                            kind: "artifact",
                            artifactId: selectedArtifact.id,
                          },
                          violatedCriterion: criterion,
                          rationaleConcepts: [criterion],
                          summary,
                          sourceArtifactId: selectedArtifact.id,
                          sourceRevisionId: selection?.revisionId,
                          sourceRevisionContentHash:
                            source.material.parsed.digest,
                          lineageRootRevisionId:
                            selectedArtifact.revisions.find(
                              (r) => !r.parentRevisionId,
                            )?.id,
                          sourceRef: source.sourceRef,
                        },
                      },
                      summary,
                    ),
                  )
                }
              >
                {en ? "Prepare Issue review" : "准备 Issue 审议"}
              </Button>
            </fieldset>
          ) : null}
          <details>
            <summary>{en ? "Source identity" : "来源身份"}</summary>
            <pre className="material-text">
              {JSON.stringify(
                {
                  revisionId: selection?.revisionId,
                  original: source.material.original,
                  parsed: source.material.parsed,
                  index: source.material.index,
                  offsetConvention: source.material.offsetConvention,
                },
                null,
                2,
              )}
            </pre>
          </details>
          {desktop() && selection?.artifactId ? (
            <div>
              <p>
                {en
                  ? "Exported copies are outside Sestina's managed storage and must be deleted separately when needed."
                  : "导出的副本位于 Sestina 受管存储之外，如需遗忘，请自行清理这些副本。"}
              </p>
              <div className="action-row">
                <Button
                  disabled={busy}
                  onClick={() => void exportPart("original")}
                >
                  {en ? "Export original copy" : "导出原件副本"}
                </Button>
                <Button
                  disabled={busy}
                  onClick={() => void exportPart("parsed")}
                >
                  {en ? "Export parsed text" : "导出解析文本"}
                </Button>
                <Button
                  disabled={busy}
                  onClick={() => void exportPart("index")}
                >
                  {en ? "Export source index" : "导出来源索引"}
                </Button>
              </div>
            </div>
          ) : null}
        </section>
      ) : null}
    </section>
  );
}
