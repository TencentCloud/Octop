import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { FolderOpen, MessageSquarePlus, PanelLeft, Undo2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  Badge,
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
  Button,
  Separator,
  Tabs,
  TabsList,
  TabsTrigger,
} from "@octop/ui";
import { useAgent, selectEnabledExperts } from "@/context/AgentContext";
import { useTheme } from "@/context/ThemeContext";
import { useLayoutMode } from "@/context/LayoutModeContext";
import { useCurrentUser, useSetCurrentUser } from "@/hooks/useCurrentUser";
import { octopThreadsApi, type OctopThread } from "@/api/modules/octopThreads";
import { isChatPath } from "../chatHistoryRail";
import {
  useProjectWorkspaceStore,
  type ProjectWorkspaceTab,
} from "./projectStore";
import type { WorkspaceProject } from "./types";
import ProjectSidebar from "./ProjectSidebar";
import ProjectWorkspaceView from "./ProjectWorkspaceView";
import CreateProjectDialog from "./CreateProjectDialog";

interface ProjectWorkspaceLayoutProps {
  /** Rendered Octop routes (Chat, Experts, Tasks, Settings, etc.). */
  children: ReactNode;
}

function parseChatRoute(pathname: string): {
  agentId: string | null;
  threadId: string | null;
} {
  const match = pathname.match(/^\/chat\/([^/]+)(?:\/([^/]+))?/);
  if (!match) return { agentId: null, threadId: null };
  return { agentId: match[1] ?? null, threadId: match[2] ?? null };
}

export default function ProjectWorkspaceLayout({
  children,
}: ProjectWorkspaceLayoutProps) {
  const { t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const { agents, activeAgentId, setActiveAgent } = useAgent((state) => ({
    agents: state.agents,
    activeAgentId: state.activeAgentId,
    setActiveAgent: state.setActiveAgent,
  }));
  const { isDark, setPreference } = useTheme();
  const { setMinimalNewUiPreview } = useLayoutMode();
  const user = useCurrentUser();
  const setUser = useSetCurrentUser();

  const {
    customProjects,
    activeProjectId,
    activeTab,
    expandedIds,
    searchQuery,
    sidebarCollapsed,
    setActiveProjectId,
    setActiveTab,
    toggleExpanded,
    ensureExpanded,
    setSearchQuery,
    setSidebarCollapsed,
    addCustomProject,
    removeCustomProject,
    togglePinCustomProject,
  } = useProjectWorkspaceStore();

  const [threadsByAgent, setThreadsByAgent] = useState<
    Record<string, OctopThread[]>
  >({});
  const [createOpen, setCreateOpen] = useState(false);

  const currentPath = location.pathname;
  const onChat = isChatPath(currentPath);
  const { agentId: routeAgentId, threadId: routeThreadId } = useMemo(
    () => parseChatRoute(currentPath),
    [currentPath],
  );

  // Prefer running experts, fall back to all agents if none running yet.
  const displayAgents = useMemo(() => {
    const enabled = selectEnabledExperts(agents, activeAgentId, {
      pinActive: false,
    });
    return enabled.length > 0 ? enabled : agents;
  }, [agents, activeAgentId]);

  const agentIdsKey = useMemo(
    () =>
      [
        ...new Set([
          ...displayAgents.map((a) => a.agent_id),
          ...customProjects.map((p) => p.agentId),
        ]),
      ]
        .sort()
        .join(","),
    [displayAgents, customProjects],
  );

  // Load recent threads per agent so every project shows its live tasks.
  useEffect(() => {
    if (!agentIdsKey) return;
    let cancelled = false;
    const ids = agentIdsKey.split(",").filter(Boolean);
    void (async () => {
      const results = await Promise.all(
        ids.map(async (id) => {
          try {
            const list = await octopThreadsApi.list(id, 15);
            return [id, list] as const;
          } catch {
            return [id, [] as OctopThread[]] as const;
          }
        }),
      );
      if (cancelled) return;
      setThreadsByAgent((prev) => {
        const next = { ...prev };
        for (const [id, list] of results) {
          next[id] = list;
        }
        return next;
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [agentIdsKey, routeThreadId]);

  // Combine custom projects + built-in expert projects.
  const projects = useMemo<WorkspaceProject[]>(() => {
    const byId = new Map(agents.map((a) => [a.agent_id, a]));
    const customItems: WorkspaceProject[] = [...customProjects]
      .sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)))
      .map((cp) => {
        const agent = byId.get(cp.agentId) ?? null;
        return {
          id: cp.id,
          kind: "custom",
          name: cp.name,
          description: cp.description,
          agentId: cp.agentId,
          agent,
          workspacePath: cp.workspacePath,
          pinned: cp.pinned,
          running: agent?.state === "running",
          unreadCount: agent?.unread_count ?? 0,
          threads: threadsByAgent[cp.agentId] ?? [],
        };
      });

    const expertItems: WorkspaceProject[] = displayAgents.map((agent) => ({
      id: `expert:${agent.agent_id}`,
      kind: "expert",
      name: agent.name,
      description: agent.description || "",
      agentId: agent.agent_id,
      agent,
      workspacePath: `~/.octop/agents/${agent.agent_id}`,
      running: agent.state === "running",
      unreadCount: agent.unread_count ?? 0,
      threads: threadsByAgent[agent.agent_id] ?? [],
    }));

    return [...customItems, ...expertItems];
  }, [agents, customProjects, displayAgents, threadsByAgent]);

  // Resolve the currently active project cleanly.
  const activeProject = useMemo<WorkspaceProject | null>(() => {
    if (activeProjectId) {
      const found = projects.find((p) => p.id === activeProjectId);
      if (found) return found;
    }
    if (routeAgentId) {
      const byRoute = projects.find((p) => p.agentId === routeAgentId);
      if (byRoute) return byRoute;
    }
    return projects[0] ?? null;
  }, [activeProjectId, projects, routeAgentId]);

  // Keep active project expanded on mount / switch.
  useEffect(() => {
    if (activeProject) {
      ensureExpanded(activeProject.id);
    }
  }, [activeProject, ensureExpanded]);

  // When a specific thread URL is opened, default to the live chat tab.
  useEffect(() => {
    if (routeThreadId) {
      setActiveTab("chat");
    }
  }, [routeThreadId, setActiveTab]);

  const handleSelectProject = useCallback(
    (project: WorkspaceProject) => {
      setActiveProjectId(project.id);
      ensureExpanded(project.id);
      setActiveAgent(project.agentId);
      setActiveTab("overview");
      if (!onChat) {
        navigate(`/chat/${project.agentId}`);
      }
    },
    [
      ensureExpanded,
      navigate,
      onChat,
      setActiveAgent,
      setActiveProjectId,
      setActiveTab,
    ],
  );

  const handleNewTask = useCallback(
    (project: WorkspaceProject, initialPrompt?: string) => {
      setActiveProjectId(project.id);
      ensureExpanded(project.id);
      setActiveAgent(project.agentId);
      setActiveTab("chat");
      navigate(`/chat/${project.agentId}`, {
        state: {
          newChat: true,
          ...(initialPrompt ? { initialPrompt } : {}),
        },
      });
    },
    [
      ensureExpanded,
      navigate,
      setActiveAgent,
      setActiveProjectId,
      setActiveTab,
    ],
  );

  const handleSelectThread = useCallback(
    (project: WorkspaceProject, threadId: string) => {
      setActiveProjectId(project.id);
      ensureExpanded(project.id);
      setActiveAgent(project.agentId);
      setActiveTab("chat");
      navigate(`/chat/${project.agentId}/${threadId}`);
    },
    [
      ensureExpanded,
      navigate,
      setActiveAgent,
      setActiveProjectId,
      setActiveTab,
    ],
  );

  const handleNavigate = useCallback(
    (path: string) => {
      navigate(path);
    },
    [navigate],
  );

  const showProjectCanvas =
    onChat && (activeTab === "overview" || activeTab === "board");

  return (
    <div
      data-ui-preview="project-workspace"
      className="flex h-full w-full overflow-hidden bg-sidebar text-foreground"
    >
      <ProjectSidebar
        projects={projects}
        activeProjectId={activeProject?.id ?? null}
        activeThreadId={routeThreadId}
        currentPath={currentPath}
        expandedIds={expandedIds}
        searchQuery={searchQuery}
        collapsed={sidebarCollapsed}
        isDark={isDark}
        user={user}
        onUserChange={setUser}
        onSearchChange={setSearchQuery}
        onToggleCollapse={() => setSidebarCollapsed(!sidebarCollapsed)}
        onSelectProject={handleSelectProject}
        onToggleProjectExpand={toggleExpanded}
        onNewTask={(project) => handleNewTask(project)}
        onSelectThread={handleSelectThread}
        onOpenCreateProject={() => setCreateOpen(true)}
        onDeleteCustomProject={removeCustomProject}
        onTogglePinCustomProject={togglePinCustomProject}
        onNavigate={handleNavigate}
        onToggleTheme={() => setPreference(isDark ? "light" : "dark")}
        onExitPreview={() => setMinimalNewUiPreview(false)}
      />

      {/* Right Main Column — flush sidebar-01 */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-background">
        {/* Top Project Header Bar */}
        <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-border bg-background px-4">
          <div className="flex min-w-0 items-center gap-2">
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
              aria-label={t("layout.toggleNav", "切换导航栏")}
              className="-ml-1 size-7 text-muted-foreground hover:text-foreground"
            >
              <PanelLeft className="size-4" />
            </Button>
            <Separator orientation="vertical" className="mr-1 h-4" />
            <Breadcrumb className="min-w-0">
              <BreadcrumbList className="flex-nowrap">
                <BreadcrumbItem className="hidden md:inline-flex">
                  <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                    <FolderOpen className="size-3.5 shrink-0" />
                    {t("projectWorkspace.projectsSection", "项目空间")}
                  </span>
                </BreadcrumbItem>
                <BreadcrumbSeparator className="hidden md:inline-flex" />
                <BreadcrumbItem className="min-w-0">
                  <BreadcrumbPage className="truncate font-medium">
                    {activeProject?.name ??
                      t("projectWorkspace.projectsSection", "项目空间")}
                  </BreadcrumbPage>
                </BreadcrumbItem>
              </BreadcrumbList>
            </Breadcrumb>
            {!onChat ? (
              <Badge
                variant="outline"
                className="hidden text-[10px] sm:inline-flex"
              >
                {currentPath}
              </Badge>
            ) : null}

            {onChat ? (
              <Tabs
                value={activeTab}
                onValueChange={(val) =>
                  setActiveTab(val as ProjectWorkspaceTab)
                }
                className="ml-2 flex-row"
              >
                <TabsList>
                  <TabsTrigger value="overview">
                    {t("projectWorkspace.tabOverview", "项目概览")}
                  </TabsTrigger>
                  <TabsTrigger value="chat">
                    {t("projectWorkspace.tabChat", "对话任务")}
                  </TabsTrigger>
                  <TabsTrigger value="board">
                    {t("projectWorkspace.tabBoard", "任务看板")}
                  </TabsTrigger>
                </TabsList>
              </Tabs>
            ) : null}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {activeProject ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => handleNewTask(activeProject)}
                className="h-7 gap-1.5 rounded-md px-2.5 text-xs"
              >
                <MessageSquarePlus className="size-3.5" />
                {t("projectWorkspace.newTask", "新建任务")}
              </Button>
            ) : null}
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setMinimalNewUiPreview(false)}
              className="h-7 gap-1 rounded-md px-2 text-xs text-muted-foreground hover:text-foreground"
            >
              <Undo2 className="size-3.5" />
              {t("projectWorkspace.exitPreviewShort", "切回原极简")}
            </Button>
          </div>
        </header>

        {/* Main Stage */}
        <main className="relative min-h-0 flex-1 overflow-hidden">
          {showProjectCanvas ? (
            <ProjectWorkspaceView
              project={activeProject}
              activeTab={activeTab === "board" ? "board" : "overview"}
              onStartTaskWithPrompt={handleNewTask}
              onOpenThread={handleSelectThread}
              onOpenWorkbench={() => navigate("/workbench")}
              onOpenCreateProject={() => setCreateOpen(true)}
            />
          ) : null}

          <div
            className={
              showProjectCanvas
                ? "hidden"
                : "flex h-full min-h-0 flex-1 flex-col overflow-hidden"
            }
          >
            {children}
          </div>
        </main>
      </div>

      <CreateProjectDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        agents={agents}
        defaultAgentId={activeProject?.agentId ?? activeAgentId}
        onCreate={(input) => {
          const created = addCustomProject(input);
          setActiveAgent(created.agentId);
          setActiveTab("overview");
          navigate(`/chat/${created.agentId}`);
        }}
      />
    </div>
  );
}
