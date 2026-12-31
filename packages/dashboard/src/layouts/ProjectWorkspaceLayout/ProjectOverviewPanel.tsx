import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Badge, Button, cn } from "@octop/ui";
import {
  AlertTriangle,
  Box,
  Cloud,
  FolderOpen,
  GitBranch,
  History,
  Laptop,
  Loader2,
  MessageSquare,
  PanelRightClose,
  RefreshCw,
  Terminal,
} from "lucide-react";
import type {
  WorkspaceThreadItem,
  WorkspaceTreeItem,
} from "../../api/modules/workspaces";
import { useServerTimezone } from "../../hooks/useServerTimezone";
import { formatThreadTitle } from "../../pages/Chat/utils/threadTitle";
import { formatCompactRelativeAge } from "./relativeAge";
import {
  countGitChanges,
  useWorkspaceGitStatus,
} from "./useWorkspaceGitStatus";

interface ProjectOverviewPanelProps {
  activeWorkspace: WorkspaceTreeItem | null;
  ungroupedThreads: WorkspaceThreadItem[];
  activeThreadId: string | null;
  contextUsedTokens: number | null;
  contextMaxTokens: number;
  canTerminal: boolean;
  onClose: () => void;
  onOpenFiles: (workspaceId: string) => void;
  onOpenGit: (workspaceId: string) => void;
  onOpenGitHistory: (workspaceId: string) => void;
  onToggleTerminal: () => void;
  onSelectThread: (thread: WorkspaceThreadItem) => void;
}

export function ProjectOverviewPanel({
  activeWorkspace,
  ungroupedThreads,
  activeThreadId,
  contextUsedTokens,
  contextMaxTokens,
  canTerminal,
  onClose,
  onOpenFiles,
  onOpenGit,
  onOpenGitHistory,
  onToggleTerminal,
  onSelectThread,
}: ProjectOverviewPanelProps) {
  const { t } = useTranslation();
  const timeZone = useServerTimezone();

  const missing = activeWorkspace?.path_status === "missing_dir";
  const gitEnabled = Boolean(
    activeWorkspace && activeWorkspace.is_git_repo && !missing,
  );
  const {
    data: gitStatus,
    isFetching: gitFetching,
    refetch: refetchGit,
  } = useWorkspaceGitStatus(activeWorkspace?.workspace_id ?? null, gitEnabled);
  const changeCount = countGitChanges(gitStatus);

  const storageKind = activeWorkspace?.capabilities?.storage_kind;
  const envMeta =
    storageKind === "remote_storage"
      ? { icon: Cloud, label: t("project.composer.envRemote", "远程存储") }
      : storageKind === "sandbox"
        ? { icon: Box, label: t("project.composer.envSandbox", "沙箱") }
        : { icon: Laptop, label: t("project.composer.envLocal", "本机") };
  const EnvIcon = envMeta.icon;

  const contextPct =
    activeThreadId &&
    contextUsedTokens != null &&
    contextUsedTokens > 0 &&
    contextMaxTokens > 0
      ? Math.min(100, Math.round((contextUsedTokens / contextMaxTokens) * 100))
      : null;

  const sessionStats = useMemo(() => {
    const list = activeWorkspace ? activeWorkspace.threads : ungroupedThreads;
    const running = list.filter((th) => th.turn_active).length;
    const awaiting = list.filter(
      (th) => !th.turn_active && th.awaiting_user,
    ).length;
    const recent = [...list]
      .sort((a, b) => (b.last_active ?? 0) - (a.last_active ?? 0))
      .slice(0, 5);
    return { total: list.length, running, awaiting, recent };
  }, [activeWorkspace, ungroupedThreads]);

  return (
    <aside
      data-testid="project-overview-panel"
      className="flex h-full min-h-0 w-76 shrink-0 flex-col overflow-hidden rounded-xl border border-border/45 bg-background dark:border-white/6"
    >
      <div className="flex h-11 shrink-0 items-center justify-between border-b border-border/40 px-3 dark:border-white/5">
        <span className="text-[13px] font-medium text-foreground">
          {t("project.overview.title", "项目概览")}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={onClose}
          aria-label={t("common.close", "关闭")}
          className="size-7 rounded-md text-muted-foreground hover:text-foreground"
        >
          <PanelRightClose className="size-4" />
        </Button>
      </div>

      <div className="scroll-fade-y min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        {/* Card 1: Workspace Identity & Context */}
        <section className="rounded-xl border border-border/40 bg-card/50 p-3 dark:border-white/6">
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              {missing ? (
                <AlertTriangle className="size-4 shrink-0 text-amber-500" />
              ) : (
                <FolderOpen className="size-4 shrink-0 text-muted-foreground" />
              )}
              <span className="truncate text-[13px] font-semibold text-foreground">
                {activeWorkspace
                  ? activeWorkspace.title
                  : t("project.header.ungroupedContext", "未关联项目")}
              </span>
            </div>
            {contextPct !== null && (
              <span
                className="inline-flex shrink-0 items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground tabular-nums"
                title={t("project.overview.contextUsage", "上下文用量")}
              >
                {contextPct}%
              </span>
            )}
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <Badge
              variant="secondary"
              className="h-5 gap-1 px-1.5 text-[11px] font-normal"
            >
              <EnvIcon className="size-3" aria-hidden />
              {envMeta.label}
            </Badge>
            {gitEnabled && gitStatus?.branch && (
              <Badge
                variant="outline"
                className="h-5 gap-1 px-1.5 text-[11px] font-normal"
              >
                <GitBranch className="size-3" aria-hidden />
                <span className="max-w-32 truncate">{gitStatus.branch}</span>
              </Badge>
            )}
            {missing && (
              <Badge
                variant="outline"
                className="h-5 border-amber-500/40 px-1.5 text-[11px] text-amber-600 dark:text-amber-400"
              >
                {t("project.sidebar.missingDir", "目录不存在")}
              </Badge>
            )}
          </div>

          {activeWorkspace?.path && (
            <button
              type="button"
              disabled={missing}
              onClick={() => onOpenFiles(activeWorkspace.workspace_id)}
              title={activeWorkspace.path}
              className={cn(
                "mt-2 block w-full truncate rounded-md border-0 bg-transparent px-0 py-0.5 text-left font-mono text-[11px] text-muted-foreground",
                !missing && "cursor-pointer hover:text-foreground",
              )}
            >
              {activeWorkspace.path}
            </button>
          )}

          {contextPct !== null && (
            <div className="mt-2.5">
              <div className="mb-1 flex items-center justify-between text-[11px] text-muted-foreground">
                <span>{t("project.overview.contextUsage", "上下文用量")}</span>
                <span className="tabular-nums">{contextPct}%</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full rounded-full bg-primary transition-[width] duration-300"
                  style={{ width: `${contextPct}%` }}
                />
              </div>
            </div>
          )}
        </section>

        {/* Card 2: Git Quick Actions */}
        {gitEnabled && activeWorkspace && (
          <section className="rounded-xl border border-border/40 bg-card/50 p-3 dark:border-white/6">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-foreground">Git</span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => void refetchGit()}
                  aria-label={t("project.sidebar.refreshList", "刷新列表")}
                  className="inline-flex size-6 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent p-0 text-muted-foreground hover:bg-accent hover:text-foreground"
                >
                  <RefreshCw
                    className={cn("size-3.5", gitFetching && "animate-spin")}
                  />
                </button>
                <button
                  type="button"
                  onClick={() => onOpenGitHistory(activeWorkspace.workspace_id)}
                  className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md border-0 bg-transparent px-1.5 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
                >
                  <History className="size-3" aria-hidden />
                  <span>{t("project.overview.commitHistory", "提交记录")}</span>
                </button>
              </div>
            </div>

            <div className="mt-2">
              <div className="flex items-center gap-1.5 text-[13px] font-medium text-foreground">
                <GitBranch className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="truncate">{gitStatus?.branch || "—"}</span>
              </div>
              <div className="mt-1 flex items-center gap-2 text-[11px] text-muted-foreground tabular-nums">
                <span>
                  {changeCount > 0
                    ? t("project.overview.gitChanges", "{{count}} 处改动", {
                        count: changeCount,
                      })
                    : t("project.overview.gitClean", "工作区干净")}
                </span>
                {gitStatus && gitStatus.behind > 0 && (
                  <span>↓{gitStatus.behind}</span>
                )}
                {gitStatus && gitStatus.ahead > 0 && (
                  <span>↑{gitStatus.ahead}</span>
                )}
              </div>
            </div>

            <div className="mt-3 grid grid-cols-2 gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onOpenGit(activeWorkspace.workspace_id)}
                className="h-7 gap-1.5 text-xs font-normal"
              >
                <GitBranch className="size-3" />
                {t("project.overview.viewDiff", "查看 Diff")}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onOpenFiles(activeWorkspace.workspace_id)}
                className="h-7 gap-1.5 text-xs font-normal"
              >
                <FolderOpen className="size-3" />
                {t("project.overview.viewFiles", "浏览文件")}
              </Button>
              {canTerminal &&
                activeWorkspace.capabilities?.can_terminal !== false && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={onToggleTerminal}
                    className="col-span-2 h-7 gap-1.5 text-xs font-normal"
                  >
                    <Terminal className="size-3" />
                    {t("project.overview.openTerminal", "打开终端")}
                  </Button>
                )}
            </div>
          </section>
        )}

        {/* Card 3: Project Sessions Summary */}
        <section className="rounded-xl border border-border/40 bg-card/50 p-3 dark:border-white/6">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-foreground">
              {t("project.overview.sessionsTitle", "会话状态")}
            </span>
            <span className="text-[11px] text-muted-foreground tabular-nums">
              {t("project.overview.sessionsTotal", "共 {{count}} 个", {
                count: sessionStats.total,
              })}
            </span>
          </div>

          {(sessionStats.running > 0 || sessionStats.awaiting > 0) && (
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              {sessionStats.running > 0 && (
                <Badge
                  variant="secondary"
                  className="h-5 gap-1 px-1.5 text-[11px] font-normal text-primary"
                >
                  <Loader2 className="size-3 animate-spin" aria-hidden />
                  {t("project.sidebar.runningCount", "{{count}} 个对话运行中", {
                    count: sessionStats.running,
                  })}
                </Badge>
              )}
              {sessionStats.awaiting > 0 && (
                <Badge
                  variant="outline"
                  className="h-5 gap-1 border-amber-500/40 px-1.5 text-[11px] font-normal text-amber-600 dark:text-amber-400"
                >
                  <span
                    className="size-1.5 rounded-full bg-amber-500"
                    aria-hidden
                  />
                  {t(
                    "project.sidebar.awaitingCount",
                    "{{count}} 个对话等待确认",
                    { count: sessionStats.awaiting },
                  )}
                </Badge>
              )}
            </div>
          )}

          {sessionStats.recent.length === 0 ? (
            <div className="mt-2 text-xs text-muted-foreground">
              {t("project.sidebar.ungroupedEmpty", "暂无对话")}
            </div>
          ) : (
            <div className="mt-2 space-y-0.5">
              {sessionStats.recent.map((thread) => {
                const title =
                  formatThreadTitle(thread.title) ||
                  t("chat.newChat", "新对话");
                const ageLabel = formatCompactRelativeAge(
                  thread.last_active,
                  t,
                  timeZone,
                );
                const isActive = thread.thread_id === activeThreadId;
                return (
                  <button
                    key={thread.thread_id}
                    type="button"
                    onClick={() => onSelectThread(thread)}
                    className={cn(
                      "flex w-full cursor-pointer items-center gap-2 rounded-lg border-0 px-2 py-1.5 text-left text-xs transition-colors",
                      isActive
                        ? "bg-accent font-medium text-foreground"
                        : "bg-transparent text-muted-foreground hover:bg-accent/60 hover:text-foreground",
                    )}
                  >
                    {thread.turn_active ? (
                      <Loader2
                        className="size-3 shrink-0 animate-spin text-primary"
                        aria-hidden
                      />
                    ) : thread.awaiting_user ? (
                      <span
                        className="size-1.5 shrink-0 rounded-full bg-amber-500"
                        aria-hidden
                      />
                    ) : (
                      <MessageSquare
                        className="size-3 shrink-0 opacity-70"
                        aria-hidden
                      />
                    )}
                    <span className="min-w-0 flex-1 truncate">{title}</span>
                    {ageLabel && (
                      <span className="shrink-0 text-[10px] opacity-70 tabular-nums">
                        {ageLabel}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </aside>
  );
}
