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
  Check,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  FolderPlus,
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
  loading?: boolean;
  expandedIds: string[];
  expandedBotIds?: string[];
  botsSectionExpanded?: boolean;
  ungroupedExpanded: boolean;
  projectsSectionExpanded?: boolean;
  sidebarView?: ProjectSidebarView;
  isNewChatRoute?: boolean;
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
  onAddWorkspace: () => void;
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
  loading = false,
  expandedIds,
  expandedBotIds = [],
  botsSectionExpanded = true,
  ungroupedExpanded,
  projectsSectionExpanded = true,
  sidebarView = "projects",
  isNewChatRoute = false,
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
  onAddWorkspace,
  onEditWorkspace,
  onRemoveWorkspace,
  onTogglePinWorkspace,
  onMoveWorkspaceOrder,
  onNewChatInWorkspace,
  onOpenWorkspaceFiles,
  onSelectThread,
  onRenameThread,
  onPinThread,
  onDeleteThread,
  onNavigate,
  onNewUngroupedChat,
}: ProjectSidebarProps) {
  const { t } = useTranslation();
  const isMac = isMacPlatform();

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
          item.key === "chat"
            ? { ...item, key: "projects", path: "/projects" }
            : item,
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

  const { computeLimit, toggleGroupReveal } = useSidebarGroupReveal({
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
          className={cn(
            "flex h-11 shrink-0 items-center gap-0.5 px-2",
            !isMobile && DESKTOP_DRAG_REGION_CLASS,
          )}
          style={
            !isMobile && reserveTrafficLightBand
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
                      aria-label={t("project.sidebar.search", "搜索")}
                      className="size-7 rounded-md text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
                    >
                      <Search className="size-3.5" />
                    </Button>
                  }
                />
                <TooltipContent side="bottom">
                  {t("project.sidebar.search", "搜索")}
                  {!isMobile && (
                    <span className="ml-1.5 opacity-60">{searchShortcut}</span>
                  )}
                </TooltipContent>
              </Tooltip>
            )}
          </div>
        </div>

        {/* Primary Quick Actions */}
        <ProjectSidebarPrimaryNav
          isNewChatRoute={isNewChatRoute}
          onNewPrimaryChat={onNewPrimaryChat}
          onNewUngroupedChat={onNewUngroupedChat}
        />

        {/* Scrollable Folder-Grouped Tree or Activity Feed */}
        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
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
              onDeleteThread={onDeleteThread}
            />
          ) : (
            <>
              {/* Bot (Expert) Section above Projects */}
              {botAgents.length > 0 && (
                <Collapsible
                  open={botsSectionExpanded}
                  onOpenChange={() => onToggleBotsSectionExpand?.()}
                  className="mb-2"
                  data-testid="project-bots-section"
                >
                  <div className="group/section sticky top-0 z-1 flex h-8 cursor-pointer items-center justify-between bg-sidebar px-1.5">
                    <CollapsibleTrigger className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-1 border-0 bg-transparent p-0 text-left text-[11px] font-medium text-muted-foreground after:absolute after:inset-0 after:content-[''] hover:text-foreground">
                      <span>{t("project.sidebar.botsSection", "Bot")}</span>
                      <ChevronRight
                        aria-hidden
                        className={cn(
                          "size-3 opacity-0 transition-[opacity,transform] group-hover/section:opacity-100",
                          botsSectionExpanded && "rotate-90",
                        )}
                      />
                    </CollapsibleTrigger>
                  </div>
                  <CollapsibleContent className="space-y-0.5">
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
                          onDeleteThread={onDeleteThread}
                        />
                      );
                    })}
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
                <div className="group/section sticky top-0 z-1 flex h-8 cursor-pointer items-center justify-between bg-sidebar px-1.5">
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

                    <Tooltip>
                      <TooltipTrigger
                        render={
                          <button
                            type="button"
                            onClick={onAddWorkspace}
                            aria-label={t(
                              "project.sidebar.addWorkspace",
                              "添加项目",
                            )}
                            className={iconBtnClass}
                          >
                            <FolderPlus className="size-3.5" />
                          </button>
                        }
                      />
                      <TooltipContent side="top">
                        {t("project.sidebar.addWorkspace", "添加项目")}
                      </TooltipContent>
                    </Tooltip>
                  </div>
                </div>

                <CollapsibleContent>
                  <div className="space-y-0.5">
                    {loading && workspaces.length === 0 ? (
                      <div className="px-2 py-4 text-xs text-muted-foreground">
                        {t("common.loading", "加载中…")}
                      </div>
                    ) : workspaces.length === 0 ? (
                      <button
                        type="button"
                        onClick={onAddWorkspace}
                        className="group/empty flex w-full cursor-pointer items-start gap-2.5 rounded-lg border border-dashed border-border/45 bg-transparent px-2.5 py-2 text-left transition-colors hover:border-border/60 hover:bg-sidebar-accent/50 dark:border-white/7 dark:hover:border-white/12"
                      >
                        <FolderPlus className="mt-0.5 size-4 shrink-0 text-muted-foreground group-hover/empty:text-foreground" />
                        <span className="min-w-0 flex-1">
                          <span className="block text-[13px] text-sidebar-foreground/90 group-hover/empty:text-foreground">
                            {t("project.sidebar.addFolder", "打开项目文件夹")}
                          </span>
                          <span className="mt-0.5 block text-[11px] leading-4 text-muted-foreground">
                            {t(
                              "project.sidebar.emptyHint",
                              "暂无项目，添加一个文件夹开始。",
                            )}
                          </span>
                        </span>
                      </button>
                    ) : (
                      workspaces.map((ws, index) => {
                        const defaultExpert = ws.default_agent_id
                          ? (agentNameById.get(ws.default_agent_id) ??
                            ws.default_agent_id)
                          : null;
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
                            defaultExpert={defaultExpert}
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
                            onOpenWorkspaceFiles={onOpenWorkspaceFiles}
                            onSelectThread={onSelectThread}
                            onRenameThread={onRenameThread}
                            onPinThread={onPinThread}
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
                      onDeleteThread={onDeleteThread}
                    />
                  </div>
                </CollapsibleContent>
              </Collapsible>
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
