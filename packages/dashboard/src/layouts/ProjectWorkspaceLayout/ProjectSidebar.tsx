import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  cn,
} from "@octop/ui";
import {
  Archive,
  Check,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  PanelLeftClose,
  RefreshCw,
  Search,
  SlidersHorizontal,
} from "lucide-react";
import {
  isProjectRuntimeId,
  type WorkspaceThreadItem,
  type WorkspaceTreeItem,
} from "../../api/modules/workspaces";
import type { OctopUser } from "../../api/modules/auth";
import type { OctopAgent } from "../../context/AgentContext";
import { useTheme } from "../../context/ThemeContext";
import { useBranding, wordmark } from "../../context/branding";
import {
  DESKTOP_DRAG_REGION_CLASS,
  DESKTOP_NO_DRAG_CLASS,
  chromeStartPadValue,
} from "../../utils/desktopChrome";
import { isMacPlatform } from "../../utils/railShortcuts";
import { formatThreadTitle } from "../../pages/Chat/utils/threadTitle";
import { buildNavSections, type NavSection } from "../sidebarNav";
import { computeDistinguishingSuffixes } from "./pathSuffix";
import { useSidebarGroupReveal } from "./useSidebarGroupReveal";
import { ProjectSidebarActivityList } from "./ProjectSidebarActivityList";
import { ProjectSidebarBotGroup } from "./ProjectSidebarBotGroup";
import { ProjectSidebarFooter } from "./ProjectSidebarFooter";
import { ProjectSidebarPrimaryNav } from "./ProjectSidebarPrimaryNav";
import { ProjectSidebarUngroupedGroup } from "./ProjectSidebarUngroupedGroup";
import { ProjectSidebarWorkspaceGroup } from "./ProjectSidebarWorkspaceGroup";
import type { ProjectSidebarView, ProjectThreadSort } from "./types";

export interface ProjectSidebarProps {
  workspaces: WorkspaceTreeItem[];
  agentThreads?: Record<string, WorkspaceThreadItem[]>;
  ungroupedThreads: WorkspaceThreadItem[];
  ungroupedTotal: number;
  hasMoreUngrouped?: boolean;
  archivedTotal?: number;
  loading?: boolean;
  expandedIds: string[];
  expandedBotIds?: string[];
  botsSectionExpanded?: boolean;
  ungroupedExpanded: boolean;
  projectsSectionExpanded?: boolean;
  sidebarView?: ProjectSidebarView;
  isNewChatRoute?: boolean;
  newChatDraftScopeId?: string | null;
  threadSort?: ProjectThreadSort;
  onlyActiveThreads?: boolean;
  isMobile?: boolean;
  reserveTrafficLightBand?: boolean;
  activeWorkspaceId: string | null;
  activeAgentId?: string | null;
  activeThreadId: string | null;
  selectedNavKey?: string;
  agents: OctopAgent[];
  user: OctopUser | null;
  onUserChange?: (user: OctopUser) => void;
  mobileEnabled?: boolean;
  onToggleExpand: (workspaceId: string) => void;
  onToggleBotExpand?: (agentId: string) => void;
  onToggleBotsSectionExpand?: () => void;
  onNewChatWithBot?: (agent: OctopAgent) => void;
  onToggleUngroupedExpand: () => void;
  onToggleProjectsSectionExpand?: () => void;
  onToggleSidebarView?: () => void;
  onExpandAll?: () => void;
  onCollapseAll?: () => void;
  onThreadSortChange?: (sort: ProjectThreadSort) => void;
  onToggleOnlyActive?: () => void;
  onToggleCollapse?: () => void;
  onGoBack?: () => void;
  onGoForward?: () => void;
  onOpenSearch?: () => void;
  onNewPrimaryChat?: () => void;
  onRefresh?: () => void;
  onAddWorkspace?: () => void;
  onEditWorkspace: (workspace: WorkspaceTreeItem) => void;
  onRemoveWorkspace: (workspace: WorkspaceTreeItem) => void;
  onTogglePinWorkspace: (workspace: WorkspaceTreeItem) => void;
  onMoveWorkspaceOrder?: (
    workspaceId: string,
    direction: "up" | "down",
  ) => void;
  onNewChatInWorkspace: (workspace: WorkspaceTreeItem) => void;
  onOpenWorkspaceFiles: (workspace: WorkspaceTreeItem) => void;
  onSelectThread: (thread: WorkspaceThreadItem) => void;
  onRenameThread?: (thread: WorkspaceThreadItem, title: string) => void;
  onPinThread?: (thread: WorkspaceThreadItem, pinned: boolean) => void;
  onArchiveThread?: (thread: WorkspaceThreadItem) => void;
  onOpenArchived?: () => void;
  onDeleteThread?: (thread: WorkspaceThreadItem) => void;
  onNavigate?: (path: string) => void;
  onNewUngroupedChat?: () => void;
}

function sortAndFilterThreads(
  threads: WorkspaceThreadItem[],
  sort: ProjectThreadSort,
  onlyActive: boolean,
): WorkspaceThreadItem[] {
  const filtered = onlyActive
    ? threads.filter((th) => th.turn_active || th.awaiting_user || th.pinned)
    : threads;
  if (sort === "title") {
    return [...filtered].sort((a, b) => {
      if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
      const ta = formatThreadTitle(a.title) || "";
      const tb = formatThreadTitle(b.title) || "";
      return ta.localeCompare(tb);
    });
  }
  return [...filtered].sort((a, b) => {
    if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
    return (b.last_active ?? 0) - (a.last_active ?? 0);
  });
}

export default function ProjectSidebar({
  workspaces,
  agentThreads = {},
  ungroupedThreads,
  ungroupedTotal,
  hasMoreUngrouped = false,
  archivedTotal = 0,
  loading = false,
  expandedIds,
  expandedBotIds = [],
  botsSectionExpanded = true,
  ungroupedExpanded,
  projectsSectionExpanded = true,
  sidebarView = "projects",
  isNewChatRoute = false,
  newChatDraftScopeId,
  threadSort = "recent",
  onlyActiveThreads = false,
  isMobile = false,
  reserveTrafficLightBand = false,
  activeWorkspaceId,
  activeAgentId = null,
  activeThreadId,
  agents,
  user,
  onUserChange,
  mobileEnabled = false,
  onToggleExpand,
  onToggleBotExpand,
  onToggleBotsSectionExpand,
  onNewChatWithBot,
  onToggleUngroupedExpand,
  onToggleProjectsSectionExpand,
  onExpandAll,
  onCollapseAll,
  onThreadSortChange,
  onToggleOnlyActive,
  onToggleCollapse,
  onOpenSearch,
  onNewPrimaryChat,
  onRefresh,
  onEditWorkspace,
  onRemoveWorkspace,
  onTogglePinWorkspace,
  onMoveWorkspaceOrder,
  onNewChatInWorkspace,
  onOpenWorkspaceFiles,
  onSelectThread,
  onRenameThread,
  onPinThread,
  onArchiveThread,
  onOpenArchived,
  onDeleteThread,
  onNavigate,
  onNewUngroupedChat,
}: ProjectSidebarProps) {
  const { t } = useTranslation();
  const isMac = isMacPlatform();
  const isDark = useTheme((s) => s.isDark);
  const branding = useBranding();
  const wordmarkSrc = wordmark(branding, isDark);

  const suffixes = useMemo(
    () => computeDistinguishingSuffixes(workspaces.map((w) => w.path)),
    [workspaces],
  );

  const [filterPopoverOpen, setFilterPopoverOpen] = useState(false);

  const agentNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const a of agents) map.set(a.agent_id, a.name);
    return map;
  }, [agents]);

  const navSections = useMemo<NavSection[]>(
    () =>
      buildNavSections(user, { mobileEnabled }).map((section) => ({
        ...section,
        items: section.items.map((item) =>
          item.key === "chat" ? { ...item, path: "/session" } : item,
        ),
      })),
    [user, mobileEnabled],
  );

  const botAgents = useMemo(
    () => agents.filter((a) => !isProjectRuntimeId(a.agent_id)),
    [agents],
  );

  const filteredUngrouped = useMemo(
    () => sortAndFilterThreads(ungroupedThreads, threadSort, onlyActiveThreads),
    [onlyActiveThreads, threadSort, ungroupedThreads],
  );

  const sortedBotThreadsByAgent = useMemo(() => {
    const map = new Map<string, WorkspaceThreadItem[]>();
    for (const agent of botAgents) {
      map.set(
        agent.agent_id,
        sortAndFilterThreads(
          agentThreads[agent.agent_id] ?? [],
          threadSort,
          onlyActiveThreads,
        ),
      );
    }
    return map;
  }, [agentThreads, botAgents, onlyActiveThreads, threadSort]);

  const sortedWorkspaceThreadsById = useMemo(() => {
    const map = new Map<string, WorkspaceThreadItem[]>();
    for (const ws of workspaces) {
      map.set(
        ws.workspace_id,
        sortAndFilterThreads(ws.threads, threadSort, onlyActiveThreads),
      );
    }
    return map;
  }, [onlyActiveThreads, threadSort, workspaces]);

  const { computeLimit, toggleGroupReveal, draftKeys } = useSidebarGroupReveal({
    workspaces,
    botAgents,
    sortedWorkspaceThreadsById,
    sortedBotThreadsByAgent,
    filteredUngrouped,
    activeThreadId,
    onlyActiveThreads,
    expandedIds,
    expandedBotIds,
    botsSectionExpanded,
    ungroupedExpanded,
    projectsSectionExpanded,
    onToggleExpand,
    onToggleBotExpand,
    onToggleBotsSectionExpand,
    onToggleUngroupedExpand,
    onToggleProjectsSectionExpand,
  });

  const ungroupedLimit = computeLimit("ungrouped", filteredUngrouped);

  const allExpanded =
    ungroupedExpanded &&
    workspaces.every((ws) => expandedIds.includes(ws.workspace_id));

  const searchShortcut = isMac ? "⌘ K" : "Ctrl K";
  const iconBtnClass =
    "pointer-events-auto inline-flex size-6 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent p-0 text-muted-foreground hover:bg-sidebar-accent hover:text-foreground";

  return (
    <TooltipProvider delay={200}>
      <aside
        data-testid="project-sidebar"
        className="flex h-full min-h-0 w-full flex-col bg-sidebar text-sidebar-foreground"
      >
        {/* Top Window Chrome Row */}
        <div
          data-slot="project-sidebar-chrome-row"
          className={cn(
            "flex h-11 shrink-0 items-center gap-0.5 px-2",
            !isMobile && DESKTOP_DRAG_REGION_CLASS,
          )}
          style={
            isMobile
              ? {
                  height: "calc(2.75rem + env(safe-area-inset-top, 0px))",
                  paddingTop: "env(safe-area-inset-top, 0px)",
                }
              : reserveTrafficLightBand
                ? { paddingInlineStart: chromeStartPadValue(8) }
                : undefined
          }
        >
          {onToggleCollapse && !isMobile && (
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    onClick={onToggleCollapse}
                    aria-label={t("layout.collapseNav", "收起侧栏")}
                    className={cn(
                      "size-7 rounded-md text-muted-foreground hover:bg-sidebar-accent hover:text-foreground",
                      DESKTOP_NO_DRAG_CLASS,
                    )}
                  >
                    <PanelLeftClose className="size-4" />
                  </Button>
                }
              />
              <TooltipContent side="bottom">
                {t("layout.collapseNav", "收起侧栏")}
              </TooltipContent>
            </Tooltip>
          )}

          <div
            className={cn(
              "ml-auto flex shrink-0 items-center gap-0.5",
              !isMobile && DESKTOP_NO_DRAG_CLASS,
            )}
          >
            {onOpenSearch && (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={onOpenSearch}
                      aria-label={t(
                        "chat.globalSearch.trigger",
                        "搜索会话或文件",
                      )}
                      className="size-7 rounded-md text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
                    >
                      <Search className="size-3.5" />
                    </Button>
                  }
                />
                <TooltipContent side="bottom">
                  {t("chat.globalSearch.trigger", "搜索会话或文件")}
                  {!isMobile && (
                    <span className="ml-1.5 opacity-60">{searchShortcut}</span>
                  )}
                </TooltipContent>
              </Tooltip>
            )}
          </div>
        </div>

        {/* Brand Logo above New Chat */}
        <div
          data-slot="project-sidebar-brand-row"
          className="flex shrink-0 items-center px-4 pt-0.5 pb-2"
        >
          <img
            src={wordmarkSrc}
            alt="Octop"
            draggable={false}
            data-slot="project-sidebar-brand-logo"
            className="block h-8 w-auto min-w-0 max-w-full object-contain object-left select-none"
          />
        </div>

        {/* Primary Quick Actions */}
        <ProjectSidebarPrimaryNav
          isNewChatRoute={isNewChatRoute}
          hasDraft={Boolean(
            newChatDraftScopeId &&
            draftKeys.has(`${newChatDraftScopeId}:__new__`),
          )}
          onNewPrimaryChat={onNewPrimaryChat}
          onNewUngroupedChat={onNewUngroupedChat}
        />

        {/* Scrollable Folder-Grouped Tree or Activity Feed */}
        <div className="scroll-fade-b min-h-0 flex-1 overflow-y-auto px-2 pb-2">
          {sidebarView === "activity" ? (
            <ProjectSidebarActivityList
              workspaces={workspaces}
              agentThreads={agentThreads}
              ungroupedThreads={ungroupedThreads}
              activeThreadId={activeThreadId}
              agentNameById={agentNameById}
              onSelectThread={onSelectThread}
              onRenameThread={onRenameThread}
              onPinThread={onPinThread}
              onArchiveThread={onArchiveThread}
              onDeleteThread={onDeleteThread}
            />
          ) : (
            <>
              {/* Bot (Expert) Section above Projects */}
              {botAgents.length > 0 && (
                <Collapsible
                  open={botsSectionExpanded}
                  onOpenChange={() => onToggleBotsSectionExpand?.()}
                  data-testid="project-bots-section"
                >
                  <div className="group/section sticky top-0 z-2 flex h-8 cursor-pointer items-center justify-between bg-sidebar px-1.5">
                    <CollapsibleTrigger className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-1 border-0 bg-transparent p-0 text-left text-[11px] font-medium text-muted-foreground after:absolute after:inset-0 after:content-[''] hover:text-foreground">
                      <span>{t("project.sidebar.botsSection", "专家")}</span>
                      <ChevronRight
                        aria-hidden
                        className={cn(
                          "size-3 opacity-0 transition-[opacity,transform] group-hover/section:opacity-100",
                          botsSectionExpanded && "rotate-90",
                        )}
                      />
                    </CollapsibleTrigger>
                  </div>
                  <CollapsibleContent>
                    <div className="space-y-0.5 pb-2">
                      {botAgents.map((agent) => {
                        const botThreads =
                          sortedBotThreadsByAgent.get(agent.agent_id) ?? [];
                        const groupKey = `bot:${agent.agent_id}`;
                        const botLimit = computeLimit(groupKey, botThreads);
                        return (
                          <ProjectSidebarBotGroup
                            key={agent.agent_id}
                            agent={agent}
                            threads={
                              botLimit.collapsible
                                ? botThreads
                                : botLimit.visibleItems
                            }
                            isExpanded={expandedBotIds.includes(agent.agent_id)}
                            active={
                              !activeThreadId &&
                              activeAgentId === agent.agent_id &&
                              !activeWorkspaceId
                            }
                            activeThreadId={activeThreadId}
                            revealCollapsible={botLimit.collapsible}
                            revealExpanded={botLimit.isExpanded}
                            revealHiddenCount={botLimit.hiddenCount}
                            revealHiddenIds={botLimit.hiddenIds}
                            onToggleReveal={() =>
                              toggleGroupReveal(
                                groupKey,
                                botLimit.activeInCollapsibleTail,
                              )
                            }
                            onToggleExpand={(id) => onToggleBotExpand?.(id)}
                            onNewChatWithBot={(bot) => onNewChatWithBot?.(bot)}
                            onSelectThread={onSelectThread}
                            onRenameThread={onRenameThread}
                            onPinThread={onPinThread}
                            onArchiveThread={onArchiveThread}
                            onDeleteThread={onDeleteThread}
                          />
                        );
                      })}
                    </div>
                  </CollapsibleContent>
                </Collapsible>
              )}

              {/* Projects Section — one header carrying all list actions
                  (Antigravity「Projects」/ DSH「工作区」/ WorkBuddy「分组」). */}
              <Collapsible
                open={projectsSectionExpanded}
                onOpenChange={() => onToggleProjectsSectionExpand?.()}
                data-testid="project-projects-section"
              >
                <div className="group/section sticky top-0 z-2 flex h-8 cursor-pointer items-center justify-between bg-sidebar px-1.5">
                  <CollapsibleTrigger className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-1 border-0 bg-transparent p-0 text-left text-[11px] font-medium text-muted-foreground after:absolute after:inset-0 after:content-[''] hover:text-foreground">
                    <span>{t("project.sidebar.projectsSection", "项目")}</span>
                    <ChevronRight
                      aria-hidden
                      className={cn(
                        "size-3 opacity-0 transition-[opacity,transform] group-hover/section:opacity-100",
                        projectsSectionExpanded && "rotate-90",
                      )}
                    />
                  </CollapsibleTrigger>
                  <div
                    data-testid="project-section-actions"
                    className={cn(
                      "pointer-events-none relative z-1 flex items-center gap-0.5 transition-opacity",
                      !isMobile &&
                        !filterPopoverOpen &&
                        "opacity-0 group-hover/section:opacity-100 group-focus-within/section:opacity-100",
                    )}
                  >
                    {(onExpandAll || onCollapseAll) && (
                      <Tooltip>
                        <TooltipTrigger
                          render={
                            <button
                              type="button"
                              onClick={() =>
                                allExpanded
                                  ? onCollapseAll?.()
                                  : onExpandAll?.()
                              }
                              aria-label={
                                allExpanded
                                  ? t("project.sidebar.collapseAll", "收起全部")
                                  : t("project.sidebar.expandAll", "展开全部")
                              }
                              className={iconBtnClass}
                            >
                              {allExpanded ? (
                                <ChevronsDownUp className="size-3.5" />
                              ) : (
                                <ChevronsUpDown className="size-3.5" />
                              )}
                            </button>
                          }
                        />
                        <TooltipContent side="top">
                          {allExpanded
                            ? t("project.sidebar.collapseAll", "收起全部")
                            : t("project.sidebar.expandAll", "展开全部")}
                        </TooltipContent>
                      </Tooltip>
                    )}

                    {(onThreadSortChange ||
                      onToggleOnlyActive ||
                      onRefresh) && (
                      <Popover
                        open={filterPopoverOpen}
                        onOpenChange={setFilterPopoverOpen}
                      >
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <PopoverTrigger
                                render={
                                  <button
                                    type="button"
                                    aria-label={t(
                                      "project.sidebar.filterAndSort",
                                      "筛选和排序",
                                    )}
                                    className={cn(
                                      iconBtnClass,
                                      (onlyActiveThreads ||
                                        threadSort !== "recent") &&
                                        "text-foreground",
                                    )}
                                  >
                                    <SlidersHorizontal className="size-3.5" />
                                  </button>
                                }
                              />
                            }
                          />
                          <TooltipContent side="top">
                            {t("project.sidebar.filterAndSort", "筛选和排序")}
                          </TooltipContent>
                        </Tooltip>
                        <PopoverContent
                          align="end"
                          side="bottom"
                          className="w-44 p-1"
                        >
                          {onThreadSortChange && (
                            <>
                              <button
                                type="button"
                                onClick={() => onThreadSortChange("recent")}
                                className="flex w-full cursor-pointer items-center justify-between rounded-md border-0 bg-transparent px-2 py-1.5 text-left text-xs text-foreground hover:bg-accent"
                              >
                                <span>
                                  {t(
                                    "project.sidebar.sortRecent",
                                    "按最近活跃",
                                  )}
                                </span>
                                {threadSort === "recent" && (
                                  <Check className="size-3.5 text-primary" />
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => onThreadSortChange("title")}
                                className="flex w-full cursor-pointer items-center justify-between rounded-md border-0 bg-transparent px-2 py-1.5 text-left text-xs text-foreground hover:bg-accent"
                              >
                                <span>
                                  {t("project.sidebar.sortTitle", "按标题")}
                                </span>
                                {threadSort === "title" && (
                                  <Check className="size-3.5 text-primary" />
                                )}
                              </button>
                            </>
                          )}
                          {onToggleOnlyActive && (
                            <button
                              type="button"
                              onClick={onToggleOnlyActive}
                              className="mt-0.5 flex w-full cursor-pointer items-center justify-between rounded-md border-0 border-t border-border/40 bg-transparent px-2 py-1.5 text-left text-xs text-foreground hover:bg-accent dark:border-white/6"
                            >
                              <span>
                                {t(
                                  "project.sidebar.onlyActive",
                                  "仅显示活跃/置顶",
                                )}
                              </span>
                              {onlyActiveThreads && (
                                <Check className="size-3.5 text-primary" />
                              )}
                            </button>
                          )}
                          {onOpenArchived && (
                            <button
                              type="button"
                              onClick={() => {
                                setFilterPopoverOpen(false);
                                onOpenArchived();
                              }}
                              className="mt-0.5 flex w-full cursor-pointer items-center justify-between rounded-md border-0 border-t border-border/40 bg-transparent px-2 py-1.5 text-left text-xs text-foreground hover:bg-accent dark:border-white/6"
                            >
                              <span className="flex items-center gap-2">
                                <Archive className="size-3.5 text-muted-foreground" />
                                <span>
                                  {t("project.sidebar.archived", "已归档")}
                                </span>
                              </span>
                              {archivedTotal > 0 && (
                                <span className="text-[11px] text-muted-foreground tabular-nums">
                                  {archivedTotal}
                                </span>
                              )}
                            </button>
                          )}
                          {onRefresh && (
                            <button
                              type="button"
                              onClick={onRefresh}
                              className="mt-0.5 flex w-full cursor-pointer items-center gap-2 rounded-md border-0 border-t border-border/40 bg-transparent px-2 py-1.5 text-left text-xs text-foreground hover:bg-accent dark:border-white/6"
                            >
                              <RefreshCw className="size-3.5 text-muted-foreground" />
                              <span>
                                {t("project.sidebar.refreshList", "刷新列表")}
                              </span>
                            </button>
                          )}
                        </PopoverContent>
                      </Popover>
                    )}
                  </div>
                </div>

                <CollapsibleContent>
                  <div className="space-y-0.5">
                    {loading && workspaces.length === 0 ? (
                      <div className="px-2 py-4 text-xs text-muted-foreground">
                        {t("common.loading", "加载中…")}
                      </div>
                    ) : (
                      workspaces.map((ws, index) => {
                        const visibleThreads =
                          sortedWorkspaceThreadsById.get(ws.workspace_id) ?? [];
                        const groupKey = `workspace:${ws.workspace_id}`;
                        const wsLimit = computeLimit(groupKey, visibleThreads);
                        return (
                          <ProjectSidebarWorkspaceGroup
                            key={ws.workspace_id}
                            workspace={ws}
                            threads={
                              wsLimit.collapsible
                                ? visibleThreads
                                : wsLimit.visibleItems
                            }
                            isExpanded={expandedIds.includes(ws.workspace_id)}
                            active={
                              !activeThreadId &&
                              ws.workspace_id === activeWorkspaceId
                            }
                            suffix={suffixes.get(ws.path) ?? ""}
                            prevSamePin={
                              index > 0 &&
                              workspaces[index - 1].pinned === ws.pinned
                            }
                            nextSamePin={
                              index < workspaces.length - 1 &&
                              workspaces[index + 1].pinned === ws.pinned
                            }
                            activeThreadId={activeThreadId}
                            agentNameById={agentNameById}
                            revealCollapsible={wsLimit.collapsible}
                            revealExpanded={wsLimit.isExpanded}
                            revealHiddenCount={wsLimit.hiddenCount}
                            revealHiddenIds={wsLimit.hiddenIds}
                            onToggleReveal={() =>
                              toggleGroupReveal(
                                groupKey,
                                wsLimit.activeInCollapsibleTail,
                              )
                            }
                            onToggleExpand={onToggleExpand}
                            onEditWorkspace={onEditWorkspace}
                            onRemoveWorkspace={onRemoveWorkspace}
                            onTogglePinWorkspace={onTogglePinWorkspace}
                            onMoveWorkspaceOrder={onMoveWorkspaceOrder}
                            onNewChatInWorkspace={onNewChatInWorkspace}
                            hasDraft={
                              draftKeys.has(`${ws.workspace_id}:__new__`) ||
                              ws.threads.some((thread) =>
                                draftKeys.has(
                                  `${thread.agent_id}:${thread.thread_id}`,
                                ),
                              )
                            }
                            onOpenWorkspaceFiles={onOpenWorkspaceFiles}
                            onSelectThread={onSelectThread}
                            onRenameThread={onRenameThread}
                            onPinThread={onPinThread}
                            onArchiveThread={onArchiveThread}
                            onDeleteThread={onDeleteThread}
                          />
                        );
                      })
                    )}

                    <ProjectSidebarUngroupedGroup
                      threads={
                        ungroupedLimit.collapsible
                          ? filteredUngrouped
                          : ungroupedLimit.visibleItems
                      }
                      allThreads={ungroupedThreads}
                      total={ungroupedTotal}
                      hasMore={hasMoreUngrouped}
                      isExpanded={ungroupedExpanded}
                      active={
                        !activeThreadId &&
                        isNewChatRoute &&
                        !activeWorkspaceId &&
                        !activeAgentId
                      }
                      activeThreadId={activeThreadId}
                      agentNameById={agentNameById}
                      revealCollapsible={ungroupedLimit.collapsible}
                      revealExpanded={ungroupedLimit.isExpanded}
                      revealHiddenCount={ungroupedLimit.hiddenCount}
                      revealHiddenIds={ungroupedLimit.hiddenIds}
                      onToggleReveal={() =>
                        toggleGroupReveal(
                          "ungrouped",
                          ungroupedLimit.activeInCollapsibleTail,
                        )
                      }
                      onToggleExpand={onToggleUngroupedExpand}
                      onNewChat={onNewUngroupedChat}
                      onSelectThread={onSelectThread}
                      onRenameThread={onRenameThread}
                      onPinThread={onPinThread}
                      onArchiveThread={onArchiveThread}
                      onDeleteThread={onDeleteThread}
                    />
                  </div>
                </CollapsibleContent>
              </Collapsible>

              {onOpenArchived && archivedTotal > 0 && (
                <div className="pt-2">
                  <button
                    type="button"
                    data-testid="project-archived-entry"
                    onClick={onOpenArchived}
                    className="flex h-8 w-full cursor-pointer items-center gap-2 rounded-md border-0 bg-transparent px-2 text-left text-[12px] text-muted-foreground transition-colors hover:bg-sidebar-accent/45 hover:text-foreground"
                  >
                    <Archive className="size-3.5 shrink-0" aria-hidden />
                    <span className="min-w-0 flex-1 truncate">
                      {t("project.sidebar.archived", "已归档")}
                    </span>
                    <span className="shrink-0 text-[11px] tabular-nums opacity-70">
                      {archivedTotal}
                    </span>
                  </button>
                </div>
              )}
            </>
          )}
        </div>

        <ProjectSidebarFooter
          navSections={navSections}
          user={user}
          onUserChange={onUserChange}
          onNavigate={onNavigate}
        />
      </aside>
    </TooltipProvider>
  );
}
