import { useNavigate } from "react-router-dom";
import { collaborationDraft } from "../Experts/A2A/invite";
import { useCallback, useEffect, useMemo } from "react";
import { message as antMessage } from "@/utils/message";
import * as chatStore from "./hooks/chatStore";
import { formatRunUsage } from "./utils/chatMessages";
import { aggregateSessionUsage } from "./utils/formatTokens";
import { useChatSend, type ChatSendOverrides } from "./hooks/useChatSend";
import {
  useChatMessageQueue,
  type ChatQueueFlushContext,
  type QueuedChatItem,
} from "./hooks/useChatMessageQueue";
import { useChatNavigation } from "./hooks/useChatNavigation";
import { peekPendingSearchJump } from "@/components/GlobalSearch/globalSearchSession";
import { useChatSessionActions } from "./hooks/useChatSessionActions";
import { useChatComposerResources } from "./hooks/useChatComposerResources";
import { useChatContextWindow } from "./hooks/useChatContextWindow";
import { useSkillRecordingWorkflow } from "./hooks/useSkillRecordingWorkflow";
import type { ChatAttachment } from "./hooks/useChat";
import {
  selectEnabledExperts,
  projectChatAgentOption,
} from "@/context/AgentContext";
import { isTeamAgent, teamMemberChatOption } from "@/utils/teamAgent";
import { findPendingAsk, hasPendingHitl } from "./utils/pendingHitl";
import type { ChatPageSession } from "./useChatPageSession";

export function useChatPageComposer(session: ChatPageSession) {
  const {
    activeAgent,
    activeThreadId,
    activeTurnId,
    agents,
    agentsLoading,
    anchorLoading,
    anchorWindowActive,
    browserRecording,
    browserRecordingId,
    chatBasePath,
    chatSkills,
    chatSubagents,
    clearMessages,
    composerSession,
    contextUsage,
    createSession,
    deleteSession,
    effectiveWorkspaceId,
    ensureThreadInList,
    fetchSessions,
    hasPendingHitlPause,
    isMobile,
    isStreaming,
    isTeamChat,
    liveSpeakers,
    loadHistory,
    messages,
    pendingAsk,
    prefillInputRef,
    refreshAgents,
    resolvedAgentId,
    resumeHitl,
    routeAgentId,
    runUsage,
    searchJumpHold,
    sendMessage,
    sessions,
    sessionsLoading,
    setActiveAgent,
    setBrowserLastRecordingId,
    setBrowserRecording,
    setBrowserRecordingId,
    setHasBrowserTool,
    setSidebarOpen,
    t,
    threadId,
    user,
  } = session;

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
    modelReasoning,
    setModelReasoning,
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

  const sessionUsage = useMemo(
    () => aggregateSessionUsage(messages),
    [messages],
  );
  const decisionSaved =
    (sessionUsage?.decision_saved ?? 0) +
    (isStreaming ? (runUsage?.decision_saved ?? 0) : 0);
  const sessionUsageLabel = formatRunUsage(sessionUsage, {
    input: t("chatUsage.input"),
    output: t("chatUsage.output"),
    total: t("chatUsage.total"),
    cacheHit: t("chatUsage.cacheHit"),
    decisionSaved: t("chatUsage.decisionSaved"),
  });

  const { resetNavForAgentSwitch, markInitialNavDone } = useChatNavigation({
    chatBasePath,
    routeAgentId: routeAgentId,
    threadId: threadId,
    resolvedAgentId: resolvedAgentId,
    agentsLoading: agentsLoading,
    activeThreadId: activeThreadId,
    sessions: sessions,
    sessionsLoading: sessionsLoading,
    prefillInputRef: prefillInputRef,
    loadHistory: loadHistory,
    skipHistoryLoad:
      Boolean(anchorWindowActive) ||
      Boolean(anchorLoading) ||
      Boolean(searchJumpHold) ||
      Boolean(
        peekPendingSearchJump()?.kind === "conversation" &&
        peekPendingSearchJump()?.anchorKey,
      ),
    clearMessages: clearMessages,
    ensureThreadInList: ensureThreadInList,
    fetchSessions: fetchSessions,
    refreshAgents: refreshAgents,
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
    let list = selectEnabledExperts(agents, null, {
      pinActive: false,
    }).filter((item) => !isTeamAgent(item));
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
    if (activeAgent?.roster_state === "unknown") return [];
    const ids = new Set(activeAgent?.member_ids ?? []);
    const listed = chatAgentOptions.filter((item: any) =>
      ids.has(item.agent_id),
    );
    const seen = new Set(listed.map((item: any) => item.agent_id));
    const extras = (activeAgent?.members ?? [])
      .filter(
        (member: any) => ids.has(member.agent_id) && !seen.has(member.agent_id),
      )
      .map(teamMemberChatOption);
    return [...listed, ...extras];
  }, [
    isTeamChat,
    activeAgent?.roster_state,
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
      subagents: chatSubagents,
      models: availableModels,
    }),
    [
      chatSkills,
      chatConnectors,
      chatKnowledgeBases,
      chatAgentOptions,
      chatSubagents,
      availableModels,
    ],
  );

  const { handleSend } = useChatSend({
    chatBasePath,
    resolvedAgentId: resolvedAgentId,
    activeThreadId: activeThreadId,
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
    workspaceId: effectiveWorkspaceId,
    sendMessage: sendMessage,
    createSession: createSession,
    onAutoRecordingStarted: useCallback(
      (recordingId: string) => {
        setBrowserRecording(true);
        setBrowserRecordingId(recordingId);
        setBrowserLastRecordingId(recordingId);
      },
      [setBrowserLastRecordingId, setBrowserRecording, setBrowserRecordingId],
    ),
    t: t,
  });

  // --- Skill recording workflow ---
  const { interceptUserMessage } = useSkillRecordingWorkflow({
    agentId: resolvedAgentId,
    threadId: activeThreadId,
    browserRecording: browserRecording,
    browserRecordingId: browserRecordingId,
    setBrowserRecording: setBrowserRecording,
    setBrowserRecordingId: setBrowserRecordingId,
    setBrowserLastRecordingId: setBrowserLastRecordingId,
  });

  const sharedTurnBusy = useCallback(
    (threadId?: string | null) => {
      const id = threadId || activeThreadId || "";
      if (!id) return false;
      const session =
        id === activeThreadId
          ? composerSession
          : sessions.find((item: any) => item.id === id);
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
  const openCollaboration = useNavigate();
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
      const draft = collaborationDraft(text, resolvedAgentId ?? "");
      if (draft) {
        openCollaboration(draft.path, {
          state: { collaboration: draft.draft },
        });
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
      openCollaboration,
      resolvedAgentId,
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
      (id: any) => id.trim() && id !== (activeAgent?.agent_id ?? ""),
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
    reorder: reorderQueued,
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

  const handleSteer = useCallback(
    (text: string, attachments?: ChatAttachment[]) => {
      const key = activeThreadId || "";
      if (!key) return;
      if (sharedTurnBusy(key)) {
        antMessage.warning(t("chat.sharedTurnBusy"));
        return;
      }
      const turnId = activeTurnId || chatStore.getActiveTurnId(key) || "";
      const result = chatStore.sendSteerWhileBusy(key, text, {
        expectedTurnId: turnId || undefined,
        attachments,
      });
      if (result === "no_socket") {
        wrappedHandleSend(text, attachments);
      }
    },
    [activeThreadId, activeTurnId, sharedTurnBusy, t, wrappedHandleSend],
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
    chatBasePath,
    resolvedAgentId: resolvedAgentId,
    newChatAgentId:
      session.isProjectLayout && effectiveWorkspaceId
        ? effectiveWorkspaceId
        : undefined,
    activeThreadId: activeThreadId,
    sessions: sessions,
    isMobile: isMobile,
    setActiveAgent: setActiveAgent,
    setSidebarOpen: setSidebarOpen,
    setSelectedModel,
    setHasBrowserTool: setHasBrowserTool,
    deleteSession: deleteSession,
    clearMessages: clearMessages,
    resetNavForAgentSwitch,
    markInitialNavDone,
  });
  return {
    activeModelRef,
    availableModels,
    chatAgentOptions,
    chatAgentOptionsPickable,
    chatConnectors,
    chatKnowledgeBases,
    clearQueued,
    composerLookups,
    contextMaxTokens,
    contextUsedTokens,
    conversationMode,
    decisionSaved,
    displayQueuedItems,
    enqueueUnlessSharedBusy,
    handleConnectorsChange,
    handleConversationModeChange,
    handleDeleteSession,
    handleHitlPolicyChange,
    handleKnowledgeBaseIdsChange,
    handleNewChatWithAgent,
    handleReasoningChange,
    handleSelectSession,
    handleSessionModeChange,
    handleSteer,
    handleSteerQueued,
    handleWithdrawSteer,
    hitlPolicy,
    membersStillTalking,
    modelsReady,
    navigateToAgent,
    preferredModel,
    reasoningEffort,
    reasoningMode,
    modelReasoning,
    setModelReasoning,
    reclaimQueued,
    removeQueued,
    reorderQueued,
    selectedConnectors,
    selectedKnowledgeBaseIds,
    selectedModel,
    sessionMode,
    sessionModes,
    sessionUsage,
    sessionUsageLabel,
    setSelectedModel,
    startNewChat,
    teamExpertOptions,
    wrappedHandleSend,
  };
}

export type ChatPageComposer = ReturnType<typeof useChatPageComposer>;
