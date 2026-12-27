import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Badge,
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Menu,
  MenuContent,
  MenuItem,
  MenuSeparator,
  MenuTrigger,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  cn,
} from "@octop/ui";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Folder,
  FolderOpen,
  FolderPlus,
  GitBranch,
  Inbox,
  MessageSquare,
  MoreHorizontal,
  PanelLeftClose,
  Pencil,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  Trash2,
} from "lucide-react";
import type {
  WorkspaceThreadItem,
  WorkspaceTreeItem,
} from "../../api/modules/workspaces";
import type { OctopUser } from "../../api/modules/auth";
import type { OctopAgent } from "../../context/AgentContext";
import AvatarDropdown from "../../components/AvatarDropdown";
import CurrentVersionBadge from "../../components/CurrentVersionBadge";
import { useTheme } from "../../context/ThemeContext";
import { formatThreadTitle } from "../../pages/Chat/utils/threadTitle";
import { publicUrl } from "../../utils/publicUrl";
import {
  buildNavSections,
  navSectionLabel,
  type NavSection,
} from "../sidebarNav";
import { computeDistinguishingSuffixes } from "./pathSuffix";
import { ProjectSidebarCollapsed } from "./ProjectSidebarCollapsed";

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
  const [navMenuOpen, setNavMenuOpen] = useState(false);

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

  const renderThreadRow = (thread: WorkspaceThreadItem) => {
    const active = activeThreadId === thread.thread_id;
    const title =
      formatThreadTitle(thread.title) || t("chat.newChat", "新对话");
    const expertName = agentNameById.get(thread.agent_id) || thread.agent_id;
    const unread = thread.unread_count ?? 0;

    return (
      <div
        key={thread.thread_id}
        className={cn(
          "group/thread relative flex items-center gap-1.5 rounded-md px-2 py-1 text-xs transition-colors",
          active
            ? "bg-sidebar-accent font-medium text-foreground"
            : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-foreground",
        )}
      >
        <button
          type="button"
          onClick={() => onSelectThread(thread)}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 border-0 bg-transparent p-0 text-left text-inherit"
        >
          {thread.turn_active ? (
            <span
              className="size-1.5 shrink-0 animate-pulse rounded-full bg-primary"
              aria-hidden
            />
          ) : thread.awaiting_user ? (
            <span
              className="size-1.5 shrink-0 rounded-full bg-amber-500"
              aria-hidden
            />
          ) : (
            <MessageSquare className="size-3 shrink-0 opacity-70" aria-hidden />
          )}
          <span className="min-w-0 flex-1 truncate">{title}</span>
          {thread.pinned && (
            <Pin
              className="size-2.5 shrink-0 text-muted-foreground/80"
              aria-hidden
            />
          )}
          {unread > 0 && (
            <Badge variant="secondary" className="h-4 px-1 text-[10px]">
              {unread}
            </Badge>
          )}
        </button>

        {(onRenameThread || onPinThread || onDeleteThread) && (
          <Menu>
            <MenuTrigger
              render={
                <button
                  type="button"
                  aria-label={t("common.more", "更多")}
                  onClick={(e) => e.stopPropagation()}
                  className="inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded border-0 bg-transparent p-0 text-muted-foreground opacity-0 transition-opacity hover:bg-sidebar-accent hover:text-foreground group-hover/thread:opacity-100 focus-visible:opacity-100"
                >
                  <MoreHorizontal className="size-3.5" />
                </button>
              }
            />
            <MenuContent align="end" className="w-40">
              <div className="px-2 py-1 text-[10px] text-muted-foreground">
                {expertName}
              </div>
              <MenuSeparator />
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
                <MenuItem onClick={() => onPinThread(thread, !thread.pinned)}>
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
        )}
      </div>
    );
  };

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
                const isExpanded = expandedIds.includes(ws.workspace_id);
                const missing = ws.path_status === "missing_dir";
                const active = ws.workspace_id === activeWorkspaceId;
                const suffix = suffixes.get(ws.path) ?? "";
                const prevSamePin =
                  index > 0 && workspaces[index - 1].pinned === ws.pinned;
                const nextSamePin =
                  index < workspaces.length - 1 &&
                  workspaces[index + 1].pinned === ws.pinned;
                const defaultExpert = ws.default_agent_id
                  ? (agentNameById.get(ws.default_agent_id) ??
                    ws.default_agent_id)
                  : null;

                return (
                  <div
                    key={ws.workspace_id}
                    data-testid={`workspace-group-${ws.workspace_id}`}
                    className="rounded-md"
                  >
                    <div
                      className={cn(
                        "group/ws flex items-center gap-1 rounded-md px-1.5 py-1 text-sm transition-colors",
                        active
                          ? "bg-sidebar-accent/70 text-foreground"
                          : "hover:bg-sidebar-accent/50",
                        missing && "opacity-70",
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => onToggleExpand(ws.workspace_id)}
                        aria-expanded={isExpanded}
                        aria-label={t(
                          isExpanded ? "common.collapse" : "common.expand",
                          isExpanded ? "收起" : "展开",
                        )}
                        className="inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded border-0 bg-transparent p-0 text-muted-foreground hover:text-foreground"
                      >
                        {isExpanded ? (
                          <ChevronDown className="size-3.5" />
                        ) : (
                          <ChevronRight className="size-3.5" />
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => onToggleExpand(ws.workspace_id)}
                        title={
                          missing
                            ? `${ws.path} (${t(
                                "project.sidebar.missingDir",
                                "目录不存在",
                              )})`
                            : ws.path
                        }
                        className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 border-0 bg-transparent p-0 text-left"
                      >
                        {missing ? (
                          <AlertTriangle
                            className="size-3.5 shrink-0 text-amber-500"
                            aria-hidden
                          />
                        ) : isExpanded ? (
                          <FolderOpen
                            className="size-3.5 shrink-0 text-muted-foreground"
                            aria-hidden
                          />
                        ) : (
                          <Folder
                            className="size-3.5 shrink-0 text-muted-foreground"
                            aria-hidden
                          />
                        )}
                        <span className="truncate font-medium text-[13px]">
                          {ws.title}
                        </span>
                        {suffix && (
                          <span className="shrink-0 truncate text-[11px] text-muted-foreground">
                            {suffix}
                          </span>
                        )}
                        {ws.is_git_repo && !missing && (
                          <GitBranch
                            className="size-3 shrink-0 text-muted-foreground/70"
                            aria-label="Git"
                          />
                        )}
                        {ws.pinned && (
                          <Pin
                            className="size-3 shrink-0 text-muted-foreground/70"
                            aria-hidden
                          />
                        )}
                      </button>

                      {missing && (
                        <Badge
                          variant="outline"
                          className="h-4 shrink-0 border-amber-500/40 px-1 text-[10px] text-amber-600 dark:text-amber-400"
                        >
                          {t("project.sidebar.missingDir", "目录不存在")}
                        </Badge>
                      )}

                      <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover/ws:opacity-100 focus-within:opacity-100">
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <button
                                type="button"
                                disabled={missing}
                                onClick={() => onNewChatInWorkspace(ws)}
                                aria-label={`${t(
                                  "project.sidebar.newChat",
                                  "新建对话",
                                )} - ${ws.title}`}
                                className="inline-flex size-6 cursor-pointer items-center justify-center rounded border-0 bg-transparent p-0 text-muted-foreground hover:bg-sidebar-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
                              >
                                <Plus className="size-3.5" />
                              </button>
                            }
                          />
                          <TooltipContent side="top">
                            {missing
                              ? t(
                                  "project.sidebar.missingDirNewChatHint",
                                  "目录不存在，无法新建对话",
                                )
                              : t(
                                  "project.sidebar.newChat",
                                  "在此工作区新建对话",
                                )}
                          </TooltipContent>
                        </Tooltip>

                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <button
                                type="button"
                                disabled={missing}
                                onClick={() => onOpenWorkspaceFiles(ws)}
                                aria-label={`${t(
                                  "project.sidebar.openFiles",
                                  "查看文件",
                                )} - ${ws.title}`}
                                className="inline-flex size-6 cursor-pointer items-center justify-center rounded border-0 bg-transparent p-0 text-muted-foreground hover:bg-sidebar-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
                              >
                                <FolderOpen className="size-3.5" />
                              </button>
                            }
                          />
                          <TooltipContent side="top">
                            {missing
                              ? t(
                                  "project.sidebar.missingDirFilesHint",
                                  "目录不存在，无法浏览文件",
                                )
                              : t("project.sidebar.openFiles", "查看文件")}
                          </TooltipContent>
                        </Tooltip>

                        <Menu>
                          <MenuTrigger
                            render={
                              <button
                                type="button"
                                aria-label={`${t("common.more", "更多")} - ${
                                  ws.title
                                }`}
                                className="inline-flex size-6 cursor-pointer items-center justify-center rounded border-0 bg-transparent p-0 text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
                              >
                                <MoreHorizontal className="size-3.5" />
                              </button>
                            }
                          />
                          <MenuContent align="end" className="w-48">
                            {defaultExpert && (
                              <>
                                <div className="truncate px-2 py-1 text-[11px] text-muted-foreground">
                                  {t(
                                    "project.sidebar.defaultExpert",
                                    "默认专家",
                                  )}
                                  : {defaultExpert}
                                </div>
                                <MenuSeparator />
                              </>
                            )}
                            <MenuItem onClick={() => onEditWorkspace(ws)}>
                              <Pencil className="mr-2 size-3.5" />
                              {t("project.sidebar.editWorkspace", "编辑工作区")}
                            </MenuItem>
                            <MenuItem onClick={() => onTogglePinWorkspace(ws)}>
                              {ws.pinned ? (
                                <>
                                  <PinOff className="mr-2 size-3.5" />
                                  {t("project.sidebar.unpin", "取消置顶")}
                                </>
                              ) : (
                                <>
                                  <Pin className="mr-2 size-3.5" />
                                  {t("project.sidebar.pin", "置顶工作区")}
                                </>
                              )}
                            </MenuItem>
                            {onMoveWorkspaceOrder && prevSamePin && (
                              <MenuItem
                                onClick={() =>
                                  onMoveWorkspaceOrder(ws.workspace_id, "up")
                                }
                              >
                                <ArrowUp className="mr-2 size-3.5" />
                                {t("project.sidebar.moveUp", "上移")}
                              </MenuItem>
                            )}
                            {onMoveWorkspaceOrder && nextSamePin && (
                              <MenuItem
                                onClick={() =>
                                  onMoveWorkspaceOrder(ws.workspace_id, "down")
                                }
                              >
                                <ArrowDown className="mr-2 size-3.5" />
                                {t("project.sidebar.moveDown", "下移")}
                              </MenuItem>
                            )}
                            <MenuSeparator />
                            <MenuItem
                              className="text-destructive focus:text-destructive"
                              onClick={() => onRemoveWorkspace(ws)}
                            >
                              <Trash2 className="mr-2 size-3.5" />
                              {t(
                                "project.sidebar.remove",
                                "移出列表（保留历史）",
                              )}
                            </MenuItem>
                          </MenuContent>
                        </Menu>
                      </div>
                    </div>

                    {isExpanded && (
                      <div className="mt-0.5 ml-3 border-l border-sidebar-border/80 pl-2">
                        {ws.threads.length === 0 ? (
                          <button
                            type="button"
                            disabled={missing}
                            onClick={() => onNewChatInWorkspace(ws)}
                            className="w-full cursor-pointer rounded px-2 py-1 text-left text-[11px] text-muted-foreground hover:bg-sidebar-accent/40 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            {missing
                              ? t(
                                  "project.sidebar.missingDirEmpty",
                                  "目录不存在，请重新绑定",
                                )
                              : t(
                                  "project.sidebar.startFirstChat",
                                  "+ 发起该项目的首个对话",
                                )}
                          </button>
                        ) : (
                          ws.threads.map(renderThreadRow)
                        )}
                      </div>
                    )}
                  </div>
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
                  {ungroupedThreads.map(renderThreadRow)}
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

        {/* Platform Navigation Drawer + Account Footer */}
        <div className="shrink-0 border-t border-sidebar-border/80 bg-sidebar/80">
          {navSections.length > 0 && (
            <Collapsible open={navMenuOpen} onOpenChange={setNavMenuOpen}>
              <CollapsibleTrigger className="flex w-full cursor-pointer items-center justify-between border-0 bg-transparent px-3 py-2 text-xs font-medium text-muted-foreground hover:bg-sidebar-accent/40 hover:text-foreground">
                <span>{t("project.sidebar.platformNav", "平台与设置")}</span>
                <ChevronDown
                  className={cn(
                    "size-3.5 transition-transform",
                    navMenuOpen && "rotate-180",
                  )}
                />
              </CollapsibleTrigger>
              <CollapsibleContent className="max-h-56 overflow-y-auto border-t border-sidebar-border/60 px-2 py-1.5">
                {navSections.map((section) => (
                  <div
                    key={section.id ?? "primary"}
                    className="mb-1.5 last:mb-0"
                  >
                    {(section.groupKey || section.title) && (
                      <div className="px-2 py-0.5 text-[10px] font-semibold tracking-wide text-muted-foreground/80 uppercase">
                        {navSectionLabel(section, t)}
                      </div>
                    )}
                    <div className="space-y-0.5">
                      {section.items.map((item) => (
                        <button
                          key={item.key}
                          type="button"
                          onClick={() => onNavigate?.(item.path)}
                          className={cn(
                            "flex w-full cursor-pointer items-center gap-2 rounded-md border-0 bg-transparent px-2 py-1.5 text-left text-xs transition-colors",
                            selectedNavKey === item.key
                              ? "bg-sidebar-accent font-medium text-foreground"
                              : "text-muted-foreground hover:bg-sidebar-accent/50 hover:text-foreground",
                          )}
                        >
                          <span className="shrink-0 opacity-80">
                            {item.icon}
                          </span>
                          <span className="truncate">{t(item.labelKey)}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </CollapsibleContent>
            </Collapsible>
          )}

          <div
            className="border-t border-sidebar-border/60 p-2"
            style={{
              paddingBottom: "calc(8px + env(safe-area-inset-bottom, 0px))",
            }}
          >
            <AvatarDropdown
              user={user}
              onUserChange={onUserChange}
              placement="sidebar"
            />
          </div>
        </div>
      </aside>
    </TooltipProvider>
  );
}
