import { generateId } from "@/utils/messageParser";
import { type ChatAttachment } from "./sseHelpers";
import { buildUserMessageContent } from "../utils/chatAttachments";
import { selectedDevice } from "../deviceExecution";
import { localDirectoryForTurn } from "../localExecution";
import { getOrCreate, notify } from "./chatStoreRuntime";
import { liveSockets } from "./chatStoreState";
import {
  appendOptimisticSteerMessage,
  getSessionWorkspaceId,
} from "./chatStoreSteerState";

function executionPayload(
  agentId: string,
  threadId: string,
  allowDevice: boolean,
) {
  const directory = localDirectoryForTurn(agentId, threadId);
  const wsId = getSessionWorkspaceId(threadId);
  const device =
    allowDevice && !wsId && !directory && selectedDevice(agentId, threadId);
  return {
    ...(device ? { device_id: device } : {}),
    ...(directory ? { local_directory: directory } : {}),
    ...(wsId ? { workspace_id: wsId } : {}),
  };
}

/** Send a mid-turn steer on the live socket (issue #1300).
 *
 * ``delivery:"auto"`` semantics: the send always goes out and the
 * SERVER decides (busy → steer queue, idle → normal new turn, stale
 * expected_turn_id → structured reject). The client never gates on its own
 * turn knowledge — a missing turnId just omits ``expected_turn_id`` and the
 * busy path binds to the live turn.
 */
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
        ...executionPayload(
          live.agentId,
          live.threadId,
          !opts.idleTurn?.surface && !getOrCreate(sessionId).isTeamRoom,
        ),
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
