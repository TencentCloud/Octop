import { useState, useCallback, useEffect, useMemo } from "react";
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
import { octopThreadsApi } from "@/api/modules/octopThreads";
import ChatSidebarPanel from "./components/ChatSidebarPanel";
import { ChatSidePanelToggle } from "./components/ChatTitleBar";
import { findAutoResumableApproval } from "./utils/pendingHitl";
import { apiErrorMessage } from "@/utils/apiError";
import { promptNeedsUserInput } from "@/utils/quickInputPrefill";

export function useChatPageActions(outer: Record<string, any>) {
  const handleNewChat = useCallback(() => {
    outer.clearQueued();
    outer.startNewChat();
  }, [outer.clearQueued, outer.startNewChat]);

  useEffect(() => {
    return chatStore.onSlashAction((ev) => {
      if (ev.action === "switch_agent" && ev.agent_id) {
        outer.navigateToAgent(ev.agent_id);
      }
      if (
        ev.action === "set_conversation_mode" &&
        (ev.mode === "ask" || ev.mode === "plan" || ev.mode === "craft")
      ) {
        outer.handleConversationModeChange(ev.mode);
      }
    });
  }, [outer.navigateToAgent, outer.handleConversationModeChange]);

  const handlePromptClick = useCallback(
    (text: string, options?: { prefill?: boolean }) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      if (options?.prefill || promptNeedsUserInput(text)) {
        outer.prefillInputRef.current = trimmed;
        outer.chatInputRef.current?.setPrefillText(trimmed);
        return;
      }
      outer.wrappedHandleSend(trimmed);
    },
    [outer.wrappedHandleSend],
  );

  const handleAcpPermissionSelect = useCallback(
    (permissionMessage: string) => {
      outer.wrappedHandleSend(permissionMessage);
    },
    [outer.wrappedHandleSend],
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
            ? mergeAllowTools(outer.hitlPolicy, policy.tools ?? [])
            : policy;
        const pending = findAutoResumableApproval(next, outer.messages);
        outer.handleHitlPolicyChange(next, { persist: false });
        outer.resumeHitl(
          decisions,
          outer.activeThreadId ?? undefined,
          undefined,
          next,
          pendingId ?? pending?.pendingId,
        );
        return;
      }
      outer.resumeHitl(
        decisions,
        outer.activeThreadId ?? undefined,
        undefined,
        undefined,
        pendingId,
      );
    },
    [
      outer.resumeHitl,
      outer.activeThreadId,
      outer.handleHitlPolicyChange,
      outer.hitlPolicy,
      outer.messages,
    ],
  );

  const handleComposerHitlPolicyChange = useCallback(
    (policy: HitlSessionPolicy) => {
      const pending = findAutoResumableApproval(policy, outer.messages);
      outer.handleHitlPolicyChange(policy, { persist: !pending });
      if (!pending) return;
      outer.resumeHitl(
        pending.actions.map(() => ({ type: "approve" })),
        outer.activeThreadId ?? undefined,
        undefined,
        policy,
        pending.pendingId,
      );
    },
    [
      outer.handleHitlPolicyChange,
      outer.messages,
      outer.resumeHitl,
      outer.activeThreadId,
    ],
  );

  /** Close an ask pause without answering: ``respond`` is the only decision
   *  the agent allows for ``ask_user_question``, so tell it to wrap up. */
  const handleAskDismiss = useCallback(
    (actions: unknown[], pendingId?: string) => {
      outer.resumeHitl(
        actions.map(() => ({
          type: "respond",
          message: outer.t("chat.ask.dismissMessage"),
        })),
        outer.activeThreadId ?? undefined,
        true,
        undefined,
        pendingId,
      );
    },
    [outer.resumeHitl, outer.activeThreadId, outer.t],
  );

  useEffect(() => {
    let cancelled = false;
    browserApi
      .recordReplayStatus()
      .then((status) => {
        if (cancelled) return;
        outer.setBrowserRecording(Boolean(status.active));
        outer.setBrowserRecordingId(status.active?.recordingId ?? null);
        if (status.latestRecordingId) {
          outer.setBrowserLastRecordingId(status.latestRecordingId);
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
      if (outer.hasPendingHitlPause) {
        antMessage.warning(outer.t("chat.hitl.finishPendingFirst"));
        return;
      }
      const idx = outer.messages.findIndex((m: any) => m.id === messageId);
      if (idx < 0) return;
      // Find the user message that preceded this assistant response
      let userMsg: (typeof outer.messages)[0] | undefined;
      for (let i = idx - 1; i >= 0; i--) {
        if (outer.messages[i].role === "user") {
          userMsg = outer.messages[i];
          break;
        }
      }
      if (!userMsg) return;
      outer.wrappedHandleSend(userMsg.content, userMsg.attachments);
    },
    [
      outer.messages,
      outer.wrappedHandleSend,
      outer.hasPendingHitlPause,
      outer.t,
    ],
  );

  const handleDisableStreamUsage = useCallback(async () => {
    let lastUserModel: string | null = null;
    for (let i = outer.messages.length - 1; i >= 0; i -= 1) {
      if (outer.messages[i].role === "user") {
        lastUserModel = outer.messages[i].composerContext?.model ?? null;
        break;
      }
    }
    const providerId = providerIdForTurn(outer.availableModels, [
      lastUserModel,
      outer.selectedModel,
      outer.activeAgent?.default_model,
      outer.preferredModel,
      outer.activeModelRef,
    ]);
    if (providerId == null) {
      antMessage.error(outer.t("chat.disableStreamUsageFailed"));
      return false;
    }
    try {
      await disableProviderStreamUsage(providerId);
      antMessage.success(outer.t("chat.disableStreamUsageSuccess"));
      return true;
    } catch {
      antMessage.error(outer.t("chat.disableStreamUsageFailed"));
      return false;
    }
  }, [
    outer.availableModels,
    outer.selectedModel,
    outer.activeAgent?.default_model,
    outer.preferredModel,
    outer.activeModelRef,
    outer.messages,
    outer.t,
  ]);

  // Edit user message: truncate history from that message onwards, replace
  // its content, and re-send — mirrors Claude / ChatGPT "edit message" behaviour.
  const handleEditUserMessage = useCallback(
    (messageId: string, newText: string) => {
      if (!outer.activeThreadId) return;
      if (outer.hasPendingHitlPause) {
        antMessage.warning(outer.t("chat.hitl.finishPendingFirst"));
        return;
      }
      outer.editAndResend(messageId, newText, "", outer.resolvedAgentId ?? "");
    },
    [
      outer.activeThreadId,
      outer.editAndResend,
      outer.resolvedAgentId,
      outer.hasPendingHitlPause,
      outer.t,
    ],
  );

  const [forking, setForking] = useState(false);
  const forkDisabled =
    forking || outer.isStreaming || outer.hasPendingHitlPause;
  const forkDisabledHint =
    !forking && (outer.isStreaming || outer.hasPendingHitlPause)
      ? outer.t("chat.forkDisabledWhileBusy")
      : undefined;
  const hasAssistantReply = useMemo(
    () =>
      outer.messages.some(
        (message: any) =>
          message.role === "assistant" &&
          !message.toolData &&
          Boolean(
            (message.content && message.content.trim()) ||
            (message.attachments && message.attachments.length > 0),
          ),
      ),
    [outer.messages],
  );
  const sessionForkDisabled = forkDisabled || !hasAssistantReply;
  const sessionForkDisabledHint = !hasAssistantReply
    ? outer.t("chat.forkNoAssistant")
    : forkDisabledHint;

  const navigateToForkedThread = useCallback(
    async (
      agent: string,
      created: { thread_id: string; copied_messages: number },
    ) => {
      await outer.ensureThreadInList(created.thread_id);
      outer.navigate(`/chat/${agent}/${created.thread_id}`);
      antMessage.success(
        created.copied_messages > 0
          ? outer.t("chat.forkSuccess")
          : outer.t("chat.forkSuccessEmpty"),
      );
    },
    [outer.ensureThreadInList, outer.navigate, outer.t],
  );

  const handleForkAssistantMessage = useCallback(
    async (messageId: string) => {
      const agent = outer.resolvedAgentId;
      if (!agent || !outer.activeThreadId || forkDisabled) return;
      const idx = outer.messages.findIndex(
        (message: any) => message.id === messageId,
      );
      if (idx < 0) return;
      const assistantMsg = outer.messages[idx];
      if (assistantMsg.role !== "assistant" || assistantMsg.toolData) return;
      const turnsFromEnd = assistantTurnsFromEnd(outer.messages, messageId);
      if (turnsFromEnd < 1) return;
      setForking(true);
      try {
        const created = await octopThreadsApi.fork(
          agent,
          outer.activeThreadId,
          {
            message_id: messageId,
            content: assistantMsg.content,
            assistant_turns_from_end: turnsFromEnd,
          },
        );
        await navigateToForkedThread(agent, created);
      } catch (error) {
        antMessage.error(
          apiErrorMessage(error, outer.t("chat.forkFailed"), outer.t),
        );
      } finally {
        setForking(false);
      }
    },
    [
      outer.activeThreadId,
      forkDisabled,
      outer.messages,
      navigateToForkedThread,
      outer.resolvedAgentId,
      outer.t,
    ],
  );

  const handleForkSession = useCallback(
    async (threadId: string, agentId?: string | null) => {
      const agent = agentId || outer.resolvedAgentId;
      if (!agent || !threadId || forking) return;
      if (
        threadId === outer.activeThreadId &&
        (outer.isStreaming || outer.hasPendingHitlPause)
      ) {
        antMessage.warning(outer.t("chat.forkDisabledWhileBusy"));
        return;
      }
      if (threadId === outer.activeThreadId && !hasAssistantReply) {
        antMessage.warning(outer.t("chat.forkNoAssistant"));
        return;
      }
      setForking(true);
      try {
        const created = await octopThreadsApi.fork(agent, threadId, {
          assistant_turns_from_end: 1,
        });
        await navigateToForkedThread(agent, created);
      } catch (error) {
        antMessage.error(
          apiErrorMessage(error, outer.t("chat.forkFailed"), outer.t),
        );
      } finally {
        setForking(false);
      }
    },
    [
      outer.activeThreadId,
      forking,
      hasAssistantReply,
      outer.hasPendingHitlPause,
      outer.isStreaming,
      navigateToForkedThread,
      outer.resolvedAgentId,
      outer.t,
    ],
  );

  const hasMessages = outer.messages.length > 0;
  // On hard refresh / deep-link into a thread, messages start empty. Showing
  // Welcome until history returns looks like a full page flash. Keep the list
  // shell while that thread is still hydrating.
  const awaitingThreadHistory = Boolean(
    outer.activeThreadId &&
    !hasMessages &&
    !outer.historyError &&
    (outer.historyLoading || !outer.historyHydrated),
  );
  const showWelcome = !hasMessages && !awaitingThreadHistory;

  useEffect(() => {
    if (showWelcome || !outer.agentChatReady || outer.noAgents) {
      outer.setTurnRailVisible(false);
    }
  }, [showWelcome, outer.agentChatReady, outer.noAgents]);

  const activeSession = useMemo(() => {
    if (!outer.activeThreadId || showWelcome) return null;
    return (
      outer.sessions.find((s: any) => s.id === outer.activeThreadId) ?? {
        id: outer.activeThreadId,
        name: "New Chat",
        threadId: outer.activeThreadId,
        updatedAt: null,
        channelType: "dashboard",
        isActive: true,
        hasActivity: true,
        pinned: false,
      }
    );
  }, [outer.activeThreadId, outer.sessions, showWelcome]);

  const activeSessionTitle = useMemo(() => {
    if (!activeSession) return null;
    const name = activeSession.name?.trim();
    if (!name || name === "New Chat") return outer.t("chatWelcome.newChat");
    return name;
  }, [activeSession, outer.t]);

  const chatSidebarPanel = (
    <ChatSidebarPanel
      isMobile={outer.isMobile}
      sidebarOpen={outer.sidebarOpen}
      sidebarWidth={outer.sidebarWidth}
      isSidebarResizing={outer.isSidebarResizing}
      sidebarElRef={outer.sidebarElRef}
      agents={outer.sidebarAgents}
      unreadyExperts={outer.unreadyExperts}
      sessions={outer.sessions}
      activeThreadId={outer.activeThreadId}
      resolvedAgentId={outer.resolvedAgentId}
      sessionsHasMore={outer.sessionsHasMore}
      sessionsLoadingMore={outer.sessionsLoadingMore}
      onLoadMoreSessions={outer.handleLoadMoreSessions}
      onFetchAllSessions={outer.handleFetchAllSessions}
      onRefreshSessions={outer.handleRefreshSessions}
      onSelectSession={(sessionId, agentId) => {
        outer.setActiveAgent(agentId);
        if (agentId && agentId !== outer.resolvedAgentId) {
          void octopThreadsApi.rebind(agentId, sessionId).catch(() => {});
          outer.navigate(`/chat/${agentId}/${sessionId}`);
          if (outer.isMobile) outer.setSidebarOpen(false);
          return;
        }
        outer.handleSelectSession(sessionId);
      }}
      onAgentSelect={outer.navigateToAgent}
      onNewChatWithAgent={(agentId) => {
        outer.clearQueued();
        outer.handleNewChatWithAgent(agentId);
      }}
      onDeleteSession={outer.handleDeleteSession}
      onBatchDeleteSessions={outer.handleBatchDeleteSessions}
      onRenameSession={outer.renameSession}
      onPinSession={outer.pinSession}
      onForkSession={handleForkSession}
      onShareSession={outer.shareLinks ? outer.openShare : undefined}
      forkDisabled={sessionForkDisabled}
      forkDisabledHint={sessionForkDisabledHint}
      onSidebarOpenChange={outer.setSidebarOpen}
      onSidebarResizeStart={outer.handleSidebarResizeStart}
      layoutRail={!outer.isMinimalLayout}
      navEmbedded={outer.isMinimalLayout}
    />
  );

  const rightDockSplit =
    outer.dockOpen && outer.dockMode === "right" && !outer.isMobile;
  const bottomDockSplit = outer.dockOpen && outer.dockMode === "bottom";
  const dockSplitActive = rightDockSplit || bottomDockSplit;
  const dockPopup =
    outer.dockOpen &&
    (outer.dockMode === "popup" ||
      (outer.dockMode === "right" && outer.isMobile));

  const sidePanelToggle = !outer.sharedExpertViewer ? (
    <ChatSidePanelToggle
      open={outer.dockOpen}
      disabled={!outer.agentChatReady}
      disabledHint={outer.t("workspace.requiresRunning")}
      onToggle={outer.toggleSidePanel}
    />
  ) : null;
  // Search windows contain anchor IDs and may omit the latest turns. Neither
  // editing by store ID nor forking by distance from the end is safe here.
  const messageActions = outer.anchorWindowActive
    ? {}
    : {
        onRegenerate: handleRegenerate,
        onDisableStreamUsage: handleDisableStreamUsage,
        onEditUserMessage: handleEditUserMessage,
        onWithdrawSteer: outer.handleWithdrawSteer,
        onForkAssistantMessage: handleForkAssistantMessage,
        forkDisabled,
        forkDisabledHint,
        onAcpPermissionSelect: handleAcpPermissionSelect,
        onHitlDecision: handleHitlDecision,
      };
  return {
    activeSession,
    activeSessionTitle,
    awaitingThreadHistory,
    bottomDockSplit,
    chatSidebarPanel,
    dockPopup,
    dockSplitActive,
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
