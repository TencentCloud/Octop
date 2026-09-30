import type { TurnOutcome } from "../../../api/modules/octopThreads";
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { deleteConversation } from "../utils/deleteConversation";
import {
  normalizeThreadArtifacts,
  octopThreadsApi,
  type ThreadArtifact,
} from "../../../api/modules/octopThreads";
import type { HitlSessionPolicy } from "../../../api/types/hitl";
import * as chatStore from "./chatStore";
import { onSessionEvent } from "./chatStore";
import { formatThreadTitle } from "../utils/threadTitle";
import { parseHitlSessionPolicy } from "../utils/hitlSessionPolicy";

export interface Session {
  id: string;
  name: string;
  threadId: string;
  updatedAt: string | null;
  channelType: string;
  isActive?: boolean;
  hasActivity?: boolean;
  pinned?: boolean;
  modelRef?: string | null;
  reasoningMode?: "auto" | "enabled" | "disabled" | null;
  reasoningEffort?: string | null;
  conversationMode?: "ask" | "plan" | "craft" | null;
  sessionMode?: string | null;
  pendingPlanPath?: string | null;
  hitlPolicy?: HitlSessionPolicy | null;
  artifacts?: ThreadArtifact[];
  lastTurn?: TurnOutcome | null;
  turnActive?: boolean;
  awaitingUser?: boolean;
  unreadCount?: number;
  contributed?: boolean;
  /** False when another user contributed this conversation. */
  owned?: boolean;
}

/** Result of probing whether a thread exists for the current agent. */
export type ThreadProbeResult = "found" | "missing" | "unknown";

export function toSession(row: {
  thread_id: string;
  title: string | null;
  last_active: number;
  created_at?: number;
  channel_type?: string;
  is_active?: boolean;
  has_messages?: boolean;
  pinned?: boolean;
  model_ref?: string | null;
  reasoning_mode?: "auto" | "enabled" | "disabled" | null;
  reasoning_effort?: string | null;
  conversation_mode?: "ask" | "plan" | "craft" | null;
  session_mode?: string | null;
  pending_plan_path?: string | null;
  hitl_policy?: HitlSessionPolicy | null;
  artifacts?: Array<string | ThreadArtifact> | null;
  artifact_refs?: ThreadArtifact[] | null;
  agent_id?: string | null;
  last_turn?: TurnOutcome | null;
  turn_active?: boolean;
  awaiting_user?: boolean;
  unread_count?: number;
  contributed?: boolean;
  owned?: boolean;
}): Session {
  const hasActivity =
    Boolean(row.has_messages) || Boolean(row.title) || row.last_active > 0;
  // Match backend list order: empty threads (last_active=0) sort by created_at.
  const sortTs =
    row.last_active > 0
      ? row.last_active
      : typeof row.created_at === "number" && row.created_at > 0
      ? row.created_at
      : 0;
  return {
    id: row.thread_id,
    name: formatThreadTitle(row.title) || "New Chat",
    threadId: row.thread_id,
    updatedAt: sortTs > 0 ? new Date(sortTs * 1000).toISOString() : null,
    channelType: row.channel_type ?? "dashboard",
    isActive: row.is_active ?? false,
    hasActivity,
    pinned: Boolean(row.pinned),
    modelRef: row.model_ref ?? null,
    reasoningMode: row.reasoning_mode ?? null,
    reasoningEffort: row.reasoning_effort ?? null,
    conversationMode: row.conversation_mode ?? null,
    sessionMode: row.session_mode ?? null,
    pendingPlanPath: row.pending_plan_path ?? null,
    hitlPolicy: row.hitl_policy
      ? parseHitlSessionPolicy(row.hitl_policy)
      : null,
    artifacts: normalizeThreadArtifacts(
      row.artifacts,
      row.agent_id,
      row.artifact_refs,
    ),
    lastTurn: row.last_turn,
    turnActive: Boolean(row.turn_active),
    awaitingUser: Boolean(row.awaiting_user),
    unreadCount: row.unread_count ?? 0,
    contributed: Boolean(row.contributed),
    owned: row.owned !== false,
  };
}

/** Update one thread already held in the chat session store. */
export function patchStoredSession(id: string, patch: Partial<Session>) {
  setModuleSessions((prev) =>
    prev.map((session) =>
      session.id === id ? { ...session, ...patch } : session,
    ),
  );
}

/** Mirror server order: pinned first, then recency (empty chats use created_at). */
export function sortSessions(sessions: Session[]): Session[] {
  return [...sessions].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    const ta = a.updatedAt ? Date.parse(a.updatedAt) : 0;
    const tb = b.updatedAt ? Date.parse(b.updatedAt) : 0;
    if (tb !== ta) return tb - ta;
    return b.id.localeCompare(a.id);
  });
}

/** Pick the thread bound to the dashboard session_key, else best history candidate. */
export function pickPreferredSession(sessions: Session[]): Session | null {
  if (sessions.length === 0) return null;
  return (
    sessions.find((s) => s.isActive) ??
    sessions.find((s) => s.hasActivity && s.name !== "New Chat") ??
    sessions.find((s) => s.hasActivity) ??
    sessions.find((s) => s.name !== "New Chat") ??
    sessions[0]
  );
}

let _sessions: Session[] = [];
let _loading = true;
let _hasMore = false;
let _loadingMore = false;
export const SESSION_PAGE_SIZE = 10;
let _storeAgentId: string | null = null;
const _loadedLimitByAgent = new Map<string, number>();
const _listeners = new Set<() => void>();

/** Thread ids mid-create; stale-thread redirect must ignore these until listed. */
const _pendingThreadIds = new Set<string>();

export function markPendingThread(threadId: string) {
  _pendingThreadIds.add(threadId);
}

export function clearPendingThread(threadId: string) {
  _pendingThreadIds.delete(threadId);
}

export interface SessionComposerSettings {
  modelRef?: string | null;
  reasoningMode?: "auto" | "enabled" | "disabled" | null;
  reasoningEffort?: string | null;
  conversationMode?: "ask" | "plan" | "craft" | null;
  hitlPolicy?: HitlSessionPolicy | null;
  sessionMode?: string | null;
}

/** Patch composer settings for one thread in the module session store. */
export function syncSessionComposerSettings(
  threadId: string,
  settings: SessionComposerSettings,
) {
  if (!threadId) return;
  setModuleSessions((prev) => {
    const idx = prev.findIndex((s) => s.id === threadId);
    if (idx < 0) return prev;
    const current = prev[idx];
    const nextModel =
      settings.modelRef !== undefined
        ? (settings.modelRef || "").trim() || null
        : current.modelRef ?? null;
    const nextReasoningMode =
      settings.reasoningMode !== undefined
        ? settings.reasoningMode ?? null
        : current.reasoningMode ?? null;
    const nextReasoningEffort =
      settings.reasoningEffort !== undefined
        ? settings.reasoningEffort?.trim() || null
        : current.reasoningEffort ?? null;
    const nextConversationMode =
      settings.conversationMode !== undefined
        ? settings.conversationMode ?? null
        : current.conversationMode ?? null;
    const nextHitlPolicy =
      settings.hitlPolicy !== undefined
        ? settings.hitlPolicy
          ? parseHitlSessionPolicy(settings.hitlPolicy)
          : null
        : current.hitlPolicy ?? null;
    const nextSessionMode =
      settings.sessionMode !== undefined
        ? settings.sessionMode?.trim() || null
        : current.sessionMode ?? null;
    if (
      (current.modelRef ?? null) === nextModel &&
      (current.reasoningMode ?? null) === nextReasoningMode &&
      (current.reasoningEffort ?? null) === nextReasoningEffort &&
      (current.conversationMode ?? null) === nextConversationMode &&
      (current.sessionMode ?? null) === nextSessionMode &&
      (current.hitlPolicy?.mode ?? "ask") === (nextHitlPolicy?.mode ?? "ask") &&
      JSON.stringify(current.hitlPolicy?.tools ?? []) ===
        JSON.stringify(nextHitlPolicy?.tools ?? [])
    ) {
      return prev;
    }
    const next = [...prev];
    next[idx] = {
      ...current,
      modelRef: nextModel,
      reasoningMode: nextReasoningMode,
      reasoningEffort: nextReasoningEffort,
      conversationMode: nextConversationMode,
      hitlPolicy: nextHitlPolicy,
      sessionMode: nextSessionMode,
    };
    return next;
  });
}

/** Patch model & reasoning fields for one thread in the module session store. */
export function syncSessionModel(
  threadId: string,
  modelRef: string | null | undefined,
  reasoningMode?: "auto" | "enabled" | "disabled" | null,
  reasoningEffort?: string | null,
) {
  syncSessionComposerSettings(threadId, {
    modelRef,
    ...(reasoningMode !== undefined ? { reasoningMode } : {}),
    ...(reasoningEffort !== undefined ? { reasoningEffort } : {}),
  });
}

/** Patch HITL bypass for one thread in the module session store. */
export function syncSessionHitlPolicy(
  threadId: string,
  policy: HitlSessionPolicy | null | undefined,
) {
  if (!threadId) return;
  const nextPolicy = policy ? parseHitlSessionPolicy(policy) : null;
  setModuleSessions((prev) => {
    const idx = prev.findIndex((s) => s.id === threadId);
    if (idx < 0) return prev;
    const current = prev[idx];
    const currentPolicy = current.hitlPolicy ?? null;
    if (
      (currentPolicy?.mode ?? "ask") === (nextPolicy?.mode ?? "ask") &&
      JSON.stringify(currentPolicy?.tools ?? []) ===
        JSON.stringify(nextPolicy?.tools ?? [])
    ) {
      return prev;
    }
    const next = [...prev];
    next[idx] = { ...current, hitlPolicy: nextPolicy };
    return next;
  });
}

/** Patch the managed agent's session mode for one thread. */
export function syncSessionMode(
  threadId: string,
  mode: string | null | undefined,
) {
  if (!threadId) return;
  const nextMode = mode?.trim() || null;
  setModuleSessions((prev) => {
    const idx = prev.findIndex((s) => s.id === threadId);
    if (idx < 0) return prev;
    if ((prev[idx].sessionMode ?? null) === nextMode) return prev;
    const next = [...prev];
    next[idx] = { ...prev[idx], sessionMode: nextMode };
    return next;
  });
}

/** Patch conversation-mode fields for one thread in the module session store. */
export function syncSessionConversationMode(
  threadId: string,
  conversationMode: "ask" | "plan" | "craft" | null | undefined,
  pendingPlanPath: string | null | undefined,
) {
  if (!threadId) return;
  const mode = conversationMode ?? null;
  const path = (pendingPlanPath || "").trim() || null;
  setModuleSessions((prev) => {
    const idx = prev.findIndex((s) => s.id === threadId);
    if (idx < 0) return prev;
    const current = prev[idx];
    if (
      (current.conversationMode ?? null) === mode &&
      (current.pendingPlanPath ?? null) === path
    ) {
      return prev;
    }
    const next = [...prev];
    next[idx] = { ...current, conversationMode: mode, pendingPlanPath: path };
    return next;
  });
}

/** Patch artifacts for one thread in the module session store. */
export function syncSessionArtifacts(
  threadId: string,
  artifacts: ThreadArtifact[],
) {
  if (!threadId) return;
  const normalized = normalizeThreadArtifacts(artifacts);
  setModuleSessions((prev) => {
    const idx = prev.findIndex((s) => s.id === threadId);
    if (idx < 0) return prev;
    const current = prev[idx].artifacts ?? [];
    if (
      current.length === normalized.length &&
      current.every(
        (p, i) =>
          p.path === normalized[i]?.path &&
          (p.agent_id || "") === (normalized[i]?.agent_id || ""),
      )
    ) {
      return prev;
    }
    const next = [...prev];
    next[idx] = { ...next[idx], artifacts: normalized };
    return next;
  });
}

/** Fetch thread artifacts from history API and sync into the session store. */
export async function fetchAndSyncSessionArtifacts(
  agentId: string,
  threadId: string,
): Promise<ThreadArtifact[]> {
  if (!agentId || !threadId) return [];
  try {
    const history = await octopThreadsApi.history(agentId, threadId, {
      limit: 1,
      offset: 0,
    });
    const artifacts = normalizeThreadArtifacts(
      history.artifacts,
      agentId,
      history.artifact_refs,
    );
    syncSessionArtifacts(threadId, artifacts);
    return artifacts;
  } catch {
    return [];
  }
}

export function isPendingThread(threadId: string): boolean {
  return threadId === "__pending__" || _pendingThreadIds.has(threadId);
}

function notifyListeners() {
  for (const cb of _listeners) cb();
}

function setModuleSessions(
  updater: Session[] | ((prev: Session[]) => Session[]),
) {
  _sessions = typeof updater === "function" ? updater(_sessions) : updater;
  _snapshot = {
    sessions: _sessions,
    loading: _loading,
    hasMore: _hasMore,
    loadingMore: _loadingMore,
  };
  notifyListeners();
}

function setModuleLoading(value: boolean) {
  _loading = value;
  _snapshot = {
    sessions: _sessions,
    loading: _loading,
    hasMore: _hasMore,
    loadingMore: _loadingMore,
  };
  notifyListeners();
}

function subscribeSessionStore(cb: () => void) {
  _listeners.add(cb);
  return () => _listeners.delete(cb);
}

let _snapshot = {
  sessions: _sessions,
  loading: _loading,
  hasMore: _hasMore,
  loadingMore: _loadingMore,
};

function getSessionSnapshot() {
  return _snapshot;
}

export function isTempSessionId(id: string): boolean {
  void id;
  return false;
}

function getLoadedLimit(agentId: string): number {
  return _loadedLimitByAgent.get(agentId) ?? SESSION_PAGE_SIZE;
}

function resetSessionPagination(agentId: string) {
  _loadedLimitByAgent.set(agentId, SESSION_PAGE_SIZE);
  _hasMore = false;
  _loadingMore = false;
}

function visibleSessionsForAgent(
  sessions: Session[],
  agentId: string,
  activeThreadId?: string,
): Session[] {
  const limit = getLoadedLimit(agentId);
  let visible = sessions.slice(0, limit);
  if (!activeThreadId || visible.some((s) => s.id === activeThreadId)) {
    return visible;
  }
  const active = sessions.find((s) => s.id === activeThreadId);
  if (!active) return visible;
  visible = [active, ...visible.filter((s) => s.id !== activeThreadId)];
  return visible.slice(0, limit);
}

async function fetchSessionsPage(
  agentId: string,
  limit: number,
): Promise<{ sessions: Session[]; hasMore: boolean }> {
  const rows = await octopThreadsApi.list(agentId, limit + 1);
  const hasMore = rows.length > limit;
  const sessions = sortSessions(
    rows.slice(0, limit).map((row) => toSession({ ...row, agent_id: agentId })),
  ).map((session) =>
    chatStore.hostWorkDelegated(session.id)
      ? { ...session, turnActive: false }
      : session,
  );
  return { sessions, hasMore };
}

function applySessionPage(
  allSessions: Session[],
  hasMore: boolean,
  limit: number,
  agentId: string,
  activeThreadId?: string,
) {
  _loadedLimitByAgent.set(agentId, limit);
  _hasMore = hasMore;
  setModuleSessions(
    visibleSessionsForAgent(allSessions, agentId, activeThreadId),
  );
}

function setModuleLoadingMore(value: boolean) {
  _loadingMore = value;
  _snapshot = {
    sessions: _sessions,
    loading: _loading,
    hasMore: _hasMore,
    loadingMore: _loadingMore,
  };
  notifyListeners();
}

export interface DeleteSessionsResult {
  deletedIds: string[];
  failedIds: string[];
}

/** Use the existing authorized delete path, then publish one consistent list update. */
export async function deleteSessions(
  agentId: string,
  ids: string[],
): Promise<DeleteSessionsResult> {
  const deletedIds: string[] = [];
  const failedIds: string[] = [];
  for (const id of new Set(ids)) {
    if (!agentId || !id || isPendingThread(id)) {
      failedIds.push(id);
      continue;
    }
    try {
      // Bound concurrency: a large selection must not flood the agent/checkpointer.
      // Delete only: idle maintenance compacts once instead of pausing the expert per item.
      await octopThreadsApi.delete(agentId, id, false);
      deletedIds.push(id);
    } catch {
      failedIds.push(id);
    }
  }
  if (_storeAgentId === agentId && deletedIds.length > 0) {
    const deleted = new Set(deletedIds);
    let remaining = _sessions.filter((s) => !deleted.has(s.id));
    if (remaining.length === 0 && _hasMore) {
      try {
        const page = await fetchSessionsPage(agentId, getLoadedLimit(agentId));
        if (_storeAgentId === agentId) {
          _hasMore = page.hasMore;
          remaining = page.sessions.filter((s) => !deleted.has(s.id));
        }
      } catch {
        // Keep "Show more" available so a failed refill can be retried.
      }
    }
    if (_storeAgentId === agentId) setModuleSessions(remaining);
  }
  for (const sessionId of deletedIds) {
    chatStore.removeSession(sessionId);
    chatStore.emitSessionEvent({ kind: "sessionDeleted", sessionId, agentId });
  }
  return { deletedIds, failedIds };
}

/**
 * Drop previous-agent threads before the first paint of a new agent.
 * Clearing only in useEffect leaks stale sessions for one render, and
 * chat nav can then write `/chat/{newAgent}/{oldThread}` into the URL.
 */
function syncStoreToAgent(agentId: string | null) {
  if (_storeAgentId === agentId) return;
  _storeAgentId = agentId;
  _sessions = [];
  _loading = agentId != null;
  _hasMore = false;
  _loadingMore = false;
  _snapshot = {
    sessions: _sessions,
    loading: _loading,
    hasMore: _hasMore,
    loadingMore: _loadingMore,
  };
}

/** Reset module session store between vitest cases. */
export function resetSessionStoreForTests() {
  _storeAgentId = null;
  _sessions = [];
  _loading = true;
  _hasMore = false;
  _loadingMore = false;
  _loadedLimitByAgent.clear();
  _pendingThreadIds.clear();
  _snapshot = {
    sessions: _sessions,
    loading: _loading,
    hasMore: _hasMore,
    loadingMore: _loadingMore,
  };
}

export function useSessions(agentId: string | null) {
  const { t } = useTranslation();
  syncStoreToAgent(agentId);
  const { sessions, loading, hasMore, loadingMore } = useSyncExternalStore(
    subscribeSessionStore,
    getSessionSnapshot,
  );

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
        if (_storeAgentId !== agentId) return _sessions;
        applySessionPage(valid, more, limit, agentId, activeThreadId);
        return visibleSessionsForAgent(valid, agentId, activeThreadId);
      } catch {
        return _sessions;
      } finally {
        if (_storeAgentId === agentId) {
          setModuleLoading(false);
        }
      }
    },
    [agentId],
  );

  const loadMoreSessions = useCallback(
    async (activeThreadId?: string) => {
      if (!agentId || _loadingMore || !_hasMore) return;
      setModuleLoadingMore(true);
      try {
        const nextLimit = getLoadedLimit(agentId) + SESSION_PAGE_SIZE;
        const { sessions: valid, hasMore: more } = await fetchSessionsPage(
          agentId,
          nextLimit,
        );
        if (_storeAgentId !== agentId) return;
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
        if (_storeAgentId !== agentId) return;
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
      if (_sessions.some((s) => s.id === threadId)) return "found";
      try {
        const limit = getLoadedLimit(agentId);
        const probeLimit = Math.max(limit + 1, 50);
        const { sessions: valid, hasMore: more } = await fetchSessionsPage(
          agentId,
          probeLimit,
        );
        // Agent switched while the probe was in flight — do not rewrite URL.
        if (_storeAgentId !== agentId) return "unknown";
        const found = valid.some((s) => s.id === threadId);
        if (!found) return "missing";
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

  // Fetch only: agent switches are synced in-render via syncStoreToAgent.
  useEffect(() => {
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
        if (_storeAgentId !== requestedAgent) return;
        applySessionPage(valid, more, SESSION_PAGE_SIZE, requestedAgent);
      } catch {
        /* ignore */
      } finally {
        if (_storeAgentId === requestedAgent) {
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
        if (event.agentId && event.agentId !== _storeAgentId) return;
        setModuleSessions((prev) => {
          const hasId = prev.some((session) => session.id === event.sessionId);
          return prev.map((session) => {
            const matches =
              session.id === event.sessionId ||
              (Boolean(event.agentId) &&
                event.agentId === _storeAgentId &&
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
            if (
              session.id !== event.sessionId ||
              (!session.turnActive && !event.lastTurn)
            ) {
              return session;
            }
            changed = true;
            return {
              ...session,
              turnActive: false,
              lastTurn: event.lastTurn ?? session.lastTurn,
            };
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

  const createSession = useCallback((): {
    session: Session;
    resolvedId: Promise<string>;
  } => {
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
    };
    setModuleSessions((prev) => sortSessions([placeholder, ...prev]));
    const resolvedId = octopThreadsApi
      .create(agentId)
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
        setModuleSessions((prev) => prev.filter((s) => s.id !== "__pending__"));
        return "";
      });
    return { session: placeholder, resolvedId };
  }, [agentId]);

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
