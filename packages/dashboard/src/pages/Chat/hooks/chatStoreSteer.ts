import { generateId } from "@/utils/messageParser";
import { ASK_USER_TOOL_NAME } from "@/api/types/hitl";
import {
  type ChatAttachment,
  type ChatMessage,
  type SessionStreamState,
} from "./sseHelpers";
import { buildUserMessageContent } from "../utils/chatAttachments";
import { localDirectoryForTurn } from "../localExecution";
import type { TurnOutcome } from "../../../api/modules/octopThreads";
import { emitSessionEvent, emitStreamEvent } from "./chatStoreEvents";
import { beginStream, getOrCreate, notify } from "./chatStoreRuntime";
import { liveSockets, sessionStates, type LiveSocket } from "./chatStoreState";
import {
  noteTurnOwner,
  noteTurnOwnerFromLatestUser,
  sealPriorStreamingAssistants,
} from "./chatStoreStreamText";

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
    message.id.startsWith("steer:") ? (message.attachments ?? []) : [],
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
export function applyRemoteUserFrame(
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

export function applySteerProtocolFrame(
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
    // The model was interrupted while writing this call, so it never runs.
    if (!state.isTeamRoom) {
      state.messages = state.messages.filter(
        (m) =>
          !m.toolData ||
          m.status !== "streaming" ||
          m.toolData.output !== undefined ||
          m.toolData.name === ASK_USER_TOOL_NAME,
      );
    }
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
          steer: true,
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

function localDirectoryPayload(
  agentId: string,
  threadId: string,
): { local_directory?: string; workspace_id?: string } {
  const directory = localDirectoryForTurn(agentId, threadId);
  const wsId = sessionWorkspaceIds.get(threadId);
  return {
    ...(directory ? { local_directory: directory } : {}),
    ...(wsId ? { workspace_id: wsId } : {}),
  };
}

export function sendSteerWhileBusy(
  sessionId: string,
  text: string,
  opts: {
    expectedTurnId?: string;
    clientPendingId?: string;
    attachments?: ChatAttachment[];
    /** Turn fields that apply when the server is already idle and starts a new turn. */
    idleTurn?: { mcp_servers?: string[]; surface?: string };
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
        ...opts.idleTurn,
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
