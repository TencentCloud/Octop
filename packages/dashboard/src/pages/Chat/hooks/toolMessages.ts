import {
  generateId,
  mergeAttachments,
  type ParsedToolBlock,
} from "../../../utils/messageParser";
import { parseToolExecutionFeedback } from "../../../utils/toolMediaBlocks";
import { sameStreamingSpeaker } from "../utils/messageGrouping";
import { promoteAskUserToolMessage } from "../utils/pendingHitl";
import type { ChatMessage, ToolCallData } from "./sseHelpers";
import {
  isPlaceholderToolName,
  preferToolName,
} from "@/hooks/useToolDisplayNames";

// A history call carries a snapshot. Only a live delta appends to the JSON.
type ToolUpdate = ParsedToolBlock | { kind: "delta"; data: ToolCallData };

interface ToolContext {
  speaker?: string;
  turnId?: string;
  hostId?: string;
  teamRoom?: boolean;
  // Live continuations may carry only the provider's temporary tool index.
  messageId?: string;
  // A history page has stable offsets, so index it once instead of scanning
  // the entire transcript for each result.
  history?: { message: ChatMessage; byCallId: Map<string, number[]> };
}

function findToolIndex(
  messages: ChatMessage[],
  event: ToolUpdate,
  context: ToolContext,
): number | undefined {
  const { history, speaker, hostId, teamRoom, messageId } = context;
  const id = event.data.callId;
  const candidates = id ? history?.byCallId.get(id) : undefined;
  if (history && !candidates) return undefined;

  let fallback: number | undefined;
  let unlabeled: number | undefined;
  let ambiguous = false;
  for (let pos = (candidates ?? messages).length - 1; pos >= 0; pos--) {
    const i = candidates ? candidates[pos] : pos;
    const row = messages[i];
    if (!row.toolData) continue;
    if (messageId && row.id === messageId) return i;
    const bound = row.toolData.callId;
    const sameId = id && id === bound;
    if (!sameStreamingSpeaker(row.speakerAgentId, speaker, hostId, teamRoom)) {
      // Some results omit the speaker. Use the ID alone only if it
      // identifies a single call and no more precise match is available.
      if (
        event.kind === "result" &&
        sameId &&
        (!speaker || !row.speakerAgentId)
      ) {
        ambiguous = unlabeled !== undefined;
        unlabeled = i;
      }
      continue;
    }
    // Temporary indices can be reused after a tool closes. The active
    // index-to-message binding above is authoritative for continuations.
    if (sameId && (event.kind !== "delta" || !id.startsWith("idx-"))) return i;
    // An explicit result ID must never close a different named call.
    if (
      event.kind === "result" &&
      fallback === undefined &&
      row.status === "streaming" &&
      (!id || !bound || bound.startsWith("idx-"))
    ) {
      fallback = i;
    }
  }
  return ambiguous ? undefined : (unlabeled ?? fallback);
}

function mergeCall(current: ChatMessage, event: ToolUpdate): ChatMessage {
  const previous = current.toolData;
  const { data } = event;
  if (!previous) return { ...current, toolData: data };
  let args = previous.arguments;
  if (event.kind === "delta") {
    args = (args ?? "") + (data.arguments ?? "");
  } else if (!args?.trim() || args.trim() === "{}") {
    args = data.arguments?.trim() || args;
  }
  return {
    ...current,
    toolData: {
      ...previous,
      callId:
        previous.callId?.startsWith("idx-") && data.callId
          ? data.callId
          : previous.callId,
      name: preferToolName(data.name, previous.name),
      displayName: isPlaceholderToolName(data.name)
        ? previous.displayName
        : data.displayName || previous.displayName,
      arguments: args,
    },
  };
}

function mergeResult(
  current: ChatMessage,
  data: ToolCallData,
  result?: ChatMessage,
): ChatMessage {
  const previous = current.toolData;
  // An empty output still means the tool returned. Keep a previously
  // populated output if a duplicate result carries no text.
  const output = data.output || previous?.output || "";
  const feedback = parseToolExecutionFeedback(output);
  const errorCode =
    feedback?.code ||
    data.errorCode ||
    (feedback?.isError ? "tool_error" : undefined);
  const durationMs =
    result?.durationMs != null
      ? result.durationMs
      : current.durationMs != null
        ? current.durationMs
        : !result && current.timestamp
          ? Math.max(0, Date.now() - current.timestamp)
          : undefined;
  return {
    ...current,
    role: "assistant",
    durationMs,
    attachments:
      result === current
        ? current.attachments
        : mergeAttachments(current.attachments, result?.attachments ?? []),
    toolData: {
      ...(previous ?? data),
      callId: data.callId || previous?.callId,
      output,
      errorCode,
      returnCode: data.returnCode,
      ...(data.artifact != null ? { artifact: data.artifact } : {}),
    },
    status: errorCode ? "error" : (result?.status ?? "done"),
    errorInfo: errorCode
      ? {
          message: feedback?.message || output,
          code: errorCode,
          source: "tool_result",
          retryable: feedback?.retryable,
        }
      : result?.errorInfo,
  };
}

/**
 * Both transports feed one event per tool into the same draft. Replace
 * matched rows in place, never mutate a ChatMessage from a previous snapshot.
 */
export function applyToolEvent(
  messages: ChatMessage[],
  event: ToolUpdate,
  context: ToolContext,
): ChatMessage | undefined {
  const index = findToolIndex(messages, event, context);
  const history = context.history?.message;
  const existing = index === undefined ? undefined : messages[index];
  // A page can start with a result whose call is on an older page. Preserve
  // that row. A stray live result must not complete an unrelated call.
  if (!existing && !history && event.kind === "result") return undefined;
  const base = existing ??
    history ?? {
      id: generateId(),
      role: "assistant",
      content: "",
      status: "streaming",
      timestamp: Date.now(),
      speakerAgentId: context.speaker,
      turnId: context.turnId,
    };
  const next =
    event.kind === "result"
      ? mergeResult(base, event.data, history)
      : mergeCall(base, event);
  const target = index ?? messages.length;
  messages[target] =
    event.kind === "delta" ? promoteAskUserToolMessage(next) : next;
  const id = event.data.callId;
  if (context.history && index === undefined && event.kind === "call" && id) {
    const { byCallId } = context.history;
    const indices = byCallId.get(id);
    if (indices) indices.push(target);
    else byCallId.set(id, [target]);
  }
  return messages[target];
}
