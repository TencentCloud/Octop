import { isNotNil } from "es-toolkit";
import { generateId } from "@/utils/messageParser";
import { ASK_USER_TOOL_NAME } from "@/api/types/hitl";
import type { TurnOutcome } from "../../../api/modules/octopThreads";
import { type SessionStreamState } from "./sseHelpers";
import { emitSessionEvent } from "./chatStoreEvents";
import { beginStream } from "./chatStoreRuntime";
import {
  noteTurnOwner,
  noteTurnOwnerFromLatestUser,
  sealPriorStreamingAssistants,
} from "./chatStoreStreamText";
import {
  attachmentsFromSteerFrame,
  authorFromFrame,
  dropOptimisticSteerMessages,
  emitSharedTurnBusy,
  emitSteerRestore,
  findPendingSteer,
  optimisticAttachments,
  optimisticSteerMessageId,
  steerClientIds,
} from "./chatStoreSteerState";

export type {
  SharedTurnBusyEvent,
  SteerRestoreEvent,
} from "./chatStoreSteerState";
export {
  getActiveTurnId,
  getSessionExpertId,
  getSessionWorkspaceId,
  hitlKeepsSocket,
  onSharedTurnBusy,
  onSteerRestore,
  parkLiveSocketForHitl,
  setSessionExpertId,
  setSessionWorkspaceId,
  sharedTurnBlocksSender,
} from "./chatStoreSteerState";
export {
  sendSteerWhileBusy,
  withdrawCommittedSteer,
} from "./chatStoreSteerSend";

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
    if (type === "turn.started") {
      // This steer became a normal turn. Keep the row, but it is no longer
      // a queued correction that can be withdrawn.
      state.messages = state.messages.map((message) =>
        message.steerPending ? { ...message, steerPending: false } : message,
      );
      state.pendingSteers = [];
    }
    if (!state.isStreaming && sessionId && data.phase !== "hitl_paused") {
      beginStream(state, sessionId);
    }
    return true;
  }
  if (type === "turn.ended") {
    if (data.hitl_paused === true) {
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
      .filter(isNotNil);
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
    const keptAttachments = optimisticAttachments(state);
    dropOptimisticSteerMessages(state, [
      ...state.pendingSteers.map((s) => s.clientPendingId),
      ...state.messages
        .filter((m) => m.id.startsWith("steer:"))
        .map((m) => m.id.slice("steer:".length)),
    ]);
    state.pendingSteers = [];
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
