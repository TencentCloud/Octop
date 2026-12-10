import { useState, useCallback, useEffect, useRef, useMemo } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams, useLocation } from "react-router-dom";
import {
  PanelLeftOpen,
  GraduationCap,
  Users,
  Globe,
  FilePen,
  Terminal,
  FolderOpen,
  Activity,
  Link2,
} from "lucide-react";
import { Alert, Button, Tooltip } from "@/ui";
import { cn } from "@octop/ui";
import { message as antMessage } from "@/utils/message";
import { showConfirmModal } from "../../utils/confirmModal";
import PlanReadyCard from "./components/PlanReadyCard";
import { useIsMobile } from "../../hooks/useIsMobile";
import { useHitlEnabled } from "../../hooks/useHitlEnabled";
import { useCurrentUser } from "../../hooks/useCurrentUser";
import { navAllowed, userCan } from "../../utils/permissions";
import { useChat } from "./hooks/useChat";
import { useThreadExecution } from "./hooks/useThreadExecution";
import ScheduledRunBanner from "./components/ScheduledRunBanner";
import { useSessions, fetchAndSyncSessionArtifacts } from "./hooks/useSessions";
import * as chatStore from "./hooks/chatStore";
import { formatRunUsage, assistantTurnsFromEnd } from "./utils/chatMessages";
import { useChatSidebarState } from "./hooks/useChatSidebarState";
import { useChatHistoryRail } from "./hooks/useChatHistoryRail";
import { useChatDockPanel } from "./hooks/useChatDockPanel";
import { useChatSend, type ChatSendOverrides } from "./hooks/useChatSend";
import {
  useChatMessageQueue,
  type ChatQueueFlushContext,
  type QueuedChatItem,
} from "./hooks/useChatMessageQueue";
import { useChatNavigation } from "./hooks/useChatNavigation";
import { useChatSessionActions } from "./hooks/useChatSessionActions";

import { useChatComposerResources } from "./hooks/useChatComposerResources";
import type { HitlSessionPolicy } from "./utils/hitlSessionPolicy";
import { mergeAllowTools } from "./utils/hitlSessionPolicy";
import { useChatContextWindow } from "./hooks/useChatContextWindow";
import {
  disableProviderStreamUsage,
  providerIdForTurn,
} from "../../utils/disableProviderStreamUsage";
import { useBrowserToolDetection } from "./hooks/useBrowserToolDetection";
import { useSkillRecordingWorkflow } from "./hooks/useSkillRecordingWorkflow";
import { listDockFilePathsForTree } from "./utils/dockFilePath";
import {
  shouldJumpToChromeInstall,
  WORKBENCH_BROWSER_PATH,
} from "./utils/chromeInstallGate";
import { isFileToolName } from "./constants";
import { browserApi } from "../../api/modules/browser";
import { octopThreadsApi } from "../../api/modules/octopThreads";
import type { TokenUsage } from "../../api/types";
import type { ChatAttachment } from "./hooks/useChat";
import MessageList from "./components/MessageList";
import ChatInput, { type ChatInputHandle } from "./components/ChatInput";
import WelcomeScreen from "./components/WelcomeScreen";
import LocalExecutionBar from "./components/LocalExecutionBar";
import AgentNotReadyScreen from "./components/AgentNotReadyScreen";
import ModelConfigEmpty from "./components/ModelConfigEmpty";
import AgentProfileDrawer from "../../components/AgentProfileDrawer";
import { useExpertChatWelcome } from "./hooks/useExpertQuickCards";
import { useSkills } from "../Agent/Skills/useSkills";
import { useChatSubagents } from "./hooks/useChatSubagents";
import {
  useAgent,
  selectEnabledExperts,
  projectChatAgentOption,
} from "../../context/AgentContext";
import { useLayoutMode } from "../../context/LayoutModeContext";
import { useBrowserSessionState } from "../../hooks/useBrowserSessionState";
import { prefetchVoiceConfig } from "../../hooks/useVoiceConfig";
import {
  canReadAgentRuntimeStatus,
  chatSkillCatalogAgentId,
  isSharedExpertViewer,
} from "../../utils/sharedExpert";
import { isRemoteShadowAgent } from "../../utils/remoteExpert";
import { isTeamAgent, teamMemberChatOption } from "../../utils/teamAgent";
import ChatDockPanels from "./components/ChatDockPanels";
import ChatDockSplit from "./components/ChatDockSplit";
import type { ChatDockAddTabHandlers } from "./components/ChatDockPanel";
import { ChatFilePreviewProvider } from "./ChatFilePreviewContext";
import { ChatAgentProfileProvider } from "./ChatAgentProfileContext";
import {
  ChatToolDockProvider,
  dockTabIdForToolCall,
} from "./ChatToolDockContext";
import ChatSidebarPanel from "./components/ChatSidebarPanel";
import ChatTitleBar, { ChatSidePanelToggle } from "./components/ChatTitleBar";
import ShareConversationDialog from "./components/ShareConversationDialog";
import { saveSessionShared } from "./utils/shareSession";
import { publicShareAvailable } from "./utils/publicShareHost";
import SessionShareMark from "./components/SessionShareMark";
import TeamChatBadge from "./components/TeamChatBadge";
import RemoteExpertHint from "./components/RemoteExpertHint";
import ChatComposerChrome from "./components/ChatComposerChrome";
import AskQuestionCard from "./components/AskQuestionCard";
import {
  findAutoResumableApproval,
  findPendingAsk,
  hasPendingHitl,
} from "./utils/pendingHitl";
import { isAgentChatReady } from "../../utils/agentError";
import { useMemoryMaintenance } from "./hooks/useMemoryMaintenance";
import MemoryMaintenanceBanner from "./components/MemoryMaintenanceBanner";
import { useHistoryMigration } from "./hooks/useHistoryMigration";
import HistoryMigrationBanner from "./components/HistoryMigrationBanner";
import { apiErrorMessage } from "../../utils/apiError";
import PwaInstallPrompt from "../../components/PwaInstallPrompt";
import { TodoListView } from "../../components/TodoProgressPanel";
import { latestTodoPlan } from "../../utils/parseWriteTodos";
import { promptNeedsUserInput } from "../../utils/quickInputPrefill";
import { OPEN_NAV_RECORDS_EVENT } from "../../layouts/chatHistoryRail";
import {
  usePluginToolUis,
  setPluginUiDockHandlers,
} from "../../plugins/toolRenderers";
import "./chat.css";

const FLOAT_BTN_BASE_CLASS =
  "inline-flex size-9 items-center justify-center rounded-lg border border-border bg-background p-0 text-muted-foreground opacity-90 shadow-sm cursor-pointer transition-[opacity,color,background,box-shadow,border-color] duration-150 hover:opacity-100 hover:text-foreground hover:bg-accent hover:border-foreground/20 active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2 focus-visible:opacity-100";

const FLOAT_WRAP_CLASS = "relative inline-flex items-center leading-none";
const FLOAT_WRAP_NARROW_HIDE_CLASS = `${FLOAT_WRAP_CLASS} chat-float-hide-narrow`;

const MOBILE_MENU_BTN_CLASS =
  "inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-md border border-border bg-muted/60 text-muted-foreground transition-[background,color] duration-150 hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2";

const DOCK_BAR_CLASS =
  "box-border shrink-0 overflow-visible bg-background px-[var(--chat-column-pad-x,24px)] pt-0 pb-2 max-md:px-[var(--chat-column-pad-x-narrow,12px)] max-md:pb-1.5";
const DOCK_BAR_INNER_CLASS =
  "mx-auto box-border w-full max-w-[var(--chat-column-max,960px)]";

export default function ChatPage() {
  return <ChatPageInner />;
}

function ChatPageInner() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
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
  const isMinimalLayout = layoutMode === "minimal";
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
  useEffect(() => {
    if (prefillInputRef.current) {
      navigate(location.pathname, { replace: true, state: {} });
    }
    // Only run once on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
  } = useAgent();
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

  useEffect(() => {
    void refreshAgents({ silent: true });
  }, [refreshAgents]);

  const { quickCards: expertQuickCards, welcomeSuffix } =
    useExpertChatWelcome(activeAgent);
  const { skills: chatSkills } = useSkills(
    chatSkillCatalogAgentId(resolvedAgentId, agentChatReady, agentsLoading),
  );
  const chatSubagents = useChatSubagents(
    chatSkillCatalogAgentId(resolvedAgentId, agentChatReady, agentsLoading),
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
    refreshHistory,
    retryHistory,
    clearMessages,
    resumeHitl,
  } = useChat(activeThreadId, resolvedAgentId, isTeamChat);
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

  const refreshBrowserRef = useRef<() => void>(() => {});

  const { hasBrowserTool, setHasBrowserTool } = useBrowserToolDetection(
    activeThreadId,
    messages,
    () => refreshBrowserRef.current(),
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

  refreshBrowserRef.current = refreshBrowserSession;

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

  const dockAddTab = useMemo((): ChatDockAddTabHandlers => {
    const handlers: ChatDockAddTabHandlers = {
      onOpenBrowser: handleOpenBrowserTab,
    };
    if (!sharedExpertViewer) {
      handlers.onOpenWorkspace = openWorkspaceTab;
      handlers.workspaceDisabled = !agentChatReady;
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

  const {
    selectedModel,
    setSelectedModel,
    selectedConnectors,
    connectorsReady,
    selectedKnowledgeBaseIds,
    chatConnectors,
    chatKnowledgeBases,
    availableModels,
    modelsReady,
    activeModelRef,
    preferredModel,
    reasoningMode,
    reasoningEffort,
    handleReasoningChange,
    conversationMode,
    handleConversationModeChange,
    hitlPolicy,
    handleHitlPolicyChange,
    sessionModes,
    sessionMode,
    handleSessionModeChange,
    handleConnectorsChange,
    handleKnowledgeBaseIdsChange,
  } = useChatComposerResources(
    resolvedAgentId,
    activeThreadId,
    composerSession?.modelRef,
    composerSession?.reasoningMode,
    composerSession?.reasoningEffort,
    composerSession?.conversationMode,
    composerSession?.hitlPolicy,
    composerSession?.sessionMode,
    composerSession?.owned !== false,
  );

  const { contextMaxTokens, contextUsedTokens } = useChatContextWindow(
    messages,
    contextUsage,
    selectedModel,
    availableModels,
    activeAgent?.default_model,
    preferredModel || activeModelRef,
    activeAgent,
  );

  const sessionUsage = useMemo(() => {
    const acc: TokenUsage = {};
    for (const msg of messages) {
      const u = msg.usage;
      if (!u) continue;
      if (typeof u.input_tokens === "number") {
        acc.input_tokens = (acc.input_tokens || 0) + u.input_tokens;
      }
      if (typeof u.cache_read_tokens === "number") {
        acc.cache_read_tokens =
          (acc.cache_read_tokens || 0) + u.cache_read_tokens;
      }
      if (typeof u.output_tokens === "number") {
        acc.output_tokens = (acc.output_tokens || 0) + u.output_tokens;
      }
      if (typeof u.total_tokens === "number") {
        acc.total_tokens = (acc.total_tokens || 0) + u.total_tokens;
      }
      if (typeof u.decision_saved === "number") {
        acc.decision_saved = (acc.decision_saved || 0) + u.decision_saved;
      }
    }
    if (
      !acc.input_tokens &&
      !acc.output_tokens &&
      !acc.total_tokens &&
      !acc.decision_saved
    ) {
      return null;
    }
    return acc;
  }, [messages]);
  const decisionSaved =
    (sessionUsage?.decision_saved ?? 0) +
    (isStreaming ? runUsage?.decision_saved ?? 0 : 0);
  const sessionUsageLabel = formatRunUsage(sessionUsage, {
    input: t("chatUsage.input"),
    output: t("chatUsage.output"),
    total: t("chatUsage.total"),
    cacheHit: t("chatUsage.cacheHit"),
    decisionSaved: t("chatUsage.decisionSaved"),
  });

  const { resetNavForAgentSwitch, markInitialNavDone } = useChatNavigation({
    routeAgentId,
    threadId,
    resolvedAgentId,
    activeThreadId,
    sessions,
    sessionsLoading,
    prefillInputRef,
    loadHistory,
    clearMessages,
    ensureThreadInList,
    fetchSessions,
    refreshAgents,
  });

  // Full projection — used by surfaces that render an *existing* agent chip
  // (the preview bar above the composer and historical message chips). They
  // must still find an expert that was running when the user picked it but
  // has since been stopped, otherwise the chip silently vanishes.
  const chatAgentOptions = useMemo(
    () => agents.map(projectChatAgentOption),
    [agents],
  );
  // Subset for the chat-side *pickers* (`@` button popover, `@` mention menu).
  // Only running experts — picking a stopped one would dispatch into an
  // unloaded harness and silently fail.
  // Bridge sessions: only peers on the same connection (local ask_agent
  // cannot reach them; peer ask_agent cannot reach local experts).
  const chatAgentOptionsPickable = useMemo(() => {
    let list = selectEnabledExperts(agents, null, { pinActive: false }).filter(
      (item) => !isTeamAgent(item),
    );
    if (activeAgent?.bridge && activeAgent.bridge_connection_id) {
      const cid = activeAgent.bridge_connection_id;
      list = list.filter(
        (item) => item.bridge && item.bridge_connection_id === cid,
      );
    } else {
      list = list.filter((item) => !item.bridge);
    }
    return list.map(projectChatAgentOption);
  }, [agents, activeAgent?.bridge, activeAgent?.bridge_connection_id]);
  const teamExpertOptions = useMemo(() => {
    if (!isTeamChat) return chatAgentOptionsPickable;
    const ids = new Set(activeAgent?.member_ids ?? []);
    const listed = chatAgentOptions.filter((item) => ids.has(item.agent_id));
    const seen = new Set(listed.map((item) => item.agent_id));
    const extras = (activeAgent?.members ?? [])
      .filter(
        (member) => ids.has(member.agent_id) && !seen.has(member.agent_id),
      )
      .map(teamMemberChatOption);
    return [...listed, ...extras];
  }, [
    isTeamChat,
    activeAgent?.member_ids,
    activeAgent?.members,
    chatAgentOptions,
    chatAgentOptionsPickable,
  ]);

  const composerLookups = useMemo(
    () => ({
      skills: chatSkills,
      connectors: chatConnectors,
      knowledgeBases: chatKnowledgeBases,
      agents: chatAgentOptions,
      models: availableModels,
    }),
    [
      chatSkills,
      chatConnectors,
      chatKnowledgeBases,
      chatAgentOptions,
      availableModels,
    ],
  );

  const { handleSend } = useChatSend({
    resolvedAgentId,
    activeThreadId,
    selectedModel,
    selectedConnectors,
    connectorsReady,
    selectedKnowledgeBaseIds,
    reasoningMode,
    reasoningEffort,
    conversationMode,
    sessionMode,
    hitlPolicy,
    defaultModel: activeAgent?.default_model ?? null,
    sendMessage,
    createSession,
    onAutoRecordingStarted: useCallback((recordingId: string) => {
      setBrowserRecording(true);
      setBrowserRecordingId(recordingId);
      setBrowserLastRecordingId(recordingId);
    }, []),
    t,
  });

  // --- Skill recording workflow ---
  const { interceptUserMessage } = useSkillRecordingWorkflow({
    agentId: resolvedAgentId,
    threadId: activeThreadId,
    browserRecording,
    browserRecordingId,
    setBrowserRecording,
    setBrowserRecordingId,
    setBrowserLastRecordingId,
  });

  const sharedTurnBusy = useCallback(
    (threadId?: string | null) => {
      const id = threadId || activeThreadId || "";
      if (!id) return false;
      const session =
        id === activeThreadId
          ? composerSession
          : sessions.find((item) => item.id === id);
      if (!session?.contributed) return false;
      return chatStore.sharedTurnBlocksSender(id, user?.id, true);
    },
    [activeThreadId, composerSession, sessions, user?.id],
  );

  useEffect(() => {
    return chatStore.onSharedTurnBusy((event) => {
      if (
        event.sessionId &&
        activeThreadId &&
        event.sessionId !== activeThreadId
      ) {
        return;
      }
      antMessage.warning(t("chat.sharedTurnBusy"));
    });
  }, [activeThreadId, t]);

  // Wrap handleSend: skill-recording keywords, then pending HITL routing.
  // An open ask pause must become respond-resume (not a new turn); any other
  // pending HITL must not start a turn that would cancel the interrupt.
  const wrappedHandleSend = useCallback(
    (
      text: string,
      attachments?: ChatAttachment[],
      overrides?: ChatSendOverrides,
    ) => {
      const targetThreadId = overrides?.threadId ?? activeThreadId ?? undefined;
      if (sharedTurnBusy(targetThreadId)) {
        antMessage.warning(t("chat.sharedTurnBusy"));
        return;
      }
      if (interceptUserMessage(text)) {
        // The workflow intercepted the message — don't send it to the agent
        return;
      }
      const ask =
        targetThreadId && targetThreadId === activeThreadId
          ? pendingAsk
          : targetThreadId
          ? findPendingAsk(chatStore.getSnapshot(targetThreadId).messages)
          : pendingAsk;
      if (ask) {
        const trimmed = text.trim();
        if (attachments && attachments.length > 0) {
          antMessage.warning(t("chat.ask.useCardForAttachments"));
          return;
        }
        if (!trimmed) return;
        resumeHitl(
          ask.actions.map(() => ({ type: "respond", message: trimmed })),
          targetThreadId,
        );
        return;
      }
      const blocked =
        targetThreadId && targetThreadId === activeThreadId
          ? hasPendingHitlPause
          : targetThreadId
          ? hasPendingHitl(chatStore.getSnapshot(targetThreadId).messages)
          : hasPendingHitlPause;
      if (blocked) {
        antMessage.warning(t("chat.hitl.finishPendingFirst"));
        return;
      }
      handleSend(text, attachments, overrides);
    },
    [
      interceptUserMessage,
      handleSend,
      pendingAsk,
      hasPendingHitlPause,
      activeThreadId,
      resumeHitl,
      sharedTurnBusy,
      t,
    ],
  );

  const flushQueuedItem = useCallback(
    (item: QueuedChatItem, ctx: ChatQueueFlushContext): boolean => {
      if (!ctx.threadId) {
        antMessage.error(t("chat.queue.flushFailed"));
        return false;
      }
      // Bypass skill-recording intercept — queued text must not be swallowed
      // after it has already left the queue. Target the queued thread/agent so
      // background streamEnd flushes do not send into the active session.
      const ok = handleSend(item.text, item.attachments, {
        composerContext: item.composerContext,
        modelRef: item.modelRef,
        selectedModel: item.composerContext?.model ?? item.modelRef ?? null,
        selectedConnectors: item.composerContext?.connectors,
        selectedKnowledgeBaseIds: item.composerContext?.knowledgeBaseIds,
        selectedTargetAgents: item.composerContext?.targetAgents,
        threadId: ctx.threadId,
        agentId: ctx.agentId || undefined,
      });
      if (!ok) {
        antMessage.error(t("chat.queue.flushFailed"));
      }
      return ok;
    },
    [handleSend, t],
  );

  const membersStillTalking =
    isTeamChat &&
    liveSpeakers.some(
      (id) => id.trim() && id !== (activeAgent?.agent_id ?? ""),
    );

  const shouldDeferQueueFlush = useCallback(
    (threadId: string) => {
      const snap = chatStore.getSnapshot(threadId);
      if (hasPendingHitl(snap.messages)) return true;
      if (!isTeamChat) return false;
      const hostId = activeAgent?.agent_id ?? "";
      return snap.liveSpeakers.some((id) => id.trim() && id !== hostId);
    },
    [activeAgent?.agent_id, isTeamChat],
  );

  const {
    items: queuedItems,
    enqueue: enqueueQueued,
    remove: removeQueued,
    reclaim: reclaimQueued,
    clear: clearQueued,
  } = useChatMessageQueue({
    agentId: resolvedAgentId,
    threadId: activeThreadId,
    isStreaming: isStreaming || membersStillTalking,
    onFlush: flushQueuedItem,
    shouldDeferFlush: shouldDeferQueueFlush,
  });

  // While streaming, Enter/Send parks a local chip; ↑ Steer on the chip row
  // commits sendSteerWhileBusy. The click always acts: the
  // server routes delivery=auto (busy → steer queue, idle → new turn); a
  // dead socket degrades to the normal send path — never a silent no-op.
  const enqueueUnlessSharedBusy = useCallback<typeof enqueueQueued>(
    (input) => {
      if (sharedTurnBusy(activeThreadId)) {
        antMessage.warning(t("chat.sharedTurnBusy"));
        return "empty";
      }
      return enqueueQueued(input);
    },
    [activeThreadId, enqueueQueued, sharedTurnBusy, t],
  );

  const handleSteerQueued = useCallback(
    (id: string) => {
      const key = activeThreadId || "";
      const item = queuedItems.find((q) => q.id === id);
      if (!item || !key) return;
      if (sharedTurnBusy(key)) {
        antMessage.warning(t("chat.sharedTurnBusy"));
        return;
      }
      const turnId = activeTurnId || chatStore.getActiveTurnId(key) || "";
      const result = chatStore.sendSteerWhileBusy(key, item.text, {
        expectedTurnId: turnId || undefined,
        attachments: item.attachments,
      });
      if (result === "empty") return;
      removeQueued(id);
      if (result === "no_socket") {
        wrappedHandleSend(item.text, item.attachments);
      }
    },
    [
      activeThreadId,
      activeTurnId,
      queuedItems,
      removeQueued,
      sharedTurnBusy,
      t,
      wrappedHandleSend,
    ],
  );

  const handleWithdrawSteer = useCallback(
    (messageId: string) => {
      const key = activeThreadId || "";
      if (!key) return;
      const result = chatStore.withdrawCommittedSteer(key, messageId);
      if (result === "pending_ack") {
        antMessage.info(t("chat.steer.withdrawPending"));
      }
    },
    [activeThreadId, t],
  );

  // Committed steers live in the transcript (optimistic row settled by
  // server frames) — the chip panel holds only uncommitted local drafts
  // (the queue row settles on commit).
  const displayQueuedItems = queuedItems;

  const {
    handleNewChat: startNewChat,
    handleNewChatWithAgent,
    handleSelectSession,
    navigateToAgent,
    handleDeleteSession,
  } = useChatSessionActions({
    resolvedAgentId,
    activeThreadId,
    sessions,
    isMobile,
    setActiveAgent,
    setSidebarOpen,
    setSelectedModel,
    setHasBrowserTool,
    deleteSession,
    clearMessages,
    resetNavForAgentSwitch,
    markInitialNavDone,
  });

  const handleNewChat = useCallback(() => {
    clearQueued();
    startNewChat();
  }, [clearQueued, startNewChat]);

  useEffect(() => {
    return chatStore.onSlashAction((ev) => {
      if (ev.action === "switch_agent" && ev.agent_id) {
        navigateToAgent(ev.agent_id);
      }
      if (
        ev.action === "set_conversation_mode" &&
        (ev.mode === "ask" || ev.mode === "plan" || ev.mode === "craft")
      ) {
        handleConversationModeChange(ev.mode);
      }
    });
  }, [navigateToAgent, handleConversationModeChange]);

  const handlePromptClick = useCallback(
    (text: string, options?: { prefill?: boolean }) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      if (options?.prefill || promptNeedsUserInput(text)) {
        prefillInputRef.current = trimmed;
        chatInputRef.current?.setPrefillText(trimmed);
        return;
      }
      wrappedHandleSend(trimmed);
    },
    [wrappedHandleSend],
  );

  const handleAcpPermissionSelect = useCallback(
    (permissionMessage: string) => {
      wrappedHandleSend(permissionMessage);
    },
    [wrappedHandleSend],
  );

  const handleHitlDecision = useCallback(
    (
      decisions: Array<{ type: string; message?: string }>,
      policy?: HitlSessionPolicy,
      pendingId?: string,
    ) => {
      if (policy) {
        const next =
          policy.mode === "allow_tools"
            ? mergeAllowTools(hitlPolicy, policy.tools ?? [])
            : policy;
        const pending = findAutoResumableApproval(next, messages);
        handleHitlPolicyChange(next, { persist: false });
        resumeHitl(
          decisions,
          activeThreadId ?? undefined,
          undefined,
          next,
          pendingId ?? pending?.pendingId,
        );
        return;
      }
      resumeHitl(
        decisions,
        activeThreadId ?? undefined,
        undefined,
        undefined,
        pendingId,
      );
    },
    [resumeHitl, activeThreadId, handleHitlPolicyChange, hitlPolicy, messages],
  );

  const handleComposerHitlPolicyChange = useCallback(
    (policy: HitlSessionPolicy) => {
      const pending = findAutoResumableApproval(policy, messages);
      handleHitlPolicyChange(policy, { persist: !pending });
      if (!pending) return;
      resumeHitl(
        pending.actions.map(() => ({ type: "approve" })),
        activeThreadId ?? undefined,
        undefined,
        policy,
        pending.pendingId,
      );
    },
    [handleHitlPolicyChange, messages, resumeHitl, activeThreadId],
  );

  /** Close an ask pause without answering: ``respond`` is the only decision
   *  the agent allows for ``ask_user_question``, so tell it to wrap up. */
  const handleAskDismiss = useCallback(
    (actions: unknown[], pendingId?: string) => {
      resumeHitl(
        actions.map(() => ({
          type: "respond",
          message: t("chat.ask.dismissMessage"),
        })),
        activeThreadId ?? undefined,
        true,
        undefined,
        pendingId,
      );
    },
    [resumeHitl, activeThreadId, t],
  );

  useEffect(() => {
    let cancelled = false;
    browserApi
      .recordReplayStatus()
      .then((status) => {
        if (cancelled) return;
        setBrowserRecording(Boolean(status.active));
        setBrowserRecordingId(status.active?.recordingId ?? null);
        if (status.latestRecordingId) {
          setBrowserLastRecordingId(status.latestRecordingId);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  // Regenerate: re-send the last user message before this assistant message
  const handleRegenerate = useCallback(
    (messageId: string) => {
      if (hasPendingHitlPause) {
        antMessage.warning(t("chat.hitl.finishPendingFirst"));
        return;
      }
      const idx = messages.findIndex((m) => m.id === messageId);
      if (idx < 0) return;
      // Find the user message that preceded this assistant response
      let userMsg: (typeof messages)[0] | undefined;
      for (let i = idx - 1; i >= 0; i--) {
        if (messages[i].role === "user") {
          userMsg = messages[i];
          break;
        }
      }
      if (!userMsg) return;
      wrappedHandleSend(userMsg.content, userMsg.attachments);
    },
    [messages, wrappedHandleSend, hasPendingHitlPause, t],
  );

  const handleDisableStreamUsage = useCallback(async () => {
    let lastUserModel: string | null = null;
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i].role === "user") {
        lastUserModel = messages[i].composerContext?.model ?? null;
        break;
      }
    }
    const providerId = providerIdForTurn(availableModels, [
      lastUserModel,
      selectedModel,
      activeAgent?.default_model,
      preferredModel,
      activeModelRef,
    ]);
    if (providerId == null) {
      antMessage.error(t("chat.disableStreamUsageFailed"));
      return false;
    }
    try {
      await disableProviderStreamUsage(providerId);
      antMessage.success(t("chat.disableStreamUsageSuccess"));
      return true;
    } catch {
      antMessage.error(t("chat.disableStreamUsageFailed"));
      return false;
    }
  }, [
    availableModels,
    selectedModel,
    activeAgent?.default_model,
    preferredModel,
    activeModelRef,
    messages,
    t,
  ]);

  // Edit user message: truncate history from that message onwards, replace
  // its content, and re-send — mirrors Claude / ChatGPT "edit message" behaviour.
  const handleEditUserMessage = useCallback(
    (messageId: string, newText: string) => {
      if (!activeThreadId) return;
      if (hasPendingHitlPause) {
        antMessage.warning(t("chat.hitl.finishPendingFirst"));
        return;
      }
      editAndResend(messageId, newText, "", resolvedAgentId ?? "");
    },
    [activeThreadId, editAndResend, resolvedAgentId, hasPendingHitlPause, t],
  );

  const [forking, setForking] = useState(false);
  const forkDisabled = forking || isStreaming || hasPendingHitlPause;
  const forkDisabledHint =
    !forking && (isStreaming || hasPendingHitlPause)
      ? t("chat.forkDisabledWhileBusy")
      : undefined;
  const hasAssistantReply = useMemo(
    () =>
      messages.some(
        (message) =>
          message.role === "assistant" &&
          !message.toolData &&
          Boolean(
            (message.content && message.content.trim()) ||
              (message.attachments && message.attachments.length > 0),
          ),
      ),
    [messages],
  );
  const sessionForkDisabled = forkDisabled || !hasAssistantReply;
  const sessionForkDisabledHint = !hasAssistantReply
    ? t("chat.forkNoAssistant")
    : forkDisabledHint;

  const navigateToForkedThread = useCallback(
    async (
      agent: string,
      created: { thread_id: string; copied_messages: number },
    ) => {
      await ensureThreadInList(created.thread_id);
      navigate(`/chat/${agent}/${created.thread_id}`);
      antMessage.success(
        created.copied_messages > 0
          ? t("chat.forkSuccess")
          : t("chat.forkSuccessEmpty"),
      );
    },
    [ensureThreadInList, navigate, t],
  );

  const handleForkAssistantMessage = useCallback(
    async (messageId: string) => {
      const agent = resolvedAgentId;
      if (!agent || !activeThreadId || forkDisabled) return;
      const idx = messages.findIndex((message) => message.id === messageId);
      if (idx < 0) return;
      const assistantMsg = messages[idx];
      if (assistantMsg.role !== "assistant" || assistantMsg.toolData) return;
      const turnsFromEnd = assistantTurnsFromEnd(messages, messageId);
      if (turnsFromEnd < 1) return;
      setForking(true);
      try {
        const created = await octopThreadsApi.fork(agent, activeThreadId, {
          message_id: messageId,
          content: assistantMsg.content,
          assistant_turns_from_end: turnsFromEnd,
        });
        await navigateToForkedThread(agent, created);
      } catch (error) {
        antMessage.error(apiErrorMessage(error, t("chat.forkFailed"), t));
      } finally {
        setForking(false);
      }
    },
    [
      activeThreadId,
      forkDisabled,
      messages,
      navigateToForkedThread,
      resolvedAgentId,
      t,
    ],
  );

  const handleForkSession = useCallback(
    async (threadId: string, agentId?: string | null) => {
      const agent = agentId || resolvedAgentId;
      if (!agent || !threadId || forking) return;
      if (threadId === activeThreadId && (isStreaming || hasPendingHitlPause)) {
        antMessage.warning(t("chat.forkDisabledWhileBusy"));
        return;
      }
      if (threadId === activeThreadId && !hasAssistantReply) {
        antMessage.warning(t("chat.forkNoAssistant"));
        return;
      }
      setForking(true);
      try {
        const created = await octopThreadsApi.fork(agent, threadId, {
          assistant_turns_from_end: 1,
        });
        await navigateToForkedThread(agent, created);
      } catch (error) {
        antMessage.error(apiErrorMessage(error, t("chat.forkFailed"), t));
      } finally {
        setForking(false);
      }
    },
    [
      activeThreadId,
      forking,
      hasAssistantReply,
      hasPendingHitlPause,
      isStreaming,
      navigateToForkedThread,
      resolvedAgentId,
      t,
    ],
  );

  const hasMessages = messages.length > 0;
  // On hard refresh / deep-link into a thread, messages start empty. Showing
  // Welcome until history returns looks like a full page flash. Keep the list
  // shell while that thread is still hydrating.
  const awaitingThreadHistory = Boolean(
    activeThreadId &&
      !hasMessages &&
      !historyError &&
      (historyLoading || !historyHydrated),
  );
  const showWelcome = !hasMessages && !awaitingThreadHistory;

  useEffect(() => {
    if (showWelcome || !agentChatReady || noAgents) {
      setTurnRailVisible(false);
    }
  }, [showWelcome, agentChatReady, noAgents]);

  const activeSession = useMemo(() => {
    if (!activeThreadId || showWelcome) return null;
    return (
      sessions.find((s) => s.id === activeThreadId) ?? {
        id: activeThreadId,
        name: "New Chat",
        threadId: activeThreadId,
        updatedAt: null,
        channelType: "dashboard",
        isActive: true,
        hasActivity: true,
        pinned: false,
      }
    );
  }, [activeThreadId, sessions, showWelcome]);

  const activeSessionTitle = useMemo(() => {
    if (!activeSession) return null;
    const name = activeSession.name?.trim();
    if (!name || name === "New Chat") return t("chatWelcome.newChat");
    return name;
  }, [activeSession, t]);

  const chatSidebarPanel = (
    <ChatSidebarPanel
      isMobile={isMobile}
      sidebarOpen={sidebarOpen}
      sidebarWidth={sidebarWidth}
      isSidebarResizing={isSidebarResizing}
      sidebarElRef={sidebarElRef}
      agents={sidebarAgents}
      unreadyExperts={unreadyExperts}
      sessions={sessions}
      activeThreadId={activeThreadId}
      resolvedAgentId={resolvedAgentId}
      sessionsHasMore={sessionsHasMore}
      sessionsLoadingMore={sessionsLoadingMore}
      onLoadMoreSessions={handleLoadMoreSessions}
      onFetchAllSessions={handleFetchAllSessions}
      onRefreshSessions={handleRefreshSessions}
      onSelectSession={(sessionId, agentId) => {
        setActiveAgent(agentId);
        if (agentId && agentId !== resolvedAgentId) {
          void octopThreadsApi.rebind(agentId, sessionId).catch(() => {});
          navigate(`/chat/${agentId}/${sessionId}`);
          if (isMobile) setSidebarOpen(false);
          return;
        }
        handleSelectSession(sessionId);
      }}
      onAgentSelect={navigateToAgent}
      onNewChatWithAgent={(agentId) => {
        clearQueued();
        handleNewChatWithAgent(agentId);
      }}
      onDeleteSession={handleDeleteSession}
      onRenameSession={renameSession}
      onPinSession={pinSession}
      onForkSession={handleForkSession}
      onShareSession={shareLinks ? openShare : undefined}
      forkDisabled={sessionForkDisabled}
      forkDisabledHint={sessionForkDisabledHint}
      onSidebarOpenChange={setSidebarOpen}
      onSidebarResizeStart={handleSidebarResizeStart}
      layoutRail={!isMinimalLayout}
      navEmbedded={isMinimalLayout}
    />
  );

  const rightDockSplit = dockOpen && dockMode === "right" && !isMobile;
  const bottomDockSplit = dockOpen && dockMode === "bottom";
  const dockSplitActive = rightDockSplit || bottomDockSplit;
  const dockPopup =
    dockOpen && (dockMode === "popup" || (dockMode === "right" && isMobile));

  const sidePanelToggle = !sharedExpertViewer ? (
    <ChatSidePanelToggle
      open={dockOpen}
      disabled={!agentChatReady}
      disabledHint={t("workspace.requiresRunning")}
      onToggle={toggleSidePanel}
    />
  ) : null;

  return (
    <ChatFilePreviewProvider
      openFilePreview={openFileAt}
      openGitChange={(path) => openGitTab(path)}
      openTurnDiff={openTurnDiffTab}
      openKnowledgeCitation={openKnowledgeCitation}
      threadId={activeThreadId}
    >
      <ChatToolDockProvider
        dockOpen={dockOpen}
        openTabs={openTabs}
        activeTabId={activeTabId}
        openToolUiPanel={openToolUiTab}
        closeToolUiPanel={closeToolUiPanel}
        focusToolUiPanel={focusToolUiTab}
      >
        {chatHistoryRail
          ? createPortal(chatSidebarPanel, chatHistoryRail)
          : null}
        <div
          className={cn(
            "chat-page relative flex h-full w-full bg-transparent [--chat-main-min:320px] [--chat-dock-gutter:8px] [--chat-column-max:960px] [--chat-column-pad-x:32px] [--chat-column-pad-x-narrow:12px] [--chat-msg-avatar-slot:48px] [--chat-msg-gutter:4px] [--chat-title-color:var(--foreground)] max-md:[--chat-column-pad-x:var(--chat-column-pad-x-narrow)] max-md:[--chat-msg-avatar-slot:36px] max-md:[--chat-msg-gutter:8px]",
            "overflow-visible",
          )}
          data-bottom-dock={
            dockOpen && dockMode === "bottom" ? "true" : undefined
          }
          data-right-dock={rightDockSplit ? "true" : undefined}
        >
          <ChatDockSplit
            active={dockSplitActive}
            orientation={bottomDockSplit ? "vertical" : "horizontal"}
            dockSize={
              bottomDockSplit
                ? dockPanelSizes.bottomHeight
                : dockPanelSizes.rightWidth
            }
            dockMounted={openTabs.length > 0}
            overflowVisible={rightDockSplit || dockPopup}
            instant={dockPopup}
            isMobile={isMobile}
            onCommitSize={commitPanelSize}
            dock={
              <ChatDockPanels
                isMobile={isMobile}
                dockOpen={dockOpen}
                dockMode={dockMode}
                agentId={resolvedAgentId ?? ""}
                filePaths={sharedExpertViewer ? [] : panelFilePaths}
                agentNameById={dockAgentNameById}
                openTabs={openTabs}
                activeTabId={activeTabId}
                onSelectTab={setDockActiveTab}
                onCloseTab={closeDockTab}
                onOpenFile={openFileAt}
                onOpenGitHistory={openGitHistoryTab}
                browserEnvironment={browserEnvironment}
                bridgeConnectionId={bridgeConnectionId}
                threadId={activeThreadId}
                isStreamingTurn={isStreaming}
                onModeChange={handleDockModeChange}
                onClose={handleDockClose}
                addTab={dockAddTab}
              />
            }
          >
            {/* Main chat area */}
            <div
              className={cn(
                "chat-main relative z-[1] flex h-full min-w-[var(--chat-main-min,320px)] flex-1 flex-col overflow-hidden bg-background p-0 max-md:min-w-0 max-md:p-0",
                !bottomDockSplit &&
                  "md:rounded-[var(--radius-panel,12px)] md:border md:border-border md:shadow-[var(--shadow-surface)]",
              )}
              data-turn-rail={turnRailVisible ? "true" : undefined}
            >
              {/* Mobile toolbar — session list + optional title + agent profile */}
              {isMobile && (
                <div className="flex shrink-0 items-center justify-between px-2 py-1">
                  <button
                    className={MOBILE_MENU_BTN_CLASS}
                    onClick={() => {
                      if (isMinimalLayout) {
                        window.dispatchEvent(new Event(OPEN_NAV_RECORDS_EVENT));
                        return;
                      }
                      setSidebarOpen(!sidebarOpen);
                    }}
                    title={t("nav.chatHistory") || "会话列表"}
                  >
                    <PanelLeftOpen size={18} strokeWidth={1.8} />
                  </button>
                  {activeSessionTitle && (
                    <div
                      className="flex min-w-0 flex-1 items-center justify-center gap-1.5 overflow-hidden px-1 py-0 text-center text-sm font-semibold text-foreground"
                      title={activeSessionTitle}
                    >
                      <span className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap">
                        {activeSessionTitle}
                      </span>
                      <SessionShareMark
                        contributed={activeSession?.contributed}
                        owned={activeSession?.owned}
                      />
                      <TeamChatBadge show={isTeamChat} />
                      <RemoteExpertHint agent={activeAgent} />
                    </div>
                  )}
                  {shareLinks &&
                  activeSession &&
                  activeSession.owned !== false &&
                  resolvedAgentId ? (
                    <button
                      type="button"
                      className={MOBILE_MENU_BTN_CLASS}
                      onClick={() =>
                        openShare(activeSession.threadId, resolvedAgentId)
                      }
                      title={t("chat.publicShare.action", "分享链接")}
                      aria-label={t("chat.publicShare.action", "分享链接")}
                    >
                      <Link2 size={18} strokeWidth={1.8} />
                    </button>
                  ) : null}
                  {resolvedAgentId && !sharedExpertViewer && (
                    <div className="ml-auto flex shrink-0 items-center gap-1">
                      <button
                        className={MOBILE_MENU_BTN_CLASS}
                        onClick={() => setAgentProfileOpen(true)}
                        title={profileOpenLabel}
                        aria-label={profileOpenLabel}
                      >
                        <ProfileIcon size={18} strokeWidth={1.8} />
                      </button>
                      <button
                        className={MOBILE_MENU_BTN_CLASS}
                        onClick={toggleWorkspacePanel}
                        disabled={!agentChatReady}
                        title={
                          agentChatReady
                            ? t("chat.openWorkspace", "工作区")
                            : t("workspace.requiresRunning")
                        }
                        aria-label={t("chat.openWorkspace", "工作区")}
                      >
                        <FolderOpen size={18} strokeWidth={1.8} />
                      </button>
                      <button
                        className={MOBILE_MENU_BTN_CLASS}
                        onClick={() => void handleToggleBrowserPanel()}
                        title={t("chat.openBrowser")}
                        aria-label={t("chat.openBrowser")}
                      >
                        <Globe size={18} strokeWidth={1.8} />
                      </button>
                      {!sharedExpertViewer && panelFilePaths.length > 0 && (
                        <button
                          className={MOBILE_MENU_BTN_CLASS}
                          onClick={() => openFileList()}
                          title={t("chat.modifiedFiles", {
                            count: panelFilePaths.length,
                            defaultValue: "已修改文件（{{count}}）",
                          })}
                          aria-label={t("chat.modifiedFiles", {
                            count: panelFilePaths.length,
                            defaultValue: "已修改文件（{{count}}）",
                          })}
                        >
                          <FilePen size={18} strokeWidth={1.8} />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              {!isMobile &&
                (activeSession && activeSessionTitle ? (
                  <ChatTitleBar
                    session={activeSession}
                    title={activeSessionTitle}
                    onRename={renameSession}
                    onPin={pinSession}
                    onFork={handleForkSession}
                    onDelete={handleDeleteSession}
                    onShare={
                      !shareLinks || activeSession.owned === false
                        ? undefined
                        : () =>
                            openShare(activeSession.threadId, resolvedAgentId)
                    }
                    onContribute={
                      activeAgent?.is_shared && activeSession.owned !== false
                        ? (contributed) => {
                            if (!resolvedAgentId) return;
                            void saveSessionShared(
                              resolvedAgentId,
                              activeSession.id,
                              contributed,
                              () => undefined,
                              t("chat.shareFailed"),
                            );
                          }
                        : undefined
                    }
                    forkDisabled={sessionForkDisabled}
                    forkDisabledHint={sessionForkDisabledHint}
                    isTeam={isTeamChat}
                    agent={activeAgent}
                    sideSlot={sidePanelToggle}
                  />
                ) : (
                  /* Empty chat: same row, same bounds — the composer must not
                   jump up before the first message exists. */
                  <div className="box-border flex h-[52px] w-full shrink-0 items-center py-0 ps-[var(--chat-column-pad-x,24px)] pe-[12px]">
                    {sidePanelToggle}
                  </div>
                ))}

              {memoryMaintVisible && memoryMaint && (
                <MemoryMaintenanceBanner
                  status={memoryMaint}
                  blocking={memoryMaintBlocking}
                  connectionLost={memoryMaintConnectionLost}
                />
              )}

              {historyMigration.visible && historyMigration.status && (
                <HistoryMigrationBanner
                  status={historyMigration.status}
                  starting={historyMigration.starting}
                  startFailed={historyMigration.startFailed}
                  onStart={() => void historyMigration.start()}
                />
              )}

              {historyError && (
                <Alert
                  type="error"
                  showIcon
                  message={t("chat.historyLoadFailed")}
                  action={
                    <Button
                      size="small"
                      loading={
                        historyLoading ||
                        historyRefreshing ||
                        historyLoadingMore
                      }
                      onClick={() => void retryHistory()}
                    >
                      {t("chat.historyRetry")}
                    </Button>
                  }
                />
              )}
              <div className="chat-content relative z-[1] flex min-h-0 flex-1 flex-col bg-background">
                {!agentChatReady || noAgents ? (
                  <AgentNotReadyScreen
                    agent={activeAgent}
                    noAgents={noAgents}
                    loading={agentsLoading}
                    canConfigureModels={canConfigureModels}
                  />
                ) : showWelcome &&
                  modelsReady &&
                  availableModels.length === 0 ? (
                  <ModelConfigEmpty canConfigure={canConfigureModels} />
                ) : showWelcome ? (
                  <WelcomeScreen
                    agentName={activeAgent?.name ?? null}
                    welcomeSuffix={welcomeSuffix}
                    quickCards={expertQuickCards}
                    onPromptClick={handlePromptClick}
                    hideMascot={isStreaming || liveSpeakers.length > 0}
                    isTeam={isTeamChat}
                  />
                ) : (
                  <>
                    <ChatAgentProfileProvider
                      canOpen={Boolean(resolvedAgentId) && !sharedExpertViewer}
                      onOpen={(agentId) => {
                        setProfileAgentId(
                          agentId && agentId !== resolvedAgentId
                            ? agentId
                            : null,
                        );
                        setAgentProfileOpen(true);
                      }}
                      isTeam={isTeamChat}
                    >
                      <MessageList
                        messages={messages}
                        agentId={resolvedAgentId}
                        composerLookups={composerLookups}
                        loading={awaitingThreadHistory}
                        historyHasMore={historyHasMore}
                        historyLoadingMore={historyLoadingMore}
                        historyRefreshing={historyRefreshing}
                        onLoadMoreHistory={loadMoreHistory}
                        onRefreshHistory={refreshHistory}
                        isStreaming={isStreaming}
                        liveSpeakers={liveSpeakers}
                        thinkingStartedAt={thinkingStartedAt}
                        sessionKey={activeThreadId ?? undefined}
                        onRegenerate={handleRegenerate}
                        onDisableStreamUsage={handleDisableStreamUsage}
                        onEditUserMessage={handleEditUserMessage}
                        onWithdrawSteer={handleWithdrawSteer}
                        onForkAssistantMessage={handleForkAssistantMessage}
                        forkDisabled={forkDisabled}
                        forkDisabledHint={forkDisabledHint}
                        onAcpPermissionSelect={handleAcpPermissionSelect}
                        onHitlDecision={handleHitlDecision}
                        onTurnRailVisibilityChange={setTurnRailVisible}
                        onOpenBrowser={
                          hasBrowserTool ? openBrowserTab : undefined
                        }
                        onEditFile={
                          sharedExpertViewer ? undefined : openFileList
                        }
                      />
                    </ChatAgentProfileProvider>
                  </>
                )}
              </div>

              {!isMobile && !dockOpen && !agentProfileOpen && (
                <div className="box-border absolute top-1/2 right-0 z-[5] flex -translate-y-1/2 flex-col items-center gap-3 py-10 pr-[14px] pl-10 opacity-0 transition-opacity duration-150 hover:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100 max-md:top-auto max-md:right-2.5 max-md:bottom-[88px] max-md:translate-y-0 max-md:p-0 max-md:opacity-100">
                  {/* PWA install first when available — same column as browser / experts. */}
                  <PwaInstallPrompt appearance="chatFloat" />
                  {resolvedAgentId && !sharedExpertViewer && (
                    <>
                      <Tooltip
                        title={profileOpenLabel}
                        mouseEnterDelay={0.35}
                        placement="left"
                      >
                        <span className={FLOAT_WRAP_CLASS}>
                          <button
                            type="button"
                            className={FLOAT_BTN_BASE_CLASS}
                            onClick={() => setAgentProfileOpen(true)}
                            aria-label={profileOpenLabel}
                          >
                            <ProfileIcon size={20} strokeWidth={2.1} />
                          </button>
                        </span>
                      </Tooltip>
                      <Tooltip
                        title={
                          agentChatReady
                            ? t("chat.openWorkspace", "工作区")
                            : t("workspace.requiresRunning")
                        }
                        mouseEnterDelay={0.35}
                        placement="left"
                      >
                        <span className={FLOAT_WRAP_NARROW_HIDE_CLASS}>
                          <button
                            type="button"
                            className={FLOAT_BTN_BASE_CLASS}
                            disabled={!agentChatReady}
                            onClick={toggleWorkspacePanel}
                            aria-label={t("chat.openWorkspace", "工作区")}
                          >
                            <FolderOpen size={20} strokeWidth={2.1} />
                          </button>
                        </span>
                      </Tooltip>
                    </>
                  )}
                  {!sharedExpertViewer && panelFilePaths.length > 0 && (
                    <Tooltip
                      title={t("chat.modifiedFiles", {
                        count: panelFilePaths.length,
                        defaultValue: "已修改文件（{{count}}）",
                      })}
                      mouseEnterDelay={0.35}
                      placement="left"
                    >
                      <span className={FLOAT_WRAP_NARROW_HIDE_CLASS}>
                        <button
                          type="button"
                          className={FLOAT_BTN_BASE_CLASS}
                          onClick={() => openFileList()}
                          aria-label={t("chat.modifiedFiles", {
                            count: panelFilePaths.length,
                            defaultValue: "已修改文件（{{count}}）",
                          })}
                        >
                          <FilePen size={20} strokeWidth={2.1} />
                        </button>
                        {panelFilePaths.length > 1 && (
                          <span className="pointer-events-none absolute -top-1.5 -right-1.5 h-[18px] min-w-[18px] rounded-full bg-primary px-1.5 text-center text-[11px] leading-[18px] font-bold text-primary-foreground ring-2 ring-background">
                            {panelFilePaths.length > 99
                              ? "99+"
                              : panelFilePaths.length}
                          </span>
                        )}
                      </span>
                    </Tooltip>
                  )}
                  {canTerminal && (
                    <Tooltip
                      title={t("chat.openTerminal", "打开终端")}
                      mouseEnterDelay={0.35}
                      placement="left"
                    >
                      <span className={FLOAT_WRAP_NARROW_HIDE_CLASS}>
                        <button
                          type="button"
                          className={FLOAT_BTN_BASE_CLASS}
                          onClick={toggleTerminalPanel}
                          aria-label={t("chat.openTerminal", "打开终端")}
                        >
                          <Terminal size={20} strokeWidth={2.1} />
                        </button>
                      </span>
                    </Tooltip>
                  )}
                  {trajectoryEnabled && (
                    <Tooltip
                      title={
                        !agentChatReady
                          ? t("workspace.requiresRunning")
                          : !activeThreadId
                          ? t(
                              "chat.trajectorySelectSession",
                              "Select a session to view trajectory",
                            )
                          : t("chat.openTrajectory", "运行轨迹")
                      }
                      mouseEnterDelay={0.35}
                      placement="left"
                    >
                      <span className={FLOAT_WRAP_CLASS}>
                        <button
                          type="button"
                          className={FLOAT_BTN_BASE_CLASS}
                          disabled={!activeThreadId || !agentChatReady}
                          onClick={toggleTrajectoryPanel}
                          aria-label={t("chat.openTrajectory", "运行轨迹")}
                        >
                          <Activity size={20} strokeWidth={2.1} />
                        </button>
                      </span>
                    </Tooltip>
                  )}
                  <Tooltip
                    title={
                      browserSessionId
                        ? t("browserWorkspace.browserStatusActive", {
                            owner:
                              browserControlOwner === "agent"
                                ? t("browserWorkspace.agentControl")
                                : t("browserWorkspace.userTakeover"),
                          })
                        : t("browserWorkspace.browserStatusIdle")
                    }
                    mouseEnterDelay={0.35}
                    placement="left"
                  >
                    <span className={FLOAT_WRAP_CLASS}>
                      <button
                        type="button"
                        className={cn(
                          FLOAT_BTN_BASE_CLASS,
                          "relative text-muted-foreground",
                          browserSessionId &&
                            "border-primary bg-primary/5 text-foreground",
                          browserSessionId &&
                            (browserSessionState === "awaiting_user_auth" ||
                              browserSessionState === "authenticating") &&
                            "animate-[chatBrowserAuthPulse_2s_ease-in-out_infinite] border-[#faad14] text-[#faad14]",
                          browserSessionId &&
                            browserControlOwner === "user" &&
                            "animate-[chatBrowserTakeoverPulse_1.2s_ease-in-out_infinite] border-[#fa8c16] bg-[rgba(250,140,22,0.1)] text-[#fa8c16] shadow-[0_0_12px_rgba(250,140,22,0.4)] hover:bg-[rgba(250,140,22,0.15)] hover:shadow-[0_0_20px_rgba(250,140,22,0.5)]",
                        )}
                        onClick={() => void handleToggleBrowserPanel()}
                        aria-label={t("chat.openBrowser")}
                      >
                        <Globe size={20} strokeWidth={2.1} />
                        {browserSessionId && (
                          <span
                            className={cn(
                              "absolute top-2 right-2 size-[9px] rounded-full border-[1.5px] border-background",
                              browserControlOwner === "agent" && "bg-[#52c41a]",
                              browserControlOwner === "user" &&
                                "animate-[chatBrowserUserDotPulse_1.2s_ease-in-out_infinite] bg-[#faad14]",
                            )}
                          />
                        )}
                      </button>
                    </span>
                  </Tooltip>
                </div>
              )}

              {lastTurn &&
                !isTeamChat &&
                lastTurn.status !== "done" &&
                (lastTurn.status !== "running" ||
                  ["waiting", "resuming", "unconfirmed"].includes(
                    lastTurn.phase,
                  )) && (
                  <Alert
                    showIcon
                    type={
                      lastTurn.status === "running"
                        ? "info"
                        : lastTurn.status === "failed"
                        ? "error"
                        : "warning"
                    }
                    message={
                      lastTurn.status === "running"
                        ? t(
                            lastTurn.phase === "unconfirmed"
                              ? "chat.turn.unconfirmed"
                              : lastTurn.phase === "waiting"
                              ? "chat.turn.waiting"
                              : "chat.turn.resuming",
                            {
                              current:
                                lastTurn.resume_count +
                                (lastTurn.phase === "waiting" ? 1 : 0),
                              max: lastTurn.max_attempts,
                              seconds: Math.ceil(lastTurn.retry_after || 0),
                            },
                          )
                        : t("chat.turn." + lastTurn.status) +
                          (lastTurn.provider_status
                            ? " (HTTP " + lastTurn.provider_status + ")"
                            : lastTurn.recursion_limit
                            ? " (" + lastTurn.recursion_limit + ")"
                            : "")
                    }
                    description={
                      lastTurn.status === "limit_reached" && !lastTurn.can_resume
                        ? t("chat.turn.limitHint")
                        : undefined
                    }
                    action={
                      lastTurn.can_resume &&
                      composerSession?.owned !== false &&
                      activeThreadId &&
                      resolvedAgentId &&
                      !hasPendingHitlPause ? (
                        <Button
                          size="small"
                          disabled={isStreaming}
                          onClick={() =>
                            void chatStore.sendTurn(
                              activeThreadId,
                              { resumeTurnId: lastTurn.id },
                              resolvedAgentId,
                              "",
                              undefined,
                              () => void refreshHistory(),
                              null,
                              activeThreadId,
                            )
                          }
                        >
                          {t(
                            lastTurn.status === "limit_reached"
                              ? "chat.turn.newBudget"
                              : "chat.turn.resume",
                          )}
                        </Button>
                      ) : undefined
                    }
                  />
                )}

              {pendingAsk ? (
                <div className={cn("ask-question-dock", DOCK_BAR_CLASS)}>
                  <div className={cn(DOCK_BAR_INNER_CLASS, "overflow-visible")}>
                    <AskQuestionCard
                      key={pendingAsk.pendingId || pendingAsk.messageId}
                      questions={pendingAsk.questions}
                      status="pending"
                      docked
                      onSubmit={(answer) =>
                        handleHitlDecision(
                          pendingAsk.actions.map(() => ({
                            type: "respond",
                            message: answer,
                          })),
                          undefined,
                          pendingAsk.pendingId,
                        )
                      }
                      onDismiss={() =>
                        handleAskDismiss(
                          pendingAsk.actions,
                          pendingAsk.pendingId,
                        )
                      }
                    />
                  </div>
                </div>
              ) : null}
              {conversationMode === "plan" && pendingPlanPath ? (
                <div className={cn("ask-question-dock", DOCK_BAR_CLASS)}>
                  <div className={cn(DOCK_BAR_INNER_CLASS, "overflow-visible")}>
                    <PlanReadyCard
                      path={pendingPlanPath}
                      onExecute={() => {
                        const path = pendingPlanPath;
                        if (activeThreadId) {
                          chatStore.setPendingPlanPath(activeThreadId, null);
                        }
                        handleConversationModeChange("craft", {
                          persist: false,
                        });
                        wrappedHandleSend(
                          t("chat.conversationMode.executeUtterance", { path }),
                          undefined,
                          { conversationMode: "craft" },
                        );
                      }}
                      onKeepEditing={() =>
                        chatInputRef.current?.focusComposer()
                      }
                    />
                  </div>
                </div>
              ) : null}
              {!showWelcome &&
              !isManagedChat &&
              modelsReady &&
              availableModels.length === 0 ? (
                <div className={cn("model-config-dock", DOCK_BAR_CLASS)}>
                  <div className={DOCK_BAR_INNER_CLASS}>
                    <Alert
                      type="info"
                      showIcon
                      message={t("modelConfig.promptTitle")}
                      description={
                        canConfigureModels
                          ? t("modelConfig.promptMessage")
                          : t("modelConfig.promptMessageNoPermission")
                      }
                      action={
                        canConfigureModels ? (
                          <Button
                            type="primary"
                            size="small"
                            onClick={() => navigate("/admin/models")}
                          >
                            {t("modelConfig.configureButton")}
                          </Button>
                        ) : null
                      }
                    />
                  </div>
                </div>
              ) : null}
              <ScheduledRunBanner
                phase={scheduledRun.phase}
                partialText={isStreaming ? "" : scheduledRun.partial_text}
                actions={scheduledRun.action_requests ?? []}
                pendingId={scheduledRun.pending_id}
                showCard={!hasPendingHitlPause}
                onDecision={handleHitlDecision}
              />
              {todoPlan ? (
                <div className="box-border w-full shrink-0 px-[var(--chat-column-pad-x,32px)] max-md:px-3">
                  <div className="mx-auto max-w-[var(--chat-column-max,1000px)] min-w-[280px] px-3">
                    <TodoListView
                      key={activeThreadId ?? ""}
                      items={todoPlan.items}
                      isStreaming={todoPlanLive}
                    />
                  </div>
                </div>
              ) : null}
              <ChatComposerChrome sessionUsageLabel={sessionUsageLabel} />
              <ChatInput
                ref={chatInputRef}
                leading={
                  activeAgent?.bridge && resolvedAgentId ? (
                    <LocalExecutionBar
                      agentId={resolvedAgentId}
                      threadId={activeThreadId}
                    />
                  ) : null
                }
                onSend={wrappedHandleSend}
                onQueue={enqueueUnlessSharedBusy}
                queuedItems={displayQueuedItems}
                onRemoveQueued={removeQueued}
                onReclaimQueued={reclaimQueued}
                onSteerQueued={handleSteerQueued}
                onCancel={cancelStream}
                onNewChat={handleNewChat}
                isStreaming={isStreaming}
                holdSend={membersStillTalking}
                isTeam={isTeamChat}
                disabled={
                  !agentChatReady ||
                  noAgents ||
                  memoryMaintBlocking ||
                  scheduledLocksInput ||
                  (!isManagedChat &&
                    (!modelsReady || availableModels.length === 0))
                }
                initialText={prefillInputRef.current}
                onComposerCleared={() => {
                  prefillInputRef.current = "";
                }}
                availableModels={availableModels}
                selectedModel={selectedModel}
                onModelChange={setSelectedModel}
                reasoningMode={reasoningMode}
                reasoningEffort={reasoningEffort}
                onReasoningChange={handleReasoningChange}
                conversationMode={conversationMode}
                onConversationModeChange={handleConversationModeChange}
                sessionModes={sessionModes}
                sessionMode={sessionMode}
                onSessionModeChange={handleSessionModeChange}
                hitlPolicy={hitlPolicy}
                onHitlPolicyChange={
                  hitlEnabled || isManagedChat
                    ? handleComposerHitlPolicyChange
                    : undefined
                }
                lockThreadSettings={composerSession?.owned === false}
                availableConnectors={isTeamChat ? undefined : chatConnectors}
                selectedConnectors={isTeamChat ? [] : selectedConnectors}
                onConnectorsChange={
                  isTeamChat ? undefined : handleConnectorsChange
                }
                availableKnowledgeBases={
                  isTeamChat ? undefined : chatKnowledgeBases
                }
                selectedKnowledgeBaseIds={
                  isTeamChat ? [] : selectedKnowledgeBaseIds
                }
                onKnowledgeBaseIdsChange={
                  isTeamChat ? undefined : handleKnowledgeBaseIdsChange
                }
                availableSkills={isTeamChat ? undefined : chatSkills}
                availableAgents={chatAgentOptions}
                availableExperts={
                  isTeamChat ? teamExpertOptions : chatAgentOptionsPickable
                }
                availableSubagents={isTeamChat ? undefined : chatSubagents}
                agentId={resolvedAgentId}
                threadId={activeThreadId}
                managed={isManagedChat}
                defaultModel={activeAgent?.default_model ?? null}
                contextUsedTokens={contextUsedTokens}
                contextMaxTokens={contextMaxTokens}
                decisionSaved={decisionSaved}
              />
            </div>
          </ChatDockSplit>

          {!sharedExpertViewer && (
            <AgentProfileDrawer
              open={agentProfileOpen}
              agent={profileAgent}
              isMobile={isMobile}
              onClose={() => {
                setAgentProfileOpen(false);
                setProfileAgentId(null);
              }}
            />
          )}
          {shareTarget ? (
            <ShareConversationDialog
              open
              agentId={shareTarget.agentId}
              threadId={shareTarget.threadId}
              onClose={() => setShareTarget(null)}
            />
          ) : null}
        </div>
      </ChatToolDockProvider>
    </ChatFilePreviewProvider>
  );
}
