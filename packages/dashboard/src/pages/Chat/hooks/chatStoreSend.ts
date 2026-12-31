import { generateId } from "@/utils/messageParser";
import { type ChatAttachment } from "./sseHelpers";
import { buildUserMessageContent } from "../utils/chatAttachments";
import { clipThreadTitle } from "../utils/threadTitle";
import {
  emitSessionEvent,
  emitStreamEvent,
  settleGeneratedTitle,
} from "./chatStoreEvents";
import { sealInFlightAssistantMessages } from "./chatStoreFocus";
import { rememberRoomAgent } from "./chatStoreHarness";
import { appendErrorBubble } from "./chatStoreHitl";
import {
  beginStream,
  clearStreamActivity,
  clearStreamingFlags,
  getOrCreate,
  notify,
} from "./chatStoreRuntime";
import { closeLiveSocket } from "./chatStoreSession";
import {
  liveSockets,
  pendingResumeBySession,
  usageSamplesByState,
} from "./chatStoreState";
import { setSessionWorkspaceId } from "./chatStoreSteer";
import { finalizeHostTurn } from "./chatStoreTools";
import { sendTurnWebSocket, type TurnSurface } from "./chatStoreWsTurn";

export type { TurnSurface } from "./chatStoreWsTurn";
export { resumeHitl } from "./chatStoreHitlResume";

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
  surface?: TurnSurface,
  workspaceId?: string | null,
): Promise<void> {
  if (workspaceId) {
    setSessionWorkspaceId(sessionId, workspaceId);
    if (threadId) setSessionWorkspaceId(threadId, workspaceId);
  }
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
  const finish = (mode: "all" | "host" = "all", cancelled = false) => {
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
    emitStreamEvent({
      kind: "streamEnd",
      sessionId,
      ...(cancelled ? { cancelled: true } : {}),
    });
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
    surface,
    workspaceId,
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
