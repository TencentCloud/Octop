import {
  Bot,
  CalendarClock,
  ChevronDown,
  ChevronRight,
  Folder,
  FolderGit2,
  FolderOpen,
  FolderPlus,
  Layers,
  MessageSquare,
  Moon,
  MoreHorizontal,
  PanelLeftClose,
  PanelLeftOpen,
  Pin,
  Plus,
  Search,
  Settings,
  Sparkles,
  Sun,
  Terminal,
  Trash2,
  Undo2,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  Badge,
  Button,
  Menu,
  MenuContent,
  MenuItem,
  MenuSeparator,
  MenuTrigger,
  Separator,
  SidebarInput,
  cn,
} from "@octop/ui";
import AvatarDropdown from "../../components/AvatarDropdown";
import type { OctopUser } from "../../api/modules/auth";
import type { WorkspaceProject } from "./types";

interface ProjectSidebarProps {
  projects: WorkspaceProject[];
  activeProjectId: string | null;
  activeThreadId: string | null;
  currentPath: string;
  expandedIds: string[];
  searchQuery: string;
  collapsed: boolean;
  isDark: boolean;
  user: OctopUser | null;
  onUserChange: (u: OctopUser) => void;
  onSearchChange: (q: string) => void;
  onToggleCollapse: () => void;
  onSelectProject: (project: WorkspaceProject) => void;
  onToggleProjectExpand: (projectId: string) => void;
  onNewTask: (project: WorkspaceProject) => void;
  onSelectThread: (project: WorkspaceProject, threadId: string) => void;
  onOpenCreateProject: () => void;
  onDeleteCustomProject: (projectId: string) => void;
  onTogglePinCustomProject: (projectId: string) => void;
  onNavigate: (path: string) => void;
  onToggleTheme: () => void;
  onExitPreview: () => void;
}

const WORKSPACE_LINKS = [
  {
    path: "/experts",
    labelKey: "nav.experts",
    fallback: "专家广场",
    icon: Bot,
  },
  {
    path: "/personalization/skills",
    labelKey: "nav.personalization",
    fallback: "技能与能力",
    icon: Sparkles,
  },
  {
    path: "/tasks",
    labelKey: "nav.tasks",
    fallback: "定时任务",
    icon: CalendarClock,
  },
  {
    path: "/workbench",
    labelKey: "nav.workbench",
    fallback: "工作台",
    icon: Terminal,
  },
  {
    path: "/admin/models",
    labelKey: "nav.models",
    fallback: "模型设置",
    icon: Settings,
  },
] as const;

export default function ProjectSidebar({
  projects,
  activeProjectId,
  activeThreadId,
  currentPath,
  expandedIds,
  searchQuery,
  collapsed,
  isDark,
  user,
  onUserChange,
  onSearchChange,
  onToggleCollapse,
  onSelectProject,
  onToggleProjectExpand,
  onNewTask,
  onSelectThread,
  onOpenCreateProject,
  onDeleteCustomProject,
  onTogglePinCustomProject,
  onNavigate,
  onToggleTheme,
  onExitPreview,
}: ProjectSidebarProps) {
  const { t } = useTranslation();
  const query = searchQuery.trim().toLowerCase();

  const filteredProjects = query
    ? projects.filter(
        (p) =>
          p.name.toLowerCase().includes(query) ||
          p.description.toLowerCase().includes(query) ||
          p.threads.some((th) =>
            (th.title || "").toLowerCase().includes(query),
          ),
      )
    : projects;

  if (collapsed) {
    return (
      <aside className="flex h-full w-14 shrink-0 flex-col items-center border-r border-sidebar-border bg-sidebar py-3 select-none">
        <Button
          variant="ghost"
          size="icon"
          onClick={onToggleCollapse}
          aria-label={t("layout.expandNav", "展开导航栏")}
          title={t("layout.expandNav", "展开导航栏")}
          className="mb-2 size-8 text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
        >
          <PanelLeftOpen className="size-4" />
        </Button>

        <Button
          variant="default"
          size="icon"
          onClick={onOpenCreateProject}
          aria-label={t("projectWorkspace.newProject", "新建项目")}
          title={t("projectWorkspace.newProject", "新建项目")}
          className="mb-3 size-8 rounded-lg"
        >
          <Plus className="size-4" />
        </Button>

        <div className="flex flex-1 flex-col items-center gap-1 overflow-y-auto px-1">
          {projects.slice(0, 8).map((project) => {
            const active = project.id === activeProjectId;
            return (
              <button
                key={project.id}
                type="button"
                onClick={() => onSelectProject(project)}
                title={project.name}
                className={cn(
                  "relative flex size-9 items-center justify-center rounded-lg transition-colors cursor-pointer",
                  active
                    ? "bg-sidebar-accent text-sidebar-accent-foreground"
                    : "text-sidebar-foreground hover:bg-sidebar-accent/70 hover:text-sidebar-accent-foreground",
                )}
              >
                {project.kind === "custom" ? (
                  <FolderGit2 className="size-4" />
                ) : (
                  <Folder className="size-4" />
                )}
                <span
                  className={cn(
                    "absolute bottom-1.5 right-1.5 size-1.5 rounded-full",
                    project.running
                      ? "bg-emerald-500"
                      : "bg-muted-foreground/40",
                  )}
                />
              </button>
            );
          })}
        </div>

        <Separator className="my-2 w-8" />

        <div className="flex flex-col items-center gap-1">
          <Button
            variant="ghost"
            size="icon"
            onClick={onToggleTheme}
            title={isDark ? t("theme.light", "浅色") : t("theme.dark", "深色")}
            className="size-8 text-sidebar-foreground hover:bg-sidebar-accent"
          >
            {isDark ? <Sun className="size-4" /> : <Moon className="size-4" />}
          </Button>
          <Button
            variant="ghost"
            size="icon"
            onClick={onExitPreview}
            title={t("projectWorkspace.exitPreview", "退出新 UI 预览")}
            className="size-8 text-sidebar-foreground hover:bg-sidebar-accent"
          >
            <Undo2 className="size-4" />
          </Button>
          <AvatarDropdown
            user={user}
            onUserChange={onUserChange}
            placement="sidebar"
            compact
          />
        </div>
      </aside>
    );
  }

  return (
    <aside className="flex h-full w-64 shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground select-none">
      {/* Brand + Preview Badge */}
      <div className="flex h-12 shrink-0 items-center justify-between px-3">
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <Layers className="size-3.5" />
          </div>
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-sm font-semibold tracking-tight text-foreground">
              Octop
            </span>
            <Badge variant="outline" className="px-1.5 py-0 text-[10px]">
              {t("projectWorkspace.previewBadge", "项目制")}
            </Badge>
          </div>
        </div>
        <Button
          variant="ghost"
          size="icon"
          onClick={onToggleCollapse}
          aria-label={t("layout.collapseNav", "收起导航栏")}
          className="size-7 text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
        >
          <PanelLeftClose className="size-4" />
        </Button>
      </div>

      {/* Primary Action + Search */}
      <div className="flex shrink-0 flex-col gap-2 px-3 pb-2.5">
        <Button
          variant="default"
          size="sm"
          onClick={onOpenCreateProject}
          className="h-8 w-full justify-center gap-1.5 rounded-lg text-xs font-medium shadow-none"
        >
          <FolderPlus className="size-3.5" />
          {t("projectWorkspace.newProject", "新建项目")}
        </Button>

        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <SidebarInput
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={t(
              "projectWorkspace.searchPlaceholder",
              "搜索项目或任务...",
            )}
            className="h-8 rounded-md bg-background pl-8 text-xs shadow-none"
          />
        </div>
      </div>

      {/* Projects Tree */}
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-2 pb-2">
        <div className="flex items-center justify-between px-2 py-1.5">
          <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
            {t("projectWorkspace.projectsSection", "项目空间")} (
            {filteredProjects.length})
          </span>
        </div>

        {filteredProjects.length === 0 ? (
          <div className="px-2 py-6 text-center text-xs text-muted-foreground">
            {query
              ? t(
                  "projectWorkspace.noMatchingProjects",
                  "未找到匹配的项目或任务",
                )
              : t(
                  "projectWorkspace.noProjects",
                  "暂无可用项目，点击上方新建项目",
                )}
          </div>
        ) : (
          <div className="flex flex-col gap-0.5">
            {filteredProjects.map((project) => {
              const isSelected = project.id === activeProjectId;
              const isExpanded =
                expandedIds.includes(project.id) || Boolean(query);
              const matchingThreads = query
                ? project.threads.filter((th) =>
                    (th.title || "").toLowerCase().includes(query),
                  )
                : project.threads.slice(0, 8);

              return (
                <div key={project.id} className="flex flex-col">
                  <div
                    className={cn(
                      "group flex h-8 items-center gap-1 rounded-md px-1.5 text-[13px] transition-colors",
                      isSelected
                        ? "bg-sidebar-accent font-medium text-sidebar-accent-foreground"
                        : "text-sidebar-foreground hover:bg-sidebar-accent/70 hover:text-sidebar-accent-foreground",
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => onToggleProjectExpand(project.id)}
                      aria-label={isExpanded ? "Collapse" : "Expand"}
                      className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:text-foreground cursor-pointer"
                    >
                      {isExpanded ? (
                        <ChevronDown className="size-3.5" />
                      ) : (
                        <ChevronRight className="size-3.5" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => onSelectProject(project)}
                      className="flex min-w-0 flex-1 items-center gap-2 text-left cursor-pointer"
                    >
                      <span className="relative flex shrink-0 items-center justify-center">
                        {isExpanded ? (
                          <FolderOpen className="size-3.5 text-foreground/80" />
                        ) : project.kind === "custom" ? (
                          <FolderGit2 className="size-3.5 text-foreground/80" />
                        ) : (
                          <Folder className="size-3.5 text-foreground/70" />
                        )}
                        <span
                          className={cn(
                            "absolute -bottom-0.5 -right-0.5 size-1.5 rounded-full ring-1 ring-sidebar",
                            project.running
                              ? "bg-emerald-500"
                              : "bg-muted-foreground/40",
                          )}
                        />
                      </span>
                      <span className="truncate">{project.name}</span>
                      {project.pinned ? (
                        <Pin className="size-2.5 shrink-0 text-muted-foreground" />
                      ) : null}
                    </button>

                    <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onNewTask(project);
                        }}
                        title={t("projectWorkspace.newTask", "新建任务")}
                        className="flex size-5 items-center justify-center rounded hover:bg-background/80 text-muted-foreground hover:text-foreground cursor-pointer"
                      >
                        <Plus className="size-3.5" />
                      </button>

                      {project.kind === "custom" ? (
                        <Menu>
                          <MenuTrigger
                            render={
                              <button
                                type="button"
                                onClick={(e) => e.stopPropagation()}
                                className="flex size-5 items-center justify-center rounded hover:bg-background/80 text-muted-foreground hover:text-foreground cursor-pointer"
                              >
                                <MoreHorizontal className="size-3.5" />
                              </button>
                            }
                          />
                          <MenuContent align="end">
                            <MenuItem
                              onClick={() =>
                                onTogglePinCustomProject(project.id)
                              }
                            >
                              <Pin className="size-3.5" />
                              {project.pinned
                                ? t("chat.unpin", "取消置顶")
                                : t("chat.pin", "置顶项目")}
                            </MenuItem>
                            <MenuSeparator />
                            <MenuItem
                              className="text-destructive"
                              onClick={() => onDeleteCustomProject(project.id)}
                            >
                              <Trash2 className="size-3.5" />
                              {t("common.delete", "删除项目")}
                            </MenuItem>
                          </MenuContent>
                        </Menu>
                      ) : null}
                    </div>

                    {project.unreadCount > 0 ? (
                      <span className="ml-0.5 rounded-full bg-primary px-1.5 text-[10px] font-medium text-primary-foreground group-hover:hidden">
                        {project.unreadCount}
                      </span>
                    ) : null}
                  </div>

                  {/* Nested Tasks / Threads */}
                  {isExpanded ? (
                    <div className="ml-4 mt-0.5 flex flex-col gap-0.5 border-l border-sidebar-border pl-2">
                      {matchingThreads.length === 0 ? (
                        <button
                          type="button"
                          onClick={() => onNewTask(project)}
                          className="flex items-center gap-1.5 rounded-md px-2 py-1 text-[11px] text-muted-foreground hover:bg-sidebar-accent/50 hover:text-foreground cursor-pointer"
                        >
                          <Plus className="size-3" />
                          {t(
                            "projectWorkspace.startFirstTask",
                            "开始第一个任务",
                          )}
                        </button>
                      ) : (
                        matchingThreads.map((thread) => {
                          const isThreadActive =
                            thread.thread_id === activeThreadId &&
                            currentPath.startsWith("/chat");
                          return (
                            <button
                              key={thread.thread_id}
                              type="button"
                              onClick={() =>
                                onSelectThread(project, thread.thread_id)
                              }
                              className={cn(
                                "flex items-center gap-2 rounded-md px-2 py-1 text-left text-xs transition-colors cursor-pointer",
                                isThreadActive
                                  ? "bg-sidebar-accent font-medium text-sidebar-accent-foreground"
                                  : "text-sidebar-foreground hover:bg-sidebar-accent/50 hover:text-sidebar-accent-foreground",
                              )}
                            >
                              <span className="relative flex shrink-0 items-center">
                                <MessageSquare className="size-3 text-muted-foreground" />
                                {thread.turn_active ? (
                                  <span className="absolute -right-0.5 -top-0.5 size-1.5 animate-pulse rounded-full bg-emerald-500" />
                                ) : thread.awaiting_user ? (
                                  <span className="absolute -right-0.5 -top-0.5 size-1.5 rounded-full bg-amber-500" />
                                ) : null}
                              </span>
                              <span className="truncate">
                                {thread.title?.trim() ||
                                  t("chat.untitled", "未命名任务")}
                              </span>
                            </button>
                          );
                        })
                      )}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Quick Workspace Links */}
      <Separator />
      <div className="flex shrink-0 flex-col gap-0.5 px-2 py-2">
        {WORKSPACE_LINKS.map((item) => {
          const Icon = item.icon;
          const active =
            currentPath === item.path ||
            currentPath.startsWith(item.path + "/");
          return (
            <button
              key={item.path}
              type="button"
              onClick={() => onNavigate(item.path)}
              className={cn(
                "flex h-8 items-center gap-2 rounded-md px-2.5 text-[13px] transition-colors cursor-pointer",
                active
                  ? "bg-sidebar-accent font-medium text-sidebar-accent-foreground"
                  : "text-sidebar-foreground hover:bg-sidebar-accent/70 hover:text-sidebar-accent-foreground",
              )}
            >
              <Icon className="size-3.5 shrink-0" />
              <span className="truncate">
                {t(item.labelKey, item.fallback)}
              </span>
            </button>
          );
        })}
      </div>

      {/* Footer Controls */}
      <Separator />
      <div className="flex shrink-0 items-center justify-between gap-1 px-2.5 py-2">
        <div className="min-w-0 flex-1">
          <AvatarDropdown
            user={user}
            onUserChange={onUserChange}
            placement="sidebar"
          />
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          <Button
            variant="ghost"
            size="icon"
            onClick={onToggleTheme}
            title={isDark ? t("theme.light", "浅色") : t("theme.dark", "深色")}
            className="size-7 text-sidebar-foreground hover:bg-sidebar-accent"
          >
            {isDark ? (
              <Sun className="size-3.5" />
            ) : (
              <Moon className="size-3.5" />
            )}
          </Button>
          <Button
            variant="ghost"
            size="icon"
            onClick={onExitPreview}
            title={t("projectWorkspace.exitPreview", "退出新 UI 预览")}
            className="size-7 text-sidebar-foreground hover:bg-sidebar-accent"
          >
            <Undo2 className="size-3.5" />
          </Button>
        </div>
      </div>
    </aside>
  );
}
