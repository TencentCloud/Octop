import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  cn,
} from "@octop/ui";
import { Loader2, Plus } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  isProjectRuntimeId,
  type WorkspaceThreadItem,
} from "../../api/modules/workspaces";
import { ProjectSidebarRevealButton } from "./ProjectSidebarRevealButton";
import { ProjectSidebarThreadList } from "./ProjectSidebarThreadList";
import { ProjectSidebarThreadRow } from "./ProjectSidebarThreadRow";

const CLOSED_FOLDER_PATH =
  "M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z";
const OPEN_FOLDER_PATH =
  "m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2";

interface ProjectSidebarUngroupedGroupProps {
  threads: WorkspaceThreadItem[];
  allThreads: WorkspaceThreadItem[];
  total: number;
  hasMore?: boolean;
  isExpanded: boolean;
  active?: boolean;
  activeThreadId: string | null;
  agentNameById: Map<string, string>;
  revealCollapsible?: boolean;
  revealExpanded?: boolean;
  revealHiddenCount?: number;
  revealHiddenIds?: Set<string>;
  onToggleReveal?: () => void;
  onToggleExpand: () => void;
  onNewChat?: () => void;
  onSelectThread: (thread: WorkspaceThreadItem) => void;
  onRenameThread?: (thread: WorkspaceThreadItem, title: string) => void;
  onPinThread?: (thread: WorkspaceThreadItem, pinned: boolean) => void;
  onArchiveThread?: (thread: WorkspaceThreadItem) => void;
  onDeleteThread?: (thread: WorkspaceThreadItem) => void;
}

export function ProjectSidebarUngroupedGroup({
  threads,
  allThreads,
  total,
  hasMore = false,
  isExpanded,
  active = false,
  activeThreadId,
  agentNameById,
  revealCollapsible = false,
  revealExpanded = false,
  revealHiddenCount = 0,
  revealHiddenIds,
  onToggleReveal,
  onToggleExpand,
  onNewChat,
  onSelectThread,
  onRenameThread,
  onPinThread,
  onArchiveThread,
  onDeleteThread,
}: ProjectSidebarUngroupedGroupProps) {
  const { t } = useTranslation();

  const runningCount = allThreads.filter((th) => th.turn_active).length;
  const awaitingCount = allThreads.filter(
    (th) => !th.turn_active && th.awaiting_user,
  ).length;
  const badgeCount = total > 0 ? total : allThreads.length;

  const collapsedIndicator = isExpanded ? null : runningCount > 0 ? (
    <span
      className="inline-flex items-center gap-1 text-[11px] text-primary tabular-nums"
      title={t("project.sidebar.runningCount", "{{count}} 个对话运行中", {
        count: runningCount,
      })}
    >
      <Loader2 className="size-3 animate-spin" aria-hidden />
      {runningCount > 1 ? runningCount : null}
    </span>
  ) : awaitingCount > 0 ? (
    <span
      className="inline-flex items-center gap-1 text-[11px] text-amber-600 tabular-nums dark:text-amber-400"
      title={t("project.sidebar.awaitingCount", "{{count}} 个对话等待确认", {
        count: awaitingCount,
      })}
    >
      <span className="size-1.5 rounded-full bg-amber-500" aria-hidden />
      {awaitingCount}
    </span>
  ) : badgeCount > 0 ? (
    <span className="text-[11px] text-muted-foreground/60 tabular-nums">
      {badgeCount}
    </span>
  ) : null;

  return (
    <Collapsible
      open={isExpanded}
      onOpenChange={onToggleExpand}
      data-testid="project-ungrouped-bucket"
      className="rounded-md"
    >
      <div
        className={cn(
          "group/ws relative flex h-8 cursor-pointer items-center gap-1 rounded-md px-1.5 text-[13px] transition-colors",
          active && !activeThreadId
            ? "bg-sidebar-accent/55 text-foreground"
            : "text-sidebar-foreground/90 hover:bg-sidebar-accent/45 hover:text-foreground",
        )}
      >
        <CollapsibleTrigger
          type="button"
          className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2 border-0 bg-transparent p-0 text-left after:absolute after:inset-0 after:rounded-md after:content-['']"
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden
            data-testid="project-ungrouped-folder-icon"
            className="size-4 shrink-0 text-muted-foreground"
          >
            <path
              d={isExpanded ? OPEN_FOLDER_PATH : CLOSED_FOLDER_PATH}
              strokeDasharray="3 2.2"
            />
          </svg>
          <span className="truncate font-medium">
            {t("project.sidebar.ungroupedTitle", "无项目")}
          </span>
        </CollapsibleTrigger>

        {collapsedIndicator && (
          <span
            className={cn(
              "pointer-events-none flex h-6 shrink-0 items-center pr-1",
              onNewChat &&
                "group-hover/ws:hidden group-has-focus-visible/ws:hidden",
            )}
          >
            {collapsedIndicator}
          </span>
        )}

        {onNewChat && (
          <div className="pointer-events-none relative z-1 hidden h-6 shrink-0 items-center gap-0.5 group-hover/ws:flex group-has-focus-visible/ws:flex">
            <Tooltip>
              <TooltipTrigger
                render={
                  <button
                    type="button"
                    onClick={onNewChat}
                    aria-label={t(
                      "project.sidebar.newUngroupedChat",
                      "新建对话",
                    )}
                    className="pointer-events-auto inline-flex size-5.5 cursor-pointer items-center justify-center rounded border-0 bg-transparent p-0 text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
                  >
                    <Plus className="size-3.5" />
                  </button>
                }
              />
              <TooltipContent side="top">
                {t("project.sidebar.newUngroupedChat", "新建对话")}
              </TooltipContent>
            </Tooltip>
          </div>
        )}
      </div>

      {(threads.length > 0 || !onNewChat) && (
        <CollapsibleContent>
          <div className="space-y-0.5 pt-0.5 pl-4">
            {threads.length === 0 ? (
              <div className="px-2 py-1 text-xs text-muted-foreground/80">
                {t("project.sidebar.ungroupedEmpty", "暂无对话")}
              </div>
            ) : (
              <>
                <ProjectSidebarThreadList
                  threads={threads}
                  revealExpanded={revealExpanded}
                  hiddenThreadIds={revealHiddenIds}
                  renderThread={(thread) => (
                    <ProjectSidebarThreadRow
                      key={thread.thread_id}
                      thread={thread}
                      active={activeThreadId === thread.thread_id}
                      expertName={
                        isProjectRuntimeId(thread.agent_id)
                          ? null
                          : agentNameById.get(thread.agent_id) ||
                            thread.agent_id
                      }
                      onSelectThread={onSelectThread}
                      onRenameThread={onRenameThread}
                      onPinThread={onPinThread}
                      onArchiveThread={onArchiveThread}
                      onDeleteThread={onDeleteThread}
                    />
                  )}
                />
                {revealCollapsible && onToggleReveal && (
                  <ProjectSidebarRevealButton
                    expanded={revealExpanded}
                    hiddenCount={revealHiddenCount}
                    onToggle={onToggleReveal}
                    testId="ungrouped-reveal"
                  />
                )}
                {hasMore && (
                  <div className="px-2 py-1 text-[11px] text-muted-foreground">
                    {t("project.sidebar.ungroupedMore", "仅显示最近 50 条对话")}
                  </div>
                )}
              </>
            )}
          </div>
        </CollapsibleContent>
      )}
    </Collapsible>
  );
}
