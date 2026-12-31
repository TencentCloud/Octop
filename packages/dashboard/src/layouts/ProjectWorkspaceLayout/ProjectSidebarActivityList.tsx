import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import {
  Menu,
  MenuContent,
  MenuItem,
  MenuSeparator,
  MenuTrigger,
  cn,
} from "@octop/ui";
import {
  Loader2,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  Trash2,
} from "lucide-react";
import {
  isProjectRuntimeId,
  type WorkspaceThreadItem,
  type WorkspaceTreeItem,
} from "../../api/modules/workspaces";
import { useServerTimezone } from "../../hooks/useServerTimezone";
import { formatThreadTitle } from "../../pages/Chat/utils/threadTitle";
import { formatCompactRelativeAge } from "./relativeAge";

interface ActivityEntry {
  thread: WorkspaceThreadItem;
  workspaceTitle: string;
}

interface ProjectSidebarActivityListProps {
  workspaces: WorkspaceTreeItem[];
  agentThreads?: Record<string, WorkspaceThreadItem[]>;
  ungroupedThreads: WorkspaceThreadItem[];
  activeThreadId: string | null;
  agentNameById: Map<string, string>;
  onSelectThread: (thread: WorkspaceThreadItem) => void;
  onRenameThread?: (thread: WorkspaceThreadItem, title: string) => void;
  onPinThread?: (thread: WorkspaceThreadItem, pinned: boolean) => void;
  onDeleteThread?: (thread: WorkspaceThreadItem) => void;
}

const RECENT_LIMIT = 40;

export function ProjectSidebarActivityList({
  workspaces,
  agentThreads = {},
  ungroupedThreads,
  activeThreadId,
  agentNameById,
  onSelectThread,
  onRenameThread,
  onPinThread,
  onDeleteThread,
}: ProjectSidebarActivityListProps) {
  const { t } = useTranslation();
  const timeZone = useServerTimezone();
  const ungroupedLabel = t("project.sidebar.ungroupedTitle", "无项目");

  const groups = useMemo(() => {
    const running: ActivityEntry[] = [];
    const awaiting: ActivityEntry[] = [];
    const recent: ActivityEntry[] = [];
    const seen = new Set<string>();

    const push = (thread: WorkspaceThreadItem, workspaceTitle: string) => {
      if (seen.has(thread.thread_id)) return;
      seen.add(thread.thread_id);
      if (thread.turn_active) {
        running.push({ thread, workspaceTitle });
      } else if (thread.awaiting_user) {
        awaiting.push({ thread, workspaceTitle });
      } else {
        recent.push({ thread, workspaceTitle });
      }
    };

    for (const ws of workspaces) {
      for (const thread of ws.threads) {
        push(thread, ws.title);
      }
    }
    for (const [agentId, threads] of Object.entries(agentThreads)) {
      const botName = agentNameById.get(agentId) || agentId;
      for (const thread of threads) {
        push(thread, botName);
      }
    }
    for (const thread of ungroupedThreads) {
      push(thread, ungroupedLabel);
    }

    const byRecent = (a: ActivityEntry, b: ActivityEntry) =>
      (b.thread.last_active ?? 0) - (a.thread.last_active ?? 0);
    running.sort(byRecent);
    awaiting.sort(byRecent);
    recent.sort(byRecent);

    const out: Array<{
      key: "running" | "awaiting" | "recent";
      label: string;
      items: ActivityEntry[];
    }> = [];
    if (running.length > 0) {
      out.push({
        key: "running",
        label: t("project.sidebar.activityRunning", "运行中"),
        items: running,
      });
    }
    if (awaiting.length > 0) {
      out.push({
        key: "awaiting",
        label: t("project.sidebar.activityAwaiting", "等待确认"),
        items: awaiting,
      });
    }
    if (recent.length > 0) {
      out.push({
        key: "recent",
        label: t("project.sidebar.activityRecent", "最近对话"),
        items: recent.slice(0, RECENT_LIMIT),
      });
    }
    return out;
  }, [
    agentNameById,
    agentThreads,
    t,
    ungroupedLabel,
    ungroupedThreads,
    workspaces,
  ]);

  const hasMenu = Boolean(onRenameThread || onPinThread || onDeleteThread);

  if (groups.length === 0) {
    return (
      <div
        data-testid="project-activity-empty"
        className="px-2 py-8 text-center text-xs text-muted-foreground"
      >
        {t("project.sidebar.activityEmpty", "暂无活动记录")}
      </div>
    );
  }

  return (
    <div data-testid="project-activity-list" className="space-y-3">
      {groups.map((group) => (
        <section key={group.key}>
          <div className="sticky top-0 z-2 flex h-7 items-center gap-1.5 bg-sidebar px-1.5 text-[11px] font-medium text-muted-foreground">
            <span>{group.label}</span>
            <span className="text-muted-foreground/60 tabular-nums">
              {group.items.length}
            </span>
          </div>
          <div className="mt-0.5 space-y-0.5">
            {group.items.map(({ thread, workspaceTitle }) => {
              const active = activeThreadId === thread.thread_id;
              const title =
                formatThreadTitle(thread.title) || t("chat.newChat", "新对话");
              const ageLabel = formatCompactRelativeAge(
                thread.last_active,
                t,
                timeZone,
              );
              const expertName = isProjectRuntimeId(thread.agent_id)
                ? null
                : agentNameById.get(thread.agent_id) || thread.agent_id;

              return (
                <div
                  key={thread.thread_id}
                  className={cn(
                    "group/activity relative flex cursor-pointer items-start gap-2 rounded-lg px-2 py-1.5 transition-colors",
                    active
                      ? "bg-sidebar-accent text-foreground"
                      : "text-sidebar-foreground/90 hover:bg-sidebar-accent/60 hover:text-foreground",
                  )}
                >
                  <button
                    type="button"
                    onClick={() => onSelectThread(thread)}
                    className="flex min-w-0 flex-1 cursor-pointer items-start gap-2 border-0 bg-transparent p-0 text-left text-inherit after:absolute after:inset-0 after:rounded-lg after:content-['']"
                  >
                    <span className="mt-0.5 flex size-3.5 shrink-0 items-center justify-center">
                      {thread.turn_active ? (
                        <Loader2
                          className="size-3.5 animate-spin text-primary"
                          aria-label={t(
                            "project.thread.statusRunning",
                            "运行中",
                          )}
                        />
                      ) : thread.awaiting_user ? (
                        <span
                          className="relative flex size-3 items-center justify-center"
                          aria-label={t(
                            "project.thread.statusAwaiting",
                            "等待你确认",
                          )}
                        >
                          <span className="absolute size-2 animate-ping rounded-full bg-amber-500/50" />
                          <span className="size-1.5 rounded-full bg-amber-500" />
                        </span>
                      ) : (
                        <MessageSquare
                          className="size-3.5 text-muted-foreground/75"
                          aria-hidden
                        />
                      )}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span
                          className={cn(
                            "min-w-0 flex-1 truncate text-[13px]",
                            active ? "font-medium" : "font-normal",
                          )}
                        >
                          {title}
                        </span>
                      </span>
                      <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">
                        {workspaceTitle}
                      </span>
                    </span>
                  </button>

                  <div className="pointer-events-none relative z-1 mt-0.5 flex shrink-0 items-center">
                    {ageLabel && (
                      <span
                        className={cn(
                          "text-[11px] text-muted-foreground/70 tabular-nums",
                          hasMenu &&
                            "group-has-focus-visible/activity:hidden group-hover/activity:hidden group-has-data-popup-open/activity:hidden",
                        )}
                      >
                        {ageLabel}
                      </span>
                    )}
                    {hasMenu && (
                      <div className="hidden items-center gap-0.5 group-has-focus-visible/activity:flex group-hover/activity:flex group-has-data-popup-open/activity:flex">
                        {onPinThread && (
                          <button
                            type="button"
                            aria-label={
                              thread.pinned
                                ? t("chat.unpinSession", "取消置顶")
                                : t("chat.pinSession", "置顶对话")
                            }
                            onClick={(e) => {
                              e.stopPropagation();
                              onPinThread(thread, !thread.pinned);
                            }}
                            className="pointer-events-auto inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded border-0 bg-transparent p-0 text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
                          >
                            {thread.pinned ? (
                              <PinOff className="size-3.5" />
                            ) : (
                              <Pin className="size-3.5" />
                            )}
                          </button>
                        )}
                        <Menu>
                          <MenuTrigger
                            render={
                              <button
                                type="button"
                                aria-label={t("common.more", "更多")}
                                onClick={(e) => e.stopPropagation()}
                                className="pointer-events-auto inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded border-0 bg-transparent p-0 text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
                              >
                                <MoreHorizontal className="size-3.5" />
                              </button>
                            }
                          />
                          <MenuContent align="end" className="w-40">
                            {expertName && (
                              <>
                                <div className="px-2 py-1 text-[10px] text-muted-foreground">
                                  {expertName}
                                </div>
                                <MenuSeparator />
                              </>
                            )}
                            {onRenameThread && (
                              <MenuItem
                                onClick={() => {
                                  const next = window.prompt(
                                    t("chat.renameSession", "重命名对话"),
                                    title,
                                  );
                                  if (next && next.trim()) {
                                    onRenameThread(thread, next.trim());
                                  }
                                }}
                              >
                                <Pencil className="mr-2 size-3.5" />
                                {t("common.rename", "重命名")}
                              </MenuItem>
                            )}
                            {onPinThread && (
                              <MenuItem
                                onClick={() =>
                                  onPinThread(thread, !thread.pinned)
                                }
                              >
                                {thread.pinned ? (
                                  <>
                                    <PinOff className="mr-2 size-3.5" />
                                    {t("chat.unpinSession", "取消置顶")}
                                  </>
                                ) : (
                                  <>
                                    <Pin className="mr-2 size-3.5" />
                                    {t("chat.pinSession", "置顶对话")}
                                  </>
                                )}
                              </MenuItem>
                            )}
                            {onDeleteThread && (
                              <>
                                <MenuSeparator />
                                <MenuItem
                                  className="text-destructive focus:text-destructive"
                                  onClick={() => onDeleteThread(thread)}
                                >
                                  <Trash2 className="mr-2 size-3.5" />
                                  {t("common.delete", "删除")}
                                </MenuItem>
                              </>
                            )}
                          </MenuContent>
                        </Menu>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
