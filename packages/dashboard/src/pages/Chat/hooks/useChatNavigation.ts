import { useEventListener, useInterval } from "ahooks";
import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { octopThreadsApi } from "@/api/modules/octopThreads";
import { octopAgentsApi } from "@/api/modules/octopAgents";
import {
  CLASSIC_CHAT_BASE_PATH,
  SESSION_BASE_PATH,
  expertChatPath,
  projectPath,
  sessionPath,
} from "@/layouts/chatHistoryRail";
import {
  isProjectRuntimeId,
  isUngroupedRuntimeId,
} from "@/api/modules/workspaces";

function emptyChatPathForAgent(
  agentId: string | null | undefined,
  basePath: string,
): string {
  if (!agentId) return basePath;
  if (basePath === CLASSIC_CHAT_BASE_PATH) {
    return `${CLASSIC_CHAT_BASE_PATH}/${agentId}`;
  }
  if (isUngroupedRuntimeId(agentId)) return SESSION_BASE_PATH;
  if (isProjectRuntimeId(agentId)) return projectPath(agentId);
  return expertChatPath(agentId);
}

function sessionPathForAgent(
  agentId: string,
  tid: string,
  basePath: string,
): string {
  return basePath === CLASSIC_CHAT_BASE_PATH
    ? `${CLASSIC_CHAT_BASE_PATH}/${agentId}/${tid}`
    : sessionPath(tid);
}
import * as chatStore from "./chatStore";
import {
  pickPreferredSession,
  isPendingThread,
  clearPendingThread,
  type Session,
  type ThreadProbeResult,
} from "./useSessions";
import { EMPTY_CHAT_SESSION_KEY } from "../constants";

interface UseChatNavigationParams {
  chatBasePath?: string;
  routeAgentId: string | undefined;
  threadId: string | undefined;
  resolvedAgentId: string | null | undefined;
  agentsLoading?: boolean;
  activeThreadId: string | null;
  sessions: Session[];
  sessionsLoading: boolean;
  prefillInputRef: React.MutableRefObject<string>;
  loadHistory: (threadId: string) => Promise<void>;
  skipHistoryLoad?: boolean;
  clearMessages: () => void;
  ensureThreadInList: (threadId: string) => Promise<ThreadProbeResult>;
  fetchSessions: (activeId?: string) => Promise<Session[]>;
  refreshAgents: (opts?: {
    silent?: boolean;
    force?: boolean;
  }) => Promise<void>;
}

export function useChatNavigation({
  chatBasePath = CLASSIC_CHAT_BASE_PATH,
  routeAgentId,
  threadId,
  resolvedAgentId,
  agentsLoading,
  activeThreadId,
  sessions,
  sessionsLoading,
  prefillInputRef,
  loadHistory,
  skipHistoryLoad = false,
  clearMessages,
  ensureThreadInList,
  fetchSessions,
  refreshAgents,
}: UseChatNavigationParams) {
  const navigate = useNavigate();
  const location = useLocation();
  // One-shot blank-chat intent from minimal nav "+" on non-chat routes.
  const preferEmptyChatRef = useRef(false);

  useLayoutEffect(() => {
    if (!(location.state as { newChat?: boolean } | null)?.newChat) return;
    preferEmptyChatRef.current = true;
    navigate(`${location.pathname}${location.search}`, {
      replace: true,
      state: null,
    });
  }, [location.state, navigate, location.pathname, location.search]);

  useEffect(() => {
    if (!resolvedAgentId) return;
    if (activeThreadId) {
      if (isPendingThread(activeThreadId)) return;
      if (skipHistoryLoad) return;
      void loadHistory(activeThreadId);
    } else {
      const emptySnap = chatStore.getSnapshot(EMPTY_CHAT_SESSION_KEY);
      if (emptySnap.messages.length === 0 && !emptySnap.isStreaming) {
        clearMessages();
      }
    }
  }, [
    activeThreadId,
    resolvedAgentId,
    loadHistory,
    clearMessages,
    skipHistoryLoad,
  ]);

  const markedAgentReadRef = useRef<string | null>(null);
  const markAgentRead = useCallback(() => {
    if (!resolvedAgentId || isProjectRuntimeId(resolvedAgentId)) return;
    void octopAgentsApi
      .markRead(resolvedAgentId)
      .then(() => refreshAgents({ silent: true, force: true }))
      .catch(() => {});
  }, [resolvedAgentId, refreshAgents]);

  useEffect(() => {
    // A deep link can supply an id before AgentProvider finishes loading.
    // Don't invalidate that first snapshot for an unread badge update.
    if (!resolvedAgentId || agentsLoading) return;
    if (markedAgentReadRef.current === resolvedAgentId) return;
    markedAgentReadRef.current = resolvedAgentId;
    markAgentRead();
  }, [resolvedAgentId, agentsLoading, markAgentRead]);

  useInterval(() => {
    void refreshAgents({ silent: true });
  }, 10_000);

  useEventListener(
    "visibilitychange",
    () => {
      if (document.visibilityState === "visible") {
        void refreshAgents({ silent: true });
      }
    },
    { target: () => document },
  );

  useEffect(() => {
    return chatStore.onStreamEvent((event) => {
      if (
        event.kind === "streamEnd" &&
        !event.cancelled &&
        event.sessionId === (activeThreadId ?? "")
      ) {
        void fetchSessions(activeThreadId ?? undefined);
      }
    });
  }, [activeThreadId, fetchSessions]);

  // A proactive run (cron) created or wrote to a thread outside the chat socket:
  // refresh the list — and the open thread's history — without a page reload.
  useEffect(() => {
    return chatStore.onSessionEvent((event) => {
      if (event.kind !== "sessionsChanged") return;
      if (event.agentId && resolvedAgentId && event.agentId !== resolvedAgentId)
        return;
      void fetchSessions(activeThreadId ?? undefined);
      // A push (cron / proactive care) just bumped this agent's unread count
      // while the user is looking at it: clear it instead of leaving the badge
      // stuck until a switch away and back (#3342).
      if (document.visibilityState === "visible") markAgentRead();
      if (!activeThreadId || event.sessionId !== activeThreadId) return;
      if (skipHistoryLoad) return;
      chatStore.invalidateHistory(activeThreadId);
      void loadHistory(activeThreadId);
    });
  }, [
    activeThreadId,
    resolvedAgentId,
    fetchSessions,
    loadHistory,
    markAgentRead,
    skipHistoryLoad,
  ]);

  const initialNavDone = useRef<string | null>(null);
  const chatUrlStateRef = useRef<{ agentId?: string; threadId?: string }>({});

  useEffect(() => {
    const prev = chatUrlStateRef.current;
    if (
      routeAgentId &&
      prev.agentId &&
      prev.agentId !== routeAgentId &&
      threadId &&
      threadId === prev.threadId
    ) {
      initialNavDone.current = null;
      navigate(emptyChatPathForAgent(routeAgentId, chatBasePath), {
        replace: true,
      });
      clearMessages();
    }
    chatUrlStateRef.current = { agentId: routeAgentId, threadId };
  }, [chatBasePath, routeAgentId, threadId, navigate, clearMessages]);

  useEffect(() => {
    if (sessionsLoading || prefillInputRef.current) return;
    const agent = resolvedAgentId;
    if (!agent) return;
    if (threadId) {
      initialNavDone.current = agent;
      return;
    }
    if (initialNavDone.current === agent) return;
    initialNavDone.current = agent;
    if (preferEmptyChatRef.current) {
      preferEmptyChatRef.current = false;
      if (!routeAgentId && isProjectRuntimeId(agent)) {
        navigate(emptyChatPathForAgent(agent, chatBasePath), {
          replace: true,
        });
      }
      return;
    }
    if (sessions.length > 0) {
      const preferred = pickPreferredSession(sessions);
      if (preferred) {
        void octopThreadsApi.rebind(agent, preferred.id).catch(() => {});
        navigate(sessionPathForAgent(agent, preferred.id, chatBasePath), {
          replace: true,
        });
      }
    } else if (!routeAgentId) {
      navigate(emptyChatPathForAgent(agent, chatBasePath), { replace: true });
    }
  }, [
    chatBasePath,
    sessions,
    sessionsLoading,
    threadId,
    resolvedAgentId,
    routeAgentId,
    navigate,
    prefillInputRef,
  ]);

  const ensureThreadAttemptRef = useRef<string | null>(null);
  useEffect(() => {
    ensureThreadAttemptRef.current = null;
  }, [resolvedAgentId]);

  useEffect(() => {
    if (!resolvedAgentId || !threadId || sessionsLoading) return;
    if (isPendingThread(threadId)) {
      if (sessions.some((s) => s.id === threadId)) {
        clearPendingThread(threadId);
      }
      return;
    }
    if (sessions.some((s) => s.id === threadId)) {
      ensureThreadAttemptRef.current = null;
      return;
    }
    // Thread missing from the visible page (or list is empty after load).
    // Probe the API — only rewrite the URL when the probe confirms absence.
    // Do not treat a still-loading / failed list as "deleted".
    const attemptKey = `${resolvedAgentId}:${threadId}`;
    if (ensureThreadAttemptRef.current === attemptKey) {
      return;
    }
    ensureThreadAttemptRef.current = attemptKey;
    void ensureThreadInList(threadId).then((result) => {
      if (ensureThreadAttemptRef.current !== attemptKey) return;
      // Only rewrite when the probe confirms absence — keep URL on found/unknown.
      if (result !== "missing") return;
      const preferred = pickPreferredSession(sessions);
      if (preferred) {
        void octopThreadsApi
          .rebind(resolvedAgentId, preferred.id)
          .catch(() => {});
        navigate(
          sessionPathForAgent(resolvedAgentId, preferred.id, chatBasePath),
          {
            replace: true,
          },
        );
      } else {
        navigate(emptyChatPathForAgent(resolvedAgentId, chatBasePath), {
          replace: true,
        });
      }
    });
  }, [
    chatBasePath,
    resolvedAgentId,
    threadId,
    sessions,
    sessionsLoading,
    navigate,
    ensureThreadInList,
  ]);

  const resetNavForAgentSwitch = () => {
    initialNavDone.current = null;
    ensureThreadAttemptRef.current = null;
    preferEmptyChatRef.current = false;
  };

  const markInitialNavDone = (agentId: string) => {
    initialNavDone.current = agentId;
  };

  return { resetNavForAgentSwitch, markInitialNavDone };
}
