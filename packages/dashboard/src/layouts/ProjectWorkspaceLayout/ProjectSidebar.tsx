import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import {
  Badge,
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
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronsDownUp,
  ChevronsUpDown,
  FolderPlus,
  PanelLeftClose,
  Plus,
  PlusCircle,
  RefreshCw,
  Search,
  SlidersHorizontal,
} from "lucide-react";
import type {
  WorkspaceThreadItem,
  WorkspaceTreeItem,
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
import { buildNavSections, navItemLabel, type NavSection } from "../sidebarNav";
import { computeDistinguishingSuffixes } from "./pathSuffix";
import { ProjectSidebarFooter } from "./ProjectSidebarFooter";
import { ProjectSidebarThreadRow } from "./ProjectSidebarThreadRow";
import { ProjectSidebarWorkspaceGroup } from "./ProjectSidebarWorkspaceGroup";
import type { ProjectThreadSort } from "./types";

export interface ProjectSidebarProps {
  workspaces: WorkspaceTreeItem[];
  ungroupedThreads: WorkspaceThreadItem[];
  ungroupedTotal: number;
  hasMoreUngrouped?: boolean;
  loading?: boolean;
  expandedIds: string[];
  ungroupedExpanded: boolean;
  projectsSectionExpanded?: boolean;
  threadSort?: ProjectThreadSort;
  onlyActiveThreads?: boolean;
  isMobile?: boolean;
  reserveTrafficLightBand?: boolean;
  activeWorkspaceId: string | null;
  activeThreadId: string | null;
  selectedNavKey?: string;
  agents: OctopAgent[];
  user: OctopUser | null;
  onUserChange?: (user: OctopUser) => void;
  mobileEnabled?: boolean;
  onToggleExpand: (workspaceId: string) => void;
  onToggleUngroupedExpand: () => void;
  onToggleProjectsSectionExpand?: () => void;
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

const PRIMARY_SHORTCUT_KEYS = [
  "experts",
  "tasks",
  "skill-packages",
  "personalization",
] as const;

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
  ungroupedThreads,
  ungroupedTotal,
  hasMoreUngrouped = false,
  loading = false,
  expandedIds,
  ungroupedExpanded,
  projectsSectionExpanded = true,
  threadSort = "recent",
  onlyActiveThreads = false,
  isMobile = false,
  reserveTrafficLightBand = false,
  activeWorkspaceId,
  activeThreadId,
  selectedNavKey,
  agents,
  user,
  onUserChange,
  mobileEnabled = false,
  onToggleExpand,
  onToggleUngroupedExpand,
  onToggleProjectsSectionExpand,
  onExpandAll,
  onCollapseAll,
  onThreadSortChange,
  onToggleOnlyActive,
  onToggleCollapse,
  onGoBack,
  onGoForward,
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

  const agentNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const a of agents) map.set(a.agent_id, a.name);
    return map;
  }, [agents]);

  const navSections = useMemo<NavSection[]>(
    () => buildNavSections(user, { mobileEnabled }),
    [user, mobileEnabled],
  );

  const quickNavItems = useMemo(() => {
    const byKey = new Map(
      navSections.flatMap((s) => s.items.map((item) => [item.key, item])),
    );
    const chosen: Array<(typeof navSections)[number]["items"][number]> = [];
    for (const key of PRIMARY_SHORTCUT_KEYS) {
      if (key === "personalization" && byKey.has("skill-packages")) continue;
      const found = byKey.get(key);
      if (found) chosen.push(found);
      if (chosen.length >= 3) break;
    }
    return chosen;
  }, [navSections]);

  const filteredUngrouped = useMemo(
    () => sortAndFilterThreads(ungroupedThreads, threadSort, onlyActiveThreads),
    [onlyActiveThreads, threadSort, ungroupedThreads],
  );

  const allExpanded =
    workspaces.length > 0 &&
    workspaces.every((ws) => expandedIds.includes(ws.workspace_id));

  const newChatShortcut = isMac ? "⌘ N" : "Alt N";
  const searchShortcut = isMac ? "⌘ K" : "Ctrl K";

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

          {!isMobile && onGoBack && (
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    onClick={onGoBack}
                    aria-label={t("project.sidebar.back", "后退")}
                    className={cn(
                      "size-7 rounded-md text-muted-foreground hover:bg-sidebar-accent hover:text-foreground",
                      DESKTOP_NO_DRAG_CLASS,
                    )}
                  >
                    <ArrowLeft className="size-3.5" />
                  </Button>
                }
              />
              <TooltipContent side="bottom">
                {t("project.sidebar.back", "后退")}
              </TooltipContent>
            </Tooltip>
          )}

          {!isMobile && onGoForward && (
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    onClick={onGoForward}
                    aria-label={t("project.sidebar.forward", "前进")}
                    className={cn(
                      "size-7 rounded-md text-muted-foreground hover:bg-sidebar-accent hover:text-foreground",
                      DESKTOP_NO_DRAG_CLASS,
                    )}
                  >
                    <ArrowRight className="size-3.5" />
                  </Button>
                }
              />
              <TooltipContent side="bottom">
                {t("project.sidebar.forward", "前进")}
              </TooltipContent>
            </Tooltip>
          )}
        </div>

        {/* Primary Quick Actions */}
        <div className="shrink-0 space-y-0.5 px-2 pb-2">
          <button
            type="button"
            onClick={() => onNewPrimaryChat?.() ?? onNewUngroupedChat?.()}
            className="flex h-8 w-full cursor-pointer items-center gap-2.5 rounded-lg border-0 bg-transparent px-2 text-left text-[13px] text-sidebar-foreground/90 transition-colors hover:bg-sidebar-accent/70 hover:text-foreground"
          >
            <PlusCircle className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate">
              {t("project.sidebar.newTask", "新建对话")}
            </span>
            {!isMobile && (
              <span className="shrink-0 text-[11px] text-muted-foreground/70">
                {newChatShortcut}
              </span>
            )}
          </button>

          {onOpenSearch && (
            <button
              type="button"
              onClick={onOpenSearch}
              className="flex h-8 w-full cursor-pointer items-center gap-2.5 rounded-lg border-0 bg-transparent px-2 text-left text-[13px] text-sidebar-foreground/90 transition-colors hover:bg-sidebar-accent/70 hover:text-foreground"
            >
              <Search className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate">
                {t("project.sidebar.search", "搜索")}
              </span>
              {!isMobile && (
                <span className="shrink-0 text-[11px] text-muted-foreground/70">
                  {searchShortcut}
                </span>
              )}
            </button>
          )}

          {quickNavItems.map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => onNavigate?.(item.path)}
              className={cn(
                "flex h-8 w-full cursor-pointer items-center gap-2.5 rounded-lg border-0 bg-transparent px-2 text-left text-[13px] transition-colors",
                selectedNavKey === item.key
                  ? "bg-sidebar-accent font-medium text-foreground"
                  : "text-sidebar-foreground/90 hover:bg-sidebar-accent/70 hover:text-foreground",
              )}
            >
              <span className="shrink-0 text-muted-foreground">
                {item.icon}
              </span>
              <span className="min-w-0 flex-1 truncate">
                {navItemLabel(item, t)}
              </span>
            </button>
          ))}
        </div>

        {/* Folder Tree Control Bar (strictly folder-grouped) */}
        <div className="mx-2 flex h-8 shrink-0 items-center justify-between border-t border-sidebar-border/60 pt-1">
          <span className="px-1 text-[11px] font-medium text-muted-foreground">
            {t("project.sidebar.workspacesTitle", "项目工作区")}
          </span>
          <div className="flex items-center gap-0.5">
            {(onExpandAll || onCollapseAll) && workspaces.length > 0 && (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <button
                      type="button"
                      onClick={() =>
                        allExpanded ? onCollapseAll?.() : onExpandAll?.()
                      }
                      aria-label={
                        allExpanded
                          ? t("project.sidebar.collapseAll", "收起全部")
                          : t("project.sidebar.expandAll", "展开全部")
                      }
                      className="inline-flex size-6 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent p-0 text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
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

            {(onThreadSortChange || onToggleOnlyActive) && (
              <Popover>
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
                              "inline-flex size-6 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent p-0 text-muted-foreground hover:bg-sidebar-accent hover:text-foreground",
                              (onlyActiveThreads || threadSort !== "recent") &&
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
                <PopoverContent align="end" side="bottom" className="w-44 p-1">
                  {onThreadSortChange && (
                    <>
                      <button
                        type="button"
                        onClick={() => onThreadSortChange("recent")}
                        className="flex w-full cursor-pointer items-center justify-between rounded-md border-0 bg-transparent px-2 py-1.5 text-left text-xs text-foreground hover:bg-accent"
                      >
                        <span>
                          {t("project.sidebar.sortRecent", "按最近活跃")}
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
                        <span>{t("project.sidebar.sortTitle", "按标题")}</span>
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
                      className="mt-0.5 flex w-full cursor-pointer items-center justify-between rounded-md border-0 border-t border-border/60 bg-transparent px-2 py-1.5 text-left text-xs text-foreground hover:bg-accent"
                    >
                      <span>
                        {t("project.sidebar.onlyActive", "仅显示活跃/置顶")}
                      </span>
                      {onlyActiveThreads && (
                        <Check className="size-3.5 text-primary" />
                      )}
                    </button>
                  )}
                </PopoverContent>
              </Popover>
            )}

            {onRefresh && (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <button
                      type="button"
                      onClick={onRefresh}
                      aria-label={t("common.refresh", "刷新")}
                      className="inline-flex size-6 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent p-0 text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
                    >
                      <RefreshCw className="size-3.5" />
                    </button>
                  }
                />
                <TooltipContent side="top">
                  {t("common.refresh", "刷新")}
                </TooltipContent>
              </Tooltip>
            )}
          </div>
        </div>

        {/* Scrollable Folder-Grouped Tree */}
        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
          {/* Projects Section */}
          <Collapsible
            open={projectsSectionExpanded}
            onOpenChange={() => onToggleProjectsSectionExpand?.()}
          >
            <div className="flex items-center justify-between px-1.5 pt-2 pb-1">
              <CollapsibleTrigger className="flex min-w-0 flex-1 cursor-pointer items-center gap-1 border-0 bg-transparent p-0 text-left text-[11px] font-medium text-muted-foreground hover:text-foreground">
                <span>{t("project.sidebar.projectsSection", "项目")}</span>
              </CollapsibleTrigger>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <button
                      type="button"
                      onClick={onAddWorkspace}
                      aria-label={t(
                        "project.sidebar.addWorkspace",
                        "添加工作区",
                      )}
                      className="inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded border-0 bg-transparent p-0 text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
                    >
                      <FolderPlus className="size-3.5" />
                    </button>
                  }
                />
                <TooltipContent side="top">
                  {t("project.sidebar.addWorkspace", "添加工作区")}
                </TooltipContent>
              </Tooltip>
            </div>

            <CollapsibleContent>
              {loading && workspaces.length === 0 ? (
                <div className="px-2 py-4 text-xs text-muted-foreground">
                  {t("common.loading", "加载中…")}
                </div>
              ) : workspaces.length === 0 ? (
                <div className="mx-1 my-1 rounded-xl border border-dashed border-border/70 bg-background/30 p-3 text-center">
                  <p className="text-xs text-muted-foreground">
                    {t(
                      "project.sidebar.emptyHint",
                      "还没有绑定本地工作区，添加一个项目文件夹开始协作。",
                    )}
                  </p>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={onAddWorkspace}
                    className="mt-2 h-7 gap-1 text-xs"
                  >
                    <FolderPlus className="size-3.5" />
                    {t("project.sidebar.addWorkspace", "添加工作区")}
                  </Button>
                </div>
              ) : (
                <div className="space-y-0.5">
                  {workspaces.map((ws, index) => {
                    const defaultExpert = ws.default_agent_id
                      ? (agentNameById.get(ws.default_agent_id) ??
                        ws.default_agent_id)
                      : null;
                    const visibleThreads = sortAndFilterThreads(
                      ws.threads,
                      threadSort,
                      onlyActiveThreads,
                    );
                    return (
                      <ProjectSidebarWorkspaceGroup
                        key={ws.workspace_id}
                        workspace={ws}
                        threads={visibleThreads}
                        isExpanded={expandedIds.includes(ws.workspace_id)}
                        active={ws.workspace_id === activeWorkspaceId}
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
                  })}
                </div>
              )}
            </CollapsibleContent>
          </Collapsible>

          {/* Ungrouped / Sandbox Section */}
          <Collapsible
            open={ungroupedExpanded}
            onOpenChange={onToggleUngroupedExpand}
            className="mt-3"
            data-testid="project-ungrouped-bucket"
          >
            <div className="flex items-center justify-between px-1.5 py-1">
              <CollapsibleTrigger className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 border-0 bg-transparent p-0 text-left text-[11px] font-medium text-muted-foreground hover:text-foreground">
                <span className="truncate">
                  {t(
                    "project.sidebar.ungroupedTitle",
                    "其他对话（未归属 / 沙箱）",
                  )}
                </span>
                {ungroupedTotal > 0 && (
                  <Badge
                    variant="secondary"
                    className="h-4 shrink-0 px-1 text-[10px]"
                  >
                    {ungroupedTotal}
                  </Badge>
                )}
              </CollapsibleTrigger>
              {onNewUngroupedChat && (
                <button
                  type="button"
                  onClick={onNewUngroupedChat}
                  aria-label={t(
                    "project.sidebar.newUngroupedChat",
                    "新建未归属/沙箱对话",
                  )}
                  className="inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded border-0 bg-transparent p-0 text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
                >
                  <Plus className="size-3.5" />
                </button>
              )}
            </div>
            <CollapsibleContent className="mt-0.5 space-y-0.5">
              {filteredUngrouped.length === 0 ? (
                <div className="px-2 py-1 text-xs text-muted-foreground/80">
                  {t("project.sidebar.ungroupedEmpty", "暂无未归属或沙箱对话")}
                </div>
              ) : (
                <>
                  {filteredUngrouped.map((thread) => (
                    <ProjectSidebarThreadRow
                      key={thread.thread_id}
                      thread={thread}
                      active={activeThreadId === thread.thread_id}
                      expertName={
                        agentNameById.get(thread.agent_id) || thread.agent_id
                      }
                      onSelectThread={onSelectThread}
                      onRenameThread={onRenameThread}
                      onPinThread={onPinThread}
                      onDeleteThread={onDeleteThread}
                    />
                  ))}
                  {hasMoreUngrouped && (
                    <div className="px-2 py-1 text-[11px] text-muted-foreground">
                      {t(
                        "project.sidebar.ungroupedMore",
                        "仅展示最近 50 条未归属对话",
                      )}
                    </div>
                  )}
                </>
              )}
            </CollapsibleContent>
          </Collapsible>
        </div>

        <ProjectSidebarFooter
          navSections={navSections}
          selectedNavKey={selectedNavKey}
          user={user}
          onUserChange={onUserChange}
          onNavigate={onNavigate}
        />
      </aside>
    </TooltipProvider>
  );
}
