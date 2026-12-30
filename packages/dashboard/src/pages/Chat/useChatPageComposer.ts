import { useCallback, useEffect, useMemo } from "react";
import { message as antMessage } from "@/utils/message";
import * as chatStore from "./hooks/chatStore";
import { formatRunUsage } from "./utils/chatMessages";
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
import type { TokenUsage } from "@/api/types";
import type { ChatAttachment } from "./hooks/useChat";
import {
  selectEnabledExperts,
  projectChatAgentOption,
} from "@/context/AgentContext";
import { isTeamAgent, teamMemberChatOption } from "@/utils/teamAgent";
import { findPendingAsk, hasPendingHitl } from "./utils/pendingHitl";

export function useChatPageComposer(outer: Record<string, any>) {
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
    outer.resolvedAgentId,
    outer.activeThreadId,
    outer.composerSession?.modelRef,
    outer.composerSession?.reasoningMode,
    outer.composerSession?.reasoningEffort,
    outer.composerSession?.conversationMode,
    outer.composerSession?.hitlPolicy,
    outer.composerSession?.sessionMode,
    outer.composerSession?.owned !== false,
  );

  const { contextMaxTokens, contextUsedTokens } = useChatContextWindow(
    outer.messages,
    outer.contextUsage,
    selectedModel,
    availableModels,
    outer.activeAgent?.default_model,
    preferredModel || activeModelRef,
    outer.activeAgent,
  );

  const sessionUsage = useMemo(() => {
    const acc: TokenUsage = {};
    for (const msg of outer.messages) {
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
  }, [outer.messages]);
  const decisionSaved =
    (sessionUsage?.decision_saved ?? 0) +
    (outer.isStreaming ? (outer.runUsage?.decision_saved ?? 0) : 0);
  const sessionUsageLabel = formatRunUsage(sessionUsage, {
    input: outer.t("chatUsage.input"),
    output: outer.t("chatUsage.output"),
    total: outer.t("chatUsage.total"),
    cacheHit: outer.t("chatUsage.cacheHit"),
    decisionSaved: outer.t("chatUsage.decisionSaved"),
  });

  const { resetNavForAgentSwitch, markInitialNavDone } = useChatNavigation({
    routeAgentId: outer.routeAgentId,
    threadId: outer.threadId,
    resolvedAgentId: outer.resolvedAgentId,
    agentsLoading: outer.agentsLoading,
    activeThreadId: outer.activeThreadId,
    sessions: outer.sessions,
    sessionsLoading: outer.sessionsLoading,
    prefillInputRef: outer.prefillInputRef,
    loadHistory: outer.loadHistory,
    skipHistoryLoad:
      Boolean(outer.anchorWindowActive) ||
      Boolean(outer.anchorLoading) ||
      Boolean(outer.searchJumpHold) ||
      Boolean(
        peekPendingSearchJump()?.kind === "conversation" &&
        peekPendingSearchJump()?.anchorKey,
      ),
    clearMessages: outer.clearMessages,
    ensureThreadInList: outer.ensureThreadInList,
    fetchSessions: outer.fetchSessions,
    refreshAgents: outer.refreshAgents,
  });

  // Full projection — used by surfaces that render an *existing* agent chip
  // (the preview bar above the composer and historical message chips). They
  // must still find an expert that was running when the user picked it but
  // has since been stopped, otherwise the chip silently vanishes.
  const chatAgentOptions = useMemo(
    () => outer.agents.map(projectChatAgentOption),
    [outer.agents],
  );
  // Subset for the chat-side *pickers* (`@` button popover, `@` mention menu).
  // Only running experts — picking a stopped one would dispatch into an
  // unloaded harness and silently fail.
  // Bridge sessions: only peers on the same connection (local ask_agent
  // cannot reach them; peer ask_agent cannot reach local experts).
  const chatAgentOptionsPickable = useMemo(() => {
    let list = selectEnabledExperts(outer.agents, null, {
      pinActive: false,
    }).filter((item) => !isTeamAgent(item));
    if (outer.activeAgent?.bridge && outer.activeAgent.bridge_connection_id) {
      const cid = outer.activeAgent.bridge_connection_id;
      list = list.filter(
        (item) => item.bridge && item.bridge_connection_id === cid,
      );
    } else {
      list = list.filter((item) => !item.bridge);
    }
    return list.map(projectChatAgentOption);
  }, [
    outer.agents,
    outer.activeAgent?.bridge,
    outer.activeAgent?.bridge_connection_id,
  ]);
  const teamExpertOptions = useMemo(() => {
    if (!outer.isTeamChat) return chatAgentOptionsPickable;
    if (outer.activeAgent?.roster_state === "unknown") return [];
    const ids = new Set(outer.activeAgent?.member_ids ?? []);
    const listed = chatAgentOptions.filter((item: any) =>
      ids.has(item.agent_id),
    );
    const seen = new Set(listed.map((item: any) => item.agent_id));
    const extras = (outer.activeAgent?.members ?? [])
      .filter(
        (member: any) => ids.has(member.agent_id) && !seen.has(member.agent_id),
      )
      .map(teamMemberChatOption);
    return [...listed, ...extras];
  }, [
    outer.isTeamChat,
    outer.activeAgent?.roster_state,
    outer.activeAgent?.member_ids,
    outer.activeAgent?.members,
    chatAgentOptions,
    chatAgentOptionsPickable,
  ]);

  const composerLookups = useMemo(
    () => ({
      skills: outer.chatSkills,
      connectors: chatConnectors,
      knowledgeBases: chatKnowledgeBases,
      agents: chatAgentOptions,
      models: availableModels,
    }),
    [
      outer.chatSkills,
      chatConnectors,
      chatKnowledgeBases,
      chatAgentOptions,
      availableModels,
    ],
  );

  const { handleSend } = useChatSend({
    resolvedAgentId: outer.resolvedAgentId,
    activeThreadId: outer.activeThreadId,
    selectedModel,
    selectedConnectors,
    connectorsReady,
    selectedKnowledgeBaseIds,
    reasoningMode,
    reasoningEffort,
    conversationMode,
    sessionMode,
    hitlPolicy,
    defaultModel: outer.activeAgent?.default_model ?? null,
    sendMessage: outer.sendMessage,
    createSession: outer.createSession,
    onAutoRecordingStarted: useCallback((recordingId: string) => {
      outer.setBrowserRecording(true);
      outer.setBrowserRecordingId(recordingId);
      outer.setBrowserLastRecordingId(recordingId);
    }, []),
    t: outer.t,
  });

  // --- Skill recording workflow ---
  const { interceptUserMessage } = useSkillRecordingWorkflow({
    agentId: outer.resolvedAgentId,
    threadId: outer.activeThreadId,
    browserRecording: outer.browserRecording,
    browserRecordingId: outer.browserRecordingId,
    setBrowserRecording: outer.setBrowserRecording,
    setBrowserRecordingId: outer.setBrowserRecordingId,
    setBrowserLastRecordingId: outer.setBrowserLastRecordingId,
  });

  const sharedTurnBusy = useCallback(
    (threadId?: string | null) => {
      const id = threadId || outer.activeThreadId || "";
      if (!id) return false;
      const session =
        id === outer.activeThreadId
          ? outer.composerSession
          : outer.sessions.find((item: any) => item.id === id);
      if (!session?.contributed) return false;
      return chatStore.sharedTurnBlocksSender(id, outer.user?.id, true);
    },
    [
      outer.activeThreadId,
      outer.composerSession,
      outer.sessions,
      outer.user?.id,
    ],
  );

  useEffect(() => {
    return chatStore.onSharedTurnBusy((event) => {
      if (
        event.sessionId &&
        outer.activeThreadId &&
        event.sessionId !== outer.activeThreadId
      ) {
        return;
      }
      antMessage.warning(outer.t("chat.sharedTurnBusy"));
    });
  }, [outer.activeThreadId, outer.t]);

  // Wrap handleSend: skill-recording keywords, then pending HITL routing.
  // An open ask pause must become respond-resume (not a new turn); any other
  // pending HITL must not start a turn that would cancel the interrupt.
  const wrappedHandleSend = useCallback(
    (
      text: string,
      attachments?: ChatAttachment[],
      overrides?: ChatSendOverrides,
    ) => {
      const targetThreadId =
        overrides?.threadId ?? outer.activeThreadId ?? undefined;
      if (sharedTurnBusy(targetThreadId)) {
        antMessage.warning(outer.t("chat.sharedTurnBusy"));
        return;
      }
      if (interceptUserMessage(text)) {
        // The workflow intercepted the message — don't send it to the agent
        return;
      }
      const ask =
        targetThreadId && targetThreadId === outer.activeThreadId
          ? outer.pendingAsk
          : targetThreadId
            ? findPendingAsk(chatStore.getSnapshot(targetThreadId).messages)
            : outer.pendingAsk;
      if (ask) {
        const trimmed = text.trim();
        if (attachments && attachments.length > 0) {
          antMessage.warning(outer.t("chat.ask.useCardForAttachments"));
          return;
        }
        if (!trimmed) return;
        outer.resumeHitl(
          ask.actions.map(() => ({ type: "respond", message: trimmed })),
          targetThreadId,
        );
        return;
      }
      const blocked =
        targetThreadId && targetThreadId === outer.activeThreadId
          ? outer.hasPendingHitlPause
          : targetThreadId
            ? hasPendingHitl(chatStore.getSnapshot(targetThreadId).messages)
            : outer.hasPendingHitlPause;
      if (blocked) {
        antMessage.warning(outer.t("chat.hitl.finishPendingFirst"));
        return;
      }
      handleSend(text, attachments, overrides);
    },
    [
      interceptUserMessage,
      handleSend,
      outer.pendingAsk,
      outer.hasPendingHitlPause,
      outer.activeThreadId,
      outer.resumeHitl,
      sharedTurnBusy,
      outer.t,
    ],
  );

  const flushQueuedItem = useCallback(
    (item: QueuedChatItem, ctx: ChatQueueFlushContext): boolean => {
      if (!ctx.threadId) {
        antMessage.error(outer.t("chat.queue.flushFailed"));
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
        antMessage.error(outer.t("chat.queue.flushFailed"));
      }
      return ok;
    },
    [handleSend, outer.t],
  );

  const membersStillTalking =
    outer.isTeamChat &&
    outer.liveSpeakers.some(
      (id: any) => id.trim() && id !== (outer.activeAgent?.agent_id ?? ""),
    );

  const shouldDeferQueueFlush = useCallback(
    (threadId: string) => {
      const snap = chatStore.getSnapshot(threadId);
      if (hasPendingHitl(snap.messages)) return true;
      if (!outer.isTeamChat) return false;
      const hostId = outer.activeAgent?.agent_id ?? "";
      return snap.liveSpeakers.some((id) => id.trim() && id !== hostId);
    },
    [outer.activeAgent?.agent_id, outer.isTeamChat],
  );

  const {
    items: queuedItems,
    enqueue: enqueueQueued,
    remove: removeQueued,
    reclaim: reclaimQueued,
    clear: clearQueued,
  } = useChatMessageQueue({
    agentId: outer.resolvedAgentId,
    threadId: outer.activeThreadId,
    isStreaming: outer.isStreaming || membersStillTalking,
    onFlush: flushQueuedItem,
    shouldDeferFlush: shouldDeferQueueFlush,
  });

  // While streaming, Enter/Send parks a local chip; ↑ Steer on the chip row
  // commits sendSteerWhileBusy. The click always acts: the
  // server routes delivery=auto (busy → steer queue, idle → new turn); a
  // dead socket degrades to the normal send path — never a silent no-op.
  const enqueueUnlessSharedBusy = useCallback<typeof enqueueQueued>(
    (input) => {
      if (sharedTurnBusy(outer.activeThreadId)) {
        antMessage.warning(outer.t("chat.sharedTurnBusy"));
        return "empty";
      }
      return enqueueQueued(input);
    },
    [outer.activeThreadId, enqueueQueued, sharedTurnBusy, outer.t],
  );

  const handleSteerQueued = useCallback(
    (id: string) => {
      const key = outer.activeThreadId || "";
      const item = queuedItems.find((q) => q.id === id);
      if (!item || !key) return;
      if (sharedTurnBusy(key)) {
        antMessage.warning(outer.t("chat.sharedTurnBusy"));
        return;
      }
      const turnId = outer.activeTurnId || chatStore.getActiveTurnId(key) || "";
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
      outer.activeThreadId,
      outer.activeTurnId,
      queuedItems,
      removeQueued,
      sharedTurnBusy,
      outer.t,
      wrappedHandleSend,
    ],
  );

  const handleWithdrawSteer = useCallback(
    (messageId: string) => {
      const key = outer.activeThreadId || "";
      if (!key) return;
      const result = chatStore.withdrawCommittedSteer(key, messageId);
      if (result === "pending_ack") {
        antMessage.info(outer.t("chat.steer.withdrawPending"));
      }
    },
    [outer.activeThreadId, outer.t],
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
    handleBatchDeleteSessions,
  } = useChatSessionActions({
    resolvedAgentId: outer.resolvedAgentId,
    activeThreadId: outer.activeThreadId,
    sessions: outer.sessions,
    isMobile: outer.isMobile,
    setActiveAgent: outer.setActiveAgent,
    setSidebarOpen: outer.setSidebarOpen,
    setSelectedModel,
    setHasBrowserTool: outer.setHasBrowserTool,
    deleteSession: outer.deleteSession,
    clearMessages: outer.clearMessages,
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
    handleBatchDeleteSessions,
    handleDeleteSession,
    handleHitlPolicyChange,
    handleKnowledgeBaseIdsChange,
    handleNewChatWithAgent,
    handleReasoningChange,
    handleSelectSession,
    handleSessionModeChange,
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
    selectedConnectors,
    selectedKnowledgeBaseIds,
    selectedModel,
    sessionMode,
    sessionModes,
    sessionUsageLabel,
    setSelectedModel,
    startNewChat,
    teamExpertOptions,
    wrappedHandleSend,
  };
}
