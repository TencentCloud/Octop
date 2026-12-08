import type { TurnOutcome } from "../../../api/modules/octopThreads";
/**
 * Module-level chat store that survives React component unmount/remount cycles.
 *
 * Key idea: WebSocket streams and accumulated messages live *outside* React.
 * Components subscribe to updates and get the latest snapshot on mount.
 * When the user navigates away and comes back, the messages (including
 * any in-flight streaming content) are still available.
 */

import { getApiUrl } from "../../../api/config";
import { getAuthToken } from "../../../api/request";
import type { TokenUsage } from "../../../api/types";
import { octopThreadsApi } from "../../../api/modules/octopThreads";
import { buildDashboardChatWsUrl } from "../../../api/modules/wsChat";
import { rewritePeerSpeakerId } from "../../../utils/remoteExpert";
import { generateId } from "../../../utils/messageParser";
import {
  parseDecisionNotice,
  type ChatAttachment,
  type ChatMessage,
  type SessionSnapshot,
  type SessionStreamState,
} from "./sseHelpers";
import {
  parseHarnessChunk,
  streamSpeakerId,
  type HarnessChunk,
  type ToolCallChunk,
  type UsageChunk,
} from "../../../utils/parseHarnessChunk";
import { isChatStreamError } from "../../../utils/chatStreamError";
import { parseToolExecutionFeedback } from "../../../utils/toolMediaBlocks";
import { buildUserMessageContent } from "../utils/chatAttachments";
import { localDirectoryForTurn } from "../localExecution";
import { hasPendingHitl } from "../utils/pendingHitl";
import { isPlaceholderToolName, preferToolName } from "./toolDisplayNames";
import { sealPriorStreamingAssistants as sealPriorStreamingAssistantsMessages } from "./sealPriorStreamingAssistants";
import {
  findSpeakerTextToContinue,
  isRoomHostSpeaker,
  sameStreamingSpeaker,
  speakerTurnWasInterrupted,
} from "../utils/messageGrouping";
import { turnStatusAction } from "./turnStatusGate";
import { mergePatchedToolOutput } from "../../../plugins/toolRenderers/parseToolOutput";
import {
  isAskHitl,
  normalizeHitlRequest,
  parseActionArgs,
} from "../../../api/types/hitl";
import {
  isPausedAskTool,
  promoteAskUserToolMessage,
} from "../utils/pendingHitl";
import { trackLocalTurn } from "./completedLocalTurn";
import { frameBelongsToThread } from "./frameThread";
import { inFlightTail, preferLocalTranscript } from "../utils/mergeHistoryTail";
import { clipThreadTitle } from "../utils/threadTitle";
import {
  clearInflightTail,
  flushInflightTail,
  moveInflightTail,
  scheduleInflightTail,
} from "../utils/inflightTranscriptCache";
import {
  MAX_STREAM_RESUME_ATTEMPTS,
  STREAM_STALE_WITHOUT_SOCKET_MS,
  shouldEmitStreamResumeNotice,
  shouldForceSealStream,
  shouldResumeStreamAfterClose,
} from "./wsResumeGate";

function speakerMatchesFinalize(
  messageSpeaker: string | undefined,
  incomingSpeaker: string | undefined,
  hostId?: string,
  teamRoom = false,
): boolean {
  if (!(incomingSpeaker || "").trim()) {
    return isRoomHostSpeaker(messageSpeaker, hostId);
  }
  return sameStreamingSpeaker(
    messageSpeaker,
    incomingSpeaker,
    hostId,
    teamRoom,
  );
}

function continueTokenOpts(state: SessionStreamState): {
  continueThroughTools?: string[];
  teamRoom: boolean;
} {
  const teamRoom = Boolean(state.isTeamRoom);
  return teamRoom
    ? { continueThroughTools: ["ask_agent"], teamRoom }
    : { teamRoom };
}

// ── Focused chat session (reconnect thrash only for the visible tab) ──────

let focusedChatSessionId: string | null = null;

/** Tell the store which chat thread the UI is currently showing. */
export function setFocusedChatSession(sessionId: string | null): void {
  const next = sessionId && sessionId !== "__empty__" ? sessionId : null;
  const prev = focusedChatSessionId;
  focusedChatSessionId = next;
  if (prev && prev !== next) {
    const prevState = sessionStates.get(prev);
    if (
      prevState &&
      (prevState.isStreaming ||
        prevState.messages.some((message) => message.status === "streaming") ||
        prevState.messages.some((m) => m.localPending))
    ) {
      flushInflightTail(prev, inFlightTail(prevState.messages));
    }
    // Listen sockets stay open after a turn so late team replies can land.
    // Leaving the room drops that idle bind; an in-flight turn keeps resume.
    if (!prevState?.isStreaming) {
      closeLiveSocket(prev, { intentional: true });
    }
  }
  if (next && next !== prev) {
    void rebindFocusedSessionIfNeeded(next);
  }
}

export function getFocusedChatSession(): string | null {
  return focusedChatSessionId;
}

function isSessionFocused(sessionId: string): boolean {
  // Unset focus (unit tests / before first paint) → treat as focused.
  if (focusedChatSessionId == null) return true;
  return focusedChatSessionId === sessionId;
}

async function rebindFocusedSessionIfNeeded(sessionId: string): Promise<void> {
  const state = sessionStates.get(sessionId);
  if (!state?.isStreaming) return;
  if (isLiveSocketOpen(sessionId)) return;
  const liveMeta = pendingResumeBySession.get(sessionId);
  if (liveMeta) {
    pendingResumeBySession.delete(sessionId);
    void attachThread(
      sessionId,
      liveMeta.agentId,
      liveMeta.threadId,
      liveMeta.onStreamEnd,
      liveMeta.resumeAttempt,
      liveMeta.opts,
    );
    return;
  }
  // isStreaming sticky without pending meta — caller may still attach via loadHistory
}

/** Sessions that dropped while unfocused; re-attach when the tab is shown again. */
const pendingResumeBySession = new Map<
  string,
  {
    agentId: string;
    threadId: string;
    onStreamEnd?: () => void;
    resumeAttempt: number;
    opts?: { afterUnexpectedDrop?: boolean };
  }
>();

/** Try to open the dashboard chat WebSocket; null if construction fails. */
function tryOpenDashboardWs(agentId: string): WebSocket | null {
  try {
    return new WebSocket(buildDashboardChatWsUrl(agentId));
  } catch {
    return null;
  }
}

function sealInFlightAssistantMessages(state: SessionStreamState): void {
  state.messages = state.messages.map((m) =>
    m.status === "streaming" ? { ...m, status: "done" as const } : m,
  );
  clearAllLiveSpeakers(state);
}

/** A scheduled run finished. Seal a leftover stream and clear the sidebar badge. */
export function settleIdleCronTurn(sessionId: string): void {
  if (!sessionId || sessionId === "__empty__") return;
  const state = sessionStates.get(sessionId);
  if (state && (state.isStreaming || hasStreamingMessages(state))) {
    clearStreamingFlags(state);
    sealInFlightAssistantMessages(state);
    clearStreamActivity(sessionId);
    state.streamMsg = "";
    state.streamId = "";
    state.streamBlockType = "";
    notify(state);
    emitStreamEvent({ kind: "streamEnd", sessionId });
  }
  emitSessionEvent({ kind: "turnSettled", sessionId });
}

// ── Pending prefill text ──────────────────────────────────────────────────
// Set by external pages (e.g. cron-jobs suggestions) before navigating to
// /chat so the Chat input can be pre-populated reliably without relying on
// React Router location.state, which can be unreliable across mounts.
let _pendingPrefillText = "";

/** Enqueue a text to be pre-filled into the chat input on the next Chat mount. */
export function setPendingPrefillText(text: string): void {
  _pendingPrefillText = text;
}

/** Consume the pending prefill text (clears it after reading). */
export function consumePendingPrefillText(): string {
  const val = _pendingPrefillText;
  _pendingPrefillText = "";
  return val;
}

let _pendingPrefillAttachments: ChatAttachment[] = [];

/** Enqueue attachments to restore in the composer on the next Chat mount / thread switch. */
export function setPendingPrefillAttachments(
  attachments: ChatAttachment[],
): void {
  _pendingPrefillAttachments = attachments.map((attachment) => ({
    ...attachment,
  }));
}

/** Consume pending prefill attachments (clears after reading). */
export function consumePendingPrefillAttachments(): ChatAttachment[] {
  const val = _pendingPrefillAttachments;
  _pendingPrefillAttachments = [];
  return val.map((attachment) => ({ ...attachment }));
}

// ── Composer draft (sessionStorage) ───────────────────────────────────────
// Survives navigating away from /chat and back; keyed per agent + thread.

const DRAFT_STORAGE_PREFIX = "octop:chat-draft:";

function draftStorageKey(
  agentId: string,
  threadId: string | null | undefined,
): string {
  return `${DRAFT_STORAGE_PREFIX}${agentId}:${threadId ?? "__new__"}`;
}

/** Read a saved composer draft for *(agentId, threadId)*. */
export function readInputDraft(
  agentId: string | null | undefined,
  threadId: string | null | undefined,
): string {
  if (!agentId) return "";
  try {
    return sessionStorage.getItem(draftStorageKey(agentId, threadId)) ?? "";
  } catch {
    return "";
  }
}

/** Persist or clear the composer draft for *(agentId, threadId)*. */
export function writeInputDraft(
  agentId: string | null | undefined,
  threadId: string | null | undefined,
  text: string,
): void {
  if (!agentId) return;
  try {
    const key = draftStorageKey(agentId, threadId);
    if (text) sessionStorage.setItem(key, text);
    else sessionStorage.removeItem(key);
  } catch {
    // sessionStorage unavailable or quota exceeded
  }
}

// ── Re-export types so external consumers don't need changes ──────────────
export type {
  ChatAttachment,
  ChatMessage,
  HitlActionRequest,
  HitlRequestData,
  SessionSnapshot,
  SessionStreamState,
  ToolCallData,
  UserComposerContext,
} from "./sseHelpers";

/** Default snapshot for sessions that don't exist yet. Stable reference. */
const EMPTY_SNAPSHOT: SessionSnapshot = Object.freeze({
  messages: [],
  isStreaming: false,
  thinkingStartedAt: null,
  runUsage: null,
  contextUsage: null,
  historyHasMore: false,
  historyLoadingMore: false,
  historyNextOffset: 0,
  historyHydrated: false,
  pendingPlanPath: null,
  liveSpeakers: [] as string[],
  activeTurnId: null,
});

const sessionStates = new Map<string, SessionStreamState>();
let nextHistoryEpoch = 0;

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
/** Per-call samples let reconnects replace replayed usage instead of double-counting. */
const usageSamplesByState = new WeakMap<
  SessionStreamState,
  Map<string, UsageChunk["usage"]>
>();

// ── Tool / stream event hooks (for cross-module bridging) ──
export type ToolEventKind = "toolStart" | "toolDone";
export interface ToolEvent {
  kind: ToolEventKind;
  sessionId: string;
  toolName: string;
  toolId: string;
}
export type StreamEventKind = "streamStart" | "streamEnd" | "streamResume";
export interface StreamEvent {
  kind: StreamEventKind;
  sessionId: string;
}
export type SlashActionEvent = {
  action: string;
  agent_id?: string;
  sessionId?: string;
  mode?: string;
};
type ToolEventListener = (event: ToolEvent) => void;
type StreamEventListener = (event: StreamEvent) => void;
type SlashActionListener = (event: SlashActionEvent) => void;
const toolEventListeners = new Set<ToolEventListener>();
const streamEventListeners = new Set<StreamEventListener>();
const slashActionListeners = new Set<SlashActionListener>();

/** Register a listener for tool call start/done events. Returns unsubscribe fn. */
export function onToolEvent(listener: ToolEventListener): () => void {
  toolEventListeners.add(listener);
  return () => {
    toolEventListeners.delete(listener);
  };
}

/** Register a listener for stream start/end events. Returns unsubscribe fn. */
export function onStreamEvent(listener: StreamEventListener): () => void {
  streamEventListeners.add(listener);
  return () => {
    streamEventListeners.delete(listener);
  };
}

/** Register a listener for slash_action events (e.g. switch_agent). */
export function onSlashAction(listener: SlashActionListener): () => void {
  slashActionListeners.add(listener);
  return () => {
    slashActionListeners.delete(listener);
  };
}

export function emitToolEvent(event: ToolEvent) {
  for (const fn of toolEventListeners) {
    try {
      fn(event);
    } catch {
      /* ignore */
    }
  }
}

function emitStreamEvent(event: StreamEvent) {
  for (const fn of streamEventListeners) {
    try {
      fn(event);
    } catch {
      /* ignore */
    }
  }
}

function emitSlashAction(event: SlashActionEvent) {
  for (const fn of slashActionListeners) {
    try {
      fn(event);
    } catch {
      /* ignore */
    }
  }
}

// Session lifecycle events (e.g. deletion) for cross-module bridging.
export type SessionEventKind =
  | "sessionDeleted"
  | "sessionsChanged"
  | "sessionRenamed"
  | "turnSettled";
export interface SessionEvent {
  lastTurn?: TurnOutcome;
  kind: SessionEventKind;
  sessionId: string;
  /** Owning agent, when the event comes from a server push. */
  agentId?: string;
  /** New thread title from a ``thread_title`` frame. */
  title?: string;
  /** Local clipped question shown until the server title arrives. */
  provisional?: boolean;
}
type SessionEventListener = (event: SessionEvent) => void;
const sessionEventListeners = new Set<SessionEventListener>();

/** Register a listener for session lifecycle events. Returns unsubscribe fn. */
export function onSessionEvent(listener: SessionEventListener): () => void {
  sessionEventListeners.add(listener);
  return () => {
    sessionEventListeners.delete(listener);
  };
}

export function emitSessionEvent(event: SessionEvent) {
  for (const fn of sessionEventListeners) {
    try {
      fn(event);
    } catch {
      /* ignore */
    }
  }
}

function applyThreadTitleFrame(data: Record<string, unknown>): boolean {
  if (data.type !== "thread_title") return false;
  const title = typeof data.title === "string" ? data.title.trim() : "";
  const threadId =
    typeof data.thread_id === "string" ? data.thread_id.trim() : "";
  const agentId = typeof data.agent_id === "string" ? data.agent_id.trim() : "";
  if (title && threadId) {
    emitSessionEvent({
      kind: "sessionRenamed",
      sessionId: threadId,
      title,
      ...(agentId ? { agentId } : {}),
    });
  }
  return true;
}

const TITLE_SETTLE_DELAYS_MS = [1000, 2000, 4000, 8000];

/** Read the stored title after the socket that carried the turn has closed. */
function settleGeneratedTitle(agentId: string, threadId: string): void {
  if (!agentId || !threadId || threadId.startsWith("__")) return;
  void (async () => {
    for (const delay of TITLE_SETTLE_DELAYS_MS) {
      await new Promise((resolve) => setTimeout(resolve, delay));
      try {
        const rows = await octopThreadsApi.list(agentId, 50);
        const title = rows
          .find((row) => row.thread_id === threadId)
          ?.title?.trim();
        if (!title) continue;
        emitSessionEvent({
          kind: "sessionRenamed",
          sessionId: threadId,
          agentId,
          title,
        });
        return;
      } catch {
        // The next attempt still covers a title that lands after this miss.
      }
    }
  })();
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
function markSpeakerLive(state: SessionStreamState, speaker?: string): void {
  const key = speakerLiveKey(speaker);
  state.liveSpeakers.add(key);
  // Unlabeled host frames also light up the room id so stamped host groups match.
  if (!key) {
    const host = state.roomAgentId?.trim();
    if (host) state.liveSpeakers.add(host);
  }
}

function clearSpeakerLive(state: SessionStreamState, speaker?: string): void {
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

function clearAllLiveSpeakers(state: SessionStreamState): void {
  state.liveSpeakers.clear();
}

function getOrCreate(sessionId: string): SessionStreamState {
  let state = sessionStates.get(sessionId);
  if (!state) {
    state = {
      sessionKey: sessionId,
      messages: [],
      historyEpoch: ++nextHistoryEpoch,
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
      listeners: new Set(),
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

function cancelStreamPaint(state: SessionStreamState): void {
  const timer = streamPaintTimers.get(state);
  if (timer === undefined) return;
  clearTimeout(timer);
  streamPaintTimers.delete(state);
}

function publish(state: SessionStreamState): void {
  for (const fn of state.listeners) {
    try {
      fn();
    } catch {
      /* ignore */
    }
  }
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

function notify(state: SessionStreamState) {
  // Rebuild the snapshot reference so useSyncExternalStore sees the change.
  cancelStreamPaint(state);
  state._snapshot = buildSnapshot(state);
  rememberInflight(state);
  publish(state);
}

/** Coalesce high-frequency stream fragments onto one paint. */
function notifyStreamingPaint(state: SessionStreamState): void {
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

function chunkPaintsImmediately(type: string): boolean {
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

function releaseHostWorkBadge(sessionId: string): void {
  if (!sessionId || delegatedHostWork.has(sessionId)) return;
  delegatedHostWork.add(sessionId);
  // The host graph can stay open for the whole managed job. The session
  // badge should follow the member, not keep saying the host is in progress.
  emitStreamEvent({ kind: "streamEnd", sessionId });
}

function beginStream(state: SessionStreamState, sessionId: string): void {
  const resumeBadge = delegatedHostWork.delete(sessionId);
  clearAllLiveSpeakers(state);
  state.thinkingStartedAt = Date.now();
  state.isStreaming = true;
  touchStreamActivity(sessionId);
  if (resumeBadge) emitStreamEvent({ kind: "streamStart", sessionId });
}

function clearStreamingFlags(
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

type LiveSocket = {
  ws: WebSocket;
  agentId: string;
  threadId: string;
  /**
   * Socket was closed on purpose (replace / done / user stop). Unexpected drop
   * is false so auto-resume can re-subscribe.
   */
  intentionalClose: boolean;
  /**
   * User hit stop (or cancelStream). Distinct from intentional socket *replace*
   * while the server turn should keep running.
   */
  userCancelled: boolean;
  /** Subscribe-only socket — replacing it must not send `cancel` to the host. */
  listenOnly?: boolean;
  pingTimer?: ReturnType<typeof setInterval>;
};

function startSocketPing(live: LiveSocket): void {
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

function stopSocketPing(live: LiveSocket): void {
  if (live.pingTimer == null) return;
  clearInterval(live.pingTimer);
  live.pingTimer = undefined;
}

const liveSockets = new Map<string, LiveSocket>();

/** Last stream-related activity (chunk / open / status) for sticky seals. */
const streamActivityAt = new Map<string, number>();
const streamWatchdogs = new Map<string, ReturnType<typeof setTimeout>>();

function isLiveSocketOpen(sessionId: string): boolean {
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

function clearStreamWatchdog(sessionId: string): void {
  const timer = streamWatchdogs.get(sessionId);
  if (timer !== undefined) {
    clearTimeout(timer);
    streamWatchdogs.delete(sessionId);
  }
}

function touchStreamActivity(sessionId: string): void {
  streamActivityAt.set(sessionId, Date.now());
  armStreamWatchdog(sessionId);
}

function clearStreamActivity(sessionId: string): void {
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

// ── Public API ────────────────────────────────────────────────────────────

/** Subscribe to state changes for a session. Returns unsubscribe fn. */
export function subscribe(sessionId: string, listener: () => void): () => void {
  const state = getOrCreate(sessionId);
  state.listeners.add(listener);
  return () => {
    state.listeners.delete(listener);
  };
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
  const uniqueOlder = dedupePrependMessages(older, state.messages);
  if (uniqueOlder.length > 0) {
    state.messages = [...uniqueOlder, ...state.messages];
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
  state.historyEpoch = ++nextHistoryEpoch;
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
  state.historyEpoch = ++nextHistoryEpoch;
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

function clearLiveSocket(sessionId: string, ws?: WebSocket): void {
  const live = liveSockets.get(sessionId);
  if (!live) return;
  if (ws && live.ws !== ws) return;
  stopSocketPing(live);
  liveSockets.delete(sessionId);
}

function sendCancelFrame(ws: WebSocket, threadId: string): void {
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
      `/agents/${encodeURIComponent(agentId)}/threads/${encodeURIComponent(
        threadId,
      )}/cancel`,
    ),
    { method: "POST", headers, keepalive: true },
  ).catch(() => {
    // Stop is best-effort: the local turn is already sealed.
  });
}

function closeLiveSocket(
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
    emitStreamEvent({ kind: "streamEnd", sessionId: id });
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
    if (focusedChatSessionId === oldId) {
      focusedChatSessionId = newId;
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

// ── Harness chunk → state transitions ─────────────────────────────────────

function updateContextUsageFromChunk(
  state: SessionStreamState,
  chunk: { data: unknown },
): void {
  const data = chunk.data;
  if (!data || typeof data !== "object" || Array.isArray(data)) return;
  const messages = (data as { messages?: unknown[] }).messages;
  if (!Array.isArray(messages) || messages.length === 0) return;

  const last = messages[messages.length - 1] as Record<string, unknown>;
  const usageMeta = last.usage_metadata;
  if (!usageMeta || typeof usageMeta !== "object" || Array.isArray(usageMeta))
    return;

  const meta = usageMeta as Record<string, unknown>;
  const input =
    typeof meta.input_tokens === "number"
      ? meta.input_tokens
      : typeof meta.prompt_tokens === "number"
      ? meta.prompt_tokens
      : null;
  if (input !== null && input > 0) {
    state.contextUsage = { input_tokens: input };
  }
  attachDecisionSaved(state, messages);
}

function decisionSavedOnMessage(message: Record<string, unknown>): number {
  const kwargs = message.additional_kwargs;
  if (!kwargs || typeof kwargs !== "object" || Array.isArray(kwargs)) return 0;
  const ctx = (kwargs as Record<string, unknown>).context_usage;
  if (!ctx || typeof ctx !== "object" || Array.isArray(ctx)) return 0;
  return usageCount((ctx as Record<string, unknown>).decision_saved);
}

function attachDecisionSaved(
  state: SessionStreamState,
  messages: unknown[],
): void {
  const samples = usageSamplesByState.get(state);
  if (!samples) return;
  let changed = false;
  for (const item of messages) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const message = item as Record<string, unknown>;
    const saved = decisionSavedOnMessage(message);
    const id = typeof message.id === "string" ? message.id : "";
    if (saved <= 0 || !id || !samples.has(id)) continue;
    const current = samples.get(id);
    if (!current || usageCount(current.decision_saved) === saved) continue;
    samples.set(id, { ...current, decision_saved: saved });
    changed = true;
  }
  if (!changed || !state.runUsage) return;
  let total = 0;
  for (const sample of samples.values()) {
    total += usageCount(sample.decision_saved);
  }
  state.runUsage = { ...state.runUsage, decision_saved: total };
}

function usageCount(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : 0;
}

function applyUsageChunk(state: SessionStreamState, chunk: UsageChunk): void {
  if (chunk.call_id) {
    let samples = usageSamplesByState.get(state);
    if (!samples) {
      samples = new Map();
      usageSamplesByState.set(state, samples);
    }
    const previousSample = samples.get(chunk.call_id);
    samples.set(chunk.call_id, {
      ...chunk.usage,
      decision_saved:
        usageCount(chunk.usage.decision_saved) ||
        usageCount(previousSample?.decision_saved),
    });
    const latestInput = usageCount(chunk.usage.input_tokens);
    state.runUsage = Array.from(samples.values()).reduce<TokenUsage>(
      (total, usage) => {
        const input = usageCount(usage.input_tokens);
        const output = usageCount(usage.output_tokens);
        return {
          input_tokens: usageCount(total.input_tokens) + input,
          uncached_input_tokens:
            usageCount(total.uncached_input_tokens) +
            usageCount(usage.uncached_input_tokens),
          cache_read_tokens:
            usageCount(total.cache_read_tokens) +
            usageCount(usage.cache_read_tokens),
          cache_write_tokens:
            usageCount(total.cache_write_tokens) +
            usageCount(usage.cache_write_tokens),
          output_tokens: usageCount(total.output_tokens) + output,
          reasoning_tokens:
            usageCount(total.reasoning_tokens) +
            usageCount(usage.reasoning_tokens),
          total_tokens:
            usageCount(total.total_tokens) +
            usageCount(usage.total_tokens || input + output),
          model_calls: usageCount(total.model_calls) + 1,
          decision_saved:
            usageCount(total.decision_saved) + usageCount(usage.decision_saved),
          last_input_tokens: latestInput,
          ...(typeof usage.model === "string" && usage.model.trim()
            ? { model: usage.model.trim() }
            : typeof total.model === "string" && total.model.trim()
            ? { model: total.model.trim() }
            : {}),
        };
      },
      {},
    );
    state.contextUsage = { input_tokens: latestInput };
    return;
  }

  const usage = chunk.usage;
  const input = usageCount(usage.input_tokens);
  const output = usageCount(usage.output_tokens);
  const previous = state.runUsage ?? {};
  state.runUsage = {
    input_tokens: usageCount(previous.input_tokens) + input,
    uncached_input_tokens:
      usageCount(previous.uncached_input_tokens) +
      usageCount(usage.uncached_input_tokens),
    cache_read_tokens:
      usageCount(previous.cache_read_tokens) +
      usageCount(usage.cache_read_tokens),
    cache_write_tokens:
      usageCount(previous.cache_write_tokens) +
      usageCount(usage.cache_write_tokens),
    output_tokens: usageCount(previous.output_tokens) + output,
    reasoning_tokens:
      usageCount(previous.reasoning_tokens) +
      usageCount(usage.reasoning_tokens),
    total_tokens:
      usageCount(previous.total_tokens) +
      usageCount(usage.total_tokens || input + output),
    model_calls: usageCount(previous.model_calls) + 1,
    decision_saved:
      usageCount(previous.decision_saved) + usageCount(usage.decision_saved),
    last_input_tokens: input,
    ...(typeof usage.model === "string" && usage.model.trim()
      ? { model: usage.model.trim() }
      : typeof previous.model === "string" && previous.model.trim()
      ? { model: previous.model.trim() }
      : {}),
  };
  state.contextUsage = { input_tokens: input };
}

function chunkSpeakerId(
  chunk: { agent_id?: unknown } | object,
  hostAgentId?: string,
): string | undefined {
  return rewritePeerSpeakerId(hostAgentId, streamSpeakerId(chunk));
}

function hasStreamingMessages(state: SessionStreamState): boolean {
  return state.messages.some((m) => m.status === "streaming");
}

function isHostTurnTerminal(
  data: {
    type?: unknown;
    agent_id?: unknown;
  },
  hostAgentId?: string,
  activeTurnId?: string | null,
): boolean {
  // Logical mid-turn steer turn ends only on turn.ended (issue #1300).
  // Intermediate harness ``done`` must NOT close the live socket or the
  // Dashboard misses drain continuation + falsely flushes the local queue.
  if (data.type === "turn.ended") return true;
  if (data.type === "error" || data.type === "hitl_required") return true;
  if (data.type !== "done") return false;
  if (activeTurnId) return false;
  const speaker = chunkSpeakerId(data, hostAgentId);
  if (!speaker) return true;
  const host = (hostAgentId || "").trim();
  // Room id not remembered yet — treat a stamped done as the 1:1 host.
  if (!host) return true;
  return speaker === host;
}

/** Persist whether this session is a team host room (listen-only / ask_agent). */
export function setSessionTeamRoom(sessionId: string, isTeam: boolean): void {
  getOrCreate(sessionId).isTeamRoom = isTeam;
}

/** Keep the dashboard socket after host ``turn.ended``.
 *
 * Team rooms need it for member replies. Bridge rooms need it even when the
 * shadow agent is not flagged ``kind: team``, because closing the socket
 * unlistens the peer before members flush.
 */
function keepRoomSocket(
  state: SessionStreamState,
  agentId?: string | null,
): boolean {
  if (state.isTeamRoom) return true;
  return Boolean(agentId?.startsWith("bridge:"));
}

function sessionHostAgentId(
  state: SessionStreamState,
  sessionId?: string,
): string | undefined {
  const fromState = state.roomAgentId?.trim();
  if (fromState) return fromState;
  if (!sessionId) return undefined;
  const fromSocket = liveSockets.get(sessionId)?.agentId?.trim();
  return fromSocket || undefined;
}

function rememberRoomAgent(
  state: SessionStreamState,
  agentId?: string | null,
): void {
  const id = agentId?.trim();
  if (id) state.roomAgentId = id;
}

function findLastToolMessageIndex(
  state: SessionStreamState,
  speaker?: string,
): number {
  const hostId = sessionHostAgentId(state);
  for (let i = state.messages.length - 1; i >= 0; i--) {
    const m = state.messages[i];
    if (
      m.role === "assistant" &&
      m.toolData &&
      sameStreamingSpeaker(
        m.speakerAgentId,
        speaker,
        hostId,
        Boolean(state.isTeamRoom),
      )
    ) {
      return i;
    }
  }
  return -1;
}

function handleHarnessChunk(
  state: SessionStreamState,
  chunk: HarnessChunk,
  sessionId?: string,
): void {
  const speaker = chunkSpeakerId(chunk, sessionHostAgentId(state, sessionId));
  if (sessionId && (state.isStreaming || speaker)) {
    touchStreamActivity(sessionId);
  }
  const hostId = sessionHostAgentId(state, sessionId) || "";
  if (
    sessionId &&
    state.isTeamRoom &&
    speaker &&
    speaker !== hostId &&
    (chunk.type === "token" ||
      chunk.type === "reasoning" ||
      chunk.type === "tool_call_chunk" ||
      chunk.type === "tool_result")
  ) {
    releaseHostWorkBadge(sessionId);
  }
  switch (chunk.type) {
    case "token": {
      const snapshot = Boolean(chunk.team_snapshot);
      const liveCatchup = snapshot && Boolean(chunk.team_live);
      // A finished snapshot is a complete wall copy. A live catchup is the
      // text already spoken when the page refreshes; the member is still talking.
      if (!snapshot || liveCatchup) markSpeakerLive(state, speaker);
      appendStreamingToken(
        state,
        chunk.content,
        speaker,
        snapshot,
        Boolean(chunk.team_wrapup),
        liveCatchup,
        chunkTurnId(chunk),
      );
      if (snapshot && !liveCatchup) clearSpeakerLive(state, speaker);
      break;
    }
    case "reasoning":
      markSpeakerLive(state, speaker);
      appendStreamingReasoning(
        state,
        chunk.content,
        speaker,
        chunkTurnId(chunk),
      );
      break;
    case "usage":
      applyUsageChunk(state, chunk);
      break;
    case "tool_call_chunk":
      markSpeakerLive(state, speaker);
      upsertToolCall(state, chunk, sessionId, speaker);
      break;
    case "tool_result":
      // Keep the speaker live across the tool→next-token gap.
      markSpeakerLive(state, speaker);
      closeToolCall(state, chunk.messages, sessionId, speaker);
      break;
    case "done":
      if (!chunk.team_wrapup) {
        const pending =
          typeof chunk.pending_plan_path === "string"
            ? chunk.pending_plan_path.trim()
            : "";
        state.pendingPlanPath = pending || null;
      }
      if (chunk.team_wrapup) {
        finalizeWrapupMessages(state, speaker);
        // The answer is on screen. Seal a member bubble whose done frame
        // never arrived, then drop the in-progress badge with it.
        state.messages = state.messages.map((message) =>
          message.status === "streaming"
            ? { ...message, status: "done" as const }
            : message,
        );
        clearAllLiveSpeakers(state);
        clearStreamingFlags(state);
        if (sessionId) {
          clearStreamActivity(sessionId);
          emitStreamEvent({ kind: "streamEnd", sessionId });
        }
        break;
      }
      if (chunk.hitl_paused === true) {
        // Another approval is waiting. Unlock the composer without dropping
        // parked steers or treating the resume as a finished turn.
        finalizeStreamingMessages(
          state,
          speaker,
          sessionHostAgentId(state, sessionId),
        );
        clearSpeakerLive(state, speaker);
        clearStreamingFlags(state, { keepSteer: true });
        if (sessionId) clearStreamActivity(sessionId);
        break;
      }
      finalizeStreamingMessages(
        state,
        speaker,
        sessionHostAgentId(state, sessionId),
      );
      if (typeof chunk.duration_ms === "number") {
        stampTurnDuration(state, chunk.duration_ms, speaker, sessionId);
      }
      clearSpeakerLive(state, speaker);
      // Host done seals the segment. When a logical steer turn is still
      // active, keep isStreaming / activeTurnId so 排队 stays available and
      // local follow-up flush does not race the server continuation.
      if (!speaker || (!hasStreamingMessages(state) && state.isStreaming)) {
        if (state.activeTurnId) {
          if (sessionId) touchStreamActivity(sessionId);
        } else {
          clearStreamingFlags(state);
          clearStreamActivity(sessionId ?? "");
        }
      }
      break;
    case "error":
      appendErrorBubble(
        state,
        chunk.message,
        chunk.error_code,
        chunk.error_details,
      );
      break;
    case "hitl_required":
      handleHitlRequired(state, chunk.request, speaker);
      break;
    case "slash_action":
      emitSlashAction({
        action: chunk.action,
        agent_id: chunk.agent_id,
        sessionId,
        mode: chunk.mode,
      });
      break;
    case "attachment": {
      const url = typeof chunk.url === "string" ? chunk.url : "";
      const previewUrl =
        typeof chunk.preview_url === "string" ? chunk.preview_url : url;
      const b64 = typeof chunk.data === "string" ? chunk.data : "";
      const mime =
        typeof chunk.mime_type === "string"
          ? chunk.mime_type
          : "application/octet-stream";
      const displayUrl =
        previewUrl || (b64 ? `data:${mime};base64,${b64}` : "");
      if (!displayUrl) break;
      const kindRaw = typeof chunk.kind === "string" ? chunk.kind : "file";
      const toolIdx = findLastToolMessageIndex(state, speaker);
      const textIdx = findSpeakerTextToContinue(
        state.messages,
        speaker,
        sessionHostAgentId(state, sessionId),
      );
      const targetIdx = toolIdx >= 0 ? toolIdx : textIdx;
      const attachment = {
        url: displayUrl,
        kind: (kindRaw === "image" ? "image" : "file") as "image" | "file",
        filename:
          typeof chunk.filename === "string" ? chunk.filename : undefined,
        mediaType: mime !== "application/octet-stream" ? mime : undefined,
      };
      if (targetIdx >= 0) {
        const target = state.messages[targetIdx];
        const attachments = [...(target.attachments || []), attachment];
        state.messages = [
          ...state.messages.slice(0, targetIdx),
          { ...target, attachments },
          ...state.messages.slice(targetIdx + 1),
        ];
      } else {
        state.messages = [
          ...state.messages,
          {
            id: generateId(),
            role: "assistant",
            content: "",
            attachments: [attachment],
            status: "streaming",
            timestamp: Date.now(),
            speakerAgentId: speaker,
          },
        ];
      }
      break;
    }
    case "state_update":
    case "state_snapshot":
      updateContextUsageFromChunk(state, chunk);
      break;
    case "custom":
      // Decision runs on the host model call and the frame has no speaker.
      // In a team room an unlabeled chip would sit on its own invisible turn.
      // A wrap-up evaluation is a new host turn, not a rewrite of the dispatch.
      applyDecisionNotice(
        state,
        chunk.data,
        speaker ||
          (state.isTeamRoom ? sessionHostAgentId(state, sessionId) : undefined),
        Boolean(chunk.team_wrapup),
      );
      break;
  }
  if (chunkPaintsImmediately(chunk.type)) notify(state);
  else notifyStreamingPaint(state);
}

/** Attach the latest decision result to this turn. One chip, updated in place. */
function applyDecisionNotice(
  state: SessionStreamState,
  data: unknown,
  speakerAgentId?: string,
  wrapup = false,
): void {
  const notice = parseDecisionNotice(data);
  if (!notice) return;
  const speaker = speakerAgentId?.trim() || undefined;
  const hostId = sessionHostAgentId(state);
  const teamRoom = Boolean(state.isTeamRoom);
  for (let index = state.messages.length - 1; index >= 0; index -= 1) {
    const message = state.messages[index];
    if (message.role === "user") break;
    if (message.role !== "assistant" || message.toolData || message.hitlData) {
      continue;
    }
    if (wrapup ? !message.teamWrapup : Boolean(message.teamWrapup)) continue;
    if (
      !sameStreamingSpeaker(message.speakerAgentId, speaker, hostId, teamRoom)
    ) {
      continue;
    }
    if (!message.decision) continue;
    state.messages = [
      ...state.messages.slice(0, index),
      { ...message, decision: notice },
      ...state.messages.slice(index + 1),
    ];
    return;
  }
  if (wrapup) {
    const wrapIdx = findWrapupTextToContinue(state.messages, speaker, hostId);
    if (wrapIdx >= 0) {
      const target = state.messages[wrapIdx];
      state.messages = [
        ...state.messages.slice(0, wrapIdx),
        { ...target, decision: notice },
        ...state.messages.slice(wrapIdx + 1),
      ];
      return;
    }
    markSpeakerLive(state, speaker);
    state.messages = [
      ...state.messages,
      {
        id: generateId(),
        role: "assistant",
        content: "",
        status: "streaming",
        timestamp: Date.now(),
        speakerAgentId: speaker,
        teamWrapup: true,
        decision: notice,
      },
    ];
    return;
  }
  const idx = findSpeakerTextToContinue(
    state.messages,
    speaker,
    hostId,
    continueTokenOpts(state),
  );
  if (idx >= 0) {
    const target = state.messages[idx];
    state.messages = [
      ...state.messages.slice(0, idx),
      { ...target, decision: notice },
      ...state.messages.slice(idx + 1),
    ];
    return;
  }
  markSpeakerLive(state, speaker);
  state.messages = [
    ...state.messages,
    {
      id: generateId(),
      role: "assistant",
      content: "",
      status: "streaming",
      timestamp: Date.now(),
      speakerAgentId: speaker,
      decision: notice,
    },
  ];
}

/** Apply one live harness frame (used by WS and unit tests). */
export function ingestHarnessChunk(
  sessionId: string,
  chunk: HarnessChunk,
  roomAgentId?: string,
): void {
  const state = getOrCreate(sessionId);
  rememberRoomAgent(state, roomAgentId);
  handleHarnessChunk(state, chunk, sessionId);
}

/** Seal same-speaker streaming text/thinking before opening a new bubble. */
function sealPriorStreamingAssistants(
  state: SessionStreamState,
  speaker?: string,
): void {
  const next = sealPriorStreamingAssistantsMessages(
    state.messages,
    speaker,
    sessionHostAgentId(state),
    Boolean(state.isTeamRoom),
  );
  if (next !== state.messages) state.messages = next;
}

function findWrapupTextToContinue(
  messages: ChatMessage[],
  speaker?: string,
  hostId?: string,
): number {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (message.role === "user") break;
    if (message.role !== "assistant" || message.toolData) continue;
    if (!message.teamWrapup) continue;
    if (!sameStreamingSpeaker(message.speakerAgentId, speaker, hostId, true))
      continue;
    return i;
  }
  return -1;
}

function appendToTextBubble(
  state: SessionStreamState,
  idx: number,
  content: string,
  forceStatus?: "done" | "streaming",
): void {
  const target = state.messages[idx];
  if (!target) return;
  const prev = target.content || "";
  if (prev && (content === prev || content.startsWith(prev))) {
    if (content === prev && !forceStatus) return;
    state.messages = [
      ...state.messages.slice(0, idx),
      {
        ...target,
        content,
        status: forceStatus ?? target.status,
      },
      ...state.messages.slice(idx + 1),
    ];
    return;
  }
  const nextContent = prev + content;
  const nextStatus =
    forceStatus ?? (target.status === "done" ? "streaming" : target.status);
  if (target.contentBlocks && target.contentBlocks.length > 0) {
    const blocks = [...target.contentBlocks];
    const lastBlock = blocks[blocks.length - 1];
    if (lastBlock.type === "text") {
      blocks[blocks.length - 1] = {
        ...lastBlock,
        content: lastBlock.content + content,
      };
    } else {
      blocks.push({ type: "text", content });
    }
    state.messages = [
      ...state.messages.slice(0, idx),
      {
        ...target,
        content: nextContent,
        contentBlocks: blocks,
        status: nextStatus,
      },
      ...state.messages.slice(idx + 1),
    ];
    return;
  }
  state.messages = [
    ...state.messages.slice(0, idx),
    { ...target, content: nextContent, status: nextStatus },
    ...state.messages.slice(idx + 1),
  ];
}

function chunkTurnId(chunk: object): string {
  const raw = (chunk as { turn_id?: unknown }).turn_id;
  return typeof raw === "string" ? raw.trim() : "";
}

/** A chunk with a turn id must not continue a bubble from another turn. */
function bubbleMatchesTurn(
  message: ChatMessage,
  turnId: string,
  activeTurnId: string | null | undefined,
): boolean {
  if (!turnId) return true;
  if (message.turnId) return message.turnId === turnId;
  if (message.status !== "streaming") return false;
  return !activeTurnId || activeTurnId === turnId;
}

function noteTurnOwner(
  state: SessionStreamState,
  userId: number | undefined,
): void {
  if (userId != null && userId > 0) state.activeTurnUserId = userId;
}

function noteTurnOwnerFromLatestUser(state: SessionStreamState): void {
  for (let i = state.messages.length - 1; i >= 0; i--) {
    const message = state.messages[i];
    if (message.role !== "user") continue;
    noteTurnOwner(state, message.author?.userId);
    return;
  }
}

/** Append a token fragment to the last streaming assistant text bubble,
 *  starting a new bubble if the last message is something else. */
function appendStreamingToken(
  state: SessionStreamState,
  content: string,
  speakerAgentId?: string,
  snapshot = false,
  wrapup = false,
  keepLive = false,
  turnId = "",
): void {
  if (!content) return;
  const speaker = speakerAgentId?.trim() || undefined;
  const hostId = sessionHostAgentId(state);
  if (wrapup) {
    const wrapIdx = findWrapupTextToContinue(state.messages, speaker, hostId);
    if (wrapIdx >= 0) {
      appendToTextBubble(
        state,
        wrapIdx,
        content,
        snapshot ? "done" : undefined,
      );
      return;
    }
    sealPriorStreamingAssistants(state, speaker);
    state.streamId = generateId();
    state.messages = [
      ...state.messages,
      {
        id: state.streamId,
        role: "assistant",
        content,
        status: snapshot && !keepLive ? "done" : "streaming",
        timestamp: Date.now(),
        speakerAgentId: speaker,
        teamWrapup: true,
        ...(turnId ? { turnId } : {}),
      },
    ];
    return;
  }
  const idx = findSpeakerTextToContinue(
    state.messages,
    speaker,
    hostId,
    snapshot
      ? { teamRoom: Boolean(state.isTeamRoom) }
      : continueTokenOpts(state),
  );
  const found = idx >= 0 ? state.messages[idx] : null;
  if (found && !bubbleMatchesTurn(found, turnId, state.activeTurnId)) {
    sealPriorStreamingAssistants(state, speaker);
    state.streamId = generateId();
    state.messages = [
      ...state.messages,
      {
        id: state.streamId,
        role: "assistant",
        content,
        status: snapshot && !keepLive ? "done" : "streaming",
        timestamp: Date.now(),
        speakerAgentId: speaker,
        ...(turnId ? { turnId } : {}),
      },
    ];
    return;
  }
  if (found && turnId && !found.turnId) found.turnId = turnId;
  const target = found;
  if (snapshot && target) {
    const prev = target.content || "";
    const sameTurn =
      content === prev || content.startsWith(prev) || prev.startsWith(content);
    if (!sameTurn && target.status === "done") {
      sealPriorStreamingAssistants(state, speaker);
      state.messages = [
        ...state.messages,
        {
          id: generateId(),
          role: "assistant",
          content,
          status: keepLive ? "streaming" : "done",
          timestamp: Date.now(),
          speakerAgentId: speaker,
          ...(turnId ? { turnId } : {}),
        },
      ];
      return;
    }
    const next = sameTurn
      ? content.startsWith(prev) || content === prev
        ? content
        : prev
      : content;
    const snapStatus = keepLive ? "streaming" : "done";
    if (next !== prev || target.status !== snapStatus) {
      state.messages = [
        ...state.messages.slice(0, idx),
        { ...target, content: next, status: snapStatus },
        ...state.messages.slice(idx + 1),
      ];
    }
    return;
  }
  if (snapshot) {
    sealPriorStreamingAssistants(state, speaker);
    state.messages = [
      ...state.messages,
      {
        id: generateId(),
        role: "assistant",
        content,
        status: keepLive ? "streaming" : "done",
        timestamp: Date.now(),
        speakerAgentId: speaker,
        ...(turnId ? { turnId } : {}),
      },
    ];
    return;
  }
  const isHost = isRoomHostSpeaker(speaker, hostId);
  const interrupted =
    isHost &&
    target != null &&
    idx >= 0 &&
    speakerTurnWasInterrupted(
      state.messages,
      idx,
      speaker,
      hostId,
      Boolean(state.isTeamRoom),
    );
  // Members already on the wall — later host text is a new turn (wrap-up).
  if (target && interrupted) {
    sealPriorStreamingAssistants(state, speaker);
    state.streamId = generateId();
    state.messages = [
      ...state.messages,
      {
        id: state.streamId,
        role: "assistant",
        content,
        status: "streaming",
        timestamp: Date.now(),
        speakerAgentId: speaker,
        ...(turnId ? { turnId } : {}),
      },
    ];
    return;
  }
  if (target) {
    const prev = target.content || "";
    // LangGraph may re-emit the completed AIMessage after incremental tokens.
    if (prev && (content === prev || content.startsWith(prev))) {
      if (content === prev && target.status === "streaming") return;
      state.messages = [
        ...state.messages.slice(0, idx),
        {
          ...target,
          content,
          status: target.status === "done" ? "streaming" : target.status,
        },
        ...state.messages.slice(idx + 1),
      ];
      return;
    }
    const nextContent = prev + content;
    const nextStatus = target.status === "done" ? "streaming" : target.status;
    if (target.contentBlocks && target.contentBlocks.length > 0) {
      const blocks = [...target.contentBlocks];
      const lastBlock = blocks[blocks.length - 1];
      if (lastBlock.type === "text") {
        blocks[blocks.length - 1] = {
          ...lastBlock,
          content: lastBlock.content + content,
        };
      } else {
        blocks.push({ type: "text", content });
      }
      state.messages = [
        ...state.messages.slice(0, idx),
        {
          ...target,
          content: nextContent,
          contentBlocks: blocks,
          status: nextStatus,
        },
        ...state.messages.slice(idx + 1),
      ];
      return;
    }
    state.messages = [
      ...state.messages.slice(0, idx),
      { ...target, content: nextContent, status: nextStatus },
      ...state.messages.slice(idx + 1),
    ];
    return;
  }
  sealPriorStreamingAssistants(state, speaker);
  state.streamId = generateId();
  state.messages = [
    ...state.messages,
    {
      id: state.streamId,
      role: "assistant",
      content,
      status: "streaming",
      timestamp: Date.now(),
      speakerAgentId: speaker,
      ...(turnId ? { turnId } : {}),
    },
  ];
}

/** Append a reasoning fragment as a thinking content block on the last
 *  streaming bubble (creating one if needed). Renderers that recognise
 *  contentBlocks will show it in a collapsible thinking panel. */
function appendStreamingReasoning(
  state: SessionStreamState,
  content: string,
  speakerAgentId?: string,
  turnId = "",
): void {
  if (!content) return;
  const speaker = speakerAgentId?.trim() || undefined;
  const lastIdx = findSpeakerTextToContinue(
    state.messages,
    speaker,
    sessionHostAgentId(state),
    continueTokenOpts(state),
  );
  const last = lastIdx >= 0 ? state.messages[lastIdx] : null;
  if (
    last &&
    last.role === "assistant" &&
    !last.toolData &&
    !bubbleMatchesTurn(last, turnId, state.activeTurnId)
  ) {
    sealPriorStreamingAssistants(state, speaker);
    const id = generateId();
    state.streamId = id;
    state.messages = [
      ...state.messages,
      {
        id,
        role: "assistant",
        content: "",
        contentBlocks: [{ type: "thinking", content }],
        status: "streaming",
        timestamp: Date.now(),
        speakerAgentId: speaker,
        ...(turnId ? { turnId } : {}),
      },
    ];
    return;
  }
  if (last && turnId && !last.turnId) last.turnId = turnId;
  if (last && last.role === "assistant" && !last.toolData) {
    const blocks = last.contentBlocks ? [...last.contentBlocks] : [];
    if (blocks.length > 0 && blocks[blocks.length - 1].type === "thinking") {
      const tail = blocks[blocks.length - 1];
      blocks[blocks.length - 1] = { ...tail, content: tail.content + content };
    } else {
      blocks.push({ type: "thinking", content });
    }
    const nextStatus = last.status === "done" ? "streaming" : last.status;
    state.messages = [
      ...state.messages.slice(0, lastIdx),
      {
        ...last,
        contentBlocks: blocks,
        status: nextStatus,
        speakerAgentId: speaker ?? last.speakerAgentId,
      },
      ...state.messages.slice(lastIdx + 1),
    ];
    return;
  }
  sealPriorStreamingAssistants(state, speaker);
  const id = generateId();
  state.streamId = id;
  state.messages = [
    ...state.messages,
    {
      id,
      role: "assistant",
      content: "",
      contentBlocks: [{ type: "thinking", content }],
      status: "streaming",
      timestamp: Date.now(),
      speakerAgentId: speaker,
      ...(turnId ? { turnId } : {}),
    },
  ];
}

/** Start or update a tool-call bubble. Prefer harness ``id`` over ``index`` so
 *  parallel tool calls do not share name/args. */
function toolIndexKey(index: number | undefined): string {
  return `idx-${index ?? 0}`;
}

function speakerToolKey(speaker: string | undefined, key: string): string {
  const prefix = (speaker || "").trim();
  return prefix ? `${prefix}::${key}` : key;
}

function resolveToolMessageId(
  state: SessionStreamState,
  chunk: ToolCallChunk,
  speaker?: string,
): string | undefined {
  const id = chunk.id?.trim() || undefined;
  if (id) {
    const byId = state.toolCallIdIndex[speakerToolKey(speaker, id)];
    if (byId) return byId;
  }

  const indexKey = speakerToolKey(speaker, toolIndexKey(chunk.index));
  const byIndex = state.toolCallIdIndex[indexKey];
  if (!byIndex) return undefined;

  if (id) {
    const existing = state.messages.find((m) => m.id === byIndex);
    const bound = existing?.toolData?.callId;
    if (bound && bound !== id && !bound.startsWith("idx-")) {
      return undefined;
    }
  }
  return byIndex;
}

function registerToolCallKeys(
  state: SessionStreamState,
  msgId: string,
  chunk: ToolCallChunk,
  speaker?: string,
): void {
  const id = chunk.id?.trim() || undefined;
  const indexKey = speakerToolKey(speaker, toolIndexKey(chunk.index));
  state.toolCallIdIndex[indexKey] = msgId;
  if (id) state.toolCallIdIndex[speakerToolKey(speaker, id)] = msgId;
}

function unregisterToolCallKeys(
  state: SessionStreamState,
  msgId: string,
): void {
  for (const [key, value] of Object.entries(state.toolCallIdIndex)) {
    if (value === msgId) delete state.toolCallIdIndex[key];
  }
}

function extractToolCallIdFromResult(messages: unknown[]): string | undefined {
  for (const raw of messages) {
    if (!raw || typeof raw !== "object") continue;
    const obj = raw as Record<string, unknown>;
    const tid = obj.tool_call_id ?? obj.toolCallId;
    if (typeof tid === "string" && tid.trim()) return tid.trim();
  }
  return undefined;
}

function upsertToolCall(
  state: SessionStreamState,
  chunk: ToolCallChunk,
  sessionId?: string,
  speaker?: string,
): void {
  const id = chunk.id?.trim() || undefined;
  const indexKey = toolIndexKey(chunk.index);
  const callId = id ?? indexKey;
  let existingMsgId = resolveToolMessageId(state, chunk, speaker);
  if (!existingMsgId && id) {
    const prior = state.messages.find((m) => m.toolData?.callId === id);
    if (prior) existingMsgId = prior.id;
  }
  if (existingMsgId) {
    const idx = state.messages.findIndex((m) => m.id === existingMsgId);
    if (idx >= 0) {
      const m = state.messages[idx];
      const prevArgs = m.toolData?.arguments ?? "";
      const nextArgs = prevArgs + (chunk.args ?? "");
      const nextName = preferToolName(chunk.name, m.toolData?.name);
      const nextDisplay = isPlaceholderToolName(chunk.name)
        ? m.toolData?.displayName
        : chunk.display_name || m.toolData?.displayName;
      const nextCallId =
        m.toolData?.callId?.startsWith("idx-") && id
          ? id
          : m.toolData?.callId ?? callId;
      state.messages = [
        ...state.messages.slice(0, idx),
        promoteAskUserToolMessage({
          ...m,
          speakerAgentId: speaker ?? m.speakerAgentId,
          toolData: {
            ...(m.toolData ?? {}),
            name: nextName,
            displayName: nextDisplay,
            callId: nextCallId,
            arguments: nextArgs,
          },
        }),
        ...state.messages.slice(idx + 1),
      ];
      registerToolCallKeys(state, existingMsgId, chunk, speaker);
    }
    return;
  }
  sealPriorStreamingAssistants(state, speaker);
  const msgId = generateId();
  registerToolCallKeys(state, msgId, chunk, speaker);
  state.messages = [
    ...state.messages,
    promoteAskUserToolMessage({
      id: msgId,
      role: "assistant",
      content: "",
      toolData: {
        name: chunk.name,
        displayName: chunk.display_name,
        callId,
        arguments: chunk.args ?? "",
      },
      status: "streaming",
      timestamp: Date.now(),
      speakerAgentId: speaker,
    }),
  ];
  emitToolEvent({
    kind: "toolStart",
    sessionId: sessionId ?? "",
    toolName: chunk.name ?? "",
    toolId: callId,
  });
}

/** Close the tool bubble that matches ``tool_call_id`` in the result, or the
 *  most recently opened streaming tool bubble as a fallback. */
function extractToolResultOutput(messages: unknown[]): string {
  const mediaTypes = new Set(["image", "file", "audio", "video"]);
  for (const raw of messages) {
    if (!raw || typeof raw !== "object") continue;
    const obj = raw as Record<string, unknown>;
    const content = obj.content;

    if (Array.isArray(content)) {
      const hasMedia = content.some(
        (part) =>
          part &&
          typeof part === "object" &&
          mediaTypes.has(String((part as Record<string, unknown>).type || "")),
      );
      if (hasMedia) {
        return JSON.stringify(content);
      }
      const textParts: string[] = [];
      for (const part of content) {
        if (
          part &&
          typeof part === "object" &&
          typeof (part as Record<string, unknown>).text === "string"
        ) {
          textParts.push(String((part as Record<string, unknown>).text));
        }
      }
      if (textParts.length > 0) {
        return textParts.join("\n");
      }
      // Non-text structured blocks (rare) — keep JSON for UI parsers.
      if (content.length > 0) {
        return JSON.stringify(content);
      }
      continue;
    }

    // Already-parsed JSON object (e.g. octop_ui envelope) — must not drop.
    if (content && typeof content === "object") {
      return JSON.stringify(content);
    }

    if (typeof content === "string" && content) {
      return content;
    }

    // Some runtimes put the payload on ``output`` / ``artifact`` instead.
    for (const key of ["output", "artifact", "result"] as const) {
      const v = obj[key];
      if (typeof v === "string" && v) return v;
      if (v && typeof v === "object") return JSON.stringify(v);
    }
  }
  return "";
}

/** First non-null ToolMessage ``artifact`` in a tool_result frame, if any. */
function extractToolResultArtifact(messages: unknown[]): unknown {
  for (const raw of messages) {
    if (!raw || typeof raw !== "object") continue;
    const artifact = (raw as Record<string, unknown>).artifact;
    if (artifact !== undefined && artifact !== null) return artifact;
  }
  return undefined;
}

function closeToolCall(
  state: SessionStreamState,
  messages: unknown[],
  sessionId?: string,
  speaker?: string,
): void {
  const toolCallId = extractToolCallIdFromResult(messages);
  let toolIdx = -1;

  if (toolCallId) {
    const mapped =
      state.toolCallIdIndex[speakerToolKey(speaker, toolCallId)] ??
      state.toolCallIdIndex[toolCallId];
    if (mapped) {
      toolIdx = state.messages.findIndex((m) => m.id === mapped);
    }
    if (toolIdx < 0) {
      for (let i = state.messages.length - 1; i >= 0; i--) {
        const m = state.messages[i];
        if (
          m.role === "assistant" &&
          m.toolData?.callId === toolCallId &&
          (m.status === "streaming" || m.toolData.output === undefined) &&
          sameStreamingSpeaker(
            m.speakerAgentId,
            speaker,
            sessionHostAgentId(state, sessionId),
            Boolean(state.isTeamRoom),
          )
        ) {
          toolIdx = i;
          break;
        }
      }
    }
  }

  if (toolIdx < 0 && toolCallId) {
    for (let i = state.messages.length - 1; i >= 0; i--) {
      if (state.messages[i].toolData?.callId === toolCallId) {
        toolIdx = i;
        break;
      }
    }
  }
  if (toolIdx < 0) {
    for (let i = state.messages.length - 1; i >= 0; i--) {
      const m = state.messages[i];
      if (
        m.role === "assistant" &&
        m.toolData &&
        m.status === "streaming" &&
        sameStreamingSpeaker(
          m.speakerAgentId,
          speaker,
          sessionHostAgentId(state, sessionId),
          Boolean(state.isTeamRoom),
        )
      ) {
        toolIdx = i;
        break;
      }
    }
  }
  if (toolIdx < 0) return;
  const target = state.messages[toolIdx];
  const output = extractToolResultOutput(messages) || target.toolData?.output;
  const artifact = extractToolResultArtifact(messages);
  const explicitToolError = messages.some(
    (raw) =>
      raw !== null &&
      typeof raw === "object" &&
      (raw as Record<string, unknown>).status === "error",
  );
  const feedback = parseToolExecutionFeedback(output);
  const isToolError = explicitToolError || feedback?.isError === true;
  const errorCode = feedback?.code || (isToolError ? "tool_error" : undefined);
  state.messages = [
    ...state.messages.slice(0, toolIdx),
    {
      ...target,
      status: isToolError ? "error" : "done",
      errorInfo: isToolError
        ? {
            message: feedback?.message || output,
            code: errorCode,
            source: "tool_result",
            retryable: feedback?.retryable,
          }
        : undefined,
      toolData: {
        ...(target.toolData ?? {}),
        output,
        errorCode,
        ...(artifact != null ? { artifact } : {}),
      },
    },
    ...state.messages.slice(toolIdx + 1),
  ];
  unregisterToolCallKeys(state, target.id);
  if ((target.toolData?.name || "") === "ask_agent") {
    sealPriorStreamingAssistants(state, speaker);
  }
  emitToolEvent({
    kind: "toolDone",
    sessionId: sessionId ?? "",
    toolName: target.toolData?.name ?? "",
    toolId: target.toolData?.callId ?? "",
  });
}

/**
 * L2 interactive update: rewrite the tool bubble ``output`` for ``callId``
 * (merges into ``octop_ui`` JSON ``data`` when present). Searches the focused
 * session first, then any live session that owns the call id.
 */
export function patchToolResultData(callId: string, nextData: unknown): void {
  if (!callId) return;

  const tryPatch = (sessionId: string): boolean => {
    const state = sessionStates.get(sessionId);
    if (!state) return false;
    const mapped = state.toolCallIdIndex[callId];
    let idx = mapped ? state.messages.findIndex((m) => m.id === mapped) : -1;
    if (idx < 0) {
      idx = state.messages.findIndex(
        (m) => m.toolData?.callId === callId && !!m.toolData,
      );
    }
    if (idx < 0) return false;
    const target = state.messages[idx];
    const output = mergePatchedToolOutput(target.toolData?.output, nextData);
    state.messages = [
      ...state.messages.slice(0, idx),
      {
        ...target,
        toolData: {
          ...(target.toolData ?? {}),
          output,
        },
      },
      ...state.messages.slice(idx + 1),
    ];
    notify(state);
    return true;
  };

  const focused = getFocusedChatSession();
  if (focused && tryPatch(focused)) return;
  for (const sessionId of sessionStates.keys()) {
    if (tryPatch(sessionId)) return;
  }
}

/** Seal only the host wrap-up bubble so dispatch can keep streaming. */
function finalizeWrapupMessages(
  state: SessionStreamState,
  speaker?: string,
): void {
  const hostId = sessionHostAgentId(state);
  state.messages = state.messages.map((m) => {
    if (m.status !== "streaming" || !m.teamWrapup) return m;
    if (
      !sameStreamingSpeaker(
        m.speakerAgentId,
        speaker,
        hostId,
        Boolean(state.isTeamRoom),
      )
    )
      return m;
    return { ...m, status: "done" as const };
  });
}

/** Seal the room host (stamped id, then unlabeled leftovers). Members stay live. */
function finalizeHostTurn(state: SessionStreamState, sessionId?: string): void {
  const hostId = sessionHostAgentId(state, sessionId);
  finalizeStreamingMessages(state, hostId, hostId);
  if (hostId) finalizeStreamingMessages(state, undefined, hostId);
}

function stampTurnDuration(
  state: SessionStreamState,
  durationMs: number,
  speaker: string | undefined,
  sessionId?: string,
): void {
  if (!Number.isFinite(durationMs) || durationMs < 0) return;
  const hostId = sessionHostAgentId(state, sessionId);
  const rounded = Math.round(durationMs);
  for (let index = state.messages.length - 1; index >= 0; index -= 1) {
    const message = state.messages[index];
    if (message.role !== "assistant" || message.toolData) continue;
    if (
      !speakerMatchesFinalize(
        message.speakerAgentId,
        speaker,
        hostId,
        Boolean(state.isTeamRoom),
      )
    ) {
      continue;
    }
    state.messages[index] = { ...message, durationMs: rounded };
    return;
  }
}

/** Mark still-streaming assistant bubbles as done for one speaker (or host). */
function finalizeStreamingMessages(
  state: SessionStreamState,
  speaker?: string,
  hostAgentId?: string,
): void {
  const hostId = hostAgentId ?? sessionHostAgentId(state);
  state.messages = state.messages.map((m) => {
    if (m.status !== "streaming") return m;
    if (
      !speakerMatchesFinalize(
        m.speakerAgentId,
        speaker,
        hostId,
        Boolean(state.isTeamRoom),
      )
    )
      return m;
    // ModelRetryMiddleware may surface failures as assistant text instead of
    // type=error — promote those to an error bubble so users get guidance + retry.
    if (
      m.role === "assistant" &&
      !m.toolData &&
      typeof m.content === "string" &&
      isChatStreamError(m.content)
    ) {
      return {
        ...m,
        status: "error" as const,
        errorInfo: { code: "stream_error", source: "model_retry" },
      };
    }
    return { ...m, status: "done" as const };
  });
  if (state.runUsage && isRoomHostSpeaker(speaker, hostId)) {
    for (let index = state.messages.length - 1; index >= 0; index -= 1) {
      const message = state.messages[index];
      if (message.role !== "assistant" || message.toolData) continue;
      if (
        !speakerMatchesFinalize(
          message.speakerAgentId,
          speaker,
          hostId,
          Boolean(state.isTeamRoom),
        )
      )
        continue;
      state.messages[index] = { ...message, usage: { ...state.runUsage } };
      break;
    }
  }
  state.streamMsg = "";
  state.streamId = "";
  state.streamBlockType = "";
}

function parseHitlRequest(raw: Record<string, unknown>) {
  const normalized = normalizeHitlRequest(raw);
  const requests = Array.isArray(normalized.action_requests)
    ? normalized.action_requests
    : [];
  const action_requests = requests
    .filter((item) => item && typeof item === "object")
    .map((item) => {
      const row = item as Record<string, unknown>;
      return {
        name: typeof row.name === "string" ? row.name : "tool",
        args: parseActionArgs(row.args),
        description:
          typeof row.description === "string" ? row.description : undefined,
      };
    });
  const review_configs = Array.isArray(normalized.review_configs)
    ? normalized.review_configs
        .filter((item) => item && typeof item === "object")
        .map(
          (item) =>
            item as {
              action_name: string;
              allowed_decisions: string[];
            },
        )
    : undefined;
  const pendingId =
    typeof normalized.pending_id === "string"
      ? normalized.pending_id
      : typeof raw.pending_id === "string"
      ? raw.pending_id
      : undefined;
  return {
    action_requests,
    review_configs,
    status: "pending" as const,
    ...(pendingId ? { pending_id: pendingId } : {}),
  };
}

function resolveHitlPending(
  state: SessionStreamState,
  status: "approved" | "rejected",
  policy?: { mode: string; tools?: string[] },
  pendingId?: string,
): void {
  const resolution =
    status === "rejected"
      ? undefined
      : policy?.mode === "allow_all"
      ? "allow_all"
      : policy?.mode === "allow_tools"
      ? "allow_tool"
      : "approve";
  const targetId = pendingId?.trim();
  state.messages = state.messages.map((m) => {
    const hitl = m.hitlData;
    if (!hitl || (hitl.status ?? "pending") !== "pending") return m;
    if (targetId && hitl.pending_id !== targetId) return m;
    return { ...m, hitlData: { ...hitl, status, resolution } };
  });
}

function pendingCardSpeaker(
  state: SessionStreamState,
  pendingId?: string,
): string | undefined {
  const targetId = pendingId?.trim();
  for (let index = state.messages.length - 1; index >= 0; index -= 1) {
    const message = state.messages[index];
    const hitl = message?.hitlData;
    if (!hitl || (hitl.status ?? "pending") !== "pending") continue;
    if (targetId && hitl.pending_id !== targetId) continue;
    const speaker = message?.speakerAgentId?.trim();
    if (speaker) return speaker;
  }
  return undefined;
}

function handleHitlRequired(
  state: SessionStreamState,
  request: Record<string, unknown>,
  speaker?: string,
): void {
  const memberPause = Boolean(state.isTeamRoom) && Boolean(speaker?.trim());
  if (memberPause) {
    finalizeStreamingMessages(state, speaker);
    clearSpeakerLive(state, speaker);
    if (state.liveSpeakers.size === 0) {
      clearStreamingFlags(state, { keepSteer: true });
    }
  } else {
    finalizeStreamingMessages(state);
    clearStreamingFlags(state, { keepSteer: true });
    clearAllLiveSpeakers(state);
  }
  const hitlData = parseHitlRequest(request);
  const askPause = isAskHitl(hitlData.action_requests);
  const existingIdx = [...state.messages]
    .map((message, index) => ({ message, index }))
    .reverse()
    .find(({ message }) => {
      const hitl = message.hitlData;
      if (hitlData.pending_id && hitl?.pending_id === hitlData.pending_id) {
        return true;
      }
      if (
        speaker &&
        message.speakerAgentId &&
        message.speakerAgentId !== speaker
      ) {
        return false;
      }
      if (askPause) {
        if (
          hitl?.pending_id &&
          hitlData.pending_id &&
          hitl.pending_id !== hitlData.pending_id
        ) {
          return false;
        }
        if (isPausedAskTool(message)) return true;
        return (
          Boolean(hitl) &&
          (hitl?.status ?? "pending") === "pending" &&
          isAskHitl(hitl?.action_requests) &&
          !hitl?.pending_id
        );
      }
      return (
        Boolean(hitl) &&
        (hitl?.status ?? "pending") === "pending" &&
        !isAskHitl(hitl?.action_requests)
      );
    })?.index;
  if (existingIdx !== undefined) {
    const current = state.messages[existingIdx];
    state.messages = [
      ...state.messages.slice(0, existingIdx),
      {
        ...current,
        hitlData: {
          ...current.hitlData,
          ...hitlData,
        },
        speakerAgentId: speaker ?? current.speakerAgentId,
        status: "done",
      },
      ...state.messages.slice(existingIdx + 1),
    ];
    return;
  }
  state.messages = [
    ...state.messages,
    {
      id: generateId(),
      role: "assistant",
      content: "",
      hitlData,
      status: "done",
      timestamp: Date.now(),
      ...(speaker ? { speakerAgentId: speaker } : {}),
    },
  ];
}

/** Append an assistant error bubble — used for backend-emitted error
 *  chunks and HTTP-layer failures. */
function appendErrorBubble(
  state: SessionStreamState,
  message: string,
  errorCode?: string,
  details?: Record<string, unknown>,
): void {
  state.messages = [
    ...state.messages,
    {
      id: generateId(),
      role: "assistant",
      content: message,
      errorInfo: {
        code: errorCode || "stream_error",
        source: "frontend_stream",
        ...(details ? { details } : {}),
      },
      status: "error",
      timestamp: Date.now(),
    },
  ];
}

// ── Live WebSocket (send + weak stream resume) ─────────────────────────────

/**
 * After history load (or reconnect): subscribe to *threadId* and continue an
 * in-flight turn when the server reports ``turn_status.active``.
 *
 * @param resumeAttempt Internal counter for auto-reconnect after drop (do not
 *   pass from call sites except recursive re-attach).
 */
export async function attachThread(
  sessionId: string,
  agentId: string,
  threadId: string,
  onStreamEnd?: () => void,
  resumeAttempt = 0,
  opts?: { afterUnexpectedDrop?: boolean },
): Promise<void> {
  if (!agentId || !threadId || threadId === "__empty__") return;

  const existing = liveSockets.get(sessionId);
  if (existing && !existing.listenOnly && isLiveSocketOpen(sessionId)) {
    // An in-flight user_turn owns this session — do not steal its socket.
    return;
  }
  if (
    existing &&
    existing.agentId === agentId &&
    existing.threadId === threadId &&
    isLiveSocketOpen(sessionId)
  ) {
    // Already bound — do not re-send subscribe (avoids turn_status churn).
    return;
  }

  if (existing) {
    // Rebind only — do not send cancel / do not seal streaming bubbles.
    closeLiveSocket(sessionId, { intentional: true });
  }

  const state = getOrCreate(sessionId);
  rememberRoomAgent(state, agentId);
  const ws = tryOpenDashboardWs(agentId);
  if (!ws) {
    if (state.isStreaming) {
      clearStreamingFlags(state);
      clearStreamActivity(sessionId);
      notify(state);
    }
    return;
  }

  const live: LiveSocket = {
    ws,
    agentId,
    threadId,
    intentionalClose: false,
    userCancelled: false,
    listenOnly: true,
  };
  liveSockets.set(sessionId, live);

  // Do not clobber an in-flight sendTurn controller unless we need cancel
  // affinity for this resume socket.
  const controller = new AbortController();
  const previousController = state.abortController;
  state.abortController = controller;

  let finished = false;
  const finish = (mode: "all" | "host" = "all") => {
    if (finished) return;
    finished = true;
    clearStreamingFlags(state);
    clearStreamActivity(sessionId);
    pendingResumeBySession.delete(sessionId);
    if (state.abortController === controller) {
      state.abortController = null;
    }
    state.streamMsg = "";
    state.streamId = "";
    state.streamBlockType = "";
    if (mode === "host") {
      finalizeHostTurn(state, sessionId);
    } else {
      sealInFlightAssistantMessages(state);
    }
    notify(state);
    emitStreamEvent({ kind: "streamEnd", sessionId });
    onStreamEnd?.();
  };

  await new Promise<void>((resolve) => {
    let opened = false;
    const settleOpen = () => {
      if (opened) return;
      opened = true;
      resolve();
    };

    const onAbort = () => {
      live.intentionalClose = true;
      live.userCancelled = true;
      sendCancelFrame(ws, threadId);
      try {
        ws.close();
      } catch {
        // ignore
      }
      finish();
    };
    controller.signal.addEventListener("abort", onAbort, { once: true });

    ws.onopen = () => {
      if (liveSockets.get(sessionId)?.ws !== ws) return;
      touchStreamActivity(sessionId);
      startSocketPing(live);
      try {
        ws.send(JSON.stringify({ type: "subscribe", thread_id: threadId }));
      } catch {
        // ignore
      }
      settleOpen();
    };

    ws.onmessage = (event) => {
      if (liveSockets.get(sessionId)?.ws !== ws) return;
      try {
        const data = JSON.parse(String(event.data)) as Record<string, unknown>;
        if (!data || typeof data !== "object") return;
        if (!frameBelongsToThread(data, live.threadId)) return;
        const frameTurnId = (data as { turn_id?: unknown }).turn_id;
        if (
          (data as { type?: unknown }).type === "turn.ended" &&
          typeof frameTurnId === "string" &&
          state.activeTurnId &&
          frameTurnId !== state.activeTurnId
        )
          return;
        if (applyThreadTitleFrame(data)) return;

        if (data.type === "turn_status") {
          if (turnStatusAction(Boolean(data.active)) === "expect_stream") {
            if (!state.isStreaming) {
              state.runUsage = null;
              usageSamplesByState.delete(state);
              beginStream(state, sessionId);
              notify(state);
              emitStreamEvent({ kind: "streamStart", sessionId });
            } else {
              touchStreamActivity(sessionId);
            }
            if (
              shouldEmitStreamResumeNotice({
                resumeAttempt:
                  opts?.afterUnexpectedDrop && resumeAttempt === 0
                    ? 1
                    : resumeAttempt,
                turnActive: true,
              })
            ) {
              emitStreamEvent({ kind: "streamResume", sessionId });
            }
          } else if (state.isStreaming || hasStreamingMessages(state)) {
            // Host thread went idle — seal the host turn, but keep this
            // socket so late team / inbox replies still land in the room.
            // A refresh can restore a streaming bubble before isStreaming is
            // set; an already-finished turn must not leave that bubble open,
            // or the next turn's tokens can attach to it.
            finalizeHostTurn(state, sessionId);
            notify(state);
            if (!hasStreamingMessages(state)) {
              if (state.isStreaming) finish();
              else if (state.abortController === controller) {
                state.abortController = previousController;
              }
            }
          } else if (state.abortController === controller) {
            state.abortController = previousController;
          }
          return;
        }

        if (data.type === "pong") return;
        if (applySteerProtocolFrame(state, data, sessionId)) {
          notify(state);
          if (
            isHostTurnTerminal(
              data,
              sessionHostAgentId(state, sessionId),
              state.activeTurnId,
            )
          ) {
            if (hitlKeepsSocket(data)) {
              parkLiveSocketForHitl(data, state, sessionId, live);
            } else if (keepRoomSocket(state, agentId)) {
              live.listenOnly = true;
              finish("host");
            } else {
              finish("all");
              closeLiveSocket(sessionId, { intentional: true });
            }
          }
          return;
        }
        if (applyRemoteUserFrame(state, data)) {
          notify(state);
          return;
        }

        handleHarnessChunk(state, data as unknown as HarnessChunk, sessionId);
        if (
          isHostTurnTerminal(
            data,
            sessionHostAgentId(state, sessionId),
            state.activeTurnId,
          )
        ) {
          if (hitlKeepsSocket(data)) {
            parkLiveSocketForHitl(data, state, sessionId, live);
          } else if (keepRoomSocket(state, agentId)) {
            live.listenOnly = true;
            finish("host");
          } else {
            finish("all");
            closeLiveSocket(sessionId, { intentional: true });
          }
        }
      } catch {
        // ignore malformed frames
      }
    };

    ws.onerror = () => {
      settleOpen();
    };

    ws.onclose = () => {
      if (liveSockets.has(sessionId) && liveSockets.get(sessionId)?.ws !== ws) {
        settleOpen();
        return;
      }
      controller.signal.removeEventListener("abort", onAbort);
      const wasIntentional = live.intentionalClose;
      const userCancelled = live.userCancelled;
      const stillStreaming = state.isStreaming;
      clearLiveSocket(sessionId, ws);
      settleOpen();
      // Socket replaced by a newer live for this session without user cancel —
      // keep sticky isStreaming so thread switch / rebind does not seal bubbles.
      if (wasIntentional && !userCancelled && stillStreaming) {
        if (state.abortController === controller) {
          state.abortController = previousController;
        }
        if (isLiveSocketOpen(sessionId)) {
          return;
        }
        // No replacement yet (edge race) — leave streaming, allow focus rebind.
        if (!pendingResumeBySession.has(sessionId)) {
          pendingResumeBySession.set(sessionId, {
            agentId,
            threadId,
            onStreamEnd,
            resumeAttempt: resumeAttempt + 1,
            opts: opts ?? { afterUnexpectedDrop: true },
          });
        }
        return;
      }
      if (stillStreaming && !wasIntentional) {
        // Keep grace window for sticky-seal watchdog while re-attaching.
        touchStreamActivity(sessionId);
      }
      const focused = isSessionFocused(sessionId);
      if (
        shouldResumeStreamAfterClose({
          intentionalClose: wasIntentional,
          isStreaming: stillStreaming,
          threadId,
          attempt: resumeAttempt,
          maxAttempts: MAX_STREAM_RESUME_ATTEMPTS,
          sessionFocused: focused,
        })
      ) {
        setTimeout(() => {
          if (sessionStates.get(sessionId) !== state) return;
          void attachThread(
            sessionId,
            agentId,
            threadId,
            onStreamEnd,
            resumeAttempt + 1,
            opts,
          );
        }, 400);
      } else if (
        stillStreaming &&
        !wasIntentional &&
        !focused &&
        resumeAttempt < MAX_STREAM_RESUME_ATTEMPTS
      ) {
        // Background tab: remember rebind when the user returns.
        pendingResumeBySession.set(sessionId, {
          agentId,
          threadId,
          onStreamEnd,
          resumeAttempt: resumeAttempt + 1,
          opts,
        });
        clearStreamWatchdog(sessionId);
      } else if (!wasIntentional && stillStreaming) {
        // Exhausted retries or failed open — do not leave sticky isStreaming.
        finish();
      } else if (state.abortController === controller) {
        state.abortController = previousController;
      }
    };
  });
}

// ── Send a message via Dashboard WebSocket (/api/agents/{id}/chat/ws) ────────
async function sendTurnWebSocket(
  sessionId: string,
  agentId: string,
  sessionKey: string,
  text: string,
  messageContent: string | Array<Record<string, unknown>>,
  controller: AbortController,
  finish: (mode?: "all" | "host") => void,
  modelRef?: string | null,
  threadId?: string | null,
  mcpServers?: string[] | null,
  knowledgeBaseIds?: string[] | null,
  targetAgentIds?: string[] | null,
  onStreamEnd?: () => void,
  reasoningMode?: "auto" | "enabled" | "disabled",
  reasoningEffort?: string | null,
  conversationMode?: "ask" | "plan" | "craft" | null,
  hitlPolicy?: { mode: string; tools?: string[] } | null,
  clientMessageId?: string | null,
  sessionMode?: string | null,
  resumeId?: string,
): Promise<boolean> {
  const state = getOrCreate(sessionId);
  const resolvedThreadId = (threadId || sessionId).trim();

  if (liveSockets.has(sessionId)) {
    // Replace prior socket for this session without cancelling the server turn.
    closeLiveSocket(sessionId, { intentional: true });
  }

  return new Promise((resolve) => {
    const ws = tryOpenDashboardWs(agentId);
    if (!ws) {
      resolve(false);
      return;
    }

    const live: LiveSocket = {
      ws,
      agentId,
      threadId: resolvedThreadId,
      intentionalClose: false,
      userCancelled: false,
      listenOnly: false,
    };
    liveSockets.set(sessionId, live);

    let settled = false;
    const localTurn =
      clientMessageId &&
      !state.isTeamRoom &&
      !text.trimStart().startsWith("/") &&
      (text.trim() || Array.isArray(messageContent))
        ? trackLocalTurn(resolvedThreadId, clientMessageId)
        : null;
    let sawTurnStarted = false;
    const settle = (ok: boolean) => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };

    let openedForTurn = false;
    const onAbort = () => {
      live.intentionalClose = true;
      live.userCancelled = true;
      sendCancelFrame(ws, resolvedThreadId);
      try {
        ws.close();
      } catch {
        // ignore
      }
      finish();
      settle(true);
    };
    controller.signal.addEventListener("abort", onAbort, { once: true });

    ws.onopen = () => {
      if (liveSockets.get(sessionId)?.ws !== ws) return;
      openedForTurn = true;
      startSocketPing(live);
      if (resumeId) {
        ws.send(
          JSON.stringify({
            type: "resume_turn",
            thread_id: resolvedThreadId,
            expected_turn_id: resumeId,
          }),
        );
        return;
      }
      const payload: Record<string, unknown> = {
        type: "user_turn",
        text: typeof messageContent === "string" ? messageContent : text,
        session_key: sessionKey,
        messages: [
          {
            role: "user",
            content: messageContent,
            ...(clientMessageId ? { id: clientMessageId } : {}),
          },
        ],
      };
      if (threadId) payload.thread_id = threadId;
      if (modelRef) payload.model = modelRef;
      // Always send the array (including []) so the server can honor Dashboard
      // opt-out of default_open connectors for this turn.
      if (mcpServers !== undefined && mcpServers !== null) {
        payload.mcp_servers = mcpServers;
      }
      // Always send the array (including []) so the server can honor Dashboard
      // opt-out of default_open knowledge bases for this turn.
      if (knowledgeBaseIds !== undefined && knowledgeBaseIds !== null) {
        payload.knowledge_base_ids = knowledgeBaseIds;
      }
      if (targetAgentIds && targetAgentIds.length > 0) {
        payload.target_agent_ids = targetAgentIds;
      }
      if (reasoningMode) payload.reasoning_mode = reasoningMode;
      if (reasoningEffort) payload.reasoning_effort = reasoningEffort;
      if (conversationMode) payload.conversation_mode = conversationMode;
      if (sessionMode) payload.session_mode = sessionMode;
      const localDirectory = localDirectoryForTurn(agentId, threadId ?? null);
      if (localDirectory) payload.local_directory = localDirectory;
      if (hitlPolicy) payload.hitl_policy = hitlPolicy;
      ws.send(JSON.stringify(payload));
    };

    ws.onmessage = (event) => {
      if (liveSockets.get(sessionId)?.ws !== ws) return;
      try {
        const data = JSON.parse(String(event.data)) as HarnessChunk;
        if (!data || typeof data !== "object") return;
        if (!frameBelongsToThread(data, live.threadId)) return;
        const frameType = String((data as { type?: unknown }).type || "");
        if (frameType === "resume.rejected") {
          if (state.lastTurn)
            state.lastTurn = { ...state.lastTurn, can_resume: false };
          live.listenOnly = true;
          finish();
          settle(true);
          return;
        }
        localTurn?.observe(data as unknown as Record<string, unknown>);
        if (frameType === "turn.started" || frameType === "turn.resumed") {
          sawTurnStarted = true;
        }
        const frameTurnId = (data as { turn_id?: unknown }).turn_id;
        if (
          frameType === "turn.ended" &&
          typeof frameTurnId === "string" &&
          state.activeTurnId &&
          frameTurnId !== state.activeTurnId
        )
          return;
        if (applyThreadTitleFrame(data as unknown as Record<string, unknown>)) {
          return;
        }
        if ((data as { type?: string }).type === "turn_status") return;
        if (
          applySteerProtocolFrame(
            state,
            data as unknown as Record<string, unknown>,
            sessionId,
          )
        ) {
          notify(state);
          if (frameType === "turn.busy") {
            const busyId = String(
              (data as { message_id?: unknown }).message_id || "",
            ).trim();
            const rejectsThisSend =
              !sawTurnStarted ||
              (Boolean(clientMessageId) &&
                busyId === String(clientMessageId).trim());
            // The server refused this send. Drop the spinner we raised so
            // Stop cannot cancel the turn that is still running.
            if (rejectsThisSend) {
              live.listenOnly = true;
              controller.signal.removeEventListener("abort", onAbort);
              if (state.abortController === controller) {
                state.abortController = null;
              }
              state.isStreaming = false;
              state.thinkingStartedAt = null;
              clearStreamActivity(sessionId);
              notify(state);
              settle(true);
            }
            return;
          }
          if (
            isHostTurnTerminal(
              data,
              sessionHostAgentId(state, sessionId),
              state.activeTurnId,
            )
          ) {
            if (hitlKeepsSocket(data)) {
              parkLiveSocketForHitl(data, state, sessionId, live);
            } else {
              controller.signal.removeEventListener("abort", onAbort);
              if (keepRoomSocket(state, agentId)) {
                live.listenOnly = true;
                finish("host");
              } else {
                finish("all");
                closeLiveSocket(sessionId, { intentional: true });
                if (
                  !live.userCancelled &&
                  !controller.signal.aborted &&
                  !state.isTeamRoom
                ) {
                  localTurn?.finish(
                    data as unknown as Record<string, unknown>,
                    sessionId,
                    state.messages,
                  );
                }
              }
            }
            settle(true);
          }
          return;
        }
        if (
          applyRemoteUserFrame(
            state,
            data as unknown as Record<string, unknown>,
          )
        ) {
          notify(state);
          return;
        }
        handleHarnessChunk(state, data, sessionId);
        if (
          isHostTurnTerminal(
            data,
            sessionHostAgentId(state, sessionId),
            state.activeTurnId,
          )
        ) {
          if (hitlKeepsSocket(data)) {
            parkLiveSocketForHitl(data, state, sessionId, live);
          } else {
            controller.signal.removeEventListener("abort", onAbort);
            if (keepRoomSocket(state, agentId)) {
              live.listenOnly = true;
              finish("host");
            } else {
              finish("all");
              closeLiveSocket(sessionId, { intentional: true });
            }
          }
          settle(true);
        }
      } catch {
        // ignore malformed frames
      }
    };

    ws.onerror = () => {
      // Prefer onclose to decide resume vs fail — browsers almost always fire both.
    };

    ws.onclose = () => {
      if (liveSockets.has(sessionId) && liveSockets.get(sessionId)?.ws !== ws) {
        settle(true);
        return;
      }
      const wasIntentional = live.intentionalClose;
      const userCancelled = live.userCancelled;
      // Capture before any finish() clears streaming flags.
      const focused = isSessionFocused(sessionId);
      clearLiveSocket(sessionId, ws);
      controller.signal.removeEventListener("abort", onAbort);

      // Failed to open (unit tests / offline) — seal without resume thrash.
      if (!openedForTurn && !userCancelled) {
        if (!settled) {
          finish();
          settle(true);
        }
        return;
      }

      const shouldResume = shouldResumeStreamAfterClose({
        intentionalClose: wasIntentional,
        isStreaming: state.isStreaming,
        threadId: resolvedThreadId,
        sessionFocused: focused,
      });

      if (shouldResume) {
        // Keep isStreaming + partial assistant bubble; re-subscribe for later chunks.
        // Do NOT finish() — that seals incomplete content and blocks free-scroll UX.
        touchStreamActivity(sessionId);
        if (!settled) settle(true);
        setTimeout(() => {
          if (sessionStates.get(sessionId) !== state) return;
          void attachThread(
            sessionId,
            agentId,
            resolvedThreadId,
            onStreamEnd,
            0,
            {
              afterUnexpectedDrop: true,
            },
          );
        }, 400);
        return;
      }

      if (state.isStreaming && !wasIntentional && !focused) {
        touchStreamActivity(sessionId);
        pendingResumeBySession.set(sessionId, {
          agentId,
          threadId: resolvedThreadId,
          onStreamEnd,
          resumeAttempt: 1,
          opts: { afterUnexpectedDrop: true },
        });
        clearStreamWatchdog(sessionId);
        if (!settled) settle(true);
        return;
      }

      // Intentional socket *replace* (new live already bound) without user stop:
      // keep sticky isStreaming so rebind continues receiving chunks.
      if (wasIntentional && !userCancelled && state.isStreaming && !settled) {
        if (isLiveSocketOpen(sessionId)) {
          settle(true);
          return;
        }
      }

      if (!settled) {
        finish();
        settle(true);
      }

      // Host turn socket dropped after settle — re-subscribe so team members
      // can still stream into this room. 1:1 chats close after the host done.
      if (
        settled &&
        !wasIntentional &&
        !userCancelled &&
        keepRoomSocket(state, agentId) &&
        resolvedThreadId &&
        resolvedThreadId !== "__empty__" &&
        !isLiveSocketOpen(sessionId)
      ) {
        void attachThread(sessionId, agentId, resolvedThreadId, onStreamEnd);
      }
    };
  });
}

export async function sendTurn(
  sessionId: string,
  input: string | { resumeTurnId: string },
  agentId: string,
  sessionKey: string,
  attachments?: ChatAttachment[],
  onStreamEnd?: () => void,
  modelRef?: string | null,
  threadId?: string | null,
  mcpServers?: string[] | null,
  knowledgeBaseIds?: string[] | null,
  targetAgentIds?: string[] | null,
  reasoningMode?: "auto" | "enabled" | "disabled",
  reasoningEffort?: string | null,
  conversationMode?: "ask" | "plan" | "craft" | null,
  hitlPolicy?: { mode: string; tools?: string[] } | null,
  clientMessageId?: string | null,
  sessionMode?: string | null,
): Promise<void> {
  const state = getOrCreate(sessionId);
  const resumeId = typeof input === "string" ? undefined : input.resumeTurnId;
  const text = typeof input === "string" ? input : "";
  if (
    resumeId &&
    (state.isStreaming ||
      state.lastTurn?.id !== resumeId ||
      !state.lastTurn.can_resume)
  )
    return;
  if (!resumeId) state.lastTurn = null;
  rememberRoomAgent(state, agentId);

  if (sessionId === "__pending__" || threadId === "__pending__") {
    appendErrorBubble(
      state,
      "Thread is still being created. Please retry shortly.",
    );
    clearStreamingFlags(state);
    notify(state);
    onStreamEnd?.();
    return;
  }

  if (!agentId) {
    appendErrorBubble(state, "No agent selected. Pick one from the top bar.");
    clearStreamingFlags(state);
    clearStreamActivity(sessionId);
    notify(state);
    onStreamEnd?.();
    return;
  }

  // Replacing a listen-only (or already-finished) socket must not cancel
  // the host thread — a new user message should start a turn, not kill it.
  const priorLive = liveSockets.get(sessionId);
  if (priorLive?.listenOnly || !state.isStreaming) {
    closeLiveSocket(sessionId, { intentional: true });
    state.abortController = null;
  } else {
    state.abortController?.abort();
  }
  state.toolCallIdIndex = {};
  state.streamMsg = "";
  state.streamId = "";
  state.streamBlockType = "";
  const trimmed = text.trim();
  const userTurns = state.messages.filter(
    (message) => message.role === "user",
  ).length;
  if (userTurns === 1 && trimmed && !trimmed.startsWith("/")) {
    const title = clipThreadTitle(trimmed);
    if (title) {
      emitSessionEvent({
        kind: "sessionRenamed",
        sessionId,
        agentId,
        title,
        provisional: true,
      });
      settleGeneratedTitle(agentId, sessionId);
    }
  }
  beginStream(state, sessionId);
  state.runUsage = null;
  usageSamplesByState.delete(state);
  notify(state);

  emitStreamEvent({ kind: "streamStart", sessionId });

  const controller = new AbortController();
  state.abortController = controller;

  const messageContent = buildUserMessageContent(text, attachments);

  let finished = false;
  const finish = (mode: "all" | "host" = "all") => {
    if (finished) return;
    finished = true;
    clearStreamingFlags(state);
    clearStreamActivity(sessionId);
    pendingResumeBySession.delete(sessionId);
    state.abortController = null;
    state.streamMsg = "";
    state.streamId = "";
    state.streamBlockType = "";
    if (mode === "host") {
      finalizeHostTurn(state, sessionId);
    } else {
      sealInFlightAssistantMessages(state);
    }
    notify(state);
    emitStreamEvent({ kind: "streamEnd", sessionId });
    onStreamEnd?.();
  };

  const wsOk = await sendTurnWebSocket(
    sessionId,
    agentId,
    sessionKey,
    text,
    messageContent,
    controller,
    finish,
    modelRef,
    threadId,
    mcpServers,
    knowledgeBaseIds,
    targetAgentIds,
    onStreamEnd,
    reasoningMode,
    reasoningEffort,
    conversationMode,
    hitlPolicy,
    clientMessageId,
    sessionMode,
    resumeId,
  );
  if (!wsOk) {
    state.messages = [
      ...state.messages,
      {
        id: generateId(),
        role: "assistant",
        content: "WebSocket connection failed. Check network or server logs.",
        errorInfo: { code: "ws_error", source: "frontend_stream" },
        status: "error",
        timestamp: Date.now(),
      },
    ];
    finish();
  }
}

async function consumeSseResponse(
  state: SessionStreamState,
  sessionId: string,
  res: Response,
  controller: AbortController,
  finish: (skipRefresh?: boolean, keepPaused?: boolean) => void,
): Promise<void> {
  const reader = res.body?.getReader();
  if (!reader) {
    finish();
    return;
  }

  const decoder = new TextDecoder("utf-8");
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let nlIdx: number;
    while ((nlIdx = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, nlIdx).replace(/\r$/, "");
      buffer = buffer.slice(nlIdx + 1);
      if (!line) continue;
      const chunk = parseHarnessChunk(line);
      if (!chunk) continue;
      handleHarnessChunk(state, chunk, sessionId);
      if (chunk.type === "done" || chunk.type === "error") {
        controller.abort();
        const teamContinuing =
          chunk.type === "done" && chunk.team_member_continuing === true;
        const cronContinuing =
          chunk.type === "done" && chunk.cron_continuing === true;
        const hitlPaused = chunk.type === "done" && chunk.hitl_paused === true;
        finish(teamContinuing || cronContinuing || hitlPaused, hitlPaused);
        return;
      }
    }
  }

  if (buffer.length > 0) {
    const chunk = parseHarnessChunk(buffer);
    if (chunk) handleHarnessChunk(state, chunk, sessionId);
  }

  finish(false, hasPendingHitl(state.messages));
}

export async function resumeHitl(
  sessionId: string,
  agentId: string,
  threadId: string,
  decisions: Array<{ type: string; message?: string }>,
  onStreamEnd?: () => void,
  dismissed = false,
  hitlPolicy?: { mode: string; tools?: string[] },
  pendingId?: string,
): Promise<void> {
  const state = getOrCreate(sessionId);
  const live = liveSockets.get(sessionId);
  // The pause parks the dashboard socket as listen-only. Aborting it sends
  // cancel and streamEnd, which flushes messages the user queued during the
  // turn. Team rooms also keep that socket so the member answer can continue.
  const parkedListen =
    live?.listenOnly === true && live.ws.readyState === WebSocket.OPEN;
  const keepRoomListen = Boolean(state.isTeamRoom) && parkedListen;
  if (!parkedListen) {
    state.abortController?.abort();
  }
  const hitlStatus =
    dismissed || decisions.some((d) => d.type === "reject")
      ? "rejected"
      : "approved";
  const continuedSpeaker = keepRoomListen
    ? pendingCardSpeaker(state, pendingId)
    : undefined;
  resolveHitlPending(state, hitlStatus, hitlPolicy, pendingId);
  if (keepRoomListen) {
    // The member is still in this turn. Keep their bubble and the
    // "responding" indicator until their own done frame arrives.
    if (continuedSpeaker) markSpeakerLive(state, continuedSpeaker);
    notify(state);
  } else {
    beginStream(state, sessionId);
    notify(state);
    emitStreamEvent({ kind: "streamStart", sessionId });
  }

  const controller = new AbortController();
  state.abortController = controller;

  const headers: HeadersInit = {
    "Content-Type": "application/json",
    Accept: "text/event-stream",
  };
  const token = getAuthToken();
  if (token) {
    (headers as Record<string, string>).Authorization = `Bearer ${token}`;
  }

  let finished = false;
  const finish = (skipRefresh = false, keepPaused = false) => {
    if (finished) return;
    finished = true;
    pendingResumeBySession.delete(sessionId);
    if (state.abortController === controller) {
      state.abortController = null;
    }
    if (skipRefresh && keepRoomListen && !keepPaused) {
      if (continuedSpeaker) markSpeakerLive(state, continuedSpeaker);
      notify(state);
      return;
    }
    if (keepPaused) {
      clearStreamingFlags(state, { keepSteer: true });
      clearStreamActivity(sessionId);
      state.streamMsg = "";
      state.streamId = "";
      state.streamBlockType = "";
      sealInFlightAssistantMessages(state);
      notify(state);
      emitStreamEvent({ kind: "streamEnd", sessionId });
      return;
    }
    clearStreamingFlags(state);
    clearStreamActivity(sessionId);
    state.streamMsg = "";
    state.streamId = "";
    state.streamBlockType = "";
    sealInFlightAssistantMessages(state);
    notify(state);
    emitStreamEvent({ kind: "streamEnd", sessionId });
    // History reload now would replace the live member bubbles with a room
    // transcript that does not yet contain this answer.
    if (!skipRefresh) onStreamEnd?.();
  };

  try {
    const res = await fetch(getApiUrl(`/agents/${agentId}/chat/hitl/resume`), {
      method: "POST",
      headers,
      body: JSON.stringify({
        thread_id: threadId,
        decisions,
        ...(pendingId ? { pending_id: pendingId } : {}),
        ...(hitlPolicy ? { hitl_policy: hitlPolicy } : {}),
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      appendErrorBubble(state, `HITL resume failed (${res.status})`);
      finish();
      return;
    }
    await consumeSseResponse(state, sessionId, res, controller, finish);
  } catch (err: unknown) {
    if ((err as Error).name === "AbortError") return;
    appendErrorBubble(state, (err as Error).message || "HITL resume error");
    finish();
  }
}

function optimisticSteerMessageId(clientPendingId: string): string {
  return `steer:${clientPendingId}`;
}

function steerClientIds(
  data: Record<string, unknown>,
  state: SessionStreamState,
): string[] {
  const raw = data.client_pending_ids;
  if (Array.isArray(raw) && raw.length > 0) {
    return raw.map((id) => String(id || "").trim()).filter(Boolean);
  }
  return state.pendingSteers.map((s) => s.clientPendingId);
}

function optimisticAttachments(state: SessionStreamState): ChatAttachment[] {
  return state.messages.flatMap((message) =>
    message.id.startsWith("steer:") ? message.attachments ?? [] : [],
  );
}

function attachmentsFromSteerFrame(raw: unknown): ChatAttachment[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const attachments: ChatAttachment[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const workspacePath = String(row.workspace_path || "").trim();
    if (!workspacePath) continue;
    const kindRaw = String(row.kind || "file");
    const kind =
      kindRaw === "image" || kindRaw === "video" || kindRaw === "audio"
        ? kindRaw
        : "file";
    attachments.push({
      url: "",
      workspacePath,
      filename: String(row.filename || "") || undefined,
      mediaType: String(row.media_type || "") || undefined,
      kind,
    });
  }
  return attachments.length > 0 ? attachments : undefined;
}

export interface SteerRestoreEvent {
  sessionId: string;
  text: string;
  attachments?: ChatAttachment[];
  reason: string;
  /** False announces the outcome without putting the draft back. */
  applyToComposer?: boolean;
}

const steerRestoreListeners = new Set<(event: SteerRestoreEvent) => void>();

export interface SharedTurnBusyEvent {
  sessionId: string;
  messageId: string;
}

const sharedTurnBusyListeners = new Set<(event: SharedTurnBusyEvent) => void>();

export function onSharedTurnBusy(
  listener: (event: SharedTurnBusyEvent) => void,
): () => void {
  sharedTurnBusyListeners.add(listener);
  return () => {
    sharedTurnBusyListeners.delete(listener);
  };
}

function emitSharedTurnBusy(event: SharedTurnBusyEvent): void {
  for (const listener of sharedTurnBusyListeners) {
    try {
      listener(event);
    } catch {
      /* ignore */
    }
  }
}

export function onSteerRestore(
  listener: (event: SteerRestoreEvent) => void,
): () => void {
  steerRestoreListeners.add(listener);
  return () => {
    steerRestoreListeners.delete(listener);
  };
}

function emitSteerRestore(event: SteerRestoreEvent): void {
  if (event.applyToComposer === false) {
    for (const listener of steerRestoreListeners) {
      try {
        listener(event);
      } catch {
        /* ignore */
      }
    }
    return;
  }
  if (!event.text.trim() && !(event.attachments && event.attachments.length)) {
    return;
  }
  for (const listener of steerRestoreListeners) {
    try {
      listener(event);
    } catch {
      /* ignore */
    }
  }
}

function hitlKeepsSocket(data: {
  type?: unknown;
  hitl_paused?: unknown;
}): boolean {
  if (data.type === "hitl_required") return true;
  return data.type === "turn.ended" && data.hitl_paused === true;
}

/** Unlock the composer and keep the socket subscribed across an approval pause. */
function parkLiveSocketForHitl(
  data: { type?: unknown; hitl_paused?: unknown },
  state: SessionStreamState,
  sessionId: string,
  live: LiveSocket,
): void {
  live.listenOnly = true;
  if (data.type !== "hitl_required") return;
  notify(state);
  emitStreamEvent({ kind: "streamEnd", sessionId });
}

/** Commit shows the user row in the transcript immediately. */
function appendOptimisticSteerMessage(
  state: SessionStreamState,
  clientPendingId: string,
  text: string,
  attachments?: ChatAttachment[],
): void {
  const id = optimisticSteerMessageId(clientPendingId);
  if (state.messages.some((m) => m.id === id)) return;
  state.messages = [
    ...state.messages,
    {
      id,
      role: "user",
      content: text,
      attachments:
        attachments && attachments.length > 0 ? attachments : undefined,
      steerPending: true,
      status: "done",
      timestamp: Date.now(),
    },
  ];
}

function findPendingSteer(
  state: SessionStreamState,
  data: Record<string, unknown>,
): SessionStreamState["pendingSteers"][number] | undefined {
  const cpid = String(data.client_pending_id || "").trim();
  const pendingId = String(data.pending_id || "").trim();
  return state.pendingSteers.find(
    (item) =>
      (cpid !== "" && item.clientPendingId === cpid) ||
      (pendingId !== "" && item.pendingId === pendingId),
  );
}

function restoreWithdrawnSteer(
  state: SessionStreamState,
  sessionId: string | undefined,
  pending: SessionStreamState["pendingSteers"][number],
): void {
  const optimistic = state.messages.find(
    (message) =>
      message.id === optimisticSteerMessageId(pending.clientPendingId),
  );
  emitSteerRestore({
    sessionId: sessionId || "",
    text: pending.text || optimistic?.content || "",
    attachments: pending.attachments || optimistic?.attachments,
    reason: "withdrawn",
  });
  dropOptimisticSteerMessages(state, [pending.clientPendingId]);
  state.pendingSteers = state.pendingSteers.filter(
    (item) => item.clientPendingId !== pending.clientPendingId,
  );
}

/**
 * Apply a remove result. ``fromBroadcast`` is the hub ``steer.removed`` frame;
 * the clicker's socket also gets ``steer.ack``. Already-drained steers stay
 * in the transcript because the continuation owns that text.
 */
function settleSteerRemoval(
  state: SessionStreamState,
  data: Record<string, unknown>,
  sessionId: string | undefined,
  fromBroadcast: boolean,
): void {
  const pending = findPendingSteer(state, data);
  if (!pending) return;
  if (data.already_drained === true) {
    state.pendingSteers = state.pendingSteers.map((item) =>
      item.clientPendingId === pending.clientPendingId
        ? { ...item, withdrawing: false }
        : item,
    );
    if (!fromBroadcast) {
      emitSteerRestore({
        sessionId: sessionId || "",
        text: "",
        reason: "already_drained",
        applyToComposer: false,
      });
    }
    return;
  }
  if (pending.withdrawing || !fromBroadcast) {
    restoreWithdrawnSteer(state, sessionId, pending);
    return;
  }
  dropOptimisticSteerMessages(state, [pending.clientPendingId]);
  state.pendingSteers = state.pendingSteers.filter(
    (item) => item.clientPendingId !== pending.clientPendingId,
  );
}

function rejectSteerWithdrawal(
  state: SessionStreamState,
  data: Record<string, unknown>,
  sessionId: string | undefined,
): void {
  const pending = findPendingSteer(state, data);
  if (!pending?.withdrawing) return;
  state.pendingSteers = state.pendingSteers.map((item) =>
    item.clientPendingId === pending.clientPendingId
      ? { ...item, withdrawing: false }
      : item,
  );
  emitSteerRestore({
    sessionId: sessionId || "",
    text: "",
    reason: String(data.reason || "rejected"),
    applyToComposer: false,
  });
}

/** Settle optimistic rows when their server fact arrives (drain/reject/end). */
function dropOptimisticSteerMessages(
  state: SessionStreamState,
  clientPendingIds: string[],
): void {
  const next = state.messages.filter(
    (m) => !clientPendingIds.some((c) => m.id === optimisticSteerMessageId(c)),
  );
  if (next.length !== state.messages.length) state.messages = next;
}

function authorFromFrame(raw: unknown): ChatMessage["author"] {
  if (!raw || typeof raw !== "object") return undefined;
  const row = raw as {
    user_id?: unknown;
    display_name?: unknown;
    username?: unknown;
    avatar_url?: unknown;
    avatar_icon?: unknown;
  };
  if (typeof row.user_id !== "number" || row.user_id <= 0) return undefined;
  return {
    userId: row.user_id,
    displayName: typeof row.display_name === "string" ? row.display_name : "",
    username: typeof row.username === "string" ? row.username : "",
    avatarUrl: typeof row.avatar_url === "string" ? row.avatar_url : null,
    avatarIcon: typeof row.avatar_icon === "string" ? row.avatar_icon : null,
  };
}

/** Show someone else's question as soon as their turn starts. */
function applyRemoteUserFrame(
  state: SessionStreamState,
  data: Record<string, unknown>,
): boolean {
  if (String(data.type || "") !== "user") return false;
  if ((data.meta as { steer?: boolean } | undefined)?.steer) return false;
  const author = authorFromFrame(data.author);
  if (author) noteTurnOwner(state, author.userId);
  const messageId = String(data.message_id || "").trim();
  if (!messageId) return false;
  if (state.messages.some((message) => message.id === messageId)) return true;
  const content = String(data.content || "");
  const attachments = attachmentsFromSteerFrame(data.attachments);
  if (!content && (!attachments || attachments.length === 0)) return true;
  state.messages = [
    ...state.messages,
    {
      id: messageId,
      role: "user",
      content,
      attachments,
      author,
      status: "done",
      timestamp: Date.now(),
    },
  ];
  return true;
}

function applySteerProtocolFrame(
  state: SessionStreamState,
  data: Record<string, unknown>,
  sessionId?: string,
): boolean {
  const type = String(data.type || "");
  // Some sockets close at the error frame before turn.ended arrives.
  // Preserve the outcome and still let the normal error renderer run.
  if (
    (type === "turn.ended" || type === "error") &&
    data.last_turn &&
    typeof data.last_turn === "object"
  ) {
    const result = data.last_turn as TurnOutcome;
    if (state.activeTurnId && state.activeTurnId !== result.id) return true;
    state.lastTurn = result;
    if (sessionId && result.status !== "running")
      emitSessionEvent({ kind: "turnSettled", sessionId, lastTurn: result });
  }
  if (type === "model.retry" || type === "turn.retrying") {
    if (
      data.turn_id &&
      state.activeTurnId &&
      data.turn_id !== state.activeTurnId
    )
      return true;
    if (type === "turn.retrying")
      state.lastTurn = data as unknown as TurnOutcome;
    if (type === "model.retry" || data.phase === "waiting") {
      state.messages = state.messages.filter(
        (m) =>
          !(
            m.id === state.streamId &&
            m.role === "assistant" &&
            m.status === "streaming"
          ),
      );
      state.streamMsg = "";
      state.streamId = "";
      state.streamBlockType = "";
    }
    return true;
  }
  if (type === "turn.busy") {
    const messageId = String(data.message_id || "").trim();
    if (messageId) {
      state.messages = state.messages.filter(
        (message) => message.id !== messageId,
      );
    }
    const clientPendingId = String(data.client_pending_id || "").trim();
    if (clientPendingId) {
      dropOptimisticSteerMessages(state, [clientPendingId]);
      state.pendingSteers = state.pendingSteers.filter(
        (item) => item.clientPendingId !== clientPendingId,
      );
    }
    emitSharedTurnBusy({
      sessionId: sessionId || "",
      messageId,
    });
    return true;
  }
  if (type === "turn.started" || type === "turn.resumed") {
    const turnId = String(data.turn_id || "").trim();
    if (type === "turn.started" && turnId) {
      state.lastTurn = null;
      const previous = (state.activeTurnId || "").trim();
      const foreignStream = state.messages.some(
        (message) =>
          message.role === "assistant" &&
          message.status === "streaming" &&
          message.turnId !== turnId,
      );
      if ((previous && previous !== turnId) || (!previous && foreignStream)) {
        sealPriorStreamingAssistants(state);
      }
    }
    if (turnId) state.activeTurnId = turnId;
    if (type === "turn.started") noteTurnOwnerFromLatestUser(state);
    // Idle commit becomes a normal turn. Keep the optimistic user row —
    // it is the live bubble until history returns the same text. Stop
    // tracking it so a later turn.ended does not delete it.
    if (type === "turn.started") {
      // This steer became a normal turn. Keep the row, but it is no longer
      // a queued correction that can be withdrawn.
      state.messages = state.messages.map((message) =>
        message.steerPending ? { ...message, steerPending: false } : message,
      );
      state.pendingSteers = [];
    }
    if (!state.isStreaming && sessionId && data.phase !== "hitl_paused") {
      // A turn parked at an approval is not generating: the card comes from
      // history ``hitl_pending``. A stale park (resume aborted by a reload)
      // would otherwise spin forever.
      beginStream(state, sessionId);
    }
    return true;
  }
  if (type === "turn.ended") {
    if (data.hitl_paused === true) {
      // Steers stay parked across the approval pause. Keep the turn id
      // so a committed row can still be withdrawn.
      return true;
    }
    state.activeTurnId = null;
    if (!state.isTeamRoom) state.activeTurnUserId = null;
    dropOptimisticSteerMessages(state, steerClientIds(data, state));
    state.pendingSteers = [];
    return true;
  }
  if (type === "steer.queue_snapshot") {
    const turnId = data.turn_id;
    state.activeTurnId =
      typeof turnId === "string" && turnId.trim() ? turnId.trim() : null;
    const items = Array.isArray(data.items) ? data.items : [];
    // Snapshot is the server-authoritative queue: keep optimistic rows for
    // items the server still knows, drop rows for the rest (settled or
    // ghosts from a dead socket), and preserve client-only full text.
    const snapshot = items
      .map((raw) => {
        if (!raw || typeof raw !== "object") return null;
        const item = raw as Record<string, unknown>;
        const clientPendingId = String(item.client_pending_id || "").trim();
        const pendingId = String(item.pending_id || "").trim();
        if (!clientPendingId || !pendingId) return null;
        const existing = state.pendingSteers.find(
          (s) => s.clientPendingId === clientPendingId,
        );
        return {
          clientPendingId,
          pendingId,
          preview: String(item.preview || "").trim() || existing?.preview || "",
          text: existing?.text,
          attachments: existing?.attachments,
          withdrawing: existing?.withdrawing,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x != null);
    dropOptimisticSteerMessages(
      state,
      state.pendingSteers
        .map((s) => s.clientPendingId)
        .filter((cpid) => !snapshot.some((s) => s.clientPendingId === cpid)),
    );
    state.pendingSteers = snapshot;
    return true;
  }
  if (type === "steer.queued") {
    const clientPendingId = String(data.client_pending_id || "").trim();
    const pendingId = String(data.pending_id || "").trim();
    if (!clientPendingId || !pendingId) return true;
    const preview = String(data.preview || "").trim();
    const existingIdx = state.pendingSteers.findIndex(
      (s) => s.pendingId === pendingId || s.clientPendingId === clientPendingId,
    );
    const existing = existingIdx >= 0 ? state.pendingSteers[existingIdx] : null;
    const next = {
      clientPendingId,
      pendingId,
      preview: preview || (existing?.preview ?? ""),
      // Full text is client-only (frames carry previews); keep what we sent.
      text: existing?.text,
      attachments: existing?.attachments,
      withdrawing: existing?.withdrawing,
    };
    if (existingIdx >= 0) {
      state.pendingSteers = state.pendingSteers.map((s, i) =>
        i === existingIdx ? next : s,
      );
    } else {
      state.pendingSteers = [...state.pendingSteers, next];
    }
    return true;
  }
  if (type === "steer.drained" || type === "steer.discarded") {
    // Drain swaps optimistic rows for the canonical server bubble (the
    // user/meta.steer frame lands first and already did the swap; this is
    // the safety net for reordered frames).
    dropOptimisticSteerMessages(state, steerClientIds(data, state));
    state.pendingSteers = [];
    return true;
  }
  if (type === "steer.removed") {
    settleSteerRemoval(state, data, sessionId, true);
    return true;
  }
  if (type === "steer.rejected") {
    const cpid = String(data.client_pending_id || "").trim();
    if (cpid) {
      const pending = state.pendingSteers.find(
        (s) => s.clientPendingId === cpid,
      );
      const optimistic = state.messages.find(
        (m) => m.id === optimisticSteerMessageId(cpid),
      );
      emitSteerRestore({
        sessionId: sessionId || "",
        text: pending?.text || optimistic?.content || "",
        attachments: pending?.attachments || optimistic?.attachments,
        reason: String(data.reason || "rejected"),
      });
      dropOptimisticSteerMessages(state, [cpid]);
      state.pendingSteers = state.pendingSteers.filter(
        (s) => s.clientPendingId !== cpid,
      );
    }
    return true;
  }
  if (type === "steer.ack") {
    const status = String(data.status || "");
    if (status === "removed") {
      settleSteerRemoval(state, data, sessionId, false);
    } else if (status === "rejected") {
      rejectSteerWithdrawal(state, data, sessionId);
    }
    return true;
  }
  if (
    type === "user" &&
    (data.meta as { steer?: boolean } | undefined)?.steer
  ) {
    // Server-synthesized user bubble for drained steers (meta.steer). The
    // drain is all-at-once, so settle every optimistic row here first —
    // the canonical coalesced bubble replaces them. Capture local preview
    // URLs before the rows go away.
    const keptAttachments = optimisticAttachments(state);
    dropOptimisticSteerMessages(state, [
      ...state.pendingSteers.map((s) => s.clientPendingId),
      ...state.messages
        .filter((m) => m.id.startsWith("steer:"))
        .map((m) => m.id.slice("steer:".length)),
    ]);
    state.pendingSteers = [];
    const content = String(data.content || "");
    const messageId = String(data.message_id || generateId());
    const frameAttachments = attachmentsFromSteerFrame(data.attachments);
    const attachments =
      keptAttachments.length > 0 ? keptAttachments : frameAttachments;
    if (
      (content || (attachments && attachments.length > 0)) &&
      !state.messages.some((m) => m.id === messageId)
    ) {
      state.messages = [
        ...state.messages,
        {
          id: messageId,
          role: "user",
          content,
          attachments,
          status: "done",
          timestamp: Date.now(),
        },
      ];
    }
    return true;
  }
  return false;
}

/** Send a mid-turn steer on the live socket (issue #1300).
 *
 * ``delivery:"auto"`` semantics: the send always goes out and the
 * SERVER decides (busy → steer queue, idle → normal new turn, stale
 * expected_turn_id → structured reject). The client never gates on its own
 * turn knowledge — a missing turnId just omits ``expected_turn_id`` and the
 * busy path binds to the live turn.
 */
/** Shared session: another person's turn is still running. */
export function sharedTurnBlocksSender(
  sessionId: string,
  userId: number | null | undefined,
  contributed: boolean,
): boolean {
  if (!contributed || userId == null || userId <= 0) return false;
  const state = sessionStates.get(sessionId);
  if (!state) return false;
  const teamStillTalking =
    Boolean(state.isTeamRoom) && state.liveSpeakers.size > 0;
  if (!state.isStreaming && !state.activeTurnId && !teamStillTalking)
    return false;
  const owner = state.activeTurnUserId;
  if (owner == null || owner <= 0) return false;
  return Number(owner) !== Number(userId);
}

function localDirectoryPayload(
  agentId: string,
  threadId: string,
): { local_directory: string } | Record<string, never> {
  const directory = localDirectoryForTurn(agentId, threadId);
  return directory ? { local_directory: directory } : {};
}

export function sendSteerWhileBusy(
  sessionId: string,
  text: string,
  opts: {
    expectedTurnId?: string;
    clientPendingId?: string;
    attachments?: ChatAttachment[];
  },
): "ok" | "empty" | "no_socket" {
  const trimmed = text.trim();
  const attachments =
    opts.attachments && opts.attachments.length > 0
      ? opts.attachments
      : undefined;
  if (!trimmed && !attachments) return "empty";
  const live = liveSockets.get(sessionId);
  if (!live || live.ws.readyState !== WebSocket.OPEN) return "no_socket";
  const cpid = (opts.clientPendingId || generateId()).trim();
  const turnId = (opts.expectedTurnId || "").trim();
  const messageContent = buildUserMessageContent(trimmed, attachments);
  try {
    live.ws.send(
      JSON.stringify({
        type: "user_turn",
        text: trimmed,
        thread_id: live.threadId,
        delivery: "auto",
        ...(turnId ? { expected_turn_id: turnId } : {}),
        client_pending_id: cpid,
        messages: [{ role: "user", content: messageContent }],
        ...localDirectoryPayload(live.agentId, live.threadId),
      }),
    );
  } catch {
    return "no_socket";
  }
  // The committed input enters the visible conversation
  // immediately (optimistic user row), settled by steer.queued / drained /
  // rejected. The caller drops the chip on success; this entry tracks the
  // optimistic row until its server fact arrives.
  const state = getOrCreate(sessionId);
  appendOptimisticSteerMessage(state, cpid, trimmed, attachments);
  if (!state.pendingSteers.some((s) => s.clientPendingId === cpid)) {
    const previewSource = trimmed || attachments?.[0]?.filename || "";
    state.pendingSteers = [
      ...state.pendingSteers,
      {
        clientPendingId: cpid,
        pendingId: cpid,
        preview:
          previewSource.length > 200
            ? `${previewSource.slice(0, 199)}…`
            : previewSource,
        text: trimmed,
        attachments,
      },
    ];
    notify(state);
  }
  return "ok";
}

export function withdrawCommittedSteer(
  sessionId: string,
  messageId: string,
): "ok" | "pending_ack" | "missing" {
  const cpid = messageId.startsWith("steer:")
    ? messageId.slice("steer:".length)
    : "";
  if (!cpid) return "missing";
  const state = getOrCreate(sessionId);
  const pending = state.pendingSteers.find((s) => s.clientPendingId === cpid);
  if (!pending) return "missing";
  if (!state.activeTurnId || pending.pendingId === pending.clientPendingId) {
    return "pending_ack";
  }
  const live = liveSockets.get(sessionId);
  if (!live || live.ws.readyState !== WebSocket.OPEN) return "pending_ack";
  state.pendingSteers = state.pendingSteers.map((item) =>
    item.clientPendingId === cpid ? { ...item, withdrawing: true } : item,
  );
  notify(state);
  try {
    live.ws.send(
      JSON.stringify({
        type: "steer_remove",
        thread_id: live.threadId,
        turn_id: state.activeTurnId,
        client_pending_id: cpid,
        pending_id: pending.pendingId,
      }),
    );
  } catch {
    state.pendingSteers = state.pendingSteers.map((item) =>
      item.clientPendingId === cpid ? { ...item, withdrawing: false } : item,
    );
    notify(state);
    return "pending_ack";
  }
  return "ok";
}

export function getActiveTurnId(sessionId: string): string | null {
  return getOrCreate(sessionId).activeTurnId ?? null;
}
