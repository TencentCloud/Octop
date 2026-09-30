import { useCallback, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { Sheet, SheetClose, SheetContent, SheetTitle, cn } from "@octop/ui";
import { X } from "lucide-react";
import SessionList from "./SessionList";
import MinimalAgentSessionNav from "./MinimalAgentSessionNav";
import type { BatchDeleteSessions } from "./SessionBatchSelection";
import type { Session } from "../hooks/useSessions";
import type { OctopAgent } from "@/context/AgentContext";
import RailEdgeControl from "@/components/RailEdgeControl";
import { EXPAND_CHAT_RAIL_EVENT } from "../chatRailEvents";
import {
  isMacPlatform,
  railShortcutAria,
  railShortcutLabel,
} from "@/utils/railShortcuts";

interface ChatSidebarPanelProps {
  isMobile: boolean;
  sidebarOpen: boolean;
  sidebarWidth: number;
  isSidebarResizing?: boolean;
  sidebarElRef?: RefObject<HTMLDivElement | null>;
  agents: OctopAgent[];
  /** Owned experts that cannot chat yet — see ``SessionList.unreadyExperts``. */
  unreadyExperts?: number;
  sessions: Session[];
  activeThreadId: string | null;
  resolvedAgentId: string | null | undefined;
  sessionsHasMore: boolean;
  sessionsLoadingMore: boolean;
  onLoadMoreSessions: () => void;
  onFetchAllSessions: () => void;
  onRefreshSessions?: () => void | Promise<unknown>;
  onSelectSession: (sessionId: string, agentId: string) => void;
  onAgentSelect: (agentId: string) => void;
  /** Start a fresh chat from an expert row (classic + minimal). */
  onNewChatWithAgent: (agentId: string) => void;
  onDeleteSession: (
    id: string,
    compact: boolean,
  ) => void | Promise<boolean | null | void>;
  onBatchDeleteSessions: BatchDeleteSessions;
  onRenameSession: (id: string, name: string) => void;
  onPinSession: (id: string, pinned: boolean) => void;
  onForkSession: (id: string, agentId?: string | null) => void;
  onShareSession?: (id: string, agentId?: string | null) => void;
  forkDisabled?: boolean;
  forkDisabledHint?: string;
  onSidebarOpenChange: (open: boolean) => void;
  onSidebarResizeStart: (e: React.PointerEvent) => void;
  /** Mounted in MainLayout left rail (between app nav and content). */
  layoutRail?: boolean;
  /**
   * Minimal layout: render SessionList only inside the nav "records" pane
   * (no second rail chrome / mobile overlay).
   */
  navEmbedded?: boolean;
}

export default function ChatSidebarPanel({
  isMobile,
  sidebarOpen,
  sidebarWidth,
  isSidebarResizing = false,
  sidebarElRef,
  agents,
  unreadyExperts,
  sessions,
  activeThreadId,
  resolvedAgentId,
  sessionsHasMore,
  sessionsLoadingMore,
  onLoadMoreSessions,
  onFetchAllSessions,
  onRefreshSessions,
  onSelectSession,
  onAgentSelect,
  onNewChatWithAgent,
  onDeleteSession,
  onBatchDeleteSessions,
  onRenameSession,
  onPinSession,
  onForkSession,
  onShareSession,
  forkDisabled,
  forkDisabledHint,
  onSidebarOpenChange,
  onSidebarResizeStart,
  layoutRail = false,
  navEmbedded = false,
}: ChatSidebarPanelProps) {
  const { t } = useTranslation();

  const handleRailToggle = useCallback(() => {
    if (sidebarOpen) {
      onSidebarOpenChange(false);
      return;
    }
    // MainLayout may also expand the nav when both rails were collapsed.
    window.dispatchEvent(new Event(EXPAND_CHAT_RAIL_EVENT));
    onSidebarOpenChange(true);
  }, [onSidebarOpenChange, sidebarOpen]);

  const historyLabel = t(
    sidebarOpen ? "chat.collapseHistorySidebar" : "chat.expandHistorySidebar",
    sidebarOpen ? "收起对话历史" : "展开对话历史",
  );
  const historyHint = `${historyLabel} (${railShortcutLabel("toggle-history", isMacPlatform())})`;

  const sessionList = navEmbedded ? (
    <MinimalAgentSessionNav
      agents={agents}
      activeId={activeThreadId}
      activeAgentId={resolvedAgentId ?? null}
      activeSessions={sessions}
      onSelect={onSelectSession}
      onAgentSelect={onAgentSelect}
      onNewChat={onNewChatWithAgent}
      onDeleteActive={onDeleteSession}
      onBatchDelete={onBatchDeleteSessions}
      onRenameActive={onRenameSession}
      onPinActive={onPinSession}
      onFork={onForkSession}
      onShare={onShareSession}
      onRefreshSessions={onRefreshSessions}
      activeForkDisabled={forkDisabled}
      activeForkDisabledHint={forkDisabledHint}
    />
  ) : (
    <SessionList
      agents={agents}
      unreadyExperts={unreadyExperts}
      sessions={sessions}
      activeId={activeThreadId}
      activeAgentId={resolvedAgentId ?? null}
      hasMore={sessionsHasMore}
      loadingMore={sessionsLoadingMore}
      onLoadMore={onLoadMoreSessions}
      onFetchAllSessions={onFetchAllSessions}
      onRefreshSessions={onRefreshSessions}
      onSelect={onSelectSession}
      onAgentSelect={onAgentSelect}
      onNewChat={onNewChatWithAgent}
      onDelete={onDeleteSession}
      onBatchDelete={onBatchDeleteSessions}
      onRename={onRenameSession}
      onPin={onPinSession}
      onFork={onForkSession}
      onShare={onShareSession}
      activeForkDisabled={forkDisabled}
      activeForkDisabledHint={forkDisabledHint}
      headerEnd={
        isMobile ? (
          <SheetClose
            aria-label={t("common.close", "关闭")}
            className="inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-xs text-muted-foreground opacity-70 transition-opacity hover:opacity-100 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            <X className="size-4" />
          </SheetClose>
        ) : undefined
      }
    />
  );

  if (navEmbedded) {
    return (
      <div
        className="group/sidebar-embedded flex h-full min-h-0 w-full flex-col overflow-hidden bg-transparent"
        data-sidebar-embedded="true"
        data-testid="chat-nav-records"
      >
        {sessionList}
      </div>
    );
  }

  if (isMobile) {
    return (
      <Sheet open={sidebarOpen} onOpenChange={onSidebarOpenChange}>
        <SheetContent
          side="left"
          showClose={false}
          className="w-[min(300px,calc(100vw-32px))] gap-0 bg-sidebar p-0"
        >
          <SheetTitle className="sr-only">
            {t("chat.sessions", "会话列表")}
          </SheetTitle>
          <div
            ref={sidebarElRef}
            className="flex h-full flex-col overflow-hidden"
          >
            {sessionList}
          </div>
        </SheetContent>
      </Sheet>
    );
  }

  return (
    <div
      className={cn(
        "relative z-2 flex h-full shrink-0 bg-background px-4",
        layoutRail && "self-stretch bg-background p-0",
        !sidebarOpen &&
          (layoutRail
            ? "w-0 min-w-0 overflow-visible p-0"
            : "items-center pr-0 pl-2"),
      )}
    >
      <div
        ref={sidebarElRef}
        className={cn(
          "relative flex h-full w-62 min-w-62 flex-col overflow-hidden rounded-none border-0 border-r border-foreground/8 bg-background shadow-none transition-[width,min-width,opacity,border-color] duration-360 ease-(--octop-ease) hover:border-foreground/12 motion-reduce:transition-none",
          layoutRail &&
            "border-l border-l-foreground/8 border-r border-r-foreground/8",
          !sidebarOpen && "md:w-0 md:min-w-0 md:border-r-0 md:border-l-0",
          isSidebarResizing && "transition-none! will-change-[width,min-width]",
        )}
        style={
          sidebarOpen
            ? { width: sidebarWidth, minWidth: sidebarWidth }
            : undefined
        }
      >
        {sessionList}
      </div>

      {sidebarOpen && (
        <RailEdgeControl
          expanded
          onToggle={handleRailToggle}
          side="end"
          showLine
          placement="center"
          label={historyLabel}
          hint={historyHint}
          shortcut={railShortcutAria("toggle-history")}
          onResizeStart={onSidebarResizeStart}
          resizeLabel={t("chat.resizeSidebar", "调整侧栏宽度")}
        />
      )}
    </div>
  );
}
