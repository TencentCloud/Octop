import { cn } from "@octop/ui";
import { ChevronDown, ChevronRight, Plus } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { WorkspaceThreadItem } from "../../api/modules/workspaces";
import type { OctopAgent } from "../../context/AgentContext";
import { ExpertIcon } from "../../components/iconForName";
import { useServerTimezone } from "../../hooks/useServerTimezone";
import { formatThreadTitle } from "../../pages/Chat/utils/threadTitle";
import { ProjectSidebarThreadRow } from "./ProjectSidebarThreadRow";
import { formatCompactRelativeAge } from "./relativeAge";

interface ProjectSidebarBotGroupProps {
  agent: OctopAgent;
  threads: WorkspaceThreadItem[];
  isExpanded: boolean;
  active: boolean;
  activeThreadId: string | null;
  onToggleExpand: (agentId: string) => void;
  onNewChatWithBot: (agent: OctopAgent) => void;
  onSelectThread: (thread: WorkspaceThreadItem) => void;
  onRenameThread?: (thread: WorkspaceThreadItem, title: string) => void;
  onPinThread?: (thread: WorkspaceThreadItem, pinned: boolean) => void;
  onDeleteThread?: (thread: WorkspaceThreadItem) => void;
}

export function ProjectSidebarBotGroup({
  agent,
  threads,
  isExpanded,
  active,
  activeThreadId,
  onToggleExpand,
  onNewChatWithBot,
  onSelectThread,
  onRenameThread,
  onPinThread,
  onDeleteThread,
}: ProjectSidebarBotGroupProps) {
  const { t } = useTranslation();
  const timeZone = useServerTimezone();

  const latestThread = threads[0] ?? null;
  const latestTitle = latestThread
    ? formatThreadTitle(latestThread.title) || t("chat.newChat", "新对话")
    : "";
  const latestAge = latestThread
    ? formatCompactRelativeAge(latestThread.last_active, t, timeZone)
    : "";

  const hasRunning = threads.some((th) => th.turn_active);
  const hasAwaiting = threads.some((th) => th.awaiting_user);

  const handleRowClick = () => {
    if (threads.length > 0) {
      onToggleExpand(agent.agent_id);
    } else {
      onNewChatWithBot(agent);
    }
  };

  return (
    <div data-testid={`bot-group-${agent.agent_id}`} className="rounded-md">
      <div
        className={cn(
          "group/bot relative flex h-11 items-center gap-2 rounded-md px-1.5 transition-colors",
          active && !activeThreadId
            ? "bg-sidebar-accent/70 text-foreground"
            : active
              ? "bg-sidebar-accent/40 text-foreground"
              : "text-sidebar-foreground/90 hover:bg-sidebar-accent/55 hover:text-foreground",
        )}
      >
        <button
          type="button"
          onClick={handleRowClick}
          aria-expanded={threads.length > 0 ? isExpanded : undefined}
          className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2 border-0 bg-transparent p-0 text-left"
        >
          <div className="relative flex size-7 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-sidebar-accent/75">
            <ExpertIcon
              iconUrl={agent.icon_url}
              iconName={agent.icon_name}
              size={18}
            />
          </div>
          <div className="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="truncate text-[13px] leading-tight font-medium text-foreground">
                {agent.name}
              </span>
              {hasRunning ? (
                <span
                  className="size-1.5 shrink-0 animate-pulse rounded-full bg-primary"
                  aria-hidden
                />
              ) : hasAwaiting ? (
                <span
                  className="size-1.5 shrink-0 rounded-full bg-amber-500"
                  aria-hidden
                />
              ) : null}
            </div>
            <span className="truncate text-[11px] leading-tight text-muted-foreground/75">
              {latestTitle || t("project.sidebar.botIdleHint", "随时开始对话")}
            </span>
          </div>
        </button>

        <div className="flex h-8 shrink-0 flex-col items-end justify-center gap-0.5">
          <div className="flex h-4 items-center justify-end">
            {latestAge && (
              <span className="text-[11px] leading-none text-muted-foreground/70 tabular-nums group-has-focus-visible/bot:hidden group-hover/bot:hidden">
                {latestAge}
              </span>
            )}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onNewChatWithBot(agent);
              }}
              aria-label={`${t("project.sidebar.newChat", "新建对话")} - ${agent.name}`}
              title={`${t("project.sidebar.newChat", "新建对话")} - ${agent.name}`}
              className={cn(
                "size-4.5 cursor-pointer items-center justify-center rounded border-0 bg-transparent p-0 text-muted-foreground hover:bg-sidebar-accent hover:text-foreground",
                latestAge
                  ? "hidden group-has-focus-visible/bot:inline-flex group-hover/bot:inline-flex"
                  : "inline-flex opacity-0 group-has-focus-visible/bot:opacity-100 group-hover/bot:opacity-100",
              )}
            >
              <Plus className="size-3.5" />
            </button>
          </div>
          <div className="flex h-3.5 items-center justify-end">
            {threads.length > 0 && (
              <span className="inline-flex items-center gap-0.5 text-[10px] leading-none text-muted-foreground/70 tabular-nums">
                <span>{threads.length}</span>
                {isExpanded ? (
                  <ChevronDown className="size-3" aria-hidden />
                ) : (
                  <ChevronRight className="size-3" aria-hidden />
                )}
              </span>
            )}
          </div>
        </div>
      </div>

      {isExpanded && threads.length > 0 && (
        <div className="mt-0.5 ml-4 space-y-0.5 border-l border-sidebar-border/45 pl-2.5 dark:border-white/6">
          {threads.map((thread) => (
            <ProjectSidebarThreadRow
              key={thread.thread_id}
              thread={thread}
              active={activeThreadId === thread.thread_id}
              expertName={agent.name}
              locationLabel={null}
              onSelectThread={onSelectThread}
              onRenameThread={onRenameThread}
              onPinThread={onPinThread}
              onDeleteThread={onDeleteThread}
            />
          ))}
        </div>
      )}
    </div>
  );
}
