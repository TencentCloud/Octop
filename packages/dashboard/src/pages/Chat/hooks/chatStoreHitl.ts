import { generateId } from "@/utils/messageParser";
import { type SessionStreamState } from "./sseHelpers";
import { type HarnessChunk } from "@/utils/parseHarnessChunk";
import { turnStatusAction } from "./turnStatusGate";
import {
  isAskHitl,
  normalizeHitlRequest,
  parseActionArgs,
} from "@/api/types/hitl";
import { isPausedAskTool } from "../utils/pendingHitl";
import { frameBelongsToThread } from "./frameThread";
import {
  MAX_STREAM_RESUME_ATTEMPTS,
  shouldEmitStreamResumeNotice,
  shouldResumeStreamAfterClose,
} from "./wsResumeGate";
import { applyThreadTitleFrame, emitStreamEvent } from "./chatStoreEvents";
import {
  isSessionFocused,
  sealInFlightAssistantMessages,
  tryOpenDashboardWs,
} from "./chatStoreFocus";
import {
  handleHarnessChunk,
  hasStreamingMessages,
  isHostTurnTerminal,
  keepRoomSocket,
  rememberRoomAgent,
  sessionHostAgentId,
} from "./chatStoreHarness";
import {
  beginStream,
  clearAllLiveSpeakers,
  clearSpeakerLive,
  clearStreamActivity,
  clearStreamWatchdog,
  clearStreamingFlags,
  getOrCreate,
  isLiveSocketOpen,
  notify,
  startSocketPing,
  touchStreamActivity,
} from "./chatStoreRuntime";
import {
  clearLiveSocket,
  closeLiveSocket,
  sendCancelFrame,
} from "./chatStoreSession";
import {
  liveSockets,
  pendingResumeBySession,
  sessionStates,
  usageSamplesByState,
  type LiveSocket,
} from "./chatStoreState";
import {
  applyRemoteUserFrame,
  applySteerProtocolFrame,
  hitlKeepsSocket,
  parkLiveSocketForHitl,
} from "./chatStoreSteer";
import { finalizeHostTurn, finalizeStreamingMessages } from "./chatStoreTools";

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

export function resolveHitlPending(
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

export function pendingCardSpeaker(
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

export function handleHitlRequired(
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
export function appendErrorBubble(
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
  let hadActiveTurn = state.isStreaming;
  const activateStream = () => {
    finished = false;
    hadActiveTurn = true;
    state.abortController = controller;
    if (!state.isStreaming) {
      state.runUsage = null;
      usageSamplesByState.delete(state);
      beginStream(state, sessionId);
      notify(state);
      emitStreamEvent({ kind: "streamStart", sessionId });
    } else {
      touchStreamActivity(sessionId);
    }
  };
  const finish = (mode: "all" | "host" = "all", cancelled = false) => {
    if (finished) return;
    finished = true;
    hadActiveTurn = false;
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
    emitStreamEvent({
      kind: "streamEnd",
      sessionId,
      ...(cancelled ? { cancelled: true } : {}),
    });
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
      finish("all", true);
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
        const frameType = String(data.type || "");
        const frameTurnId =
          typeof data.turn_id === "string" ? data.turn_id.trim() : "";
        if (
          (frameType === "turn.ended" || frameType === "done") &&
          frameTurnId &&
          state.activeTurnId &&
          frameTurnId !== state.activeTurnId
        )
          return;
        if (applyThreadTitleFrame(data)) return;

        if (frameType === "turn_status") {
          if (turnStatusAction(Boolean(data.active)) === "expect_stream") {
            activateStream();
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

        if (frameType === "pong") return;
        const wasStreaming = state.isStreaming;
        const hadTurnBeforeFrame =
          wasStreaming || hadActiveTurn || hasStreamingMessages(state);
        if (applySteerProtocolFrame(state, data, sessionId)) {
          if (!wasStreaming && state.isStreaming) {
            finished = false;
            hadActiveTurn = true;
            state.abortController = controller;
            notify(state);
            emitStreamEvent({ kind: "streamStart", sessionId });
          } else {
            if (state.isStreaming) {
              finished = false;
              hadActiveTurn = true;
            }
            notify(state);
          }
          if (
            isHostTurnTerminal(
              data,
              sessionHostAgentId(state, sessionId),
              state.activeTurnId,
            )
          ) {
            if (frameType === "turn.ended" && !hadTurnBeforeFrame) {
              return;
            }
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

        const hostId = sessionHostAgentId(state, sessionId) || "";
        const chunkSpeaker =
          typeof data.agent_id === "string" ? data.agent_id.trim() : "";
        const isSoloHostLiveChunk =
          !state.isTeamRoom &&
          (!chunkSpeaker || !hostId || chunkSpeaker === hostId) &&
          (frameType === "reasoning" ||
            frameType === "tool_call_chunk" ||
            frameType === "tool_result" ||
            (frameType === "token" &&
              !data.team_snapshot &&
              !data.team_wrapup));
        if (isSoloHostLiveChunk && !state.isStreaming) {
          activateStream();
        }

        handleHarnessChunk(state, data as unknown as HarnessChunk, sessionId);
        if (
          isHostTurnTerminal(
            data,
            sessionHostAgentId(state, sessionId),
            state.activeTurnId,
          )
        ) {
          if (frameType === "done" && !hadTurnBeforeFrame && !hadActiveTurn) {
            return;
          }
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
