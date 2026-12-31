import { useState, useCallback, useEffect, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAppQueryClient } from "@/query/queryClient";
import { queryKeys } from "@/query/queryKeys";
import { useSlidePanelPhase } from "@/hooks/useSlidePanelPhase";
import { message as antMessage } from "@/utils/message";
import * as chatStore from "./hooks/chatStore";
import { assistantTurnsFromEnd } from "./utils/chatMessages";
import type { HitlSessionPolicy } from "@/utils/hitlSessionPolicy";
import { mergeAllowTools } from "@/utils/hitlSessionPolicy";
import {
  disableProviderStreamUsage,
  providerIdForTurn,
} from "@/utils/disableProviderStreamUsage";
import { browserApi } from "@/api/modules/browser";
import { CLASSIC_CHAT_BASE_PATH, sessionPath } from "@/layouts/chatHistoryRail";
import { octopThreadsApi } from "@/api/modules/octopThreads";
import ChatSidebarPanel from "./components/ChatSidebarPanel";
import { ChatSidePanelToggle } from "./components/ChatTitleBar";
import { findAutoResumableApproval } from "./utils/pendingHitl";
import { apiErrorMessage } from "@/utils/apiError";
import { promptNeedsUserInput } from "@/utils/quickInputPrefill";
import { dispatchFocusChatComposer } from "./chatRailEvents";
import type { ChatPageSession } from "./useChatPageSession";
import type { ChatPageComposer } from "./useChatPageComposer";

export type ChatPageActionsParams = ChatPageSession & ChatPageComposer;

export function useChatPageActions(params: ChatPageActionsParams) {
  const {
    activeAgent,
    activeModelRef,
    activeThreadId,
    agentChatReady,
    anchorWindowActive,
    availableModels,
    chatBasePath,
    chatInputRef,
    clearQueued,
    dockMode,
    dockOpen,
    dockPanelSizes,
    editAndResend,
    effectiveWorkspaceId,
    ensureThreadInList,
    handleConversationModeChange,
    handleDeleteSession,
    handleFetchAllSessions,
    handleHitlPolicyChange,
    handleLoadMoreSessions,
    handleNewChatWithAgent,
    handleRefreshSessions,
    handleSelectSession,
    handleSidebarResizeStart,
    handleWithdrawSteer,
    hasPendingHitlPause,
    historyError,
    historyHydrated,
    historyLoading,
    hitlPolicy,
    isMobile,
    isProjectLayout,
    isSidebarResizing,
    isStreaming,
    messages,
    navigate,
    navigateToAgent,
    noAgents,
    openShare,
    pinSession,
    preferredModel,
    prefillInputRef,
    renameSession,
    resolvedAgentId,
    resumeHitl,
    selectedModel,
    sessions,
    sessionsHasMore,
    sessionsLoadingMore,
    setActiveAgent,
    setBrowserLastRecordingId,
    setBrowserRecording,
    setBrowserRecordingId,
    setSidebarOpen,
    setTurnRailVisible,
    shareLinks,
    sharedExpertViewer,
    sidebarAgents,
    sidebarElRef,
    sidebarOpen,
    sidebarWidth,
    startNewChat,
    t,
    toggleSidePanel,
    unreadyExperts,
    wrappedHandleSend,
  } = params;

  const handleNewChat = useCallback(() => {
    clearQueued();
    startNewChat();
    dispatchFocusChatComposer();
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
    [chatInputRef, prefillInputRef, wrappedHandleSend],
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

  const qc = useAppQueryClient();
  const recordReplayQuery = useQuery(
    {
      queryKey: queryKeys.browser.recordReplayStatus(),
      queryFn: () => browserApi.recordReplayStatus(),
    },
    qc,
  );
  useEffect(() => {
    const status = recordReplayQuery.data;
    if (!status) return;
    setBrowserRecording(Boolean(status.active));
    setBrowserRecordingId(status.active?.recordingId ?? null);
    if (status.latestRecordingId) {
      setBrowserLastRecordingId(status.latestRecordingId);
    }
  }, [
    recordReplayQuery.data,
    setBrowserLastRecordingId,
    setBrowserRecording,
    setBrowserRecordingId,
  ]);

  // Regenerate: re-send the last user message before this assistant message
  const handleRegenerate = useCallback(
    (messageId: string) => {
      if (hasPendingHitlPause) {
        antMessage.warning(t("chat.hitl.finishPendingFirst"));
        return;
      }
      const idx = messages.findIndex((m: any) => m.id === messageId);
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
        (message: any) =>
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
      navigate(
        chatBasePath === CLASSIC_CHAT_BASE_PATH
          ? `${CLASSIC_CHAT_BASE_PATH}/${agent}/${created.thread_id}`
          : sessionPath(created.thread_id),
      );
      antMessage.success(
        created.copied_messages > 0
          ? t("chat.forkSuccess")
          : t("chat.forkSuccessEmpty"),
      );
    },
    [chatBasePath, ensureThreadInList, navigate, t],
  );

  const handleForkAssistantMessage = useCallback(
    async (messageId: string) => {
      const agent = resolvedAgentId;
      if (!agent || !activeThreadId || forkDisabled) return;
      const idx = messages.findIndex(
        (message: any) => message.id === messageId,
      );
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
  }, [showWelcome, agentChatReady, noAgents, setTurnRailVisible]);

  const activeSession = useMemo(() => {
    if (!activeThreadId || showWelcome) return null;
    return (
      sessions.find((s: any) => s.id === activeThreadId) ?? {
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
          navigate(
            chatBasePath === CLASSIC_CHAT_BASE_PATH
              ? `${CLASSIC_CHAT_BASE_PATH}/${agentId}/${sessionId}`
              : sessionPath(sessionId),
          );
          if (isMobile) setSidebarOpen(false);
          dispatchFocusChatComposer();
          return;
        }
        handleSelectSession(sessionId);
        dispatchFocusChatComposer();
      }}
      onAgentSelect={navigateToAgent}
      onNewChatWithAgent={(agentId) => {
        clearQueued();
        handleNewChatWithAgent(agentId);
        dispatchFocusChatComposer();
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
      layoutRail={!isProjectLayout}
    />
  );

  const rightDockSplit = dockOpen && dockMode === "right" && !isMobile;
  const bottomDockSplit = dockOpen && dockMode === "bottom";
  const dockSplitActive = rightDockSplit || bottomDockSplit;
  const dockPopup =
    dockOpen && (dockMode === "popup" || (dockMode === "right" && isMobile));
  const dockSplitMotion = useSlidePanelPhase(dockSplitActive, {
    enabled: !dockPopup,
  });
  const dockSplitOrientation =
    dockMode === "bottom" ? ("vertical" as const) : ("horizontal" as const);
  const dockSplitSize =
    dockMode === "bottom"
      ? dockPanelSizes.bottomHeight
      : dockPanelSizes.rightWidth;

  const sidePanelToggle = !sharedExpertViewer ? (
    <ChatSidePanelToggle
      open={dockOpen}
      disabled={!agentChatReady && !effectiveWorkspaceId}
      disabledHint={t("workspace.requiresRunning")}
      onToggle={toggleSidePanel}
    />
  ) : null;
  // Search windows contain anchor IDs and may omit the latest turns. Neither
  // editing by store ID nor forking by distance from the end is safe here.
  const messageActions = anchorWindowActive
    ? {}
    : {
        onRegenerate: handleRegenerate,
        onDisableStreamUsage: handleDisableStreamUsage,
        onEditUserMessage: handleEditUserMessage,
        onWithdrawSteer: handleWithdrawSteer,
        onForkAssistantMessage: handleForkAssistantMessage,
        forkDisabled,
        forkDisabledHint,
        onAcpPermissionSelect: handleAcpPermissionSelect,
        onHitlDecision: handleHitlDecision,
        onAskDismiss: handleAskDismiss,
      };
  return {
    activeSession,
    activeSessionTitle,
    awaitingThreadHistory,
    bottomDockSplit,
    chatSidebarPanel,
    dockPopup,
    dockSplitActive,
    dockSplitMotion,
    dockSplitOrientation,
    dockSplitSize,
    messageActions,
    handleAskDismiss,
    handleComposerHitlPolicyChange,
    handleForkSession,
    handleHitlDecision,
    handleNewChat,
    handlePromptClick,
    rightDockSplit,
    sessionForkDisabled,
    sessionForkDisabledHint,
    showWelcome,
    sidePanelToggle,
  };
}

export type ChatPageActions = ReturnType<typeof useChatPageActions>;
