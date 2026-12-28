import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import {
  Badge,
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  TooltipProvider,
} from "@octop/ui";
import {
  ChevronDown,
  ChevronRight,
  FolderPlus,
  Inbox,
  PanelLeftClose,
  Plus,
  RefreshCw,
} from "lucide-react";
import type {
  WorkspaceThreadItem,
  WorkspaceTreeItem,
} from "../../api/modules/workspaces";
import type { OctopUser } from "../../api/modules/auth";
import type { OctopAgent } from "../../context/AgentContext";
import CurrentVersionBadge from "../../components/CurrentVersionBadge";
import { useTheme } from "../../context/ThemeContext";
import { publicUrl } from "../../utils/publicUrl";
import { buildNavSections, type NavSection } from "../sidebarNav";
import { computeDistinguishingSuffixes } from "./pathSuffix";
import { ProjectSidebarCollapsed } from "./ProjectSidebarCollapsed";
import { ProjectSidebarPlatformNav } from "./ProjectSidebarPlatformNav";
import { ProjectSidebarThreadRow } from "./ProjectSidebarThreadRow";
import { ProjectSidebarWorkspaceGroup } from "./ProjectSidebarWorkspaceGroup";

export interface ProjectSidebarProps {
  workspaces: WorkspaceTreeItem[];
  ungroupedThreads: WorkspaceThreadItem[];
  ungroupedTotal: number;
  hasMoreUngrouped?: boolean;
  loading?: boolean;
  expandedIds: string[];
  ungroupedExpanded: boolean;
  collapsed?: boolean;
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
  onToggleCollapse?: () => void;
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

export default function ProjectSidebar({
  workspaces,
  ungroupedThreads,
  ungroupedTotal,
  hasMoreUngrouped = false,
  loading = false,
  expandedIds,
  ungroupedExpanded,
  collapsed = false,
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
  onToggleCollapse,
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
  const { isDark } = useTheme();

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

  const wordmarkSrc = isDark
    ? publicUrl("logo_horizontal_white.png")
    : publicUrl("logo_horizontal_dark.png");

  if (collapsed && !isMobile) {
    return (
      <ProjectSidebarCollapsed
        workspaces={workspaces}
        activeWorkspaceId={activeWorkspaceId}
        reserveTrafficLightBand={reserveTrafficLightBand}
        user={user}
        onUserChange={onUserChange}
        onToggleCollapse={onToggleCollapse}
        onAddWorkspace={onAddWorkspace}
        onNewChatInWorkspace={onNewChatInWorkspace}
      />
    );
  }

  return (
    <TooltipProvider delay={200}>
      <aside
        data-testid="project-sidebar"
        className="flex h-full min-h-0 w-full flex-col bg-sidebar text-sidebar-foreground"
      >
        {reserveTrafficLightBand && !isMobile && (
          <div className="h-9 shrink-0" aria-hidden />
        )}

        {/* Brand + Collapse Header */}
        <div className="flex h-12 shrink-0 items-center gap-2 border-b border-sidebar-border/70 px-3">
          <img
            src={wordmarkSrc}
            alt="Octop"
            className="h-6 w-auto max-w-[116px] shrink-0 object-contain"
          />
          <CurrentVersionBadge isMobile={isMobile} />
          <div className="ml-auto flex items-center gap-1">
            {onRefresh && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={onRefresh}
                aria-label={t("common.refresh", "刷新")}
                className="size-7 text-muted-foreground"
              >
                <RefreshCw className="size-3.5" />
              </Button>
            )}
            {onToggleCollapse && !isMobile && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={onToggleCollapse}
                aria-label={t("layout.collapseNav", "收起侧栏")}
                className="size-7 text-muted-foreground"
              >
                <PanelLeftClose className="size-4" />
              </Button>
            )}
          </div>
        </div>

        {/* Workspace Section Header — strictly folder-grouped (no expert-group switcher) */}
        <div className="flex shrink-0 items-center justify-between px-3 pt-3 pb-1.5">
          <span className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
            {t("project.sidebar.workspacesTitle", "项目工作区")}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onAddWorkspace}
            className="h-6 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
          >
            <FolderPlus className="size-3.5" />
            <span>{t("project.sidebar.addShort", "添加")}</span>
          </Button>
        </div>

        {/* Folder-Grouped Workspaces & Threads */}
        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
          {loading && workspaces.length === 0 ? (
            <div className="px-2 py-4 text-xs text-muted-foreground">
              {t("common.loading", "加载中…")}
            </div>
          ) : workspaces.length === 0 ? (
            <div className="mx-1 my-2 rounded-lg border border-dashed border-border/80 bg-background/40 p-3 text-center">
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
            <div className="space-y-1">
              {workspaces.map((ws, index) => {
                const defaultExpert = ws.default_agent_id
                  ? (agentNameById.get(ws.default_agent_id) ??
                    ws.default_agent_id)
                  : null;
                return (
                  <ProjectSidebarWorkspaceGroup
                    key={ws.workspace_id}
                    workspace={ws}
                    isExpanded={expandedIds.includes(ws.workspace_id)}
                    active={ws.workspace_id === activeWorkspaceId}
                    suffix={suffixes.get(ws.path) ?? ""}
                    prevSamePin={
                      index > 0 && workspaces[index - 1].pinned === ws.pinned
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

          {/* Collapsible Ungrouped / Legacy / Sandbox Bucket */}
          <Collapsible
            open={ungroupedExpanded}
            onOpenChange={onToggleUngroupedExpand}
            className="mt-3 border-t border-sidebar-border/70 pt-2"
            data-testid="project-ungrouped-bucket"
          >
            <div className="flex items-center justify-between px-1">
              <CollapsibleTrigger className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded border-0 bg-transparent px-1 py-1 text-left text-xs font-medium text-muted-foreground hover:bg-sidebar-accent/50 hover:text-foreground">
                {ungroupedExpanded ? (
                  <ChevronDown className="size-3.5 shrink-0" />
                ) : (
                  <ChevronRight className="size-3.5 shrink-0" />
                )}
                <Inbox className="size-3.5 shrink-0" />
                <span className="truncate">
                  {t(
                    "project.sidebar.ungroupedTitle",
                    "其他对话（未归属 / 沙箱）",
                  )}
                </span>
                {ungroupedTotal > 0 && (
                  <Badge
                    variant="secondary"
                    className="ml-auto h-4 px-1 text-[10px]"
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
                  className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded border-0 bg-transparent p-0 text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
                >
                  <Plus className="size-3.5" />
                </button>
              )}
            </div>
            <CollapsibleContent className="mt-1 space-y-0.5 pl-3">
              {ungroupedThreads.length === 0 ? (
                <div className="px-2 py-1 text-[11px] text-muted-foreground">
                  {t("project.sidebar.ungroupedEmpty", "暂无未归属或沙箱对话")}
                </div>
              ) : (
                <>
                  {ungroupedThreads.map((thread) => (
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

        <ProjectSidebarPlatformNav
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
