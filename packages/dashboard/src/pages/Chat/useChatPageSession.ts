import {
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  useMemo,
} from "react";
import { useTranslation } from "react-i18next";
import {
  useNavigate,
  useParams,
  useLocation,
  useSearchParams,
} from "react-router-dom";
import { GraduationCap, Users } from "lucide-react";
import { message as antMessage } from "@/utils/message";
import { showConfirmModal } from "@/utils/confirmModal";
import { useIsMobile } from "@/hooks/useIsMobile";
import { useHitlEnabled } from "@/hooks/useHitlEnabled";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import { navAllowed, userCan } from "@/utils/permissions";
import { useChat } from "./hooks/useChat";
import { useThreadExecution } from "./hooks/useThreadExecution";
import { useSessions, fetchAndSyncSessionArtifacts } from "./hooks/useSessions";
import * as chatStore from "./hooks/chatStore";
import { useChatSidebarState } from "./hooks/useChatSidebarState";
import { useChatHistoryRail } from "./hooks/useChatHistoryRail";
import { useChatDockPanel } from "./hooks/useChatDockPanel";
import { useBrowserToolDetection } from "./hooks/useBrowserToolDetection";
import { listDockFilePathsForTree } from "./utils/dockFilePath";
import {
  shouldJumpToChromeInstall,
  WORKBENCH_BROWSER_PATH,
} from "./utils/chromeInstallGate";
import { isBrowserToolName, isFileToolName } from "./constants";
import { browserApi } from "@/api/modules/browser";
import { type ChatInputHandle } from "./components/ChatInput";
import { useExpertChatWelcome } from "./hooks/useExpertQuickCards";
import { useChatCatalogs } from "./hooks/useChatCatalogs";
import { useAgent, selectEnabledExperts } from "@/context/AgentContext";
import { useLayoutMode } from "@/context/LayoutModeContext";
import { useProjectChatWorkspace } from "./hooks/useProjectChatWorkspace";
import {
  WORKSPACE_OPEN_DOCK_EVENT,
  type OpenWorkspaceDockDetail,
} from "@/layouts/ProjectWorkspaceLayout/types";
import { useBrowserSessionState } from "@/hooks/useBrowserSessionState";
import { prefetchVoiceConfig } from "@/hooks/useVoiceConfig";
import {
  canReadAgentRuntimeStatus,
  isSharedExpertViewer,
} from "@/utils/sharedExpert";
import { isRemoteShadowAgent } from "@/utils/remoteExpert";
import { isTeamAgent } from "@/utils/teamAgent";
import type { ChatDockAddTabHandlers } from "./components/ChatDockPanel";
import { dockTabIdForToolCall } from "./ChatToolDockContext";
import { publicShareAvailable } from "./utils/publicShareHost";
import { findPendingAsk, hasPendingHitl } from "./utils/pendingHitl";
import { isAgentChatReady } from "@/utils/agentError";
import { useMemoryMaintenance } from "./hooks/useMemoryMaintenance";
import { useHistoryMigration } from "./hooks/useHistoryMigration";
import { latestTodoPlan } from "@/utils/parseWriteTodos";
import {
  usePluginToolUis,
  setPluginUiDockHandlers,
} from "@/plugins/toolRenderers";
import {
  peekPendingSearchJump,
  takePendingSearchJump,
} from "@/components/GlobalSearch/globalSearchSession";
import { revalidateSearchFileJump } from "./utils/searchFileJump";

export function useChatPageSession() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  prefetchVoiceConfig();
  const { agentId: routeAgentId, threadId } = useParams<{
    agentId?: string;
    threadId?: string;
  }>();
  usePluginToolUis({
    agentId: routeAgentId ?? null,
    threadId: threadId ?? null,
  });
  const isMobile = useIsMobile();
  const user = useCurrentUser();
  const { layoutMode } = useLayoutMode();
  const isProjectLayout = layoutMode === "project";
  const queryWorkspaceParam = searchParams.get("workspace");
  const queryDockParam = searchParams.get("dock");
  const canTerminal = userCan(user, "terminal");
  const canConfigureModels = navAllowed(user, "models");
  const chatHistoryRail = useChatHistoryRail();
  const [shareTarget, setShareTarget] = useState<{
    agentId: string;
    threadId: string;
  } | null>(null);
  const openShare = useCallback((threadId: string, agentId?: string | null) => {
    if (!publicShareAvailable() || !agentId || !threadId) return;
    if (isRemoteShadowAgent({ agent_id: agentId })) return;
    setShareTarget({ agentId, threadId });
  }, []);
  const [browserRecording, setBrowserRecording] = useState(false);
  const [browserRecordingId, setBrowserRecordingId] = useState<string | null>(
    null,
  );
  const [, setBrowserLastRecordingId] = useState<string | null>(null);
  const {
    sidebarOpen,
    setSidebarOpen,
    sidebarWidth,
    isSidebarResizing,
    sidebarElRef,
    handleSidebarResizeStart,
  } = useChatSidebarState(isMobile);

  // Pre-fill text from router state or module-level pending prefill
  // (set by cron-jobs suggestions before navigating here).
  // Stored as a ref (not state) so it never triggers a parent re-render —
  // re-renders would cause ChatInput to receive a new initialText prop and
  // potentially overwrite text the user is already editing.
  const prefillInputRef = useRef(
    chatStore.consumePendingPrefillText() ||
      ((location.state as { prefillInput?: string } | null)?.prefillInput ??
        ""),
  );
  // Imperative handle to push a new prefill into the already-mounted ChatInput.
  const chatInputRef = useRef<ChatInputHandle | null>(null);

  // Clear the router state after consuming prefillInput so it doesn't persist
  // on subsequent visits or page refreshes.
  const clearPrefillRouteState = useEffectEvent(() => {
    if (prefillInputRef.current) {
      navigate(location.pathname, { replace: true, state: {} });
    }
  });
  useEffect(() => {
    clearPrefillRouteState();
  }, []);

  // When location.state arrives with a new prefillInput (component already mounted,
  // user navigated here again from another page), push it imperatively so we
  // never trigger a parent re-render that could disrupt the user's editing.
  useEffect(() => {
    const pending = chatStore.consumePendingPrefillText();
    const val =
      pending ||
      ((location.state as { prefillInput?: string } | null)?.prefillInput ??
        "");
    if (val && val !== prefillInputRef.current) {
      prefillInputRef.current = val;
      chatInputRef.current?.setPrefillText(val);
      navigate(location.pathname, { replace: true, state: {} });
    }
  }, [location.state, location.pathname, navigate]);

  const activeThreadId = threadId || null;

  const {
    activeAgentId,
    agents,
    setActiveAgent,
    refresh: refreshAgents,
    loading: agentsLoading,
  } = useAgent((state) => ({
    activeAgentId: state.activeAgentId,
    agents: state.agents,
    setActiveAgent: state.setActiveAgent,
    refresh: state.refresh,
    loading: state.loading,
  }));
  const resolvedAgentId = routeAgentId || activeAgentId;
  const hitlEnabled = useHitlEnabled(resolvedAgentId);
  const activeAgent = useMemo(
    () => agents.find((a) => a.agent_id === resolvedAgentId) ?? null,
    [agents, resolvedAgentId],
  );
  // Cloud/bridge shadows already live elsewhere — no local public share URL.
  const shareLinks =
    publicShareAvailable() && !isRemoteShadowAgent(activeAgent ?? {});
  const agentChatReady = isAgentChatReady(activeAgent?.state, activeAgent);
  const trajectoryEnabled =
    activeAgent !== null && activeAgent.config?.enable_trajectory !== false;
  const sharedExpertViewer = isSharedExpertViewer(activeAgent ?? {}, user);
  const isTeamChat = isTeamAgent(activeAgent);
  const isManagedChat = activeAgent?.kind === "managed";
  const [agentProfileOpen, setAgentProfileOpen] = useState(false);
  const [profileAgentId, setProfileAgentId] = useState<string | null>(null);
  const profileAgent = useMemo(() => {
    if (!profileAgentId || profileAgentId === activeAgent?.agent_id) {
      return activeAgent;
    }
    const found = agents.find((item) => item.agent_id === profileAgentId);
    if (found) return found;
    if (!activeAgent) return null;
    return {
      ...activeAgent,
      agent_id: profileAgentId,
      name: profileAgentId,
      kind: "expert",
      member_ids: undefined,
      description: null,
    };
  }, [profileAgentId, agents, activeAgent]);
  const profileOpenLabel = isTeamChat
    ? t("chat.agentProfile.openTeam")
    : t("chat.agentProfile.open");
  const ProfileIcon = isTeamChat ? Users : GraduationCap;
  const noAgents = !agentsLoading && agents.length === 0;

  // Sidebar only lists "enabled" experts (harness running). Stopped / failed
  // experts are hidden so the nav stays focused on agents that can actually
  // chat right now — including the focused expert the user just stopped. The
  // main panel still renders ``AgentNotReadyScreen`` on the same URL so users
  // see a clear path back to ``/experts`` to re-enable it.
  const sidebarAgents = useMemo(
    () => selectEnabledExperts(agents, resolvedAgentId, { pinActive: false }),
    [agents, resolvedAgentId],
  );

  /**
   * Experts the user owns that are not chat-ready. The history rail only lists
   * agents that can chat, so it needs this to tell "you have no experts" apart
   * from "none of yours are running" before offering the create-expert nudge.
   */
  const unreadyExperts = Math.max(0, agents.length - sidebarAgents.length);

  const {
    status: memoryMaint,
    visible: memoryMaintVisible,
    blocking: memoryMaintBlocking,
    connectionLost: memoryMaintConnectionLost,
  } = useMemoryMaintenance(
    resolvedAgentId,
    agentChatReady &&
      !noAgents &&
      canReadAgentRuntimeStatus(activeAgent ?? {}, user),
  );
  const historyMigration = useHistoryMigration(
    resolvedAgentId,
    agentChatReady && !noAgents && !sharedExpertViewer,
  );

  const { quickCards: expertQuickCards, welcomeSuffix } =
    useExpertChatWelcome(activeAgent);
  const { chatSkills, chatSubagents } = useChatCatalogs(
    activeAgent,
    user,
    agentsLoading,
  );
  const [turnRailVisible, setTurnRailVisible] = useState(false);
  const {
    sessions,
    loading: sessionsLoading,
    hasMore: sessionsHasMore,
    loadingMore: sessionsLoadingMore,
    createSession,
    deleteSession,
    renameSession,
    pinSession,
    fetchSessions,
    loadMoreSessions,
    fetchAllSessions,
    ensureThreadInList,
  } = useSessions(resolvedAgentId ?? null);

  const {
    projectWorkspaces,
    setDraftWorkspaceId,
    workspaceEditorOpen,
    setWorkspaceEditorOpen,
    effectiveWorkspaceId,
    handleSelectWorkspace,
  } = useProjectChatWorkspace({
    isProjectLayout,
    queryWorkspaceParam,
    activeAgent,
    agents,
    resolvedAgentId,
    activeThreadId,
    sessions,
    setActiveAgent,
    setSearchParams,
    t,
  });

  const handleLoadMoreSessions = useCallback(() => {
    void loadMoreSessions(activeThreadId ?? undefined);
  }, [loadMoreSessions, activeThreadId]);

  const handleFetchAllSessions = useCallback(() => {
    void fetchAllSessions(activeThreadId ?? undefined);
  }, [fetchAllSessions, activeThreadId]);

  const handleRefreshSessions = useCallback(() => {
    return fetchSessions(activeThreadId ?? undefined);
  }, [fetchSessions, activeThreadId]);

  useEffect(() => {
    if (routeAgentId && routeAgentId !== activeAgentId) {
      setActiveAgent(routeAgentId);
    }
  }, [routeAgentId, activeAgentId, setActiveAgent]);

  // Agent profile is agent-scoped — close when switching between two agents.
  const prevProfileAgentRef = useRef(resolvedAgentId);
  useEffect(() => {
    const prev = prevProfileAgentRef.current;
    prevProfileAgentRef.current = resolvedAgentId;
    if (prev == null || resolvedAgentId == null || prev === resolvedAgentId) {
      return;
    }
    setAgentProfileOpen(false);
    setProfileAgentId(null);
  }, [resolvedAgentId]);

  // Weak stream resume may skip intermediate tokens — hint once after rebind.
  useEffect(() => {
    return chatStore.onStreamEvent((event) => {
      if (event.kind === "streamResume") {
        const key = activeThreadId || "__empty__";
        if (event.sessionId !== key) return;
        antMessage.info(t("chat.streamResumed"));
        return;
      }
      if (event.kind !== "streamEnd") return;
      const key = activeThreadId || "__empty__";
      if (event.sessionId !== key || !resolvedAgentId || key === "__empty__") {
        return;
      }
      void fetchAndSyncSessionArtifacts(resolvedAgentId, key);
    });
  }, [activeThreadId, resolvedAgentId, t]);

  // Refresh thread artifacts after file-producing tools finish (mid-turn updates).
  useEffect(() => {
    return chatStore.onToolEvent((event) => {
      if (event.kind !== "toolDone") return;
      const key = activeThreadId || "__empty__";
      if (event.sessionId !== key || !resolvedAgentId || key === "__empty__") {
        return;
      }
      if (!isFileToolName(event.toolName)) return;
      void fetchAndSyncSessionArtifacts(resolvedAgentId, key);
    });
  }, [activeThreadId, resolvedAgentId]);

  const {
    messages,
    isStreaming,
    thinkingStartedAt,
    historyLoading,
    historyError,
    historyHasMore,
    historyLoadingMore,
    historyRefreshing,
    historyHydrated,
    runUsage,
    contextUsage,
    pendingPlanPath,
    liveSpeakers,
    lastTurn,
    activeTurnId,
    sendMessage,
    editAndResend,
    cancelStream,
    loadHistory,
    loadMoreHistory,
    loadNewerHistory,
    refreshHistory,
    retryHistory,
    clearMessages,
    resumeHitl,
    openAnchorWindow,
    exitAnchorWindow,
    resetAnchorWindow,
    anchorWindowActive,
    anchorLoading,
    targetAnchorKey,
    anchorStale,
    anchorNotice,
    historyHasNewer,
  } = useChat(activeThreadId, resolvedAgentId, isTeamChat);
  const [searchJumpHold, setSearchJumpHold] = useState(() =>
    Boolean(
      peekPendingSearchJump()?.kind === "conversation" &&
      peekPendingSearchJump()?.anchorKey,
    ),
  );
  const searchJumpGenRef = useRef(0);
  const anchorWindowActiveRef = useRef(anchorWindowActive);
  anchorWindowActiveRef.current = anchorWindowActive;
  const exitAnchorWindowRef = useRef(exitAnchorWindow);
  exitAnchorWindowRef.current = exitAnchorWindow;

  useEffect(() => {
    const applyJump = () => {
      const jump = peekPendingSearchJump();
      if (!jump || jump.kind === "file") {
        setSearchJumpHold(false);
        return;
      }
      if (jump.agentId && resolvedAgentId && jump.agentId !== resolvedAgentId) {
        return;
      }
      if (jump.threadId && jump.threadId !== activeThreadId) return;
      takePendingSearchJump();
      if (jump.kind === "conversation" && jump.threadId && jump.anchorKey) {
        const gen = ++searchJumpGenRef.current;
        setSearchJumpHold(true);
        void openAnchorWindow(jump.threadId, jump.anchorKey).finally(() => {
          if (searchJumpGenRef.current === gen) setSearchJumpHold(false);
        });
      } else {
        setSearchJumpHold(false);
        if (anchorWindowActiveRef.current) {
          void exitAnchorWindowRef.current();
        }
      }
    };
    applyJump();
    window.addEventListener("octop:search-jump", applyJump);
    const jumpGen = searchJumpGenRef;
    return () => {
      ++jumpGen.current;
      setSearchJumpHold(false);
      window.removeEventListener("octop:search-jump", applyJump);
    };
  }, [activeThreadId, openAnchorWindow, resolvedAgentId]);
  const scheduledRun = useThreadExecution(resolvedAgentId, activeThreadId);
  const scheduledLocksInput =
    scheduledRun.phase === "running" || scheduledRun.phase === "queued";

  // A scheduled run can start while the user is already viewing this
  // conversation: re-subscribe so its tokens stream in instead of waiting
  // for the next history refresh.
  useEffect(() => {
    if (!resolvedAgentId || !activeThreadId) return;
    if (scheduledRun.phase === "idle" || isStreaming) return;
    void chatStore.attachThread(
      activeThreadId,
      resolvedAgentId,
      activeThreadId,
    );
  }, [scheduledRun.phase, activeThreadId, resolvedAgentId, isStreaming]);

  const sawScheduledRun = useRef(false);
  useEffect(() => {
    if (!activeThreadId) return;
    if (scheduledRun.phase !== "idle") {
      sawScheduledRun.current = true;
      return;
    }
    if (!sawScheduledRun.current) return;
    sawScheduledRun.current = false;
    chatStore.settleIdleCronTurn(activeThreadId);
  }, [scheduledRun.phase, activeThreadId]);

  const hasPendingHitlPause = useMemo(
    () => hasPendingHitl(messages),
    [messages],
  );
  const pendingAsk = useMemo(() => findPendingAsk(messages), [messages]);
  const todoPlan = useMemo(() => latestTodoPlan(messages), [messages]);
  const todoPlanLive =
    Boolean(todoPlan?.inLatestTurn) && (isStreaming || liveSpeakers.length > 0);

  const { hasBrowserTool, setHasBrowserTool } = useBrowserToolDetection(
    activeThreadId,
    messages,
  );

  const {
    sessionId: browserSessionId,
    state: browserSessionState,
    controlOwner: browserControlOwner,
    environment: browserEnvironment,
    refresh: refreshBrowserSession,
  } = useBrowserSessionState(
    threadId,
    hasBrowserTool,
    activeAgent?.bridge ? activeAgent.bridge_connection_id : null,
  );

  const onBrowserToolDone = useEffectEvent(() => {
    void refreshBrowserSession();
  });

  useEffect(() => {
    return chatStore.onToolEvent((event) => {
      if (
        event.kind === "toolDone" &&
        event.sessionId === (activeThreadId ?? "") &&
        isBrowserToolName(event.toolName)
      ) {
        onBrowserToolDone();
      }
    });
  }, [activeThreadId]);

  const {
    dockOpen,
    dockMode,
    openTabs,
    activeTabId,
    panelSizes: dockPanelSizes,
    commitPanelSize,
    handleClose: handleDockClose,
    handleModeChange: handleDockModeChange,
    openFileList,
    openFileAt,
    openKnowledgeCitation,
    openWorkspaceTab,
    openBrowserTab,
    openTerminalTab,
    openTrajectoryTab,
    toggleTrajectoryPanel,
    openGitTab,
    openGitHistoryTab,
    openTurnDiffTab,
    toggleBrowserPanel,
    toggleWorkspacePanel,
    toggleSidePanel,
    toggleTerminalPanel,
    openToolUiTab,
    focusToolUiTab,
    closeTab: closeDockTab,
    setActiveTab: setDockActiveTab,
  } = useChatDockPanel(isMobile, resolvedAgentId);

  const fileJumpGenRef = useRef(0);
  const userIdRef = useRef<number | null>(user?.id ?? null);
  userIdRef.current = user?.id ?? null;
  useEffect(() => {
    ++fileJumpGenRef.current;
    const applyFileJump = () => {
      const jump = peekPendingSearchJump();
      if (!jump || jump.kind !== "file") return;
      if (!resolvedAgentId || !activeThreadId) return;
      if (jump.agentId !== resolvedAgentId) return;
      if (jump.threadId && jump.threadId !== activeThreadId) return;
      takePendingSearchJump();
      const requestGen = ++fileJumpGenRef.current;
      const requestUserId = userIdRef.current;
      void revalidateSearchFileJump(jump).then((verified) => {
        if (requestGen !== fileJumpGenRef.current) return;
        if (userIdRef.current !== requestUserId) return;
        if (verified.status === "missing") {
          antMessage.warning(
            t("chat.globalSearch.fileMissing", "文件已缺失，仍可回到会话"),
          );
          return;
        }
        if (verified.status !== "ok") {
          antMessage.warning(
            t("chat.globalSearch.fileDenied", "无法打开该文件"),
          );
          return;
        }
        openFileAt(
          verified.file.relative_path,
          verified.file.producer_agent_id,
        );
      });
    };
    applyFileJump();
    window.addEventListener("octop:search-jump", applyFileJump);
    const fileGen = fileJumpGenRef;
    return () => {
      ++fileGen.current;
      window.removeEventListener("octop:search-jump", applyFileJump);
    };
  }, [activeThreadId, openFileAt, resolvedAgentId, t, user?.id]);

  const chromeCheckInFlightRef = useRef(false);
  const bridgeConnectionId =
    activeAgent?.bridge && activeAgent.bridge_connection_id
      ? activeAgent.bridge_connection_id
      : null;
  const ensureChromeThen = useCallback(
    async (then: () => void) => {
      // A live session means Chrome is already running — skip the probe.
      if (!browserSessionId) {
        if (chromeCheckInFlightRef.current) return;
        chromeCheckInFlightRef.current = true;
        try {
          const env = await browserApi.checkEnvStatus(resolvedAgentId);
          if (shouldJumpToChromeInstall(env)) {
            // Peer Chromium install is not tunneled — only nudge local install UX.
            if (bridgeConnectionId) {
              showConfirmModal(
                {
                  title: t("browserWorkspace.chromeMissingTitle"),
                  content: t("chat.remoteExpert.manageToast"),
                  okText: t("common.confirm"),
                  cancelText: t("common.cancel"),
                },
                { isMobile },
              );
              return;
            }
            showConfirmModal(
              {
                title: t("browserWorkspace.chromeMissingTitle"),
                content: t("browserWorkspace.chromeMissingJumpToInstall"),
                okText: t("common.confirm"),
                cancelText: t("common.cancel"),
                onOk: () => {
                  navigate(WORKBENCH_BROWSER_PATH);
                },
              },
              { isMobile },
            );
            return;
          }
        } catch {
          // Probe failed — keep the existing open-panel behavior.
        } finally {
          chromeCheckInFlightRef.current = false;
        }
      }
      then();
    },
    [
      browserSessionId,
      bridgeConnectionId,
      isMobile,
      navigate,
      resolvedAgentId,
      t,
    ],
  );

  const handleToggleBrowserPanel = useCallback(() => {
    void ensureChromeThen(toggleBrowserPanel);
  }, [ensureChromeThen, toggleBrowserPanel]);

  const handleOpenBrowserTab = useCallback(() => {
    void ensureChromeThen(openBrowserTab);
  }, [ensureChromeThen, openBrowserTab]);

  useEffect(() => {
    const onOpenDock = (event: Event) => {
      const detail = (event as CustomEvent<OpenWorkspaceDockDetail>).detail;
      if (!detail) return;
      if (detail.workspaceId && !activeThreadId) {
        setDraftWorkspaceId(detail.workspaceId);
      }
      if (detail.tab === "files") openWorkspaceTab();
      else if (detail.tab === "git") openGitTab();
      else if (detail.tab === "terminal") openTerminalTab();
    };
    window.addEventListener(WORKSPACE_OPEN_DOCK_EVENT, onOpenDock);
    return () =>
      window.removeEventListener(WORKSPACE_OPEN_DOCK_EVENT, onOpenDock);
  }, [
    activeThreadId,
    openGitTab,
    openTerminalTab,
    openWorkspaceTab,
    setDraftWorkspaceId,
  ]);

  useEffect(() => {
    if (!queryDockParam) return;
    if (queryDockParam === "files") openWorkspaceTab();
    else if (queryDockParam === "git") openGitTab();
    else if (queryDockParam === "terminal") openTerminalTab();
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete("dock");
        return next;
      },
      { replace: true },
    );
  }, [
    openGitTab,
    openTerminalTab,
    openWorkspaceTab,
    queryDockParam,
    setSearchParams,
  ]);

  const dockAddTab = useMemo((): ChatDockAddTabHandlers => {
    const handlers: ChatDockAddTabHandlers = {
      onOpenBrowser: handleOpenBrowserTab,
    };
    if (!sharedExpertViewer) {
      handlers.onOpenWorkspace = openWorkspaceTab;
      handlers.workspaceDisabled = !agentChatReady && !effectiveWorkspaceId;
      handlers.workspaceDisabledHint = t("workspace.requiresRunning");
      handlers.onOpenFiles = openFileList;
    }
    if (canTerminal) {
      handlers.onOpenTerminal = openTerminalTab;
    }
    handlers.onOpenGit = openGitTab;
    if (trajectoryEnabled) {
      handlers.onOpenTrajectory = openTrajectoryTab;
      handlers.trajectoryDisabled = !agentChatReady || !activeThreadId;
      handlers.trajectoryDisabledHint = !agentChatReady
        ? t("workspace.requiresRunning")
        : !activeThreadId
          ? t(
              "chat.trajectorySelectSession",
              "Select a session to view trajectory",
            )
          : undefined;
    }
    return handlers;
  }, [
    activeThreadId,
    agentChatReady,
    canTerminal,
    effectiveWorkspaceId,
    handleOpenBrowserTab,
    openFileList,
    openGitTab,
    openTerminalTab,
    openTrajectoryTab,
    openWorkspaceTab,
    sharedExpertViewer,
    t,
    trajectoryEnabled,
  ]);

  const closeToolUiPanel = useCallback(
    (callId: string) => {
      closeDockTab(dockTabIdForToolCall(callId));
    },
    [closeDockTab],
  );

  useEffect(() => {
    setPluginUiDockHandlers({
      openSidePanel: openToolUiTab,
      closeSidePanel: closeToolUiPanel,
    });
    return () => setPluginUiDockHandlers({});
  }, [openToolUiTab, closeToolUiPanel]);

  const composerSession = useMemo(
    () => sessions.find((session) => session.id === activeThreadId) ?? null,
    [sessions, activeThreadId],
  );

  const panelFilePaths = useMemo(() => {
    const fromTabs = openTabs
      .filter((tab) => tab.kind === "file")
      .map((tab) => ({
        path: tab.path,
        ...(tab.agentId ? { agentId: tab.agentId } : {}),
      }));
    const fromThread = (composerSession?.artifacts ?? []).map((item) => ({
      path: item.path,
      ...(item.agent_id ? { agentId: item.agent_id } : {}),
    }));
    return listDockFilePathsForTree(
      [...fromThread, ...fromTabs],
      resolvedAgentId,
    );
  }, [openTabs, resolvedAgentId, composerSession?.artifacts]);

  const dockAgentNameById = useMemo(() => {
    const map: Record<string, string> = {};
    for (const a of agents) {
      if (a.agent_id) map[a.agent_id] = a.name || a.agent_id;
    }
    return map;
  }, [agents]);
  return {
    ProfileIcon,
    activeAgent,
    activeTabId,
    activeThreadId,
    activeTurnId,
    lastTurn,
    agentChatReady,
    agentProfileOpen,
    agents,
    agentsLoading,
    bridgeConnectionId,
    browserControlOwner,
    browserEnvironment,
    browserRecording,
    browserRecordingId,
    browserSessionId,
    browserSessionState,
    canConfigureModels,
    canTerminal,
    cancelStream,
    chatHistoryRail,
    chatInputRef,
    chatSkills,
    chatSubagents,
    clearMessages,
    closeDockTab,
    closeToolUiPanel,
    commitPanelSize,
    composerSession,
    contextUsage,
    createSession,
    deleteSession,
    dockAddTab,
    dockAgentNameById,
    dockMode,
    dockOpen,
    dockPanelSizes,
    editAndResend,
    ensureThreadInList,
    expertQuickCards,
    fetchSessions,
    focusToolUiTab,
    handleDockClose,
    handleDockModeChange,
    handleFetchAllSessions,
    handleLoadMoreSessions,
    handleRefreshSessions,
    handleSidebarResizeStart,
    handleToggleBrowserPanel,
    hasBrowserTool,
    hasPendingHitlPause,
    historyError,
    historyHasMore,
    historyHasNewer,
    historyHydrated,
    historyLoading,
    historyLoadingMore,
    historyMigration,
    historyRefreshing,
    hitlEnabled,
    anchorLoading,
    anchorNotice,
    anchorStale,
    anchorWindowActive,
    exitAnchorWindow,
    loadNewerHistory,
    openAnchorWindow,
    resetAnchorWindow,
    searchJumpHold,
    targetAnchorKey,
    isManagedChat,
    isProjectLayout,
    isMobile,
    projectWorkspaces,
    effectiveWorkspaceId,
    handleSelectWorkspace,
    workspaceEditorOpen,
    setWorkspaceEditorOpen,
    isSidebarResizing,
    isStreaming,
    isTeamChat,
    liveSpeakers,
    loadHistory,
    loadMoreHistory,
    memoryMaint,
    memoryMaintBlocking,
    memoryMaintConnectionLost,
    memoryMaintVisible,
    messages,
    navigate,
    noAgents,
    openBrowserTab,
    openFileAt,
    openFileList,
    openGitHistoryTab,
    openGitTab,
    openKnowledgeCitation,
    openShare,
    openTabs,
    openToolUiTab,
    openTurnDiffTab,
    panelFilePaths,
    pendingAsk,
    pendingPlanPath,
    pinSession,
    prefillInputRef,
    profileAgent,
    profileOpenLabel,
    refreshAgents,
    refreshHistory,
    renameSession,
    resolvedAgentId,
    resumeHitl,
    retryHistory,
    routeAgentId,
    runUsage,
    scheduledLocksInput,
    scheduledRun,
    sendMessage,
    sessions,
    sessionsHasMore,
    sessionsLoading,
    sessionsLoadingMore,
    setActiveAgent,
    setAgentProfileOpen,
    setBrowserLastRecordingId,
    setBrowserRecording,
    setBrowserRecordingId,
    setDockActiveTab,
    setHasBrowserTool,
    setProfileAgentId,
    setShareTarget,
    setSidebarOpen,
    setTurnRailVisible,
    shareLinks,
    shareTarget,
    sharedExpertViewer,
    sidebarAgents,
    sidebarElRef,
    sidebarOpen,
    sidebarWidth,
    t,
    thinkingStartedAt,
    threadId,
    todoPlan,
    todoPlanLive,
    toggleSidePanel,
    toggleTerminalPanel,
    toggleTrajectoryPanel,
    toggleWorkspacePanel,
    trajectoryEnabled,
    turnRailVisible,
    unreadyExperts,
    user,
    welcomeSuffix,
  };
}

export type ChatPageSession = ReturnType<typeof useChatPageSession>;
