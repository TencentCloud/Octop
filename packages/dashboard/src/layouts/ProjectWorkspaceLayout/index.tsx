import { useEventListener } from "ahooks";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Button, Sheet, SheetContent, SheetTitle, cn } from "@octop/ui";
import { ArrowLeft } from "lucide-react";
import { useAgent } from "../../context/AgentContext";
import { useCurrentUser, useSetCurrentUser } from "../../hooks/useCurrentUser";
import { useDesktopChromeStyle } from "../../hooks/useDesktopChrome";
import { useIsMobile } from "../../hooks/useIsMobile";
import { useWindowFullscreen } from "../../hooks/useWindowFullscreen";
import { beginPointerDragSession } from "../../hooks/usePointerDragSession";
import { useServerCapabilities } from "../../hooks/useServerCapabilities";
import { useSlidePanelPhase } from "../../hooks/useSlidePanelPhase";
import { isComposingKeyEvent, isMacPlatform } from "../../utils/railShortcuts";
import { octopThreadsApi } from "../../api/modules/octopThreads";
import { dispatchFocusChatComposer } from "../../pages/Chat/chatRailEvents";
import { deleteConversation } from "../../pages/Chat/utils/deleteConversation";
import { apiErrorMessage, parseApiError } from "../../utils/apiError";
import { message as antMessage } from "../../utils/message";
import {
  isProjectPath,
  OPEN_PROJECT_SIDEBAR_EVENT,
  PROJECT_BASE_PATH,
  TOGGLE_PROJECT_SIDEBAR_EVENT,
} from "../chatHistoryRail";
import { buildNavSections } from "../sidebarNav";
import { resolveSelectedKey } from "../../routes";
import {
  isProjectRuntimeId,
  isUngroupedRuntimeId,
  ungroupedRuntimeIdForUser,
  type WorkspaceThreadItem,
  type WorkspaceTreeItem,
} from "../../api/modules/workspaces";
import ProjectSidebar from "./ProjectSidebar";
import { ProjectArchivedThreadsDialog } from "./ProjectArchivedThreadsDialog";
import { ProjectQuickSearchDialog } from "./ProjectQuickSearchDialog";
import { ProjectStageHeader } from "./ProjectStageHeader";
import WorkspaceEditorDialog from "./WorkspaceEditorDialog";
import { resolveActiveChatScope } from "./activeChatScope";
import { computeDistinguishingSuffixes } from "./pathSuffix";
import { ProjectShellProvider } from "./projectShellContext";
import {
  dispatchOpenWorkspaceDock,
  notifyWorkspacesChanged,
  useProjectWorkspaceStore,
} from "./projectStore";
import {
  PROJECT_SIDEBAR_DEFAULT_WIDTH,
  PROJECT_SIDEBAR_MAX_WIDTH,
  PROJECT_SIDEBAR_MIN_WIDTH,
} from "./types";

const DIALOG_SELECTOR = '[role="dialog"], [role="alertdialog"]';

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  return target.isContentEditable;
}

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
  const windowFullscreen = useWindowFullscreen();
  const reserveTrafficLightBand = desktopChrome === "mac" && !windowFullscreen;
  const user = useCurrentUser();
  const setUser = useSetCurrentUser();
  const { mobileEnabled } = useServerCapabilities();
  const { agents, setActiveAgent } = useAgent();

  const store = useProjectWorkspaceStore();

  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [archivedOpen, setArchivedOpen] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingWorkspace, setEditingWorkspace] =
    useState<WorkspaceTreeItem | null>(null);

  const sidebarWrapRef = useRef<HTMLDivElement | null>(null);
  const lastSidebarWidthRef = useRef(store.prefs.sidebarWidth);
  const leftSidebarMotion = useSlidePanelPhase(
    !isMobile && !store.prefs.sidebarCollapsed,
    { enabled: !isMobile },
  );

  const onChatRoute = isProjectPath(location.pathname);
  const selectedNavKey = resolveSelectedKey(location.pathname);

  const navSections = useMemo(
    () =>
      buildNavSections(user, { mobileEnabled }).map((section) => ({
        ...section,
        items: section.items.map((item) =>
          item.key === "chat"
            ? { ...item, key: "projects", path: PROJECT_BASE_PATH }
            : item,
        ),
      })),
    [user, mobileEnabled],
  );

  // Extract `/projects/:scopeId` and `/projects/:scopeId/:threadId` (or legacy `/chat/...`).
  const routeScopeId = useMemo(() => {
    const match = /^\/projects\/([^/?#]+)/.exec(location.pathname);
    return match ? decodeURIComponent(match[1]) : null;
  }, [location.pathname]);

  const activeThreadId = useMemo(() => {
    const match = /^\/(?:projects|chat)\/[^/]+\/([^/?#]+)/.exec(
      location.pathname,
    );
    return match ? decodeURIComponent(match[1]) : null;
  }, [location.pathname]);

  const queryWorkspaceId = searchParams.get("workspace");

  // Resolve active scope (workspace / bot / ungrouped / none) from query,
  // opened thread membership, route scope, or persisted workspace preference.
  const activeScope = useMemo(
    () =>
      resolveActiveChatScope({
        queryWorkspaceId,
        routeScopeId,
        activeThreadId,
        workspaces: store.workspaces,
        agentThreads: store.agentThreads,
        ungroupedThreads: store.ungroupedThreads,
        agents,
        preferredWorkspaceId: store.prefs.activeWorkspaceId,
      }),
    [
      activeThreadId,
      agents,
      queryWorkspaceId,
      routeScopeId,
      store.agentThreads,
      store.prefs.activeWorkspaceId,
      store.ungroupedThreads,
      store.workspaces,
    ],
  );

  const activeWorkspace =
    activeScope.kind === "workspace" ? activeScope.workspace : null;

  const suffixes = useMemo(
    () => computeDistinguishingSuffixes(store.workspaces.map((w) => w.path)),
    [store.workspaces],
  );

  // Keep prefs aligned with the currently open scope once workspaces load.
  const { setActiveWorkspaceId, expandWorkspace } = store;
  useEffect(() => {
    if (store.loading || !onChatRoute) return;
    if (activeScope.kind === "workspace") {
      setActiveWorkspaceId(activeScope.workspace.workspace_id);
      if (activeThreadId) {
        expandWorkspace(activeScope.workspace.workspace_id);
      }
    } else if (activeScope.kind === "bot" || activeScope.kind === "ungrouped") {
      setActiveWorkspaceId(null);
    }
  }, [
    activeScope,
    activeThreadId,
    expandWorkspace,
    onChatRoute,
    setActiveWorkspaceId,
    store.loading,
  ]);

  const onOpenSidebarEvent = useEffectEvent(() => {
    setMobileSheetOpen(true);
  });
  const onToggleSidebarEvent = useEffectEvent(() => {
    if (isMobile) setMobileSheetOpen((v) => !v);
    else store.toggleSidebarCollapsed();
  });

  useEffect(() => {
    window.addEventListener(OPEN_PROJECT_SIDEBAR_EVENT, onOpenSidebarEvent);
    window.addEventListener(TOGGLE_PROJECT_SIDEBAR_EVENT, onToggleSidebarEvent);
    return () => {
      window.removeEventListener(
        OPEN_PROJECT_SIDEBAR_EVENT,
        onOpenSidebarEvent,
      );
      window.removeEventListener(
        TOGGLE_PROJECT_SIDEBAR_EVENT,
        onToggleSidebarEvent,
      );
    };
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
          "确定移出“{{name}}”？本地文件夹和对话记录不会被删除。",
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
      store.setActiveWorkspaceId(ws.workspace_id);
      store.expandWorkspace(ws.workspace_id);
      navigate(`${PROJECT_BASE_PATH}/${encodeURIComponent(ws.workspace_id)}`, {
        state: { newChat: true },
      });
      if (isMobile) setMobileSheetOpen(false);
      dispatchFocusChatComposer();
    },
    [isMobile, navigate, store],
  );

  const handleNewUngroupedChat = useCallback(() => {
    store.setActiveWorkspaceId(null);
    const ungroupedId = ungroupedRuntimeIdForUser(user?.id);
    navigate(
      ungroupedId
        ? `${PROJECT_BASE_PATH}/${encodeURIComponent(ungroupedId)}`
        : PROJECT_BASE_PATH,
      { state: { newChat: true } },
    );
    if (isMobile) setMobileSheetOpen(false);
    dispatchFocusChatComposer();
  }, [isMobile, navigate, store, user?.id]);

  const handleNewChatWithBotId = useCallback(
    (agentId: string) => {
      store.setActiveWorkspaceId(null);
      setActiveAgent(agentId);
      navigate(`${PROJECT_BASE_PATH}/${encodeURIComponent(agentId)}`, {
        state: { newChat: true },
      });
      if (isMobile) setMobileSheetOpen(false);
      dispatchFocusChatComposer();
    },
    [isMobile, navigate, setActiveAgent, store],
  );

  const handleNewPrimaryChat = useCallback(() => {
    if (activeScope.kind === "workspace") {
      if (activeScope.workspace.path_status !== "missing_dir") {
        handleNewChatInWorkspace(activeScope.workspace);
        return;
      }
      handleNewUngroupedChat();
      return;
    }
    if (activeScope.kind === "bot") {
      handleNewChatWithBotId(activeScope.agentId);
      return;
    }
    handleNewUngroupedChat();
  }, [
    activeScope,
    handleNewChatInWorkspace,
    handleNewChatWithBotId,
    handleNewUngroupedChat,
  ]);

  const handleOpenWorkspaceDock = useCallback(
    (tab: "files" | "git" | "gitHistory", workspaceId: string) => {
      const ws = store.workspaces.find((w) => w.workspace_id === workspaceId);
      if (ws?.path_status === "missing_dir") return;
      store.setActiveWorkspaceId(workspaceId);
      store.setOverviewOpen(false);
      if (onChatRoute) {
        dispatchOpenWorkspaceDock(tab, workspaceId);
      } else {
        navigate(
          `${PROJECT_BASE_PATH}/${encodeURIComponent(workspaceId)}?dock=${tab}`,
        );
      }
      if (isMobile) setMobileSheetOpen(false);
    },
    [isMobile, navigate, onChatRoute, store],
  );

  const handleOpenFiles = useCallback(
    (ws: WorkspaceTreeItem) => {
      handleOpenWorkspaceDock("files", ws.workspace_id);
    },
    [handleOpenWorkspaceDock],
  );

  const handleSelectThread = useCallback(
    (thread: WorkspaceThreadItem) => {
      if (!isProjectRuntimeId(thread.agent_id)) {
        setActiveAgent(thread.agent_id);
      }
      const ownedWorkspaceId =
        thread.workspace_id &&
        store.workspaces.some((w) => w.workspace_id === thread.workspace_id)
          ? thread.workspace_id
          : null;
      store.setActiveWorkspaceId(ownedWorkspaceId);
      navigate(
        `${PROJECT_BASE_PATH}/${encodeURIComponent(thread.agent_id)}/${encodeURIComponent(
          thread.thread_id,
        )}`,
      );
      if (isMobile) setMobileSheetOpen(false);
      dispatchFocusChatComposer();
    },
    [isMobile, navigate, setActiveAgent, store],
  );

  const handleNewChatWithBot = useCallback(
    (agent: (typeof agents)[number]) => {
      handleNewChatWithBotId(agent.agent_id);
    },
    [handleNewChatWithBotId],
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

  const navigateAwayFromThread = useCallback(
    (thread: WorkspaceThreadItem) => {
      if (thread.workspace_id) {
        navigate(
          `${PROJECT_BASE_PATH}/${encodeURIComponent(thread.workspace_id)}`,
          { state: { newChat: true } },
        );
      } else if (
        isProjectRuntimeId(thread.agent_id) &&
        !isUngroupedRuntimeId(thread.agent_id)
      ) {
        const ungroupedId = ungroupedRuntimeIdForUser(user?.id);
        navigate(
          ungroupedId
            ? `${PROJECT_BASE_PATH}/${encodeURIComponent(ungroupedId)}`
            : PROJECT_BASE_PATH,
          { state: { newChat: true } },
        );
      } else {
        navigate(
          `${PROJECT_BASE_PATH}/${encodeURIComponent(thread.agent_id)}`,
          { state: { newChat: true } },
        );
      }
    },
    [navigate, user?.id],
  );

  const handleArchiveThread = useCallback(
    async (thread: WorkspaceThreadItem) => {
      try {
        await octopThreadsApi.patch(thread.agent_id, thread.thread_id, {
          archived: true,
        });
        antMessage.success(t("project.archive.archived", "已归档对话"));
        if (activeThreadId === thread.thread_id) {
          navigateAwayFromThread(thread);
        }
        notifyWorkspacesChanged();
      } catch (err) {
        if (parseApiError(err)?.code === "THREAD_TURN_ACTIVE") {
          antMessage.error(
            t(
              "project.archive.turnActiveError",
              "回复进行中，请先停止再归档。",
            ),
          );
          return;
        }
        antMessage.error(
          apiErrorMessage(
            err,
            t("project.archive.archiveFailed", "归档失败"),
            t,
          ),
        );
      }
    },
    [activeThreadId, navigateAwayFromThread, t],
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
        navigateAwayFromThread(thread);
      }
      notifyWorkspacesChanged();
    },
    [activeThreadId, navigateAwayFromThread, t],
  );

  const handleNavigate = useCallback(
    (path: string) => {
      navigate(path);
      if (isMobile) setMobileSheetOpen(false);
    },
    [isMobile, navigate],
  );

  const handleGoBack = useCallback(() => navigate(-1), [navigate]);
  const handleGoForward = useCallback(() => navigate(1), [navigate]);

  useEventListener("keydown", (e: KeyboardEvent) => {
    if (e.defaultPrevented || isComposingKeyEvent(e)) return;
    const isMac = isMacPlatform();
    const key = e.key.toLowerCase();

    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && key === "k") {
      e.preventDefault();
      setSearchOpen((prev) => !prev);
      return;
    }

    const triggerNew = isMac
      ? e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && key === "n"
      : e.altKey && !e.metaKey && !e.ctrlKey && !e.shiftKey && key === "n";
    if (triggerNew) {
      if (document.querySelector(DIALOG_SELECTOR)) return;
      if (isEditableTarget(e.target)) return;
      e.preventDefault();
      handleNewPrimaryChat();
    }
  });

  const handleSidebarResizeStart = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      const startX = e.clientX;
      const startWidth =
        sidebarWrapRef.current?.offsetWidth ?? store.prefs.sidebarWidth;
      lastSidebarWidthRef.current = startWidth;

      beginPointerDragSession({
        pointerId: e.pointerId,
        target: e.currentTarget,
        cursor: "col-resize",
        onMove: (clientX) => {
          const next = Math.min(
            PROJECT_SIDEBAR_MAX_WIDTH,
            Math.max(
              PROJECT_SIDEBAR_MIN_WIDTH,
              startWidth + (clientX - startX),
            ),
          );
          lastSidebarWidthRef.current = next;
          if (sidebarWrapRef.current) {
            sidebarWrapRef.current.style.width = `${next}px`;
          }
        },
        onEnd: () => {
          store.setSidebarWidth(lastSidebarWidthRef.current);
        },
      });
    },
    [store],
  );

  const sidebarProps = {
    workspaces: store.workspaces,
    agentThreads: store.agentThreads,
    ungroupedThreads: store.ungroupedThreads,
    ungroupedTotal: store.ungroupedTotal,
    hasMoreUngrouped: store.hasMoreUngrouped,
    archivedTotal: store.archivedTotal,
    loading: store.loading,
    expandedIds: store.prefs.expandedIds,
    expandedBotIds: store.prefs.expandedBotIds,
    botsSectionExpanded: store.prefs.botsSectionExpanded,
    ungroupedExpanded: store.prefs.ungroupedExpanded,
    projectsSectionExpanded: store.prefs.projectsSectionExpanded,
    sidebarView: store.prefs.sidebarView,
    isNewChatRoute: onChatRoute && !activeThreadId,
    threadSort: store.prefs.threadSort,
    onlyActiveThreads: store.prefs.onlyActiveThreads,
    isMobile,
    reserveTrafficLightBand,
    activeWorkspaceId: activeWorkspace?.workspace_id ?? null,
    activeAgentId: activeScope.kind === "bot" ? activeScope.agentId : null,
    activeThreadId,
    selectedNavKey,
    agents,
    user,
    onUserChange: (u: NonNullable<typeof user>) => setUser(u),
    mobileEnabled,
    onToggleExpand: store.toggleExpanded,
    onToggleBotExpand: store.toggleBotExpanded,
    onToggleBotsSectionExpand: store.toggleBotsSectionExpanded,
    onNewChatWithBot: handleNewChatWithBot,
    onToggleUngroupedExpand: store.toggleUngroupedExpanded,
    onToggleProjectsSectionExpand: store.toggleProjectsSectionExpanded,
    onToggleSidebarView: store.toggleSidebarView,
    onExpandAll: store.expandAllWorkspaces,
    onCollapseAll: store.collapseAllWorkspaces,
    onThreadSortChange: store.setThreadSort,
    onToggleOnlyActive: store.toggleOnlyActiveThreads,
    onToggleCollapse: store.toggleSidebarCollapsed,
    onGoBack: handleGoBack,
    onGoForward: handleGoForward,
    onOpenSearch: () => setSearchOpen(true),
    onNewPrimaryChat: handleNewPrimaryChat,
    onRefresh: () => void store.refresh(),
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
    onArchiveThread: (th: WorkspaceThreadItem) => void handleArchiveThread(th),
    onOpenArchived: () => setArchivedOpen(true),
    onDeleteThread: (th: WorkspaceThreadItem) => void handleDeleteThread(th),
    onNavigate: handleNavigate,
    onNewUngroupedChat: handleNewUngroupedChat,
  };

  const activeSuffix = activeWorkspace
    ? (suffixes.get(activeWorkspace.path) ?? "")
    : "";

  const shellContextValue = useMemo(
    () => ({
      sidebarCollapsed: store.prefs.sidebarCollapsed,
      isMobile,
      reserveTrafficLightBand,
      workspaces: store.workspaces,
      workspacesLoading: store.loading,
      agentThreads: store.agentThreads,
      ungroupedThreads: store.ungroupedThreads,
      activeWorkspace,
      activeWorkspaceSuffix: activeSuffix,
      overviewOpen: store.prefs.overviewOpen,
      chatColumnMaxWidth: store.prefs.chatColumnMaxWidth,
      bottomTerminalOpen: store.prefs.bottomTerminalOpen,
      bottomTerminalHeight: store.prefs.bottomTerminalHeight,
      onExpandSidebar: () => {
        if (store.prefs.sidebarCollapsed) store.toggleSidebarCollapsed();
      },
      onOpenMobileSidebar: () => setMobileSheetOpen(true),
      onGoBack: handleGoBack,
      onGoForward: handleGoForward,
      onNewChat: handleNewPrimaryChat,
      onOpenSearch: () => setSearchOpen(true),
      onSetOverviewOpen: store.setOverviewOpen,
      onToggleOverview: store.toggleOverviewOpen,
      onChatColumnMaxWidthChange: store.setChatColumnMaxWidth,
      onSelectThread: handleSelectThread,
      onToggleBottomTerminal: store.toggleBottomTerminal,
      onCloseBottomTerminal: () => store.setBottomTerminalOpen(false),
      onBottomTerminalHeightChange: store.setBottomTerminalHeight,
      onOpenWorkspaceFiles: (workspaceId: string) =>
        handleOpenWorkspaceDock("files", workspaceId),
      onOpenWorkspaceGit: (workspaceId: string) =>
        handleOpenWorkspaceDock("git", workspaceId),
      onOpenWorkspaceGitHistory: (workspaceId: string) =>
        handleOpenWorkspaceDock("gitHistory", workspaceId),
      onSetActiveWorkspaceId: store.setActiveWorkspaceId,
    }),
    [
      activeSuffix,
      activeWorkspace,
      handleGoBack,
      handleGoForward,
      handleNewPrimaryChat,
      handleOpenWorkspaceDock,
      handleSelectThread,
      isMobile,
      reserveTrafficLightBand,
      store,
    ],
  );

  const agentNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const a of agents) map.set(a.agent_id, a.name);
    return map;
  }, [agents]);

  const stagePadding = isMobile
    ? "p-0"
    : store.prefs.sidebarCollapsed
      ? "px-2 pb-2"
      : "pr-2 pb-2 pl-0";

  return (
    <ProjectShellProvider value={shellContextValue}>
      <div
        data-project-workspace=""
        className="relative flex h-full min-h-0 w-full flex-1 overflow-hidden bg-sidebar"
      >
        {!isMobile && leftSidebarMotion.isMounted && (
          <>
            <div
              ref={sidebarWrapRef}
              data-sidebar-motion={leftSidebarMotion.phase}
              onAnimationEnd={leftSidebarMotion.onAnimationEnd}
              aria-hidden={leftSidebarMotion.isClosing || undefined}
              className={cn(
                "h-full bg-sidebar",
                leftSidebarMotion.isClosing
                  ? "octop-panel-exit-left pointer-events-none absolute inset-y-0 left-0 z-30 overflow-hidden border-r border-border/50 shadow-lg dark:border-white/8"
                  : "shrink-0 overflow-hidden",
                leftSidebarMotion.isOpening && "octop-panel-enter-left",
              )}
              style={{ width: store.prefs.sidebarWidth }}
            >
              <ProjectSidebar {...sidebarProps} />
            </div>
            {!leftSidebarMotion.isClosing && (
              <div
                role="separator"
                aria-orientation="vertical"
                aria-label={t(
                  "project.sidebar.resizeSidebar",
                  "调整侧边栏宽度",
                )}
                onPointerDown={handleSidebarResizeStart}
                onDoubleClick={() =>
                  store.setSidebarWidth(PROJECT_SIDEBAR_DEFAULT_WIDTH)
                }
                className="group/sidebar-resize flex h-full w-2 shrink-0 cursor-col-resize items-center justify-center bg-transparent"
              >
                <span
                  aria-hidden
                  className="h-10 w-0.5 rounded-full bg-border opacity-0 transition-opacity group-hover/sidebar-resize:opacity-100"
                />
              </div>
            )}
          </>
        )}

        {isMobile && (
          <Sheet open={mobileSheetOpen} onOpenChange={setMobileSheetOpen}>
            <SheetContent
              data-project-workspace=""
              side="left"
              showClose={false}
              className="w-[min(300px,calc(100vw-32px))] gap-0 bg-sidebar p-0"
            >
              <SheetTitle className="sr-only">
                {t("project.sidebar.workspacesTitle", "工作区")}
              </SheetTitle>
              <ProjectSidebar {...sidebarProps} />
            </SheetContent>
          </Sheet>
        )}

        <div
          className={cn(
            "flex min-w-0 min-h-0 flex-1 overflow-hidden",
            stagePadding,
          )}
        >
          {onChatRoute ? (
            children
          ) : (
            <div className="flex min-w-0 min-h-0 flex-1 flex-col overflow-hidden">
              <ProjectStageHeader
                sidebarCollapsed={store.prefs.sidebarCollapsed}
                isMobile={isMobile}
                reserveTrafficLightBand={reserveTrafficLightBand}
                rightEdgeTouchesWindow
                showDivider={isMobile}
                onExpandSidebar={() => {
                  if (store.prefs.sidebarCollapsed) {
                    store.toggleSidebarCollapsed();
                  }
                }}
                onOpenMobileSidebar={() => setMobileSheetOpen(true)}
                onGoBack={handleGoBack}
                onGoForward={handleGoForward}
                onNewChat={handleNewPrimaryChat}
                leftContent={
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => navigate(PROJECT_BASE_PATH)}
                    className="h-7 gap-1.5 px-2 text-xs"
                  >
                    <ArrowLeft className="size-3.5" />
                    {t("project.header.backToChat", "返回对话")}
                  </Button>
                }
              />
              <main
                className={cn(
                  "flex min-w-0 min-h-0 flex-1 flex-col overflow-hidden bg-background",
                  !isMobile &&
                    "rounded-xl border border-border/45 dark:border-white/6",
                )}
              >
                {children}
              </main>
            </div>
          )}
        </div>

        <ProjectQuickSearchDialog
          open={searchOpen}
          onOpenChange={setSearchOpen}
          workspaces={store.workspaces}
          agentThreads={store.agentThreads}
          agentNameById={agentNameById}
          ungroupedThreads={store.ungroupedThreads}
          navSections={navSections}
          onSelectWorkspace={handleNewChatInWorkspace}
          onSelectThread={handleSelectThread}
          onNavigate={handleNavigate}
        />

        <ProjectArchivedThreadsDialog
          open={archivedOpen}
          onOpenChange={setArchivedOpen}
          workspaces={store.workspaces}
          agentNameById={agentNameById}
          onSelectThread={handleSelectThread}
          onDeletedThread={(deletedId) => {
            if (activeThreadId === deletedId) {
              navigate(PROJECT_BASE_PATH, { state: { newChat: true } });
            }
          }}
        />

        {editingWorkspace && (
          <WorkspaceEditorDialog
            open={editorOpen}
            onOpenChange={setEditorOpen}
            editingWorkspace={editingWorkspace}
            agents={agents}
            onCreate={async (body) => {
              const res = await store.createWorkspace(body);
              navigate(
                `${PROJECT_BASE_PATH}/${encodeURIComponent(res.workspace.workspace_id)}`,
                { state: { newChat: true } },
              );
              if (isMobile) setMobileSheetOpen(false);
              dispatchFocusChatComposer();
              return res.workspace;
            }}
            onUpdate={(id, body) => store.updateWorkspace(id, body)}
          />
        )}
      </div>
    </ProjectShellProvider>
  );
}
