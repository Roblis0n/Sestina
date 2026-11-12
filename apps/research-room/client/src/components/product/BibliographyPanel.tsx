import { useRef, useState } from "react";
import { researchRoomApi, ResearchRoomApiError } from "../../api/client.js";
import { desktop } from "../../api/desktop.js";
import { decodeLocalJson, requireLocalValue } from "../../api/kernel-dto.js";
import type { MaterialListDto } from "../../api/material-dto.js";
import { Button } from "../primitives/Button.js";
import { SavedMetadataSelection } from "./SavedMetadataSelection.js";

type BibliographyFormat = "bibtex" | "ris" | "csl-json";
interface BibliographyImport {
  candidateId: string;
  name: string;
  entries: {
    id: string;
    citekey: string;
    title: string | null;
    doi: string | null;
    version: string | null;
  }[];
  totalImported: number;
  totalEntries: number;
  shown: number;
  conflicts: { kind: string; key: string; entryIds: string[] }[];
}
function decodeImport(input: unknown): BibliographyImport {
  decodeLocalJson(input);
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw Error("invalid_bibliography_projection");
  const value = input as Record<string, unknown>;
  if (
    typeof value.candidateId !== "string" ||
    typeof value.name !== "string" ||
    !Array.isArray(value.entries) ||
    !Array.isArray(value.conflicts) ||
    !Number.isSafeInteger(value.totalEntries) ||
    !Number.isSafeInteger(value.totalImported) ||
    value.shown !== value.entries.length
  )
    throw Error("invalid_bibliography_projection");
  return value as unknown as BibliographyImport;
}

export function BibliographyPanel({
  projectId,
  en,
  readOnly,
  materials,
}: {
  projectId: string;
  en: boolean;
  readOnly: boolean;
  materials: MaterialListDto;
}) {
  const say = (zh: string, english: string) => (en ? english : zh);
  const [format, setFormat] = useState<BibliographyFormat>("bibtex"),
    [text, setText] = useState(""),
    [previous, setPrevious] = useState("");
  const [result, setResult] = useState<BibliographyImport>(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [enabled, setEnabled] = useState(false),
    [capability, setCapability] = useState<"crossref" | "crossmark">(
      "crossref",
    );
  const [queryKind, setQueryKind] = useState<"doi" | "title">("doi"),
    [value, setValue] = useState("");
  const [preview, setPreview] = useState<Record<string, unknown>>(),
    [metadata, setMetadata] = useState<{
      candidateId: string;
      result: Record<string, unknown>;
    }>();
  const [exported, setExported] = useState("");
  const requests = useRef(new Map<string, string>());
  const requestId = (key: string) => {
    const existing = requests.current.get(key);
    if (existing) return existing;
    const id = crypto.randomUUID();
    requests.current.set(key, id);
    return id;
  };
  const choices = materials.artifacts
    .filter((a) => !a.tombstone)
    .flatMap((a) =>
      a.revisions
        .filter((r) => r.managedMaterial)
        .map((r) => ({ artifactId: a.id, revisionId: r.id, title: a.title })),
    );
  const perform = async (work: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (e) {
      setError(
        `${say("书目操作未完成，原条目与输入保持不变。", "The bibliography operation did not complete. Existing entries and your input remain unchanged.")} (${e && typeof e === "object" && "code" in e ? String(e.code) : e instanceof Error ? e.message : "operation_failed"})`,
      );
    } finally {
      setBusy(false);
    }
  };
  const save = () =>
    perform(async () => {
      const selected = choices.find((c) => c.revisionId === previous);
      const input = {
        format,
        text,
        previousMaterial: selected
          ? { artifactId: selected.artifactId, revisionId: selected.revisionId }
          : null,
      };
      const value = await researchRoomApi.kernel(
        projectId,
        "workflow_bibliography_import",
        { input: { ...input, requestId: requestId(JSON.stringify(input)) } },
        decodeImport,
      );
      setResult(value);
      setExported("");
    });
  const exportCandidate = async (candidateId: string) => {
    const session = await researchRoomApi.kernelSession();
    const reply = await requireLocalValue(desktop()).methods.exportMaterial({
      projectId,
      sessionGeneration: session.sessionGeneration,
      candidateId,
      part: "original",
    });
    if (!reply.ok)
      throw new ResearchRoomApiError(
        reply.error?.code ?? "operation_failed",
        "",
        true,
        reply.error?.reasons ?? [],
      );
  };
  const query = { kind: queryKind, value: value.trim() };
  const queryInput = { capability, query };
  const metadataLabel = (status: unknown) => {
    switch (status) {
      case "metadata_found":
        return say(
          "找到元数据；未读取全文",
          "Metadata found; full text was not read",
        );
      case "clue_found":
        return say(
          "发现更正或更新线索，待人工核对",
          "Correction or update clue found; human review required",
        );
      case "no_record":
        return say(
          "未检出记录；不能证明不存在更正",
          "No record found; this does not prove no corrections exist",
        );
      case "query_uncertain":
        return say(
          "上次查询的结果未知，已保留查询记录且不会自动重发。",
          "The previous query outcome is unknown. Its record is preserved and it will not be resent automatically.",
        );
      default:
        return say(
          "查询失败；文献状态未知",
          "Query failed; publication status remains unknown",
        );
    }
  };
  return (
    <details>
      <summary>
        {say(
          "文献格式交换与元数据核对",
          "Bibliography exchange and metadata checks",
        )}
      </summary>
      <p>
        {say(
          "导入标准文件或粘贴条目，保留原文、引用键、冲突与版本。保存为材料候选后，在“材料与来源”中审议采纳；不会访问私人文献库。",
          "Import standard files or paste entries. Originals, citation keys, conflicts and revisions are preserved. Saved candidates can be adopted through Materials and sources; no private bibliography library is accessed.",
        )}
      </p>
      {error && (
        <p role="alert" className="error-message">
          {error}
        </p>
      )}
      <fieldset disabled={busy || readOnly}>
        <legend>{say("导入书目", "Import bibliography")}</legend>
        <label>
          {say("交换格式", "Exchange format")}
          <select
            aria-label={say("交换格式", "Exchange format")}
            value={format}
            onChange={(e) => {
              setFormat(e.target.value as BibliographyFormat);
            }}
          >
            <option value="bibtex">BibTeX</option>
            <option value="ris">RIS</option>
            <option value="csl-json">CSL JSON</option>
          </select>
        </label>
        <label>
          {say(
            "读取标准书目文件（最多 2 MiB）",
            "Read a standard bibliography file (up to 2 MiB)",
          )}
          <input
            type="file"
            accept=".bib,.ris,.json"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file)
                void perform(async () => {
                  if (file.size > 2097152) throw Error("file_too_large");
                  setText(await file.text());
                });
            }}
          />
        </label>
        <label>
          {say("原始条目", "Original entries")}
          <textarea
            aria-label={say("原始条目", "Original entries")}
            rows={5}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
            }}
          />
        </label>
        <label>
          {say(
            "合并到已采纳的书目版本（可选）",
            "Merge with an adopted bibliography revision (optional)",
          )}
          <select
            aria-label={say(
              "合并到已采纳的书目版本（可选）",
              "Merge with an adopted bibliography revision (optional)",
            )}
            value={previous}
            onChange={(e) => {
              setPrevious(e.target.value);
            }}
          >
            <option value="">
              {say("建立新书目候选", "Create a new bibliography candidate")}
            </option>
            {choices.map((c) => (
              <option key={c.revisionId} value={c.revisionId}>
                {c.title}
              </option>
            ))}
          </select>
        </label>
        <Button disabled={!text.trim()} onClick={() => void save()}>
          {say(
            "保存书目候选并检查冲突",
            "Save bibliography candidate and inspect conflicts",
          )}
        </Button>
      </fieldset>
      {result && (
        <>
          <p role="status">
            {say("本次导入", "Imported")}: {result.totalImported} ·{" "}
            {say("条目总量", "Total entries")}: {result.totalEntries} ·{" "}
            {say("当前预览", "Shown")}: {result.shown} ·{" "}
            {say(
              "完整原条目保存在材料候选",
              "Complete originals saved as a material candidate",
            )}
            : {result.name}
          </p>
          <ul>
            {result.entries.map((entry) => (
              <li key={entry.id}>
                {entry.citekey} · {entry.title ?? say("无题名", "Untitled")} ·{" "}
                {entry.doi ?? say("未提供 DOI", "No DOI provided")} ·{" "}
                {entry.version ?? say("未提供版本", "Version unspecified")}
              </li>
            ))}
          </ul>
          <p>
            {say("冲突与不同版本关系", "Conflicts and version relationships")}:{" "}
            {result.conflicts.length}
          </p>
          <ul>
            {result.conflicts.map((conflict, i) => (
              <li key={i}>
                {conflict.kind === "citekey_conflict"
                  ? say(
                      "同引用键不同条目",
                      "Same citation key, different entries",
                    )
                  : say(
                      "同 DOI 不同记录或版本",
                      "Same DOI, distinct records or versions",
                    )}
                : {conflict.key} · {conflict.entryIds.join(", ")}
              </li>
            ))}
          </ul>
          <p>
            {say(
              "同 key 不覆盖，同 DOI 不自动合并。完整库 JSON 保留所有原条目和关系；交换格式以支持的字段导出。",
              "Matching keys never overwrite entries; matching DOIs never merge automatically. The complete library JSON preserves originals and relationships; exchange formats export supported fields.",
            )}
          </p>
          <div className="kernel-actions">
            <Button
              disabled={busy || !desktop()}
              onClick={() =>
                void perform(() => exportCandidate(result.candidateId))
              }
            >
              {say(
                "导出完整书目与冲突",
                "Export complete bibliography and conflicts",
              )}
            </Button>
            {(["bibtex", "ris", "csl-json"] as const).map((target) => (
              <Button
                key={target}
                disabled={busy || readOnly || !desktop()}
                onClick={() =>
                  void perform(async () => {
                    const input = {
                      candidateId: result.candidateId,
                      format: target,
                    };
                    const raw = await researchRoomApi.kernel(
                      projectId,
                      "workflow_bibliography_export",
                      {
                        input: {
                          ...input,
                          requestId: requestId(JSON.stringify(input)),
                        },
                      },
                      decodeLocalJson,
                    );
                    const exported = raw as {
                      candidateId: string;
                      name: string;
                    };
                    if (typeof exported.candidateId !== "string")
                      throw Error("invalid_bibliography_projection");
                    await exportCandidate(exported.candidateId);
                    setExported(exported.name);
                  })
                }
              >
                {say("导出", "Export")}{" "}
                {target === "bibtex"
                  ? "BibTeX"
                  : target === "ris"
                    ? "RIS"
                    : "CSL JSON"}
              </Button>
            ))}
          </div>
          {exported && (
            <p role="status">
              {say("已准备导出", "Export prepared")}: {exported}
            </p>
          )}
        </>
      )}
      <fieldset disabled={busy || readOnly}>
        <legend>
          {say(
            "可选的 Crossref / Crossmark 元数据查询",
            "Optional Crossref / Crossmark metadata lookup",
          )}
        </legend>
        <label>
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => {
              setEnabled(e.target.checked);
              setPreview(undefined);
            }}
          />
          {say(
            "启用本次网络元数据能力（默认关闭）",
            "Enable network metadata lookup (off by default)",
          )}
        </label>
        {enabled && (
          <>
            <label>
              {say("查询能力", "Lookup capability")}
              <select
                aria-label={say("查询能力", "Lookup capability")}
                value={capability}
                onChange={(e) => {
                  const nextCapability = e.target.value as typeof capability;
                  setCapability(nextCapability);
                  if (nextCapability === "crossmark") setQueryKind("doi");
                  setPreview(undefined);
                }}
              >
                <option value="crossref">Crossref</option>
                <option value="crossmark">Crossmark</option>
              </select>
            </label>
            <label>
              {say("仅发送的查询字段", "Only field to send")}
              <select
                aria-label={say("仅发送的查询字段", "Only field to send")}
                value={queryKind}
                disabled={capability === "crossmark"}
                onChange={(e) => {
                  setQueryKind(e.target.value as typeof queryKind);
                  setPreview(undefined);
                }}
              >
                <option value="doi">DOI</option>
                <option value="title">{say("题名", "Title")}</option>
              </select>
            </label>
            <label>
              {queryKind === "doi" ? "DOI" : say("题名", "Title")}
              <input
                value={value}
                onChange={(e) => {
                  setValue(e.target.value);
                  setPreview(undefined);
                }}
              />
            </label>
            <p>
              {say(
                "仅向 api.crossref.org 发送上方 DOI 或题名，不发送论文正文。下一步需要可信确认；未检出不能证明没有更正。",
                "Only the DOI or title above goes to api.crossref.org; document text is excluded. Trusted confirmation is required next. No record does not prove no correction exists.",
              )}
            </p>
            <Button
              disabled={!value.trim()}
              onClick={() =>
                void perform(async () => {
                  const raw = await researchRoomApi.kernel(
                    projectId,
                    "workflow_metadata_preview",
                    { input: queryInput },
                    decodeLocalJson,
                  );
                  setPreview(raw as Record<string, unknown>);
                })
              }
            >
              {say("预览网络范围", "Preview network scope")}
            </Button>
            {preview && (
              <>
                <p>
                  {say("查询地址", "Query address")}:{" "}
                  {typeof preview.url === "string"
                    ? preview.url
                    : "https://api.crossref.org"}
                </p>
                <Button
                  onClick={() =>
                    void perform(async () => {
                      const input = { ...queryInput, enabled: true };
                      const raw = await researchRoomApi.kernel(
                        projectId,
                        "workflow_metadata_query",
                        {
                          input: {
                            ...input,
                            requestId: requestId(JSON.stringify(input)),
                          },
                        },
                        decodeLocalJson,
                      );
                      const response = raw as unknown as {
                        candidateId?: unknown;
                        result?: unknown;
                      };
                      if (
                        !response.result ||
                        typeof response.result !== "object" ||
                        Array.isArray(response.result) ||
                        typeof response.candidateId !== "string" ||
                        !("status" in response.result) ||
                        typeof response.result.status !== "string"
                      )
                        throw Error("invalid_bibliography_projection");
                      setMetadata({
                        candidateId: response.candidateId,
                        result: response.result,
                      });
                    })
                  }
                >
                  {say("可信确认后查询", "Confirm and query")}
                </Button>
              </>
            )}
          </>
        )}
      </fieldset>
      {metadata && (
        <>
          <p role="status">{metadataLabel(metadata.result.status)}</p>
          <Button
            disabled={busy || readOnly || !enabled}
            onClick={() => {
              requests.current.delete(
                JSON.stringify({ ...queryInput, enabled: true }),
              );
              setMetadata(undefined);
            }}
          >
            {say(
              "准备一次新的查询（需重新可信确认）",
              "Prepare a new query (requires a new trusted confirmation)",
            )}
          </Button>
          <details>
            <summary>
              {say(
                "查看查询记录、线索与未处理范围",
                "Inspect lookup record, clues and unprocessed range",
              )}
            </summary>
            <pre className="kernel-json">
              {JSON.stringify(metadata.result, null, 2)}
            </pre>
          </details>
          <Button
            disabled={busy || !desktop()}
            onClick={() =>
              void perform(() => exportCandidate(metadata.candidateId))
            }
          >
            {say("导出本次元数据记录", "Export this metadata record")}
          </Button>
        </>
      )}
      <SavedMetadataSelection projectId={projectId} en={en} readOnly={readOnly || busy} {...(metadata ? { refreshKey: metadata.candidateId } : {})} bibliographies={choices} />
    </details>
  );
}
