import { extractStreamToolResults } from "@/utils/messageParser";
import { type SessionStreamState } from "./sseHelpers";
import { type ToolCallChunk } from "@/utils/parseHarnessChunk";
import { isChatStreamError } from "@/utils/chatStreamError";
import {
  isRoomHostSpeaker,
  sameStreamingSpeaker,
} from "../utils/messageGrouping";
import { mergePatchedToolOutput } from "@/plugins/toolRenderers/parseToolOutput";
import { applyToolEvent } from "./toolMessages";
import { emitToolEvent } from "./chatStoreEvents";
import {
  getFocusedChatSession,
  speakerMatchesFinalize,
} from "./chatStoreFocus";
import { sessionHostAgentId } from "./chatStoreHarness";
import { notify } from "./chatStoreRuntime";
import { sessionStates } from "./chatStoreState";
import { sealPriorStreamingAssistants } from "./chatStoreStreamText";
import type { ChatMessage } from "./sseHelpers";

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

export function upsertToolCall(
  state: SessionStreamState,
  chunk: ToolCallChunk,
  sessionId?: string,
  speaker?: string,
): void {
  const callId = chunk.id?.trim() || toolIndexKey(chunk.index);
  const draft = state.messages.slice();
  const next = applyToolEvent(
    draft,
    {
      kind: "delta",
      data: {
        name: chunk.name,
        displayName: chunk.display_name,
        callId,
        arguments: chunk.args ?? "",
      },
    },
    {
      speaker,
      hostId: sessionHostAgentId(state, sessionId),
      teamRoom: state.isTeamRoom,
      turnId: chunk.turn_id || state.activeTurnId || undefined,
      messageId: resolveToolMessageId(state, chunk, speaker),
    },
  );
  if (!next) return;
  const started = draft.length > state.messages.length;
  registerToolCallKeys(state, next.id, chunk, speaker);
  state.messages = draft;
  if (!started) return;
  sealPriorStreamingAssistants(state, speaker);
  emitToolEvent({
    kind: "toolStart",
    sessionId: sessionId ?? "",
    toolName: chunk.name ?? "",
    toolId: callId,
  });
}

export function closeToolCalls(
  state: SessionStreamState,
  messages: unknown[],
  sessionId?: string,
  speaker?: string,
): void {
  const context = {
    speaker,
    hostId: sessionHostAgentId(state, sessionId),
    teamRoom: state.isTeamRoom,
  };
  const draft = state.messages.slice();
  const closed: ChatMessage[] = [];
  for (const result of extractStreamToolResults(messages)) {
    const next = applyToolEvent(draft, result, context);
    if (next) closed.push(next);
  }
  if (!closed.length) return;
  state.messages = draft;
  for (const target of closed) {
    unregisterToolCallKeys(state, target.id);
    if (target.toolData?.name === "ask_agent") {
      sealPriorStreamingAssistants(state, speaker);
    }
    emitToolEvent({
      kind: "toolDone",
      sessionId: sessionId ?? "",
      toolName: target.toolData?.name ?? "",
      toolId: target.toolData?.callId ?? "",
    });
  }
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
          ...target.toolData,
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
export function finalizeWrapupMessages(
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
export function finalizeHostTurn(
  state: SessionStreamState,
  sessionId?: string,
): void {
  const hostId = sessionHostAgentId(state, sessionId);
  finalizeStreamingMessages(state, hostId, hostId);
  if (hostId) finalizeStreamingMessages(state, undefined, hostId);
}

export function stampTurnDuration(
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
export function finalizeStreamingMessages(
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
