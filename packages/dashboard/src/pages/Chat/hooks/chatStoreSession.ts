import { getApiUrl } from "@/api/config";
import { getAuthToken } from "@/api/request";
import { generateId } from "@/utils/messageParser";
import {
  type ChatMessage,
  type SessionSnapshot,
  type SessionStreamState,
} from "./sseHelpers";
import { preferLocalTranscript } from "../utils/mergeHistoryTail";
import {
  clearInflightTail,
  moveInflightTail,
} from "../utils/inflightTranscriptCache";
import type { TurnOutcome } from "../../../api/modules/octopThreads";
import { emitSessionEvent, emitStreamEvent } from "./chatStoreEvents";
import {
  cancelStreamPaint,
  clearAllLiveSpeakers,
  clearStreamActivity,
  clearStreamWatchdog,
  clearStreamingFlags,
  getOrCreate,
  notify,
  stopSocketPing,
} from "./chatStoreRuntime";
import {
  EMPTY_SNAPSHOT,
  chatSnapshotsStore,
  chatStoreMut,
  liveSockets,
  pendingResumeBySession,
  sessionStates,
  streamActivityAt,
  streamWatchdogs,
  usageSamplesByState,
} from "./chatStoreState";

function dropSnapshotKey(sessionId: string): void {
  if (!(sessionId in chatSnapshotsStore.getState().snapshots)) return;
  chatSnapshotsStore.setState((prev) => {
    if (!(sessionId in prev.snapshots)) return prev;
    const next = { ...prev.snapshots };
    delete next[sessionId];
    return { snapshots: next };
  });
}

// ── Public API ────────────────────────────────────────────────────────────

/** Subscribe to state changes for a session. Returns unsubscribe fn. */
export function subscribe(sessionId: string, listener: () => void): () => void {
  return chatSnapshotsStore.subscribe((curr, prev) => {
    if (curr.snapshots[sessionId] !== prev.snapshots[sessionId]) {
      try {
        listener();
      } catch {
        /* ignore */
      }
    }
  });
}

/** Capture the session revision before an asynchronous history read. */
export function beginHistoryRead(sessionId: string): number {
  return getOrCreate(sessionId).historyEpoch ?? 0;
}

export function isHistoryReadCurrent(
  sessionId: string,
  epoch: number,
): boolean {
  return sessionStates.get(sessionId)?.historyEpoch === epoch;
}

/** Apply history only while idle. The following setHistoryPage publishes the snapshot. */
export function hydrateTurn(
  sessionId: string,
  result: TurnOutcome | null | undefined,
  turnActive: boolean,
) {
  const state = getOrCreate(sessionId);
  if (
    state.isStreaming ||
    (state.activeTurnId && state.activeTurnId !== result?.id)
  )
    return;
  // A process exit can leave a stored running phase without a live stream.
  // Never start a graph from a history read or assume that it succeeded.
  state.lastTurn =
    !turnActive &&
    result?.status === "running" &&
    result.phase !== "waiting_approval"
      ? { ...result, phase: "unconfirmed", can_resume: false }
      : result;
}

/** Get a read-only snapshot of the session state (referentially stable). */
export function getSnapshot(sessionId: string): SessionSnapshot {
  const state = sessionStates.get(sessionId);
  if (!state) return EMPTY_SNAPSHOT;
  return state._snapshot;
}

/** Remember or clear the pending plan file for the PlanReady card. */
export function setPendingPlanPath(
  sessionId: string,
  path: string | null | undefined,
): void {
  const state = getOrCreate(sessionId);
  const next = (path || "").trim() || null;
  if ((state.pendingPlanPath ?? null) === next) return;
  state.pendingPlanPath = next;
  notify(state);
}

/** Directly set messages for a session (e.g. from loadHistory). */
export function setMessages(sessionId: string, messages: ChatMessage[]) {
  const state = getOrCreate(sessionId);
  state.messages = messages;
  state.runUsage = null;
  usageSamplesByState.delete(state);
  notify(state);
}

/** Replace messages and pagination cursor after an initial history load. */
export function setHistoryPage(
  sessionId: string,
  messages: ChatMessage[],
  opts: { hasMore: boolean; nextOffset: number; nextCursor?: string | null },
) {
  const state = getOrCreate(sessionId);
  state.messages = messages;
  state.runUsage = null;
  usageSamplesByState.delete(state);
  state.historyHasMore = opts.hasMore;
  state.historyNextOffset = opts.nextOffset;
  state.historyNextCursor = opts.nextCursor ?? null;
  state.historyLoadingMore = false;
  state.historyHydrated = true;
  state.historyStale = false;
  notify(state);
}

/** Put a cached in-flight tail back when it is longer than what is on screen. */
export function restoreInflightTail(
  sessionId: string,
  tail: ChatMessage[],
): void {
  const state = sessionStates.get(sessionId);
  if (!state || tail.length === 0) return;
  const next = preferLocalTranscript(state.messages, tail);
  if (next === state.messages) return;
  state.messages = next;
  notify(state);
}

/**
 * Mark history as stale so the next `loadHistory` refetches from the server.
 * A live turn owns the message list, so leave a streaming session untouched.
 * An idle listen socket (team follow-ups) must not block a stale refetch.
 * Messages and the hydration flag stay put: the reload replaces them once it
 * lands, which keeps the view from flashing an empty loading state.
 */
export function invalidateHistory(sessionId: string) {
  const state = sessionStates.get(sessionId);
  if (!state || !state.historyHydrated) return;
  if (state.isStreaming) return;
  state.historyStale = true;
}

/** True when a server push arrived after the last history fetch. */
export function isHistoryStale(sessionId: string): boolean {
  return sessionStates.get(sessionId)?.historyStale ?? false;
}

function dedupePrependMessages(
  older: ChatMessage[],
  existing: ChatMessage[],
): ChatMessage[] {
  if (older.length === 0) return older;
  const seen = new Set(existing.map((message) => message.id));
  return older.filter((message) => !seen.has(message.id));
}

/** Prepend older messages when the user scrolls up. */
export function prependHistoryMessages(
  sessionId: string,
  older: ChatMessage[],
  opts: { hasMore: boolean; nextOffset: number; nextCursor?: string | null },
) {
  const state = getOrCreate(sessionId);
  let current = state.messages;
  let page = older;
  const question = current[0];
  if (question?.role === "user" && question.localPending) {
    const turnStart = older.findIndex(
      (message) =>
        message.id === question.id || message.turnUserMessageId === question.id,
    );
    if (turnStart >= 0) {
      // The newest page may have borrowed the question from the local send.
      // Keep it ahead of earlier replies in the same turn as we page back.
      if (older[turnStart].id !== question.id) {
        page = [
          ...older.slice(0, turnStart),
          question,
          ...older.slice(turnStart),
        ];
      }
      current = current.slice(1);
    }
  }
  const uniqueOlder = dedupePrependMessages(page, current);
  if (uniqueOlder.length > 0) {
    state.messages = [...uniqueOlder, ...current];
  }
  state.historyHasMore = opts.hasMore;
  state.historyNextOffset = opts.nextOffset;
  state.historyNextCursor = opts.nextCursor ?? null;
  notify(state);
}

export function setHistoryLoadingMore(sessionId: string, loading: boolean) {
  const state = getOrCreate(sessionId);
  state.historyLoadingMore = loading;
  notify(state);
}

/** Append a user message to a session. */
export function appendUserMessage(sessionId: string, msg: ChatMessage) {
  const state = getOrCreate(sessionId);
  if (state.messages.some((m) => m.id === msg.id)) return;
  state.messages = [...state.messages, { ...msg, localPending: true }];
  notify(state);
}

/**
 * Truncate all messages from messageId (inclusive) onwards, replacing that
 * message's content with newContent. Also aborts any in-flight stream.
 * Returns the new send's identity, or null if the message was not found.
 */
export function truncateAndReplaceUserMessage(
  sessionId: string,
  messageId: string,
  newContent: string,
): string | null {
  const state = getOrCreate(sessionId);
  const idx = state.messages.findIndex((m) => m.id === messageId);
  if (idx < 0) return null;

  // Abort any in-flight stream before rewriting history
  state.abortController?.abort();
  state.abortController = null;

  const original = state.messages[idx];
  const replacementId = generateId();
  state.historyEpoch = ++chatStoreMut.nextHistoryEpoch;
  clearInflightTail(sessionId);
  state.messages = [
    ...state.messages.slice(0, idx),
    {
      ...original,
      id: replacementId,
      content: newContent,
      status: "done" as const,
      localPending: true,
    },
  ];
  clearStreamingFlags(state);
  state.runUsage = null;
  usageSamplesByState.delete(state);
  state.streamMsg = "";
  state.streamId = "";
  state.streamBlockType = "";
  state.toolCallIdIndex = {};
  notify(state);
  return replacementId;
}

/** Append a push (proactive/cron) assistant message to all active sessions. */
export function appendPushMessage(text: string) {
  const msg: ChatMessage = {
    id: generateId(),
    role: "assistant",
    content: text,
    timestamp: Date.now(),
  };
  // renameSessionKey may briefly alias two keys to one state — dedupe.
  const seen = new Set<SessionStreamState>();
  for (const state of sessionStates.values()) {
    if (seen.has(state)) continue;
    seen.add(state);
    state.messages = [...state.messages, msg];
    notify(state);
  }
}

/** Clear all messages for a session, unless a turn is still in flight. */
export function clearMessages(sessionId: string) {
  const state = getOrCreate(sessionId);
  // Leaving a thread (agent switch, page change) must not seal a live turn:
  // the socket keeps streaming into this state and the UI needs it on return.
  // An idle listen socket (team follow-ups) must not block a clear.
  if (state.isStreaming) return;
  state.historyEpoch = ++chatStoreMut.nextHistoryEpoch;
  const alreadyEmpty =
    state.messages.length === 0 &&
    !state.isStreaming &&
    !state.historyHydrated &&
    state.historyNextOffset === 0 &&
    !state.historyHasMore;
  if (alreadyEmpty) return;
  state.messages = [];
  clearStreamingFlags(state);
  clearAllLiveSpeakers(state);
  state.runUsage = null;
  usageSamplesByState.delete(state);
  state.streamMsg = "";
  state.streamId = "";
  state.streamBlockType = "";
  state.toolCallIdIndex = {};
  state.historyHasMore = false;
  state.historyNextOffset = 0;
  state.historyNextCursor = null;
  state.historyLoadingMore = false;
  state.historyHydrated = false;
  state.historyStale = false;
  clearInflightTail(sessionId);
  notify(state);
}

export function clearLiveSocket(sessionId: string, ws?: WebSocket): void {
  const live = liveSockets.get(sessionId);
  if (!live) return;
  if (ws && live.ws !== ws) return;
  stopSocketPing(live);
  liveSockets.delete(sessionId);
}

export function sendCancelFrame(ws: WebSocket, threadId: string): void {
  if (ws.readyState !== WebSocket.OPEN) return;
  try {
    ws.send(JSON.stringify({ type: "cancel", thread_id: threadId }));
  } catch {
    // ignore
  }
}

/**
 * Stop over HTTP as well as over the socket.
 *
 * The WS `cancel` frame only reaches the turn while *this* page still holds a
 * subscribed socket. After a reload, an approval park, or when the turn was
 * started from another surface, sending it is a no-op and the server keeps
 * running — the UI then looks like Stop did nothing. This POST always lands.
 */
function postCancelTurn(agentId: string, threadId: string): void {
  if (!agentId || !threadId || threadId === "__empty__") return;
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  const token = getAuthToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  void fetch(
    getApiUrl(
      `/agents/${encodeURIComponent(agentId)}/threads/${encodeURIComponent(threadId)}/cancel`,
    ),
    { method: "POST", headers, keepalive: true },
  ).catch(() => {
    // Stop is best-effort: the local turn is already sealed.
  });
}

export function closeLiveSocket(
  sessionId: string,
  opts: { intentional: boolean; userCancelled?: boolean },
): void {
  const live = liveSockets.get(sessionId);
  if (!live) return;
  live.intentionalClose = opts.intentional;
  if (opts.userCancelled) {
    live.userCancelled = true;
  }
  try {
    live.ws.close();
  } catch {
    // ignore
  }
  clearLiveSocket(sessionId, live.ws);
}

/** Cancel any in-flight stream for a session (user stop). */
export function cancelStream(
  sessionId: string,
  target?: { agentId?: string | null; threadId?: string | null },
) {
  const state = sessionStates.get(sessionId);
  const live = liveSockets.get(sessionId);
  if (live) {
    live.intentionalClose = true;
    live.userCancelled = true;
    sendCancelFrame(live.ws, live.threadId || sessionId);
  }
  // Always mirror Stop over HTTP: a parked/closed socket would otherwise leave
  // the server turn running (and a stale HITL park behind it).
  postCancelTurn(
    live?.agentId || target?.agentId || "",
    live?.threadId || target?.threadId || sessionId,
  );
  const settled = new Set<string>();
  if (sessionId) settled.add(sessionId);
  if (live?.threadId) settled.add(live.threadId);
  if (target?.threadId) settled.add(target.threadId);
  for (const id of settled) {
    if (!id || id === "__empty__") continue;
    emitStreamEvent({ kind: "streamEnd", sessionId: id, cancelled: true });
    emitSessionEvent({ kind: "turnSettled", sessionId: id });
  }
  if (!state) return;
  const hadAbort = Boolean(state.abortController);
  const hadStreaming = state.isStreaming;
  const hadStreamingMsgs = state.messages.some((m) => m.status === "streaming");
  const hadLive = state.liveSpeakers.size > 0;
  state.abortController?.abort();
  state.abortController = null;
  clearStreamingFlags(state);
  clearAllLiveSpeakers(state);
  clearStreamActivity(sessionId);
  pendingResumeBySession.delete(sessionId);
  state.runUsage = null;
  usageSamplesByState.delete(state);
  if (hadStreamingMsgs) {
    state.messages = state.messages.map((m) =>
      m.status === "streaming" ? { ...m, status: "done" as const } : m,
    );
  }
  if (hadAbort || hadStreaming || hadStreamingMsgs || hadLive) {
    notify(state);
  }
}

/** Remove a session from the cache entirely. */
export function removeSession(sessionId: string) {
  const state = sessionStates.get(sessionId);
  if (state) {
    cancelStreamPaint(state);
    state.abortController?.abort();
    sessionStates.delete(sessionId);
  }
  dropSnapshotKey(sessionId);
  pendingResumeBySession.delete(sessionId);
  clearStreamActivity(sessionId);
  clearStreamWatchdog(sessionId);
  clearInflightTail(sessionId);
  closeLiveSocket(sessionId, { intentional: true, userCancelled: true });
}

/** Drop a session map key without destroying the underlying state object.
 *
 * Used to break ``__pending__`` → real-thread aliases left by
 * :func:`renameSessionKey`. Without this, the next "New Chat" reuses
 * ``__pending__`` and mutates the previous thread's message bucket
 * (cross-thread stream bleed).
 */
export function detachSessionKey(sessionId: string): void {
  sessionStates.delete(sessionId);
  dropSnapshotKey(sessionId);
}

/** Rename a cached session's key (e.g. temp id → real UUID).
 *
 * Migrates live sockets / resume bookkeeping to *newId*. The old key is
 * detached on a microtask so the current render can still read it, but a
 * later reuse of ``__pending__`` cannot share the same state object.
 */
export function renameSessionKey(oldId: string, newId: string) {
  const state = sessionStates.get(oldId);
  if (state && oldId !== newId) {
    sessionStates.set(newId, state);
    // Move live socket + resume bookkeeping to the canonical thread id so
    // loadHistory / attachThread for *newId* still see the open stream.
    const live = liveSockets.get(oldId);
    if (live) {
      liveSockets.delete(oldId);
      liveSockets.set(newId, live);
    }
    const pending = pendingResumeBySession.get(oldId);
    if (pending) {
      pendingResumeBySession.delete(oldId);
      pendingResumeBySession.set(newId, pending);
    }
    const activity = streamActivityAt.get(oldId);
    if (activity != null) {
      streamActivityAt.delete(oldId);
      streamActivityAt.set(newId, activity);
    }
    const wd = streamWatchdogs.get(oldId);
    if (wd != null) {
      streamWatchdogs.delete(oldId);
      streamWatchdogs.set(newId, wd);
    }
    if (chatStoreMut.focusedChatSessionId === oldId) {
      chatStoreMut.focusedChatSessionId = newId;
    }
    state.sessionKey = newId;
    moveInflightTail(oldId, newId);
    // Notify listeners so that components subscribed under the new key
    // (after a navigate) immediately see the existing messages.
    notify(state);
    // Detach the temporary key after the current turn so React can finish
    // reading the pending snapshot, but before the next New Chat reuses it.
    queueMicrotask(() => {
      if (
        sessionStates.get(oldId) === state &&
        sessionStates.get(newId) === state
      ) {
        sessionStates.delete(oldId);
        dropSnapshotKey(oldId);
      }
    });
  }
}

/**
 * Look up the store key that holds data for a given session ID.
 * Temporary ids are renamed to real thread ids via renameSessionKey; the
 * old key is detached shortly after, so callers should prefer the canonical
 * thread id from the URL.
 */
export function resolveSessionKey(sessionId: string): string {
  // Direct match — most common path
  if (sessionStates.has(sessionId)) return sessionId;
  return sessionId;
}

/** Debug: dump all session keys and their message counts (noop in production). */
export function debugDump() {
  // Intentionally silent in production
}
