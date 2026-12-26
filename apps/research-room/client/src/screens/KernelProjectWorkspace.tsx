import { KernelMaterialsPanel } from "../components/product/KernelMaterialsPanel.js";
import { AgentTaskPanel } from "../components/product/AgentTaskPanel.js";
import { OpinionDeliveryNavigation } from "../components/product/opinion-delivery-navigation.js";
import type { RevisionDeliveryEntryPointDto, RevisionDeliveryNavigationDto } from "../api/revision-delivery-dto.js";
import { ActiveTaskBackup } from "../components/product/ActiveTaskBackup.js";
import { KernelNewReview } from "../components/product/KernelNewReview.js";
import { KernelResultDetail } from "../components/product/KernelResultDetail.js";
import { KernelStartCenter } from "./KernelStartCenter.js";
import { useEffect, useRef, useState } from "react";
import { researchRoomApi } from "../api/client.js";
import { decodeLocalJson, type KernelReviewDto } from "../api/kernel-dto.js";
import {
  decodeWorkspace,
  type WorkspaceDto,
  type WorkspaceEntryDto,
} from "../api/workspace-dto.js";
import { parseKernelRoute } from "../routing/kernel-route.js";
import { ProjectBriefPanel } from "../components/product/ProjectBriefPanel.js";
import { KernelReviewPanel } from "../components/product/KernelReviewPanel.js";
import { KernelMemoryPanel } from "../components/product/KernelMemoryPanel.js";
import { KernelConnectionsPanel } from "../components/product/KernelConnectionsPanel.js";
import { KernelHistoryPanel } from "../components/product/KernelHistoryPanel.js";
import { Button } from "../components/primitives/Button.js";
import { Modal } from "../components/primitives/Modal.js";
import { kernelLabel } from "../components/product/kernel-copy.js";
import { desktop } from "../api/desktop.js";
import { DesktopAbout } from "../components/product/DesktopAbout.js";
import { ResearchDesignPanel } from "../components/product/ResearchDesignPanel.js";
import { ReproductionPanel } from "../components/product/ReproductionPanel.js";
import { ManuscriptPanel } from "../components/product/ManuscriptPanel.js";
import { correctionWorkspaceHref, ObservationCorrectionWorkspace } from "../components/product/ObservationCorrectionWorkspace.js";
import type { ManuscriptRevisionEntry } from "../components/product/ManuscriptRevisionWorkspace.js";
import {
  decodeResearchDesignView,
  type ResearchDesignDraftInputDto,
  type ResearchDesignStepPrefillDto,
} from "../api/research-design-dto.js";
import type { ManuscriptDraftInputDto } from "../api/manuscript-dto.js";
import type { OpinionManuscriptBindingDto } from "../api/opinions-dto.js";
import type { OpinionReviewRoute } from "../components/product/opinion-review-origin.js";
import "../styles/kernel-workspace.css";

interface LeaveRequest {
  save?: () => Promise<void>;
  discard?: () => void;
  proceed: () => void;
}
function historyIndex(fallback: number) {
  const state: unknown = window.history.state;
  if (
    state &&
    typeof state === "object" &&
    "sestinaPosition" in state &&
    typeof state.sestinaPosition === "number" &&
    Number.isSafeInteger(state.sestinaPosition)
  )
    return state.sestinaPosition;
  return fallback;
}
export function KernelProjectWorkspace({
  preferencesUnreadable,
  language,
  onBack,
  onSettings,
}: {
  preferencesUnreadable?: boolean;
  language: string;
  onBack: () => void;
  onSettings: (section: string) => void;
}) {
  const en = language === "en";
  const [readOnly, setReadOnly] = useState(false);
  const [projectTitle, setProjectTitle] = useState<string>();
  const [workspaceFailed, setWorkspaceFailed] = useState(false);
  const [rebuilt, setRebuilt] = useState(false);
  const [projectId, setProjectId] = useState<string>(),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const [location, setLocation] = useState(
    () => window.location.pathname + window.location.search,
  );
  const [data, setData] = useState<WorkspaceDto>(),
    [query, setQuery] = useState(""),
    [kind, setKind] = useState(""),
    [status, setStatus] = useState(""),
    [source, setSource] = useState("");
  const [from, setFrom] = useState(""),
    [to, setTo] = useState(""),
    [minRevision, setMinRevision] = useState(""),
    [maxRevision, setMaxRevision] = useState("");
  const [briefDraft, setBriefDraft] = useState<KernelReviewDto>(),
    [leave, setLeave] = useState<LeaveRequest>();
  const [designDraftInput, setDesignDraftInput] = useState<ResearchDesignDraftInputDto>(),
    [designBase, setDesignBase] = useState<{ candidateId: string; draftId: string }>(),
    [designStepPrefill, setDesignStepPrefill] = useState<ResearchDesignStepPrefillDto>(),
    [pendingDesignAdoption, setPendingDesignAdoption] = useState<{ candidateId: string; draftId: string; reviewId: string }>();
  const [manuscriptDraftInput, setManuscriptDraftInput] = useState<ManuscriptDraftInputDto>(),
    [pendingManuscriptAdoption, setPendingManuscriptAdoption] = useState<{ manuscriptId: string; draftId: string; reviewId: string }>();
  const [opinionManuscript, setOpinionManuscript] = useState<OpinionManuscriptBindingDto>(),
    [initialOpinionCandidateId, setInitialOpinionCandidateId] = useState<string>();
  const [opinionJourney, setOpinionJourney] = useState<OpinionReviewRoute & { taskPosition: number }>();
  const [deliveryRoute, setDeliveryRoute] = useState<{
    projectId: string; entry: RevisionDeliveryEntryPointDto; target?: RevisionDeliveryNavigationDto;
    taskPosition?: number; manuscriptPosition: number;
  }>();
  const [revisionRoute, setRevisionRoute] = useState<{
    projectId: string; entry: ManuscriptRevisionEntry; target?: RevisionDeliveryNavigationDto;
    taskPosition?: number; manuscriptPosition?: number; reviewId?: string;
  }>();
  const [correctionReturn, setCorrectionReturn] = useState<{ projectId: string; href: string; route: "review" | "run" | "task" | "manuscript"; id?: string }>();
  const [cursor, setCursor] = useState<string>(),
    [refresh, setRefresh] = useState(0);
  const designBasesByRun = useRef(new Map<string, { candidateId: string; draftId: string }>());
  const sequence = useRef(0),
    historyPosition = useRef<number>(historyIndex(0)),
    restoringHistory = useRef(false),
    active = useRef(true),
    running = useRef(false),
    focusReturn = useRef<HTMLElement | null>(null);
  const url = new URL(location, window.location.origin),
    route = parseKernelRoute(url.pathname, url.search);
  const primary = ["review", "new", "today"].includes(route.page)
    ? "today"
    : route.page === "search"
      ? "search"
      : route.page === "settings"
        ? "settings"
        : "project";
  const projectSection = ["project", "brief", "history", "materials", "design", "tasks", "manuscript", "reproduction", "correction"].includes(route.page);
  function clearTaskPrefill() {
    setDesignDraftInput(undefined);
    setDesignBase(undefined);
    setDesignStepPrefill(undefined);
    setManuscriptDraftInput(undefined);
    setOpinionManuscript(undefined);
    setInitialOpinionCandidateId(undefined);
  }
  function openTaskForm(fill: () => void) {
    guard(() => {
      clearTaskPrefill();
      fill();
      changeLocation("/project/tasks");
    });
  }
  const delivery = deliveryRoute?.projectId === projectId ? deliveryRoute : undefined;
  const taskDelivery = delivery?.taskPosition === historyPosition.current && !route.id ? delivery : undefined;
  const revision = revisionRoute?.projectId === projectId ? revisionRoute : undefined;
  const taskRevision = revision?.taskPosition === historyPosition.current && !route.id ? revision : undefined;
  function showDelivery(entry: RevisionDeliveryEntryPointDto, target?: RevisionDeliveryNavigationDto) {
    if (!projectId) return;
    guard(() => {
      changeLocation("/project/manuscript");
      setRevisionRoute(undefined);
      setDeliveryRoute({ projectId, entry, target, manuscriptPosition: historyPosition.current });
    });
  }
  function showDeliveryIssue(target: RevisionDeliveryNavigationDto, entry: RevisionDeliveryEntryPointDto) {
    if (!projectId) return;
    guard(() => {
      clearTaskPrefill();
      const manuscriptPosition = historyPosition.current;
      changeLocation("/project/tasks");
      setRevisionRoute(undefined);
      setDeliveryRoute({ projectId, entry, target, manuscriptPosition, taskPosition: historyPosition.current });
    });
  }
  function showManuscriptRevision(entry: ManuscriptRevisionEntry, target?: RevisionDeliveryNavigationDto) {
    if (!projectId) return;
    guard(() => {
      changeLocation("/project/manuscript"); setDeliveryRoute(undefined);
      setRevisionRoute({ projectId, entry, target, manuscriptPosition: historyPosition.current });
    });
  }
  function showManuscriptRevisionReply(target: RevisionDeliveryNavigationDto, entry: ManuscriptRevisionEntry) {
    if (!projectId) return;
    guard(() => {
      clearTaskPrefill();
      const manuscriptPosition = historyPosition.current;
      changeLocation("/project/tasks"); setDeliveryRoute(undefined);
      setRevisionRoute({ projectId, entry, target, manuscriptPosition, taskPosition: historyPosition.current });
    });
  }
  function resumeManuscriptReview(manuscriptId: string, draftId: string, reviewId: string, entry: ManuscriptRevisionEntry) {
    if (!projectId) return;
    guard(() => {
      setPendingManuscriptAdoption({ manuscriptId, draftId, reviewId });
      setRevisionRoute({ projectId, entry, reviewId, manuscriptPosition: historyPosition.current });
      changeLocation(`/project/reviews/${encodeURIComponent(reviewId)}`);
    });
  }
  function closeProject() {
    guard(() => void run(async () => {
      await researchRoomApi.kernelClose();
      setProjectId(undefined);
      setProjectTitle(undefined);
      setBriefDraft(undefined);
      clearTaskPrefill();
      designBasesByRun.current.clear();
      setPendingDesignAdoption(undefined);
      setPendingManuscriptAdoption(undefined);
      setOpinionJourney(undefined);
      setDeliveryRoute(undefined);
      setRevisionRoute(undefined);
      setCorrectionReturn(undefined);
      setData(undefined);
      changeLocation("/project/today", true);
    }));
  }
  function changeLocation(href: string, replace = false) {
    const target = new URL(href, window.location.origin);
    if (
      target.origin !== window.location.origin ||
      !target.pathname.startsWith("/project/")
    )
      return;
    if (route.page === "tasks" && target.pathname !== "/project/tasks") clearTaskPrefill();
    if (window.location.pathname + window.location.search === target.pathname + target.search && !replace) return;
    if (replace)
      window.history.replaceState(
        { sestinaPosition: historyPosition.current },
        "",
        href,
      );
    else
      window.history.pushState(
        { sestinaPosition: ++historyPosition.current },
        "",
        href,
      );
    setKind("");
    setStatus("");
    setSource("");
    setFrom("");
    setTo("");
    setMinRevision("");
    setMaxRevision("");
    setQuery("");
    setCursor(undefined);
    setRebuilt(false);
    setLocation(target.pathname + target.search);
    setError("");
    requestAnimationFrame(() =>
      document.querySelector<HTMLElement>(".kernel-content h1")?.focus(),
    );
  }
  function guard(proceed: () => void) {
    const detail: LeaveRequest = { proceed };
    const event = new CustomEvent("sestina-before-navigate", {
      cancelable: true,
      detail,
    });
    window.dispatchEvent(event);
    if (event.defaultPrevented) {
      focusReturn.current = document.activeElement as HTMLElement;
      setLeave(detail);
    } else proceed();
  }
  const navigate = (href: string) => {
    if (href === window.location.pathname + window.location.search) return;
    guard(() => {
      changeLocation(href);
    });
  };
  useEffect(() => {
    const bridge = desktop();
    return bridge?.onCloseRequested(() => {
      guard(() => {
        void bridge.methods.closeWindow().then((reply) => {
          if (!reply.ok)
            setError(
              en
                ? "A backup or update is still running. Wait for it to finish, or cancel the download from Updates before closing."
                : "备份或更新仍在进行。请等待完成，或在更新页面取消下载后再关闭。",
            );
        });
      });
    });
  }, []);
  useEffect(
    () =>
      desktop()?.onSessionClosed(() => {
        setError(
          en
            ? "The project session closed when the computer suspended. Saved work is kept. Copy any unsaved text before closing and reopening the project."
            : "电脑挂起时项目会话已关闭，已保存的工作仍在。请先复制尚未保存的文字，再关闭并重新打开项目。",
        );
      }),
    [en],
  );
  function openReview(r: KernelReviewDto) {
    changeLocation(`/project/reviews/${encodeURIComponent(r.id)}`);
    setRefresh((x) => x + 1);
  }
  function correctionReturnPoint(target: "review" | "run" | "task" | "manuscript", id?: string, resumeAnalysis = false) {
    if (!projectId) return;
    const href = new URL(location, window.location.origin);
    if (resumeAnalysis) href.searchParams.set("step", "analysis");
    setCorrectionReturn({ projectId, href: href.pathname + href.search, route: target, ...(id ? { id } : {}) });
  }
  function openCorrectionReview(reviewId: string, draft?: { manuscriptId: string; draftId: string }) {
    guard(() => {
      correctionReturnPoint("review", reviewId);
      if (draft) setPendingManuscriptAdoption({ ...draft, reviewId });
      changeLocation(`/project/reviews/${encodeURIComponent(reviewId)}`);
    });
  }
  const returnToCorrection = correctionReturn?.projectId === projectId && (
    correctionReturn?.route === "review" && route.page === "review" && route.id === correctionReturn.id ||
    correctionReturn?.route === "run" && route.page === "tasks" && route.id === correctionReturn.id ||
    correctionReturn?.route === "task" && route.page === "tasks" && !route.id ||
    correctionReturn?.route === "manuscript" && route.page === "manuscript"
  ) ? correctionReturn.href : undefined;
  function openOpinionReview(source: OpinionReviewRoute) {
    if (source.projectId !== projectId || window.location.pathname !== "/project/tasks") return;
    setOpinionJourney({ ...source, taskPosition: historyPosition.current });
    changeLocation(`/project/reviews/${encodeURIComponent(source.origin.reviewId)}`);
  }
  const reviewSource = opinionJourney?.projectId === projectId && route.page === "review" &&
    route.id === opinionJourney?.origin.reviewId ? opinionJourney : undefined;
  function returnToOpinion(revisionId?: string) {
    if (!reviewSource || window.location.pathname !== url.pathname) return;
    guard(() => {
      clearTaskPrefill();
      changeLocation("/project/tasks");
      setOpinionJourney({ ...reviewSource, taskPosition: historyPosition.current,
        origin: { ...reviewSource.origin, revisionId } });
    });
  }
  async function recordDesignAdoption(value: { reviewId: string; receiptId: string }) {
    const pending = pendingDesignAdoption;
    if (pending?.reviewId !== value.reviewId || !projectId) return;
    await researchRoomApi.kernel(
      projectId,
      "workflow_research_design_record_adoption",
      { input: { ...pending, receiptId: value.receiptId } },
      decodeResearchDesignView,
    );
    setPendingDesignAdoption(undefined);
    setRefresh((x) => x + 1);
  }
  async function recordManuscriptAdoption(value: { reviewId: string; receiptId: string }) {
    const pending = pendingManuscriptAdoption;
    if (pending?.reviewId !== value.reviewId || !projectId) return;
    await researchRoomApi.kernel(
      projectId,
      "manuscript_record_adoption",
      { input: { manuscriptId: pending.manuscriptId, draftId: pending.draftId, receiptId: value.receiptId } },
      decodeLocalJson,
    );
    setPendingManuscriptAdoption(undefined);
    setRefresh((x) => x + 1);
  }
  async function run(fn: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch {
      if (active.current)
        setError(
          en
            ? "Could not complete this action. Your saved work is kept. Recheck the project and try again."
            : "未能完成操作，已保存的工作仍在。请核对项目后再试。",
        );
    } finally {
      running.current = false;
      if (active.current) setBusy(false);
    }
  }
  useEffect(() => {
    active.current = true;
    void researchRoomApi
      .kernelSession()
      .then((value) => {
        if (active.current) {
          const id = (value as { projectId: string | null }).projectId;
          if (id) {
            setProjectId(id);
            setProjectTitle(value.projectTitle);
            setReadOnly(value.readOnly === true);
          }
        }
      })
      .catch(() => {
        if (active.current)
          setError(
            en
              ? "The local session is unavailable. Open the project again."
              : "本地会话不可用，请重新打开项目。",
          );
      });
    return () => {
      active.current = false;
      sequence.current++;
    };
  }, []);
  useEffect(() => {
    if (route.redirect) changeLocation(route.redirect, true);
  }, [location]);
  useEffect(() => {
    window.history.replaceState(
      { sestinaPosition: historyPosition.current },
      "",
      window.location.href,
    );
    const pop = () => {
      if (restoringHistory.current) {
        restoringHistory.current = false;
        return;
      }
      const target = window.location.pathname + window.location.search;
      const position = historyIndex(historyPosition.current - 1);
      const detail: LeaveRequest = {
        proceed: () => {
          window.history.go(position - historyPosition.current);
        },
      };
      const event = new CustomEvent("sestina-before-navigate", {
        cancelable: true,
        detail,
      });
      window.dispatchEvent(event);
      if (event.defaultPrevented) {
        restoringHistory.current = true;
        window.history.go(historyPosition.current - position);
        focusReturn.current = document.activeElement as HTMLElement;
        setLeave(detail);
        return;
      }
      historyPosition.current = position;
      if (route.page === "tasks" && window.location.pathname !== "/project/tasks") clearTaskPrefill();
      setCursor(undefined);
      setLocation(target);
    };
    window.addEventListener("popstate", pop);
    return () => {
      window.removeEventListener("popstate", pop);
    };
  }, [location]);
  useEffect(() => {
    if (!projectId) return;
    const revision = ++sequence.current;
    setData(undefined);
    setError("");
    setWorkspaceFailed(false);
    const view =
      route.page === "project" && !url.searchParams.has("context")
        ? route.id
          ? "object"
          : "project"
        : route.page === "history"
          ? route.kind === "receipt"
            ? "receipt"
            : route.kind && route.id ? undefined : "history"
          : route.page === "search"
            ? "search"
            : route.page === "today" || (route.page === "settings" && route.section === "advanced")
              ? "today"
              : undefined;
    if (!view) return;
    const controller = new AbortController();
    void researchRoomApi
      .kernel(
        projectId,
        "workspace",
        {
          query: {
            view,
            limit: 30,
            ...(route.id && ["object", "receipt"].includes(view)
              ? { id: route.id }
              : {}),
            ...(query && route.page === "search" ? { query } : {}),
            ...((kind || route.kind) && ["project", "search"].includes(view)
              ? { kind: kind || route.kind }
              : {}),
            ...(route.page === "history" && route.section
              ? { kind: route.section }
              : {}),
            ...(status && route.page === "search" ? { status } : {}),
            ...(source && route.page === "search" ? { source } : {}),
            ...(route.page === "search"
              ? {
                  ...(from ? { from: new Date(from).toISOString() } : {}),
                  ...(to
                    ? { to: new Date(`${to}T23:59:59.999`).toISOString() }
                    : {}),
                  ...(minRevision ? { minRevision: Number(minRevision) } : {}),
                  ...(maxRevision ? { maxRevision: Number(maxRevision) } : {}),
                }
              : {}),
            ...(cursor ? { cursor } : {}),
          },
        },
        decodeWorkspace,
        controller.signal,
      )
      .then((value) => {
        if (
          active.current &&
          revision === sequence.current &&
          value.projectId === projectId
        )
          setData(value);
      })
      .catch(() => {
        if (
          active.current &&
          revision === sequence.current &&
          !controller.signal.aborted
        ) {
          setWorkspaceFailed(true);
          setError(
            en
              ? "Could not read this view."
              : "暂时无法读取此视图。",
          );
        }
      });
    return () => {
      controller.abort();
    };
  }, [
    projectId,
    location,
    query,
    kind,
    status,
    source,
    from,
    to,
    minRevision,
    maxRevision,
    cursor,
    refresh,
  ]);
  useEffect(() => {
    if (!data?.validUntil) return;
    const timer = setTimeout(
      () => {
        setData(undefined);
        setCursor(undefined);
        setRefresh((x) => x + 1);
      },
      Math.min(
        2147483647,
        Math.max(1, Date.parse(data.validUntil) - Date.now()),
      ),
    );
    return () => {
      clearTimeout(timer);
    };
  }, [data?.validUntil]);
  useEffect(() => {
    const invalidate = () => {
      setData(undefined);
      setCursor(undefined);
      setRefresh((x) => x + 1);
    };
    const channel = new BroadcastChannel("sestina-kernel-context");
    channel.onmessage = invalidate;
    window.addEventListener("sestina-kernel-context", invalidate);
    return () => {
      channel.close();
      window.removeEventListener("sestina-kernel-context", invalidate);
    };
  }, []);
  const label = (key: string) => kernelLabel(key, en);
  function reread() {
    setCursor(undefined);
    setRefresh(value => value + 1);
  }
  async function rebuild() {
    if (!projectId || readOnly) return;
    setRebuilt(false);
    const report = await researchRoomApi.kernel(projectId, "rebuild_views", {}, decodeLocalJson);
    if (!Array.isArray(report) || report.some(item =>
      !item || typeof item !== "object" || Array.isArray(item) || item.ok !== true
    )) throw new Error("rebuild_incomplete");
    setRebuilt(true);
    reread();
  }
  const rows = (items: WorkspaceEntryDto[], section: "list" | "attention" | "recent" = "list") => (
    <ul className="kernel-review-list task-list">
      {items.map(item => {
        const recentReceipt = section === "recent" && item.kind === "receipt";
        const title = recentReceipt && item.summary ? item.summary : label(item.title);
        return <li key={`${item.kind}:${item.id}`}>
          <div>
            {!recentReceipt && <span className="task-kind">{label(item.kind)} · {label(item.status)}</span>}
            <a className="workspace-entry-link" href={item.href}>{title}</a>
            {recentReceipt ? <small>
              {item.summary && label(item.title)} {item.at && <time dateTime={item.at}>
                {new Date(item.at).toLocaleDateString(en ? "en" : "zh-CN")}
              </time>}
            </small> : item.summary && item.summary !== item.title && <p>{item.summary}</p>}
            {section === "attention" && item.reason && <small>{label(item.reason)}</small>}
            {route.page === "search" && item.matchReason && <small>{en ? "Matched" : "匹配"} · {label(item.matchReason)}</small>}
          </div>
        </li>;
      })}
    </ul>
  );
  return (
    <main id="main-content" className="kernel-workspace">
      {!projectId ? (
        <KernelStartCenter
          preferencesUnreadable={preferencesUnreadable}
          en={en}
          onBack={() => {
            guard(onBack);
          }}
          onOpened={(id, _path, readonly = false, title) => {
            setProjectId(id);
            setProjectTitle(title);
            setReadOnly(readonly);
          }}
        />
      ) : (
        <>
          <aside className="kernel-navigation">
            <Button variant="quiet" className="project-switch" onClick={closeProject}
              aria-label={[en ? "Switch project" : "切换项目", projectTitle].filter(Boolean).join(" · ")} disabled={busy}>
              <span className="project-switch-title" title={projectTitle}>{projectTitle ?? (en ? "Switch project" : "切换项目")}</span>
              <span aria-hidden="true">⌄</span>
            </Button>
            {readOnly && <span className="project-access">{en ? "Read-only" : "只读浏览"}</span>}
            <nav aria-label={en ? "Primary navigation" : "一级导航"}>
              {[
                ["today", "/project/today", "Today / Review", "今日 / 审议"],
                ["project", "/project/state", "Project", "项目"],
                ["search", "/project/search", "Search", "搜索"],
                ["settings", "/project/settings", "Settings", "设置"],
              ].map(([key, href, english, zh]) => (
                <a
                  className="room-link"
                  key={key}
                  href={href}
                  aria-current={primary === key ? "page" : undefined}
                  onClick={(e) => {
                    if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
                    e.preventDefault();
                    navigate(href ?? "/project/today");
                  }}
                >
                  {en ? english : zh}
                </a>
              ))}
            </nav>
          </aside>
          <div
            className="kernel-content"
            onClick={(event) => {
              if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
              const anchor = (event.target as HTMLElement).closest("a[href]");
              if (
                anchor instanceof HTMLAnchorElement &&
                anchor.origin === window.location.origin &&
                anchor.pathname === window.location.pathname &&
                anchor.search === window.location.search &&
                anchor.hash
              ) {
                const targetId = anchor.hash.slice(1);
                let targetElement: HTMLElement | null = document.getElementById(targetId);
                if (!targetElement) {
                  try {
                    targetElement = document.getElementById(decodeURIComponent(targetId));
                  } catch {
                    targetElement = null;
                  }
                }
                if (targetElement) {
                  event.preventDefault();
                  let details = targetElement.closest("details");
                  while (details) {
                    details.open = true;
                    details = details.parentElement?.closest("details") ?? null;
                  }
                  window.history.pushState(
                    { sestinaPosition: ++historyPosition.current },
                    "",
                    anchor.pathname + anchor.search + anchor.hash,
                  );
                  requestAnimationFrame(() => { targetElement.scrollIntoView({ block: "center" }); });
                  return;
                }
                return;
              }
              if (
                anchor instanceof HTMLAnchorElement &&
                anchor.origin === window.location.origin &&
                anchor.pathname.startsWith("/project/")
              ) {
                event.preventDefault();
                navigate(anchor.pathname + anchor.search);
              }
            }}
          >
            {projectSection && (
              <nav className="project-sections" aria-label={en ? "Project sections" : "项目分区"}>
                {([
                  ["materials", "Materials and sources", "材料与来源"],
                  ["design", "Topic & research design", "选题与研究设计"],
                  ["tasks", "Research tasks", "研究任务"],
                  ["manuscript", "Research manuscript", "研究稿件"],
                  ["reproduction", "Paper result reproduction", "论文结果复现"],
                  ["research-correction", "Research correction", "研究更正"],
                ] as const).map(([page, english, zh]) => (
                  <a key={page} href={`/project/${page}`} aria-current={route.page === (page === "research-correction" ? "correction" : page) ? "page" : undefined}>
                    {en ? english : zh}
                  </a>
                ))}
              </nav>
            )}
            {returnToCorrection && <Button type="button" variant="quiet" onClick={() => { navigate(returnToCorrection); }}>{en ? "Back to research correction" : "返回本次研究更正"}</Button>}
            {route.page === "correction" ? <ObservationCorrectionWorkspace key={projectId} projectId={projectId} en={en} readOnly={readOnly} search={url.search} navigate={navigate}
              onReview={(review, draft) => { openCorrectionReview(review.id, draft); }} onReviewId={openCorrectionReview}
              onRun={(id, resumeAnalysis) => { guard(() => { correctionReturnPoint("run", id, resumeAnalysis); changeLocation(`/project/tasks?run=${encodeURIComponent(id)}`); }); }}
              onManuscript={draft => { correctionReturnPoint("manuscript"); showManuscriptRevision({ manuscriptId: draft.manuscriptId, revisionDraftId: draft.draftId, focus: "history" }); }}
              onOpinion={(target, entry) => { correctionReturnPoint("task"); showDeliveryIssue(target, entry); }}
              onDelivery={entry => { correctionReturnPoint("manuscript"); showDelivery(entry); }}
            /> : route.page === "reproduction" ? <ReproductionPanel key={projectId} projectId={projectId} en={en} readOnly={readOnly} onReview={openReview} onNavigate={navigate} /> : route.page === "manuscript" ? <ManuscriptPanel
              key={projectId}
              projectId={projectId}
              en={en}
              readOnly={readOnly}
              onReview={openReview}
              onPendingAdoption={(pending) => { setPendingManuscriptAdoption(pending); }}
              revisionDeliveryEntry={delivery?.manuscriptPosition === historyPosition.current ? delivery.entry : undefined}
              onRevisionDeliveryNavigate={showDeliveryIssue}
              onRevisionDeliveryReturn={delivery?.target ? entry => { if (delivery.target) showDeliveryIssue(delivery.target, entry); } : undefined}
              manuscriptRevisionEntry={revision?.manuscriptPosition === historyPosition.current ? revision.entry : undefined}
              onManuscriptRevisionReply={showManuscriptRevisionReply}
              onResumeManuscriptReview={resumeManuscriptReview}
              onProcessOpinions={manuscript => { openTaskForm(() => { setOpinionManuscript(manuscript); }); }}
              onOpenOpinionRound={id => { openTaskForm(() => { setInitialOpinionCandidateId(id); }); }}
              onLaunchWriting={input => { openTaskForm(() => { setManuscriptDraftInput(input); }); }}
              onNavigate={navigate}
            /> : route.page === "design" ? <ResearchDesignPanel
              key={projectId}
              projectId={projectId}
              en={en}
              readOnly={readOnly}
              onReview={openReview}
              onPendingAdoption={(candidateId, draftId, reviewId) => {
                setPendingDesignAdoption({ candidateId, draftId, reviewId });
              }}
              onLaunchGeneration={(input, base) => {
                openTaskForm(() => {
                  setDesignDraftInput(input);
                  setDesignBase(base);
                });
              }}
              onLaunchStep={input => { openTaskForm(() => { setDesignStepPrefill(input); }); }}
              onNavigate={navigate}
            /> : route.page === "tasks" ? <OpinionDeliveryNavigation.Provider value={{ target: taskRevision?.target ?? taskDelivery?.target, prepare: showDelivery, revise: showManuscriptRevision }}>
              {taskRevision && <Button type="button" variant="quiet" onClick={() => { showManuscriptRevision(taskRevision.entry, taskRevision.target); }}>
                {en ? "Back to manuscript revisions" : "返回本次稿件修订"}
              </Button>}
              {taskDelivery && <button type="button" className="button button-quiet" onClick={() => { showDelivery(taskDelivery.entry, taskDelivery.target); }}>
                {en ? "Back to revision delivery" : "返回本次返修交付"}
              </button>}
              <AgentTaskPanel
              key={projectId}
              projectId={projectId}
              en={en}
              readOnly={readOnly}
              onReview={openReview}
              onOpinionReview={openOpinionReview}
              returnToOpinion={!route.id && opinionJourney?.projectId === projectId &&
                opinionJourney.taskPosition === historyPosition.current ? opinionJourney : undefined}
              initialRunId={route.id}
              onSelectRun={id => { changeLocation(id ? `/project/tasks?run=${encodeURIComponent(id)}` : "/project/tasks"); }}
              onReturnDesign={() => { navigate("/project/design"); }}
              guardNavigation={guard}
              onDiscardPrefill={clearTaskPrefill}
              onDesignRunCreated={id => {
                if (designBase) designBasesByRun.current.set(id, designBase);
                setDesignDraftInput(undefined);
                setDesignBase(undefined);
              }}
              designDraftInput={designDraftInput}
              designBase={route.id ? designBasesByRun.current.get(route.id) : undefined}
              designStepPrefill={designStepPrefill}
              manuscriptDraftInput={manuscriptDraftInput}
              opinionManuscript={opinionManuscript}
              initialOpinionCandidateId={initialOpinionCandidateId}
              onOpinionRoundOpened={() => { setOpinionManuscript(undefined); setInitialOpinionCandidateId(undefined); }}
              onManuscriptRunCreated={() => { setManuscriptDraftInput(undefined); }}
              onManuscriptCandidateSaved={() => { setManuscriptDraftInput(undefined); navigate("/project/manuscript"); }}
              onDesignCandidateSaved={() => {
                setDesignDraftInput(undefined);
                setDesignBase(undefined);
                navigate("/project/design");
              }}
              onDesignStepRun={(run) => {
                setDesignStepPrefill(undefined);
                changeLocation(`/project/tasks?run=${encodeURIComponent(run.id)}`, true);
              }}
            /></OpinionDeliveryNavigation.Provider> : route.page === "materials" ? (
              <KernelMaterialsPanel
                key={projectId}
                projectId={projectId}
                search={url.search}
                guardNavigation={guard}
                en={en}
                readOnly={readOnly}
                onReview={openReview}
                onCorrectObservation={version => { navigate(correctionWorkspaceHref(version)); }}
              />
            ) : route.page === "project" && url.searchParams.has("context") ? (
              <KernelMemoryPanel projectId={projectId} en={en} readOnly={readOnly} />
            ) : readOnly && route.page === "new" ? (
              <section>
                <h1>{en ? "Read-only project" : "只读项目"}</h1>
                <p>
                  {en
                    ? "Browse current objects and history. Reopen with write access to edit saved drafts or continue a request."
                    : "可以浏览当前对象和历史。请以可写方式重新打开后编辑草稿或继续请求。"}
                </p>
                <Button
                  onClick={() => {
                    navigate("/project/state");
                  }}
                >
                  {en ? "Browse research objects" : "浏览研究对象"}
                </Button>
                <Button
                  onClick={() => {
                    navigate("/project/history");
                  }}
                >
                  {en ? "Browse history" : "浏览历史"}
                </Button>
              </section>
            ) : route.page === "review" && route.id ? (<>
                {revision?.reviewId === route.id && <Button type="button" variant="quiet" onClick={() => { showManuscriptRevision({ ...revision.entry, focus: "history" }); }}>
                  {en ? "Back to manuscript revisions" : "返回稿件修订"}
                </Button>}
                <fieldset className="review-access">
                  <legend className="sr-only">{en ? "Review access" : "审议访问"}</legend>
                  <KernelReviewPanel
                    key={`${projectId}:${route.id}`}
                    projectId={projectId}
                    reviewId={route.id}
                    opinionSource={reviewSource}
                    onReturnToOpinion={returnToOpinion}
                    readOnly={readOnly}
                    language={language}
                    onReview={openReview}
                    onChanged={() => {
                      setRefresh((x) => x + 1);
                    }}
                    onEditBrief={(review) => {
                      setBriefDraft(review);
                      changeLocation("/project/state/brief/edit");
                    }}
                    onCommittedReceipt={(value) => {
                      void Promise.all([recordDesignAdoption(value), recordManuscriptAdoption(value)]).catch(() => {
                        setError(en
                          ? "The committed receipt could not be linked to its selected research object. Reopen the object to recover the verified link."
                          : "已提交的回执暂未关联到对应研究对象。重新打开对象后可恢复核验关联。",
                        );
                      });
                    }}
                  />
                </fieldset>
                </>
            ) : route.page === "brief" ||
              (route.page === "project" &&
                data?.detail &&
                typeof data.detail === "object" &&
                !Array.isArray(data.detail) &&
                data.detail.kind === "brief") ? (
              <ProjectBriefPanel
                readOnly={readOnly}
                key={`${briefDraft?.id ?? route.section}:${route.id ?? ""}`}
                projectId={projectId}
                language={language}
                onReview={openReview}
                candidate={route.page === "brief" ? briefDraft : undefined}
                initialEditing={route.section === "edit"}
                historyVersionId={
                  route.section === "history" ? route.id : undefined
                }
              />
            ) : route.page === "new" ? (
              <KernelNewReview
                projectId={projectId}
                en={en}
                onReview={openReview}
              />
            ) : route.page === "settings" ? (
              <section>
                <h1 tabIndex={-1}>{en ? "Settings" : "设置"}</h1>
                <nav
                  className="settings-sections"
                  aria-label={en ? "Settings sections" : "设置分区"}
                >
                  {[
                    ["provider", "评估服务", "Provider"],
                    ["privacy", "隐私与网络", "Privacy & network"],
                    [
                      "appearance",
                      "外观与可访问性",
                      "Appearance & accessibility",
                    ],
                    ["recovery", "恢复与数据", "Recovery & data"],
                    ["integrations", "集成", "Integrations"],
                    ["about", "关于", "About"],
                    ["advanced", "技术诊断", "Diagnostics"],
                  ].map(([key, zh, english]) => (
                    <Button
                      key={key}
                      aria-pressed={route.section === key}
                      onClick={() => {
                        navigate(`/project/settings/${key}`);
                      }}
                    >
                      {en ? english : zh}
                    </Button>
                  ))}
                </nav>
                {route.section === "integrations" ? (
                  <KernelConnectionsPanel
                    projectId={projectId}
                    en={en}
                    readOnly={readOnly}
                    onReview={openReview}
                  />
                ) : route.section === "privacy" ? (
                  <>
                    <p>
                      {en
                        ? "Only the exact content you select and confirm is sent. An interrupted request is never resent automatically."
                        : "仅发送你本次选择并确认的精确内容。中断的请求不会自动重发。"}
                    </p>
                    <KernelMemoryPanel projectId={projectId} en={en} readOnly={readOnly} />
                  </>
                ) : route.section === "appearance" ? (
                  <Button
                    onClick={() => {
                      onSettings("appearance");
                    }}
                  >
                    {en ? "Change appearance and motion" : "调整外观与动效"}
                  </Button>
                ) : route.section === "provider" ? (
                  <>
                    <p>
                      {en
                        ? "Model opinions are optional. You can save research changes without a configured service."
                        : "模型意见可选。没有配置评估服务，也可以保存研究变更。"}
                    </p>
                    <Button
                      onClick={() => {
                        onSettings("provider");
                      }}
                    >
                      {en ? "Configure assessment service" : "配置评估服务"}
                    </Button>
                    <Button
                      onClick={() => {
                        onSettings("second_opinion");
                      }}
                    >
                      {en ? "Configure second opinion" : "配置第二意见"}
                    </Button>
                  </>
                ) : route.section === "recovery" ? (
                  <>
                    {!readOnly && <ActiveTaskBackup projectId={projectId} en={en} readOnly={readOnly} />}
                    <Button disabled={busy} onClick={closeProject}>
                      {en ? "Close project for recovery" : "关闭项目并进入恢复"}
                    </Button>
                  </>
                ) : route.section === "advanced" ? (
                  <>
                    <h2>{en ? "Project diagnostics" : "项目诊断"}</h2>
                    {data && <pre>{JSON.stringify({
                      projectId: data.projectId, revision: data.sourceProjectStateRevision,
                      inputHash: data.inputHash, policy: data.policyVersion, evaluatedAt: data.evaluatedAt,
                    }, null, 2)}</pre>}
                    {!readOnly && <Button disabled={busy} onClick={() => void run(rebuild)}>
                      {en ? "Rebuild project views" : "重建项目视图"}
                    </Button>}
                    {rebuilt && <p role="status">{en ? "Project views rebuilt." : "项目视图已重建。"}</p>}
                  </>
                ) : desktop() ? (
                  <DesktopAbout en={en} guard={guard} />
                ) : (
                  <h2>{en ? "Sestina Research Room" : "Sestina 研究室"}</h2>
                )}
              </section>
            ) : route.page === "not_found" || route.page === "read_only" ? (
              <section>
                <h1 tabIndex={-1}>
                  {route.page === "read_only"
                    ? en
                      ? "This historical workflow is read-only"
                      : "此历史流程只读"
                    : en
                      ? "Page not found"
                      : "未找到此页面"}
                </h1>
                <Button
                  onClick={() => {
                    navigate("/project/today");
                  }}
                >
                  {en ? "Go to Today" : "返回今日"}
                </Button>
              </section>
            ) : (
              <section>
                <header className="task-heading">
                  <h1 tabIndex={-1}>
                    {route.page === "today"
                      ? en
                        ? "Today / Review"
                        : "今日 / 审议"
                      : route.page === "project"
                        ? en
                          ? "Project"
                          : "项目"
                        : route.page === "search"
                          ? en
                            ? "Search"
                            : "搜索"
                          : en
                            ? "History"
                            : "历史"}
                  </h1>
                  {route.page === "today" && !readOnly ? (
                    <Button
                      variant="primary"
                      onClick={() => {
                        navigate("/project/reviews/new");
                      }}
                    >
                      {en ? "New review" : "新建审议"}
                    </Button>
                  ) : null}
                </header>
                {route.page === "today" && data ? (
                  <>
                    {(data.brief.question || data.brief.task) && <div className="today-task">
                      <h2>{en ? "Current research" : "当前研究"}</h2>
                      {data.brief.question && <p>{data.brief.question}</p>}
                      {data.brief.task && <p>{data.brief.task}</p>}
                      <Button
                        onClick={() => {
                          navigate("/project/state/brief");
                        }}
                      >
                        {en ? "Research Brief" : "研究简报"}
                      </Button>
                    </div>}
                    <div className="attention-heading">
                      <h2>{en ? "Needs your attention" : "等待你处理"}</h2>
                      <a href="/project/history?kind=review">
                      {en ? "Saved reviews" : "已保存审议"}
                      </a>
                    </div>
                  </>
                ) : null}
                {route.page === "project" && !route.id ? (
                  <div className="brief-actions">
                    <Button
                      onClick={() => {
                        setBriefDraft(undefined);
                        navigate("/project/state/brief");
                      }}
                    >
                      {en ? "Research Brief" : "研究简报"}
                    </Button>
                    <Button
                      onClick={() => {
                        navigate("/project/history");
                      }}
                    >
                      {en ? "History" : "历史"}
                    </Button>
                    <Button
                      onClick={() => {
                        navigate("/project/state?context=1");
                      }}
                    >
                      {en ? "Project context" : "项目上下文"}
                    </Button>
                  </div>
                ) : null}
                {route.page === "search" || (route.page === "project" && !route.id && !url.searchParams.has("context")) ? (
                  <form
                    className="workspace-filters"
                    onSubmit={(e) => {
                      e.preventDefault();
                    }}
                  >
                    {route.page === "search" ? (
                      <label>
                        {en ? "Search research" : "搜索研究内容"}
                        <input
                          type="search"
                          value={query}
                          onChange={(e) => {
                            setQuery(e.target.value);
                            setCursor(undefined);
                          }}
                          maxLength={1024}
                        />
                      </label>
                    ) : null}
                    <label>
                      {en ? "Type" : "类别"}
                      <select
                        value={kind || (route.kind ?? "")}
                        onChange={(e) => {
                          setKind(e.target.value);
                          setCursor(undefined);
                        }}
                      >
                        <option value="">
                          {en ? "All types" : "全部类别"}
                        </option>
                        {[
                          "brief",
                          "decision",
                          "evidence",
                          "issue",
                          "episode",
                          "artifact",
                          "revision",
                          "claim",
                          "mechanism",
                          "claim_evidence_link",
                          "mechanism_evidence_link",
                          "snapshot",
                          "delta",
                          "review",
                          "receipt",
                          "legacy",
                        ].map((k) => (
                          <option key={k} value={k}>
                            {label(k)}
                          </option>
                        ))}
                      </select>
                    </label>
                    {route.page === "search" ? (
                      <>
                        <label>
                          {en ? "State" : "状态"}
                          <select
                            value={status}
                            onChange={(e) => {
                              setStatus(e.target.value);
                              setCursor(undefined);
                            }}
                          >
                            <option value="">
                              {en ? "All states" : "全部状态"}
                            </option>
                            {[
                              "draft",
                              "stale",
                              "provider_attempt_uncertain",
                              "committed",
                              "disposed",
                              "open",
                              "resolved",
                              "waived",
                              "current",
                              "active",
                              "superseded",
                              "saved",
                            ].map((value) => (
                              <option key={value} value={value}>
                                {label(value)}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label>
                          {en ? "Source" : "来源"}
                          <select
                            value={source}
                            onChange={(e) => {
                              setSource(e.target.value);
                              setCursor(undefined);
                            }}
                          >
                            <option value="">
                              {en ? "All sources" : "全部来源"}
                            </option>
                            {[
                              "canonical",
                              "user",
                              "host",
                              "kernel_receipt",
                              "review_correction",
                              "context_only",
                              "research_room_receipts",
                              "deliberation_rooms",
                              "closed_external_app_pilots",
                            ].map((s) => (
                              <option key={s} value={s}>
                                {label(s)}
                              </option>
                            ))}
                          </select>
                        </label>
                      </>
                    ) : null}
                  </form>
                ) : null}
                {route.page === "search" ? (
                  <>
                    <details>
                      <summary>
                        {en ? "Time and revision filters" : "时间与修订筛选"}
                      </summary>
                      <div className="workspace-filters">
                        {[
                          [
                            "from",
                            en ? "From date" : "起始日期",
                            from,
                            setFrom,
                          ],
                          ["to", en ? "Through date" : "结束日期", to, setTo],
                          [
                            "min",
                            en ? "First revision" : "起始修订",
                            minRevision,
                            setMinRevision,
                          ],
                          [
                            "max",
                            en ? "Last revision" : "结束修订",
                            maxRevision,
                            setMaxRevision,
                          ],
                        ].map(([key, name, value, update]) => (
                          <label key={key as string}>
                            {name as string}
                            <input
                              type={
                                key === "from" || key === "to"
                                  ? "date"
                                  : "number"
                              }
                              min={0}
                              step={1}
                              value={value as string}
                              onChange={(event) => {
                                (update as (s: string) => void)(
                                  event.target.value,
                                );
                                setCursor(undefined);
                              }}
                            />
                          </label>
                        ))}
                      </div>
                    </details>
                    <p role="status">
                      {data
                        ? en
                          ? `Current results · project revision ${data.sourceProjectStateRevision} · ${data.total} ${data.total === 1 ? "result" : "results"}`
                          : `当前结果 · 项目修订 ${data.sourceProjectStateRevision} · 共 ${data.total} 项`
                        : en
                          ? "Updating search results…"
                          : "正在更新搜索结果…"}
                    </p>
                  </>
                ) : null}{" "}
                {route.page === "history" &&
                  route.kind &&
                  route.kind !== "receipt" ? (
                  <KernelHistoryPanel
                    projectId={projectId}
                    en={en}
                    readOnly={readOnly}
                    onReview={openReview}
                    initialKind={route.kind}
                    recordId={route.id}
                  />
                ) : data?.detail ? (
                  <KernelResultDetail
                    detail={data.detail}
                    en={en}
                    onNavigate={navigate}
                  />
                ) : data ? (
                  <>
                    {route.page === "today"
                      ? ["review", "issue"].map((group) => {
                          const items = data.items.filter(
                            (item) => item.kind === group,
                          );
                          return items.length ? (
                            <section
                              key={group}
                              aria-label={
                                group === "review"
                                  ? en
                                    ? "Reviews awaiting you"
                                    : "待处理审议"
                                  : en
                                    ? "Open research issues"
                                    : "待处理研究问题"
                              }
                            >
                              <h3>
                                {group === "review"
                                  ? en
                                    ? "Reviews awaiting you"
                                    : "待处理审议"
                                  : en
                                    ? "Open research issues"
                                    : "待处理研究问题"}
                              </h3>
                              {rows(items, "attention")}
                            </section>
                          ) : null;
                        })
                      : rows(data.items)}
                    {!data.items.length ? (
                      <p>
                        {route.page === "today"
                          ? (en ? "Nothing needs your attention." : "暂无待处理事项。")
                          : (en ? "No items match this view." : "当前没有符合条件的内容。")}
                      </p>
                    ) : null}
                  </>
                ) : !error ? (
                  <p role="status">
                    {en ? "Reading current information…" : "正在读取当前信息…"}
                  </p>
                ) : null}
                {route.page === "today" && data?.recent.length ? (
                  <>
                    <h2>{en ? "Recent saved changes" : "最近保存的修改"}</h2>
                    {rows(data.recent, "recent")}
                  </>
                ) : null}
                {data?.nextCursor && (
                  <Button disabled={busy} onClick={() => { setCursor(data.nextCursor ?? undefined); }}>
                    {en ? "Next page" : "下一页"}
                  </Button>
                )}
                {route.page === "history" && !route.id && !route.section ? (
                  <KernelHistoryPanel
                    projectId={projectId}
                    en={en}
                    readOnly={readOnly}
                    onReview={openReview}
                  />
                ) : null}
              </section>
            )}
          </div>
        </>
      )}
      {error ? (
        <div role="alert" className="persistent-message">
          {error}
          {workspaceFailed && <Button disabled={busy} onClick={reread}>
            {en ? "Retry reading" : "重新读取"}
          </Button>}
        </div>
      ) : null}
      <Modal
        open={Boolean(leave)}
        title={en ? "Save before leaving?" : "离开前保存修改？"}
        description={
          en
            ? "Unsaved text is held only in this window. Choose what to keep."
            : "未保存的文字只保留在当前窗口。请选择如何处理。"
        }
        closeLabel={en ? "Cancel navigation" : "取消离开"}
        onClose={() => {
          setLeave(undefined);
        }}
        returnFocusRef={focusReturn}
      >
        <div className="brief-actions">
          {leave?.save ? (
            <Button
              variant="primary"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await leave.save?.();
                  const proceed = leave.proceed;
                  setLeave(undefined);
                  proceed();
                })
              }
            >
              {en ? "Save draft and leave" : "保存草稿并离开"}
            </Button>
          ) : null}
          <Button
            disabled={busy}
            onClick={() => {
              leave?.discard?.();
              const proceed = leave?.proceed;
              setLeave(undefined);
              proceed?.();
            }}
          >
            {en ? "Discard changes and leave" : "放弃修改并离开"}
          </Button>
          <Button
            onClick={() => {
              setLeave(undefined);
            }}
          >
            {en ? "Stay here" : "留在此处"}
          </Button>
        </div>
      </Modal>
    </main>
  );
}
