import { buildDashboardChatWsUrl } from "@/api/modules/wsChat";
import { type ChatAttachment, type SessionStreamState } from "./sseHelpers";
import {
  isRoomHostSpeaker,
  sameStreamingSpeaker,
} from "../utils/messageGrouping";
import { inFlightTail } from "../utils/mergeHistoryTail";
import { flushInflightTail } from "../utils/inflightTranscriptCache";
import { emitSessionEvent, emitStreamEvent } from "./chatStoreEvents";
import { hasStreamingMessages } from "./chatStoreHarness";
import { attachThread } from "./chatStoreHitl";
import {
  clearAllLiveSpeakers,
  clearStreamActivity,
  clearStreamingFlags,
  isLiveSocketOpen,
  notify,
} from "./chatStoreRuntime";
import { closeLiveSocket } from "./chatStoreSession";
import {
  chatStoreMut,
  pendingResumeBySession,
  sessionStates,
} from "./chatStoreState";

export function speakerMatchesFinalize(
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

export function continueTokenOpts(state: SessionStreamState): {
  continueThroughTools?: string[];
  teamRoom: boolean;
} {
  const teamRoom = Boolean(state.isTeamRoom);
  return teamRoom
    ? { continueThroughTools: ["ask_agent"], teamRoom }
    : { teamRoom };
}

/** Tell the store which chat thread the UI is currently showing. */
export function setFocusedChatSession(sessionId: string | null): void {
  const next = sessionId && sessionId !== "__empty__" ? sessionId : null;
  const prev = chatStoreMut.focusedChatSessionId;
  chatStoreMut.focusedChatSessionId = next;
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
  return chatStoreMut.focusedChatSessionId;
}

export function isSessionFocused(sessionId: string): boolean {
  // Unset focus (unit tests / before first paint) → treat as focused.
  if (chatStoreMut.focusedChatSessionId == null) return true;
  return chatStoreMut.focusedChatSessionId === sessionId;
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

/** Try to open the dashboard chat WebSocket; null if construction fails. */
export function tryOpenDashboardWs(agentId: string): WebSocket | null {
  try {
    return new WebSocket(buildDashboardChatWsUrl(agentId));
  } catch {
    return null;
  }
}

export function sealInFlightAssistantMessages(state: SessionStreamState): void {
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
const DRAFT_ATTACHMENTS_PREFIX = "octop:chat-draft-attachments:";
const draftChangeListeners = new Set<() => void>();

function notifyDraftChange(): void {
  for (const listener of draftChangeListeners) {
    listener();
  }
}

/** Subscribe to changes in whether any composer draft is non-empty. */
export function onInputDraftChange(listener: () => void): () => void {
  draftChangeListeners.add(listener);
  return () => {
    draftChangeListeners.delete(listener);
  };
}

/** Return the set of `<agentId>:<threadId>` keys with a non-empty draft. */
export function listInputDraftKeys(): Set<string> {
  const keys = new Set<string>();
  try {
    for (let i = 0; i < sessionStorage.length; i++) {
      const storageKey = sessionStorage.key(i);
      if (!storageKey) continue;
      if (storageKey.startsWith(DRAFT_ATTACHMENTS_PREFIX)) {
        const raw = sessionStorage.getItem(storageKey);
        if (raw && raw !== "[]")
          keys.add(storageKey.slice(DRAFT_ATTACHMENTS_PREFIX.length));
        continue;
      }
      if (!storageKey.startsWith(DRAFT_STORAGE_PREFIX)) continue;
      const value = sessionStorage.getItem(storageKey);
      if (value && value.trim().length > 0) {
        keys.add(storageKey.slice(DRAFT_STORAGE_PREFIX.length));
      }
    }
  } catch {
    // sessionStorage unavailable
  }
  return keys;
}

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
    const prevNonEmpty = (sessionStorage.getItem(key) ?? "").trim().length > 0;
    const nextNonEmpty = text.trim().length > 0;
    if (text) sessionStorage.setItem(key, text);
    else sessionStorage.removeItem(key);
    if (prevNonEmpty !== nextNonEmpty) {
      notifyDraftChange();
    }
  } catch {
    // sessionStorage unavailable or quota exceeded
  }
}

function draftAttachmentsStorageKey(
  agentId: string,
  threadId: string | null | undefined,
): string {
  return `${DRAFT_ATTACHMENTS_PREFIX}${agentId}:${threadId ?? "__new__"}`;
}

/** Read saved composer draft attachments for *(agentId, threadId)*. */
export function readInputDraftAttachments(
  agentId: string | null | undefined,
  threadId: string | null | undefined,
): ChatAttachment[] {
  if (!agentId) return [];
  try {
    const raw = sessionStorage.getItem(
      draftAttachmentsStorageKey(agentId, threadId),
    );
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as ChatAttachment[]) : [];
  } catch {
    return [];
  }
}

/** Persist or clear composer draft attachments for *(agentId, threadId)*. */
export function writeInputDraftAttachments(
  agentId: string | null | undefined,
  threadId: string | null | undefined,
  attachments: ChatAttachment[],
): void {
  if (!agentId) return;
  try {
    const key = draftAttachmentsStorageKey(agentId, threadId);
    const persistable = attachments
      .filter((att) => att.status !== "loading")
      .map(({ localPreviewUrl: _drop, ...rest }) => rest);
    const hadAttachments = Boolean(sessionStorage.getItem(key));
    if (persistable.length > 0) {
      sessionStorage.setItem(key, JSON.stringify(persistable));
    } else {
      sessionStorage.removeItem(key);
    }
    if (hadAttachments !== persistable.length > 0) notifyDraftChange();
  } catch {
    // sessionStorage unavailable or quota exceeded
  }
}
