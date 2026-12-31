import { useCallback, useEffect } from "react";
import { useShallow } from "zustand/react/shallow";
import { useTranslation } from "react-i18next";
import { deleteConversation } from "../utils/deleteConversation";
import { octopThreadsApi } from "@/api/modules/octopThreads";
import * as chatStore from "./chatStore";
import { onSessionEvent } from "./chatStore";
import { formatThreadTitle } from "../utils/threadTitle";
import {
  pickPreferredSession,
  sortSessions,
  toSession,
  type Session,
  type ThreadProbeResult,
} from "./sessionModel";
import {
  SESSION_PAGE_SIZE,
  applySessionPage,
  clearPendingThread,
  fetchAndSyncSessionArtifacts,
  fetchSessionsPage,
  getLoadedLimit,
  isPendingThread,
  isTempSessionId,
  markPendingThread,
  patchStoredSession,
  readStoreAgentId,
  readStoreHasMore,
  readStoreLoadingMore,
  readStoreSessions,
  resetSessionPagination,
  resetSessionStoreForTests,
  setModuleLoading,
  setModuleLoadingMore,
  setModuleSessions,
  syncSessionArtifacts,
  syncSessionComposerSettings,
  syncSessionConversationMode,
  syncSessionHitlPolicy,
  syncSessionMode,
  syncSessionModel,
  syncStoreToAgent,
  useSessionStore,
  visibleSessionsForAgent,
  type SessionComposerSettings,
} from "./sessionStore";

export { pickPreferredSession, sortSessions, toSession };
export type { Session, ThreadProbeResult };
export {
  SESSION_PAGE_SIZE,
  clearPendingThread,
  fetchAndSyncSessionArtifacts,
  isPendingThread,
  isTempSessionId,
  markPendingThread,
  patchStoredSession,
  resetSessionStoreForTests,
  syncSessionArtifacts,
  syncSessionComposerSettings,
  syncSessionConversationMode,
  syncSessionHitlPolicy,
  syncSessionMode,
  syncSessionModel,
};
export type { SessionComposerSettings };

const EMPTY_SESSIONS: Session[] = [];

export function useSessions(agentId: string | null) {
  const { t } = useTranslation();
  const {
    storeAgentId,
    sessions: rawSessions,
    loading: rawLoading,
    hasMore: rawHasMore,
    loadingMore: rawLoadingMore,
  } = useSessionStore(
    useShallow((s) => ({
      storeAgentId: s.storeAgentId,
      sessions: s.sessions,
      loading: s.loading,
      hasMore: s.hasMore,
      loadingMore: s.loadingMore,
    })),
  );
  // Avoid writing to Zustand during render; mask stale agent rows synchronously
  // until the effect below resets the store to the new agent.
  const agentMismatch = storeAgentId !== agentId;
  const sessions = agentMismatch ? EMPTY_SESSIONS : rawSessions;
  const loading = agentMismatch ? agentId != null : rawLoading;
  const hasMore = agentMismatch ? false : rawHasMore;
  const loadingMore = agentMismatch ? false : rawLoadingMore;

  const fetchSessions = useCallback(
    async (activeThreadId?: string) => {
      if (!agentId) {
        setModuleSessions([]);
        setModuleLoading(false);
        return [];
      }
      try {
        const limit = getLoadedLimit(agentId);
        const { sessions: valid, hasMore: more } = await fetchSessionsPage(
          agentId,
          limit,
        );
        if (readStoreAgentId() !== agentId) return readStoreSessions();
        applySessionPage(valid, more, limit, agentId, activeThreadId);
        return visibleSessionsForAgent(valid, agentId, activeThreadId);
      } catch {
        return readStoreSessions();
      } finally {
        if (readStoreAgentId() === agentId) {
          setModuleLoading(false);
        }
      }
    },
    [agentId],
  );

  const loadMoreSessions = useCallback(
    async (activeThreadId?: string) => {
      if (!agentId || readStoreLoadingMore() || !readStoreHasMore()) return;
      setModuleLoadingMore(true);
      try {
        const nextLimit = getLoadedLimit(agentId) + SESSION_PAGE_SIZE;
        const { sessions: valid, hasMore: more } = await fetchSessionsPage(
          agentId,
          nextLimit,
        );
        if (readStoreAgentId() !== agentId) return;
        applySessionPage(valid, more, nextLimit, agentId, activeThreadId);
      } catch {
        /* ignore */
      } finally {
        setModuleLoadingMore(false);
      }
    },
    [agentId],
  );

  const fetchAllSessions = useCallback(
    async (activeThreadId?: string) => {
      if (!agentId) return;
      try {
        const { sessions: valid, hasMore: more } = await fetchSessionsPage(
          agentId,
          50,
        );
        if (readStoreAgentId() !== agentId) return;
        applySessionPage(valid, more, valid.length, agentId, activeThreadId);
      } catch {
        /* ignore */
      }
    },
    [agentId],
  );

  const ensureThreadInList = useCallback(
    async (threadId: string): Promise<ThreadProbeResult> => {
      if (!agentId || !threadId) return "missing";
      if (readStoreSessions().some((s) => s.id === threadId)) return "found";
      try {
        const limit = getLoadedLimit(agentId);
        const probeLimit = Math.max(limit + 1, 50);
        const { sessions: valid, hasMore: more } = await fetchSessionsPage(
          agentId,
          probeLimit,
        );
        // Agent switched while the probe was in flight — do not rewrite URL.
        if (readStoreAgentId() !== agentId) return "unknown";
        const found = valid.some((s) => s.id === threadId);
        if (!found) return more ? "unknown" : "missing";
        applySessionPage(
          valid,
          more || valid.length > limit,
          limit,
          agentId,
          threadId,
        );
        return "found";
      } catch {
        // Network/API failure — keep the URL until a later successful probe.
        return "unknown";
      }
    },
    [agentId],
  );

  // Reset store and fetch whenever the active agent changes.
  useEffect(() => {
    syncStoreToAgent(agentId);
    if (!agentId) return;
    resetSessionPagination(agentId);
    setModuleLoading(true);
    void (async () => {
      const requestedAgent = agentId;
      try {
        const { sessions: valid, hasMore: more } = await fetchSessionsPage(
          requestedAgent,
          SESSION_PAGE_SIZE,
        );
        if (readStoreAgentId() !== requestedAgent) return;
        applySessionPage(valid, more, SESSION_PAGE_SIZE, requestedAgent);
      } catch {
        /* ignore */
      } finally {
        if (readStoreAgentId() === requestedAgent) {
          setModuleLoading(false);
        }
      }
    })();
  }, [agentId]);

  useEffect(() => {
    return onSessionEvent((event) => {
      if (event.kind === "sessionRenamed") {
        const title = formatThreadTitle(event.title);
        if (!title) return;
        if (event.agentId && event.agentId !== readStoreAgentId()) return;
        setModuleSessions((prev) => {
          const hasId = prev.some((session) => session.id === event.sessionId);
          return prev.map((session) => {
            const matches =
              session.id === event.sessionId ||
              (Boolean(event.agentId) &&
                event.agentId === readStoreAgentId() &&
                !hasId &&
                session.id === "__pending__");
            if (!matches) return session;
            if (
              event.provisional &&
              session.name &&
              session.name !== "New Chat"
            ) {
              return session;
            }
            return { ...session, name: title };
          });
        });
        return;
      }
      if (event.kind === "turnSettled") {
        setModuleSessions((prev) => {
          let changed = false;
          const next = prev.map((session) => {
            if (session.id !== event.sessionId || !session.turnActive) {
              return session;
            }
            changed = true;
            return { ...session, turnActive: false };
          });
          return changed ? next : prev;
        });
        return;
      }
      if (event.kind !== "sessionDeleted") return;
      const { sessionId } = event;
      setModuleSessions((prev) => prev.filter((s) => s.id !== sessionId));
    });
  }, []);

  const createSession = useCallback(
    (options?: {
      workspaceId?: string | null;
    }): {
      session: Session;
      resolvedId: Promise<string>;
    } => {
      const targetWorkspaceId = options?.workspaceId?.trim() || null;
      if (!agentId) {
        const empty: Session = {
          id: "",
          name: "New Chat",
          threadId: "",
          updatedAt: null,
          channelType: "dashboard",
        };
        return { session: empty, resolvedId: Promise.resolve("") };
      }
      const placeholder: Session = {
        id: "__pending__",
        name: "New Chat",
        threadId: "",
        updatedAt: new Date().toISOString(),
        channelType: "dashboard",
        ...(targetWorkspaceId ? { workspaceId: targetWorkspaceId } : {}),
      };
      setModuleSessions((prev) => sortSessions([placeholder, ...prev]));
      const resolvedId = octopThreadsApi
        .create(
          agentId,
          targetWorkspaceId ? { workspaceId: targetWorkspaceId } : undefined,
        )
        .then((created) => {
          markPendingThread(created.thread_id);
          const now = Math.floor(Date.now() / 1000);
          const session = toSession({
            thread_id: created.thread_id,
            title: null,
            // last_active stays 0 server-side until first turn; use created_at for sort.
            last_active: 0,
            created_at: now,
            channel_type: "dashboard",
            agent_id: agentId,
            workspace_id: created.workspace_id ?? targetWorkspaceId,
            cwd: created.cwd ?? null,
          });
          setModuleSessions((prev) => {
            const pending = prev.find((s) => s.id === "__pending__");
            const merged: Session = pending
              ? {
                  ...session,
                  modelRef: pending.modelRef ?? session.modelRef,
                  reasoningMode: pending.reasoningMode ?? session.reasoningMode,
                  reasoningEffort:
                    pending.reasoningEffort ?? session.reasoningEffort,
                  conversationMode:
                    pending.conversationMode ?? session.conversationMode,
                  hitlPolicy: pending.hitlPolicy ?? session.hitlPolicy,
                  sessionMode: pending.sessionMode ?? session.sessionMode,
                  workspaceId: session.workspaceId ?? pending.workspaceId,
                }
              : session;
            return sortSessions([
              merged,
              ...prev.filter((s) => s.id !== "__pending__"),
            ]);
          });
          return created.thread_id;
        })
        .catch(() => {
          setModuleSessions((prev) =>
            prev.filter((s) => s.id !== "__pending__"),
          );
          return "";
        });
      return { session: placeholder, resolvedId };
    },
    [agentId],
  );

  const deleteSession = useCallback(
    async (id: string, compact: boolean) => {
      if (!agentId || !id) return false;
      const deleted = await deleteConversation(agentId, id, compact, t);
      if (deleted !== true) return deleted;
      setModuleSessions((prev) => prev.filter((s) => s.id !== id));
      chatStore.removeSession(id);
      chatStore.emitSessionEvent({ kind: "sessionDeleted", sessionId: id });
      return true;
    },
    [agentId, t],
  );

  const pinSession = useCallback(
    (id: string, pinned: boolean) => {
      setModuleSessions((prev) =>
        sortSessions(prev.map((s) => (s.id === id ? { ...s, pinned } : s))),
      );
      if (agentId) {
        void octopThreadsApi.patch(agentId, id, { pinned }).catch(() => {});
      }
    },
    [agentId],
  );

  const renameSession = useCallback(
    (id: string, name: string) => {
      const next = formatThreadTitle(name) || name.trim();
      if (!next) return;
      setModuleSessions((prev) =>
        prev.map((s) => (s.id === id ? { ...s, name: next } : s)),
      );
      if (agentId) {
        void octopThreadsApi.rename(agentId, id, next).catch(() => {});
      }
    },
    [agentId],
  );

  const syncSession = useCallback(
    async (localId: string): Promise<string | null> => {
      void localId;
      return null;
    },
    [],
  );

  return {
    sessions,
    loading,
    hasMore,
    loadingMore,
    createSession,
    deleteSession,
    renameSession,
    pinSession,
    fetchSessions,
    loadMoreSessions,
    fetchAllSessions,
    ensureThreadInList,
    syncSession,
  };
}
