import { create } from "zustand";
import {
  normalizeThreadArtifacts,
  octopThreadsApi,
  type ThreadArtifact,
} from "@/api/modules/octopThreads";
import type { HitlSessionPolicy } from "@/api/types/hitl";
import * as chatStore from "./chatStore";
import { parseHitlSessionPolicy } from "@/utils/hitlSessionPolicy";
import { sortSessions, toSession, type Session } from "./sessionModel";

export interface SessionStoreState {
  storeAgentId: string | null;
  sessions: Session[];
  loading: boolean;
  hasMore: boolean;
  loadingMore: boolean;
}

export const useSessionStore = create<SessionStoreState>()(() => ({
  storeAgentId: null,
  sessions: [],
  loading: true,
  hasMore: false,
  loadingMore: false,
}));

/** Update one thread already held in the chat session store. */
export function patchStoredSession(id: string, patch: Partial<Session>) {
  setModuleSessions((prev) =>
    prev.map((session) =>
      session.id === id ? { ...session, ...patch } : session,
    ),
  );
}

export const SESSION_PAGE_SIZE = 10;
const _loadedLimitByAgent = new Map<string, number>();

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

export function setModuleSessions(
  updater: Session[] | ((prev: Session[]) => Session[]),
) {
  useSessionStore.setState((prev) => ({
    sessions: typeof updater === "function" ? updater(prev.sessions) : updater,
  }));
}

export function setModuleLoading(value: boolean) {
  useSessionStore.setState({ loading: value });
}

export function subscribeSessionStore(cb: () => void) {
  return useSessionStore.subscribe(() => cb());
}

export function getSessionSnapshot() {
  const { sessions, loading, hasMore, loadingMore } =
    useSessionStore.getState();
  return { sessions, loading, hasMore, loadingMore };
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
  useSessionStore.setState({ hasMore: false, loadingMore: false });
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
  useSessionStore.setState({
    hasMore,
    sessions: visibleSessionsForAgent(allSessions, agentId, activeThreadId),
  });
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
  if (readStoreAgentId() === agentId && deletedIds.length > 0) {
    const deleted = new Set(deletedIds);
    const keep = (sessions: Session[]) =>
      sessions.filter((s) => !deleted.has(s.id));
    const remaining = keep(readStoreSessions());
    let next: Partial<SessionStoreState> = { sessions: remaining };
    if (remaining.length === 0 && readStoreHasMore()) {
      try {
        const page = await fetchSessionsPage(agentId, getLoadedLimit(agentId));
        next = { sessions: keep(page.sessions), hasMore: page.hasMore };
      } catch {
        // Keep "Show more" available so a failed refill can be retried.
      }
    }
    if (readStoreAgentId() === agentId) useSessionStore.setState(next);
  }
  for (const sessionId of deletedIds) {
    chatStore.removeSession(sessionId);
    chatStore.emitSessionEvent({ kind: "sessionDeleted", sessionId, agentId });
  }
  return { deletedIds, failedIds };
}

export function setModuleLoadingMore(value: boolean) {
  useSessionStore.setState({ loadingMore: value });
}

/**
 * Drop previous-agent threads when switching agents.
 */
export function syncStoreToAgent(agentId: string | null) {
  if (useSessionStore.getState().storeAgentId === agentId) return;
  useSessionStore.setState({
    storeAgentId: agentId,
    sessions: [],
    loading: agentId != null,
    hasMore: false,
    loadingMore: false,
  });
}

/** Reset module session store between vitest cases. */
export function resetSessionStoreForTests() {
  _loadedLimitByAgent.clear();
  _pendingThreadIds.clear();
  useSessionStore.setState({
    storeAgentId: null,
    sessions: [],
    loading: true,
    hasMore: false,
    loadingMore: false,
  });
}

export function readStoreAgentId() {
  return useSessionStore.getState().storeAgentId;
}

export function readStoreSessions() {
  return useSessionStore.getState().sessions;
}

export function readStoreLoadingMore() {
  return useSessionStore.getState().loadingMore;
}

export function readStoreHasMore() {
  return useSessionStore.getState().hasMore;
}
