import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Badge, Button, Sheet, SheetContent, SheetTitle, cn } from "@octop/ui";
import {
  AlertTriangle,
  ArrowLeft,
  FolderOpen,
  GitBranch,
  PanelLeftOpen,
  Plus,
  Terminal,
} from "lucide-react";
import { useAgent } from "../../context/AgentContext";
import { useCurrentUser, useSetCurrentUser } from "../../hooks/useCurrentUser";
import { useDesktopChromeStyle } from "../../hooks/useDesktopChrome";
import { useIsMobile } from "../../hooks/useIsMobile";
import { useServerCapabilities } from "../../hooks/useServerCapabilities";
import { octopThreadsApi } from "../../api/modules/octopThreads";
import { deleteConversation } from "../../pages/Chat/utils/deleteConversation";
import { isChatPath, OPEN_PROJECT_SIDEBAR_EVENT } from "../chatHistoryRail";
import { resolveSelectedKey } from "../../routes";
import type {
  WorkspaceThreadItem,
  WorkspaceTreeItem,
} from "../../api/modules/workspaces";
import ProjectSidebar from "./ProjectSidebar";
import WorkspaceEditorDialog from "./WorkspaceEditorDialog";
import { computeDistinguishingSuffixes } from "./pathSuffix";
import {
  dispatchOpenWorkspaceDock,
  notifyWorkspacesChanged,
  pickExpertForWorkspace,
  useProjectWorkspaceStore,
} from "./projectStore";

const SIDEBAR_WIDTH_PX = 276;

export default function ProjectWorkspaceLayout({
  children,
}: {
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const isMobile = useIsMobile();
  const desktopChrome = useDesktopChromeStyle();
  const reserveTrafficLightBand = desktopChrome === "mac";
  const user = useCurrentUser();
  const setUser = useSetCurrentUser();
  const { mobileEnabled } = useServerCapabilities();
  const { agents, activeAgentId, setActiveAgent } = useAgent();

  const store = useProjectWorkspaceStore();

  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingWorkspace, setEditingWorkspace] =
    useState<WorkspaceTreeItem | null>(null);

  const onChatRoute = isChatPath(location.pathname);
  const selectedNavKey = resolveSelectedKey(location.pathname);

  // Extract `/chat/:agentId/:threadId` if present in pathname.
  const activeThreadId = useMemo(() => {
    const match = /^\/chat\/[^/]+\/([^/?#]+)/.exec(location.pathname);
    return match ? decodeURIComponent(match[1]) : null;
  }, [location.pathname]);

  const queryWorkspaceId = searchParams.get("workspace");

  // Sync activeWorkspaceId cleanly from URL query or opened thread.
  const activeWorkspace = useMemo(() => {
    if (queryWorkspaceId) {
      const byQuery = store.workspaces.find(
        (w) => w.workspace_id === queryWorkspaceId,
      );
      if (byQuery) return byQuery;
    }
    if (activeThreadId) {
      const ownerWs = store.workspaces.find((w) =>
        w.threads.some((th) => th.thread_id === activeThreadId),
      );
      if (ownerWs) return ownerWs;
      if (
        store.ungroupedThreads.some((th) => th.thread_id === activeThreadId)
      ) {
        return null;
      }
    }
    if (store.prefs.activeWorkspaceId) {
      return (
        store.workspaces.find(
          (w) => w.workspace_id === store.prefs.activeWorkspaceId,
        ) ?? null
      );
    }
    return null;
  }, [
    activeThreadId,
    queryWorkspaceId,
    store.prefs.activeWorkspaceId,
    store.ungroupedThreads,
    store.workspaces,
  ]);

  const suffixes = useMemo(
    () => computeDistinguishingSuffixes(store.workspaces.map((w) => w.path)),
    [store.workspaces],
  );

  // Keep prefs aligned when user clicks an existing thread inside a workspace.
  useEffect(() => {
    if (!activeThreadId) return;
    const ownerWs = store.workspaces.find((w) =>
      w.threads.some((th) => th.thread_id === activeThreadId),
    );
    if (ownerWs) {
      store.setActiveWorkspaceId(ownerWs.workspace_id);
      store.expandWorkspace(ownerWs.workspace_id);
    }
  }, [activeThreadId, store]);

  useEffect(() => {
    const handler = () => setMobileSheetOpen(true);
    window.addEventListener(OPEN_PROJECT_SIDEBAR_EVENT, handler);
    return () =>
      window.removeEventListener(OPEN_PROJECT_SIDEBAR_EVENT, handler);
  }, []);

  const handleOpenAdd = useCallback(() => {
    setEditingWorkspace(null);
    setEditorOpen(true);
  }, []);

  const handleOpenEdit = useCallback((ws: WorkspaceTreeItem) => {
    setEditingWorkspace(ws);
    setEditorOpen(true);
  }, []);

  const handleRemoveWorkspace = useCallback(
    async (ws: WorkspaceTreeItem) => {
      const ok = window.confirm(
        t(
          "project.sidebar.removeConfirm",
          "确认从列表移出“{{name}}”？本地磁盘文件夹与历史对话记录都会完整保留。",
          { name: ws.title },
        ),
      );
      if (!ok) return;
      await store.removeWorkspace(ws.workspace_id);
    },
    [store, t],
  );

  const handleNewChatInWorkspace = useCallback(
    (ws: WorkspaceTreeItem) => {
      if (ws.path_status === "missing_dir") return;
      const expertId = pickExpertForWorkspace(
        ws,
        agents,
        store.prefs.lastAgentByWorkspace,
        activeAgentId,
      );
      store.setActiveWorkspaceId(ws.workspace_id);
      store.expandWorkspace(ws.workspace_id);
      if (expertId) {
        setActiveAgent(expertId);
        navigate(
          `/chat/${encodeURIComponent(expertId)}?workspace=${encodeURIComponent(
            ws.workspace_id,
          )}`,
        );
      } else {
        navigate(`/chat?workspace=${encodeURIComponent(ws.workspace_id)}`);
      }
      if (isMobile) setMobileSheetOpen(false);
    },
    [activeAgentId, agents, isMobile, navigate, setActiveAgent, store],
  );

  const handleNewUngroupedChat = useCallback(() => {
    store.setActiveWorkspaceId(null);
    const targetAgent =
      activeAgentId ??
      agents.find((a) => a.state === "running")?.agent_id ??
      agents[0]?.agent_id;
    if (targetAgent) {
      setActiveAgent(targetAgent);
      navigate(`/chat/${encodeURIComponent(targetAgent)}`);
    } else {
      navigate("/chat");
    }
    if (isMobile) setMobileSheetOpen(false);
  }, [activeAgentId, agents, isMobile, navigate, setActiveAgent, store]);

  const handleOpenFiles = useCallback(
    (ws: WorkspaceTreeItem) => {
      if (ws.path_status === "missing_dir") return;
      store.setActiveWorkspaceId(ws.workspace_id);
      if (onChatRoute) {
        dispatchOpenWorkspaceDock("files", ws.workspace_id);
      } else {
        navigate(
          `/chat?workspace=${encodeURIComponent(ws.workspace_id)}&dock=files`,
        );
      }
      if (isMobile) setMobileSheetOpen(false);
    },
    [isMobile, navigate, onChatRoute, store],
  );

  const handleSelectThread = useCallback(
    (thread: WorkspaceThreadItem) => {
      setActiveAgent(thread.agent_id);
      store.setActiveWorkspaceId(thread.workspace_id ?? null);
      if (thread.workspace_id) {
        store.recordLastAgent(thread.workspace_id, thread.agent_id);
      }
      navigate(
        `/chat/${encodeURIComponent(thread.agent_id)}/${encodeURIComponent(
          thread.thread_id,
        )}`,
      );
      if (isMobile) setMobileSheetOpen(false);
    },
    [isMobile, navigate, setActiveAgent, store],
  );

  const handleRenameThread = useCallback(
    async (thread: WorkspaceThreadItem, nextTitle: string) => {
      await octopThreadsApi.rename(
        thread.agent_id,
        thread.thread_id,
        nextTitle,
      );
      notifyWorkspacesChanged();
    },
    [],
  );

  const handlePinThread = useCallback(
    async (thread: WorkspaceThreadItem, pinned: boolean) => {
      await octopThreadsApi.patch(thread.agent_id, thread.thread_id, {
        pinned,
      });
      notifyWorkspacesChanged();
    },
    [],
  );

  const handleDeleteThread = useCallback(
    async (thread: WorkspaceThreadItem) => {
      const deleted = await deleteConversation(
        thread.agent_id,
        thread.thread_id,
        false,
        t,
      );
      if (deleted === null) return;
      if (activeThreadId === thread.thread_id) {
        navigate(
          thread.workspace_id
            ? `/chat/${encodeURIComponent(
                thread.agent_id,
              )}?workspace=${encodeURIComponent(thread.workspace_id)}`
            : `/chat/${encodeURIComponent(thread.agent_id)}`,
        );
      }
      notifyWorkspacesChanged();
    },
    [activeThreadId, navigate, t],
  );

  const handleNavigate = useCallback(
    (path: string) => {
      navigate(path);
      if (isMobile) setMobileSheetOpen(false);
    },
    [isMobile, navigate],
  );

  const sidebarProps = {
    workspaces: store.workspaces,
    ungroupedThreads: store.ungroupedThreads,
    ungroupedTotal: store.ungroupedTotal,
    hasMoreUngrouped: store.hasMoreUngrouped,
    loading: store.loading,
    expandedIds: store.prefs.expandedIds,
    ungroupedExpanded: store.prefs.ungroupedExpanded,
    collapsed: store.prefs.sidebarCollapsed,
    isMobile,
    reserveTrafficLightBand,
    activeWorkspaceId: activeWorkspace?.workspace_id ?? null,
    activeThreadId,
    selectedNavKey,
    agents,
    user,
    onUserChange: (u: NonNullable<typeof user>) => setUser(u),
    mobileEnabled,
    onToggleExpand: store.toggleExpanded,
    onToggleUngroupedExpand: store.toggleUngroupedExpanded,
    onToggleCollapse: store.toggleSidebarCollapsed,
    onRefresh: () => void store.refresh(),
    onAddWorkspace: handleOpenAdd,
    onEditWorkspace: handleOpenEdit,
    onRemoveWorkspace: (ws: WorkspaceTreeItem) =>
      void handleRemoveWorkspace(ws),
    onTogglePinWorkspace: (ws: WorkspaceTreeItem) =>
      void store.togglePinWorkspace(ws),
    onMoveWorkspaceOrder: (workspaceId: string, dir: "up" | "down") =>
      void store.moveWorkspaceOrder(workspaceId, dir),
    onNewChatInWorkspace: handleNewChatInWorkspace,
    onOpenWorkspaceFiles: handleOpenFiles,
    onSelectThread: handleSelectThread,
    onRenameThread: (th: WorkspaceThreadItem, title: string) =>
      void handleRenameThread(th, title),
    onPinThread: (th: WorkspaceThreadItem, pinned: boolean) =>
      void handlePinThread(th, pinned),
    onDeleteThread: (th: WorkspaceThreadItem) => void handleDeleteThread(th),
    onNavigate: handleNavigate,
    onNewUngroupedChat: handleNewUngroupedChat,
  };

  const activeMissing = activeWorkspace?.path_status === "missing_dir";
  const activeSuffix = activeWorkspace
    ? (suffixes.get(activeWorkspace.path) ?? "")
    : "";
  const headerTopPad =
    !isMobile && reserveTrafficLightBand && store.prefs.sidebarCollapsed
      ? "pl-[76px]"
      : "px-3";

  return (
    <div className="flex h-full min-h-0 w-full flex-1 overflow-hidden bg-background">
      {!isMobile && (
        <div
          className="h-full shrink-0 border-r border-sidebar-border bg-sidebar transition-[width] duration-200"
          style={{
            width: store.prefs.sidebarCollapsed ? 56 : SIDEBAR_WIDTH_PX,
          }}
        >
          <ProjectSidebar {...sidebarProps} />
        </div>
      )}

      {isMobile && (
        <Sheet open={mobileSheetOpen} onOpenChange={setMobileSheetOpen}>
          <SheetContent
            side="left"
            showClose={false}
            className="w-[min(300px,calc(100vw-32px))] gap-0 bg-sidebar p-0"
          >
            <SheetTitle className="sr-only">
              {t("project.sidebar.workspacesTitle", "项目工作区")}
            </SheetTitle>
            <ProjectSidebar {...sidebarProps} />
          </SheetContent>
        </Sheet>
      )}

      <div className="flex min-w-0 min-h-0 flex-1 flex-col overflow-hidden">
        {/* Compact Project Stage Header */}
        <header
          className={cn(
            "flex h-11 shrink-0 items-center gap-2 border-b border-border/70 bg-background/95 pr-3",
            headerTopPad,
          )}
        >
          {(isMobile || store.prefs.sidebarCollapsed) && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() =>
                isMobile
                  ? setMobileSheetOpen(true)
                  : store.toggleSidebarCollapsed()
              }
              aria-label={t("layout.expandNav", "展开侧栏")}
              className="size-7 text-muted-foreground"
            >
              <PanelLeftOpen className="size-4" />
            </Button>
          )}

          {onChatRoute ? (
            activeWorkspace ? (
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <span className="truncate text-sm font-semibold text-foreground">
                  {activeWorkspace.title}
                </span>
                {activeSuffix && (
                  <span className="hidden truncate text-xs text-muted-foreground sm:inline">
                    {activeSuffix}
                  </span>
                )}
                {activeMissing ? (
                  <Badge
                    variant="outline"
                    className="h-5 gap-1 border-amber-500/40 px-1.5 text-[11px] text-amber-600 dark:text-amber-400"
                  >
                    <AlertTriangle className="size-3" />
                    {t("project.sidebar.missingDir", "目录不存在")}
                  </Badge>
                ) : (
                  <span
                    className="hidden truncate font-mono text-[11px] text-muted-foreground md:inline"
                    title={activeWorkspace.path}
                  >
                    {activeWorkspace.path}
                  </span>
                )}
                <div className="ml-auto flex shrink-0 items-center gap-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={activeMissing}
                    onClick={() => handleNewChatInWorkspace(activeWorkspace)}
                    className="h-7 gap-1 px-2 text-xs"
                  >
                    <Plus className="size-3.5" />
                    <span className="hidden sm:inline">
                      {t("project.sidebar.newChat", "新对话")}
                    </span>
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={activeMissing}
                    onClick={() =>
                      dispatchOpenWorkspaceDock(
                        "files",
                        activeWorkspace.workspace_id,
                      )
                    }
                    className="h-7 gap-1 px-2 text-xs"
                  >
                    <FolderOpen className="size-3.5" />
                    <span className="hidden sm:inline">
                      {t("chat.dock.files", "文件")}
                    </span>
                  </Button>
                  {activeWorkspace.is_git_repo && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={activeMissing}
                      onClick={() =>
                        dispatchOpenWorkspaceDock(
                          "git",
                          activeWorkspace.workspace_id,
                        )
                      }
                      className="h-7 gap-1 px-2 text-xs"
                    >
                      <GitBranch className="size-3.5" />
                      <span className="hidden sm:inline">Git</span>
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={activeMissing}
                    onClick={() =>
                      dispatchOpenWorkspaceDock(
                        "terminal",
                        activeWorkspace.workspace_id,
                      )
                    }
                    className="h-7 gap-1 px-2 text-xs"
                  >
                    <Terminal className="size-3.5" />
                    <span className="hidden sm:inline">
                      {t("chat.dock.terminal", "终端")}
                    </span>
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex min-w-0 flex-1 items-center gap-2 text-xs text-muted-foreground">
                <span>
                  {t(
                    "project.header.ungroupedContext",
                    "未绑定项目目录（默认 / 沙箱专家工作空间）",
                  )}
                </span>
              </div>
            )
          ) : (
            <div className="flex min-w-0 flex-1 items-center justify-between gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => navigate("/chat")}
                className="h-7 gap-1.5 px-2 text-xs"
              >
                <ArrowLeft className="size-3.5" />
                {t("project.header.backToChat", "返回对话")}
              </Button>
            </div>
          )}
        </header>

        <main className="flex min-w-0 min-h-0 flex-1 flex-col overflow-hidden">
          {children}
        </main>
      </div>

      <WorkspaceEditorDialog
        open={editorOpen}
        onOpenChange={setEditorOpen}
        editingWorkspace={editingWorkspace}
        agents={agents}
        onCreate={async (body) => {
          const res = await store.createWorkspace(body);
          return res.workspace;
        }}
        onUpdate={(id, body) => store.updateWorkspace(id, body)}
      />
    </div>
  );
}
