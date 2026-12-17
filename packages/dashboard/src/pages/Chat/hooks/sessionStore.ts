import {
  normalizeThreadArtifacts,
  octopThreadsApi,
  type ThreadArtifact,
} from "../../../api/modules/octopThreads";
import type { HitlSessionPolicy } from "../../../api/types/hitl";
import * as chatStore from "./chatStore";
import { parseHitlSessionPolicy } from "../utils/hitlSessionPolicy";
import { sortSessions, toSession, type Session } from "./sessionModel";

/** Update one thread already held in the chat session store. */
export function patchStoredSession(id: string, patch: Partial<Session>) {
  setModuleSessions((prev) =>
    prev.map((session) =>
      session.id === id ? { ...session, ...patch } : session,
    ),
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
        : (current.modelRef ?? null);
    const nextReasoningMode =
      settings.reasoningMode !== undefined
        ? (settings.reasoningMode ?? null)
        : (current.reasoningMode ?? null);
    const nextReasoningEffort =
      settings.reasoningEffort !== undefined
        ? settings.reasoningEffort?.trim() || null
        : (current.reasoningEffort ?? null);
    const nextConversationMode =
      settings.conversationMode !== undefined
        ? (settings.conversationMode ?? null)
        : (current.conversationMode ?? null);
    const nextHitlPolicy =
      settings.hitlPolicy !== undefined
        ? settings.hitlPolicy
          ? parseHitlSessionPolicy(settings.hitlPolicy)
          : null
        : (current.hitlPolicy ?? null);
    const nextSessionMode =
      settings.sessionMode !== undefined
        ? settings.sessionMode?.trim() || null
        : (current.sessionMode ?? null);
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

export function setModuleSessions(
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

export function setModuleLoading(value: boolean) {
  _loading = value;
  _snapshot = {
    sessions: _sessions,
    loading: _loading,
    hasMore: _hasMore,
    loadingMore: _loadingMore,
  };
  notifyListeners();
}

export function subscribeSessionStore(cb: () => void) {
  _listeners.add(cb);
  return () => _listeners.delete(cb);
}

let _snapshot = {
  sessions: _sessions,
  loading: _loading,
  hasMore: _hasMore,
  loadingMore: _loadingMore,
};

export function getSessionSnapshot() {
  return _snapshot;
}

export function isTempSessionId(id: string): boolean {
  void id;
  return false;
}

export function getLoadedLimit(agentId: string): number {
  return _loadedLimitByAgent.get(agentId) ?? SESSION_PAGE_SIZE;
}

export function resetSessionPagination(agentId: string) {
  _loadedLimitByAgent.set(agentId, SESSION_PAGE_SIZE);
  _hasMore = false;
  _loadingMore = false;
}

export function visibleSessionsForAgent(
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

export async function fetchSessionsPage(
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

export function applySessionPage(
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

export function setModuleLoadingMore(value: boolean) {
  _loadingMore = value;
  _snapshot = {
    sessions: _sessions,
    loading: _loading,
    hasMore: _hasMore,
    loadingMore: _loadingMore,
  };
  notifyListeners();
}

/**
 * Drop previous-agent threads before the first paint of a new agent.
 * Clearing only in useEffect leaks stale sessions for one render, and
 * chat nav can then write `/chat/{newAgent}/{oldThread}` into the URL.
 */
export function syncStoreToAgent(agentId: string | null) {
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

export function readStoreAgentId() {
  return _storeAgentId;
}

export function readStoreSessions() {
  return _sessions;
}

export function readStoreLoadingMore() {
  return _loadingMore;
}

export function readStoreHasMore() {
  return _hasMore;
}
