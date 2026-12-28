import {
  type ChatAttachment,
  type ChatMessage,
  type SessionStreamState,
} from "./sseHelpers";
import { emitStreamEvent } from "./chatStoreEvents";
import { getOrCreate, notify } from "./chatStoreRuntime";
import { sessionStates, type LiveSocket } from "./chatStoreState";

export function optimisticSteerMessageId(clientPendingId: string): string {
  return `steer:${clientPendingId}`;
}

export function steerClientIds(
  data: Record<string, unknown>,
  state: SessionStreamState,
): string[] {
  const raw = data.client_pending_ids;
  if (Array.isArray(raw) && raw.length > 0) {
    return raw.map((id) => String(id || "").trim()).filter(Boolean);
  }
  return state.pendingSteers.map((s) => s.clientPendingId);
}

export function optimisticAttachments(
  state: SessionStreamState,
): ChatAttachment[] {
  return state.messages.flatMap((message) =>
    message.id.startsWith("steer:") ? (message.attachments ?? []) : [],
  );
}

export function attachmentsFromSteerFrame(
  raw: unknown,
): ChatAttachment[] | undefined {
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

export function authorFromFrame(raw: unknown): ChatMessage["author"] {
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

export function emitSharedTurnBusy(event: SharedTurnBusyEvent): void {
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

export function emitSteerRestore(event: SteerRestoreEvent): void {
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

export function hitlKeepsSocket(data: {
  type?: unknown;
  hitl_paused?: unknown;
}): boolean {
  if (data.type === "hitl_required") return true;
  return data.type === "turn.ended" && data.hitl_paused === true;
}

/** Unlock the composer and keep the socket subscribed across an approval pause. */
export function parkLiveSocketForHitl(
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
export function appendOptimisticSteerMessage(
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

export function findPendingSteer(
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

/** Settle optimistic rows when their server fact arrives (drain/reject/end). */
export function dropOptimisticSteerMessages(
  state: SessionStreamState,
  clientPendingIds: string[],
): void {
  const next = state.messages.filter(
    (m) => !clientPendingIds.some((c) => m.id === optimisticSteerMessageId(c)),
  );
  if (next.length !== state.messages.length) state.messages = next;
}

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

const sessionWorkspaceIds = new Map<string, string>();

export function setSessionWorkspaceId(
  key: string,
  workspaceId: string | null | undefined,
): void {
  if (!key) return;
  if (workspaceId && workspaceId.trim()) {
    sessionWorkspaceIds.set(key, workspaceId.trim());
  } else {
    sessionWorkspaceIds.delete(key);
  }
}

export function getSessionWorkspaceId(key: string): string | undefined {
  return sessionWorkspaceIds.get(key);
}

const sessionExpertIds = new Map<string, string>();

export function setSessionExpertId(
  key: string,
  expertId: string | null | undefined,
): void {
  if (!key) return;
  if (expertId && expertId.trim()) {
    sessionExpertIds.set(key, expertId.trim());
  } else {
    sessionExpertIds.delete(key);
  }
}

export function getSessionExpertId(key: string): string | undefined {
  return sessionExpertIds.get(key);
}

export function getActiveTurnId(sessionId: string): string | null {
  return getOrCreate(sessionId).activeTurnId ?? null;
}
