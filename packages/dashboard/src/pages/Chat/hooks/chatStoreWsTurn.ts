import { type HarnessChunk } from "@/utils/parseHarnessChunk";
import { localDirectoryForTurn } from "../localExecution";
import { frameBelongsToThread } from "./frameThread";
import { trackLocalTurn } from "./completedLocalTurn";
import { shouldResumeStreamAfterClose } from "./wsResumeGate";
import { applyThreadTitleFrame } from "./chatStoreEvents";
import { isSessionFocused, tryOpenDashboardWs } from "./chatStoreFocus";
import {
  handleHarnessChunk,
  isHostTurnTerminal,
  keepRoomSocket,
  sessionHostAgentId,
} from "./chatStoreHarness";
import { attachThread } from "./chatStoreHitl";
import {
  clearStreamActivity,
  clearStreamWatchdog,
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
  type LiveSocket,
} from "./chatStoreState";
import {
  applyRemoteUserFrame,
  applySteerProtocolFrame,
  getSessionExpertId,
  getSessionWorkspaceId,
  hitlKeepsSocket,
  parkLiveSocketForHitl,
} from "./chatStoreSteer";

/** Where a turn was sent from, when that surface has its own working rules. */
export type TurnSurface = "live_control";

// ── Send a message via Dashboard WebSocket (/api/agents/{id}/chat/ws) ────────
export async function sendTurnWebSocket(
  sessionId: string,
  agentId: string,
  sessionKey: string,
  text: string,
  messageContent: string | Array<Record<string, unknown>>,
  controller: AbortController,
  finish: (mode?: "all" | "host", cancelled?: boolean) => void,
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
  surface?: TurnSurface,
  workspaceId?: string | null,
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
      finish("all", true);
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
      const effectiveWorkspaceId =
        workspaceId ||
        getSessionWorkspaceId(resolvedThreadId) ||
        getSessionWorkspaceId(sessionId);
      if (effectiveWorkspaceId) {
        payload.workspace_id = effectiveWorkspaceId;
      }
      const effectiveExpertId =
        getSessionExpertId(resolvedThreadId) || getSessionExpertId(sessionId);
      if (effectiveExpertId && agentId.startsWith("ws_")) {
        payload.expert_id = effectiveExpertId;
      }
      if (hitlPolicy) payload.hitl_policy = hitlPolicy;
      if (surface) payload.surface = surface;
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
        const frameTurnId =
          typeof (data as { turn_id?: unknown }).turn_id === "string"
            ? ((data as { turn_id?: unknown }).turn_id as string).trim()
            : "";
        if (frameType === "turn.started" || frameType === "turn.resumed") {
          sawTurnStarted = true;
        } else if (
          frameTurnId &&
          (frameType === "steer.queued" ||
            (frameType === "steer.ack" &&
              (String((data as { status?: unknown }).status || "") ===
                "queued" ||
                String((data as { status?: unknown }).status || "") ===
                  "idempotent")))
        ) {
          sawTurnStarted = true;
          if (!state.activeTurnId) state.activeTurnId = frameTurnId;
        }
        if (
          (frameType === "turn.ended" ||
            frameType === "done" ||
            frameType === "error") &&
          frameTurnId &&
          (!sawTurnStarted ||
            (state.activeTurnId && frameTurnId !== state.activeTurnId))
        )
          return;
        localTurn?.observe(data as unknown as Record<string, unknown>);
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
