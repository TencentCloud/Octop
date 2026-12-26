import { type SessionSnapshot, type SessionStreamState } from "./sseHelpers";
import { inFlightTail } from "../utils/mergeHistoryTail";
import {
  flushInflightTail,
  scheduleInflightTail,
} from "../utils/inflightTranscriptCache";
import {
  STREAM_STALE_WITHOUT_SOCKET_MS,
  shouldForceSealStream,
} from "./wsResumeGate";
import { emitStreamEvent } from "./chatStoreEvents";
import {
  isSessionFocused,
  sealInFlightAssistantMessages,
} from "./chatStoreFocus";
import {
  EMPTY_SNAPSHOT,
  chatSnapshotsStore,
  chatStoreMut,
  liveSockets,
  sessionStates,
  streamActivityAt,
  streamWatchdogs,
  type LiveSocket,
} from "./chatStoreState";

function flushLiveInflight(): void {
  for (const [sessionId, state] of sessionStates) {
    const live =
      state.isStreaming ||
      state.liveSpeakers.size > 0 ||
      state.messages.some((message) => message.status === "streaming") ||
      state.messages.some((m) => m.localPending);
    if (!live) continue;
    flushInflightTail(sessionId, inFlightTail(state.messages));
  }
}

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", flushLiveInflight);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flushLiveInflight();
  });
}

function buildSnapshot(state: SessionStreamState): SessionSnapshot {
  return {
    messages: state.messages,
    isStreaming: state.isStreaming,
    thinkingStartedAt: state.thinkingStartedAt,
    runUsage: state.runUsage,
    contextUsage: state.contextUsage,
    historyHasMore: state.historyHasMore,
    historyLoadingMore: state.historyLoadingMore,
    historyNextOffset: state.historyNextOffset,
    historyNextCursor: state.historyNextCursor,
    historyHydrated: state.historyHydrated,
    pendingPlanPath: state.pendingPlanPath ?? null,
    liveSpeakers: [...state.liveSpeakers].sort(),
    lastTurn: state.lastTurn,
    activeTurnId: state.activeTurnId ?? null,
  };
}

function speakerLiveKey(speaker?: string): string {
  return (speaker || "").trim();
}

/** Mark a speaker as still generating (survives tool gaps until ``done``). */
export function markSpeakerLive(
  state: SessionStreamState,
  speaker?: string,
): void {
  const key = speakerLiveKey(speaker);
  state.liveSpeakers.add(key);
  // Unlabeled host frames also light up the room id so stamped host groups match.
  if (!key) {
    const host = state.roomAgentId?.trim();
    if (host) state.liveSpeakers.add(host);
  }
}

export function clearSpeakerLive(
  state: SessionStreamState,
  speaker?: string,
): void {
  const key = speakerLiveKey(speaker);
  state.liveSpeakers.delete(key);
  const host = state.roomAgentId?.trim();
  // Unlabeled and stamped host share one live bit — clear both together.
  if (!key) {
    if (host) state.liveSpeakers.delete(host);
  } else if (host && key === host) {
    state.liveSpeakers.delete("");
  }
}

export function clearAllLiveSpeakers(state: SessionStreamState): void {
  state.liveSpeakers.clear();
}

export function getOrCreate(sessionId: string): SessionStreamState {
  let state = sessionStates.get(sessionId);
  if (!state) {
    state = {
      sessionKey: sessionId,
      messages: [],
      historyEpoch: ++chatStoreMut.nextHistoryEpoch,
      isStreaming: false,
      thinkingStartedAt: null,
      runUsage: null,
      contextUsage: null,
      abortController: null,
      streamMsg: "",
      streamId: "",
      streamBlockType: "",
      toolCallIdIndex: {},
      historyHasMore: false,
      historyNextOffset: 0,
      historyLoadingMore: false,
      historyHydrated: false,
      historyStale: false,
      pendingPlanPath: null,
      _snapshot: EMPTY_SNAPSHOT,
      roomAgentId: undefined,
      isTeamRoom: false,
      liveSpeakers: new Set(),
      activeTurnId: null,
      activeTurnUserId: null,
      pendingSteers: [],
    };
    sessionStates.set(sessionId, state);
  }
  if (!state.sessionKey || !sessionId.startsWith("__")) {
    state.sessionKey = sessionId;
  }
  if (!state.pendingSteers) state.pendingSteers = [];
  return state;
}

/**
 * Token / reasoning paints. A fast stream used to call React on every
 * fragment and starve in-flight fetches (expert profile, context usage).
 * The snapshot stays current immediately; listeners flush on this interval.
 */
const STREAM_PAINT_MS = 50;

const streamPaintTimers = new Map<
  SessionStreamState,
  ReturnType<typeof setTimeout>
>();

export function cancelStreamPaint(state: SessionStreamState): void {
  const timer = streamPaintTimers.get(state);
  if (timer === undefined) return;
  clearTimeout(timer);
  streamPaintTimers.delete(state);
}

function publish(state: SessionStreamState): void {
  const keys: string[] = [];
  for (const [k, s] of sessionStates) {
    if (s === state) keys.push(k);
  }
  if (keys.length === 0 && state.sessionKey) keys.push(state.sessionKey);
  if (keys.length === 0) return;
  chatSnapshotsStore.setState((prev) => {
    const next = { ...prev.snapshots };
    for (const k of keys) next[k] = state._snapshot;
    return { snapshots: next };
  });
}

function rememberInflight(state: SessionStreamState): void {
  const sessionId = state.sessionKey || "";
  if (!sessionId || sessionId.startsWith("__")) return;
  const live =
    state.isStreaming ||
    state.liveSpeakers.size > 0 ||
    state.messages.some((message) => message.status === "streaming");
  const tail = inFlightTail(state.messages);
  if (live) {
    scheduleInflightTail(sessionId, tail);
    return;
  }
  if (state.messages.some((m) => m.localPending)) {
    flushInflightTail(sessionId, tail);
  }
}

export function notify(state: SessionStreamState) {
  // Rebuild the snapshot reference so Zustand subscribers see the change.
  cancelStreamPaint(state);
  state._snapshot = buildSnapshot(state);
  rememberInflight(state);
  publish(state);
}

/** Coalesce high-frequency stream fragments onto one paint. */
export function notifyStreamingPaint(state: SessionStreamState): void {
  state._snapshot = buildSnapshot(state);
  rememberInflight(state);
  if (streamPaintTimers.has(state)) return;
  streamPaintTimers.set(
    state,
    setTimeout(() => {
      streamPaintTimers.delete(state);
      publish(state);
    }, STREAM_PAINT_MS),
  );
}

export function chunkPaintsImmediately(type: string): boolean {
  return (
    type !== "token" &&
    type !== "reasoning" &&
    type !== "usage" &&
    type !== "state_update" &&
    type !== "state_snapshot"
  );
}

/** Team rooms whose sidebar "in progress" badge was cleared for a member. */
const delegatedHostWork = new Set<string>();

/** True after a teammate started speaking, until the next host turn. */
export function hostWorkDelegated(sessionId: string): boolean {
  return delegatedHostWork.has(sessionId);
}

export function releaseHostWorkBadge(sessionId: string): void {
  if (!sessionId || delegatedHostWork.has(sessionId)) return;
  delegatedHostWork.add(sessionId);
  // The host graph can stay open for the whole managed job. The session
  // badge should follow the member, not keep saying the host is in progress.
  emitStreamEvent({ kind: "streamEnd", sessionId });
}

export function beginStream(
  state: SessionStreamState,
  sessionId: string,
): void {
  const resumeBadge = delegatedHostWork.delete(sessionId);
  clearAllLiveSpeakers(state);
  state.thinkingStartedAt = Date.now();
  state.isStreaming = true;
  touchStreamActivity(sessionId);
  if (resumeBadge) emitStreamEvent({ kind: "streamStart", sessionId });
}

export function clearStreamingFlags(
  state: SessionStreamState,
  opts?: { keepSteer?: boolean },
): void {
  // Do not clear liveSpeakers — team members may keep generating after the
  // host turn unlocks the composer; process panels key off liveSpeakers.
  state.isStreaming = false;
  state.thinkingStartedAt = null;
  if (opts?.keepSteer) return;
  state.activeTurnId = null;
  // Team members and the host wrap-up keep talking after the host turn ends.
  if (!state.isTeamRoom) state.activeTurnUserId = null;
  state.pendingSteers = [];
}

// ── Live WebSocket bookkeeping (used by cancel / attach / send) ────────────

const CHAT_WS_PING_MS = 25_000;

export function startSocketPing(live: LiveSocket): void {
  if (live.pingTimer != null) return;
  live.pingTimer = setInterval(() => {
    if (live.ws.readyState !== WebSocket.OPEN) return;
    try {
      live.ws.send(JSON.stringify({ type: "ping" }));
    } catch {
      // ignore
    }
  }, CHAT_WS_PING_MS);
}

export function stopSocketPing(live: LiveSocket): void {
  if (live.pingTimer == null) return;
  clearInterval(live.pingTimer);
  live.pingTimer = undefined;
}

export function isLiveSocketOpen(sessionId: string): boolean {
  const live = liveSockets.get(sessionId);
  if (!live) return false;
  return (
    live.ws.readyState === WebSocket.OPEN ||
    live.ws.readyState === WebSocket.CONNECTING
  );
}

/** True when this session currently owns an open/connecting chat WebSocket. */
export function hasLiveSocket(sessionId: string): boolean {
  if (isLiveSocketOpen(sessionId)) return true;
  if (!sessionId || sessionId === "__empty__" || sessionId === "__default__") {
    return false;
  }
  for (const [key, live] of liveSockets) {
    if (live.threadId === sessionId && isLiveSocketOpen(key)) return true;
  }
  return false;
}

export function clearStreamWatchdog(sessionId: string): void {
  const timer = streamWatchdogs.get(sessionId);
  if (timer !== undefined) {
    clearTimeout(timer);
    streamWatchdogs.delete(sessionId);
  }
}

export function touchStreamActivity(sessionId: string): void {
  streamActivityAt.set(sessionId, Date.now());
  armStreamWatchdog(sessionId);
}

export function clearStreamActivity(sessionId: string): void {
  clearStreamWatchdog(sessionId);
  streamActivityAt.delete(sessionId);
}

/**
 * If isStreaming sticks without a live socket past the grace window, seal so
 * overscroll-refresh / free-scroll UX recover. Open sockets (long tools) skip.
 */
function armStreamWatchdog(sessionId: string): void {
  clearStreamWatchdog(sessionId);
  streamWatchdogs.set(
    sessionId,
    setTimeout(() => {
      streamWatchdogs.delete(sessionId);
      const state = sessionStates.get(sessionId);
      if (!state) return;
      if (
        !shouldForceSealStream({
          isStreaming: state.isStreaming,
          hasLiveSocket: isLiveSocketOpen(sessionId),
          lastActivityAt: streamActivityAt.get(sessionId) ?? null,
          now: Date.now(),
          staleWithoutSocketMs: STREAM_STALE_WITHOUT_SOCKET_MS,
          sessionFocused: isSessionFocused(sessionId),
        })
      ) {
        // Still streaming with a socket, within grace, or unfocused — re-check later.
        if (state.isStreaming && isSessionFocused(sessionId)) {
          armStreamWatchdog(sessionId);
        }
        return;
      }
      // Seal sticky stream without cancelling a server turn (no socket).
      clearStreamingFlags(state);
      state.streamMsg = "";
      state.streamId = "";
      state.streamBlockType = "";
      sealInFlightAssistantMessages(state);
      clearStreamActivity(sessionId);
      notify(state);
      emitStreamEvent({ kind: "streamEnd", sessionId });
    }, STREAM_STALE_WITHOUT_SOCKET_MS),
  );
}
