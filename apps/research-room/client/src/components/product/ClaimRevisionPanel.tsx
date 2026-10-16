import { useRef, useState } from "react";
import { researchRoomApi } from "../../api/client.js";
import {
  decodeLocalJson,
  decodeReview,
  type KernelReviewDto,
} from "../../api/kernel-dto.js";
import { Button } from "../primitives/Button.js";

interface Edit {
  rowId: string;
  selected: boolean;
  replacement: string;
  proposed: string;
  original: string;
  start: number;
  end: number;
  reason: string;
  citations: { sourceKey: string; quote: string }[];
}
interface Preview {
  draftId: string | null;
  previewHash: string;
  before: string;
  after: string;
  conflict: boolean;
  revisionId: string;
  currentRevisionId: string;
  edits: Edit[];
  selectedCount: number;
}
export function ClaimRevisionPanel({
  projectId,
  runId,
  candidateId,
  en,
  readOnly,
  onReview,
}: {
  projectId: string;
  runId: string;
  candidateId: string;
  en: boolean;
  readOnly: boolean;
  onReview: (review: KernelReviewDto) => void;
}) {
  const [preview, setPreview] = useState<Preview>(),
    [edits, setEdits] = useState<Edit[]>([]),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [dirty, setDirty] = useState(false),
    [reason, setReason] = useState("");
  const say = (zh: string, english: string) => (en ? english : zh);
  const input = { runId, candidateId };
  const pendingSave = useRef<{ key: string; requestId: string } | null>(null);
  async function act(work: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (e) {
      const code =
        e && typeof e === "object" && "code" in e
          ? String(e.code)
          : "operation_failed";
      if (code === "revision_baseline_changed")
        setPreview((p) => (p ? { ...p, conflict: true } : p));
      const messages: Record<string, [string, string]> = {
        revision_overlap: [
          "所选修改互相重叠，请取消冲突项后重新生成预览。",
          "Selected edits overlap. Deselect conflicting edits and regenerate the preview.",
        ],
        revision_baseline_changed: [
          "原稿已有新版本，旧预览无法采纳。候选和当前输入已保留。",
          "The base manuscript changed. This preview cannot be adopted; your candidate and input are retained.",
        ],
        revision_original_mismatch: [
          "原文或位置与绑定基准不一致，已拒绝套用。",
          "The original text or position does not match the bound base; application was refused.",
        ],
        revision_preview_changed: [
          "提交参数与最终预览不一致，请重新保存预览。",
          "Submission differs from the final preview. Save a new preview.",
        ],
        revision_read_only_format: [
          "该稿件格式仅支持查看建议。局部修订需要能无损处理的 UTF-8 TXT 或 Markdown。",
          "This format supports viewing suggestions only. Exact revisions require lossless UTF-8 TXT or Markdown.",
        ],
      };
      const specific = messages[code];
      setError(
        `${specific ? say(...specific) : say("修订未能完成，已保留当前输入；请核对原稿版本和选择。PDF、DOCX及不能无损处理的编码仅显示建议。", "Revision could not finish. Your input is retained; check the base revision and selection. PDF, DOCX and unsupported encodings remain read-only.")} (${code})`,
      );
    } finally {
      setBusy(false);
    }
  }
  function change(index: number, changes: Partial<Edit>) {
    setEdits((old) =>
      old.map((e, i) => (i === index ? { ...e, ...changes } : e)),
    );
    setDirty(true);
  }
  return (
    <details className="claim-revision-panel">
      <summary>
        {say("选择并编辑稿件局部修订", "Select and edit manuscript revisions")}
      </summary>
      <p>
        {say(
          "仅支持 UTF-8 TXT / Markdown。所有修改绑定同一原稿版本；保存预览后，再通过正式审议和可信确认采纳。",
          "UTF-8 TXT / Markdown only. All edits share one immutable base. Save the preview, then adopt through Review and trusted confirmation.",
        )}
      </p>
      {!preview && (
        <Button
          disabled={busy}
          onClick={() =>
            void act(async () => {
              const p = (await researchRoomApi.kernel(
                projectId,
                "workflow_text_revision",
                { input },
                decodeLocalJson,
              )) as unknown as Preview;
              setPreview(p);
              setEdits(p.edits);
            })
          }
        >
          {say("打开修订草稿", "Open revision draft")}
        </Button>
      )}
      {error && <p role="alert">{error}</p>}
      {preview && (
        <>
          <p>
            {say("原稿版本", "Base revision")}: {preview.revisionId}
          </p>
          {preview.conflict && (
            <p role="alert">
              {say(
                "原稿已有新版本，当前候选与输入已保留。不能将旧预览直接覆盖新稿。",
                "The manuscript has a newer revision. Your candidate and input are retained; this preview cannot overwrite the new manuscript.",
              )}
            </p>
          )}
          {edits.map((e, i) => (
            <fieldset key={e.rowId} disabled={busy || readOnly}>
              <legend>
                <label>
                  <input
                    type="checkbox"
                    checked={e.selected}
                    onChange={(event) => {
                      change(i, { selected: event.target.checked });
                    }}
                  />
                  {say("选择修改", "Select edit")} {i + 1}
                </label>
              </legend>
              <p>{say("原文", "Original text")}</p>
              <blockquote>{e.original}</blockquote>
              <p>{say("模型建议", "Model proposal")}</p>
              <blockquote>{e.proposed}</blockquote>
              <p>
                {say("理由", "Reason")}: {e.reason}
              </p>
              {e.citations.map((c, j) => (
                <details key={j}>
                  <summary>
                    {say("引用依据", "Citation basis")} {j + 1}
                  </summary>
                  <blockquote>{c.quote}</blockquote>
                  <p>{c.sourceKey}</p>
                </details>
              ))}
              <label>
                {say("用户替换文字", "Your replacement text")}
                <textarea
                  rows={3}
                  aria-label={`${say("用户替换文字", "Your replacement text")} ${i + 1}`}
                  value={e.replacement}
                  onChange={(event) => {
                    change(i, { replacement: event.target.value });
                  }}
                />
              </label>
            </fieldset>
          ))}
          <Button
            disabled={busy || readOnly}
            onClick={() =>
              void act(async () => {
                const key = JSON.stringify({ draftId: preview.draftId, edits });
                if (pendingSave.current?.key !== key)
                  pendingSave.current = { key, requestId: crypto.randomUUID() };
                const p = (await researchRoomApi.kernel(
                  projectId,
                  "workflow_text_revision_save",
                  {
                    input: {
                      ...input,
                      requestId: pendingSave.current.requestId,
                      expectedDraftId: preview.draftId,
                      edits: edits.map(({ rowId, selected, replacement }) => ({
                        rowId,
                        selected,
                        replacement,
                      })),
                    },
                  },
                  decodeLocalJson,
                )) as unknown as Preview;
                setPreview(p);
                setEdits(p.edits);
                setDirty(false);
                pendingSave.current = null;
              })
            }
          >
            {say("保存草稿并生成完整差异", "Save draft and generate full diff")}
          </Button>
          {dirty && (
            <p role="status">
              {say(
                "选择或文字已变化，需重新保存预览后才能送入审议。",
                "Selection or text changed. Save a new preview before Review.",
              )}
            </p>
          )}
          {preview.draftId && !dirty && (
            <>
              <h4>{say("完整修订差异", "Complete revision diff")}</h4>
              <p>
                {say(
                  "删除文字带删除线，新增文字带下划线；其余文字保持原样。",
                  "Deleted text is struck through; inserted text is underlined. All other text is preserved.",
                )}
              </p>
              <pre
                className="kernel-json claim-revision-diff"
                aria-label={say("完整修订差异", "Complete revision diff")}
              >
                {(() => {
                  let end = 0;
                  const parts = [];
                  for (const e of preview.edits
                    .filter((e) => e.selected)
                    .sort((a, b) => a.start - b.start)) {
                    parts.push(
                      <span key={`${e.rowId}:before`}>
                        {preview.before.slice(end, e.start)}
                      </span>,
                      <del key={`${e.rowId}:delete`}>{e.original}</del>,
                      <ins key={`${e.rowId}:insert`}>{e.replacement}</ins>,
                    );
                    end = e.end;
                  }
                  parts.push(
                    <span key="tail">{preview.before.slice(end)}</span>,
                  );
                  return parts;
                })()}
              </pre>
              <details>
                <summary>
                  {say("采纳后的完整文本", "Complete text after adoption")}
                </summary>
                <pre className="kernel-json">{preview.after}</pre>
              </details>
              <p>
                {say("已选修改", "Selected edits")}: {preview.selectedCount} ·{" "}
                {say(
                  "采纳文字不会把论断自动升级为支持。",
                  "Adopting text does not mark claims as supported.",
                )}
              </p>
              <label>
                {say("采纳理由", "Adoption reason")}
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
                  preview.conflict ||
                  !reason.trim() ||
                  !preview.selectedCount
                }
                onClick={() =>
                  void act(async () => {
                    const review = await researchRoomApi.kernel(
                      projectId,
                      "workflow_text_revision_prepare",
                      {
                        input: {
                          ...input,
                          draftId: preview.draftId,
                          previewHash: preview.previewHash,
                          reason,
                        },
                      },
                      decodeReview,
                    );
                    onReview(review);
                  })
                }
              >
                {say("将精确修订送入正式审议", "Send exact revision to Review")}
              </Button>
            </>
          )}
        </>
      )}
    </details>
  );
}
