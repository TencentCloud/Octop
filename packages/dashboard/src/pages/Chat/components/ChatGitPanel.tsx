/**
 * ChatGitPanel — standalone git review panel for the chat dock: adaptive
 * horizontal/vertical split with collapsible & resizable change list,
 * unified diff viewer, quick actions, and pinned recent commits.
 */

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { Button, Empty, Spin, Tooltip, cn, message } from "@octop/ui";
import {
  ChevronDown,
  ChevronRight,
  Columns2,
  ExternalLink,
  FileDiff,
  GitBranch,
  GitCommitHorizontal,
  History,
  PanelLeftClose,
  PanelLeftOpen,
  PanelTopClose,
  PanelTopOpen,
  RefreshCw,
  Rows2,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { gitApi, type GitCommitEntry, type GitDiff } from "@/api/modules/git";
import { workspacesApi } from "@/api/modules/workspaces";
import { apiErrorMessage } from "@/utils/apiError";
import { useServerTimezone } from "@/hooks/useServerTimezone";
import { formatServerIsoDateTime } from "@/utils/formatMessageTime";
import {
  useWorkspaceGit,
  type UseWorkspaceGitResult,
} from "../../Agent/Workspace/components/gitStatus";
import GitChangeList, { fileBasename, fileParent } from "./GitChangeList";
import GitCommitDialog from "./GitCommitDialog";
import GitDiffView from "../../Agent/Workspace/components/GitDiffView";

type SplitOrientation = "horizontal" | "vertical";
type LayoutPref = "auto" | SplitOrientation;

const WIDE_SPLIT_MIN_PX = 720;
const DEFAULT_LIST_WIDTH_PX = 260;
const MIN_LIST_WIDTH_PX = 180;
const MAX_LIST_WIDTH_PX = 480;
const DEFAULT_LIST_HEIGHT_PCT = 38;
const MIN_LIST_HEIGHT_PCT = 18;
const MAX_LIST_HEIGHT_PCT = 72;

const LAYOUT_PREF_KEY = "octop:git-panel:layout";
const LIST_WIDTH_KEY = "octop:git-panel:list-width";
const LIST_HEIGHT_KEY = "octop:git-panel:list-height";

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function loadLayoutPref(): LayoutPref {
  try {
    const saved = localStorage.getItem(LAYOUT_PREF_KEY);
    if (saved === "horizontal" || saved === "vertical") return saved;
  } catch {
    /* ignore */
  }
  return "auto";
}

function loadClampedNumber(
  key: string,
  fallback: number,
  min: number,
  max: number,
): number {
  try {
    const raw = localStorage.getItem(key);
    if (raw == null) return fallback;
    const parsed = Number(raw);
    if (Number.isFinite(parsed)) return clamp(parsed, min, max);
  } catch {
    /* ignore */
  }
  return fallback;
}

function persistValue(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* ignore */
  }
}

interface GitDiffHeaderProps {
  path: string | null;
  staged: boolean;
  added?: number | null;
  removed?: number | null;
  listCollapsed: boolean;
  orientation: SplitOrientation;
  onToggleList: () => void;
  onOpenFile?: (path: string) => void;
}

function GitDiffHeader({
  path,
  staged,
  added,
  removed,
  listCollapsed,
  orientation,
  onToggleList,
  onOpenFile,
}: GitDiffHeaderProps) {
  const { t } = useTranslation();
  const parent = path ? fileParent(path) : "";
  const showAdded = added != null && added > 0;
  const showRemoved = removed != null && removed > 0;
  const toggleLabel = listCollapsed
    ? t("git.layout.expandFiles", "展开文件列表")
    : t("git.layout.collapseFiles", "收起文件列表");
  const ToggleIcon =
    orientation === "horizontal"
      ? listCollapsed
        ? PanelLeftOpen
        : PanelLeftClose
      : listCollapsed
        ? PanelTopOpen
        : PanelTopClose;

  return (
    <div className="flex min-h-9 shrink-0 items-center gap-1.5 border-b border-border px-2 py-1">
      <Tooltip title={toggleLabel}>
        <Button
          type="text"
          size="small"
          className="shrink-0 text-muted-foreground"
          onClick={onToggleList}
          aria-label={toggleLabel}
          data-testid="git-list-toggle"
          icon={<ToggleIcon size={14} />}
        />
      </Tooltip>
      {path ? (
        <>
          <div
            className="flex min-w-0 flex-1 items-baseline gap-1.5 overflow-hidden"
            title={path}
          >
            <span className="max-w-[65%] shrink-0 truncate font-mono text-xs font-semibold text-foreground">
              {fileBasename(path)}
            </span>
            {parent && (
              <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted-foreground">
                {parent}
              </span>
            )}
            {staged && (
              <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] leading-none font-medium text-muted-foreground">
                {t("git.stagedLabel", "已暂存")}
              </span>
            )}
          </div>
          {(showAdded || showRemoved) && (
            <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[11px] tabular-nums">
              {showAdded && (
                <span className="text-[#1a7f37] dark:text-[#3fb950]">
                  +{added}
                </span>
              )}
              {showRemoved && (
                <span className="text-[#cf222e] dark:text-[#f85149]">
                  −{removed}
                </span>
              )}
            </span>
          )}
          {onOpenFile && (
            <Tooltip title={t("git.open", "打开")}>
              <Button
                type="text"
                size="small"
                className="shrink-0 text-muted-foreground"
                onClick={() => onOpenFile(path)}
                aria-label={t("git.open", "打开")}
                data-testid="git-diff-open-file"
                icon={<ExternalLink size={13} />}
              />
            </Tooltip>
          )}
        </>
      ) : (
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
          {t("git.tools.changes", "变更")}
        </span>
      )}
    </div>
  );
}

interface GitDiffBodyProps {
  agentId: string;
  workspaceId?: string | null;
  path: string;
  staged: boolean;
}

function GitDiffBody({
  agentId,
  workspaceId = null,
  path,
  staged,
}: GitDiffBodyProps) {
  const { t } = useTranslation();
  const [data, setData] = useState<GitDiff | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setData(null);
    (workspaceId
      ? workspacesApi.gitDiff(workspaceId, path, staged)
      : gitApi.diff(agentId, path, staged)
    )
      .then((result) => {
        if (!cancelled) setData(result);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(apiErrorMessage(err, t("workspace.readFailed", "读取失败")));
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [agentId, path, staged, t, workspaceId]);

  if (loading) {
    return (
      <div className="flex justify-center p-8">
        <Spin />
      </div>
    );
  }
  if (error) {
    return (
      <div
        className="px-2.5 pt-2 pb-2 text-xs text-muted-foreground"
        data-testid="git-diff-error"
      >
        {error}
      </div>
    );
  }
  return <GitDiffView diff={data?.diff ?? ""} truncated={data?.truncated} />;
}

interface ChatGitPanelProps {
  agentId: string;
  workspaceId?: string | null;
  streaming?: boolean;
  /** External focus request (e.g. message-stream Review): select this file. */
  focusPath?: string | null;
  /** Bumped on each focus request so a repeated path re-triggers selection. */
  focusSeq?: number;
  onOpenFile?: (path: string) => void;
  /** Open the full commit graph in a separate dock tab. */
  onOpenHistory?: () => void;
}

export default function ChatGitPanel({
  agentId,
  workspaceId = null,
  streaming = false,
  focusPath = null,
  focusSeq = 0,
  onOpenFile,
  onOpenHistory,
}: ChatGitPanelProps) {
  const { t } = useTranslation();
  const timeZone = useServerTimezone();
  const git: UseWorkspaceGitResult = useWorkspaceGit(agentId, {
    enabled: true,
    streaming,
    workspaceId,
  });
  const [selected, setSelected] = useState<{
    path: string;
    staged: boolean;
  } | null>(null);
  const [logOpen, setLogOpen] = useState(false);
  const [log, setLog] = useState<GitCommitEntry[] | null>(null);
  const [logLoading, setLogLoading] = useState(false);
  const [commitOpen, setCommitOpen] = useState(false);

  const panelRef = useRef<HTMLDivElement | null>(null);
  const splitRef = useRef<HTMLDivElement | null>(null);
  const [panelWidth, setPanelWidth] = useState(0);
  const [layoutPref, setLayoutPref] = useState<LayoutPref>(loadLayoutPref);
  const [listCollapsed, setListCollapsed] = useState(false);
  const [listWidthPx, setListWidthPx] = useState(() =>
    loadClampedNumber(
      LIST_WIDTH_KEY,
      DEFAULT_LIST_WIDTH_PX,
      MIN_LIST_WIDTH_PX,
      MAX_LIST_WIDTH_PX,
    ),
  );
  const [listHeightPct, setListHeightPct] = useState(() =>
    loadClampedNumber(
      LIST_HEIGHT_KEY,
      DEFAULT_LIST_HEIGHT_PCT,
      MIN_LIST_HEIGHT_PCT,
      MAX_LIST_HEIGHT_PCT,
    ),
  );
  const [isDragging, setIsDragging] = useState(false);

  const effectiveOrientation: SplitOrientation =
    layoutPref === "auto"
      ? panelWidth > 0 && panelWidth < WIDE_SPLIT_MIN_PX
        ? "vertical"
        : "horizontal"
      : layoutPref;

  const { status, loading, error } = git;
  const isRepo = status?.is_repo ?? false;
  const gitOk = status?.git_available ?? true;

  useEffect(() => {
    const el = panelRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const next = entries[0]?.contentRect.width;
      if (typeof next === "number" && Number.isFinite(next)) {
        setPanelWidth(next);
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [isRepo]);

  // Drop the selection when the file no longer appears in the status list.
  useEffect(() => {
    if (!selected || !status) return;
    const stillThere = status.files.some(
      (f) => f.path === selected.path && f.staged === selected.staged,
    );
    if (!stillThere) setSelected(null);
  }, [status, selected]);

  // External focus requests (message-stream Review rows) select the file's
  // unstaged row first, falling back to the staged row.
  useEffect(() => {
    if (!focusPath || !status) return;
    const target = focusPath.replace(/^[\\/]+/, "");
    const unstaged = status.files.find((f) => f.path === target && !f.staged);
    const any = status.files.find((f) => f.path === target);
    const hit = unstaged ?? any;
    if (hit) {
      setSelected({ path: hit.path, staged: hit.staged });
    }
  }, [focusPath, focusSeq, status]);

  const loadLog = useCallback(async () => {
    setLogLoading(true);
    try {
      setLog(
        workspaceId
          ? await workspacesApi.gitLog(workspaceId, 20)
          : await gitApi.log(agentId, 20),
      );
    } catch {
      setLog([]);
    } finally {
      setLogLoading(false);
    }
  }, [agentId, workspaceId]);

  const runAct = useCallback(
    async (op: (agentId: string) => Promise<unknown>, okText?: string) => {
      const ok = await git.act(op);
      if (ok && okText) message.success(okText);
      if (!ok) message.error(t("git.opFailed", "Git 操作失败"));
    },
    [git, t],
  );

  const toggleOrientation = () => {
    const next: SplitOrientation =
      effectiveOrientation === "horizontal" ? "vertical" : "horizontal";
    setLayoutPref(next);
    persistValue(LAYOUT_PREF_KEY, next);
  };

  const onDividerPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const orientation = effectiveOrientation;
    const startPos =
      orientation === "horizontal" ? event.clientX : event.clientY;
    const startSize =
      orientation === "horizontal" ? listWidthPx : listHeightPct;
    const containerHeight =
      splitRef.current?.getBoundingClientRect().height ?? 0;
    let latestValue = startSize;

    setIsDragging(true);

    const onMove = (moveEvent: PointerEvent) => {
      if (orientation === "horizontal") {
        const delta = moveEvent.clientX - startPos;
        latestValue = Math.round(
          clamp(startSize + delta, MIN_LIST_WIDTH_PX, MAX_LIST_WIDTH_PX),
        );
        setListWidthPx(latestValue);
      } else {
        if (containerHeight <= 0) return;
        const deltaPct =
          ((moveEvent.clientY - startPos) / containerHeight) * 100;
        latestValue = Math.round(
          clamp(startSize + deltaPct, MIN_LIST_HEIGHT_PCT, MAX_LIST_HEIGHT_PCT),
        );
        setListHeightPct(latestValue);
      }
    };

    const onUp = () => {
      setIsDragging(false);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      persistValue(
        orientation === "horizontal" ? LIST_WIDTH_KEY : LIST_HEIGHT_KEY,
        String(latestValue),
      );
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  const selectedChange = selected
    ? status?.files.find(
        (f) => f.path === selected.path && f.staged === selected.staged,
      )
    : undefined;

  if (!isRepo) {
    return (
      <div
        className="flex flex-1 items-center justify-center"
        data-testid="git-panel-empty"
      >
        <Empty
          description={
            error ??
            (!gitOk
              ? t("git.gitUnavailable", "服务器未安装 git")
              : t("git.notARepo", "当前工作区不是 Git 仓库"))
          }
        />
      </div>
    );
  }

  const branchTitle = status?.upstream
    ? `${status.branch ?? "—"} (${status.upstream})`
    : (status?.branch ?? undefined);
  const layoutToggleLabel =
    effectiveOrientation === "vertical"
      ? t("git.layout.horizontal", "切换左右分栏")
      : t("git.layout.vertical", "切换上下分栏");
  const isHorizontal = effectiveOrientation === "horizontal";

  return (
    <div
      ref={panelRef}
      className="flex min-h-0 flex-1 flex-col overflow-hidden"
      data-testid="git-panel"
    >
      <div
        className="@container border-b border-border bg-background"
        data-testid="git-tools-card"
      >
        <div className="flex min-h-10 items-center gap-2 px-3 py-1.5 leading-none">
          <span
            className="inline-flex min-w-0 shrink items-center gap-1.5 text-[13px] leading-none text-foreground [&_svg]:block [&_svg]:shrink-0"
            title={branchTitle}
            data-testid="git-tools-branch"
          >
            <GitBranch size={14} aria-hidden />
            <span className="truncate">{status?.branch ?? "—"}</span>
          </span>
          {status?.upstream && (
            <span
              className="shrink-0 text-[11px] leading-none text-muted-foreground tabular-nums"
              data-testid="git-tools-ahead"
            >
              ⇅{status.ahead}/{status.behind}
            </span>
          )}
          <span
            className="inline-flex shrink-0 items-center gap-1.5 border-l border-border pl-2 text-xs leading-none text-muted-foreground [&_svg]:block"
            data-testid="git-tools-changes"
          >
            <FileDiff size={13} aria-hidden />
            <span className="hidden @[400px]:inline">
              {t("git.tools.changes", "Changes")}
            </span>
            <span className="shrink-0 font-mono text-xs tabular-nums">
              <span className="shrink-0 text-[#1a7f37] dark:text-[#3fb950]">
                +{status?.added ?? 0}
              </span>{" "}
              <span className="shrink-0 text-[#cf222e] dark:text-[#f85149]">
                −{status?.removed ?? 0}
              </span>
            </span>
          </span>
          <span className="min-w-2 flex-1" />
          <div className="flex shrink-0 items-center gap-0.5">
            <Tooltip title={layoutToggleLabel}>
              <Button
                type="text"
                size="small"
                onClick={toggleOrientation}
                aria-label={layoutToggleLabel}
                data-testid="git-layout-toggle"
                icon={
                  isHorizontal ? <Rows2 size={14} /> : <Columns2 size={14} />
                }
              />
            </Tooltip>
            <Tooltip title={t("git.tools.commitOrPush", "Commit or push")}>
              <Button
                type="text"
                size="small"
                disabled={streaming}
                onClick={() => setCommitOpen(true)}
                aria-label={t("git.tools.commitOrPush", "Commit or push")}
                title={
                  streaming ? t("git.writeDisabledWhileStreaming") : undefined
                }
                data-testid="git-commit-open"
                icon={<GitCommitHorizontal size={14} />}
              />
            </Tooltip>
            <Tooltip title={t("git.tools.history", "History")}>
              <Button
                type="text"
                size="small"
                onClick={() => onOpenHistory?.()}
                aria-label={t("git.tools.history", "History")}
                data-testid="git-history-open"
                icon={<History size={14} />}
              />
            </Tooltip>
            <Tooltip title={t("common.refresh")}>
              <Button
                type="text"
                size="small"
                icon={
                  <RefreshCw
                    size={13}
                    className={loading ? "animate-spin" : undefined}
                  />
                }
                onClick={() => void git.refresh()}
                aria-label={t("common.refresh")}
              />
            </Tooltip>
          </div>
        </div>
      </div>

      <div
        ref={splitRef}
        data-testid="git-split-container"
        data-orientation={effectiveOrientation}
        className={cn(
          "flex min-h-0 flex-1 overflow-hidden",
          isHorizontal ? "flex-row" : "flex-col",
          isDragging && "select-none",
        )}
      >
        <div
          data-testid="git-file-list-pane"
          hidden={listCollapsed}
          style={
            listCollapsed
              ? undefined
              : isHorizontal
                ? { width: listWidthPx }
                : { height: `${listHeightPct}%` }
          }
          className={cn(
            "min-h-0 min-w-0 shrink-0 flex-col overflow-hidden bg-background",
            listCollapsed ? "hidden" : "flex",
          )}
        >
          <div className="min-h-0 flex-1 overflow-auto">
            {status && (
              <GitChangeList
                status={status}
                streaming={streaming}
                selectedPath={selected?.path ?? null}
                selectedStaged={selected?.staged ?? false}
                onSelect={(path, staged) => setSelected({ path, staged })}
                onOpenFile={(path) => onOpenFile?.(path)}
                onStage={(path) =>
                  void runAct(
                    (id) =>
                      workspaceId
                        ? workspacesApi.gitStage(workspaceId, [path])
                        : gitApi.stage(id, [path]),
                    t("git.staged"),
                  )
                }
                onUnstage={(path) =>
                  void runAct((id) =>
                    workspaceId
                      ? workspacesApi.gitUnstage(workspaceId, [path])
                      : gitApi.unstage(id, [path]),
                  )
                }
                onDiscard={(path) =>
                  void runAct((id) =>
                    workspaceId
                      ? workspacesApi.gitDiscard(workspaceId, [path])
                      : gitApi.discard(id, [path]),
                  )
                }
              />
            )}
          </div>
          <div className="shrink-0 border-t border-border bg-background">
            <button
              type="button"
              className="flex min-h-8 w-full cursor-pointer items-center gap-1.5 border-0 bg-transparent px-2.5 py-1 font-[inherit] text-[11px] font-semibold tracking-[0.03em] text-muted-foreground hover:bg-accent hover:text-foreground"
              aria-expanded={logOpen}
              onClick={() => {
                setLogOpen((v) => !v);
                if (!logOpen && log === null) void loadLog();
              }}
              data-testid="git-log-toggle"
            >
              {logOpen ? (
                <ChevronDown size={12} strokeWidth={2} aria-hidden />
              ) : (
                <ChevronRight size={12} strokeWidth={2} aria-hidden />
              )}
              <span>{t("git.recentCommits", "最近提交")}</span>
            </button>
            {logOpen && (
              <div className="max-h-44 overflow-auto border-t border-border/50 px-2.5 py-1">
                {logLoading ? (
                  <div className="flex justify-center p-2">
                    <Spin size="small" />
                  </div>
                ) : log && log.length > 0 ? (
                  log.map((entry) => (
                    <div
                      key={entry.sha}
                      className="flex items-baseline gap-2 py-0.5 text-xs"
                    >
                      <span className="shrink-0 font-mono text-[#8250df] dark:text-[#a371f7]">
                        {entry.short}
                      </span>
                      <span
                        className="min-w-0 flex-1 truncate text-foreground"
                        title={entry.subject}
                      >
                        {entry.subject}
                      </span>
                      <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">
                        {formatServerIsoDateTime(entry.date, timeZone)}
                      </span>
                    </div>
                  ))
                ) : (
                  <div className="p-2.5 text-xs text-muted-foreground">
                    {t("git.noCommits", "暂无提交")}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {!listCollapsed && (
          <div
            role="separator"
            aria-orientation={isHorizontal ? "vertical" : "horizontal"}
            aria-label={t("git.layout.resizeFiles", "调整文件列表大小")}
            onPointerDown={onDividerPointerDown}
            className={cn(
              "group relative z-10 shrink-0 bg-border transition-colors hover:bg-muted-foreground/60",
              isHorizontal
                ? "w-px cursor-col-resize after:absolute after:inset-y-0 after:-left-1 after:w-2.5"
                : "h-px w-full cursor-row-resize after:absolute after:inset-x-0 after:-top-1 after:h-2.5",
            )}
          >
            <span
              aria-hidden
              className={cn(
                "pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-muted-foreground/80 opacity-0 transition-opacity group-hover:opacity-100",
                isDragging && "opacity-100",
                isHorizontal ? "h-8 w-0.5" : "h-0.5 w-8",
              )}
            />
          </div>
        )}

        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background">
          <GitDiffHeader
            path={selected?.path ?? null}
            staged={selected?.staged ?? false}
            added={selectedChange?.added}
            removed={selectedChange?.removed}
            listCollapsed={listCollapsed}
            orientation={effectiveOrientation}
            onToggleList={() => setListCollapsed((v) => !v)}
            onOpenFile={onOpenFile}
          />
          {selected ? (
            <GitDiffBody
              agentId={agentId}
              workspaceId={workspaceId}
              path={selected.path}
              staged={selected.staged}
            />
          ) : (
            <div
              className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-xs text-muted-foreground"
              data-testid="git-diff-empty"
            >
              <FileDiff size={20} className="opacity-35" aria-hidden />
              <span>{t("git.pickFile", "选择文件以查看差异")}</span>
            </div>
          )}
        </div>
      </div>

      {status && (
        <GitCommitDialog
          open={commitOpen}
          agentId={agentId}
          workspaceId={workspaceId}
          status={status}
          streaming={streaming}
          onClose={() => setCommitOpen(false)}
          onDone={() => {
            void git.refresh();
            if (logOpen) void loadLog();
            else setLog(null);
          }}
        />
      )}
    </div>
  );
}
