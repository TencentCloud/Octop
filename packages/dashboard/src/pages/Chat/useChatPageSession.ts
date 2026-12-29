import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { GraduationCap, Users } from "lucide-react";
import { message as antMessage } from "@/utils/message";
import { useCommittedRef } from "@octop/ui";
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
import { useChatPrefill } from "./hooks/useChatPrefill";
import { useChatBrowserDock } from "./hooks/useChatBrowserDock";
import { isFileToolName } from "./constants";
import { useExpertChatWelcome } from "./hooks/useExpertQuickCards";
import { useChatCatalogs } from "./hooks/useChatCatalogs";
import { useAgent, selectEnabledExperts } from "@/context/AgentContext";
import { useLayoutMode } from "@/context/LayoutModeContext";
import {
  chatBasePathForLayout,
  resolveProjectLayoutMode,
} from "@/layouts/chatHistoryRail";
import { isProjectRuntimeId, workspacesApi } from "@/api/modules/workspaces";
import { notifyWorkspacesChanged } from "@/layouts/ProjectWorkspaceLayout/projectStore";
import { useProjectChatWorkspace } from "./hooks/useProjectChatWorkspace";
import { prefetchVoiceConfig } from "@/hooks/useVoiceConfig";
import {
  canReadAgentRuntimeStatus,
  isSharedExpertViewer,
} from "@/utils/sharedExpert";
import { isRemoteShadowAgent } from "@/utils/remoteExpert";
import { isTeamAgent } from "@/utils/teamAgent";
import { publicShareAvailable } from "./utils/publicShareHost";
import { findPendingAsk, hasPendingHitl } from "./utils/pendingHitl";
import { isAgentChatReady } from "@/utils/agentError";
import { useMemoryMaintenance } from "./hooks/useMemoryMaintenance";
import { useHistoryMigration } from "./hooks/useHistoryMigration";
import { latestTodoPlan } from "@/utils/parseWriteTodos";
import { usePluginToolUis } from "@/plugins/toolRenderers";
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
  const isProjectLayout = resolveProjectLayoutMode(
    location.pathname,
    layoutMode,
  );
  const chatBasePath = chatBasePathForLayout(isProjectLayout);
  const routeWorkspaceId = isProjectRuntimeId(routeAgentId)
    ? (routeAgentId ?? null)
    : null;
  const queryWorkspaceParam = searchParams.get("workspace");
  const queryDockParam = searchParams.get("dock");
  const canTerminal = userCan(user, "terminal");
  const canConfigureModels = navAllowed(user, "models");
  const chatHistoryRail = useChatHistoryRail();
  const [shareTarget, setShareTarget] = useState<{
    agentId: string;
    threadId: string;
  } | null>(null);
  const openShare = useCallback((tid: string, agentId?: string | null) => {
    if (!publicShareAvailable() || !agentId || !tid) return;
    if (isRemoteShadowAgent({ agent_id: agentId })) return;
    setShareTarget({ agentId, threadId: tid });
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

  const { prefillInputRef, chatInputRef } = useChatPrefill();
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
  const isProjectRuntime = isProjectRuntimeId(resolvedAgentId);
  const hitlEnabled = useHitlEnabled(resolvedAgentId);
  const activeAgent = useMemo(
    () =>
      isProjectRuntime
        ? null
        : (agents.find((a) => a.agent_id === resolvedAgentId) ?? null),
    [agents, isProjectRuntime, resolvedAgentId],
  );
  // Cloud/bridge shadows already live elsewhere — no local public share URL.
  const shareLinks =
    publicShareAvailable() &&
    !isProjectRuntime &&
    !isRemoteShadowAgent(activeAgent ?? {});
  const agentChatReady = isProjectRuntime
    ? true
    : isAgentChatReady(activeAgent?.state, activeAgent);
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
  const noAgents = isProjectRuntime
    ? false
    : !agentsLoading && agents.length === 0;

  const sidebarAgents = useMemo(
    () => selectEnabledExperts(agents, resolvedAgentId, { pinActive: false }),
    [agents, resolvedAgentId],
  );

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
    chatBasePath,
    queryWorkspaceParam: queryWorkspaceParam || routeWorkspaceId,
    activeAgent,
    agents,
    resolvedAgentId,
    activeThreadId,
    sessions,
    setActiveAgent,
    navigate,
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

  const [draftExpertId, setDraftExpertId] = useState<string | null>(null);
  const activeSessionExpertId = useMemo(() => {
    if (!activeThreadId) return null;
    return sessions.find((s) => s.id === activeThreadId)?.expertId ?? null;
  }, [activeThreadId, sessions]);
  const activeProjectExpertId = isProjectRuntime
    ? activeThreadId
      ? activeSessionExpertId
      : draftExpertId
    : null;
  useEffect(() => {
    if (!isProjectRuntime || !resolvedAgentId) return;
    const key = activeThreadId || resolvedAgentId;
    chatStore.setSessionExpertId(key, activeProjectExpertId);
  }, [
    activeProjectExpertId,
    activeThreadId,
    isProjectRuntime,
    resolvedAgentId,
  ]);
  const handleSelectProjectExpert = useCallback(
    async (nextExpertId: string | null) => {
      if (!isProjectRuntime || !resolvedAgentId) return;
      if (!activeThreadId) {
        setDraftExpertId(nextExpertId);
        chatStore.setSessionExpertId(resolvedAgentId, nextExpertId);
        return;
      }
      try {
        await workspacesApi.setThreadExpert(activeThreadId, nextExpertId);
        chatStore.setSessionExpertId(activeThreadId, nextExpertId);
        await fetchSessions(activeThreadId);
        notifyWorkspacesChanged();
        antMessage.success(
          nextExpertId
            ? t("project.expertPicker.switched", "已切换专家")
            : t("project.expertPicker.detached", "已取消专家"),
        );
      } catch (err) {
        antMessage.error(
          err instanceof Error
            ? err.message
            : t("project.expertPicker.switchFailed", "切换专家失败"),
        );
      }
    },
    [activeThreadId, fetchSessions, isProjectRuntime, resolvedAgentId, t],
  );

  useEffect(() => {
    if (
      routeAgentId &&
      !isProjectRuntimeId(routeAgentId) &&
      routeAgentId !== activeAgentId
    ) {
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
  const anchorWindowActiveRef = useCommittedRef(anchorWindowActive);
  const exitAnchorWindowRef = useCommittedRef(exitAnchorWindow);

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
  }, [
    activeThreadId,
    anchorWindowActiveRef,
    exitAnchorWindowRef,
    openAnchorWindow,
    resolvedAgentId,
  ]);
  const scheduledRun = useThreadExecution(resolvedAgentId, activeThreadId);
  const scheduledLocksInput =
    scheduledRun.phase === "running" || scheduledRun.phase === "queued";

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

  const dock = useChatBrowserDock({
    threadId,
    activeThreadId,
    resolvedAgentId,
    activeAgent,
    agents,
    agentChatReady,
    trajectoryEnabled,
    sharedExpertViewer,
    canTerminal,
    isMobile,
    isProjectLayout,
    effectiveWorkspaceId,
    queryDockParam,
    messages,
    sessions,
    setDraftWorkspaceId,
    setSearchParams,
    navigate,
    t,
  });

  const { openFileAt } = dock;
  const fileJumpGenRef = useRef(0);
  const userIdRef = useRef<number | null>(user?.id ?? null);
  useEffect(() => {
    userIdRef.current = user?.id ?? null;
  }, [user?.id]);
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
  return {
    ...dock,
    ProfileIcon,
    activeAgent,
    activeThreadId,
    activeTurnId,
    lastTurn,
    agentChatReady,
    agentProfileOpen,
    agents,
    agentsLoading,
    browserRecording,
    browserRecordingId,
    canConfigureModels,
    canTerminal,
    cancelStream,
    chatBasePath,
    chatHistoryRail,
    chatInputRef,
    chatSkills,
    chatSubagents,
    clearMessages,
    contextUsage,
    createSession,
    deleteSession,
    editAndResend,
    ensureThreadInList,
    expertQuickCards,
    fetchSessions,
    handleFetchAllSessions,
    handleLoadMoreSessions,
    handleRefreshSessions,
    handleSidebarResizeStart,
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
    activeProjectExpertId,
    handleSelectProjectExpert,
    isProjectRuntime,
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
    openShare,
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
    trajectoryEnabled,
    turnRailVisible,
    unreadyExperts,
    user,
    welcomeSuffix,
  };
}

export type ChatPageSession = ReturnType<typeof useChatPageSession>;
