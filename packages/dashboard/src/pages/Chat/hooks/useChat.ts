import {
  useState,
  useCallback,
  useRef,
  useEffect,
  useLayoutEffect,
} from "react";
import { clamp } from "es-toolkit";
import { useStore } from "zustand";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import type { HitlSessionPolicy } from "@/api/types/hitl";
import * as chatStore from "./chatStore";
import type { TurnSurface } from "./chatStoreSend";
import { EMPTY_SNAPSHOT, chatSnapshotsStore } from "./chatStoreState";
import { shouldBlockHistoryRefresh } from "./wsResumeGate";
import { generateId } from "@/utils/messageParser";
import {
  mergeHistoryWithLocalTail,
  preserveLocalComposerContext,
  retainedHistoryPrefix,
} from "../utils/mergeHistoryTail";
import { readInflightTail } from "../utils/inflightTranscriptCache";
import {
  useChatAnchorWindow,
  type FailedHistoryOp,
} from "./useChatAnchorWindow";
import {
  type ChatAttachment,
  type ChatMessage,
  type UserComposerContext,
} from "./sseHelpers";
import {
  dropInflightCacheIfCaughtUp,
  loadThreadHistory,
  messagesWithInflightCache,
} from "./chatHistoryConvert";
import { HistoryLoad } from "./historyDiagnostics";
export {
  stripInlineImageMarkdown,
  extractAttachments,
} from "./chatHistoryNormalize";
export { convertHistoryMessages } from "./chatHistoryConvert";

export type {
  ToolCallData,
  HitlActionRequest,
  HitlRequestData,
  ChatAttachment,
  UserComposerContext,
  ChatMessage,
  DecisionNotice,
} from "./sseHelpers";

export type { ContentBlockItem } from "@/utils/messageParser";

export { extractContentBlocks, extractText } from "@/utils/messageParser";

/** What a turn carries besides its text. Omitted fields use the defaults. */
export interface SendMessageOptions {
  attachments?: ChatAttachment[];
  /** Thread to send to when it is not the one the hook is bound to. */
  threadId?: string;
  modelRef?: string | null;
  mcpServers?: string[] | null;
  knowledgeBaseIds?: string[] | null;
  targetAgentIds?: string[] | null;
  composerContext?: UserComposerContext;
  reasoningMode?: "auto" | "enabled" | "disabled";
  reasoningEffort?: string | null;
  conversationMode?: "ask" | "plan" | "craft" | null;
  hitlPolicy?: HitlSessionPolicy | null;
  sessionMode?: string | null;
  surface?: TurnSurface;
  workspaceId?: string | null;
}

// ── The hook ──────────────────────────────────────────────────────────────

/**
 * useChat delegates WebSocket streaming and message storage to the module-level
 * chatStore. This means messages and in-flight streams survive component
 * unmount/remount cycles (e.g. navigating away and back).
 */
export function useChat(
  sessionId: string | null,
  agentId: string | null = null,
  isTeamRoom = false,
) {
  const stableSessionId = sessionId || "__empty__";
  const currentUser = useCurrentUser();
  useEffect(() => {
    chatStore.setSessionTeamRoom(stableSessionId, isTeamRoom);
  }, [stableSessionId, isTeamRoom]);
  const [historyError, setHistoryError] = useState(false);
  const failedHistoryOperation = useRef<FailedHistoryOp>("initial");
  useEffect(() => {
    setHistoryError(false);
  }, [stableSessionId]);

  // Resume reconnect only for the thread the user is looking at.
  useEffect(() => {
    chatStore.setFocusedChatSession(stableSessionId);
    return () => {
      // Clear only if we still own focus (avoids racing a remount that already
      // focused another thread).
      if (chatStore.getFocusedChatSession() === stableSessionId) {
        chatStore.setFocusedChatSession(null);
      }
    };
  }, [stableSessionId]);

  const {
    messages,
    isStreaming,
    thinkingStartedAt,
    runUsage,
    contextUsage,
    historyHasMore,
    historyLoadingMore,
    historyHydrated,
    pendingPlanPath,
    liveSpeakers,
    lastTurn,
    activeTurnId,
  } = useStore(
    chatSnapshotsStore,
    (s) => s.snapshots[stableSessionId] ?? EMPTY_SNAPSHOT,
  );

  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyRefreshing, setHistoryRefreshing] = useState(false);
  const [queuedRefresh, setQueuedRefresh] = useState<string | null>(null);
  const loadGenRef = useRef(0);
  const loadMoreInFlightRef = useRef<number | null>(null);
  const refreshInFlightRef = useRef<number | null>(null);
  useEffect(() => {
    const generation = loadGenRef;
    ++generation.current;
    loadMoreInFlightRef.current = null;
    refreshInFlightRef.current = null;
    setHistoryLoading(false);
    setHistoryRefreshing(false);
    setQueuedRefresh(null);
    return () => {
      ++generation.current;
      loadMoreInFlightRef.current = null;
      refreshInFlightRef.current = null;
    };
  }, [stableSessionId, agentId]);

  const resetAnchorWindowRef = useRef<() => void>(() => {});

  const attachAfterHistory = useCallback(
    (key: string, targetThreadId: string) => {
      if (!agentId || !targetThreadId) return;
      // No post-stream refreshHistory here: full replace can wipe prepended
      // older pages and fight “load earlier / jump to bottom” UX. Seal via
      // stream chunks / done; user overscroll refresh remains available.
      void chatStore.attachThread(key, agentId, targetThreadId);
    },
    [agentId],
  );

  const sendMessage = useCallback(
    (
      text: string,
      agentId: string,
      {
        attachments,
        threadId: storeKey,
        modelRef,
        mcpServers,
        knowledgeBaseIds,
        targetAgentIds,
        composerContext,
        reasoningMode,
        reasoningEffort,
        conversationMode,
        hitlPolicy,
        sessionMode,
        surface,
        workspaceId,
      }: SendMessageOptions = {},
    ) => {
      const key = storeKey || stableSessionId;
      if (key === stableSessionId) resetAnchorWindowRef.current();

      const userMsg: ChatMessage = {
        id: generateId(),
        role: "user",
        content: text,
        attachments:
          attachments && attachments.length > 0 ? attachments : undefined,
        composerContext,
        author:
          currentUser && currentUser.id > 0
            ? {
                userId: currentUser.id,
                displayName: currentUser.display_name ?? "",
                username: currentUser.username ?? "",
                avatarUrl: currentUser.avatar_url,
                avatarIcon: currentUser.avatar_icon,
              }
            : undefined,
        status: "done",
        timestamp: Date.now(),
      };
      chatStore.appendUserMessage(key, userMsg);

      const threadIdForApi =
        storeKey ||
        (stableSessionId !== "__empty__" ? stableSessionId : undefined);
      chatStore.sendTurn(
        key,
        text,
        agentId,
        "",
        attachments,
        undefined,
        modelRef,
        threadIdForApi,
        mcpServers,
        knowledgeBaseIds,
        targetAgentIds,
        reasoningMode,
        reasoningEffort,
        conversationMode,
        hitlPolicy,
        userMsg.id,
        sessionMode,
        surface,
        workspaceId,
      );
    },
    [currentUser, stableSessionId],
  );

  const cancelStream = useCallback(() => {
    chatStore.cancelStream(stableSessionId, {
      agentId,
      threadId: stableSessionId,
    });
  }, [stableSessionId, agentId]);

  const loadHistory = useCallback(
    async (targetThreadId: string) => {
      const key = targetThreadId || "__empty__";
      const snap = chatStore.getSnapshot(key);

      if (!targetThreadId || !agentId) {
        chatStore.clearMessages(key);
        return;
      }

      // Already have local history: only re-probe when we still expect a stream.
      // A server push (cron, IM) marks history stale and forces a refetch.
      // An empty cached page is never trusted: a background turn (cron, IM,
      // another tab) may have written the first messages since we hydrated,
      // and nothing would refetch them before a page reload.
      const liveTurn =
        snap.isStreaming || (isTeamRoom && chatStore.hasLiveSocket(key));
      const cachedTail = readInflightTail(key);
      if (
        (snap.messages.length > 0 || liveTurn) &&
        !chatStore.isHistoryStale(key)
      ) {
        if (cachedTail && snap.messages.length > 0 && snap.isStreaming) {
          chatStore.restoreInflightTail(key, cachedTail);
        }
        // Always listen after hydrate so late team / inbox replies land here.
        // An empty live view still fetches history so the cached tail can be
        // spliced onto the persisted prefix instead of replacing it.
        attachAfterHistory(key, targetThreadId);
        if (snap.messages.length > 0) return;
      }

      // Never cancelStream here — load/hydrate must not stop a live server turn.
      // (Weak resume: only the Stop control / cancelStream may send `cancel`.)

      const epoch = chatStore.beginHistoryRead(key);
      const gen = ++loadGenRef.current;
      const load = new HistoryLoad("initial", targetThreadId);
      setHistoryLoading(true);

      try {
        let loaded = await loadThreadHistory(agentId, load);
        // Bounded: a stalled projection worker must not keep this loop polling
        // forever. 20 attempts ≈ 30s worst case, then we surface the state.
        let projectionAttempts = 0;
        while (
          loaded.projectionLoading &&
          loadGenRef.current === gen &&
          chatStore.isHistoryReadCurrent(key, epoch) &&
          projectionAttempts < 20
        ) {
          projectionAttempts += 1;
          await new Promise((resolve) =>
            window.setTimeout(resolve, clamp(loaded.retryAfterMs, 500, 5000)),
          );
          if (
            loadGenRef.current !== gen ||
            !chatStore.isHistoryReadCurrent(key, epoch)
          )
            return;
          loaded = await loadThreadHistory(agentId, load);
        }
        if (
          loadGenRef.current !== gen ||
          !chatStore.isHistoryReadCurrent(key, epoch)
        )
          return;
        load.stage = "apply";
        loaded.applySessionMeta?.();
        // Re-read after the await. A send during this fetch appends a local
        // turn the server page does not have yet; replacing the list drops
        // that bubble while the websocket turn keeps running. A browser cache
        // covers the same gap when this tab discarded the in-memory tail.
        const current = chatStore.getSnapshot(key);
        chatStore.hydrateTurn(key, loaded.lastTurn, loaded.turnActive);
        const local = messagesWithInflightCache(
          key,
          current.messages,
          loaded.messages,
          loaded.turnActive,
          loaded.lastTurn,
        );
        const keptOlder =
          retainedHistoryPrefix(loaded.messages, current.messages).length > 0;
        chatStore.setHistoryPage(
          key,
          preserveLocalComposerContext(
            mergeHistoryWithLocalTail(
              loaded.messages,
              local,
              current.isStreaming,
            ),
            local,
          ),
          {
            hasMore: keptOlder ? current.historyHasMore : loaded.hasMore,
            nextOffset: keptOlder
              ? current.historyNextOffset
              : loaded.nextOffset,
            nextCursor: keptOlder
              ? current.historyNextCursor
              : loaded.nextCursor,
          },
        );
        dropInflightCacheIfCaughtUp(key, loaded.messages);
        setHistoryError(false);
        attachAfterHistory(key, targetThreadId);
        // Projection never became ready within the bounded window: keep whatever
        // page arrived (it may be empty) but show it as an error so the user gets
        // a visible "retry" affordance instead of an endless blank panel.
        if (
          loaded.projectionLoading &&
          loadGenRef.current === gen &&
          chatStore.isHistoryReadCurrent(key, epoch)
        ) {
          failedHistoryOperation.current = "initial";
          setHistoryError(true);
          load.stage = "projection_timeout";
          load.warn();
        }
      } catch (err) {
        if (
          loadGenRef.current === gen &&
          chatStore.isHistoryReadCurrent(key, epoch)
        ) {
          failedHistoryOperation.current = "initial";
          setHistoryError(true);
          load.warn(err);
        }
      } finally {
        if (loadGenRef.current === gen) {
          setHistoryLoading(false);
        }
      }
    },
    [agentId, attachAfterHistory, isTeamRoom],
  );

  const loadMoreHistory = useCallback(
    async (limit?: number) => {
      const key = stableSessionId;
      const snap = chatStore.getSnapshot(key);
      if (
        loadMoreInFlightRef.current !== null ||
        snap.historyLoadingMore ||
        !snap.historyHasMore ||
        !agentId ||
        stableSessionId === "__empty__"
      ) {
        return false;
      }

      chatStore.setHistoryLoadingMore(key, true);
      const offset = snap.historyNextOffset;
      const gen = loadGenRef.current;
      const epoch = chatStore.beginHistoryRead(key);
      const load = new HistoryLoad("older", stableSessionId, offset);
      loadMoreInFlightRef.current = gen;

      try {
        const {
          messages: older,
          hasMore,
          nextOffset,
          nextCursor,
        } = await loadThreadHistory(
          agentId,
          load,
          snap.historyNextCursor,
          limit,
        );
        if (
          loadGenRef.current !== gen ||
          !chatStore.isHistoryReadCurrent(key, epoch)
        )
          return false;
        load.stage = "apply";
        chatStore.prependHistoryMessages(key, older, {
          hasMore,
          nextOffset,
          nextCursor,
        });
        if (loadGenRef.current === gen) setHistoryError(false);
        return true;
      } catch (err) {
        if (
          loadGenRef.current === gen &&
          chatStore.isHistoryReadCurrent(key, epoch)
        ) {
          failedHistoryOperation.current = "older";
          setHistoryError(true);
          load.warn(err);
        }
        return false;
      } finally {
        if (loadMoreInFlightRef.current === gen) {
          loadMoreInFlightRef.current = null;
          if (chatStore.isHistoryReadCurrent(key, epoch))
            chatStore.setHistoryLoadingMore(key, false);
        }
      }
    },
    [agentId, stableSessionId],
  );

  /**
   * Force-reload the latest history page from the API.
   *
   * Used when the user overscrolls at the bottom to recover from a dropped WS
   * stream that left the last assistant turn incomplete in memory.
   */
  const refreshHistory = useCallback(
    async (targetSessionId?: string, options?: { afterCurrent?: boolean }) => {
      const key = targetSessionId || stableSessionId;
      // A write can finish while a read that predates it is still in flight.
      // Coalesce these requests without queueing ordinary overscroll refreshes.
      if (options?.afterCurrent) {
        setQueuedRefresh(key);
        return;
      }
      const snap = chatStore.getSnapshot(key);
      if (
        refreshInFlightRef.current !== null ||
        historyRefreshing ||
        historyLoading ||
        shouldBlockHistoryRefresh({
          isStreaming: snap.isStreaming,
          hasLiveSocket: chatStore.hasLiveSocket(key),
          liveSpeakerCount: snap.liveSpeakers.length,
          hasStreamingMessage: snap.messages.some(
            (message) => message.status === "streaming",
          ),
        }) ||
        !agentId ||
        key === "__empty__"
      ) {
        return;
      }

      // Separate from loadGenRef: loadHistory may bump loadGen while we fetch.
      // Always clear the refreshing flag in finally so the footer cannot stick.
      const gen = ++loadGenRef.current;
      const epoch = chatStore.beginHistoryRead(key);
      const load = new HistoryLoad("latest", key);
      refreshInFlightRef.current = gen;
      setHistoryRefreshing(true);

      try {
        const {
          lastTurn,
          messages: latest,
          hasMore,
          nextOffset,
          nextCursor,
          turnActive,
          applySessionMeta,
        } = await loadThreadHistory(agentId, load);
        // Stale after a concurrent loadHistory / newer refresh — drop apply only.
        if (
          loadGenRef.current !== gen ||
          !chatStore.isHistoryReadCurrent(key, epoch)
        )
          return;

        load.stage = "apply";
        applySessionMeta?.();
        chatStore.hydrateTurn(key, lastTurn, turnActive);
        // Keep older pages and any local turn sent while this refresh was
        // in flight. `snap` is from before the await and must not be the
        // message source — a send during the fetch lives only on the store.
        const current = chatStore.getSnapshot(key);
        const local = messagesWithInflightCache(
          key,
          current.messages,
          latest,
          turnActive,
          lastTurn,
        );
        const keptOlder =
          retainedHistoryPrefix(latest, current.messages).length > 0;
        chatStore.setHistoryPage(
          key,
          preserveLocalComposerContext(
            mergeHistoryWithLocalTail(latest, local, current.isStreaming),
            local,
          ),
          {
            hasMore: keptOlder ? current.historyHasMore : hasMore,
            nextOffset: keptOlder ? current.historyNextOffset : nextOffset,
            nextCursor: keptOlder ? current.historyNextCursor : nextCursor,
          },
        );
        dropInflightCacheIfCaughtUp(key, latest);
        setHistoryError(false);
      } catch (err) {
        if (
          loadGenRef.current === gen &&
          chatStore.isHistoryReadCurrent(key, epoch)
        ) {
          failedHistoryOperation.current = "latest";
          setHistoryError(true);
          load.warn(err);
        }
      } finally {
        if (refreshInFlightRef.current === gen) {
          refreshInFlightRef.current = null;
          setHistoryRefreshing(false);
        }
      }
    },
    [agentId, stableSessionId, historyRefreshing, historyLoading],
  );

  useEffect(() => {
    if (
      !queuedRefresh ||
      queuedRefresh !== stableSessionId ||
      historyRefreshing ||
      historyLoading ||
      isStreaming ||
      liveSpeakers.length
    )
      return;
    setQueuedRefresh(null);
    void refreshHistory(queuedRefresh);
  }, [
    queuedRefresh,
    stableSessionId,
    historyRefreshing,
    historyLoading,
    isStreaming,
    liveSpeakers.length,
    refreshHistory,
  ]);

  const onFailedHistoryOp = useCallback((op: FailedHistoryOp) => {
    failedHistoryOperation.current = op;
  }, []);

  const {
    anchorWindow,
    anchorNotice,
    anchorLoading,
    resetAnchorWindow,
    openAnchorWindow,
    loadOlderAround,
    loadNewerAround,
    exitAnchorWindow,
  } = useChatAnchorWindow({
    stableSessionId,
    agentId,
    loadHistory,
    setHistoryError,
    onFailedOperation: onFailedHistoryOp,
  });
  useLayoutEffect(() => {
    resetAnchorWindowRef.current = resetAnchorWindow;
  }, [resetAnchorWindow]);

  const retryHistory = useCallback(async () => {
    if (failedHistoryOperation.current === "around_older") {
      await loadOlderAround();
    } else if (failedHistoryOperation.current === "around_newer") {
      await loadNewerAround();
    } else if (failedHistoryOperation.current === "older") {
      await loadMoreHistory();
    } else if (failedHistoryOperation.current === "latest") {
      await refreshHistory();
    } else {
      await loadHistory(stableSessionId);
    }
  }, [
    loadOlderAround,
    loadNewerAround,
    loadMoreHistory,
    refreshHistory,
    loadHistory,
    stableSessionId,
  ]);

  /**
   * Edit a historical user message: truncate everything from that message
   * onwards, replace its content, then re-send to the backend.
   * Mirrors the behaviour of Claude / ChatGPT "edit message".
   */
  const editAndResend = useCallback(
    (
      messageId: string,
      newText: string,
      _sessionKey: string,
      agentId: string,
    ) => {
      const clientId = chatStore.truncateAndReplaceUserMessage(
        stableSessionId,
        messageId,
        newText,
      );
      if (!clientId) return;

      // Re-send without appending a new user message — it is already in the store
      chatStore.sendTurn(
        stableSessionId,
        newText,
        agentId,
        "",
        undefined,
        undefined,
        undefined,
        stableSessionId !== "__empty__" ? stableSessionId : undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        clientId,
      );
    },
    [stableSessionId],
  );

  const clearMessages = useCallback(() => {
    chatStore.clearMessages(stableSessionId);
  }, [stableSessionId]);

  const resumeHitl = useCallback(
    (
      decisions: Array<{ type: string; message?: string }>,
      storeKey?: string,
      dismissed?: boolean,
      hitlPolicy?: HitlSessionPolicy,
      pendingId?: string,
    ) => {
      if (!agentId) return;
      const key = storeKey || stableSessionId;
      const threadId =
        storeKey || (stableSessionId !== "__empty__" ? stableSessionId : "");
      if (!threadId || threadId === "__empty__") return;
      void chatStore.resumeHitl(
        key,
        agentId,
        threadId,
        decisions,
        () => {
          void refreshHistory(threadId);
        },
        dismissed,
        hitlPolicy,
        pendingId,
      );
    },
    [agentId, stableSessionId, refreshHistory],
  );

  return {
    messages: anchorWindow ? anchorWindow.messages : messages,
    isStreaming,
    thinkingStartedAt,
    runUsage,
    contextUsage,
    historyLoading: anchorLoading || historyLoading,
    historyError,
    historyHasMore: anchorWindow ? anchorWindow.hasOlder : historyHasMore,
    historyHasNewer: anchorWindow ? anchorWindow.hasNewer : false,
    historyLoadingMore: anchorWindow ? anchorLoading : historyLoadingMore,
    historyRefreshing,
    historyHydrated: anchorWindow ? true : historyHydrated,
    pendingPlanPath,
    liveSpeakers,
    activeTurnId,
    lastTurn,
    sendMessage,
    editAndResend,
    cancelStream,
    loadHistory,
    loadMoreHistory: anchorWindow ? loadOlderAround : loadMoreHistory,
    loadNewerHistory: anchorWindow ? loadNewerAround : undefined,
    refreshHistory,
    retryHistory,
    clearMessages,
    resumeHitl,
    openAnchorWindow,
    exitAnchorWindow,
    resetAnchorWindow,
    anchorWindowActive: anchorWindow !== null,
    anchorLoading,
    targetAnchorKey: anchorWindow?.targetAnchorKey ?? null,
    anchorStale: anchorWindow?.anchorStale ?? false,
    anchorNotice,
  };
}
